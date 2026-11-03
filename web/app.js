// SOAR Lead Gen — browser UI. Talks to an `api` object: HTTP in server mode, or an in-browser
// copy of the same service layer in the preview. Every action is authorized by the service layer.
import { VERIFICATION, PIPELINES, STAGE_LABELS, FIELD_LABELS, SOURCE_TYPES } from '../src/core/model.js';
import { BAND_LABELS, fmtBig } from '../src/core/icp.js';
import { ROLE_INFO } from '../src/core/permissions.js';

let api, S;
const $root = () => document.getElementById('app');

// ---------- tiny DOM helper ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k === 'html') el.innerHTML = v; // only used with static strings
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
// Element.append() turns null into the text "null"; skip empty slots.
const put = (el, ...xs) => el.append(...xs.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
const fmtDate = (d) => (d ? String(d).slice(0, 10) : '—');
const can = (p) => S.me?.permissions?.includes(p);
const titleCase = (s) => (s && s === s.toUpperCase() && /[A-Z]/.test(s) ? s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Llc|Pllc|Lp|Llp|Pc|Ria)\b/g, (m) => m.toUpperCase()) : s);
const money = (n) => (n == null ? '—' : '$' + fmtBig(Number(n)));
let idemSeq = 0;
const idem = () => `${Date.now().toString(36)}-${(++idemSeq).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// Bulk-action controls declare what they need: data-sel="1" (some rows) or "icp" (rows + a profile).
function syncBulk(kind) {
  const n = S.selected[kind].size;
  document.querySelectorAll('#main [data-sel]').forEach((el) => {
    const off = !n || (el.dataset.sel === 'icp' && !S.search[kind]?.icpId);
    el.disabled = off;
    el.title = !n ? 'Select rows first' : off ? 'Choose a profile first' : '';
  });
  const c = document.getElementById('sel-count');
  if (c) c.textContent = n ? ` · ${n} selected` : '';
}
function pager(kind, r) {
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  if (pages <= 1) return null;
  const go = (n) => { S.search[kind].page = n; render(); };
  return h('div', { class: 'row', style: 'justify-content:flex-end' },
    h('button', { class: 'btn small', disabled: r.page <= 1, onclick: () => go(r.page - 1) }, 'Previous'),
    h('span', { class: 'small muted num' }, `Page ${r.page} of ${pages}`),
    h('button', { class: 'btn small', disabled: r.page >= pages, onclick: () => go(r.page + 1) }, 'Next'));
}
function selectAllBox(kind, rows) {
  return h('input', { type: 'checkbox', 'aria-label': 'Select all on this page', onchange: (e) => {
    rows.forEach((x) => (e.target.checked ? S.selected[kind].add(x.id) : S.selected[kind].delete(x.id)));
    document.querySelectorAll(`#main input[data-row="${kind}"]`).forEach((cb) => { cb.checked = e.target.checked; });
    syncBulk(kind);
  } });
}
function toast(msg, err) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: 'toast' + (err ? ' err' : ''), role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), err ? 6500 : 3200);
}
async function call(method, ...args) {
  try { return await api.call(method, ...args); } catch (e) { toast(e.message || 'Something went wrong.', true); throw e; }
}
async function act(fn, ok) {
  try { const r = await fn(); if (ok) toast(ok); await refresh(); return r; } catch (e) { if (!e.toasted) toast(e.message || 'Something went wrong.', true); return null; }
}

// ---------- chips ----------
function statusChip(status, extra) {
  if (!status) return h('span', { class: 'chip' }, 'None');
  const v = VERIFICATION[status];
  const tone = { good: 'good', warn: 'warn', bad: 'bad', neutral: '' }[v?.tone] ?? '';
  return h('span', { class: 'chip ' + tone, title: v?.meaning || '' }, v?.label || status, extra || '');
}
function fitChip(fit) {
  if (!fit) return h('span', { class: 'muted small' }, 'Pick a profile');
  const tone = { strong: 'good', partial: 'info', weak: 'warn', excluded: 'bad', insufficient_data: '', no_criteria: '' }[fit.band];
  return h('span', { class: 'fitbar', title: `${fit.note} Coverage ${fit.coverage}% of criteria had data.` },
    h('i', {}, h('em', { style: `width:${fit.score ?? 0}%` })),
    h('span', { class: 'chip ' + tone }, `${BAND_LABELS[fit.band]}${fit.score != null && fit.band !== 'excluded' ? ' ' + fit.score : ''}`));
}
function srcLine(f) {
  if (!f) return null;
  return h('div', { class: 'prov' }, `${f.source || 'unknown source'} · ${fmtDate(f.checkedAt || f.retrievedAt)}`);
}
function simChip(x) { return x?.synthetic ? h('span', { class: 'chip sim', title: 'Invented demo record. Not a real person or firm.' }, 'Synthetic') : null; }
function suppressedChip(x) { return x?.suppressed ? h('span', { class: 'chip bad', title: x.suppressed.reason }, 'Suppressed') : null; }

// ---------- modal & drawer ----------
function modal(title, body, actions = []) {
  closeModal();
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: (e) => { if (e.target.classList.contains('modal')) closeModal(); } },
    h('div', {}, h('h2', {}, title), body, h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', onclick: closeModal }, 'Close'), ...actions)));
  document.body.append(box);
  box.querySelector('input,textarea,select,button.primary')?.focus();
}
function closeModal() { document.querySelectorAll('.modal').forEach((m) => m.remove()); }
function openDrawer(kind, id) { S.drawer = { kind, id }; renderDrawer(); }
function closeDrawer() { S.drawer = null; document.querySelectorAll('.drawer,.drawer-back').forEach((x) => x.remove()); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (document.querySelector('.modal')) closeModal(); else closeDrawer(); } });

// ---------- navigation ----------
const VIEWS = [
  ['overview', 'Overview'], ['profiles', 'Profiles'], ['companies', 'Company Search'], ['contacts', 'Contact Search'], ['prospects', 'Prospects & Lists'],
  ['pipeline', 'Pipeline'], ['tasks', 'Tasks'], ['jobs', 'Enrichment & Usage'], ['integrations', 'Export & CRM'], ['data', 'Data Settings'], ['members', 'Members'],
];

export async function startApp(apiImpl) {
  api = apiImpl;
  S = { view: 'overview', drawer: null, search: { companies: {}, contacts: {} }, selected: { companies: new Set(), contacts: new Set(), prospects: new Set() }, pipelineTrack: 'client', prospectFilter: {} };
  try {
    const s = await api.session();
    S.user = s.user; S.server = s.server;
    await enter();
  } catch { renderLogin(); }
}
async function enter() {
  if (S.user?.mustChangePassword) return renderPasswordChange();
  S.workspaces = await api.call('listWorkspaces');
  if (!S.workspaces.length) { $root().replaceChildren(h('div', { class: 'login' }, h('div', { class: 'panel' }, 'You have not been added to any workspace yet. Ask your administrator.'))); return; }
  const remembered = (() => { try { return localStorage.getItem('sl_ws'); } catch { return null; } })();
  S.wsId = S.workspaces.find((w) => w.id === remembered)?.id || S.workspaces[0].id;
  await loadWorkspace();
}
async function loadWorkspace() {
  S.me = await api.call('me', S.wsId);
  S.icps = await api.call('listIcps', S.wsId);
  try { localStorage.setItem('sl_ws', S.wsId); } catch {}
  S.selected = { companies: new Set(), contacts: new Set(), prospects: new Set() };
  await render();
}
async function refresh() { await render(); if (S.drawer) await renderDrawer(); }

function renderLogin(msg) {
  const email = h('input', { type: 'email', id: 'login-email', autocomplete: 'username', required: true });
  const pw = h('input', { type: 'password', id: 'login-pw', autocomplete: 'current-password', required: true });
  const err = h('div', { class: 'callout bad', hidden: !msg }, msg || '');
  $root().replaceChildren(h('div', { class: 'login' }, h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      try { const r = await api.login(email.value, pw.value); S.user = r.user; S.server = r.server; await enter(); } catch (x) { err.hidden = false; err.textContent = x.message; }
    },
  }, h('div', { class: 'brand' }, h('span', {}, 'Fractional Impact'), h('h1', {}, 'SOAR Lead Gen')), err,
  h('label', { class: 'field' }, 'Email', email), h('label', { class: 'field' }, 'Password', pw), h('button', { class: 'btn primary', type: 'submit' }, 'Sign in'))));
}
function renderPasswordChange() {
  const cur = h('input', { type: 'password', id: 'pw-cur', autocomplete: 'current-password' });
  const nx = h('input', { type: 'password', id: 'pw-new', autocomplete: 'new-password', minlength: 12 });
  $root().replaceChildren(h('div', { class: 'login' }, h('form', {
    onsubmit: async (e) => { e.preventDefault(); try { await api.changePassword(cur.value, nx.value); S.user.mustChangePassword = false; toast('Password changed'); await enter(); } catch (x) { toast(x.message, true); } },
  }, h('h1', {}, 'Set your password'), h('p', { class: 'muted' }, 'Replace your temporary password. Use at least 12 characters.'),
  h('label', { class: 'field' }, 'Temporary password', cur), h('label', { class: 'field' }, 'New password', nx), h('button', { class: 'btn primary' }, 'Save password'))));
}

async function render() {
  const ov = await api.call('overview', S.wsId);
  S.overview = ov;
  const attention = (ov.prospects.awaitingReview || 0) + (ov.jobsAwaitingApproval || 0) + (ov.exportsPending || 0) + (ov.crmPending || 0);
  const nav = h('nav', { class: 'nav', 'aria-label': 'Sections' }, VIEWS.filter(([k]) => k !== 'members' || can('members.manage')).map(([k, label]) =>
    h('button', { 'aria-current': S.view === k ? 'page' : null, onclick: () => { S.view = k; closeDrawer(); render(); } }, label,
      k === 'overview' && attention ? h('span', { class: 'count' }, attention) : k === 'tasks' && ov.tasksOpen ? h('span', { class: 'count' }, ov.tasksOpen) : null)));
  const wsSel = h('select', { id: 'ws-select', 'aria-label': 'Workspace', onchange: async (e) => { S.wsId = e.target.value; closeDrawer(); await loadWorkspace(); } },
    S.workspaces.map((w) => h('option', { value: w.id, selected: w.id === S.wsId }, `${w.name}`)));
  const foot = h('div', { class: 'rail-foot' },
    h('label', { class: 'field' }, 'Workspace', wsSel),
    h('div', {}, h('b', {}, S.user.name), h('br'), `Role here: ${S.me.role}`),
    api.mode === 'preview' ? api.userSwitcher(async () => { S.user = (await api.session()).user; S.workspaces = await api.call('listWorkspaces'); if (!S.workspaces.some((w) => w.id === S.wsId)) S.wsId = S.workspaces[0].id; closeDrawer(); await loadWorkspace(); }) : h('button', { class: 'btn small', onclick: async () => { await api.logout(); renderLogin(); } }, 'Sign out'));
  const rail = h('aside', { class: 'rail' }, h('div', { class: 'brand' }, h('span', {}, 'Fractional Impact'), h('b', {}, 'SOAR Lead Gen')), nav, foot);
  const main = h('main', { class: 'main', id: 'main' });
  if (api.mode === 'preview') put(main, h('div', { class: 'banner' }, h('b', {}, 'Preview. '), 'All records are synthetic, enrichment runs on a simulated provider, and CRM sync is simulated. Nothing here contacts anyone or spends money. Use the "Viewing as" menu to see each role’s permissions.'));
  $root().replaceChildren(h('div', { class: 'shell' }, rail, main));
  const views = { overview: viewOverview, profiles: viewProfiles, companies: viewCompanies, contacts: viewContacts, prospects: viewProspects, pipeline: viewPipeline, tasks: viewTasks, jobs: viewJobs, integrations: viewIntegrations, data: viewData, members: viewMembers };
  try { await views[S.view](main); } catch (e) { put(main, h('div', { class: 'callout bad' }, e.message || 'Could not load this view.')); }
}
function header(main, title, sub, ...actions) {
  put(main, h('div', { class: 'topbar' }, h('div', {}, h('h1', {}, title), sub ? h('p', {}, sub) : null), h('div', { class: 'row' }, ...actions)));
}

