// SOAR Lead Gen — service layer. Every operation takes a ctx ({ user }) and a workspaceId and
// enforces org membership, workspace role and record ownership here, server-side. The HTTP layer and the
// browser preview both call these methods; neither can bypass them.
import {
  AppError, forbidden, notFound, invalid, conflict, uid, nowIso, sha256, normEmail, normDomain, normPhone, normName,
  suppressionHash, parseCsv, clone, str, daysBetween, FREE_MAIL,
} from './util.js';
import { can, permissionsFor, ROLES } from './permissions.js';
import { VERIFICATION, PIPELINES, COMPANY_FIELDS, CONTACT_FIELDS, SOURCE_TYPES, isProhibitedField, FIELD_LABELS } from './model.js';
import { normalizeIcp, evaluateFit, FI_DEFAULT_ICPS } from './icp.js';
import { parseSecAdvRows, parseUserCsv } from './adapters/importers.js';
import { buildGhlCsv } from './adapters/ghl.js';
import { buildResearchSummary, buildIntroDraft, checkDraft } from './drafting.js';
import { ProviderError } from './adapters/providers.js';

export const DEFAULT_SETTINGS = {
  freshnessDays: 180,
  monthlyCreditCap: 300,
  perUserDailyCredits: 100,
  approvalThresholdCredits: 50,
  retentionMonthsUnsaved: 12,
  retentionMonthsRejected: 6,
  providerApproved: { hunter: false },
  exportFields: { email: true, phone: true, title: true, linkedinUrl: false },
  crm: { provider: 'ghl', mode: 'simulated', locationId: '', dndMode: 'tag' },
  senderName: '',
  senderOrg: '',
  senderAddress: '',
};
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_IMPORT_ROWS = 60000;
const MAX_ITEM_ATTEMPTS = 3;
// A job lease and an item claim both outlast the slowest possible item (3 attempts x 20 s timeouts),
// so a second worker cannot start an item while the first is still calling a provider or the CRM.
const LEASE_MS = 10 * 60000;
const ITEM_CLAIM_MS = 10 * 60000;
const MAX_EXPORT_ROWS = 1000;
const RECRUIT_NOTE_TERMS = /\b(young|younger|old|older|age|aged|retire soon|pregnan\w*|maternity|kids|children|married|single mom|husband|wife|accent|foreign|church|religio\w*|gay|disab\w*|health|sick|ethnic\w*|race)\b/i;