// ================= Overview =================
async function viewOverview(main) {
  const ov = S.overview;
  header(main, ov.workspace.name, `${ov.workspace.kind === 'internal' ? 'Internal workspace' : 'Client workspace'} · you are ${ov.role}. Records, lists, credentials and exports here are invisible to other workspaces.`);
  const attention = [];
  if (ov.prospects.awaitingReview) attention.push([`${ov.prospects.awaitingReview} prospect(s) qualified and waiting for review`, () => { S.view = 'prospects'; S.prospectFilter = { qualification: 'qualified' }; render(); }]);
  if (ov.jobsAwaitingApproval) attention.push([`${ov.jobsAwaitingApproval} enrichment job(s) need admin approval`, () => { S.view = 'jobs'; render(); }]);
  if (ov.exportsPending) attention.push([`${ov.exportsPending} export(s) waiting for approval`, () => { S.view = 'integrations'; render(); }]);
  if (ov.crmPending) attention.push([`${ov.crmPending} CRM sync batch(es) waiting for approval`, () => { S.view = 'integrations'; render(); }]);
  if (ov.privacyOpen) attention.push([`${ov.privacyOpen} open privacy request(s)`, () => { S.view = 'data'; render(); }]);
  const stat = (n, l) => h('div', { class: 'stat' }, h('b', {}, n), h('span', {}, l));
  put(main, h('div', { class: 'grid' },
    h('section', { class: 'panel' }, h('h2', {}, 'Needs attention'), attention.length ? h('div', { class: 'stack' }, attention.map(([t, go]) => h('button', { class: 'btn', style: 'text-align:left;white-space:normal', onclick: go }, t))) : h('p', { class: 'muted' }, 'Nothing waiting on you.')),
    h('section', { class: 'panel' }, h('h2', {}, 'Catalog'), h('div', { class: 'row', style: 'gap:24px' }, stat(ov.catalog.companies, 'companies'), stat(ov.catalog.contacts, 'contacts'), stat(ov.prospects.total, 'saved prospects')),
      h('p', { class: 'small muted' }, `${ov.catalog.suppressedContacts} suppressed contacts · ${ov.catalog.missingWebsite} companies without a website${ov.catalog.synthetic ? ` · ${ov.catalog.synthetic} synthetic` : ''}`)),
    ov.usage ? h('section', { class: 'panel' }, h('h2', {}, 'Credits this month'), usageMeter(ov.usage), h('p', { class: 'small muted' }, `${ov.jobsActive} active job(s)`)) : null));
  const emailRows = ['deliverable', 'source_confirmed', 'provider_supplied', 'catch_all', 'unknown', 'stale', 'invalid', 'none'].filter((k) => ov.emailStatus[k]);
  put(main, h('div', { class: 'grid two' },
    h('section', { class: 'panel' }, h('h2', {}, 'Contact email status'), emailRows.length ? h('div', { class: 'stack' }, emailRows.map((k) => h('div', { class: 'row spread' }, k === 'none' ? h('span', { class: 'chip' }, 'No email on file') : statusChip(k), h('span', { class: 'num' }, ov.emailStatus[k])))) : h('p', { class: 'muted' }, 'No contacts yet.'),
      h('p', { class: 'small muted' }, 'A deliverability check does not establish consent, current employment, or guaranteed delivery.')),
    h('section', { class: 'panel' }, h('h2', {}, 'Pipelines'), ...Object.entries(PIPELINES).map(([t, p]) => h('div', { class: 'stack', style: 'margin-bottom:10px' }, h('b', {}, p.label),
      h('div', { class: 'row small' }, p.stages.filter((s) => ov.prospects.byStage[t][s]).map((s) => h('span', { class: 'chip accent' }, `${STAGE_LABELS[s]} ${ov.prospects.byStage[t][s]}`)), Object.values(ov.prospects.byStage[t]).every((n) => !n) ? h('span', { class: 'muted' }, 'Empty') : null))))));
  put(main, h('section', { class: 'panel' }, h('h2', {}, 'Data sources in this workspace'), ov.sources.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Source'), h('th', {}, 'File'), h('th', {}, 'Rows'), h('th', {}, 'Imported')),
    ov.sources.map((s) => h('tr', {}, h('td', {}, s.label), h('td', { class: 'mono' }, s.filename), h('td', { class: 'num' }, s.rows), h('td', { class: 'mono' }, fmtDate(s.importedAt)))))) : h('p', { class: 'muted' }, 'No data imported yet. Go to Data Settings to import the SEC adviser file or your own CSV.')));
  put(main, capabilityLegend());
}
function capabilityLegend() {
  const rows = [
    ['good', 'Working', 'Profiles, search over imported data, fit evidence, prospects, lists, pipeline, tasks, notes, corrections, duplicate merge, suppression (incl. importing GoHighLevel DND/unsubscribe lists), deletion requests, retention, audit log, cost controls, GoHighLevel CSV export with "mark imported".'],
    ['sim', 'Simulated', 'Mock enrichment provider (synthetic *.example records only). API sync to GoHighLevel stays simulated: you chose CSV-only for now.'],
    ['warn', 'Ready once you add a key', 'Hunter.io on the free plan (50 credits/month): add the API key, test the connection, approve usage.'],
    ['', 'Planned', 'Live GoHighLevel API sync and opportunities, firm-website research fetcher, People Data Labs for recruiting. Outreach sending is deliberately not in this version.'],
  ];
  return h('section', { class: 'panel' }, h('h2', {}, 'What works today'), h('div', { class: 'legend' }, rows.map(([tone, l, d]) => [h('span', { class: 'chip ' + tone }, l), h('span', { class: 'small' }, d)])));
}
function usageMeter(u) {
  const cap = u.cap || 1;
  return h('div', { class: 'stack' },
    h('div', { class: 'meter', title: `${u.charged} used, ${u.reserved} reserved of ${cap}` }, h('i', { style: `width:${Math.min(100, (u.charged / cap) * 100)}%;float:left` }), h('i', { class: 'res', style: `width:${Math.min(100, (u.reserved / cap) * 100)}%;float:left` })),
    h('div', { class: 'small num' }, `${u.charged} used · ${u.reserved} reserved for queued work · cap ${cap} credits`));
}

// ================= Profiles =================
async function viewProfiles(main) {
  S.icps = await api.call('listIcps', S.wsId);
  header(main, 'Ideal customer & candidate profiles', 'Targeting criteria used to rank search results. Fit shows which criteria matched and which facts are missing. It is not a prediction that anyone will buy or join.',
    can('icp.write') ? h('button', { class: 'btn', onclick: () => icpEditor(null, 'client') }, 'New client profile') : null,
    can('icp.write') ? h('button', { class: 'btn', onclick: () => icpEditor(null, 'recruit') }, 'New recruitment profile') : null,
    can('icp.write') && !S.icps.length ? h('button', { class: 'btn primary', onclick: () => act(() => call('installStarterProfiles', S.wsId), 'Starter profiles added') }, 'Add Fractional Impact starter profiles') : null);
  for (const track of ['client', 'recruit']) {
    const list = S.icps.filter((i) => i.track === track);
    put(main, h('h2', { style: 'margin:6px 0 0;font-size:15px' }, track === 'client' ? 'Client acquisition' : 'CMO recruitment (separate pipeline and criteria)'));
    put(main, list.length ? h('div', { class: 'grid two' }, list.map((icp) => h('section', { class: 'panel stack' },
      h('div', { class: 'row spread' }, h('h2', { style: 'margin:0' }, icp.name), h('span', { class: 'chip ' + (track === 'client' ? 'accent' : 'info') }, track === 'client' ? 'Client' : 'Recruitment')),
      icp.description ? h('p', { class: 'muted small', style: 'margin:0' }, icp.description) : null,
      criteriaSummary(icp),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', onclick: () => { S.view = track === 'client' ? 'companies' : 'contacts'; S.search[S.view] = { icpId: icp.id }; render(); } }, 'Search with this profile'),
        can('icp.write') ? h('button', { class: 'btn small', onclick: () => icpEditor(icp, track) }, 'Edit') : null,
        can('icp.write') ? h('button', { class: 'btn small ghost', onclick: () => act(() => call('archiveIcp', S.wsId, icp.id), 'Profile archived') }, 'Archive') : null)))) : h('p', { class: 'muted' }, 'No profiles yet.'));
  }
}
function criteriaSummary(icp) {
  const c = icp.criteria;
  const rows = [];
  const add = (k, v) => { if (v && (!Array.isArray(v) || v.length)) rows.push([k, Array.isArray(v) ? v.join(', ') : v]); };
  add('Industries', c.industries); add('Categories', c.categories); add('Services', c.services); add('Business model', c.businessModels);
  add('States', c.states); add('Cities', c.cities);
  if (c.employeesMin != null || c.employeesMax != null) add('Employees', `${c.employeesMin ?? 0}–${c.employeesMax ?? '∞'}`);
  if (c.aumMin != null || c.aumMax != null) add('Regulatory AUM (as filed)', `${money(c.aumMin ?? 0)}–${c.aumMax != null ? money(c.aumMax) : '∞'}`);
  add(icp.track === 'recruit' ? 'Roles' : 'Decision-maker roles', c.roles);
  if (c.yearsExperienceMin != null) add('Stated experience', `${c.yearsExperienceMin}+ years`);
  add('Industries served', c.industriesServed); add('Stated qualifications', c.qualifications);
  for (const q of c.qualifiers || []) add('Custom: ' + q.label, `${q.field} ${q.op} ${q.value || ''}`);
  const ex = c.exclusions || {};
  add('Exclude', [...(ex.keywords || []), ...(ex.titles || []).map((t) => 'title: ' + t), ...(ex.states || []).map((s) => 'state: ' + s), ...(ex.domains || [])]);
  return h('div', { class: 'facts' }, rows.flatMap(([k, v]) => [h('div', { class: 'k' }, k), h('div', {}, v)]));
}
function icpEditor(icp, track) {
  const c = icp?.criteria || {};
  const f = (id, label, val, help) => h('label', { class: 'field' }, label, h('input', { id, value: Array.isArray(val) ? val.join(', ') : val ?? '' }), help ? h('span', { class: 'small' }, help) : null);
  const name = f('icp-name', 'Name', icp?.name || '');
  const desc = h('label', { class: 'field' }, 'Description', h('textarea', { id: 'icp-desc', style: 'min-height:60px' }, icp?.description || ''));
  const body = h('div', { class: 'stack' }, name, desc,
    track === 'recruit' ? h('div', { class: 'callout' }, 'Recruitment profiles use stated professional experience only. Age, graduation year, photos and other protected characteristics cannot be used and are rejected.') : null,
    h('div', { class: 'form-grid' },
      track === 'client' ? [f('icp-ind', 'Industries (comma separated)', c.industries), f('icp-cat', 'Business categories', c.categories), f('icp-svc', 'Services offered', c.services), f('icp-bm', 'Business models', c.businessModels),
        f('icp-emin', 'Employees min', c.employeesMin), f('icp-emax', 'Employees max', c.employeesMax), f('icp-amin', 'Regulatory AUM min ($)', c.aumMin, 'Only applies where an authoritative source reports AUM.'), f('icp-amax', 'Regulatory AUM max ($)', c.aumMax)]
        : [f('icp-yrs', 'Minimum stated years of experience', c.yearsExperienceMin), f('icp-served', 'Industries served', c.industriesServed), f('icp-qual', 'Stated qualifications', c.qualifications)],
      f('icp-states', 'States (e.g. TX, OK)', c.states), f('icp-cities', 'Cities', c.cities), f('icp-roles', track === 'client' ? 'Decision-maker roles / titles' : 'Roles / titles', c.roles),
      f('icp-exk', 'Exclude keywords', c.exclusions?.keywords), f('icp-ext', 'Exclude titles', c.exclusions?.titles), f('icp-exs', 'Exclude states', c.exclusions?.states), f('icp-exd', 'Exclude domains', c.exclusions?.domains)));
  const v = (id) => document.getElementById(id)?.value ?? '';
  modal(icp ? 'Edit profile' : track === 'client' ? 'New client profile' : 'New recruitment profile', body, [h('button', {
    class: 'btn primary', onclick: async () => {
      const criteria = {
        industries: v('icp-ind'), categories: v('icp-cat'), services: v('icp-svc'), businessModels: v('icp-bm'), employeesMin: v('icp-emin'), employeesMax: v('icp-emax'), aumMin: v('icp-amin'), aumMax: v('icp-amax'),
        yearsExperienceMin: v('icp-yrs'), industriesServed: v('icp-served'), qualifications: v('icp-qual'), states: v('icp-states'), cities: v('icp-cities'), roles: v('icp-roles'), qualifiers: c.qualifiers || [],
        exclusions: { keywords: v('icp-exk'), titles: v('icp-ext'), states: v('icp-exs'), domains: v('icp-exd') },
      };
      const input = { name: v('icp-name'), description: v('icp-desc'), track, criteria };
      const r = await act(() => (icp ? call('updateIcp', S.wsId, icp.id, input) : call('createIcp', S.wsId, input)), 'Profile saved');
      if (r) { closeModal(); S.icps = await api.call('listIcps', S.wsId); }
    },
  }, 'Save profile')]);
}

// ================= Search =================
function icpSelect(kind, onChange) {
  const p = S.search[kind];
  const icps = S.icps.filter((i) => kind === 'companies' ? i.track === 'client' : true);
  return h('label', { class: 'field' }, 'Rank against profile', h('select', { id: `${kind}-icp`, onchange: (e) => { p.icpId = e.target.value || undefined; onChange(); } },
    h('option', { value: '' }, 'No profile'), icps.map((i) => h('option', { value: i.id, selected: p.icpId === i.id }, `${i.name}${i.track === 'recruit' ? ' (recruitment)' : ''}`))));
}
async function viewCompanies(main) {
  const p = S.search.companies;
  header(main, 'Company search', 'Searches companies already in this workspace from authorized sources: the SEC adviser file, your own imports, and approved enrichment. It does not query an outside contact database.',
    can('search.save') ? h('button', { class: 'btn', onclick: () => saveSearchModal('companies') }, 'Save search') : null);
  const filters = h('div', { class: 'panel' }, h('div', { class: 'form-grid' },
    icpSelect('companies', () => render()),
    h('label', { class: 'field' }, 'Name, city, CRD or domain', h('input', { id: 'co-q', value: p.q || '', onchange: (e) => { p.q = e.target.value; render(); } })),
    h('label', { class: 'field' }, 'States', h('input', { id: 'co-states', value: p.states || '', placeholder: 'TX, OK', onchange: (e) => { p.states = e.target.value; render(); } })),
    h('label', { class: 'field' }, 'Employees min', h('input', { id: 'co-emin', type: 'number', value: p.employeesMin ?? '', onchange: (e) => { p.employeesMin = e.target.value; render(); } })),
    h('label', { class: 'field' }, 'Employees max', h('input', { id: 'co-emax', type: 'number', value: p.employeesMax ?? '', onchange: (e) => { p.employeesMax = e.target.value; render(); } })),
    h('label', { class: 'field' }, 'Source', h('select', { id: 'co-src', onchange: (e) => { p.source = e.target.value || undefined; render(); } }, h('option', { value: '' }, 'Any'), Object.entries(SOURCE_TYPES).map(([k, s]) => h('option', { value: k, selected: p.source === k }, s.label))))),
  h('div', { class: 'row', style: 'margin-top:10px' },
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'co-hide-ex', checked: p.hideExcluded, onchange: (e) => { p.hideExcluded = e.target.checked; render(); } }), 'Hide excluded'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'co-sup', checked: p.includeSuppressed, onchange: (e) => { p.includeSuppressed = e.target.checked; render(); } }), 'Show suppressed'),
    savedSearchPicker('companies')));
  put(main, filters);
  let r = await call('searchCompanies', S.wsId, { ...p, pageSize: 50 });
  if (!r.results.length && (p.page || 1) > 1) { p.page = 1; r = await call('searchCompanies', S.wsId, { ...p, pageSize: 50 }); }
  const sel = S.selected.companies;
  const bulk = h('div', { class: 'row' },
    h('span', { class: 'muted small' }, `${r.total} of ${r.catalogSize} companies`, h('span', { id: 'sel-count' })),
    can('enrich.request') ? h('button', { class: 'btn', 'data-sel': '1', onclick: () => enrichModal('domain_search', [...sel]) }, 'Find decision-makers…') : null,
    can('prospect.write') ? h('button', { class: 'btn', 'data-sel': 'icp', onclick: () => bulkSave('companies', [...sel]) }, 'Save as company prospects') : null);
  put(main, bulk);
  if (!r.total) { put(main, h('div', { class: 'panel empty' }, r.catalogSize ? 'No companies match these filters.' : 'No companies yet. Import the SEC adviser file or your own CSV in Data Settings.')); return; }
  put(main, h('div', { class: 'table-wrap' }, h('table', {},
    h('tr', {}, h('th', {}, selectAllBox('companies', r.results)), h('th', {}, 'Company'), h('th', {}, 'Location'), h('th', {}, 'Size'), h('th', {}, 'Key facts'), h('th', {}, 'Fit'), h('th', {}, 'Missing'), h('th', {}, 'Contacts')),
    r.results.map((c) => h('tr', { class: 'click' + (c.suppressed ? ' dim' : ''), onclick: (e) => { if (e.target.type !== 'checkbox') openDrawer('company', c.id); } },
      h('td', {}, h('input', { type: 'checkbox', 'data-row': 'companies', 'aria-label': 'Select ' + c.name, checked: sel.has(c.id), onchange: (e) => { e.target.checked ? sel.add(c.id) : sel.delete(c.id); syncBulk('companies'); } })),
      h('td', {}, h('div', {}, h('b', {}, titleCase(c.name)), ' ', simChip(c), suppressedChip(c), c.international ? h('span', { class: 'chip warn', title: 'Outside the US' }, 'Non-US') : null), h('div', { class: 'prov' }, c.domain || 'no website'), srcLine(c.fields.name)),
      h('td', {}, [c.fields.city?.value, c.fields.state?.value].filter(Boolean).join(', ') || '—'),
      h('td', { class: 'num' }, c.fields.employees ? `${c.fields.employees.value} emp.` : '—'),
      h('td', { class: 'small' }, c.fields.aum ? h('div', {}, `AUM ${money(c.fields.aum.value)} `, statusChip(c.fields.aum.status)) : null, c.fields.category?.value || c.fields.industry?.value || ''),
      h('td', {}, fitChip(c.fit)),
      h('td', { class: 'small muted' }, c.missing.length ? `${c.missing.length}: ${c.missing.slice(0, 3).join(', ')}${c.missing.length > 3 ? '…' : ''}` : 'None'),
      h('td', { class: 'num' }, c.contactCount))))), pager('companies', r));
  syncBulk('companies');
}
async function viewContacts(main) {
  const p = S.search.contacts;
  header(main, 'Contact search', 'People already in this workspace from authorized sources. Company facts and person facts are shown separately, each with its source and date.',
    can('search.save') ? h('button', { class: 'btn', onclick: () => saveSearchModal('contacts') }, 'Save search') : null);
  put(main, h('div', { class: 'panel' }, h('div', { class: 'form-grid' },
    icpSelect('contacts', () => render()),
    h('label', { class: 'field' }, 'Name, title or company', h('input', { id: 'ct-q', value: p.q || '', onchange: (e) => { p.q = e.target.value; render(); } })),
    h('label', { class: 'field' }, 'Title contains', h('input', { id: 'ct-titles', value: p.titles || '', placeholder: 'partner, coo', onchange: (e) => { p.titles = e.target.value; render(); } })),
    h('label', { class: 'field' }, 'States', h('input', { id: 'ct-states', value: p.states || '', onchange: (e) => { p.states = e.target.value; render(); } })),
    h('label', { class: 'field' }, 'Email status', h('select', { id: 'ct-es', onchange: (e) => { p.emailStatus = e.target.value || undefined; render(); } }, h('option', { value: '' }, 'Any'), [...Object.keys(VERIFICATION), 'none'].map((k) => h('option', { value: k, selected: p.emailStatus === k }, VERIFICATION[k]?.label || 'No email'))))),
  h('div', { class: 'row', style: 'margin-top:10px' },
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'ct-hide-ex', checked: p.hideExcluded, onchange: (e) => { p.hideExcluded = e.target.checked; render(); } }), 'Hide excluded'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'ct-sup', checked: p.includeSuppressed, onchange: (e) => { p.includeSuppressed = e.target.checked; render(); } }), 'Show suppressed'),
    savedSearchPicker('contacts'))));
  let r = await call('searchContacts', S.wsId, { ...p, pageSize: 50 });
  if (!r.results.length && (p.page || 1) > 1) { p.page = 1; r = await call('searchContacts', S.wsId, { ...p, pageSize: 50 }); }
  const sel = S.selected.contacts;
  put(main, h('div', { class: 'row' },
    h('span', { class: 'muted small' }, `${r.total} of ${r.catalogSize} contacts`, h('span', { id: 'sel-count' })),
    can('enrich.request') ? h('button', { class: 'btn', 'data-sel': '1', onclick: () => enrichModal('email_verify', [...sel]) }, 'Verify emails…') : null,
    can('prospect.write') ? h('button', { class: 'btn primary', 'data-sel': 'icp', onclick: () => bulkSave('contacts', [...sel]) }, 'Save as prospects') : null));
  if (r.results[0]?.masked) put(main, h('div', { class: 'callout' }, 'Read-only role: emails and phone numbers are masked.'));
  if (!r.total) { put(main, h('div', { class: 'panel empty' }, r.catalogSize ? 'No contacts match these filters.' : 'No contacts yet. Import a CSV or run "Find decision-makers" on companies.')); return; }
  put(main, h('div', { class: 'table-wrap' }, h('table', {},
    h('tr', {}, h('th', {}, selectAllBox('contacts', r.results)), h('th', {}, 'Person'), h('th', {}, 'Company'), h('th', {}, 'Business email'), h('th', {}, 'Fit'), h('th', {}, 'Missing'), h('th', {}, '')),
    r.results.map((c) => h('tr', { class: 'click' + (c.suppressed ? ' dim' : '') , onclick: (e) => { if (e.target.type !== 'checkbox' && e.target.tagName !== 'BUTTON') openDrawer(c.prospect ? 'prospect' : 'contact', c.prospect ? c.prospect.id : c.id); } },
      h('td', {}, h('input', { type: 'checkbox', 'data-row': 'contacts', 'aria-label': 'Select ' + c.name, checked: sel.has(c.id), onchange: (e) => { e.target.checked ? sel.add(c.id) : sel.delete(c.id); syncBulk('contacts'); } })),
      h('td', {}, h('b', {}, c.name), ' ', simChip(c), suppressedChip(c), h('div', { class: 'small' }, c.fields.title?.value || h('span', { class: 'muted' }, 'title unknown')), srcLine(c.fields.fullName)),
      h('td', { class: 'small' }, c.company ? titleCase(c.company.name) : h('span', { class: 'muted' }, '—')),
      h('td', {}, c.fields.email ? [h('div', { class: 'mono' }, c.fields.email.value), statusChip(c.fields.email.status), srcLine(c.fields.email)] : h('span', { class: 'muted small' }, 'None')),
      h('td', {}, fitChip(c.fit)),
      h('td', { class: 'small muted' }, c.missing.length),
      h('td', {}, c.prospect ? h('span', { class: 'chip accent' }, 'Prospect') : null))))), pager('contacts', r));
  syncBulk('contacts');
}
async function bulkSave(kind, ids) {
  const icpId = S.search[kind].icpId;
  let ok = 0; const errs = [];
  for (const id of ids) {
    try { await api.call('saveProspect', S.wsId, kind === 'contacts' ? { contactId: id, icpId } : { companyId: id, icpId }); ok++; } catch (e) { errs.push(e.message); }
  }
  S.selected[kind].clear();
  toast(`${ok} saved${errs.length ? ` · ${errs.length} not saved: ${[...new Set(errs)].join(' ')}` : ''}`, errs.length && !ok);
  await render();
}
function savedSearchPicker(kind) {
  const wrap = h('span', { class: 'row' });
  api.call('listSavedSearches', S.wsId).then((list) => {
    const mine = list.filter((s) => s.kind === kind);
    if (!mine.length) return;
    wrap.append(h('select', { 'aria-label': 'Saved searches', id: `${kind}-saved`, onchange: (e) => { const s = mine.find((x) => x.id === e.target.value); if (s) { S.search[kind] = { ...s.params }; render(); } } }, h('option', { value: '' }, 'Saved searches…'), mine.map((s) => h('option', { value: s.id }, s.name))));
  }).catch(() => {});
  return wrap;
}
function saveSearchModal(kind) {
  const name = h('input', { id: 'ss-name', placeholder: 'e.g. Texas RIAs 5–150 staff' });
  modal('Save this search', h('label', { class: 'field' }, 'Name', name), [h('button', { class: 'btn primary', onclick: async () => { if (await act(() => call('saveSearch', S.wsId, { name: name.value, kind, params: S.search[kind] }), 'Search saved')) closeModal(); } }, 'Save')]);
}

// ================= Enrichment (cost preview + typed confirmation) =================
async function enrichModal(action, ids) {
  const conns = await call('listConnections', S.wsId);
  const providers = conns.providers;
  let provider = providers.find((p) => p.usable && p.id !== 'mock')?.id || 'mock';
  const box = h('div', { class: 'stack' });
  const draw = async () => {
    const est = await call('estimateEnrichment', S.wsId, { provider, action, ids });
    const confirm = h('input', { id: 'enrich-confirm', type: 'number', step: '0.5', placeholder: String(est.credits) });
    box.replaceChildren(
      h('label', { class: 'field' }, 'Provider', h('select', { id: 'enrich-provider', onchange: (e) => { provider = e.target.value; draw(); } }, providers.map((p) => h('option', { value: p.id, selected: p.id === provider }, `${p.label} — ${p.status}`)))),
      est.simulated ? h('div', { class: 'callout' }, h('b', {}, 'Simulated provider. '), est.providerStatus.reason) : h('div', { class: 'callout ' + (est.providerStatus.usable ? '' : 'warn') }, est.providerStatus.reason),
      h('div', { class: 'facts' },
        h('div', { class: 'k' }, 'Action'), h('div', {}, action === 'domain_search' ? 'Find named people at each company domain' : 'Check whether each email address accepts mail'),
        h('div', { class: 'k' }, 'Eligible records'), h('div', { class: 'num' }, `${est.items.length} of ${ids.length}`),
        h('div', { class: 'k' }, 'Price'), h('div', {}, `${est.unitCredits} credit each · ${est.priceNote}`),
        h('div', { class: 'k' }, 'Maximum cost'), h('div', { class: 'num' }, h('b', {}, `${est.credits} credits`), ` · ${est.estimatedCost}`),
        h('div', { class: 'k' }, 'This month'), h('div', { class: 'num' }, `${est.usage.charged} used + ${est.usage.reserved} reserved of ${est.usage.cap} cap · you today: ${est.usage.userToday} of ${est.usage.perUserDaily}`)),
      est.requiresApproval ? h('div', { class: 'callout warn' }, `Above the ${est.approvalThreshold}-credit approval threshold. ${can('enrich.approve_over_threshold') ? 'As an admin, your confirmation approves it.' : 'An admin must approve before it runs.'}`) : null,
      est.skipped.length ? h('details', {}, h('summary', {}, `${est.skipped.length} skipped`), h('ul', { class: 'small' }, est.skipped.map((s) => h('li', {}, `${s.name || s.id}: ${s.reason}`)))) : null,
      est.blockers.length ? h('div', { class: 'callout bad' }, est.blockers.join(' ')) : h('label', { class: 'field' }, `Type ${est.credits} to confirm the credits`, confirm),
      action === 'email_verify' ? h('p', { class: 'small muted', style: 'margin:0' }, 'A deliverability result does not establish consent, current employment, or guaranteed delivery. Catch-all domains cannot be confirmed.') : null,
      h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', {
        class: 'btn primary', disabled: !est.canRun, onclick: async () => {
          const r = await act(() => call('requestEnrichment', S.wsId, { provider, action, ids, confirmCredits: Number(confirm.value), idempotencyKey: idem() }));
          if (r) { closeModal(); S.selected.companies.clear(); S.selected.contacts.clear(); toast(r.job.status === 'awaiting_approval' ? 'Queued for admin approval' : 'Queued. Results appear as the job runs.'); S.view = 'jobs'; await render(); }
        },
      }, est.requiresApproval && !can('enrich.approve_over_threshold') ? 'Request approval' : 'Confirm and queue')));
  };
  modal(action === 'domain_search' ? 'Find decision-makers' : 'Verify email deliverability', box);
  await draw();
}