export class Platform {
  constructor({ store, providers = {}, crm = {}, vault, clock = () => Date.now(), config = {}, ai = null }) {
    this.store = store;
    this.providers = providers;
    this.crm = crm; // { ghl: GhlAdapter, simulated: SimulatedCrm }
    this.vault = vault;
    this.clock = clock;
    this.config = { allowPaidProviders: false, allowLiveCrm: false, ...config };
    this.ai = ai;
    this.locks = new Map();
    this.salts = new Map();
  }
  now() { return nowIso(this.clock); }
  // Serializes critical sections per key (credit reservations, audit appends) within this process.
  // Run one web process per database (see docs/SETUP.md); the worker never reserves credits.
  async #lock(key, fn) {
    const prev = this.locks.get(key) || Promise.resolve();
    let release;
    const mine = new Promise((r) => { release = r; });
    const chain = prev.then(() => mine);
    this.locks.set(key, chain);
    await prev;
    try { return await fn(); } finally { release(); if (this.locks.get(key) === chain) this.locks.delete(key); }
  }
  // Per-organization salt for suppression/deletion fingerprints, so hashes can't be matched across orgs
  // or reversed with a precomputed table of common emails.
  async #salt(orgId) {
    if (this.salts.has(orgId)) return this.salts.get(orgId);
    let org = await this.store.get('orgs', orgId);
    if (org && !org.salt) { org = await this.store.update('orgs', orgId, { salt: uid('salt_') }, { salt: null }) || await this.store.get('orgs', orgId); }
    const salt = org?.salt || '';
    this.salts.set(orgId, salt);
    return salt;
  }
  async #hash(orgId, kind, value) { return suppressionHash(kind, value, await this.#salt(orgId)); }

  // ================= Access control =================
  async #access(ctx, workspaceId, perm) {
    const user = ctx?.user;
    if (!user?.id) throw new AppError(401, 'unauthenticated', 'Sign in required.');
    const ws = workspaceId ? await this.store.get('workspaces', String(workspaceId)) : null;
    if (!ws || ws.orgId !== user.orgId || ws.archived) throw notFound('Workspace');
    let role = null;
    if (user.orgRole === 'owner') role = 'admin';
    else role = (await this.store.findOne('memberships', { userId: user.id, workspaceId: ws.id }))?.role || null;
    if (!role) throw notFound('Workspace'); // do not reveal existence of other clients' workspaces
    if (perm && !can(role, perm)) throw forbidden();
    return { ws, role, user };
  }
  async #record(coll, id, wsId, what) {
    const r = id ? await this.store.get(coll, String(id)) : null;
    if (!r || r.workspaceId !== wsId) throw notFound(what);
    return r;
  }
  #ownerOnly(ctx) {
    if (ctx?.user?.orgRole !== 'owner') throw forbidden('Only the organization owner can do this.');
  }

  // ================= Audit (append-only, hash-chained) =================
  async audit(ctx, action, { workspaceId = null, targetType = null, targetId = null, details = {} } = {}) {
    const orgId = ctx?.user?.orgId || ctx?.orgId;
    // Appends are serialized per org; the unique (orgId, seq) index catches another process racing us.
    return this.#lock(`audit:${orgId}`, async () => {
      for (let attempt = 0; ; attempt++) {
        const last = await this.store.find('audit', { orgId }, { order: ['seq', 'desc'], limit: 1 });
        const prevHash = last[0]?.hash || 'genesis';
        const seq = (last[0]?.seq || 0) + 1;
        const entry = { id: uid('au_'), orgId, seq, at: this.now(), actorId: ctx?.user?.id || 'system', actorName: ctx?.user?.name || 'System', action, workspaceId, targetType, targetId, details };
        entry.hash = sha256(prevHash + JSON.stringify({ ...entry, prevHash }));
        entry.prevHash = prevHash;
        try { await this.store.insert('audit', entry); return entry; } catch (e) { if (e.code !== 'duplicate' || attempt > 5) throw e; }
      }
    });
  }
  async verifyAuditChain(ctx) {
    this.#ownerOnly(ctx);
    const all = await this.store.find('audit', { orgId: ctx.user.orgId }, { order: ['seq', 'asc'] });
    let prev = 'genesis';
    for (const e of all) {
      const { hash, prevHash, ...rest } = e;
      if (prevHash !== prev || sha256(prev + JSON.stringify({ ...rest, prevHash: prev })) !== hash) return { ok: false, brokenAt: e.seq, entries: all.length };
      prev = hash;
    }
    return { ok: true, entries: all.length };
  }
  async listAudit(ctx, workspaceId, { limit = 200 } = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'audit.read');
    const rows = await this.store.find('audit', { orgId: ws.orgId, workspaceId: ws.id }, { order: ['seq', 'desc'], limit });
    return rows.map(({ prevHash, ...r }) => r);
  }
  async #activity(ctx, wsId, subjectId, type, text, extra = {}) {
    await this.store.insert('activities', { id: uid('ac_'), workspaceId: wsId, subjectId, type, text, at: this.now(), actorId: ctx?.user?.id || 'system', actorName: ctx?.user?.name || 'System', ...extra });
  }

  // ================= Orgs, workspaces, members =================
  async bootstrapOrg({ orgName, owner }) {
    // Validate before writing anything, so a typo never leaves an empty organization behind.
    if (!normEmail(owner.email)) throw invalid(`Owner email is invalid: "${str(owner.email, 120)}".`);
    if (await this.store.findOne('users', { emailKey: normEmail(owner.email) })) throw conflict('A user with that email already exists. Sign in instead.');
    const org = { id: uid('org_'), name: str(orgName, 120), createdAt: this.now() };
    await this.store.insert('orgs', org);
    const user = { id: uid('usr_'), orgId: org.id, orgRole: 'owner', email: normEmail(owner.email), emailKey: normEmail(owner.email), name: str(owner.name, 120), passwordHash: owner.passwordHash || null, createdAt: this.now() };
    await this.store.insert('users', user);
    await this.audit({ user }, 'org.created', { details: { orgName: org.name } });
    return { org, user };
  }
  async createUser(ctx, { email, name, passwordHash }) {
    this.#ownerOnly(ctx);
    const e = normEmail(email);
    if (!e) throw invalid('A valid email is required.');
    const user = { id: uid('usr_'), orgId: ctx.user.orgId, orgRole: 'member', email: e, emailKey: e, name: str(name, 120) || e, passwordHash: passwordHash || null, createdAt: this.now() };
    try { await this.store.insert('users', user); } catch (err) { if (err.code === 'duplicate') throw conflict('A user with that email already exists.'); throw err; }
    await this.audit(ctx, 'user.created', { targetType: 'user', targetId: user.id });
    return publicUser(user);
  }
  async listUsers(ctx) {
    this.#ownerOnly(ctx);
    return (await this.store.find('users', { orgId: ctx.user.orgId })).map(publicUser);
  }
  async createWorkspace(ctx, { name, kind = 'client' }) {
    this.#ownerOnly(ctx);
    const ws = { id: uid('ws_'), orgId: ctx.user.orgId, name: str(name, 120), kind: kind === 'internal' ? 'internal' : 'client', createdAt: this.now() };
    if (!ws.name) throw invalid('Workspace name is required.');
    await this.store.insert('workspaces', ws);
    await this.store.insert('settings', { id: uid('st_'), workspaceId: ws.id, ...clone(DEFAULT_SETTINGS) });
    await this.audit(ctx, 'workspace.created', { workspaceId: ws.id, targetType: 'workspace', targetId: ws.id });
    return ws;
  }
  async listWorkspaces(ctx) {
    const u = ctx?.user;
    if (!u?.id) throw new AppError(401, 'unauthenticated', 'Sign in required.');
    const all = (await this.store.find('workspaces', { orgId: u.orgId })).filter((w) => !w.archived);
    if (u.orgRole === 'owner') return all.map((w) => ({ ...w, role: 'admin', permissions: permissionsFor('admin') }));
    const mine = await this.store.find('memberships', { userId: u.id });
    return all.filter((w) => mine.some((m) => m.workspaceId === w.id)).map((w) => {
      const role = mine.find((m) => m.workspaceId === w.id).role;
      return { ...w, role, permissions: permissionsFor(role) };
    });
  }
  async setMember(ctx, workspaceId, { userId, role }) {
    const { ws } = await this.#access(ctx, workspaceId, 'members.manage');
    if (role !== null && !ROLES.includes(role)) throw invalid('Unknown role.');
    const u = await this.store.get('users', String(userId));
    if (!u || u.orgId !== ws.orgId) throw notFound('User');
    if (u.orgRole === 'owner') throw invalid('The organization owner already administers every workspace.');
    const existing = await this.store.findOne('memberships', { userId: u.id, workspaceId: ws.id });
    if (role === null) { if (existing) await this.store.delete('memberships', existing.id); }
    else if (existing) await this.store.update('memberships', existing.id, { role });
    else await this.store.insert('memberships', { id: uid('mb_'), userId: u.id, workspaceId: ws.id, role, createdAt: this.now() });
    await this.audit(ctx, 'member.set', { workspaceId: ws.id, targetType: 'user', targetId: u.id, details: { role } });
    return { userId: u.id, role };
  }
  async listMembers(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    const ms = await this.store.find('memberships', { workspaceId: ws.id });
    const out = [];
    for (const m of ms) { const u = await this.store.get('users', m.userId); if (u) out.push({ userId: u.id, name: u.name, email: u.email, role: m.role }); }
    const owners = await this.store.find('users', { orgId: ws.orgId, orgRole: 'owner' });
    return [...owners.map((u) => ({ userId: u.id, name: u.name, email: u.email, role: 'admin', orgOwner: true })), ...out];
  }
  async me(ctx, workspaceId) {
    const { ws, role } = await this.#access(ctx, workspaceId);
    return { user: publicUser(ctx.user), workspace: ws, role, permissions: permissionsFor(role) };
  }

  // ================= Settings & credentials =================
  async #settings(wsId) {
    const s = await this.store.findOne('settings', { workspaceId: wsId });
    return { ...clone(DEFAULT_SETTINGS), ...(s || {}), crm: { ...DEFAULT_SETTINGS.crm, ...(s?.crm || {}) }, providerApproved: { ...DEFAULT_SETTINGS.providerApproved, ...(s?.providerApproved || {}) }, exportFields: { ...DEFAULT_SETTINGS.exportFields, ...(s?.exportFields || {}) } };
  }
  async getSettings(ctx, workspaceId) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'workspace.read');
    const s = await this.#settings(ws.id);
    const { id, workspaceId: _w, ...rest } = s;
    if (role !== 'admin') rest.crm = { ...rest.crm, locationId: rest.crm.locationId ? 'set' : '' };
    return { ...rest, server: { allowPaidProviders: this.config.allowPaidProviders, allowLiveCrm: this.config.allowLiveCrm } };
  }
  async updateSettings(ctx, workspaceId, patch = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'settings.write');
    const cur = await this.#settings(ws.id);
    const n = (v, min, max, d) => { const x = Number(v); return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : d; };
    const next = {
      freshnessDays: n(patch.freshnessDays, 7, 730, cur.freshnessDays),
      monthlyCreditCap: n(patch.monthlyCreditCap, 0, 100000, cur.monthlyCreditCap),
      perUserDailyCredits: n(patch.perUserDailyCredits, 0, 10000, cur.perUserDailyCredits),
      approvalThresholdCredits: n(patch.approvalThresholdCredits, 0, 100000, cur.approvalThresholdCredits),
      retentionMonthsUnsaved: n(patch.retentionMonthsUnsaved, 1, 60, cur.retentionMonthsUnsaved),
      retentionMonthsRejected: n(patch.retentionMonthsRejected, 1, 60, cur.retentionMonthsRejected),
      providerApproved: { hunter: patch.providerApproved?.hunter !== undefined ? !!patch.providerApproved.hunter : cur.providerApproved.hunter },
      exportFields: Object.fromEntries(Object.keys(DEFAULT_SETTINGS.exportFields).map((k) => [k, patch.exportFields?.[k] !== undefined ? !!patch.exportFields[k] : cur.exportFields[k]])),
      crm: {
        provider: 'ghl',
        mode: patch.crm?.mode === 'live' ? 'live' : patch.crm?.mode === 'simulated' ? 'simulated' : cur.crm.mode,
        locationId: patch.crm?.locationId !== undefined ? str(patch.crm.locationId, 64).replace(/[^A-Za-z0-9_-]/g, '') : cur.crm.locationId,
        dndMode: ['tag', 'all', 'none'].includes(patch.crm?.dndMode) ? patch.crm.dndMode : cur.crm.dndMode,
      },
      senderName: patch.senderName !== undefined ? str(patch.senderName, 80) : cur.senderName,
      senderAddress: patch.senderAddress !== undefined ? str(patch.senderAddress, 200) : cur.senderAddress,
      senderOrg: patch.senderOrg !== undefined ? str(patch.senderOrg, 80) : cur.senderOrg,
    };
    if (next.crm.mode === 'live' && !this.config.allowLiveCrm) throw invalid('Live CRM sync is disabled on this server (FI_ALLOW_LIVE_CRM is not true).');
    const doc = await this.store.findOne('settings', { workspaceId: ws.id });
    await this.store.update('settings', doc.id, next);
    await this.audit(ctx, 'settings.updated', { workspaceId: ws.id, details: { changed: Object.keys(patch) } });
    return this.getSettings(ctx, workspaceId);
  }
  async setCredential(ctx, workspaceId, { provider, secret }) {
    const { ws } = await this.#access(ctx, workspaceId, 'credentials.write');
    if (!['hunter', 'ghl'].includes(provider)) throw invalid('Unknown provider.');
    const s = str(secret, 500);
    if (s.length < 8) throw invalid('That does not look like a valid key or token.');
    if (!this.vault) throw invalid('Secure credential storage is not available here.');
    const encrypted = await this.vault.encrypt(s, `${ws.id}:${provider}`);
    const existing = await this.store.findOne('connections', { workspaceId: ws.id, provider });
    const doc = { workspaceId: ws.id, provider, encrypted, configuredAt: this.now(), configuredBy: ctx.user.id, fingerprint: sha256(s).slice(0, 8) };
    if (existing) await this.store.update('connections', existing.id, doc);
    else await this.store.insert('connections', { id: uid('cn_'), ...doc });
    await this.audit(ctx, 'credential.set', { workspaceId: ws.id, targetType: 'connection', details: { provider } });
    return { provider, configured: true };
  }
  async removeCredential(ctx, workspaceId, { provider }) {
    const { ws } = await this.#access(ctx, workspaceId, 'credentials.write');
    const existing = await this.store.findOne('connections', { workspaceId: ws.id, provider });
    if (existing) await this.store.delete('connections', existing.id);
    await this.audit(ctx, 'credential.removed', { workspaceId: ws.id, details: { provider } });
    return { provider, configured: false };
  }
  // Free check that a stored key works and how many credits remain. Spends nothing.
  async testConnection(ctx, workspaceId, { provider }) {
    const { ws } = await this.#access(ctx, workspaceId, 'credentials.write');
    if (provider !== 'hunter') throw invalid('Connection tests are available for Hunter.io.');
    const key = await this.#secret(ws.id, 'hunter');
    if (!key) throw invalid('No Hunter API key is stored for this workspace.');
    let result;
    try { result = { ok: true, ...(await this.providers.hunter.account({ apiKey: key })) }; }
    catch (e) { if (!(e instanceof ProviderError)) throw e; result = { ok: false, error: e.message }; }
    await this.audit(ctx, 'credential.tested', { workspaceId: ws.id, details: { provider, ok: result.ok } });
    return { ...result, checkedAt: this.now() };
  }
  async #secret(wsId, provider) {
    const c = await this.store.findOne('connections', { workspaceId: wsId, provider });
    if (!c || !this.vault) return null;
    return this.vault.decrypt(c.encrypted, `${wsId}:${provider}`);
  }
  async listConnections(ctx, workspaceId) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'workspace.read');
    const s = await this.#settings(ws.id);
    const conns = await this.store.find('connections', { workspaceId: ws.id });
    const has = (p) => conns.find((c) => c.provider === p);
    const status = (p) => this.#providerStatus(p, s, !!has(p));
    return {
      providers: [
        { id: 'mock', label: 'Mock enrichment provider', kind: 'enrichment', simulated: true, ...status('mock') },
        { id: 'hunter', label: 'Hunter.io', kind: 'enrichment + email verification', simulated: false, configuredAt: role === 'admin' ? has('hunter')?.configuredAt : undefined, ...status('hunter') },
      ],
      crm: {
        id: 'ghl', label: 'GoHighLevel', mode: s.crm.mode, locationId: role === 'admin' ? s.crm.locationId : s.crm.locationId ? 'set' : '',
        configured: !!has('ghl'), liveAllowedByServer: this.config.allowLiveCrm,
        status: s.crm.mode === 'live' && has('ghl') && s.crm.locationId && this.config.allowLiveCrm ? 'live_ready' : 'simulated',
      },
      csv: { id: 'ghl_csv', label: 'GoHighLevel CSV import file', status: 'working' },
    };
  }
  #providerStatus(id, settings, configured) {
    if (id === 'mock') return { status: 'simulated', configured: true, usable: true, reason: 'Simulated provider. Only serves synthetic *.example records; never invents data for real firms.' };
    const blockers = [];
    if (!configured) blockers.push('No API key stored for this workspace.');
    if (!settings.providerApproved?.[id]) blockers.push('An admin has not approved paid usage in Data Settings.');
    if (!this.config.allowPaidProviders) blockers.push('Paid providers are disabled on this server (FI_ALLOW_PAID_PROVIDERS).');
    return { status: blockers.length ? 'blocked' : 'live', configured, usable: !blockers.length, reason: blockers.join(' ') || 'Ready. Every run shows its cost and needs confirmation.' };
  }

  // ================= Ideal customer profiles =================
  async listIcps(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    return (await this.store.find('icps', { workspaceId: ws.id })).filter((i) => !i.archived);
  }
  async createIcp(ctx, workspaceId, input) {
    const { ws } = await this.#access(ctx, workspaceId, 'icp.write');
    const icp = { id: uid('icp_'), workspaceId: ws.id, ...normalizeIcp(input), createdAt: this.now(), updatedAt: this.now(), createdBy: ctx.user.id };
    await this.store.insert('icps', icp);
    await this.audit(ctx, 'icp.created', { workspaceId: ws.id, targetType: 'icp', targetId: icp.id });
    return icp;
  }
  async updateIcp(ctx, workspaceId, id, input) {
    const { ws } = await this.#access(ctx, workspaceId, 'icp.write');
    const cur = await this.#record('icps', id, ws.id, 'Profile');
    const next = normalizeIcp({ ...cur, ...input, track: cur.track, criteria: input.criteria || cur.criteria });
    const r = await this.store.update('icps', cur.id, { ...next, updatedAt: this.now() });
    await this.audit(ctx, 'icp.updated', { workspaceId: ws.id, targetType: 'icp', targetId: cur.id });
    return r;
  }
  async archiveIcp(ctx, workspaceId, id) {
    const { ws } = await this.#access(ctx, workspaceId, 'icp.write');
    const cur = await this.#record('icps', id, ws.id, 'Profile');
    await this.store.update('icps', cur.id, { archived: true });
    await this.audit(ctx, 'icp.archived', { workspaceId: ws.id, targetType: 'icp', targetId: cur.id });
    return { ok: true };
  }
  async installStarterProfiles(ctx, workspaceId) {
    await this.#access(ctx, workspaceId, 'icp.write');
    const existing = await this.listIcps(ctx, workspaceId);
    const out = [];
    for (const p of FI_DEFAULT_ICPS) if (!existing.some((e) => e.name === p.name)) out.push(await this.createIcp(ctx, workspaceId, p));
    return out;
  }

  // ================= Fields, provenance, suppression helpers =================
  #field(value, prov, status = 'provider_supplied') {
    return { value, sourceType: prov.sourceType, sourceLabel: prov.sourceLabel, sourceUrl: prov.sourceUrl || null, sourceRef: prov.sourceRef || null, datasetId: prov.datasetId || null, retrievedAt: prov.retrievedAt, status };
  }
  // Merge incoming values. User corrections (locked) are never overwritten by imports or enrichment.
  #mergeFields(entity, incoming, prov, status, history) {
    entity.fields ||= {};
    for (const [k, value] of Object.entries(incoming)) {
      if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) continue;
      if (isProhibitedField(k)) continue;
      const cur = entity.fields[k];
      const st = typeof status === 'function' ? status(k) : status;
      if (cur?.locked) {
        if (JSON.stringify(cur.value) !== JSON.stringify(value)) history.push({ field: k, old: cur.value, new: value, kept: 'correction', source: prov.sourceLabel });
        continue;
      }
      if (cur && JSON.stringify(cur.value) === JSON.stringify(value)) {
        // Same value seen again: refresh retrieval date; keep the stronger status.
        cur.retrievedAt = prov.retrievedAt;
        if (st === 'source_confirmed') Object.assign(cur, { status: st, sourceType: prov.sourceType, sourceLabel: prov.sourceLabel, sourceUrl: prov.sourceUrl || cur.sourceUrl });
        continue;
      }
      if (cur) history.push({ field: k, old: cur.value, new: value, source: prov.sourceLabel });
      entity.fields[k] = this.#field(value, prov, st);
    }
  }
  async #suppressionScopes(ws) {
    return [ws.id, `org:${ws.orgId}`];
  }
  // Checks every identifier and prefers a deletion record (tombstone) over an ordinary suppression,
  // so a deleted person is never re-created just because a do-not-contact entry matched first.
  async #suppressionHit(ws, pairs) {
    const scopes = await this.#suppressionScopes(ws);
    let first = null;
    for (const [kind, value] of pairs) {
      const h = await this.#hash(ws.orgId, kind, value);
      if (!h) continue;
      for (const hit of await this.store.find('suppressions', { scopeKey: scopes, hash: h })) {
        if (hit.type === 'tombstone') return { ...hit, matchedKind: kind };
        first ||= { ...hit, matchedKind: kind };
      }
    }
    return first;
  }
  // Identifiers for a person. `domains` may hold the company domain and the email domain; the
  // name+domain fingerprint is produced for each so deletion records match either way.
  #personPairs(contactFields, domains) {
    const f = (k) => contactFields?.[k]?.value ?? contactFields?.[k];
    const pairs = [['email', f('email')], ['phone', f('phone')], ['linkedin', String(f('linkedinUrl') || '').toLowerCase().replace(/\/$/, '')]];
    const nm = normName(f('fullName'));
    const ds = [...new Set([].concat(domains || [], normDomain(f('email')) || []).map(normDomain).filter((d) => d && !FREE_MAIL.has(d)))];
    for (const d of ds) if (nm) pairs.push(['person', `${nm}|${d}`]);
    for (const d of ds) pairs.push(['domain', d]);
    return pairs;
  }
  #companyKeys(c) {
    const keys = [];
    const d = normDomain(c.website);
    if (d) keys.push('d:' + d);
    if (c.crd) keys.push('crd:' + String(c.crd).replace(/\D/g, ''));
    const nm = normName(c.name);
    if (nm) keys.push('n:' + nm + '|' + String(c.state || '').toUpperCase());
    return keys;
  }
  #contactKeys(p, companyId, domain) {
    const keys = [];
    const e = normEmail(p.email);
    if (e) keys.push('e:' + e);
    if (p.linkedinUrl) keys.push('l:' + String(p.linkedinUrl).toLowerCase().replace(/\/$/, ''));
    const nm = normName(p.fullName);
    if (nm && (domain || companyId)) keys.push('n:' + nm + '|' + (domain || companyId));
    return keys;
  }
  async #indexWorkspace(wsId) {
    const companies = await this.store.find('companies', { workspaceId: wsId });
    const contacts = await this.store.find('contacts', { workspaceId: wsId });
    const cIdx = new Map(), pIdx = new Map();
    for (const c of companies) for (const k of [c.dedupeKey, ...(c.altKeys || [])]) cIdx.set(k, c.id);
    for (const p of contacts) for (const k of [p.dedupeKey, ...(p.altKeys || [])]) pIdx.set(k, p.id);
    return { cIdx, pIdx };
  }

  // Core upsert used by imports and enrichment. Returns outcome codes for reporting (nothing silent).
  async #upsertCandidate(ctx, ws, idx, { company, contact }, prov, statusFor, { international, companyDomain } = {}) {
    const outcome = { company: null, contact: null };
    let companyDoc = null;
    let domain = '';
    const isSyn = ['synthetic', 'mock_provider'].includes(prov.sourceType);
    if (company && (company.name || company.website)) {
      domain = normDomain(company.website);
      const keys = this.#companyKeys(company);
      // Tombstone check: a deleted firm domain is never silently re-added.
      if (domain) {
        const t = await this.#suppressionHit(ws, [['domain', domain]]);
        if (t?.type === 'tombstone') { outcome.company = 'skipped_deleted'; return outcome; }
      }
      // Match on domain or CRD first. A name+state match is only accepted when the two records don't
      // have different known websites or CRD numbers; otherwise they are different firms that happen to
      // share a name, and are kept apart (they then show up under Duplicates for a person to decide).
      let existingId = null;
      for (const k of keys) {
        const id = idx.cIdx.get(k);
        if (!id) continue;
        if (k.startsWith('n:')) {
          const ex = await this.store.get('companies', id);
          const exCrd = ex?.fields?.crd?.value ? String(ex.fields.crd.value).replace(/\D/g, '') : '';
          const inCrd = company.crd ? String(company.crd).replace(/\D/g, '') : '';
          if ((ex?.domain && domain && ex.domain !== domain) || (exCrd && inCrd && exCrd !== inCrd)) continue;
        }
        existingId = id;
        break;
      }
      const history = [];
      if (existingId) {
        companyDoc = await this.store.get('companies', existingId);
        const before = JSON.stringify(companyDoc.fields);
        this.#mergeFields(companyDoc, stripUndef({ ...company, crd: company.crd }), prov, statusFor, history);
        companyDoc.altKeys = [...new Set([...(companyDoc.altKeys || []), ...keys])].filter((k) => k !== companyDoc.dedupeKey);
        companyDoc.sources = addSource(companyDoc.sources, prov);
        companyDoc.domain = normDomain(companyDoc.fields.website?.value) || companyDoc.domain || domain || null;
        companyDoc.updatedAt = this.now();
        if (isSyn) companyDoc.synthetic = true;
        await this.store.replace('companies', companyDoc.id, companyDoc);
        outcome.company = JSON.stringify(companyDoc.fields) === before ? 'unchanged' : 'updated';
      } else {
        const primary = keys.find((k) => !idx.cIdx.has(k)) || null;
        companyDoc = { id: uid('co_'), workspaceId: ws.id, dedupeKey: primary, altKeys: keys.filter((k) => k !== primary), domain: domain || null, fields: {}, sources: addSource([], prov), createdAt: this.now(), updatedAt: this.now(), international: !!international, synthetic: isSyn };
        this.#mergeFields(companyDoc, stripUndef(company), prov, statusFor, history);
        if (!companyDoc.dedupeKey) { outcome.company = 'rejected'; return outcome; }
        try { await this.store.insert('companies', companyDoc); } catch (e) { if (e.code !== 'duplicate') throw e; outcome.company = 'duplicate'; return outcome; }
        outcome.company = 'created';
      }
      for (const k of [companyDoc.dedupeKey, ...(companyDoc.altKeys || [])]) if (!idx.cIdx.has(k) || k.startsWith('d:') || k.startsWith('crd:')) idx.cIdx.set(k, companyDoc.id);
      domain = companyDoc.domain || domain;
      if (domain) {
        const s = await this.#suppressionHit(ws, [['domain', domain]]);
        if (s && !companyDoc.suppressed) await this.store.update('companies', companyDoc.id, { suppressed: { reason: s.reason, at: this.now(), scope: s.scopeKey.startsWith('org:') ? 'org' : 'workspace' } });
      }
      await this.#history(ctx, ws.id, 'company', companyDoc.id, history);
    }
    if (contact && (contact.fullName || contact.email)) {
      const cDomain = normDomain(companyDomain) || domain;
      const eDomain = normDomain(contact.email);
      const domains = [cDomain, eDomain].filter(Boolean);
      // Check deletion records against the company domain AND the email domain.
      const hit = await this.#suppressionHit(ws, this.#personPairs(contact, domains).filter(([k]) => k !== 'domain'));
      if (hit?.type === 'tombstone') { outcome.contact = 'skipped_deleted'; return outcome; }
      const keyDomain = cDomain || (eDomain && !FREE_MAIL.has(eDomain) ? eDomain : '');
      const keys = this.#contactKeys(contact, companyDoc?.id, keyDomain);
      if (!keys.length) { outcome.contact = 'rejected'; return outcome; }
      const existingId = keys.map((k) => idx.pIdx.get(k)).find(Boolean);
      const history = [];
      let doc;
      if (existingId) {
        doc = await this.store.get('contacts', existingId);
        const before = JSON.stringify(doc.fields);
        this.#mergeFields(doc, stripUndef(contact), prov, statusFor, history);
        doc.altKeys = [...new Set([...(doc.altKeys || []), ...keys])].filter((k) => k !== doc.dedupeKey);
        doc.sources = addSource(doc.sources, prov);
        if (!doc.companyId && companyDoc) doc.companyId = companyDoc.id;
        if (isSyn) doc.synthetic = true;
        doc.updatedAt = this.now();
        await this.store.replace('contacts', doc.id, doc);
        outcome.contact = JSON.stringify(doc.fields) === before ? 'unchanged' : 'updated';
      } else {
        doc = { id: uid('ct_'), workspaceId: ws.id, companyId: companyDoc?.id || null, dedupeKey: keys[0], altKeys: keys.slice(1), fields: {}, sources: addSource([], prov), createdAt: this.now(), updatedAt: this.now(), synthetic: isSyn };
        this.#mergeFields(doc, stripUndef(contact), prov, statusFor, history);
        try { await this.store.insert('contacts', doc); } catch (e) { if (e.code !== 'duplicate') throw e; outcome.contact = 'duplicate'; return outcome; }
        outcome.contact = 'created';
      }
      for (const k of [doc.dedupeKey, ...(doc.altKeys || [])]) idx.pIdx.set(k, doc.id);
      const sup = await this.#suppressionHit(ws, this.#personPairs(doc.fields, domains));
      if (sup && !doc.suppressed) {
        await this.store.update('contacts', doc.id, { suppressed: { reason: sup.reason, at: this.now(), kind: sup.matchedKind } });
        outcome.contactSuppressed = true;
      }
      outcome.contactId = doc.id;
      await this.#history(ctx, ws.id, 'contact', doc.id, history);
    }
    outcome.companyId = companyDoc?.id;
    return outcome;
  }
  async #history(ctx, wsId, entityType, entityId, changes) {
    for (const ch of changes) {
      await this.store.insert('field_history', { id: uid('fh_'), workspaceId: wsId, entityType, entityId, ...ch, at: this.now(), actorId: ctx?.user?.id || 'system' });
    }
  }

  // ================= Imports (authorized sources) =================
  async importFile(ctx, workspaceId, { kind, filename, text, fileDate, attestation, overrideMapping, synthetic }) {
    const { ws } = await this.#access(ctx, workspaceId, 'data.import');
    if (!['sec_adv', 'csv_user'].includes(kind)) throw invalid('Unknown import type.');
    const isSyn = synthetic === true;
    if (typeof text !== 'string' || !text.length) throw invalid('The file is empty.');
    if (text.length > MAX_IMPORT_BYTES) throw invalid('File too large (25 MB max). Split it and import in parts.');
    if (kind === 'csv_user' && !isSyn && attestation !== true) throw invalid('Confirm that your organization is permitted to use these records for business prospecting.');
    // SEC facts are labelled Source-confirmed, so the uploader must confirm the file came unmodified from sec.gov.
    if (kind === 'sec_adv' && !isSyn && attestation !== true) throw invalid('Confirm this is the unmodified adviser file downloaded from sec.gov (only re-saved as CSV).');
    const { headers, records } = parseCsv(text);
    if (records.length > MAX_IMPORT_ROWS) throw invalid(`Too many rows (${records.length}). The limit is ${MAX_IMPORT_ROWS} per file.`);
    const parsed = kind === 'sec_adv' ? parseSecAdvRows(headers, records, { fileDate }) : parseUserCsv(headers, records, { overrideMapping });
    if (parsed.error) throw invalid(parsed.error, { mapping: parsed.mapping, unmapped: parsed.unmapped });
    const sourceType = isSyn ? 'synthetic' : kind;
    const src = SOURCE_TYPES[sourceType];
    const dataset = {
      id: uid('ds_'), workspaceId: ws.id, kind, sourceType, synthetic: isSyn, label: isSyn ? `${src.label} (${kind === 'sec_adv' ? 'SEC file format' : 'CSV'})` : src.label,
      filename: str(filename, 200) || 'upload.csv', fileDate: str(fileDate, 20) || null, importedAt: this.now(), importedBy: ctx.user.id, license: src.license,
      attestation: !isSyn ? { by: ctx.user.id, at: this.now(), text: kind === 'sec_adv' ? 'User confirmed the file is the unmodified SEC download.' : 'User confirmed permitted business-prospecting use.' } : null,
      mapping: parsed.mapping, unmapped: parsed.unmapped, rows: records.length,
    };
    await this.store.insert('datasets', dataset);
    const fd = dataset.fileDate && !Number.isNaN(new Date(dataset.fileDate).getTime()) ? new Date(dataset.fileDate).toISOString() : null;
    const retrievedAt = kind === 'sec_adv' && fd ? fd : this.now();
    const prov = { sourceType, sourceLabel: isSyn ? 'Synthetic demo data' : kind === 'sec_adv' ? `SEC adviser file${dataset.fileDate ? ' (' + dataset.fileDate + ')' : ''}` : `Your import: ${dataset.filename}`, sourceUrl: isSyn ? null : src.url || null, datasetId: dataset.id, retrievedAt };
    // Facts from the real SEC file are confirmed by the authoritative source; everything else is provider-supplied.
    const statusFor = kind === 'sec_adv' && !isSyn ? () => 'source_confirmed' : () => 'provider_supplied';
    const idx = await this.#indexWorkspace(ws.id);
    const report = { datasetId: dataset.id, rows: records.length, companies: {}, contacts: {}, suppressed: 0, skippedDeleted: 0, rejected: parsed.rejected || [], unmapped: parsed.unmapped, prohibitedColumnsIgnored: parsed.prohibitedColumnsIgnored || [], international: 0, notes: [] };
    for (const row of parsed.rows) {
      if (row.international) report.international++;
      const o = await this.#upsertCandidate(ctx, ws, idx, row, { ...prov, sourceRef: row.sourceRef }, statusFor, { international: row.international });
      if (o.company) report.companies[o.company] = (report.companies[o.company] || 0) + 1;
      if (o.contact) report.contacts[o.contact] = (report.contacts[o.contact] || 0) + 1;
      if (o.company === 'skipped_deleted' || o.contact === 'skipped_deleted') report.skippedDeleted++;
      if (o.contactSuppressed) report.suppressed++;
      if (row.notes?.length && report.notes.length < 50) report.notes.push(...row.notes.map((n) => `${row.sourceRef}: ${n}`));
    }
    await this.store.update('datasets', dataset.id, { report: { ...report, rejected: report.rejected.length } });
    await this.audit(ctx, 'data.imported', { workspaceId: ws.id, targetType: 'dataset', targetId: dataset.id, details: { kind, rows: records.length, companies: report.companies, contacts: report.contacts, skippedDeleted: report.skippedDeleted } });
    return report;
  }
  async listDatasets(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    return (await this.store.find('datasets', { workspaceId: ws.id })).sort((a, b) => (a.importedAt < b.importedAt ? 1 : -1));
  }

  // ================= Presentation (provenance, freshness, masking) =================
  #fieldView(f, settings) {
    if (!f) return null;
    // Provenance status and deliverability checks are stored separately; the newer of the two is shown.
    const lastCheck = f.checks?.length ? f.checks[f.checks.length - 1] : null;
    const checkWins = lastCheck && (!f.retrievedAt || lastCheck.at >= f.retrievedAt);
    let status = checkWins ? lastCheck.status : f.status;
    const at = checkWins ? lastCheck.at : f.retrievedAt;
    const stale = at && daysBetween(at, this.now()) > settings.freshnessDays && ['provider_supplied', 'source_confirmed', 'deliverable', 'catch_all'].includes(status);
    if (stale) status = 'stale';
    return { value: f.value, source: f.sourceLabel, sourceType: f.sourceType, sourceUrl: f.sourceUrl, retrievedAt: f.retrievedAt, checkedAt: lastCheck?.at || null, status, statusLabel: VERIFICATION[status]?.label, provenanceStatus: f.status, underlyingStatus: stale ? (checkWins ? lastCheck.status : f.status) : undefined, corrected: !!f.locked, note: f.note, checks: f.checks };
  }
  #restrictions(entity) {
    const types = [...new Set(Object.values(entity?.fields || {}).map((f) => f.sourceType))];
    const r = { export: true, crm: true, notes: [] };
    for (const t of types) {
      const s = SOURCE_TYPES[t];
      if (!s) continue;
      if (s.restrictions.export === false) { r.export = false; r.notes.push(`${s.label}: export not permitted`); }
      if (s.restrictions.crm === false) { r.crm = false; r.notes.push(`${s.label}: cannot be sent to a live CRM`); }
    }
    if (entity?.international) r.notes.push('Located outside the US: GDPR/UK rules may apply. Get legal review before outreach.');
    return r;
  }
  #presentCompany(c, settings) {
    if (!c) return null;
    const fields = Object.fromEntries(Object.entries(c.fields || {}).map(([k, f]) => [k, this.#fieldView(f, settings)]));
    return {
      id: c.id, level: 'company', name: c.fields?.name?.value || c.domain, domain: c.domain, fields,
      missing: COMPANY_FIELDS.filter((k) => !c.fields?.[k]).map((k) => FIELD_LABELS[k] || k),
      sources: c.sources, suppressed: c.suppressed || null, synthetic: !!c.synthetic, international: !!c.international, restrictions: this.#restrictions(c), updatedAt: c.updatedAt,
    };
  }
  #presentContact(p, settings, role) {
    if (!p) return null;
    const reveal = can(role, 'contact.reveal');
    const fields = Object.fromEntries(Object.entries(p.fields || {}).map(([k, f]) => {
      const v = this.#fieldView(f, settings);
      if (!reveal && ['email', 'phone', 'linkedinUrl'].includes(k)) v.value = mask(k, v.value);
      return [k, v];
    }));
    return {
      id: p.id, level: 'contact', companyId: p.companyId, name: p.fields?.fullName?.value || '(no name)', fields,
      missing: CONTACT_FIELDS.filter((k) => !p.fields?.[k]).map((k) => FIELD_LABELS[k] || k), masked: !reveal,
      sources: p.sources, suppressed: p.suppressed || null, synthetic: !!p.synthetic, restrictions: this.#restrictions(p), updatedAt: p.updatedAt,
    };
  }

  // ================= Search =================
  async searchCompanies(ctx, workspaceId, params = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'search.run');
    const settings = await this.#settings(ws.id);
    const icp = params.icpId ? await this.#record('icps', params.icpId, ws.id, 'Profile') : null;
    const all = await this.store.find('companies', { workspaceId: ws.id });
    const contacts = await this.store.find('contacts', { workspaceId: ws.id });
    const prospects = await this.store.find('prospects', { workspaceId: ws.id });
    const q = str(params.q, 120).toLowerCase();
    const states = arr(params.states).map((s) => s.toUpperCase());
    let rows = all.filter((c) => {
      if (c.suppressed && !params.includeSuppressed) return false;
      const F = (k) => c.fields?.[k]?.value;
      if (q && ![F('name'), c.domain, F('city'), F('category'), F('industry'), F('crd')].some((x) => String(x ?? '').toLowerCase().includes(q))) return false;
      if (states.length && !states.includes(String(F('state') || '').toUpperCase())) return false;
      if (params.employeesMin != null && params.employeesMin !== '' && !(Number(F('employees')) >= Number(params.employeesMin))) return false;
      if (params.employeesMax != null && params.employeesMax !== '' && !(Number(F('employees')) <= Number(params.employeesMax))) return false;
      if (params.aumMin != null && params.aumMin !== '' && !(Number(F('aum')) >= Number(params.aumMin))) return false;
      if (params.hasWebsite && !c.domain) return false;
      if (params.source && !(c.sources || []).some((s) => s.sourceType === params.source)) return false;
      return true;
    });
    let out = rows.map((c) => {
      const pc = this.#presentCompany(c, settings);
      pc.contactCount = contacts.filter((p) => p.companyId === c.id).length;
      pc.prospect = prospects.find((p) => p.companyId === c.id && !p.contactId) ? true : false;
      if (icp && icp.track === 'client') pc.fit = evaluateFit(icp, c, null);
      return pc;
    });
    if (params.hideExcluded) out = out.filter((r) => r.fit?.band !== 'excluded');
    if (params.minFit) out = out.filter((r) => (r.fit?.score ?? 0) >= Number(params.minFit));
    out.sort((a, b) => (b.fit?.score ?? -1) - (a.fit?.score ?? -1) || (b.fit?.coverage ?? 0) - (a.fit?.coverage ?? 0) || a.name.localeCompare(b.name));
    const page = Math.max(1, Number(params.page) || 1), size = Math.min(100, Number(params.pageSize) || 25);
    return { total: out.length, page, pageSize: size, results: out.slice((page - 1) * size, page * size), icp: icp ? { id: icp.id, name: icp.name, track: icp.track } : null, catalogSize: all.length };
  }
  async searchContacts(ctx, workspaceId, params = {}) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'search.run');
    const settings = await this.#settings(ws.id);
    const icp = params.icpId ? await this.#record('icps', params.icpId, ws.id, 'Profile') : null;
    const all = await this.store.find('contacts', { workspaceId: ws.id });
    const companies = new Map((await this.store.find('companies', { workspaceId: ws.id })).map((c) => [c.id, c]));
    const prospects = await this.store.find('prospects', { workspaceId: ws.id });
    const q = str(params.q, 120).toLowerCase();
    const titles = arr(params.titles).map((t) => t.toLowerCase());
    const states = arr(params.states).map((s) => s.toUpperCase());
    let out = all.filter((p) => {
      const co = companies.get(p.companyId);
      if ((p.suppressed || co?.suppressed) && !params.includeSuppressed) return false;
      const F = (k) => p.fields?.[k]?.value;
      if (params.companyId && p.companyId !== params.companyId) return false;
      if (q && ![F('fullName'), F('title'), co?.fields?.name?.value, co?.domain].some((x) => String(x ?? '').toLowerCase().includes(q))) return false;
      if (titles.length && !titles.some((t) => String(F('title') || '').toLowerCase().includes(t))) return false;
      if (states.length && !states.includes(String(F('state') || co?.fields?.state?.value || '').toUpperCase())) return false;
      if (params.emailStatus) {
        const st = this.#fieldView(p.fields?.email, settings)?.status || 'none';
        if (st !== params.emailStatus) return false;
      }
      if (params.hasEmail && !F('email')) return false;
      return true;
    }).map((p) => {
      const co = companies.get(p.companyId);
      const pc = this.#presentContact(p, settings, role);
      pc.company = co ? { id: co.id, name: co.fields?.name?.value || co.domain, domain: co.domain, suppressed: co.suppressed || null } : null;
      pc.prospect = prospects.find((x) => x.contactId === p.id) ? { id: prospects.find((x) => x.contactId === p.id).id } : null;
      if (icp) pc.fit = evaluateFit(icp, co, p);
      if (co?.suppressed && !pc.suppressed) pc.suppressed = { reason: 'Company domain suppressed', at: co.suppressed.at };
      return pc;
    });
    if (params.hideExcluded) out = out.filter((r) => r.fit?.band !== 'excluded');
    if (params.minFit) out = out.filter((r) => (r.fit?.score ?? 0) >= Number(params.minFit));
    out.sort((a, b) => (b.fit?.score ?? -1) - (a.fit?.score ?? -1) || a.name.localeCompare(b.name));
    const page = Math.max(1, Number(params.page) || 1), size = Math.min(100, Number(params.pageSize) || 25);
    return { total: out.length, page, pageSize: size, results: out.slice((page - 1) * size, page * size), icp: icp ? { id: icp.id, name: icp.name, track: icp.track } : null, catalogSize: all.length };
  }
  async getCompany(ctx, workspaceId, id) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'workspace.read');
    const settings = await this.#settings(ws.id);
    const c = await this.#record('companies', id, ws.id, 'Company');
    const contacts = await this.store.find('contacts', { workspaceId: ws.id, companyId: c.id });
    const research = (await this.store.find('research', { workspaceId: ws.id, companyId: c.id })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0] || null;
    const history = (await this.store.find('field_history', { workspaceId: ws.id, entityId: c.id })).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 50);
    return { company: this.#presentCompany(c, settings), contacts: contacts.map((p) => this.#presentContact(p, settings, role)), research, history };
  }
  async getContact(ctx, workspaceId, id) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'workspace.read');
    const settings = await this.#settings(ws.id);
    const c = await this.#record('contacts', id, ws.id, 'Contact');
    const co = c.companyId ? await this.store.get('companies', c.companyId) : null;
    const pc = this.#presentContact(c, settings, role);
    pc.company = co ? { id: co.id, name: co.fields?.name?.value || co.domain, domain: co.domain, suppressed: co.suppressed || null } : null;
    if (co?.suppressed && !pc.suppressed) pc.suppressed = { reason: 'Company domain suppressed', at: co.suppressed.at };
    const pr = (await this.store.find('prospects', { workspaceId: ws.id })).find((x) => x.contactId === c.id);
    pc.prospect = pr ? { id: pr.id } : null;
    const history = (await this.store.find('field_history', { workspaceId: ws.id, entityId: c.id })).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 50);
    if (!can(role, 'contact.reveal')) for (const h of history) if (/email|phone|linkedin/i.test(h.field)) { h.old = h.old ? '•••' : h.old; h.new = h.new ? '•••' : h.new; }
    return { contact: pc, history };
  }
  async saveSearch(ctx, workspaceId, { name, kind, params }) {
    const { ws } = await this.#access(ctx, workspaceId, 'search.save');
    if (!['companies', 'contacts'].includes(kind)) throw invalid('Unknown search type.');
    const doc = { id: uid('ss_'), workspaceId: ws.id, name: str(name, 120) || 'Saved search', kind, params: sanitizeParams(params), createdBy: ctx.user.id, createdAt: this.now() };
    await this.store.insert('saved_searches', doc);
    return doc;
  }
  async listSavedSearches(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    return this.store.find('saved_searches', { workspaceId: ws.id });
  }
  async deleteSavedSearch(ctx, workspaceId, id) {
    const { ws } = await this.#access(ctx, workspaceId, 'search.save');
    const s = await this.#record('saved_searches', id, ws.id, 'Saved search');
    await this.store.delete('saved_searches', s.id);
    return { ok: true };
  }

  // ================= Usage & cost controls =================
  async #usage(wsId, userId) {
    const month = this.now().slice(0, 7), day = this.now().slice(0, 10);
    const entries = await this.store.find('ledger', { workspaceId: wsId });
    const sum = (filter) => entries.filter(filter).reduce((s, e) => s + e.credits * (e.type === 'release' ? -1 : 1), 0);
    const monthEntries = (e) => e.at.slice(0, 7) === month;
    const charged = sum((e) => monthEntries(e) && e.type === 'charge');
    // Outstanding reservation = reserves - charges - releases, per job.
    const byJob = new Map();
    for (const e of entries) {
      if (!e.jobId) continue;
      const j = byJob.get(e.jobId) || { reserve: 0, used: 0, month: e.at.slice(0, 7), userId: e.userId, day: e.at.slice(0, 10) };
      if (e.type === 'reserve') j.reserve += e.credits;
      else j.used += e.credits;
      byJob.set(e.jobId, j);
    }
    let reserved = 0, userReservedToday = 0;
    for (const j of byJob.values()) {
      const out = Math.max(0, j.reserve - j.used);
      if (j.month === month) reserved += out;
      if (j.userId === userId && j.day === day) userReservedToday += out;
    }
    const userChargedToday = sum((e) => e.type === 'charge' && e.userId === userId && e.at.slice(0, 10) === day);
    const cents = entries.filter((e) => monthEntries(e) && e.type === 'charge').reduce((s, e) => s + (e.cents || 0), 0);
    return { month, charged: round2(charged), reserved: round2(reserved), userToday: round2(userChargedToday + userReservedToday), centsCharged: round2(cents) };
  }
  async usageSummary(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'usage.read');
    const s = await this.#settings(ws.id);
    const u = await this.#usage(ws.id, ctx.user.id);
    const ledger = (await this.store.find('ledger', { workspaceId: ws.id })).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 100);
    return { ...u, cap: s.monthlyCreditCap, remaining: round2(s.monthlyCreditCap - u.charged - u.reserved), perUserDaily: s.perUserDailyCredits, approvalThreshold: s.approvalThresholdCredits, ledger };
  }
  async estimateEnrichment(ctx, workspaceId, { provider = 'mock', action, ids = [] }) {
    const { ws } = await this.#access(ctx, workspaceId, 'enrich.request');
    return this.#estimate(ctx, ws, { provider, action, ids });
  }
  async #estimate(ctx, ws, { provider, action, ids }) {
    const p = typeof provider === 'string' && Object.hasOwn(this.providers, provider) ? this.providers[provider] : null;
    if (!p) throw invalid('Unknown provider.');
    if (!['domain_search', 'email_verify'].includes(action)) throw invalid('Unknown enrichment action.');
    const price = p.pricing[action];
    const settings = await this.#settings(ws.id);
    const conn = await this.store.findOne('connections', { workspaceId: ws.id, provider });
    const pstatus = this.#providerStatus(provider, settings, !!conn);
    const uniq = [...new Set(arr(ids))].slice(0, 500);
    const items = [], skipped = [];
    for (const id of uniq) {
      if (action === 'domain_search') {
        const c = await this.store.get('companies', id);
        if (!c || c.workspaceId !== ws.id) { skipped.push({ id, reason: 'Not found in this workspace' }); continue; }
        if (c.suppressed) { skipped.push({ id, name: c.fields?.name?.value, reason: 'Company is suppressed' }); continue; }
        if (!c.domain) { skipped.push({ id, name: c.fields?.name?.value, reason: 'No website domain on file' }); continue; }
        const recent = (c.enrichments || []).find((e) => e.provider === provider && e.action === action && daysBetween(e.at, this.now()) < 30);
        if (recent) { skipped.push({ id, name: c.fields?.name?.value, reason: `Already searched with this provider on ${recent.at.slice(0, 10)}` }); continue; }
        items.push({ id, name: c.fields?.name?.value || c.domain, target: c.domain });
      } else {
        const ct = await this.store.get('contacts', id);
        if (!ct || ct.workspaceId !== ws.id) { skipped.push({ id, reason: 'Not found in this workspace' }); continue; }
        if (ct.suppressed) { skipped.push({ id, name: ct.fields?.fullName?.value, reason: 'Contact is suppressed' }); continue; }
        const email = ct.fields?.email?.value;
        if (!email) { skipped.push({ id, name: ct.fields?.fullName?.value, reason: 'No email to verify' }); continue; }
        const last = ct.fields.email.checks?.[ct.fields.email.checks.length - 1];
        if (last && daysBetween(last.at, this.now()) < 30) { skipped.push({ id, name: ct.fields?.fullName?.value, reason: `Checked ${last.at.slice(0, 10)} (${VERIFICATION[last.status]?.label})` }); continue; }
        items.push({ id, name: ct.fields?.fullName?.value || email, target: email });
      }
    }
    const credits = round2(items.length * price.credits);
    const cents = round2(items.length * price.cents);
    const u = await this.#usage(ws.id, ctx.user.id);
    const blockers = [];
    if (!pstatus.usable) blockers.push(pstatus.reason);
    if (!items.length) blockers.push('Nothing eligible to process.');
    if (u.charged + u.reserved + credits > settings.monthlyCreditCap) blockers.push(`Would exceed this workspace's monthly cap (${settings.monthlyCreditCap} credits; ${round2(u.charged + u.reserved)} used or reserved).`);
    if (u.userToday + credits > settings.perUserDailyCredits) blockers.push(`Would exceed your daily limit (${settings.perUserDailyCredits} credits; ${u.userToday} used or reserved today).`);
    return {
      provider, providerLabel: p.label, simulated: p.simulated, action, unitCredits: price.credits, unitCents: price.cents, priceNote: price.note,
      items, skipped, credits, cents, estimatedCost: p.simulated ? 'Simulated — no charge' : `≈ $${(cents / 100).toFixed(2)} (upper bound; providers usually charge only on results)`,
      usage: { ...u, cap: settings.monthlyCreditCap, perUserDaily: settings.perUserDailyCredits },
      // Approval is needed when this request, or your total for today including it, passes the threshold,
      // so a large run can't be split into small ones to avoid review.
      requiresApproval: credits > 0 && (credits > settings.approvalThresholdCredits || u.userToday + credits > settings.approvalThresholdCredits), approvalThreshold: settings.approvalThresholdCredits,
      providerStatus: pstatus, blockers, canRun: !blockers.length,
    };
  }
  async requestEnrichment(ctx, workspaceId, args = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'enrich.request');
    // Cap check and reservation happen together, one request at a time per workspace.
    return this.#lock(`credits:${ws.id}`, () => this.#requestEnrichment(ctx, workspaceId, args));
  }
  async #requestEnrichment(ctx, workspaceId, { provider = 'mock', action, ids = [], confirmCredits, idempotencyKey }) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'enrich.request');
    const key = `${ws.id}:${str(idempotencyKey, 80)}`;
    if (!idempotencyKey) throw invalid('idempotencyKey is required.');
    const existing = await this.store.findOne('jobs', { idempotencyKey: key });
    if (existing) return { job: publicJob(existing), duplicate: true };
    const est = await this.#estimate(ctx, ws, { provider, action, ids });
    if (!est.canRun) throw new AppError(422, 'blocked', est.blockers.join(' '), { estimate: est });
    if (Number(confirmCredits) !== est.credits) throw new AppError(422, 'confirmation_required', `Confirm the cost by entering ${est.credits} credits.`, { estimate: est });
    const needsApproval = est.requiresApproval && !can(role, 'enrich.approve_over_threshold');
    const job = {
      id: uid('job_'), workspaceId: ws.id, type: 'enrich', provider, action, status: needsApproval ? 'awaiting_approval' : 'queued', idempotencyKey: key,
      items: est.items.map((i) => ({ id: i.id, name: i.name })), estimate: { credits: est.credits, cents: est.cents, simulated: est.simulated },
      requestedBy: ctx.user.id, requestedByName: ctx.user.name, createdAt: this.now(), attempts: 0, progress: { done: 0, failed: 0, total: est.items.length }, chargedCredits: 0, simulated: est.simulated,
    };
    try { await this.store.insert('jobs', job); } catch (e) {
      if (e.code === 'duplicate') { const j = await this.store.findOne('jobs', { idempotencyKey: key }); return { job: publicJob(j), duplicate: true }; }
      throw e;
    }
    await this.store.insert('ledger', { id: uid('lg_'), entryKey: `${job.id}:reserve`, workspaceId: ws.id, userId: ctx.user.id, jobId: job.id, provider, action, type: 'reserve', credits: est.credits, cents: est.cents, simulated: est.simulated, at: this.now() });
    await this.audit(ctx, 'enrichment.requested', { workspaceId: ws.id, targetType: 'job', targetId: job.id, details: { provider, action, items: job.items.length, credits: est.credits, status: job.status } });
    return { job: publicJob(job), duplicate: false };
  }
  async approveJob(ctx, workspaceId, jobId, opts = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'enrich.approve_over_threshold');
    return this.#lock(`credits:${ws.id}`, () => this.#approveJob(ctx, ws, jobId, opts));
  }
  async #approveJob(ctx, ws, jobId, { decision = 'approve' } = {}) {
    const job = await this.#record('jobs', jobId, ws.id, 'Job');
    if (job.status !== 'awaiting_approval') throw conflict('This job is not awaiting approval.');
    if (decision === 'approve') {
      const settings = await this.#settings(ws.id);
      const u = await this.#usage(ws.id, job.requestedBy);
      // The reservation for this job is already inside u.reserved, so the cap still holds.
      if (u.charged + u.reserved > settings.monthlyCreditCap) throw new AppError(422, 'blocked', 'Monthly cap would be exceeded.');
      const r = await this.store.update('jobs', job.id, { status: 'queued', approvedBy: ctx.user.id, approvedAt: this.now() }, { status: 'awaiting_approval' });
      if (!r) throw conflict('Job changed; refresh and retry.');
    } else {
      const r = await this.store.update('jobs', job.id, { status: 'rejected', finishedAt: this.now(), rejectedBy: ctx.user.id }, { status: 'awaiting_approval' });
      if (!r) throw conflict('Job changed; refresh and retry.');
      await this.#releaseReservation(job);
    }
    await this.audit(ctx, `job.${decision === 'approve' ? 'approved' : 'rejected'}`, { workspaceId: ws.id, targetType: 'job', targetId: job.id });
    return publicJob(await this.store.get('jobs', job.id));
  }
  async cancelJob(ctx, workspaceId, jobId) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'job.cancel');
    const job = await this.#record('jobs', jobId, ws.id, 'Job');
    if (job.requestedBy !== ctx.user.id && role !== 'admin') throw forbidden('Only the requester or an admin can cancel this job.');
    if (['queued', 'awaiting_approval'].includes(job.status)) {
      const r = await this.store.update('jobs', job.id, { status: 'cancelled', finishedAt: this.now(), cancelledBy: ctx.user.id }, { status: job.status });
      if (!r) return this.cancelJob(ctx, workspaceId, jobId);
      await this.#releaseReservation(job);
    } else if (job.status === 'running') {
      await this.store.update('jobs', job.id, { cancelRequested: true });
    } else throw conflict(`Job is already ${job.status}.`);
    await this.audit(ctx, 'job.cancelled', { workspaceId: ws.id, targetType: 'job', targetId: job.id });
    return publicJob(await this.store.get('jobs', job.id));
  }
  async listJobs(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    return (await this.store.find('jobs', { workspaceId: ws.id })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 100).map(publicJob);
  }
  async getJob(ctx, workspaceId, jobId) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    const job = await this.#record('jobs', jobId, ws.id, 'Job');
    const items = await this.store.find('job_items', { jobId: job.id });
    return { ...publicJob(job), itemResults: items.map(({ id, jobId: _j, ...r }) => r) };
  }
  async #releaseReservation(job) {
    const entries = await this.store.find('ledger', { jobId: job.id });
    const reserve = entries.filter((e) => e.type === 'reserve').reduce((s, e) => s + e.credits, 0);
    const used = entries.filter((e) => e.type !== 'reserve').reduce((s, e) => s + e.credits, 0);
    const left = round2(reserve - used);
    if (left > 0) {
      try {
        await this.store.insert('ledger', { id: uid('lg_'), entryKey: `${job.id}:release`, workspaceId: job.workspaceId, userId: job.requestedBy, jobId: job.id, provider: job.provider, action: job.action, type: 'release', credits: left, cents: 0, simulated: job.simulated, at: this.now() });
      } catch (e) { if (e.code !== 'duplicate') throw e; }
    }
  }

  // ================= Background worker =================
  // Claims one runnable job with a lease (compare-and-set), processes items idempotently, and releases.
  async runNextJob({ workerId = uid('wk_') } = {}) {
    const nowMs = this.clock();
    const candidates = [
      ...(await this.store.find('jobs', { status: 'queued' })),
      ...(await this.store.find('jobs', { status: 'running' })).filter((j) => new Date(j.leaseUntil).getTime() < nowMs),
    ].filter((j) => !j.nextRunAt || new Date(j.nextRunAt).getTime() <= nowMs).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    for (const j of candidates) {
      const claimed = await this.store.update('jobs', j.id, { status: 'running', leaseOwner: workerId, leaseUntil: new Date(nowMs + LEASE_MS).toISOString(), startedAt: j.startedAt || this.now(), attempts: (j.attempts || 0) + 1 }, { status: j.status, leaseOwner: j.leaseOwner ?? null });
      if (!claimed) continue; // another worker won
      await this.#processJob(claimed, workerId);
      return claimed.id;
    }
    return null;
  }
  async runAllJobs(opts) {
    let n = 0;
    while (n < 100 && (await this.runNextJob(opts))) n++;
    return n;
  }
  async #processJob(job, workerId) {
    const ws = await this.store.get('workspaces', job.workspaceId);
    const sysCtx = { user: { id: 'system', name: 'Background worker', orgId: ws.orgId } };
    let retryLater = false;
    for (const item of job.items) {
      const fresh = await this.store.get('jobs', job.id);
      if (fresh.leaseOwner !== workerId) return; // lease lost
      if (fresh.cancelRequested) break;
      const itemKey = item.id;
      let rec = await this.store.findOne('job_items', { jobId: job.id, itemKey });
      if (rec && ['done', 'failed', 'skipped'].includes(rec.status)) continue; // idempotent: never re-run a finished item
      if (!rec) {
        rec = { id: uid('ji_'), jobId: job.id, itemKey, name: item.name, status: 'pending', attempts: 0 };
        try { await this.store.insert('job_items', rec); } catch (e) { if (e.code !== 'duplicate') throw e; rec = await this.store.findOne('job_items', { jobId: job.id, itemKey }); }
      }
      // Claim the item (compare-and-set). If another worker holds a fresh claim it is mid-call: stop here
      // rather than calling the provider or CRM a second time.
      const fresh2 = rec.status === 'in_progress' && rec.claimedAt && this.clock() - Date.parse(rec.claimedAt) < ITEM_CLAIM_MS;
      if (fresh2 && rec.owner !== workerId) return;
      const claimed = await this.store.update('job_items', rec.id, { status: 'in_progress', owner: workerId, claimedAt: this.now() }, { status: rec.status, owner: rec.owner ?? null });
      if (!claimed) return;
      await this.store.update('jobs', job.id, { leaseUntil: new Date(this.clock() + LEASE_MS).toISOString() }, { leaseOwner: workerId });
      const attempt = (rec.attempts || 0) + 1;
      try {
        const result = job.type === 'crm_sync' ? await this.#crmItem(sysCtx, ws, job, item, attempt) : await this.#enrichItem(sysCtx, ws, job, item, attempt);
        if (result.charge) {
          try {
            await this.store.insert('ledger', { id: uid('lg_'), entryKey: `${job.id}:${itemKey}:charge`, workspaceId: ws.id, userId: job.requestedBy, jobId: job.id, provider: job.provider, action: job.action, type: 'charge', credits: result.charge.credits, cents: result.charge.cents, simulated: job.simulated, at: this.now() });
          } catch (e) { if (e.code !== 'duplicate') throw e; } // already charged on a previous (lost) attempt
        }
        await this.store.update('job_items', rec.id, { status: result.status || 'done', attempts: attempt, summary: result.summary, finishedAt: this.now() });
      } catch (e) {
        const pe = e instanceof ProviderError ? e : null;
        if (pe?.retryable && attempt < MAX_ITEM_ATTEMPTS) {
          await this.store.update('job_items', rec.id, { status: 'retrying', attempts: attempt, error: pe.message });
          retryLater = true;
          break; // back off the whole job; remaining items resume next run
        }
        await this.store.update('job_items', rec.id, { status: 'failed', attempts: attempt, error: pe ? pe.message : 'Unexpected error while processing this item.', finishedAt: this.now() });
        if (!pe) console.error('[job item error]', job.id, e?.message);
      }
    }
    const items = await this.store.find('job_items', { jobId: job.id });
    const done = items.filter((i) => ['done', 'skipped'].includes(i.status)).length, failed = items.filter((i) => i.status === 'failed').length;
    const charged = (await this.store.find('ledger', { jobId: job.id })).filter((e) => e.type === 'charge').reduce((s, e) => s + e.credits, 0);
    const cur = await this.store.get('jobs', job.id);
    if (retryLater && !cur.cancelRequested) {
      const backoff = Math.min(300000, 2000 * 2 ** ((cur.attempts || 1) - 1));
      await this.store.update('jobs', job.id, { status: 'queued', leaseOwner: null, leaseUntil: null, nextRunAt: new Date(this.clock() + backoff).toISOString(), progress: { done, failed, total: job.items.length }, chargedCredits: round2(charged), lastError: 'Provider asked us to slow down or was unavailable; will retry automatically.' }, { leaseOwner: workerId });
      return;
    }
    const status = cur.cancelRequested ? 'cancelled' : failed && done ? 'partially_failed' : failed ? 'failed' : 'succeeded';
    const fin = await this.store.update('jobs', job.id, { status, leaseOwner: null, leaseUntil: null, finishedAt: this.now(), progress: { done, failed, total: job.items.length }, chargedCredits: round2(charged) }, { leaseOwner: workerId });
    if (!fin) return; // lease lost: the worker that holds it now finishes the job
    if (job.type === 'enrich') await this.#releaseReservation(job);
    if (job.type === 'crm_sync') await this.store.update('crm_batches', job.batchId, { status: status === 'succeeded' ? 'completed' : status, finishedAt: this.now() });
    await this.audit(sysCtx, `job.${status}`, { workspaceId: ws.id, targetType: 'job', targetId: job.id, details: { done, failed, charged: round2(charged) } });
  }
  async #enrichItem(ctx, ws, job, item, attempt) {
    const p = this.providers[job.provider];
    const settings = await this.#settings(ws.id);
    // Re-verify at execution time: provider may have been disabled since the request.
    const conn = await this.store.findOne('connections', { workspaceId: ws.id, provider: job.provider });
    const ps = this.#providerStatus(job.provider, settings, !!conn);
    if (!ps.usable) throw new ProviderError('blocked', `Provider no longer usable: ${ps.reason}`);
    const apiKey = p.simulated ? null : await this.#secret(ws.id, job.provider);
    const price = p.pricing[job.action];
    if (job.action === 'domain_search') {
      const c = await this.store.get('companies', item.id);
      if (!c || c.workspaceId !== ws.id) return { status: 'skipped', summary: 'Company no longer exists' };
      if (c.suppressed) return { status: 'skipped', summary: 'Company suppressed after request' };
      const res = await p.domainSearch({ domain: c.domain }, { apiKey, attempt });
      const idx = await this.#indexWorkspace(ws.id);
      const prov = { sourceType: p.sourceType, sourceLabel: p.simulated ? `${p.label}` : p.label, sourceUrl: null, retrievedAt: this.now(), sourceRef: `domain search: ${c.domain}` };
      const counts = { created: 0, updated: 0, unchanged: 0, skipped_deleted: 0, suppressed: 0 };
      for (const person of res.people) {
        const contact = {
          fullName: person.fullName, firstName: person.firstName, lastName: person.lastName, title: person.title, seniority: person.seniority,
          email: person.email, linkedinUrl: person.linkedinUrl,
        };
        const o = await this.#upsertCandidate(ctx, ws, idx, { company: null, contact: { ...contact } }, { ...prov, sourceUrl: person.sources?.[0]?.uri || null }, 'provider_supplied', { companyDomain: c.domain });
        if (o.contactId) {
          const ct = await this.store.get('contacts', o.contactId);
          if (!ct.companyId) await this.store.update('contacts', ct.id, { companyId: c.id });
          if (ct.fields?.email) {
            ct.fields.email.providerConfidence = person.confidence ?? null;
            ct.fields.email.providerSources = person.sources || [];
            await this.store.update('contacts', ct.id, { fields: ct.fields });
          }
        }
        counts[o.contact] = (counts[o.contact] || 0) + 1;
        if (o.contactSuppressed) counts.suppressed++;
      }
      const enrichments = [...(c.enrichments || []), { provider: job.provider, action: job.action, at: this.now(), found: res.people.length, simulated: p.simulated }];
      await this.store.update('companies', c.id, { enrichments });
      return { charge: res.chargeable ? { credits: price.credits, cents: price.cents } : null, summary: `${res.people.length} people returned (${counts.created} new, ${counts.updated} updated, ${counts.skipped_deleted} blocked by deletion records, ${counts.suppressed} suppressed)` };
    }
    // email_verify
    const ct = await this.store.get('contacts', item.id);
    if (!ct || ct.workspaceId !== ws.id) return { status: 'skipped', summary: 'Contact no longer exists' };
    if (ct.suppressed) return { status: 'skipped', summary: 'Contact suppressed after request' };
    const email = ct.fields?.email?.value;
    if (!email) return { status: 'skipped', summary: 'No email' };
    const res = await p.verifyEmail({ email }, { apiKey, attempt });
    const check = { status: res.status, raw: res.raw, score: res.score, provider: job.provider, simulated: p.simulated, at: this.now() };
    ct.fields.email.checks = [...(ct.fields.email.checks || []), check].slice(-10);
    await this.store.update('contacts', ct.id, { fields: ct.fields, updatedAt: this.now() });
    await this.#history(ctx, ws.id, 'contact', ct.id, [{ field: 'email.verification', old: null, new: res.status, source: p.label }]);
    return { charge: res.chargeable ? { credits: price.credits, cents: price.cents } : null, summary: `${VERIFICATION[res.status]?.label || res.status}${p.simulated ? ' (simulated)' : ''}` };
  }

  // ================= Prospects =================
  async saveProspect(ctx, workspaceId, { contactId, companyId, icpId }) {
    const { ws } = await this.#access(ctx, workspaceId, 'prospect.write');
    const icp = await this.#record('icps', icpId, ws.id, 'Profile');
    let contact = null, company = null;
    if (contactId) { contact = await this.#record('contacts', contactId, ws.id, 'Contact'); if (contact.companyId) company = await this.store.get('companies', contact.companyId); }
    else if (companyId) { if (icp.track === 'recruit') throw invalid('Recruitment prospects must be people, not companies.'); company = await this.#record('companies', companyId, ws.id, 'Company'); }
    else throw invalid('Choose a contact or company to save.');
    if (contact?.suppressed || company?.suppressed) throw new AppError(422, 'suppressed', 'This record is on a suppression list and cannot be saved as a prospect.');
    const subjectKey = `${icp.track}:${contact?.id || 'co:' + company.id}`;
    const exists = await this.store.findOne('prospects', { workspaceId: ws.id, subjectKey });
    if (exists) throw conflict('Already saved as a prospect in this pipeline.', { prospectId: exists.id });
    const fit = evaluateFit(icp, company, contact);
    const p = {
      id: uid('pr_'), workspaceId: ws.id, subjectKey, track: icp.track, icpId: icp.id, icpName: icp.name, contactId: contact?.id || null, companyId: company?.id || null,
      ownerId: ctx.user.id, ownerName: ctx.user.name, qualification: 'new', stage: PIPELINES[icp.track].stages[0], fitSnapshot: { score: fit.score, band: fit.band, coverage: fit.coverage, at: this.now() },
      nextStep: '', nextStepDue: null, createdAt: this.now(), updatedAt: this.now(), lastActivityAt: this.now(), synthetic: !!(contact?.synthetic || company?.synthetic),
    };
    try { await this.store.insert('prospects', p); } catch (e) { if (e.code === 'duplicate') throw conflict('Already saved as a prospect in this pipeline.'); throw e; }
    await this.#activity(ctx, ws.id, p.id, 'created', `Saved to ${PIPELINES[p.track].label} pipeline using profile "${icp.name}"`);
    await this.audit(ctx, 'prospect.saved', { workspaceId: ws.id, targetType: 'prospect', targetId: p.id });
    return p;
  }
  async listProspects(ctx, workspaceId, f = {}) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'workspace.read');
    const settings = await this.#settings(ws.id);
    let ps = await this.store.find('prospects', { workspaceId: ws.id });
    if (f.track) ps = ps.filter((p) => p.track === f.track);
    if (f.stage) ps = ps.filter((p) => p.stage === f.stage);
    if (f.qualification) ps = ps.filter((p) => p.qualification === f.qualification);
    if (f.ownerId) ps = ps.filter((p) => p.ownerId === f.ownerId);
    if (f.listId) { const l = await this.#record('lists', f.listId, ws.id, 'List'); ps = ps.filter((p) => l.prospectIds.includes(p.id)); }
    const out = [];
    for (const p of ps) {
      const contact = p.contactId ? await this.store.get('contacts', p.contactId) : null;
      const company = p.companyId ? await this.store.get('companies', p.companyId) : null;
      const suppressed = contact?.suppressed || company?.suppressed || null;
      if (suppressed && f.excludeSuppressed) continue;
      const cv = this.#presentContact(contact, settings, role);
      out.push({ ...p, suppressed, name: cv?.name || company?.fields?.name?.value, title: contact?.fields?.title?.value, companyName: company?.fields?.name?.value || company?.domain, email: cv?.fields?.email || null, synthetic: p.synthetic });
    }
    const q = str(f.q, 100).toLowerCase();
    return out.filter((p) => !q || [p.name, p.companyName, p.title].some((x) => String(x || '').toLowerCase().includes(q))).sort((a, b) => (a.lastActivityAt < b.lastActivityAt ? 1 : -1));
  }
  async getProspect(ctx, workspaceId, id) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'workspace.read');
    const settings = await this.#settings(ws.id);
    const p = await this.#record('prospects', id, ws.id, 'Prospect');
    const contact = p.contactId ? await this.store.get('contacts', p.contactId) : null;
    const company = p.companyId ? await this.store.get('companies', p.companyId) : null;
    const icp = await this.store.get('icps', p.icpId);
    const fit = icp ? evaluateFit(icp, company, contact) : null;
    const notes = (await this.store.find('notes', { workspaceId: ws.id, prospectId: p.id })).sort((a, b) => (a.at < b.at ? 1 : -1));
    const tasks = (await this.store.find('tasks', { workspaceId: ws.id })).filter((t) => t.prospectId === p.id);
    const activity = (await this.store.find('activities', { workspaceId: ws.id, subjectId: p.id })).sort((a, b) => (a.at < b.at ? 1 : -1));
    const drafts = (await this.store.find('drafts', { workspaceId: ws.id, prospectId: p.id })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const research = company ? (await this.store.find('research', { workspaceId: ws.id, companyId: company.id })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0] || null : null;
    const ids = [contact?.id, company?.id].filter(Boolean);
    const history = (await this.store.find('field_history', { workspaceId: ws.id })).filter((h) => ids.includes(h.entityId)).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 100);
    const lists = (await this.store.find('lists', { workspaceId: ws.id })).filter((l) => l.prospectIds.includes(p.id)).map((l) => ({ id: l.id, name: l.name }));
    const dupes = contact ? await this.#duplicatesFor(ws.id, contact) : [];
    if (!can(role, 'contact.reveal')) for (const h of history) if (/email|phone|linkedin/i.test(h.field)) { h.old = h.old ? '•••' : h.old; h.new = h.new ? '•••' : h.new; }
    return {
      prospect: p, contact: this.#presentContact(contact, settings, role), company: this.#presentCompany(company, settings), fit, notes, tasks, activity, drafts, research, history, lists,
      duplicates: dupes.map((d) => ({ id: d.id, name: d.fields?.fullName?.value, title: d.fields?.title?.value })),
      suppressed: contact?.suppressed || company?.suppressed || null, stages: PIPELINES[p.track].stages,
    };
  }
  async updateProspect(ctx, workspaceId, id, patch = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'prospect.write');
    const p = await this.#record('prospects', id, ws.id, 'Prospect');
    const upd = {};
    const changes = [];
    if (patch.stage !== undefined && patch.stage !== p.stage) {
      if (!PIPELINES[p.track].stages.includes(patch.stage)) throw invalid('Unknown stage for this pipeline.');
      if (['approved', 'in_crm'].includes(patch.stage)) throw invalid('Approved and In CRM are set by the approval and CRM sync steps.');
      if (['approved', 'in_crm'].includes(p.stage) === false && ['conversation', 'proposal', 'won', 'interview', 'joined'].includes(patch.stage) && p.qualification !== 'approved') throw invalid('Approve this prospect before moving it into active conversation stages.');
      upd.stage = patch.stage; changes.push(`Stage → ${patch.stage}`);
    }
    if (patch.ownerId !== undefined && patch.ownerId !== p.ownerId) {
      const members = await this.listMembers(ctx, ws.id);
      const m = members.find((x) => x.userId === patch.ownerId);
      if (!m || !['admin', 'prospector', 'reviewer'].includes(m.role)) throw invalid('Owner must be a workspace member who can work prospects.');
      upd.ownerId = m.userId; upd.ownerName = m.name; changes.push(`Owner → ${m.name}`);
    }
    if (patch.nextStep !== undefined) { upd.nextStep = str(patch.nextStep, 300); changes.push('Next step updated'); }
    if (patch.nextStepDue !== undefined) upd.nextStepDue = patch.nextStepDue ? str(patch.nextStepDue, 10) : null;
    if (!Object.keys(upd).length) return p;
    upd.updatedAt = upd.lastActivityAt = this.now();
    const r = await this.store.update('prospects', p.id, upd);
    await this.#activity(ctx, ws.id, p.id, 'updated', changes.join('; '));
    return r;
  }
  async qualifyProspect(ctx, workspaceId, id, { decision, reason }) {
    const { ws } = await this.#access(ctx, workspaceId, 'prospect.qualify');
    const p = await this.#record('prospects', id, ws.id, 'Prospect');
    if (!['qualified', 'rejected', 'new'].includes(decision)) throw invalid('Decision must be qualified, rejected or new.');
    if (p.qualification === 'approved' && decision !== 'rejected') throw conflict('Already approved.');
    await this.#assertNotSuppressed(p);
    const stages = PIPELINES[p.track].stages;
    const upd = { qualification: decision, qualifiedBy: ctx.user.id, qualifiedAt: this.now(), qualificationReason: str(reason, 500), updatedAt: this.now(), lastActivityAt: this.now() };
    if (decision === 'qualified') upd.stage = 'qualified';
    if (decision === 'rejected') upd.stage = 'not_a_fit';
    if (decision === 'new') upd.stage = stages[0];
    if (decision !== 'approved') { upd.approvedBy = null; upd.approvedAt = null; }
    await this.store.update('prospects', p.id, upd);
    await this.#activity(ctx, ws.id, p.id, 'qualification', `Marked ${decision}${reason ? `: ${str(reason, 200)}` : ''}`);
    await this.audit(ctx, 'prospect.qualification', { workspaceId: ws.id, targetType: 'prospect', targetId: p.id, details: { decision } });
    return this.store.get('prospects', p.id);
  }
  async approveProspect(ctx, workspaceId, id, { decision = 'approved', note } = {}) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'prospect.approve');
    const p = await this.#record('prospects', id, ws.id, 'Prospect');
    if (p.qualification !== 'qualified') throw conflict('Only qualified prospects can be reviewed.');
    if (p.qualifiedBy === ctx.user.id && role !== 'admin') throw forbidden('A different person must review a prospect you qualified.');
    await this.#assertNotSuppressed(p);
    const upd = decision === 'approved'
      ? { qualification: 'approved', stage: 'approved', approvedBy: ctx.user.id, approvedByName: ctx.user.name, approvedAt: this.now() }
      : { qualification: 'new', stage: PIPELINES[p.track].stages[1], reviewNote: str(note, 500) };
    await this.store.update('prospects', p.id, { ...upd, updatedAt: this.now(), lastActivityAt: this.now() });
    await this.#activity(ctx, ws.id, p.id, 'review', decision === 'approved' ? 'Approved for export / CRM' : `Sent back for more research${note ? `: ${str(note, 200)}` : ''}`);
    await this.audit(ctx, `prospect.${decision === 'approved' ? 'approved' : 'returned'}`, { workspaceId: ws.id, targetType: 'prospect', targetId: p.id });
    return this.store.get('prospects', p.id);
  }
  async #assertNotSuppressed(p) {
    const c = p.contactId ? await this.store.get('contacts', p.contactId) : null;
    const co = p.companyId ? await this.store.get('companies', p.companyId) : null;
    if (c?.suppressed || co?.suppressed) throw new AppError(422, 'suppressed', 'This record is suppressed.');
  }
  async deleteProspect(ctx, workspaceId, id) {
    const { ws } = await this.#access(ctx, workspaceId, 'prospect.write');
    const p = await this.#record('prospects', id, ws.id, 'Prospect');
    await this.#purgeProspect(ws.id, p.id);
    await this.audit(ctx, 'prospect.removed', { workspaceId: ws.id, targetType: 'prospect', targetId: p.id });
    return { ok: true };
  }
  async #purgeProspect(wsId, pid) {
    for (const c of ['notes', 'drafts']) for (const r of await this.store.find(c, { workspaceId: wsId, prospectId: pid })) await this.store.delete(c, r.id);
    for (const t of (await this.store.find('tasks', { workspaceId: wsId })).filter((t) => t.prospectId === pid)) await this.store.delete('tasks', t.id);
    for (const a of await this.store.find('activities', { workspaceId: wsId, subjectId: pid })) await this.store.delete('activities', a.id);
    for (const l of await this.store.find('lists', { workspaceId: wsId })) if (l.prospectIds.includes(pid)) await this.store.update('lists', l.id, { prospectIds: l.prospectIds.filter((x) => x !== pid) });
    await this.store.delete('prospects', pid);
  }

  // ================= Corrections, duplicates, merge =================
  async correctField(ctx, workspaceId, { entityType, id, field, value, status = 'unknown', note }) {
    const { ws } = await this.#access(ctx, workspaceId, 'prospect.correct');
    const coll = entityType === 'company' ? 'companies' : entityType === 'contact' ? 'contacts' : null;
    if (!coll) throw invalid('Unknown record type.');
    const allowed = entityType === 'company' ? COMPANY_FIELDS : [...CONTACT_FIELDS, 'firstName', 'lastName'];
    if (isProhibitedField(field) || !allowed.includes(field)) throw invalid(`"${field}" cannot be edited here.`);
    if (!['unknown', 'source_confirmed', 'invalid'].includes(status)) throw invalid('Status must be unknown, source_confirmed or invalid.');
    if (status === 'source_confirmed' && !str(note, 300)) throw invalid('Say where you confirmed it (e.g., "firm website team page, 2026-10-26").');
    const e = await this.#record(coll, id, ws.id, entityType === 'company' ? 'Company' : 'Contact');
    let v = value;
    if (field === 'email') { v = value === '' || value == null ? '' : normEmail(value); if (value && !v) throw invalid('Invalid email.'); }
    if (field === 'phone') { v = value === '' || value == null ? '' : normPhone(value); if (value && !v) throw invalid('Invalid phone.'); }
    if (field === 'website') { const d = normDomain(value); v = d ? 'https://' + d : ''; }
    if (['employees', 'aum', 'clients', 'yearsExperience'].includes(field) && v !== '') { v = Number(v); if (!Number.isFinite(v)) throw invalid('Must be a number.'); }
    if (typeof v === 'string') v = str(v, 300);
    const old = e.fields?.[field]?.value;
    e.fields ||= {};
    if (v === '' || v == null) delete e.fields[field];
    else e.fields[field] = { value: v, sourceType: 'user_entry', sourceLabel: `Corrected by ${ctx.user.name}`, sourceUrl: null, retrievedAt: this.now(), status, locked: true, note: str(note, 300), correctedBy: ctx.user.id };
    if (field === 'website') e.domain = normDomain(v) || null;
    e.updatedAt = this.now();
    await this.store.replace(coll, e.id, e);
    await this.#history(ctx, ws.id, entityType, e.id, [{ field, old, new: v, source: 'user correction', note: str(note, 300) }]);
    await this.audit(ctx, 'record.corrected', { workspaceId: ws.id, targetType: entityType, targetId: e.id, details: { field } });
    // Any change to an identifier (email, phone, LinkedIn, name, website) re-checks suppression and
    // deletion records, in both directions.
    await this.#refreshSuppression(ws, entityType, e.id);
    return { ok: true };
  }
  async #refreshSuppression(ws, type, id) {
    const label = (hit) => (hit ? { reason: hit.type === 'tombstone' ? 'Matches a deletion record' : hit.reason, at: this.now(), kind: hit.matchedKind, scope: hit.scopeKey.startsWith('org:') ? 'org' : 'workspace' } : null);
    if (type === 'company') {
      const c = await this.store.get('companies', id);
      const hit = c?.domain ? await this.#suppressionHit(ws, [['domain', c.domain]]) : null;
      await this.store.update('companies', id, { suppressed: label(hit) });
      for (const ct of await this.store.find('contacts', { workspaceId: ws.id, companyId: id })) await this.#refreshSuppression(ws, 'contact', ct.id);
      return;
    }
    const ct = await this.store.get('contacts', id);
    if (!ct) return;
    const co = ct.companyId ? await this.store.get('companies', ct.companyId) : null;
    const hit = await this.#suppressionHit(ws, this.#personPairs(ct.fields, co?.domain));
    await this.store.update('contacts', id, { suppressed: label(hit) });
  }
  async #duplicatesFor(wsId, contact) {
    const all = await this.store.find('contacts', { workspaceId: wsId });
    const nm = normName(contact.fields?.fullName?.value);
    const em = normEmail(contact.fields?.email?.value);
    return all.filter((o) => o.id !== contact.id && ((em && normEmail(o.fields?.email?.value) === em) || (nm && normName(o.fields?.fullName?.value) === nm && o.companyId && o.companyId === contact.companyId)));
  }
  async findDuplicates(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    const contacts = await this.store.find('contacts', { workspaceId: ws.id });
    const companies = await this.store.find('companies', { workspaceId: ws.id });
    const groups = [];
    const byKey = new Map();
    for (const c of contacts) {
      const nm = normName(c.fields?.fullName?.value);
      if (nm && c.companyId) { const k = 'p|' + nm + '|' + c.companyId; byKey.set(k, [...(byKey.get(k) || []), c]); }
    }
    for (const [, g] of byKey) if (g.length > 1) groups.push({ type: 'contact', reason: 'Same name at the same company', records: g.map((c) => ({ id: c.id, name: c.fields?.fullName?.value, title: c.fields?.title?.value, sources: c.sources?.map((s) => s.sourceLabel) })) });
    const cByName = new Map();
    for (const c of companies) {
      const nm = normName(c.fields?.name?.value);
      if (nm) { const k = nm + '|' + (c.fields?.state?.value || ''); cByName.set(k, [...(cByName.get(k) || []), c]); }
    }
    for (const [, g] of cByName) if (g.length > 1) groups.push({ type: 'company', reason: 'Same name and state', records: g.map((c) => ({ id: c.id, name: c.fields?.name?.value, domain: c.domain, sources: c.sources?.map((s) => s.sourceLabel) })) });
    return groups;
  }
  async mergeRecords(ctx, workspaceId, { type, keepId, mergeId }) {
    const { ws } = await this.#access(ctx, workspaceId, 'prospect.merge');
    const coll = type === 'company' ? 'companies' : 'contacts';
    if (keepId === mergeId) throw invalid('Choose two different records.');
    const keep = await this.#record(coll, keepId, ws.id, 'Record');
    const drop = await this.#record(coll, mergeId, ws.id, 'Record');
    const changes = [];
    for (const [k, f] of Object.entries(drop.fields || {})) {
      if (!keep.fields[k]) { keep.fields[k] = f; changes.push({ field: k, old: null, new: f.value, source: 'merge' }); }
    }
    keep.altKeys = [...new Set([...(keep.altKeys || []), drop.dedupeKey, ...(drop.altKeys || [])])].filter((k) => k && k !== keep.dedupeKey);
    keep.sources = [...(keep.sources || []), ...(drop.sources || [])];
    keep.mergedFrom = [...(keep.mergedFrom || []), { id: drop.id, at: this.now(), by: ctx.user.id }];
    if (drop.suppressed && !keep.suppressed) keep.suppressed = drop.suppressed;
    if (type === 'company' && !keep.domain && drop.domain) keep.domain = drop.domain;
    await this.store.delete(coll, drop.id);
    await this.store.replace(coll, keep.id, keep);
    // Re-point dependents.
    if (type === 'company') {
      for (const c of await this.store.find('contacts', { workspaceId: ws.id, companyId: drop.id })) await this.store.update('contacts', c.id, { companyId: keep.id });
      for (const r of await this.store.find('research', { workspaceId: ws.id, companyId: drop.id })) await this.store.update('research', r.id, { companyId: keep.id });
    }
    const field = type === 'company' ? 'companyId' : 'contactId';
    const prospects = await this.store.find('prospects', { workspaceId: ws.id });
    for (const p of prospects.filter((x) => x[field] === drop.id)) {
      const newKey = type === 'contact' ? `${p.track}:${keep.id}` : p.contactId ? p.subjectKey : `${p.track}:co:${keep.id}`;
      const clash = prospects.find((x) => x.id !== p.id && x.subjectKey === newKey);
      if (clash) {
        for (const c of ['notes', 'drafts']) for (const r of await this.store.find(c, { workspaceId: ws.id, prospectId: p.id })) await this.store.update(c, r.id, { prospectId: clash.id });
        for (const t of (await this.store.find('tasks', { workspaceId: ws.id })).filter((t) => t.prospectId === p.id)) await this.store.update('tasks', t.id, { prospectId: clash.id });
        await this.#activity(ctx, ws.id, clash.id, 'merge', 'Merged a duplicate prospect into this record');
        await this.#purgeProspect(ws.id, p.id);
      } else {
        await this.store.update('prospects', p.id, { [field]: keep.id, subjectKey: newKey });
        await this.#activity(ctx, ws.id, p.id, 'merge', 'Underlying duplicate record merged');
      }
    }
    await this.#history(ctx, ws.id, type, keep.id, changes);
    await this.audit(ctx, 'record.merged', { workspaceId: ws.id, targetType: type, targetId: keep.id, details: { mergedId: drop.id } });
    return { keptId: keep.id, fieldsAdded: changes.length };
  }

  // ================= Notes, tasks, lists =================
  async addNote(ctx, workspaceId, prospectId, { body }) {
    const { ws } = await this.#access(ctx, workspaceId, 'note.write');
    const p = await this.#record('prospects', prospectId, ws.id, 'Prospect');
    const b = str(body, 5000);
    if (!b) throw invalid('Note is empty.');
    const warnings = p.track === 'recruit' && RECRUIT_NOTE_TERMS.test(b) ? ['This note mentions a personal characteristic (such as age, family, health or background). Recruitment decisions must rest on professional experience only; consider rewording.'] : [];
    const n = { id: uid('nt_'), workspaceId: ws.id, prospectId: p.id, kind: 'user_note', body: b, authorId: ctx.user.id, authorName: ctx.user.name, at: this.now(), warnings };
    await this.store.insert('notes', n);
    await this.store.update('prospects', p.id, { lastActivityAt: this.now() });
    await this.#activity(ctx, ws.id, p.id, 'note', 'Added a note');
    return n;
  }
  async createTask(ctx, workspaceId, { prospectId, title, due, assigneeId }) {
    const { ws } = await this.#access(ctx, workspaceId, 'task.write');
    if (prospectId) await this.#record('prospects', prospectId, ws.id, 'Prospect');
    const t = str(title, 200);
    if (!t) throw invalid('Task title is required.');
    let assignee = { userId: ctx.user.id, name: ctx.user.name };
    if (assigneeId && assigneeId !== ctx.user.id) {
      const m = (await this.listMembers(ctx, ws.id)).find((x) => x.userId === assigneeId);
      if (!m) throw invalid('Assignee must be a member of this workspace.');
      assignee = { userId: m.userId, name: m.name };
    }
    const task = { id: uid('tk_'), workspaceId: ws.id, prospectId: prospectId || null, title: t, due: due ? str(due, 10) : null, assigneeId: assignee.userId, assigneeName: assignee.name, done: false, createdAt: this.now(), createdBy: ctx.user.id };
    await this.store.insert('tasks', task);
    if (prospectId) await this.#activity(ctx, ws.id, prospectId, 'task', `Task: ${t}`);
    return task;
  }
  async updateTask(ctx, workspaceId, id, { done, title, due }) {
    const { ws } = await this.#access(ctx, workspaceId, 'task.write');
    const t = await this.#record('tasks', id, ws.id, 'Task');
    const upd = {};
    if (done !== undefined) { upd.done = !!done; upd.doneAt = done ? this.now() : null; }
    if (title !== undefined) upd.title = str(title, 200) || t.title;
    if (due !== undefined) upd.due = due ? str(due, 10) : null;
    const r = await this.store.update('tasks', t.id, upd);
    if (t.prospectId && done) await this.#activity(ctx, ws.id, t.prospectId, 'task', `Completed: ${t.title}`);
    return r;
  }
  async listTasks(ctx, workspaceId, { mine, open } = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    let ts = await this.store.find('tasks', { workspaceId: ws.id });
    if (mine) ts = ts.filter((t) => t.assigneeId === ctx.user.id);
    if (open) ts = ts.filter((t) => !t.done);
    const ps = new Map((await this.store.find('prospects', { workspaceId: ws.id })).map((p) => [p.id, p]));
    const out = [];
    for (const t of ts) {
      const p = ps.get(t.prospectId);
      let label = null;
      if (p) { const c = p.contactId ? await this.store.get('contacts', p.contactId) : null; const co = p.companyId ? await this.store.get('companies', p.companyId) : null; label = c?.fields?.fullName?.value || co?.fields?.name?.value; }
      out.push({ ...t, prospectLabel: label, track: p?.track });
    }
    return out.sort((a, b) => (a.done - b.done) || String(a.due || '9999').localeCompare(String(b.due || '9999')));
  }
  async createList(ctx, workspaceId, { name, track }) {
    const { ws } = await this.#access(ctx, workspaceId, 'list.write');
    const l = { id: uid('ls_'), workspaceId: ws.id, name: str(name, 120) || 'Untitled list', track: track === 'recruit' ? 'recruit' : 'client', prospectIds: [], createdBy: ctx.user.id, createdAt: this.now() };
    await this.store.insert('lists', l);
    return l;
  }
  async updateList(ctx, workspaceId, id, { add = [], remove = [], name }) {
    const { ws } = await this.#access(ctx, workspaceId, 'list.write');
    const l = await this.#record('lists', id, ws.id, 'List');
    const ids = new Set(l.prospectIds);
    for (const pid of arr(add)) {
      const p = await this.#record('prospects', pid, ws.id, 'Prospect');
      if (p.track !== l.track) throw invalid('Client-acquisition and recruitment prospects are kept in separate lists.');
      ids.add(p.id);
    }
    for (const pid of arr(remove)) ids.delete(pid);
    return this.store.update('lists', l.id, { prospectIds: [...ids], ...(name ? { name: str(name, 120) } : {}) });
  }
  async listLists(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    return this.store.find('lists', { workspaceId: ws.id });
  }
  async deleteList(ctx, workspaceId, id) {
    const { ws } = await this.#access(ctx, workspaceId, 'list.write');
    const l = await this.#record('lists', id, ws.id, 'List');
    await this.store.delete('lists', l.id);
    return { ok: true };
  }

  // ================= Research summaries & drafts =================
  async generateResearch(ctx, workspaceId, companyId) {
    const { ws } = await this.#access(ctx, workspaceId, 'draft.write');
    const c = await this.#record('companies', companyId, ws.id, 'Company');
    const contacts = await this.store.find('contacts', { workspaceId: ws.id, companyId: c.id });
    const s = buildResearchSummary(c, contacts.filter((x) => !x.suppressed));
    let aiText = null;
    if (this.ai && s.facts.length) {
      try {
        aiText = await this.ai.summarize({ facts: s.facts.map((f, i) => `[${i + 1}] ${f.text}`) });
        if (aiText && !checkDraft(aiText).ok) aiText = null;
      } catch { aiText = null; }
    }
    const doc = { id: uid('rs_'), workspaceId: ws.id, companyId: c.id, kind: aiText ? 'ai_summary' : 'template_summary', text: aiText || s.text, facts: s.facts, gaps: s.gaps, disclaimer: aiText ? 'AI-generated wording from the cited facts below. Check it before relying on it.' : s.disclaimer, createdBy: ctx.user.id, createdAt: this.now() };
    await this.store.insert('research', doc);
    return doc;
  }
  async generateDraft(ctx, workspaceId, prospectId) {
    const { ws } = await this.#access(ctx, workspaceId, 'draft.write');
    const p = await this.#record('prospects', prospectId, ws.id, 'Prospect');
    await this.#assertNotSuppressed(p);
    const contact = p.contactId ? await this.store.get('contacts', p.contactId) : null;
    if (!contact) throw invalid('Drafts need a named contact. Add or find a decision-maker first.');
    const company = p.companyId ? await this.store.get('companies', p.companyId) : null;
    if (company?.international) throw new AppError(422, 'jurisdiction', 'This firm is outside the US. GDPR/UK rules may apply, so drafting is blocked until your counsel approves a lawful-basis assessment and notice.');
    const settings = await this.#settings(ws.id);
    const d = buildIntroDraft({ senderAddress: settings.senderAddress, track: p.track, company, contact, senderName: settings.senderName || ctx.user.name, senderOrg: settings.senderOrg || (await this.store.get('orgs', ws.orgId))?.name });
    const doc = { id: uid('dr_'), workspaceId: ws.id, prospectId: p.id, kind: 'ai_suggestion', method: d.method, subject: d.subject, body: d.body, citations: d.citations, check: d.check, sendable: false, createdBy: ctx.user.id, createdAt: this.now(), label: 'Draft only. This version cannot send email, call, or enroll anyone in a sequence.' };
    await this.store.insert('drafts', doc);
    await this.#activity(ctx, ws.id, p.id, 'draft', 'Generated an introduction draft (not sent)');
    return doc;
  }
  async updateDraft(ctx, workspaceId, id, { subject, body }) {
    const { ws } = await this.#access(ctx, workspaceId, 'draft.write');
    const d = await this.#record('drafts', id, ws.id, 'Draft');
    const b = str(body, 5000);
    return this.store.update('drafts', d.id, { subject: str(subject, 200) || d.subject, body: b, check: checkDraft(b), editedBy: ctx.user.id, editedAt: this.now(), kind: 'user_edited_draft' });
  }

  // ================= Export (GHL CSV) =================
  async #exportRows(ws, prospectIds, settings) {
    const rows = [], excluded = [];
    for (const id of [...new Set(arr(prospectIds))]) {
      const p = await this.store.get('prospects', id);
      if (!p || p.workspaceId !== ws.id) { excluded.push({ id, reason: 'Not found in this workspace' }); continue; }
      const contact = p.contactId ? await this.store.get('contacts', p.contactId) : null;
      const company = p.companyId ? await this.store.get('companies', p.companyId) : null;
      const name = contact?.fields?.fullName?.value || company?.fields?.name?.value;
      if (p.qualification !== 'approved') { excluded.push({ id, name, reason: 'Not approved by a reviewer' }); continue; }
      if (contact?.suppressed || company?.suppressed) { excluded.push({ id, name, reason: 'Suppressed' }); continue; }
      const sup = contact ? await this.#suppressionHit(ws, this.#personPairs(contact.fields, company?.domain)) : company?.domain ? await this.#suppressionHit(ws, [['domain', company.domain]]) : null;
      if (sup) { excluded.push({ id, name, reason: 'On a suppression list' }); continue; }
      const r = { ...this.#restrictions(contact || {}), ...{} };
      const rc = this.#restrictions(company || {});
      if (!r.export || !rc.export) { excluded.push({ id, name, reason: 'Source license does not permit export' }); continue; }
      const allowedFields = new Set(['fullName', 'firstName', 'lastName', 'city', 'state', 'name', 'website']);
      for (const [k, on] of Object.entries(settings.exportFields)) if (on) allowedFields.add(k);
      const warnings = [];
      const emailStatus = contact?.fields?.email ? this.#fieldView(contact.fields.email, settings).status : null;
      if (emailStatus === 'invalid') { allowedFields.delete('email'); warnings.push('Email marked invalid and left blank'); }
      if (!contact?.fields?.email && !contact?.fields?.phone && !contact?.fields?.fullName) warnings.push('No contact person; company-only row');
      const provenance = [...new Set([...(contact?.sources || []), ...(company?.sources || [])].map((s) => s.sourceLabel))].join('; ');
      // Synthetic or simulated records never reach a live CRM, even if every field was later corrected.
      const synthetic = !!(p.synthetic || contact?.synthetic || company?.synthetic || [...(contact?.sources || []), ...(company?.sources || [])].some((s) => ['synthetic', 'mock_provider'].includes(s.sourceType)));
      rows.push({ prospect: p, company, contact, approvedByName: p.approvedByName, provenance, allowedFields: new Set([...allowedFields]), warnings, synthetic, crmAllowed: r.crm && rc.crm && !synthetic });
    }
    return { rows, excluded };
  }
  async previewExport(ctx, workspaceId, { prospectIds, listId }) {
    const { ws } = await this.#access(ctx, workspaceId, 'export.request');
    const settings = await this.#settings(ws.id);
    const ids = listId ? (await this.#record('lists', listId, ws.id, 'List')).prospectIds : prospectIds;
    const { rows, excluded } = await this.#exportRows(ws, ids, settings);
    return { included: rows.map((r) => ({ id: r.prospect.id, name: r.contact?.fields?.fullName?.value || r.company?.fields?.name?.value, company: r.company?.fields?.name?.value, warnings: r.warnings, synthetic: r.synthetic })), excluded, fields: settings.exportFields, dndMode: settings.crm.dndMode };
  }
  async requestExport(ctx, workspaceId, { prospectIds, listId, purpose }) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'export.request');
    const settings = await this.#settings(ws.id);
    const ids = listId ? (await this.#record('lists', listId, ws.id, 'List')).prospectIds : prospectIds;
    const { rows, excluded } = await this.#exportRows(ws, ids, settings);
    if (!rows.length) throw new AppError(422, 'nothing_to_export', 'No approved, unsuppressed records to export.', { excluded });
    if (rows.length > MAX_EXPORT_ROWS) throw new AppError(422, 'too_many_rows', `Exports are limited to ${MAX_EXPORT_ROWS} records. Split this into smaller lists.`);
    const autoApprove = can(role, 'export.approve');
    const ex = { id: uid('ex_'), workspaceId: ws.id, format: 'ghl_csv', prospectIds: rows.map((r) => r.prospect.id), excludedCount: excluded.length, purpose: str(purpose, 200), status: autoApprove ? 'approved' : 'pending_approval', requestedBy: ctx.user.id, requestedByName: ctx.user.name, approvedBy: autoApprove ? ctx.user.id : null, createdAt: this.now(), downloads: 0 };
    await this.store.insert('exports', ex);
    await this.audit(ctx, 'export.requested', { workspaceId: ws.id, targetType: 'export', targetId: ex.id, details: { rows: rows.length, excluded: excluded.length, status: ex.status } });
    return ex;
  }
  async approveExport(ctx, workspaceId, id, { decision = 'approve' } = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'export.approve');
    const ex = await this.#record('exports', id, ws.id, 'Export');
    if (ex.status !== 'pending_approval') throw conflict('Export is not awaiting approval.');
    if (ex.requestedBy === ctx.user.id) throw forbidden('A different person must approve your export.');
    const r = await this.store.update('exports', ex.id, { status: decision === 'approve' ? 'approved' : 'rejected', approvedBy: ctx.user.id, approvedAt: this.now() }, { status: 'pending_approval' });
    await this.audit(ctx, `export.${decision === 'approve' ? 'approved' : 'rejected'}`, { workspaceId: ws.id, targetType: 'export', targetId: ex.id });
    return r;
  }
  async downloadExport(ctx, workspaceId, id) {
    const { ws } = await this.#access(ctx, workspaceId, 'export.request');
    const ex = await this.#record('exports', id, ws.id, 'Export');
    if (ex.status !== 'approved' && ex.status !== 'downloaded') throw forbidden('This export has not been approved.');
    const settings = await this.#settings(ws.id);
    // Re-check approval, suppression and licensing at generation time.
    const { rows, excluded } = await this.#exportRows(ws, ex.prospectIds, settings);
    const out = buildGhlCsv(rows, { dndMode: settings.crm.dndMode, batchId: ex.id.slice(-8) });
    const stamp = this.now().replace(/[-:]/g, '').slice(0, 13);
    const filename = `soar_ghl_${slugify(ws.name)}_${stamp}_${ex.id.slice(-6)}.csv`;
    const manifest = { exportId: ex.id, workspace: ws.name, rows: out.rowCount, excludedAtGeneration: excluded, approvedBy: ex.approvedBy, generatedAt: this.now(), suppressionCheckedAt: this.now(), sha256: out.sha256, columns: out.headers, synthetic: rows.some((r) => r.synthetic) };
    await this.store.update('exports', ex.id, { status: 'downloaded', downloads: (ex.downloads || 0) + 1, lastDownloadAt: this.now(), manifest });
    for (const r of rows) await this.#activity(ctx, ws.id, r.prospect.id, 'export', 'Included in GoHighLevel CSV export');
    await this.audit(ctx, 'export.downloaded', { workspaceId: ws.id, targetType: 'export', targetId: ex.id, details: { rows: out.rowCount, sha256: out.sha256 } });
    return { filename, csv: out.csv, manifest };
  }
  // Closes the loop for CSV-only GoHighLevel: after you import the file in GoHighLevel, mark it here so
  // those prospects move to "In CRM". Re-checks approval and suppression first.
  async confirmCsvImported(ctx, workspaceId, id) {
    const { ws } = await this.#access(ctx, workspaceId, 'export.request');
    const ex = await this.#record('exports', id, ws.id, 'Export');
    if (ex.status !== 'downloaded') throw conflict('Download the file before marking it imported.');
    if (ex.importedAt) throw conflict('Already marked as imported.');
    const settings = await this.#settings(ws.id);
    const { rows } = await this.#exportRows(ws, ex.prospectIds, settings);
    for (const r of rows) {
      await this.store.update('prospects', r.prospect.id, { stage: 'in_crm', crm: { provider: 'ghl', mode: 'csv', exportId: ex.id, at: this.now(), action: 'imported by CSV', synthetic: r.synthetic }, lastActivityAt: this.now() });
      await this.#activity(ctx, ws.id, r.prospect.id, 'crm', `Marked as imported into GoHighLevel by CSV${r.synthetic ? ' (synthetic record)' : ''}`);
    }
    await this.store.update('exports', ex.id, { importedAt: this.now(), importedBy: ctx.user.id, importedCount: rows.length });
    await this.audit(ctx, 'export.marked_imported', { workspaceId: ws.id, targetType: 'export', targetId: ex.id, details: { rows: rows.length } });
    return { marked: rows.length, skipped: ex.prospectIds.length - rows.length };
  }
  async listExports(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    return (await this.store.find('exports', { workspaceId: ws.id })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  // ================= CRM sync (GoHighLevel) =================
  async requestCrmSync(ctx, workspaceId, { prospectIds }) {
    const { ws } = await this.#access(ctx, workspaceId, 'crm.request');
    const settings = await this.#settings(ws.id);
    const { rows, excluded } = await this.#exportRows(ws, prospectIds, settings);
    const live = settings.crm.mode === 'live';
    const items = [];
    for (const r of rows) {
      if (live && !r.crmAllowed) { excluded.push({ id: r.prospect.id, reason: 'Synthetic or simulated data cannot be sent to a live CRM' }); continue; }
      items.push({ id: r.prospect.id, name: r.contact?.fields?.fullName?.value || r.company?.fields?.name?.value });
    }
    if (!items.length) throw new AppError(422, 'nothing_to_sync', 'No approved, unsuppressed records to sync.', { excluded });
    const b = { id: uid('cb_'), workspaceId: ws.id, provider: 'ghl', mode: live ? 'live' : 'simulated', locationId: settings.crm.locationId || null, items, excluded, status: 'pending_approval', requestedBy: ctx.user.id, requestedByName: ctx.user.name, createdAt: this.now(), dryRun: items.map((i) => ({ ...i, action: 'upsert contact (match by email, then phone); add note; tags soar-lead' })) };
    await this.store.insert('crm_batches', b);
    await this.audit(ctx, 'crm.sync_requested', { workspaceId: ws.id, targetType: 'crm_batch', targetId: b.id, details: { mode: b.mode, items: items.length } });
    return b;
  }
  async approveCrmSync(ctx, workspaceId, batchId, { decision = 'approve', confirm } = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'crm.approve');
    const b = await this.#record('crm_batches', batchId, ws.id, 'CRM batch');
    if (b.status !== 'pending_approval') throw conflict('This batch is not awaiting approval.');
    if (decision !== 'approve') {
      await this.store.update('crm_batches', b.id, { status: 'rejected', reviewedBy: ctx.user.id, reviewedAt: this.now() }, { status: 'pending_approval' });
      await this.audit(ctx, 'crm.sync_rejected', { workspaceId: ws.id, targetType: 'crm_batch', targetId: b.id });
      return this.store.get('crm_batches', b.id);
    }
    if (b.mode === 'live') {
      if (b.requestedBy === ctx.user.id) throw forbidden('A different person must approve a live CRM change.');
      if (!this.config.allowLiveCrm) throw forbidden('Live CRM writes are disabled on this server.');
      const settings = await this.#settings(ws.id);
      if (settings.crm.mode !== 'live' || !settings.crm.locationId || settings.crm.locationId !== b.locationId) throw forbidden('CRM settings changed since this batch was requested. Request it again.');
      if (!(await this.store.findOne('connections', { workspaceId: ws.id, provider: 'ghl' }))) throw forbidden('No GoHighLevel token is stored for this workspace.');
      const expected = `SYNC ${b.items.length}`;
      if (confirm !== expected) throw new AppError(422, 'confirmation_required', `Type "${expected}" to approve writing to your live CRM.`);
    }
    const job = {
      id: uid('job_'), workspaceId: ws.id, type: 'crm_sync', provider: 'ghl', action: 'push', batchId: b.id, status: 'queued', idempotencyKey: `${ws.id}:crm:${b.id}`, items: b.items,
      requestedBy: b.requestedBy, approvedBy: ctx.user.id, createdAt: this.now(), attempts: 0, progress: { done: 0, failed: 0, total: b.items.length }, simulated: b.mode !== 'live', mode: b.mode, locationId: b.locationId,
    };
    const upd = await this.store.update('crm_batches', b.id, { status: 'approved', reviewedBy: ctx.user.id, reviewedAt: this.now(), jobId: job.id }, { status: 'pending_approval' });
    if (!upd) throw conflict('Batch changed; refresh.');
    try { await this.store.insert('jobs', job); } catch (e) { if (e.code !== 'duplicate') throw e; }
    await this.audit(ctx, 'crm.sync_approved', { workspaceId: ws.id, targetType: 'crm_batch', targetId: b.id, details: { mode: b.mode, items: b.items.length } });
    return this.store.get('crm_batches', b.id);
  }
  async listCrmBatches(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'workspace.read');
    return (await this.store.find('crm_batches', { workspaceId: ws.id })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
  async #crmItem(ctx, ws, job, item) {
    const settings = await this.#settings(ws.id);
    const { rows, excluded } = await this.#exportRows(ws, [item.id], settings);
    if (!rows.length) return { status: 'skipped', summary: `Skipped: ${excluded[0]?.reason || 'no longer eligible'}` };
    const r = rows[0];
    const live = job.mode === 'live';
    if (r.prospect.crm?.batchId === job.batchId) return { status: 'done', summary: 'Already pushed in this batch' };
    if (live) {
      if (!this.config.allowLiveCrm || settings.crm.mode !== 'live' || settings.crm.locationId !== job.locationId) throw new ProviderError('blocked', 'Live CRM sync disabled or settings changed after approval.');
      if (!r.crmAllowed) return { status: 'skipped', summary: 'Skipped: synthetic data never goes to a live CRM' };
    }
    const f = (e, k) => (r.allowedFields.has(k) ? e?.fields?.[k]?.value : undefined);
    const contact = {
      firstName: r.contact?.fields?.firstName?.value || String(r.contact?.fields?.fullName?.value || '').split(' ')[0] || undefined,
      lastName: r.contact?.fields?.lastName?.value || String(r.contact?.fields?.fullName?.value || '').split(' ').slice(1).join(' ') || undefined,
      email: f(r.contact, 'email'), phone: f(r.contact, 'phone'), companyName: r.company?.fields?.name?.value, website: r.company?.fields?.website?.value,
      city: r.contact?.fields?.city?.value || r.company?.fields?.city?.value, state: r.contact?.fields?.state?.value || r.company?.fields?.state?.value,
      tags: ['soar-lead', `icp-${slugify(r.prospect.icpName)}`],
    };
    const note = `Added from SOAR Lead Gen. Profile: ${r.prospect.icpName}. Sources: ${r.provenance}. Approved by ${r.approvedByName || 'reviewer'}.`;
    let res;
    if (live) {
      const token = await this.#secret(ws.id, 'ghl');
      res = await this.crm.ghl.pushContact({ token, locationId: job.locationId, contact, note, dndMode: settings.crm.dndMode });
      if (res.action === 'skipped_remote_dnd' && contact.email) {
        await this.#addSuppressionInternal(ws, { kind: 'email', value: contact.email, reason: 'Do-not-disturb set in GoHighLevel', scope: 'workspace', createdBy: 'system' });
      }
    } else {
      res = await this.crm.simulated.pushContact({ workspaceId: ws.id, contact });
    }
    const stageUpd = live && res.action !== 'skipped_remote_dnd' ? { stage: 'in_crm' } : {};
    await this.store.update('prospects', r.prospect.id, { crm: { provider: 'ghl', mode: job.mode, remoteId: res.remoteId, action: res.action, at: this.now(), batchId: job.batchId }, ...stageUpd, lastActivityAt: this.now() });
    await this.#activity(ctx, ws.id, r.prospect.id, 'crm', `${live ? '' : 'SIMULATED: '}GoHighLevel ${res.action.replace(/_/g, ' ')}`);
    return { status: res.action === 'skipped_remote_dnd' ? 'skipped' : 'done', summary: `${live ? '' : 'Simulated '}${res.action.replace(/_/g, ' ')}` };
  }

  // ================= Suppression & privacy =================
  async #addSuppressionInternal(ws, { kind, value, reason, scope, createdBy, type = 'suppression', note }) {
    const h = await this.#hash(ws.orgId, kind, value);
    if (!h) throw invalid(`Not a valid ${kind}.`);
    const scopeKey = scope === 'org' ? `org:${ws.orgId}` : ws.id;
    const existing = await this.store.findOne('suppressions', { scopeKey, hash: h });
    if (existing) {
      if (type === 'tombstone' && existing.type !== 'tombstone') await this.store.update('suppressions', existing.id, { type: 'tombstone', reason: str(reason, 200) });
      return existing;
    }
    const doc = { id: uid('sp_'), scopeKey, orgId: ws.orgId, hash: h, kind, hint: hint(kind, value), type, reason: str(reason, 200) || 'Do not contact', note: str(note, 300), createdAt: this.now(), createdBy };
    await this.store.insert('suppressions', doc);
    // Flag matching records now (all workspaces for org scope).
    const targets = scope === 'org' ? (await this.store.find('workspaces', { orgId: ws.orgId })).map((w) => w.id) : [ws.id];
    for (const wid of targets) {
      if (kind === 'domain') {
        for (const c of await this.store.find('companies', { workspaceId: wid })) if (c.domain === normDomain(value)) await this.store.update('companies', c.id, { suppressed: { reason: doc.reason, at: this.now(), scope } });
      }
      for (const ct of await this.store.find('contacts', { workspaceId: wid })) {
        const co = ct.companyId ? await this.store.get('companies', ct.companyId) : null;
        const pairs = this.#personPairs(ct.fields, co?.domain);
        let match = false;
        for (const [k, v] of pairs) if (k === kind && (await this.#hash(ws.orgId, k, v)) === h) match = true;
        if (match) await this.store.update('contacts', ct.id, { suppressed: { reason: doc.reason, at: this.now(), kind, scope } });
      }
    }
    return doc;
  }
  async addSuppression(ctx, workspaceId, { kind, value, reason, scope = 'workspace', note }) {
    const { ws } = await this.#access(ctx, workspaceId, 'suppression.write');
    if (!['email', 'domain', 'phone', 'linkedin'].includes(kind)) throw invalid('Kind must be email, domain, phone or linkedin.');
    if (scope === 'org') this.#ownerOnly(ctx);
    const doc = await this.#addSuppressionInternal(ws, { kind, value, reason, scope, createdBy: ctx.user.id, note });
    await this.audit(ctx, 'suppression.added', { workspaceId: ws.id, targetType: 'suppression', targetId: doc.id, details: { kind, scope } });
    return publicSuppression(doc);
  }
  // Bulk do-not-contact import, e.g. a GoHighLevel contacts export filtered to DND or unsubscribed.
  // Every row in the file is suppressed by its email and/or phone.
  async importSuppressions(ctx, workspaceId, { text, reason, filename }) {
    const { ws } = await this.#access(ctx, workspaceId, 'suppression.write');
    if (typeof text !== 'string' || !text.length) throw invalid('The file is empty.');
    if (text.length > MAX_IMPORT_BYTES) throw invalid('File too large (25 MB max).');
    const { headers, records } = parseCsv(text);
    if (records.length > MAX_IMPORT_ROWS) throw invalid(`Too many rows (${records.length}).`);
    const find = (names) => headers.find((h) => names.includes(h.toLowerCase().replace(/[^a-z]/g, '')));
    const ec = find(['email', 'emailaddress', 'workemail', 'businessemail']);
    const pc = find(['phone', 'phonenumber', 'mobile', 'mobilephone', 'workphone']);
    if (!ec && !pc) throw invalid('No Email or Phone column found.');
    const why = str(reason, 200) || `Imported do-not-contact list${filename ? ` (${str(filename, 80)})` : ''}`;
    const out = { rows: records.length, added: 0, alreadyListed: 0, invalid: 0 };
    for (const r of records) {
      let any = false;
      for (const [kind, col] of [['email', ec], ['phone', pc]]) {
        if (!col || !r[col]) continue;
        const h = await this.#hash(ws.orgId, kind, r[col]);
        if (!h) continue;
        any = true;
        const exists = await this.store.findOne('suppressions', { scopeKey: ws.id, hash: h });
        if (exists) { out.alreadyListed++; continue; }
        await this.#addSuppressionInternal(ws, { kind, value: r[col], reason: why, scope: 'workspace', createdBy: ctx.user.id });
        out.added++;
      }
      if (!any) out.invalid++;
    }
    await this.audit(ctx, 'suppression.imported', { workspaceId: ws.id, details: { rows: out.rows, added: out.added } });
    return out;
  }
  async listSuppressions(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'suppression.read');
    const own = await this.store.find('suppressions', { scopeKey: ws.id });
    const org = await this.store.find('suppressions', { scopeKey: `org:${ws.orgId}` });
    return [...own.map(publicSuppression), ...org.map((s) => ({ ...publicSuppression(s), scope: 'org', hint: ctx.user.orgRole === 'owner' ? s.hint : 'organization policy' }))];
  }
  async removeSuppression(ctx, workspaceId, id, { reason } = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'privacy.manage');
    const s = await this.store.get('suppressions', String(id));
    if (!s || s.scopeKey !== ws.id) throw notFound('Suppression');
    if (s.type === 'tombstone') throw forbidden('Deletion records cannot be removed; they prevent deleted people from being re-imported.');
    if (!str(reason, 200)) throw invalid('Give a reason for removing a suppression (e.g., person asked to be contacted).');
    await this.store.delete('suppressions', s.id);
    for (const ct of await this.store.find('contacts', { workspaceId: ws.id })) if (ct.suppressed) {
      const co = ct.companyId ? await this.store.get('companies', ct.companyId) : null;
      if (!(await this.#suppressionHit(ws, this.#personPairs(ct.fields, co?.domain)))) await this.store.update('contacts', ct.id, { suppressed: null });
    }
    if (s.kind === 'domain') for (const c of await this.store.find('companies', { workspaceId: ws.id })) if (c.suppressed && c.domain && !(await this.#suppressionHit(ws, [['domain', c.domain]]))) await this.store.update('companies', c.id, { suppressed: null });
    await this.audit(ctx, 'suppression.removed', { workspaceId: ws.id, targetType: 'suppression', targetId: s.id, details: { reason: str(reason, 200) } });
    return { ok: true };
  }
  async createPrivacyRequest(ctx, workspaceId, { type, email, name, domain, details, receivedAt }) {
    const { ws } = await this.#access(ctx, workspaceId, 'privacy.manage');
    if (!['deletion', 'correction', 'access', 'opt_out'].includes(type)) throw invalid('Unknown request type.');
    const e = normEmail(email);
    if (!e && !(name && domain)) throw invalid('Provide the person’s email, or their name and company domain.');
    const rec = receivedAt ? new Date(receivedAt) : new Date(this.clock());
    if (Number.isNaN(rec.getTime())) throw invalid('Invalid received date.');
    // Only salted fingerprints and a masked hint are stored, never the raw identifiers.
    const subject = {
      emailHint: e ? hint('email', e) : null, emailHash: e ? await this.#hash(ws.orgId, 'email', e) : null,
      nameHash: name ? await this.#hash(ws.orgId, 'name', normName(name)) : null, domain: normDomain(domain) || (e ? e.split('@')[1] : null),
    };
    const req = { id: uid('pq_'), workspaceId: ws.id, type, subject, details: str(details, 1000), status: 'open', receivedAt: rec.toISOString(), dueAt: new Date(rec.getTime() + 45 * 86400000).toISOString(), createdBy: ctx.user.id, createdAt: this.now() };
    req.matches = await this.#matchSubject(ws, subject);
    await this.store.insert('privacy_requests', req);
    await this.audit(ctx, 'privacy.request_logged', { workspaceId: ws.id, targetType: 'privacy_request', targetId: req.id, details: { type, matches: req.matches.length } });
    return req;
  }
  async #matchSubject(ws, subject) {
    const out = [];
    for (const c of await this.store.find('contacts', { workspaceId: ws.id })) {
      const ce = normEmail(c.fields?.email?.value);
      const co = c.companyId ? await this.store.get('companies', c.companyId) : null;
      const byEmail = subject.emailHash && ce && (await this.#hash(ws.orgId, 'email', ce)) === subject.emailHash;
      const byName = subject.nameHash && subject.domain && (co?.domain === subject.domain || ce.endsWith('@' + subject.domain)) && (await this.#hash(ws.orgId, 'name', normName(c.fields?.fullName?.value))) === subject.nameHash;
      if (byEmail || byName) out.push({ contactId: c.id, label: c.fields?.fullName?.value || '(no name)' });
    }
    return out;
  }
  async listPrivacyRequests(ctx, workspaceId) {
    const { ws } = await this.#access(ctx, workspaceId, 'privacy.manage');
    return (await this.store.find('privacy_requests', { workspaceId: ws.id })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
  // Removes a contact and every copy of their name/identifiers held elsewhere in the workspace.
  async #purgeContact(ws, c) {
    const name = c.fields?.fullName?.value;
    const prospects = (await this.store.find('prospects', { workspaceId: ws.id })).filter((p) => p.contactId === c.id);
    const ids = new Set([c.id, ...prospects.map((p) => p.id)]);
    for (const p of prospects) await this.#purgeProspect(ws.id, p.id);
    for (const h of await this.store.find('field_history', { workspaceId: ws.id, entityId: c.id })) await this.store.delete('field_history', h.id);
    const scrubItems = (items = []) => items.map((i) => (ids.has(i.id) ? { ...i, name: 'Deleted person' } : i));
    for (const j of await this.store.find('jobs', { workspaceId: ws.id })) {
      if (!(j.items || []).some((i) => ids.has(i.id))) continue;
      await this.store.update('jobs', j.id, { items: scrubItems(j.items) });
      for (const ji of await this.store.find('job_items', { jobId: j.id })) if (ids.has(ji.itemKey)) await this.store.update('job_items', ji.id, { name: 'Deleted person', summary: ji.summary ? 'Record deleted' : ji.summary });
    }
    for (const b of await this.store.find('crm_batches', { workspaceId: ws.id })) {
      if (![...(b.items || []), ...(b.excluded || [])].some((i) => ids.has(i.id))) continue;
      await this.store.update('crm_batches', b.id, { items: scrubItems(b.items), dryRun: scrubItems(b.dryRun), excluded: scrubItems(b.excluded) });
    }
    if (name && c.companyId) for (const r of await this.store.find('research', { workspaceId: ws.id, companyId: c.companyId })) {
      if (JSON.stringify(r).includes(name)) await this.store.delete('research', r.id); // regenerate on demand
    }
    for (const q of await this.store.find('privacy_requests', { workspaceId: ws.id })) {
      if ((q.matches || []).some((m) => m.contactId === c.id)) await this.store.update('privacy_requests', q.id, { matches: q.matches.map((m) => (m.contactId === c.id ? { contactId: m.contactId, label: 'Deleted record' } : m)) });
    }
    await this.store.delete('contacts', c.id);
  }
  // Executes a request. Matches are recomputed at resolution, so records imported after the request was
  // logged are covered. Deletion removes the person everywhere in this workspace and leaves salted
  // deletion fingerprints so later imports or enrichment cannot silently reintroduce them.
  async resolvePrivacyRequest(ctx, workspaceId, id, { confirm, email } = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'privacy.manage');
    const req = await this.#record('privacy_requests', id, ws.id, 'Request');
    if (req.status !== 'open') throw conflict('Request already resolved.');
    const e = normEmail(email);
    if (e && req.subject.emailHash && (await this.#hash(ws.orgId, 'email', e)) !== req.subject.emailHash) throw invalid('That email does not match the one on this request.');
    const current = await this.#matchSubject(ws, req.subject);
    const matchIds = [...new Set([...current.map((m) => m.contactId), ...(req.matches || []).map((m) => m.contactId)])];
    const result = { deleted: 0, suppressed: 0 };
    if (req.type === 'deletion') {
      if (confirm !== 'DELETE') throw new AppError(422, 'confirmation_required', 'Type DELETE to permanently remove this person’s records.');
      if (!matchIds.length && req.subject.emailHash && !e) throw invalid('No matching records. Re-enter the person’s email to record a deletion block for future imports.');
      for (const cid of matchIds) {
        const c = await this.store.get('contacts', cid);
        if (!c || c.workspaceId !== ws.id) continue;
        const co = c.companyId ? await this.store.get('companies', c.companyId) : null;
        for (const [kind, value] of this.#personPairs(c.fields, co?.domain)) {
          if (kind === 'domain' || !value) continue;
          await this.#addSuppressionInternal(ws, { kind, value, reason: 'Deletion request', scope: 'workspace', createdBy: ctx.user.id, type: 'tombstone' });
        }
        await this.#purgeContact(ws, c);
        result.deleted++;
      }
      if (e) await this.#addSuppressionInternal(ws, { kind: 'email', value: e, reason: 'Deletion request', scope: 'workspace', createdBy: ctx.user.id, type: 'tombstone' });
    } else if (req.type === 'opt_out') {
      for (const cid of matchIds) {
        const c = await this.store.get('contacts', cid);
        if (c?.fields?.email?.value) { await this.#addSuppressionInternal(ws, { kind: 'email', value: c.fields.email.value, reason: 'Opt-out request', scope: 'workspace', createdBy: ctx.user.id }); result.suppressed++; }
      }
      if (!matchIds.length) {
        if (!e) throw invalid('Re-enter the person’s email to record the opt-out.');
        await this.#addSuppressionInternal(ws, { kind: 'email', value: e, reason: 'Opt-out request', scope: 'workspace', createdBy: ctx.user.id });
        result.suppressed++;
      }
    } else if (req.type === 'access') {
      result.records = [];
      for (const cid of matchIds) {
        const c = await this.store.get('contacts', cid);
        if (c) result.records.push({ fields: Object.fromEntries(Object.entries(c.fields).map(([k, f]) => [k, { value: f.value, source: f.sourceLabel, retrievedAt: f.retrievedAt }])), sources: c.sources?.map((x) => x.sourceLabel) });
      }
    }
    await this.store.update('privacy_requests', req.id, { status: 'completed', resolvedAt: this.now(), resolvedBy: ctx.user.id, result: { deleted: result.deleted, suppressed: result.suppressed } });
    await this.audit(ctx, `privacy.${req.type}_completed`, { workspaceId: ws.id, targetType: 'privacy_request', targetId: req.id, details: { deleted: result.deleted, suppressed: result.suppressed } });
    return result;
  }
  // Retention: remove catalog contacts never saved as prospects and rejected prospects past their window.
  async runRetention(ctx, workspaceId, { dryRun = true } = {}) {
    const { ws } = await this.#access(ctx, workspaceId, 'privacy.manage');
    const s = await this.#settings(ws.id);
    const prospects = await this.store.find('prospects', { workspaceId: ws.id });
    const saved = new Set(prospects.map((p) => p.contactId).filter(Boolean));
    const oldContacts = (await this.store.find('contacts', { workspaceId: ws.id })).filter((c) => !saved.has(c.id) && daysBetween(c.updatedAt, this.now()) > s.retentionMonthsUnsaved * 30);
    const oldRejected = prospects.filter((p) => ['rejected'].includes(p.qualification) || ['not_a_fit', 'lost', 'declined'].includes(p.stage)).filter((p) => daysBetween(p.updatedAt, this.now()) > s.retentionMonthsRejected * 30);
    if (!dryRun) {
      for (const p of oldRejected) await this.#purgeProspect(ws.id, p.id);
      for (const c of oldContacts) await this.#purgeContact(ws, c);
      await this.audit(ctx, 'retention.run', { workspaceId: ws.id, details: { contacts: oldContacts.length, prospects: oldRejected.length } });
    }
    return { dryRun, contacts: oldContacts.length, prospects: oldRejected.length, policy: { unsavedMonths: s.retentionMonthsUnsaved, rejectedMonths: s.retentionMonthsRejected } };
  }

  // ================= Overview =================
  async overview(ctx, workspaceId) {
    const { ws, role } = await this.#access(ctx, workspaceId, 'workspace.read');
    const settings = await this.#settings(ws.id);
    const companies = await this.store.find('companies', { workspaceId: ws.id });
    const contacts = await this.store.find('contacts', { workspaceId: ws.id });
    const prospects = await this.store.find('prospects', { workspaceId: ws.id });
    const email = {};
    for (const c of contacts) { const st = c.fields?.email ? this.#fieldView(c.fields.email, settings).status : 'none'; email[st] = (email[st] || 0) + 1; }
    const byStage = {};
    for (const t of Object.keys(PIPELINES)) byStage[t] = Object.fromEntries(PIPELINES[t].stages.map((s) => [s, prospects.filter((p) => p.track === t && p.stage === s).length]));
    const tasks = (await this.store.find('tasks', { workspaceId: ws.id })).filter((t) => !t.done);
    const jobs = (await this.store.find('jobs', { workspaceId: ws.id })).filter((j) => ['queued', 'running', 'awaiting_approval'].includes(j.status));
    const pendingApproval = prospects.filter((p) => p.qualification === 'qualified').length;
    const exportsPending = (await this.store.find('exports', { workspaceId: ws.id, status: 'pending_approval' })).length;
    const crmPending = (await this.store.find('crm_batches', { workspaceId: ws.id, status: 'pending_approval' })).length;
    const missingWebsite = companies.filter((c) => !c.domain).length;
    const datasets = await this.store.find('datasets', { workspaceId: ws.id });
    const privacyOpen = can(role, 'privacy.manage') ? (await this.store.find('privacy_requests', { workspaceId: ws.id, status: 'open' })).length : null;
    const usage = can(role, 'usage.read') ? await this.#usage(ws.id, ctx.user.id) : null;
    return {
      workspace: ws, role, catalog: { companies: companies.length, contacts: contacts.length, suppressedContacts: contacts.filter((c) => c.suppressed).length, missingWebsite, synthetic: companies.filter((c) => c.synthetic).length },
      emailStatus: email, prospects: { total: prospects.length, byStage, awaitingReview: pendingApproval }, tasksOpen: tasks.length, tasksDueSoon: tasks.filter((t) => t.due && daysBetween(this.now(), t.due) <= 3).length,
      jobsActive: jobs.length, jobsAwaitingApproval: jobs.filter((j) => j.status === 'awaiting_approval').length, exportsPending, crmPending, privacyOpen,
      usage: usage ? { ...usage, cap: settings.monthlyCreditCap } : null, sources: datasets.map((d) => ({ id: d.id, label: d.label, filename: d.filename, importedAt: d.importedAt, rows: d.rows })),
    };
  }
}

// ---------------- helpers ----------------
function publicUser(u) { return u && { id: u.id, orgId: u.orgId, orgRole: u.orgRole, email: u.email, name: u.name }; }
function publicJob(j) {
  if (!j) return j;
  const { idempotencyKey, leaseOwner, ...rest } = j;
  return rest;
}
function publicSuppression(s) { return { id: s.id, kind: s.kind, hint: s.hint, type: s.type, reason: s.reason, createdAt: s.createdAt, scope: s.scopeKey.startsWith('org:') ? 'org' : 'workspace' }; }
function hint(kind, value) {
  if (kind === 'email') { const e = normEmail(value); const [l, d] = e.split('@'); return `${l[0]}${'•'.repeat(Math.max(1, l.length - 1))}@${d}`; }
  if (kind === 'phone') { const p = normPhone(value); return `•••${p.slice(-4)}`; }
  if (kind === 'domain') return normDomain(value);
  return 'profile';
}
function mask(kind, v) {
  if (!v) return v;
  if (kind === 'email') { const [l, d] = String(v).split('@'); return `${l[0]}•••@${d}`; }
  if (kind === 'phone') return `•••${String(v).slice(-4)}`;
  return '•••';
}
function addSource(list = [], prov) {
  const key = `${prov.sourceType}:${prov.datasetId || prov.sourceLabel}`;
  if (list.some((s) => `${s.sourceType}:${s.datasetId || s.sourceLabel}` === key)) return list.map((s) => (`${s.sourceType}:${s.datasetId || s.sourceLabel}` === key ? { ...s, at: prov.retrievedAt } : s));
  return [...list, { sourceType: prov.sourceType, sourceLabel: prov.sourceLabel, datasetId: prov.datasetId || null, at: prov.retrievedAt, url: prov.sourceUrl || null }];
}
const stripUndef = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => v !== undefined && !['firstNameRaw'].includes(k)));
const arr = (v) => (Array.isArray(v) ? v : v ? String(v).split(',') : []).map((x) => String(x).trim()).filter(Boolean);
const round2 = (n) => Math.round(n * 100) / 100;
const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'ws';
function sanitizeParams(p = {}) {
  const allowed = ['q', 'icpId', 'states', 'employeesMin', 'employeesMax', 'aumMin', 'hasWebsite', 'source', 'titles', 'emailStatus', 'hasEmail', 'hideExcluded', 'minFit', 'includeSuppressed'];
  return Object.fromEntries(Object.entries(p).filter(([k]) => allowed.includes(k)).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 200) : v]));
}