// ================= Detail drawers =================
async function renderDrawer() {
  if (!S.drawer) return;
  document.querySelectorAll('.drawer,.drawer-back').forEach((x) => x.remove());
  const d = h('aside', { class: 'drawer', role: 'dialog', 'aria-label': 'Details' });
  const back = h('div', { class: 'drawer-back', onclick: closeDrawer });
  document.body.append(back, d);
  put(d, h('div', { class: 'row spread' }, h('span', { class: 'muted small' }, S.drawer.kind === 'prospect' ? 'Prospect' : S.drawer.kind === 'company' ? 'Company' : 'Contact'), h('button', { class: 'btn small', onclick: closeDrawer }, 'Close')));
  try {
    if (S.drawer.kind === 'company') await drawCompany(d, S.drawer.id);
    else if (S.drawer.kind === 'contact') await drawContact(d, S.drawer.id);
    else await drawProspect(d, S.drawer.id);
  } catch (e) { put(d, h('div', { class: 'callout bad' }, e.message)); }
}
function factsTable(entity, type, editable) {
  if (!entity) return null;
  const keys = Object.keys(entity.fields).filter((k) => !['firstName', 'lastName'].includes(k));
  return h('div', { class: 'stack' },
    h('div', { class: 'facts' }, keys.flatMap((k) => {
      const f = entity.fields[k];
      const val = Array.isArray(f.value) ? f.value.join(', ') : k === 'aum' ? `${money(f.value)} (as filed)` : String(f.value);
      return [h('div', { class: 'k' }, FIELD_LABELS[k] || k),
        h('div', {}, h('div', { class: 'row spread' }, h('span', { class: k === 'email' || k === 'phone' ? 'mono' : '' }, val), h('span', { class: 'row' }, statusChip(f.status), f.corrected ? h('span', { class: 'chip info' }, 'Corrected') : null,
          editable ? h('button', { class: 'btn ghost small', 'aria-label': `Correct ${FIELD_LABELS[k] || k}`, onclick: () => correctModal(type, entity.id, k, f.value) }, 'Correct') : null)),
        h('div', { class: 'prov' }, `${f.source || '—'} · retrieved ${fmtDate(f.retrievedAt)}${f.checkedAt ? ` · checked ${fmtDate(f.checkedAt)}` : ''}${f.note ? ` · ${f.note}` : ''}${f.sourceUrl ? ' · ' : ''}`, f.sourceUrl ? h('a', { href: f.sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, 'source') : null),
        f.checks?.length ? h('div', { class: 'prov' }, 'Checks: ' + f.checks.map((c) => `${VERIFICATION[c.status]?.label} (${c.provider}${c.simulated ? ', simulated' : ''}, ${fmtDate(c.at)})`).join('; ')) : null)];
    }), entity.missing.length ? [h('div', { class: 'k' }, 'Missing'), h('div', { class: 'missing' }, entity.missing.join(', '), editable ? h('span', {}, ' · ', h('button', { class: 'btn ghost small', onclick: () => correctModal(type, entity.id, null, '') }, 'Add a fact')) : null)] : []),
    entity.restrictions?.notes?.length ? h('div', { class: 'callout warn small' }, entity.restrictions.notes.join(' ')) : null);
}
function correctModal(type, id, field, value) {
  const fields = type === 'company' ? ['name', 'website', 'industry', 'category', 'city', 'state', 'phone', 'employees', 'services', 'businessModel'] : ['fullName', 'firstName', 'lastName', 'title', 'email', 'phone', 'city', 'state', 'linkedinUrl', 'yearsExperience', 'industriesServed', 'qualifications'];
  const fSel = h('select', { id: 'cor-field' }, fields.map((k) => h('option', { value: k, selected: k === field }, FIELD_LABELS[k] || k)));
  const val = h('input', { id: 'cor-value', value: Array.isArray(value) ? value.join(', ') : value ?? '' });
  const st = h('select', { id: 'cor-status' }, h('option', { value: 'unknown' }, 'Unverified correction'), h('option', { value: 'source_confirmed' }, 'I confirmed it at a source'), h('option', { value: 'invalid' }, 'Known to be wrong / invalid'));
  const note = h('input', { id: 'cor-note', placeholder: 'Where did this come from? e.g. firm website, 2026-10-26' });
  modal('Correct a record', h('div', { class: 'stack' }, h('p', { class: 'small muted', style: 'margin:0' }, 'Corrections are kept in the change history and are not overwritten by later imports or enrichment.'),
    h('label', { class: 'field' }, 'Field', fSel), h('label', { class: 'field' }, 'Value (leave blank to remove)', val), h('label', { class: 'field' }, 'Status', st), h('label', { class: 'field' }, 'Source note', note)),
  [h('button', { class: 'btn primary', onclick: async () => { const v = fSel.value === 'industriesServed' || fSel.value === 'qualifications' || fSel.value === 'services' ? val.value.split(',').map((x) => x.trim()).filter(Boolean) : val.value; if (await act(() => call('correctField', S.wsId, { entityType: type, id, field: fSel.value, value: v, status: st.value, note: note.value }), 'Correction saved')) closeModal(); } }, 'Save correction')]);
}
async function drawCompany(d, id) {
  const r = await call('getCompany', S.wsId, id);
  const c = r.company;
  put(d, h('h2', { class: 'title' }, titleCase(c.name)), h('div', { class: 'row' }, simChip(c), suppressedChip(c), c.domain ? h('span', { class: 'mono' }, c.domain) : null));
  const clientIcps = S.icps.filter((i) => i.track === 'client');
  put(d, h('div', { class: 'row' },
    can('enrich.request') ? h('button', { class: 'btn', onclick: () => enrichModal('domain_search', [c.id]) }, 'Find decision-makers…') : null,
    can('draft.write') ? h('button', { class: 'btn', onclick: () => act(() => call('generateResearch', S.wsId, c.id), 'Research summary created') }, 'Create research summary') : null,
    can('prospect.write') && clientIcps.length ? h('select', { 'aria-label': 'Save as company prospect', id: 'co-save', onchange: async (e) => { if (e.target.value) await act(() => call('saveProspect', S.wsId, { companyId: c.id, icpId: e.target.value }), 'Saved as prospect'); } }, h('option', { value: '' }, 'Save as company prospect…'), clientIcps.map((i) => h('option', { value: i.id }, i.name))) : null));
  put(d, h('h3', {}, 'Company facts'), factsTable(c, 'company', can('prospect.correct')));
  if (r.research) put(d, researchBlock(r.research));
  put(d, h('h3', {}, `People at this company (${r.contacts.length})`), r.contacts.length ? h('div', { class: 'stack' }, r.contacts.map((p) => h('button', { class: 'btn', style: 'text-align:left;white-space:normal', onclick: () => openDrawer('contact', p.id) }, h('b', {}, p.name), ` — ${p.fields.title?.value || 'title unknown'} `, p.fields.email ? statusChip(p.fields.email.status) : null, suppressedChip(p)))) : h('p', { class: 'muted' }, 'None on file. "Find decision-makers" searches an enrichment provider for named people at this domain.'));
  if (r.history.length) put(d, h('h3', {}, 'Change history'), historyList(r.history));
}
function researchBlock(rs) {
  return h('div', { class: 'note ai' }, h('div', { class: 'row spread' }, h('b', {}, 'Research summary'), h('span', { class: 'chip sim' }, rs.kind === 'ai_summary' ? 'AI-generated' : 'Generated from stored facts')),
    h('pre', {}, rs.text || 'Not enough facts to summarise.'),
    h('div', { class: 'prov' }, rs.facts.map((f, i) => `[${i + 1}] ${f.citations.map((c) => `${c.source} (${fmtDate(c.retrievedAt)})`).join('; ')}`).join('  ')),
    rs.gaps?.length ? h('div', { class: 'small muted' }, 'Gaps: ' + rs.gaps.join(', ')) : null, h('div', { class: 'small muted' }, rs.disclaimer));
}
function historyList(hist) {
  return h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'Field'), h('th', {}, 'Change'), h('th', {}, 'Source')),
    hist.map((x) => h('tr', {}, h('td', { class: 'mono' }, fmtDate(x.at)), h('td', {}, x.field), h('td', { class: 'small' }, `${fmtVal(x.old)} → ${fmtVal(x.new)}${x.kept ? ' (kept your correction)' : ''}`), h('td', { class: 'small' }, x.source || '')))));
}
const fmtVal = (v) => (v == null || v === '' ? '∅' : Array.isArray(v) ? v.join(', ') : String(v).slice(0, 60));
async function drawContact(d, id) {
  const { contact: c, history } = await call('getContact', S.wsId, id);
  put(d, h('h2', { class: 'title' }, c.name), h('div', { class: 'row' }, simChip(c), suppressedChip(c), c.company ? h('button', { class: 'btn ghost', onclick: () => openDrawer('company', c.company.id) }, titleCase(c.company.name)) : null));
  if (c.suppressed) put(d, h('div', { class: 'callout bad' }, `Suppressed: ${c.suppressed.reason}. It cannot be saved, exported or drafted to.`));
  else if (can('prospect.write')) put(d, h('div', { class: 'row' }, h('select', { id: 'ct-save', 'aria-label': 'Save as prospect', onchange: async (e) => { if (e.target.value) { const p = await act(() => call('saveProspect', S.wsId, { contactId: c.id, icpId: e.target.value }), 'Saved as prospect'); if (p) openDrawer('prospect', p.id); } } }, h('option', { value: '' }, 'Save as prospect with profile…'), S.icps.map((i) => h('option', { value: i.id }, `${i.name}${i.track === 'recruit' ? ' (recruitment)' : ''}`)))));
  put(d, h('h3', {}, 'Person facts'), factsTable(c, 'contact', can('prospect.correct')));
  if (history.length) put(d, h('h3', {}, 'Change history'), historyList(history));
}
async function drawProspect(d, id) {
  const r = await call('getProspect', S.wsId, id);
  const p = r.prospect;
  const name = r.contact?.name || titleCase(r.company?.name);
  put(d, h('h2', { class: 'title' }, name), h('div', { class: 'row' },
    h('span', { class: 'chip ' + (p.track === 'client' ? 'accent' : 'info') }, PIPELINES[p.track].label), h('span', { class: 'chip' }, STAGE_LABELS[p.stage]), qualChip(p.qualification), simChip(p), r.suppressed ? h('span', { class: 'chip bad' }, 'Suppressed') : null,
    p.crm ? h('span', { class: 'chip ' + (p.crm.mode === 'live' ? 'good' : 'sim') }, `${p.crm.mode === 'live' ? 'In GoHighLevel' : 'Simulated CRM'}: ${p.crm.action}`) : null));
  if (r.suppressed) put(d, h('div', { class: 'callout bad' }, `This record is suppressed (${r.suppressed.reason}). It is excluded from exports, CRM sync and drafts.`));
  // Workflow controls
  const ctl = h('div', { class: 'row' });
  if (can('prospect.qualify') && ['new'].includes(p.qualification)) ctl.append(h('button', { class: 'btn primary', onclick: () => reasonModal('Mark qualified', 'Why does this prospect fit? (visible to reviewers)', (reason) => call('qualifyProspect', S.wsId, p.id, { decision: 'qualified', reason })) }, 'Mark qualified'), h('button', { class: 'btn', onclick: () => reasonModal('Not a fit', 'Reason', (reason) => call('qualifyProspect', S.wsId, p.id, { decision: 'rejected', reason })) }, 'Not a fit'));
  if (can('prospect.approve') && p.qualification === 'qualified') ctl.append(h('button', { class: 'btn primary', onclick: () => act(() => call('approveProspect', S.wsId, p.id, { decision: 'approved' }), 'Approved') }, 'Approve for export / CRM'), h('button', { class: 'btn', onclick: () => reasonModal('Send back', 'What needs more research?', (note) => call('approveProspect', S.wsId, p.id, { decision: 'returned', note })) }, 'Send back'));
  if (p.qualification === 'qualified' && !can('prospect.approve')) ctl.append(h('span', { class: 'muted small' }, 'Waiting for a reviewer.'));
  if (can('prospect.write')) {
    ctl.append(h('select', { 'aria-label': 'Stage', id: 'pr-stage', onchange: (e) => act(() => call('updateProspect', S.wsId, p.id, { stage: e.target.value }), 'Stage updated') },
      r.stages.map((s) => h('option', { value: s, selected: s === p.stage, disabled: ['approved', 'in_crm'].includes(s) && s !== p.stage }, STAGE_LABELS[s]))));
  }
  put(d, ctl);
  put(d, h('div', { class: 'grid', style: 'grid-template-columns:repeat(auto-fit,minmax(200px,1fr))' },
    h('label', { class: 'field' }, 'Owner', can('prospect.write') ? ownerSelect(p) : h('span', {}, p.ownerName)),
    h('label', { class: 'field' }, 'Next step', h('input', { id: 'pr-next', value: p.nextStep || '', disabled: !can('prospect.write'), onchange: (e) => act(() => call('updateProspect', S.wsId, p.id, { nextStep: e.target.value }), 'Saved') })),
    h('label', { class: 'field' }, 'Next step due', h('input', { id: 'pr-due', type: 'date', value: p.nextStepDue || '', disabled: !can('prospect.write'), onchange: (e) => act(() => call('updateProspect', S.wsId, p.id, { nextStepDue: e.target.value }), 'Saved') }))));
  // Fit evidence
  if (r.fit) put(d, h('h3', {}, `Fit to "${p.icpName}"`), h('div', { class: 'row' }, fitChip(r.fit), h('span', { class: 'small muted' }, `${r.fit.coverage}% of criteria had data`)),
    h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Criterion'), h('th', {}, 'Wanted'), h('th', {}, 'Found'), h('th', {}, 'Result')),
      r.fit.evidence.map((e) => h('tr', {}, h('td', {}, e.criterion), h('td', { class: 'small' }, e.expected), h('td', { class: 'small' }, e.status === 'missing' ? h('span', { class: 'muted' }, 'Not available') : [String(e.field === 'aum' ? money(e.value) : e.value), e.from ? h('div', { class: 'prov' }, `${e.from.source} · ${fmtDate(e.from.retrievedAt)}`) : null]),
        h('td', {}, h('span', { class: 'chip ' + (e.status === 'match' ? 'good' : e.status === 'missing' ? '' : 'warn') }, e.status === 'match' ? 'Match' : e.status === 'missing' ? 'Missing' : 'No match')))))),
    r.fit.exclusions.length ? h('div', { class: 'callout bad' }, r.fit.exclusions.join('; ')) : null, h('p', { class: 'small muted', style: 'margin:0' }, r.fit.note));
  if (r.contact) put(d, h('h3', {}, 'Person facts'), factsTable(r.contact, 'contact', can('prospect.correct')));
  if (r.company) put(d, h('h3', {}, 'Company facts'), factsTable(r.company, 'company', can('prospect.correct')));
  if (r.duplicates.length) put(d, h('div', { class: 'callout warn' }, `Possible duplicate: ${r.duplicates.map((x) => `${x.name} (${x.title || 'no title'})`).join('; ')}. `, can('prospect.merge') ? h('button', { class: 'btn small', onclick: () => act(() => call('mergeRecords', S.wsId, { type: 'contact', keepId: r.contact.id, mergeId: r.duplicates[0].id }), 'Merged') }, 'Merge into this record') : null));
  // Research & drafts
  put(d, h('h3', {}, 'Research & outreach drafts'), h('div', { class: 'row' },
    can('draft.write') && r.company ? h('button', { class: 'btn', onclick: () => act(() => call('generateResearch', S.wsId, r.company.id), 'Research summary created') }, 'Create research summary') : null,
    can('draft.write') && r.contact && !r.suppressed ? h('button', { class: 'btn', onclick: () => act(() => call('generateDraft', S.wsId, p.id), 'Draft created (not sent)') }, 'Draft introduction') : null,
    h('span', { class: 'small muted' }, 'Drafts are never sent from here.')));
  if (r.research) put(d, researchBlock(r.research));
  for (const dr of r.drafts) put(d, draftBlock(dr));
  // Notes, tasks, lists
  const noteIn = h('textarea', { id: 'pr-note', placeholder: 'Your note (kept separate from sourced facts and AI suggestions)', style: 'min-height:60px' });
  put(d, h('h3', {}, 'Notes'), can('note.write') ? h('div', { class: 'stack' }, noteIn, h('div', {}, h('button', { class: 'btn small', onclick: async () => { if (await act(() => call('addNote', S.wsId, p.id, { body: noteIn.value }), 'Note added')) noteIn.value = ''; } }, 'Add note'))) : null,
    r.notes.length ? h('div', { class: 'stack' }, r.notes.map((n) => h('div', { class: 'note' }, h('div', { class: 'row spread small' }, h('b', {}, `Note by ${n.authorName}`), h('span', { class: 'mono' }, fmtDate(n.at))), h('pre', {}, n.body), n.warnings?.length ? h('div', { class: 'callout warn small' }, n.warnings.join(' ')) : null))) : h('p', { class: 'muted small' }, 'No notes yet.'));
  const taskIn = h('input', { id: 'pr-task', placeholder: 'e.g. Confirm managing partner on firm website' });
  const taskDue = h('input', { id: 'pr-task-due', type: 'date' });
  put(d, h('h3', {}, 'Tasks'), can('task.write') ? h('div', { class: 'row' }, taskIn, taskDue, h('button', { class: 'btn small', onclick: () => act(() => call('createTask', S.wsId, { prospectId: p.id, title: taskIn.value, due: taskDue.value }), 'Task added') }, 'Add task')) : null,
    r.tasks.length ? h('div', { class: 'stack' }, r.tasks.map((t) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: t.done, disabled: !can('task.write'), onchange: (e) => act(() => call('updateTask', S.wsId, t.id, { done: e.target.checked })) }), `${t.title}${t.due ? ` · due ${t.due}` : ''} · ${t.assigneeName}`))) : null);
  const lists = (await api.call('listLists', S.wsId)).filter((l) => l.track === p.track);
  put(d, h('h3', {}, 'Lists'), h('div', { class: 'row' }, r.lists.map((l) => h('span', { class: 'chip accent' }, l.name)),
    can('list.write') && lists.length ? h('select', { 'aria-label': 'Add to list', id: 'pr-list', onchange: (e) => e.target.value && act(() => call('updateList', S.wsId, e.target.value, { add: [p.id] }), 'Added to list') }, h('option', { value: '' }, 'Add to list…'), lists.map((l) => h('option', { value: l.id }, l.name))) : null));
  put(d, h('h3', {}, 'Activity'), h('div', { class: 'stack small' }, r.activity.map((a) => h('div', { class: 'row spread' }, h('span', {}, `${a.text} — ${a.actorName}`), h('span', { class: 'mono' }, fmtDate(a.at))))));
  if (r.history.length) put(d, h('h3', {}, 'Change history'), historyList(r.history));
  if (can('prospect.write')) put(d, h('div', {}, h('button', { class: 'btn danger small', onclick: () => confirmModal('Remove prospect', 'Removes this prospect with its notes, tasks and drafts. The underlying contact stays in the catalog.', 'Remove', async () => { await call('deleteProspect', S.wsId, p.id); closeDrawer(); await render(); }) }, 'Remove prospect')));
}
function qualChip(q) { return h('span', { class: 'chip ' + ({ approved: 'good', qualified: 'info', rejected: 'bad' }[q] || '') }, { new: 'Not yet qualified', qualified: 'Qualified · awaiting review', approved: 'Approved', rejected: 'Not a fit' }[q]); }
function ownerSelect(p) {
  const sel = h('select', { id: 'pr-owner', onchange: (e) => act(() => call('updateProspect', S.wsId, p.id, { ownerId: e.target.value }), 'Owner updated') }, h('option', { value: p.ownerId }, p.ownerName));
  api.call('listMembers', S.wsId).then((ms) => ms.filter((m) => m.role !== 'viewer' && m.userId !== p.ownerId).forEach((m) => sel.append(h('option', { value: m.userId }, m.name)))).catch(() => {});
  return sel;
}
function draftBlock(dr) {
  const body = h('textarea', { id: 'dr-' + dr.id, style: 'min-height:170px' }, dr.body);
  const subj = h('input', { id: 'drs-' + dr.id, value: dr.subject });
  return h('div', { class: 'note ai' },
    h('div', { class: 'row spread' }, h('b', {}, dr.kind === 'user_edited_draft' ? 'Edited draft' : 'Suggested draft'), h('span', { class: 'chip sim' }, dr.method === 'template' ? 'Generated from stored facts (see sources)' : 'AI-generated')),
    h('div', { class: 'small muted' }, dr.label), h('label', { class: 'field' }, 'Subject', subj), body,
    dr.check && !dr.check.ok ? h('div', { class: 'callout bad small' }, dr.check.issues.join(' ')) : null,
    h('div', { class: 'prov' }, 'Facts used: ' + (dr.citations.map((c) => `${FIELD_LABELS[c.field] || c.field} (${c.source})`).join('; ') || 'none beyond the name')),
    h('div', { class: 'row' }, can('draft.write') ? h('button', { class: 'btn small', onclick: () => act(() => call('updateDraft', S.wsId, dr.id, { subject: subj.value, body: body.value }), 'Draft saved') }, 'Save edits') : null,
      h('button', { class: 'btn small', onclick: async () => { try { await navigator.clipboard.writeText(`Subject: ${subj.value}\n\n${body.value}`); toast('Copied'); } catch { body.select(); toast('Press Ctrl/Cmd+C to copy'); } } }, 'Copy')));
}
function reasonModal(title, label, fn) {
  const t = h('textarea', { id: 'reason-text', style: 'min-height:70px' });
  modal(title, h('label', { class: 'field' }, label, t), [h('button', { class: 'btn primary', onclick: async () => { if (await act(() => fn(t.value), 'Saved')) closeModal(); } }, 'Save')]);
}
function confirmModal(title, text, verb, fn) {
  modal(title, h('p', {}, text), [h('button', { class: 'btn danger', onclick: async () => { try { const r = await fn(); closeModal(); if (r !== true) toast('Done'); } catch {} } }, verb)]);
}

// ================= Prospects & lists =================
async function viewProspects(main) {
  const f = S.prospectFilter;
  header(main, 'Prospects & lists', 'Saved prospects with owner, qualification and stage. Only reviewer-approved, unsuppressed records can be exported or sent to a CRM.',
    can('list.write') ? h('button', { class: 'btn', onclick: () => newListModal() }, 'New list') : null);
  const lists = await call('listLists', S.wsId);
  put(main, h('div', { class: 'panel' }, h('div', { class: 'form-grid' },
    h('label', { class: 'field' }, 'Pipeline', h('select', { id: 'pf-track', onchange: (e) => { f.track = e.target.value || undefined; render(); } }, h('option', { value: '' }, 'Both'), Object.entries(PIPELINES).map(([k, v]) => h('option', { value: k, selected: f.track === k }, v.label)))),
    h('label', { class: 'field' }, 'Qualification', h('select', { id: 'pf-q', onchange: (e) => { f.qualification = e.target.value || undefined; render(); } }, h('option', { value: '' }, 'Any'), ['new', 'qualified', 'approved', 'rejected'].map((q) => h('option', { value: q, selected: f.qualification === q }, q)))),
    h('label', { class: 'field' }, 'List', h('select', { id: 'pf-list', onchange: (e) => { f.listId = e.target.value || undefined; render(); } }, h('option', { value: '' }, 'All prospects'), lists.map((l) => h('option', { value: l.id, selected: f.listId === l.id }, `${l.name} (${l.prospectIds.length}) · ${l.track === 'client' ? 'clients' : 'recruits'}`)))),
    h('label', { class: 'field' }, 'Search', h('input', { id: 'pf-q2', value: f.q || '', onchange: (e) => { f.q = e.target.value; render(); } }))),
  h('label', { class: 'check', style: 'margin-top:8px' }, h('input', { type: 'checkbox', id: 'pf-sup', checked: f.excludeSuppressed, onchange: (e) => { f.excludeSuppressed = e.target.checked; render(); } }), 'Hide suppressed')));
  const ps = await call('listProspects', S.wsId, f);
  const sel = S.selected.prospects;
  const ids = () => [...sel];
  put(main, h('div', { class: 'row' }, h('span', { class: 'small muted' }, `${ps.length} prospects`, h('span', { id: 'sel-count' })),
    can('list.write') && lists.length ? h('select', { 'aria-label': 'Add selected to list', id: 'pf-addlist', 'data-sel': '1', onchange: (e) => e.target.value && act(() => call('updateList', S.wsId, e.target.value, { add: ids() }), 'Added to list') }, h('option', { value: '' }, 'Add selected to list…'), lists.map((l) => h('option', { value: l.id }, l.name))) : null,
    f.listId && can('list.write') ? h('button', { class: 'btn', 'data-sel': '1', onclick: () => act(() => call('updateList', S.wsId, f.listId, { remove: ids() }), 'Removed from list') }, 'Remove from list') : null,
    can('export.request') ? h('button', { class: 'btn', 'data-sel': '1', onclick: () => exportModal(ids()) }, 'Export for GoHighLevel…') : null,
    can('crm.request') ? h('button', { class: 'btn', 'data-sel': '1', onclick: () => crmModal(ids()) }, 'Send to CRM…') : null));
  if (!ps.length) { put(main, h('div', { class: 'panel empty' }, 'No prospects match. Save people from Contact Search or firms from Company Search.')); return; }
  const PAGE = 50;
  const pages = Math.max(1, Math.ceil(ps.length / PAGE));
  S.prospectPage = Math.min(S.prospectPage || 1, pages);
  const pageRows = ps.slice((S.prospectPage - 1) * PAGE, S.prospectPage * PAGE);
  put(main, h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, selectAllBox('prospects', pageRows)), h('th', {}, 'Prospect'), h('th', {}, 'Pipeline / stage'), h('th', {}, 'Qualification'), h('th', {}, 'Fit at save'), h('th', {}, 'Owner'), h('th', {}, 'Next step'), h('th', {}, 'Last activity')),
    pageRows.map((p) => h('tr', { class: 'click' + (p.suppressed ? ' dim' : ''), onclick: (e) => { if (e.target.type !== 'checkbox') openDrawer('prospect', p.id); } },
      h('td', {}, h('input', { type: 'checkbox', 'aria-label': 'Select ' + p.name, checked: sel.has(p.id), 'data-row': 'prospects', onchange: (e) => { e.target.checked ? sel.add(p.id) : sel.delete(p.id); syncBulk('prospects'); } })),
      h('td', {}, h('b', {}, p.name || titleCase(p.companyName)), ' ', simChip(p), p.suppressed ? h('span', { class: 'chip bad' }, 'Suppressed') : null, h('div', { class: 'small muted' }, [p.title, titleCase(p.companyName)].filter(Boolean).join(' · '))),
      h('td', { class: 'small' }, `${p.track === 'client' ? 'Client' : 'Recruit'} · ${STAGE_LABELS[p.stage]}`),
      h('td', {}, qualChip(p.qualification)),
      h('td', { class: 'small num' }, p.fitSnapshot ? `${BAND_LABELS[p.fitSnapshot.band]}${p.fitSnapshot.score != null ? ' ' + p.fitSnapshot.score : ''}` : '—'),
      h('td', { class: 'small' }, p.ownerName),
      h('td', { class: 'small' }, p.nextStep ? `${p.nextStep}${p.nextStepDue ? ` (${p.nextStepDue})` : ''}` : h('span', { class: 'muted' }, '—')),
      h('td', { class: 'mono' }, fmtDate(p.lastActivityAt)))))),
  pages > 1 ? h('div', { class: 'row', style: 'justify-content:flex-end' },
    h('button', { class: 'btn small', disabled: S.prospectPage <= 1, onclick: () => { S.prospectPage--; render(); } }, 'Previous'),
    h('span', { class: 'small muted num' }, `Page ${S.prospectPage} of ${pages}`),
    h('button', { class: 'btn small', disabled: S.prospectPage >= pages, onclick: () => { S.prospectPage++; render(); } }, 'Next')) : null);
  syncBulk('prospects');
}
function newListModal() {
  const n = h('input', { id: 'nl-name' });
  const t = h('select', { id: 'nl-track' }, h('option', { value: 'client' }, 'Client acquisition'), h('option', { value: 'recruit' }, 'CMO recruitment'));
  modal('New list', h('div', { class: 'stack' }, h('label', { class: 'field' }, 'Name', n), h('label', { class: 'field' }, 'Pipeline', t)), [h('button', { class: 'btn primary', onclick: async () => { if (await act(() => call('createList', S.wsId, { name: n.value, track: t.value }), 'List created')) closeModal(); } }, 'Create')]);
}
async function exportModal(ids) {
  const pv = await call('previewExport', S.wsId, { prospectIds: ids });
  const purpose = h('input', { id: 'ex-purpose', placeholder: 'e.g. Q4 RIA outreach list for GHL' });
  modal('Export for GoHighLevel', h('div', { class: 'stack' },
    h('p', { style: 'margin:0' }, `${pv.included.length} record(s) will be included. ${pv.excluded.length} excluded.`),
    pv.included.some((x) => x.synthetic) ? h('div', { class: 'callout' }, 'Includes synthetic demo records. Do not import them into a real CRM.') : null,
    pv.excluded.length ? h('details', {}, h('summary', {}, 'Why some records are excluded'), h('ul', { class: 'small' }, pv.excluded.map((x) => h('li', {}, `${x.name || x.id}: ${x.reason}`)))) : null,
    h('p', { class: 'small muted', style: 'margin:0' }, `Fields allowed by your settings: ${Object.entries(pv.fields).filter(([, v]) => v).map(([k]) => FIELD_LABELS[k] || k).join(', ')}. SMS/call DND handling: ${pv.dndMode === 'tag' ? 'tag no-sms-no-call' : pv.dndMode === 'all' ? 'DND on all channels' : 'none'}.`),
    h('label', { class: 'field' }, 'Purpose (kept in the audit log)', purpose),
    h('p', { class: 'small muted', style: 'margin:0' }, can('export.approve') ? 'Your role can approve exports, so this will be ready to download.' : 'A reviewer or admin must approve before download.')),
  [h('button', { class: 'btn primary', disabled: !pv.included.length, onclick: async () => { const r = await act(() => call('requestExport', S.wsId, { prospectIds: ids, purpose: purpose.value })); if (r) { closeModal(); toast(r.status === 'approved' ? 'Export ready in Export & CRM' : 'Sent for approval'); S.view = 'integrations'; await render(); } } }, 'Create export')]);
}
async function crmModal(ids) {
  const conns = await call('listConnections', S.wsId);
  modal('Send to GoHighLevel', h('div', { class: 'stack' },
    h('div', { class: 'callout ' + (conns.crm.mode === 'live' ? 'warn' : '') }, conns.crm.mode === 'live' ? 'Live mode: an approved batch writes contacts into your GoHighLevel sub-account.' : 'Simulated mode: nothing is written to GoHighLevel. Results are labeled simulated.'),
    h('p', { style: 'margin:0' }, 'This creates a batch for review. A reviewer or admin must approve it before anything is pushed, and suppression is re-checked at push time.')),
  [h('button', { class: 'btn primary', onclick: async () => { if (await act(() => call('requestCrmSync', S.wsId, { prospectIds: ids }), 'Batch created for approval')) { closeModal(); S.view = 'integrations'; await render(); } } }, 'Create batch')]);
}

// ================= Pipeline =================
async function viewPipeline(main) {
  const t = S.pipelineTrack;
  header(main, 'Pipeline', 'Client acquisition and CMO recruitment are separate pipelines with separate stages.',
    h('div', { class: 'tabs', role: 'tablist' }, Object.entries(PIPELINES).map(([k, v]) => h('button', { role: 'tab', 'aria-selected': t === k ? 'true' : 'false', onclick: () => { S.pipelineTrack = k; render(); } }, v.label))));
  const ps = await call('listProspects', S.wsId, { track: t });
  put(main, h('div', { class: 'kanban' }, PIPELINES[t].stages.map((s) => {
    const items = ps.filter((p) => p.stage === s);
    return h('div', { class: 'kcol' }, h('h4', {}, STAGE_LABELS[s], h('span', { class: 'num' }, items.length)),
      items.map((p) => h('div', { class: 'kcard', tabindex: '0', role: 'button', onclick: () => openDrawer('prospect', p.id), onkeydown: (e) => { if (e.key === 'Enter') openDrawer('prospect', p.id); } },
        h('b', {}, p.name || titleCase(p.companyName)), h('span', { class: 'small muted' }, titleCase(p.companyName) || p.title || ''), h('div', { class: 'row' }, qualChip(p.qualification), simChip(p)), p.nextStep ? h('span', { class: 'small' }, `Next: ${p.nextStep}`) : null)));
  })));
}

// ================= Tasks =================
async function viewTasks(main) {
  S.taskMine ??= false;
  header(main, 'Tasks', 'Next steps across prospects in this workspace.', h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'tk-mine', checked: S.taskMine, onchange: (e) => { S.taskMine = e.target.checked; render(); } }), 'Only mine'));
  const ts = await call('listTasks', S.wsId, { mine: S.taskMine });
  if (can('task.write')) {
    const t = h('input', { id: 'tk-title', placeholder: 'New task' }), d = h('input', { id: 'tk-due', type: 'date' });
    put(main, h('div', { class: 'row' }, t, d, h('button', { class: 'btn', onclick: () => act(() => call('createTask', S.wsId, { title: t.value, due: d.value }), 'Task added') }, 'Add task')));
  }
  if (!ts.length) { put(main, h('div', { class: 'panel empty' }, 'No tasks.')); return; }
  put(main, h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Done'), h('th', {}, 'Task'), h('th', {}, 'Prospect'), h('th', {}, 'Due'), h('th', {}, 'Assignee')),
    ts.map((t) => h('tr', { class: t.done ? 'dim' : '' }, h('td', {}, h('input', { type: 'checkbox', 'aria-label': 'Done', checked: t.done, disabled: !can('task.write'), onchange: (e) => act(() => call('updateTask', S.wsId, t.id, { done: e.target.checked })) })),
      h('td', {}, t.title), h('td', {}, t.prospectId ? h('button', { class: 'btn ghost', onclick: () => openDrawer('prospect', t.prospectId) }, t.prospectLabel || 'Open') : '—'), h('td', { class: 'mono' }, t.due || '—'), h('td', { class: 'small' }, t.assigneeName))))));
}

// ================= Jobs & usage =================
async function viewJobs(main) {
  header(main, 'Enrichment & usage', 'Every chargeable action shows its cost first, reserves credits against your caps, and can be cancelled while queued.', h('button', { class: 'btn', onclick: () => render() }, 'Refresh'));
  if (can('usage.read')) {
    const u = await call('usageSummary', S.wsId);
    put(main, h('div', { class: 'grid two' }, h('section', { class: 'panel' }, h('h2', {}, `Credits · ${u.month}`), usageMeter(u),
      h('p', { class: 'small muted' }, `Per-user daily limit ${u.perUserDaily} · approval needed above ${u.approvalThreshold} credits · real spend this month ${u.centsCharged ? '$' + (u.centsCharged / 100).toFixed(2) : '$0.00'}`)),
    h('section', { class: 'panel' }, h('h2', {}, 'Recent credit history'), u.ledger.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'Type'), h('th', {}, 'Credits'), h('th', {}, 'Provider')),
      u.ledger.slice(0, 12).map((e) => h('tr', {}, h('td', { class: 'mono' }, fmtDate(e.at)), h('td', {}, e.type), h('td', { class: 'num' }, e.credits), h('td', { class: 'small' }, `${e.provider}${e.simulated ? ' (simulated)' : ''}`))))) : h('p', { class: 'muted' }, 'No usage yet.'))));
  }
  const jobs = await call('listJobs', S.wsId);
  if (!jobs.length) { put(main, h('div', { class: 'panel empty' }, 'No jobs yet. Start one from Company Search ("Find decision-makers") or Contact Search ("Verify emails").')); return; }
  const tone = { succeeded: 'good', completed: 'good', failed: 'bad', partially_failed: 'warn', awaiting_approval: 'warn', queued: 'info', running: 'info', cancelled: '', rejected: 'bad' };
  put(main, h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Job'), h('th', {}, 'Status'), h('th', {}, 'Progress'), h('th', {}, 'Credits'), h('th', {}, 'Requested'), h('th', {}, '')),
    jobs.map((j) => h('tr', {},
      h('td', {}, h('b', {}, j.type === 'crm_sync' ? `CRM sync (${j.mode})` : j.action === 'domain_search' ? 'Find decision-makers' : 'Verify emails'), ' ', j.simulated ? h('span', { class: 'chip sim' }, 'Simulated') : null, h('div', { class: 'small muted' }, `${j.provider} · ${j.items.length} item(s)`), j.lastError && j.status === 'queued' ? h('div', { class: 'small' }, j.lastError) : null),
      h('td', {}, h('span', { class: 'chip ' + (tone[j.status] || '') }, j.status.replace(/_/g, ' '))),
      h('td', { class: 'num small' }, `${j.progress.done} done · ${j.progress.failed} failed / ${j.progress.total}`),
      h('td', { class: 'num small' }, j.estimate ? `${j.chargedCredits || 0} of max ${j.estimate.credits}` : '—'),
      h('td', { class: 'small' }, `${j.requestedByName || ''} ${fmtDate(j.createdAt)}`),
      h('td', {}, h('div', { class: 'row' },
        h('button', { class: 'btn small', onclick: () => jobDetail(j.id) }, 'Results'),
        j.status === 'awaiting_approval' && can('enrich.approve_over_threshold') ? [h('button', { class: 'btn small primary', onclick: () => act(() => call('approveJob', S.wsId, j.id, { decision: 'approve' }), 'Approved') }, 'Approve'), h('button', { class: 'btn small', onclick: () => act(() => call('approveJob', S.wsId, j.id, { decision: 'reject' }), 'Rejected') }, 'Reject')] : null,
        ['queued', 'awaiting_approval', 'running'].includes(j.status) && can('job.cancel') && j.type !== 'crm_sync' ? h('button', { class: 'btn small danger', onclick: () => act(() => call('cancelJob', S.wsId, j.id), 'Cancelled') }, 'Cancel') : null)))))));
}
async function jobDetail(id) {
  const j = await call('getJob', S.wsId, id);
  modal('Job results', h('div', { class: 'stack' }, j.simulated ? h('div', { class: 'callout' }, 'Simulated job. Results are synthetic.') : null,
    h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Item'), h('th', {}, 'Status'), h('th', {}, 'Attempts'), h('th', {}, 'Result')),
      j.items.map((it) => { const r = j.itemResults.find((x) => x.itemKey === it.id); return h('tr', {}, h('td', {}, titleCase(it.name)), h('td', {}, r?.status || 'pending'), h('td', { class: 'num' }, r?.attempts || 0), h('td', { class: 'small' }, r?.summary || r?.error || '')); })))));
}

// ================= Export & CRM =================
async function viewIntegrations(main) {
  header(main, 'Export & CRM', 'Start with a GoHighLevel-ready CSV. Live sync stays off until an admin connects GoHighLevel and the server allows it.');
  const [conns, exports, batches, settings] = await Promise.all([call('listConnections', S.wsId), call('listExports', S.wsId), call('listCrmBatches', S.wsId), call('getSettings', S.wsId)]);
  // Exports
  put(main, h('section', { class: 'panel stack' }, h('h2', {}, 'CSV exports (GoHighLevel import format)'),
    h('p', { class: 'small muted', style: 'margin:0' }, 'Create exports from Prospects & Lists. Each export re-checks approval, suppression and source licensing when the file is generated.'),
    exports.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Created'), h('th', {}, 'Records'), h('th', {}, 'Purpose'), h('th', {}, 'Status'), h('th', {}, '')),
      exports.map((x) => h('tr', {}, h('td', { class: 'small' }, `${fmtDate(x.createdAt)} · ${x.requestedByName}`), h('td', { class: 'num' }, x.prospectIds.length), h('td', { class: 'small' }, x.purpose || '—'), h('td', {}, h('span', { class: 'chip ' + ({ approved: 'good', downloaded: 'good', pending_approval: 'warn', rejected: 'bad' }[x.status] || '') }, x.status.replace(/_/g, ' '))),
        h('td', {}, h('div', { class: 'row' },
          x.status === 'pending_approval' && can('export.approve') ? [h('button', { class: 'btn small primary', onclick: () => act(() => call('approveExport', S.wsId, x.id, { decision: 'approve' }), 'Export approved') }, 'Approve'), h('button', { class: 'btn small', onclick: () => act(() => call('approveExport', S.wsId, x.id, { decision: 'reject' }), 'Rejected') }, 'Reject')] : null,
          ['approved', 'downloaded'].includes(x.status) && can('export.request') ? h('button', { class: 'btn small', onclick: () => downloadExport(x.id) }, api.mode === 'preview' ? 'View CSV' : 'Download CSV') : null,
          x.status === 'downloaded' && !x.importedAt && can('export.request') ? h('button', { class: 'btn small primary', title: 'After importing the file in GoHighLevel', onclick: () => confirmModal('Mark as imported into GoHighLevel', 'Confirm you imported this file into GoHighLevel. Approved, unsuppressed prospects in it move to "In CRM".', 'Mark imported', async () => { const r = await call('confirmCsvImported', S.wsId, x.id); closeModal(); await render(); toast(`${r.marked} moved to In CRM${r.skipped ? `, ${r.skipped} skipped (no longer eligible)` : ''}`); return true; }) }, 'Mark imported') : null,
          x.importedAt ? h('span', { class: 'chip good' }, `Imported ${fmtDate(x.importedAt)}`) : null)))))) : h('p', { class: 'muted' }, 'No exports yet.')));
  // CRM batches
  put(main, h('section', { class: 'panel stack' }, h('h2', {}, 'GoHighLevel sync batches'),
    h('div', { class: 'row' }, h('span', { class: 'chip ' + (conns.crm.status === 'live_ready' ? 'good' : 'sim') }, conns.crm.status === 'live_ready' ? 'Live ready' : 'Simulated'), h('span', { class: 'small muted' }, `Mode: ${conns.crm.mode} · token ${conns.crm.configured ? 'stored' : 'not stored'} · location ${conns.crm.locationId || 'not set'} · server live flag ${conns.crm.liveAllowedByServer ? 'on' : 'off'}`)),
    batches.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Created'), h('th', {}, 'Mode'), h('th', {}, 'Records'), h('th', {}, 'Status'), h('th', {}, '')),
      batches.map((b) => h('tr', {}, h('td', { class: 'small' }, `${fmtDate(b.createdAt)} · ${b.requestedByName}`), h('td', {}, h('span', { class: 'chip ' + (b.mode === 'live' ? 'warn' : 'sim') }, b.mode)), h('td', { class: 'num' }, `${b.items.length}${b.excluded.length ? ` (+${b.excluded.length} excluded)` : ''}`), h('td', {}, b.status.replace(/_/g, ' ')),
        h('td', {}, b.status === 'pending_approval' && can('crm.approve') ? h('button', { class: 'btn small primary', onclick: () => approveBatchModal(b) }, 'Review…') : null))))) : h('p', { class: 'muted' }, 'No batches yet. Select approved prospects and choose "Send to CRM".')));
  // Providers & credentials
  put(main, h('section', { class: 'panel stack' }, h('h2', {}, 'Data providers'),
    h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Provider'), h('th', {}, 'Status'), h('th', {}, 'Details'), h('th', {}, '')),
      conns.providers.map((p) => h('tr', {}, h('td', {}, h('b', {}, p.label), h('div', { class: 'small muted' }, p.kind)), h('td', {}, h('span', { class: 'chip ' + (p.status === 'live' ? 'good' : p.status === 'simulated' ? 'sim' : 'warn') }, p.status)), h('td', { class: 'small' }, p.reason),
        h('td', {}, h('div', { class: 'row' }, p.id !== 'mock' && can('credentials.write') ? h('button', { class: 'btn small', onclick: () => credentialModal(p.id, p.label) }, p.configured ? 'Replace key' : 'Add API key') : null,
          p.id === 'hunter' && p.configured && can('credentials.write') ? h('button', { class: 'btn small', title: 'Free check: no credits used', onclick: async () => { const r = await call('testConnection', S.wsId, { provider: 'hunter' }); const c = r.credits || r.searches; toast(r.ok ? `Hunter connected: ${r.plan} plan${c ? `, ${c.available ?? '?'} available, ${c.used ?? '?'} used` : ''}${r.resetDate ? `, resets ${r.resetDate}` : ''}` : `Hunter: ${r.error}`, !r.ok); } }, 'Test connection') : null))))))));
  if (can('crm.configure')) {
    const loc = h('input', { id: 'crm-loc', value: settings.crm.locationId || '', placeholder: 'Sub-account (location) ID' });
    const mode = h('select', { id: 'crm-mode' }, h('option', { value: 'simulated', selected: settings.crm.mode === 'simulated' }, 'Simulated'), h('option', { value: 'live', selected: settings.crm.mode === 'live', disabled: !settings.server.allowLiveCrm }, `Live${settings.server.allowLiveCrm ? '' : ' (disabled on server)'}`));
    const dnd = h('select', { id: 'crm-dnd' }, [['tag', 'Tag no-sms-no-call (recommended for email)'], ['all', 'DND on all channels'], ['none', 'No DND changes']].map(([v, l]) => h('option', { value: v, selected: settings.crm.dndMode === v }, l)));
    put(main, h('section', { class: 'panel stack' }, h('h2', {}, 'GoHighLevel connection'),
      h('p', { class: 'small muted', style: 'margin:0' }, 'Use a Private Integration Token created inside Fractional Impact’s own sub-account (not agency level) with contacts and opportunities scopes only. See docs/INTEGRATIONS.md.'),
      h('div', { class: 'form-grid' }, h('label', { class: 'field' }, 'Location ID', loc), h('label', { class: 'field' }, 'Mode', mode), h('label', { class: 'field' }, 'SMS / call DND', dnd)),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => act(() => call('updateSettings', S.wsId, { crm: { locationId: loc.value, mode: mode.value, dndMode: dnd.value } }), 'CRM settings saved') }, 'Save CRM settings'),
        h('button', { class: 'btn', onclick: () => credentialModal('ghl', 'GoHighLevel Private Integration Token') }, conns.crm.configured ? 'Replace token' : 'Add token'))));
  }
}
async function downloadExport(id) {
  const r = await call('downloadExport', S.wsId, id);
  if (api.mode === 'preview') {
    const ta = h('textarea', { id: 'csv-out', style: 'min-height:260px;font:12px var(--f-mono)', readonly: true }, r.csv);
    modal(r.filename, h('div', { class: 'stack' }, h('p', { class: 'small muted', style: 'margin:0' }, `${r.manifest.rows} rows · SHA-256 ${r.manifest.sha256.slice(0, 16)}… · suppression checked ${fmtDate(r.manifest.suppressionCheckedAt)}. Synthetic data: do not import into a real CRM.`), ta),
      [h('button', { class: 'btn primary', onclick: async () => { try { await navigator.clipboard.writeText(r.csv); toast('CSV copied'); } catch { ta.select(); toast('Press Ctrl/Cmd+C to copy'); } } }, 'Copy CSV')]);
  } else {
    const a = h('a', { href: URL.createObjectURL(new Blob([r.csv], { type: 'text/csv' })), download: r.filename });
    document.body.append(a); a.click(); a.remove();
  }
  await refresh();
}
function approveBatchModal(b) {
  const confirm = h('input', { id: 'crm-confirm', placeholder: `SYNC ${b.items.length}` });
  modal(`Review ${b.mode} CRM batch`, h('div', { class: 'stack' },
    h('div', { class: 'callout ' + (b.mode === 'live' ? 'warn' : '') }, b.mode === 'live' ? `This will write ${b.items.length} contact(s) into GoHighLevel location ${b.locationId}. Suppression is re-checked for each record at push time, and contacts with DND in GoHighLevel are skipped and added to your suppression list.` : 'Simulated: no data leaves SOAR Lead Gen.'),
    h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Record'), h('th', {}, 'Planned action')), b.dryRun.map((x) => h('tr', {}, h('td', {}, x.name), h('td', { class: 'small' }, x.action))))),
    b.excluded.length ? h('p', { class: 'small muted', style: 'margin:0' }, `Excluded: ${b.excluded.map((x) => `${x.name || x.id} (${x.reason})`).join('; ')}`) : null,
    b.mode === 'live' ? h('label', { class: 'field' }, `Type SYNC ${b.items.length} to approve`, confirm) : null),
  [h('button', { class: 'btn', onclick: async () => { if (await act(() => call('approveCrmSync', S.wsId, b.id, { decision: 'reject' }), 'Rejected')) closeModal(); } }, 'Reject'),
    h('button', { class: 'btn primary', onclick: async () => { if (await act(() => call('approveCrmSync', S.wsId, b.id, { decision: 'approve', confirm: confirm.value }), 'Approved; syncing in the background')) closeModal(); } }, 'Approve')]);
}
function credentialModal(provider, label) {
  const k = h('input', { id: 'cred-key', type: 'password', autocomplete: 'off' });
  modal(`${label}`, h('div', { class: 'stack' }, h('p', { class: 'small', style: 'margin:0' }, 'The key is encrypted on the server, bound to this workspace, and never shown again or sent to the browser. Only admins can replace or remove it.'), h('label', { class: 'field' }, 'Key or token', k)),
    [h('button', { class: 'btn primary', onclick: async () => { if (await act(() => call('setCredential', S.wsId, { provider, secret: k.value }), 'Stored securely')) closeModal(); } }, 'Store key')]);
}

// ================= Data settings: imports, suppression, privacy, retention, duplicates, audit =================
async function viewData(main) {
  S.dataTab ??= 'imports';
  header(main, 'Data settings', 'Where data comes from, who must not be contacted, privacy requests, retention, and the audit trail.');
  const tabs = [['imports', 'Imports'], ['suppression', 'Suppression'], ['privacy', 'Privacy requests'], ['duplicates', 'Duplicates'], ['policy', 'Limits & retention'], ['audit', 'Audit log']];
  put(main, h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': S.dataTab === k ? 'true' : 'false', onclick: () => { S.dataTab = k; render(); } }, l))));
  const box = h('div', { class: 'stack' });
  put(main, box);
  const fn = { imports: tabImports, suppression: tabSuppression, privacy: tabPrivacy, duplicates: tabDuplicates, policy: tabPolicy, audit: tabAudit }[S.dataTab];
  await fn(box);
}
async function tabImports(box) {
  if (can('data.import')) {
    const kind = h('select', { id: 'imp-kind' }, h('option', { value: 'sec_adv' }, 'SEC adviser file (Form ADV monthly report, saved as CSV)'), h('option', { value: 'csv_user' }, 'Your own records (CSV)'));
    const file = h('input', { type: 'file', id: 'imp-file', accept: '.csv,text/csv' });
    const date = h('input', { type: 'date', id: 'imp-date' });
    const attest = h('input', { type: 'checkbox', id: 'imp-attest' });
    const out = h('div', {});
    put(box, h('section', { class: 'panel stack' }, h('h2', {}, 'Import authorized data'),
      h('div', { class: 'form-grid' }, h('label', { class: 'field' }, 'Type', kind), h('label', { class: 'field' }, 'File', file), h('label', { class: 'field' }, 'File date (SEC report month)', date)),
      h('label', { class: 'check' }, attest, h('span', {}, h('b', {}, 'Required. '), 'SEC file: this is the unmodified adviser file from sec.gov, only re-saved as CSV. Your own CSV: my organization is permitted to use these records for business prospecting (e.g., our own CRM export or a licensed list). Never upload scraped data.')),
      h('div', { class: 'small muted' }, 'SEC file: download "Information About Registered Investment Advisers" from sec.gov, open it, and save the sheet as CSV. Headers are matched automatically; unrecognized columns are listed, not guessed. Personal mailboxes and columns about protected traits are ignored.'),
      h('div', {}, h('button', {
        class: 'btn primary', onclick: async () => {
          const f = file.files[0];
          if (!f) return toast('Choose a file first.', true);
          const text = await f.text();
          const r = await act(() => call('importFile', S.wsId, { kind: kind.value, filename: f.name, text, fileDate: date.value, attestation: attest.checked }));
          if (r) out.replaceChildren(importReport(r));
        },
      }, 'Import')), out));
  }
  const ds = await call('listDatasets', S.wsId);
  put(box, h('section', { class: 'panel' }, h('h2', {}, 'Import history'), ds.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Source'), h('th', {}, 'File'), h('th', {}, 'Rows'), h('th', {}, 'Result'), h('th', {}, 'License / terms')),
    ds.map((d) => h('tr', {}, h('td', {}, d.label, d.synthetic ? [' ', h('span', { class: 'chip sim' }, 'Synthetic')] : null), h('td', { class: 'mono' }, `${d.filename} · ${fmtDate(d.importedAt)}`), h('td', { class: 'num' }, d.rows),
      h('td', { class: 'small' }, d.report ? `Companies ${fmtCounts(d.report.companies)}; contacts ${fmtCounts(d.report.contacts)}; ${d.report.skippedDeleted} blocked by deletion records; ${d.report.suppressed} suppressed` : ''), h('td', { class: 'small muted' }, d.license))))) : h('p', { class: 'muted' }, 'Nothing imported yet.')));
}
const fmtCounts = (o) => Object.entries(o || {}).map(([k, v]) => `${v} ${k.replace(/_/g, ' ')}`).join(', ') || 'none';
function importReport(r) {
  return h('div', { class: 'callout' }, h('b', {}, `Imported ${r.rows} rows. `), `Companies: ${fmtCounts(r.companies)}. Contacts: ${fmtCounts(r.contacts)}. `,
    r.skippedDeleted ? `${r.skippedDeleted} skipped because of earlier deletion requests. ` : '', r.suppressed ? `${r.suppressed} marked suppressed. ` : '', r.international ? `${r.international} outside the US (flagged for legal review). ` : '',
    r.rejected.length ? `${r.rejected.length} rows rejected. ` : '', r.unmapped?.length ? h('div', { class: 'small' }, `Columns not used: ${r.unmapped.slice(0, 15).join(', ')}${r.unmapped.length > 15 ? '…' : ''}`) : null,
    r.prohibitedColumnsIgnored?.length ? h('div', { class: 'small' }, `Ignored sensitive columns: ${r.prohibitedColumnsIgnored.join(', ')}`) : null,
    r.notes?.length ? h('details', {}, h('summary', {}, 'Row notes'), h('ul', { class: 'small' }, r.notes.slice(0, 30).map((n) => h('li', {}, n)))) : null);
}
async function tabSuppression(box) {
  if (can('suppression.write')) {
    const kind = h('select', { id: 'sp-kind' }, ['email', 'domain', 'phone', 'linkedin'].map((k) => h('option', { value: k }, k)));
    const val = h('input', { id: 'sp-val', placeholder: 'person@firm.com or firm.com' });
    const reason = h('input', { id: 'sp-reason', placeholder: 'e.g. Unsubscribed, existing client, asked not to be contacted' });
    const scope = S.user.orgRole === 'owner' ? h('select', { id: 'sp-scope' }, h('option', { value: 'workspace' }, 'This workspace'), h('option', { value: 'org' }, 'Every workspace in the organization')) : null;
    put(box, h('section', { class: 'panel stack' }, h('h2', {}, 'Add to suppression list'),
      h('div', { class: 'form-grid' }, h('label', { class: 'field' }, 'Type', kind), h('label', { class: 'field' }, 'Value', val), h('label', { class: 'field' }, 'Reason', reason), scope ? h('label', { class: 'field' }, 'Applies to', scope) : null),
      h('p', { class: 'small muted', style: 'margin:0' }, 'Only a one-way fingerprint and a masked hint are stored. Suppressed people stay visible as suppressed but are excluded from saving, drafts, exports and CRM sync, including when re-imported or re-enriched.'),
      h('div', {}, h('button', { class: 'btn primary', onclick: () => act(() => call('addSuppression', S.wsId, { kind: kind.value, value: val.value, reason: reason.value, scope: scope?.value || 'workspace' }), 'Suppressed') }, 'Suppress'))));
    const sf = h('input', { type: 'file', id: 'sp-file', accept: '.csv,text/csv' });
    const sr = h('input', { id: 'sp-file-reason', placeholder: 'e.g. GoHighLevel DND / unsubscribed export' });
    put(box, h('section', { class: 'panel stack' }, h('h2', {}, 'Import a do-not-contact list'),
      h('p', { class: 'small muted', style: 'margin:0' }, 'In GoHighLevel, filter contacts to DND or unsubscribed, export to CSV, and import it here. Every row is suppressed by its email and phone. Do this whenever you import new prospects into GoHighLevel.'),
      h('div', { class: 'form-grid' }, h('label', { class: 'field' }, 'CSV file', sf), h('label', { class: 'field' }, 'Reason', sr)),
      h('div', {}, h('button', { class: 'btn', onclick: async () => {
        const f = sf.files[0];
        if (!f) return toast('Choose a file first.', true);
        const text = await f.text();
        const r = await act(() => call('importSuppressions', S.wsId, { text, filename: f.name, reason: sr.value }));
        if (r) toast(`${r.added} added to the suppression list · ${r.alreadyListed} already listed · ${r.invalid} rows without a usable email or phone`);
      } }, 'Import list'))));
  }
  if (!can('suppression.read')) { put(box, h('div', { class: 'panel muted' }, 'Your role can add suppressions but not view the list.')); return; }
  const list = await call('listSuppressions', S.wsId);
  put(box, h('section', { class: 'panel' }, h('h2', {}, `Suppression list (${list.length})`), list.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Type'), h('th', {}, 'Value'), h('th', {}, 'Kind'), h('th', {}, 'Reason'), h('th', {}, 'Scope'), h('th', {}, 'Added'), h('th', {}, '')),
    list.map((s) => h('tr', {}, h('td', {}, s.kind), h('td', { class: 'mono' }, s.hint), h('td', {}, h('span', { class: 'chip ' + (s.type === 'tombstone' ? 'bad' : 'warn') }, s.type === 'tombstone' ? 'Deletion record' : 'Do not contact')), h('td', { class: 'small' }, s.reason), h('td', { class: 'small' }, s.scope), h('td', { class: 'mono' }, fmtDate(s.createdAt)),
      h('td', {}, can('privacy.manage') && s.type !== 'tombstone' && s.scope === 'workspace' ? h('button', { class: 'btn small', onclick: () => reasonModal('Remove suppression', 'Why is this person contactable again?', (reason) => call('removeSuppression', S.wsId, s.id, { reason })) }, 'Remove') : null))))) : h('p', { class: 'muted' }, 'Empty.')));
}
async function tabPrivacy(box) {
  if (!can('privacy.manage')) { put(box, h('div', { class: 'panel muted' }, 'Only workspace admins handle privacy requests.')); return; }
  const type = h('select', { id: 'pq-type' }, [['deletion', 'Delete my data'], ['opt_out', 'Do not contact me / opt out'], ['access', 'What data do you hold?'], ['correction', 'Correct my data']].map(([v, l]) => h('option', { value: v }, l)));
  const email = h('input', { id: 'pq-email', type: 'email' }), name = h('input', { id: 'pq-name' }), domain = h('input', { id: 'pq-domain' }), rec = h('input', { id: 'pq-rec', type: 'date' }), det = h('input', { id: 'pq-det' });
  put(box, h('section', { class: 'panel stack' }, h('h2', {}, 'Log a privacy request'),
    h('div', { class: 'form-grid' }, h('label', { class: 'field' }, 'Request', type), h('label', { class: 'field' }, 'Their email', email), h('label', { class: 'field' }, 'Or name', name), h('label', { class: 'field' }, 'and company domain', domain), h('label', { class: 'field' }, 'Received on', rec), h('label', { class: 'field' }, 'Details', det)),
    h('p', { class: 'small muted', style: 'margin:0' }, 'Due date defaults to 45 days (California’s response window). Whether a given law applies to you needs legal review.'),
    h('div', {}, h('button', { class: 'btn primary', onclick: () => act(() => call('createPrivacyRequest', S.wsId, { type: type.value, email: email.value, name: name.value, domain: domain.value, receivedAt: rec.value || undefined, details: det.value }), 'Request logged') }, 'Log request'))));
  const reqs = await call('listPrivacyRequests', S.wsId);
  put(box, h('section', { class: 'panel' }, h('h2', {}, 'Requests'), reqs.length ? h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Type'), h('th', {}, 'Subject'), h('th', {}, 'Matches'), h('th', {}, 'Due'), h('th', {}, 'Status'), h('th', {}, '')),
    reqs.map((r) => h('tr', {}, h('td', {}, r.type), h('td', { class: 'mono' }, r.subject.emailHint || r.subject.domain || '—'), h('td', { class: 'small' }, r.matches.map((m) => m.label).join(', ') || 'none'), h('td', { class: 'mono' }, fmtDate(r.dueAt)), h('td', {}, r.status),
      h('td', {}, r.status === 'open' ? h('button', { class: 'btn small primary', onclick: () => resolveModal(r) }, 'Resolve…') : h('span', { class: 'small muted' }, r.result ? `${r.result.deleted} deleted, ${r.result.suppressed} suppressed` : '')))))) : h('p', { class: 'muted' }, 'No requests.')));
}
function resolveModal(r) {
  const confirm = h('input', { id: 'pq-confirm', placeholder: 'DELETE' });
  const email = h('input', { id: 'pq-email2', type: 'email' });
  const text = { deletion: `Permanently deletes ${r.matches.length} matching record(s) with their prospects, notes, drafts and history, and keeps a one-way fingerprint so they are not re-imported.`, opt_out: 'Adds the person to the suppression list.', access: 'Shows what is held so you can reply to the person.', correction: 'Marks the request done. Make the corrections on the record first.' }[r.type];
  modal('Resolve request', h('div', { class: 'stack' }, h('p', {}, text),
    !r.matches.length && ['deletion', 'opt_out'].includes(r.type) ? h('label', { class: 'field' }, 'No records match yet. Re-enter their email to block it for future imports', email) : null,
    r.type === 'deletion' ? h('label', { class: 'field' }, 'Type DELETE to confirm', confirm) : null),
  [h('button', { class: 'btn primary', onclick: async () => { const out = await act(() => call('resolvePrivacyRequest', S.wsId, r.id, { confirm: confirm.value, email: email.value }), 'Request completed'); if (out) { closeModal(); if (out.records) modal('Data held', h('pre', { class: 'mono', style: 'white-space:pre-wrap' }, JSON.stringify(out.records, null, 2))); } } }, 'Resolve')]);
}
async function tabDuplicates(box) {
  const groups = await call('findDuplicates', S.wsId);
  put(box, h('section', { class: 'panel stack' }, h('h2', {}, 'Possible duplicates'), h('p', { class: 'small muted', style: 'margin:0' }, 'Exact matches (same email, domain or CRD) are merged automatically on import. These are near-matches for a person to decide.'),
    groups.length ? groups.map((g) => h('div', { class: 'note' }, h('b', {}, `${g.type === 'company' ? 'Companies' : 'People'}: ${g.reason}`),
      g.records.map((r, i) => h('div', { class: 'row spread small' }, h('span', {}, `${r.name}${r.title ? ' · ' + r.title : ''}${r.domain ? ' · ' + r.domain : ''} — ${(r.sources || []).join('; ')}`),
        i > 0 && can('prospect.merge') ? h('button', { class: 'btn small', onclick: () => act(() => call('mergeRecords', S.wsId, { type: g.type, keepId: g.records[0].id, mergeId: r.id }), 'Merged') }, `Merge into first`) : null)))) : h('p', { class: 'muted' }, 'No near-duplicates found.')));
}
async function tabPolicy(box) {
  const s = await call('getSettings', S.wsId);
  const edit = can('settings.write');
  const n = (id, label, v, help) => h('label', { class: 'field' }, label, h('input', { id, type: 'number', value: v, disabled: !edit }), help ? h('span', { class: 'small' }, help) : null);
  const exp = Object.keys(s.exportFields).map((k) => h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'ef-' + k, checked: s.exportFields[k], disabled: !edit }), FIELD_LABELS[k] || k));
  const hunterOk = h('input', { type: 'checkbox', id: 'pa-hunter', checked: s.providerApproved.hunter, disabled: !edit });
  put(box, h('section', { class: 'panel stack' }, h('h2', {}, 'Spending limits'),
    h('div', { class: 'form-grid' }, n('st-cap', 'Monthly credit cap (workspace)', s.monthlyCreditCap), n('st-user', 'Daily credits per user', s.perUserDailyCredits), n('st-thr', 'Admin approval above (credits)', s.approvalThresholdCredits)),
    h('label', { class: 'check' }, hunterOk, 'Approve paid Hunter.io usage in this workspace (each run still shows cost and needs confirmation).'),
    h('h3', {}, 'Freshness & retention'),
    h('div', { class: 'form-grid' }, n('st-fresh', 'Mark facts stale after (days)', s.freshnessDays), n('st-ret1', 'Delete unsaved catalog contacts after (months)', s.retentionMonthsUnsaved), n('st-ret2', 'Delete rejected prospects after (months)', s.retentionMonthsRejected)),
    h('h3', {}, 'Fields allowed in exports'), h('div', { class: 'row' }, exp),
    h('h3', {}, 'Draft signature'), h('div', { class: 'form-grid' }, h('label', { class: 'field' }, 'Sender name', h('input', { id: 'st-sn', value: s.senderName, disabled: !edit })), h('label', { class: 'field' }, 'Organization', h('input', { id: 'st-so', value: s.senderOrg, disabled: !edit })), h('label', { class: 'field' }, 'Postal address (required in commercial email)', h('input', { id: 'st-sa', value: s.senderAddress || '', disabled: !edit }))),
    edit ? h('div', { class: 'row' }, h('button', {
      class: 'btn primary', onclick: () => {
        const v = (id) => document.getElementById(id).value;
        return act(() => call('updateSettings', S.wsId, { monthlyCreditCap: v('st-cap'), perUserDailyCredits: v('st-user'), approvalThresholdCredits: v('st-thr'), freshnessDays: v('st-fresh'), retentionMonthsUnsaved: v('st-ret1'), retentionMonthsRejected: v('st-ret2'), senderName: v('st-sn'), senderOrg: v('st-so'), senderAddress: v('st-sa'), providerApproved: { hunter: hunterOk.checked }, exportFields: Object.fromEntries(Object.keys(s.exportFields).map((k) => [k, document.getElementById('ef-' + k).checked])) }), 'Settings saved');
      },
    }, 'Save settings')) : h('p', { class: 'small muted' }, 'Only admins can change these.')));
  if (can('privacy.manage')) {
    const out = h('div', {});
    put(box, h('section', { class: 'panel stack' }, h('h2', {}, 'Run retention'), h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: async () => { const r = await call('runRetention', S.wsId, { dryRun: true }); out.replaceChildren(h('div', { class: 'callout' }, `Would delete ${r.contacts} unsaved contact(s) and ${r.prospects} rejected prospect(s).`)); } }, 'Preview'),
      h('button', { class: 'btn danger', onclick: () => confirmModal('Run retention', 'Permanently deletes records past the retention windows.', 'Delete', async () => { const r = await call('runRetention', S.wsId, { dryRun: false }); out.replaceChildren(h('div', { class: 'callout' }, `Deleted ${r.contacts} contact(s) and ${r.prospects} prospect(s).`)); }) }, 'Run now')), out));
  }
}
async function tabAudit(box) {
  if (!can('audit.read')) { put(box, h('div', { class: 'panel muted' }, 'Only admins can read the audit log.')); return; }
  const rows = await call('listAudit', S.wsId, { limit: 200 });
  let chain = null;
  if (S.user.orgRole === 'owner') chain = await call('verifyAuditChain');
  put(box, h('section', { class: 'panel stack' }, h('h2', {}, 'Audit log'), chain ? h('div', { class: 'callout ' + (chain.ok ? '' : 'bad') }, chain.ok ? `Tamper check passed for all ${chain.entries} organization entries.` : `Tamper check FAILED at entry ${chain.brokenAt}.`) : null,
    h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'Who'), h('th', {}, 'Action'), h('th', {}, 'Details')),
      rows.map((r) => h('tr', {}, h('td', { class: 'mono' }, r.at.slice(0, 16).replace('T', ' ')), h('td', { class: 'small' }, r.actorName), h('td', {}, r.action), h('td', { class: 'mono', style: 'max-width:340px;overflow-wrap:anywhere' }, JSON.stringify(r.details))))))));
}

// ================= Members =================
async function viewMembers(main) {
  header(main, 'Members', 'Roles apply to this workspace only. People only see workspaces they are members of.');
  const ms = await call('listMembers', S.wsId);
  put(main, h('section', { class: 'panel' }, h('div', { class: 'legend' }, Object.entries(ROLE_INFO).map(([r, d]) => [h('span', { class: 'chip accent' }, r), h('span', { class: 'small' }, d)]))));
  let users = [];
  if (S.user.orgRole === 'owner') users = await call('listUsers');
  put(main, h('div', { class: 'table-wrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Email'), h('th', {}, 'Role')),
    ms.map((m) => h('tr', {}, h('td', {}, m.name), h('td', { class: 'mono' }, m.email), h('td', {}, m.orgOwner ? 'admin (organization owner)' : h('select', { 'aria-label': 'Role for ' + m.name, onchange: (e) => act(() => call('setMember', S.wsId, { userId: m.userId, role: e.target.value === 'remove' ? null : e.target.value }), 'Role updated') },
      ['admin', 'prospector', 'reviewer', 'viewer'].map((r) => h('option', { value: r, selected: m.role === r }, r)), h('option', { value: 'remove' }, 'Remove from workspace'))))))));
  if (users.length) {
    const nonMembers = users.filter((u) => !ms.some((m) => m.userId === u.id));
    if (nonMembers.length) {
      const u = h('select', { id: 'mb-user' }, nonMembers.map((x) => h('option', { value: x.id }, `${x.name} (${x.email})`)));
      const r = h('select', { id: 'mb-role' }, ['prospector', 'reviewer', 'viewer', 'admin'].map((x) => h('option', { value: x }, x)));
      put(main, h('section', { class: 'panel row' }, h('label', { class: 'field' }, 'Add existing user', u), h('label', { class: 'field' }, 'Role', r), h('button', { class: 'btn primary', onclick: () => act(() => call('setMember', S.wsId, { userId: u.value, role: r.value }), 'Member added') }, 'Add')));
    }
    if (api.createUser) {
      const e = h('input', { id: 'nu-email', type: 'email' }), n = h('input', { id: 'nu-name' });
      put(main, h('section', { class: 'panel stack' }, h('h2', {}, 'Invite a new user to the organization'), h('div', { class: 'form-grid' }, h('label', { class: 'field' }, 'Email', e), h('label', { class: 'field' }, 'Name', n)),
        h('div', {}, h('button', { class: 'btn', onclick: async () => { try { const r = await api.createUser(e.value, n.value); modal('User created', h('div', { class: 'stack' }, h('p', {}, `Temporary password for ${r.user.email} (shown once):`), h('code', { class: 'mono' }, r.temporaryPassword), h('p', { class: 'small muted' }, r.note))); await render(); } catch (x) { toast(x.message, true); } } }, 'Create user'))));
    }
  }
}
