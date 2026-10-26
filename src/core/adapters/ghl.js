// GoHighLevel (HighLevel) destination: CSV export spec + API v2 adapter (one-way push).
// Docs: marketplace.gohighlevel.com/docs (contacts/upsert, contacts/search/duplicate). Version header is
// configurable (default v3; fall back to 2021-07-28 if an endpoint rejects v3).
import { toCsv, sha256, normPhone } from '../util.js';
import { ProviderError } from './providers.js';

export const GHL_CSV_HEADERS = [
  'First Name', 'Last Name', 'Email', 'Phone', 'Company Name', 'Website', 'City', 'State', 'Country', 'Source', 'Tags', 'DND',
  'Job Title', 'ICP Segment', 'Fit Score', 'InfuseOS Prospect ID', 'Data Provenance', 'Approved By', 'Approved At', 'Note',
  'Pipeline', 'Stage', 'Opportunity Name', 'Status',
];

// rows: [{ prospect, company, contact, approvedByName }] — caller has already enforced permissions,
// approval and suppression; this function only formats authorized fields.
export function buildGhlCsv(rows, { dndMode = 'tag', batchId, pipelineName = 'InfuseOS Prospecting' } = {}) {
  const seen = new Set();
  const out = [];
  for (const { prospect, company, contact, approvedByName, provenance, allowedFields, synthetic } of rows) {
    const f = (e, k) => (allowedFields?.has(k) === false ? '' : e?.fields?.[k]?.value ?? '');
    const email = String(f(contact, 'email') || '').toLowerCase();
    if (email && seen.has(email)) continue;
    if (email) seen.add(email);
    const tags = ['infuse-prospect', `icp-${slug(prospect.icpName || prospect.track)}`, `batch-${batchId}`];
    if (dndMode === 'tag') tags.push('no-sms-no-call');
    if (synthetic) tags.push('synthetic-demo');
    const name = String(f(contact, 'fullName') || '');
    out.push({
      'First Name': contact?.fields?.firstName?.value || name.split(' ')[0] || '',
      'Last Name': contact?.fields?.lastName?.value || name.split(' ').slice(1).join(' ') || '',
      Email: email,
      Phone: normPhone(f(contact, 'phone')) || '',
      'Company Name': f(company, 'name'),
      Website: f(company, 'website'),
      City: f(contact, 'city') || f(company, 'city'),
      State: f(contact, 'state') || f(company, 'state'),
      Country: 'US',
      Source: 'InfuseOS Prospecting',
      Tags: tags.join(','),
      DND: dndMode === 'all' ? 'true' : '',
      'Job Title': f(contact, 'title'),
      'ICP Segment': prospect.icpName || '',
      'Fit Score': prospect.fitSnapshot?.score ?? '',
      'InfuseOS Prospect ID': prospect.id,
      'Data Provenance': provenance,
      'Approved By': approvedByName || '',
      'Approved At': prospect.approvedAt ? prospect.approvedAt.slice(0, 10) : '',
      Note: '',
      Pipeline: pipelineName,
      Stage: 'Approved',
      'Opportunity Name': [f(company, 'name'), name].filter(Boolean).join(' – '),
      Status: 'open',
    });
  }
  const headers = dndMode === 'all' ? GHL_CSV_HEADERS : GHL_CSV_HEADERS.filter((h) => h !== 'DND');
  const csv = toCsv(headers, out);
  return { csv, rowCount: out.length, sha256: sha256(csv), headers };
}
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

export class GhlAdapter {
  constructor({ fetchImpl = globalThis.fetch, baseUrl = 'https://services.leadconnectorhq.com', version = 'v3' } = {}) {
    this.fetch = fetchImpl;
    this.baseUrl = baseUrl;
    this.version = version;
    this.simulated = false;
  }
  async #req(method, path, { token, query, body }) {
    if (!token) throw new ProviderError('not_configured', 'GoHighLevel token is not configured.');
    const url = `${this.baseUrl}${path}${query ? '?' + new URLSearchParams(query) : ''}`;
    let res;
    try {
      res = await this.fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, Version: this.version, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout?.(20000),
      });
    } catch {
      throw new ProviderError('network', 'Could not reach GoHighLevel.', { retryable: true });
    }
    if (res.status === 401 || res.status === 403) throw new ProviderError('auth', 'GoHighLevel rejected the token or scope.', { status: res.status });
    if (res.status === 429) throw new ProviderError('rate_limited', 'GoHighLevel rate limit (100 req / 10 s per location).', { retryable: true, status: 429 });
    if (res.status >= 500) throw new ProviderError('provider_unavailable', `GoHighLevel error ${res.status}.`, { retryable: true, status: res.status });
    if (!res.ok) throw new ProviderError('bad_request', `GoHighLevel rejected the request (${res.status}).`, { status: res.status });
    return res.json();
  }
  async findDuplicate({ token, locationId, email, phone }) {
    const q = { locationId };
    if (email) q.email = email;
    if (phone) q.number = phone;
    const j = await this.#req('GET', '/contacts/search/duplicate', { token, query: q });
    return j?.contact || null;
  }
  async pushContact({ token, locationId, contact, note, dndMode }) {
    const existing = await this.findDuplicate({ token, locationId, email: contact.email, phone: contact.phone });
    if (existing && remoteDnd(existing)) return { action: 'skipped_remote_dnd', remoteId: existing.id };
    const body = {
      locationId, firstName: contact.firstName, lastName: contact.lastName, email: contact.email || undefined, phone: contact.phone || undefined,
      companyName: contact.companyName, website: contact.website, city: contact.city, state: contact.state, source: 'InfuseOS Prospecting',
      tags: contact.tags,
    };
    if (dndMode !== 'none') body.dndSettings = { SMS: { status: 'active' }, Call: { status: 'active' } };
    const j = await this.#req('POST', '/contacts/upsert', { token, body });
    const id = j?.contact?.id;
    if (note && id) await this.#req('POST', `/contacts/${encodeURIComponent(id)}/notes`, { token, body: { body: note.slice(0, 5000) } });
    return { action: j?.new ? 'created' : 'updated', remoteId: id };
  }
}
export function remoteDnd(c) {
  if (c?.dnd === true) return true;
  return Object.values(c?.dndSettings || {}).some((s) => ['active', 'permanent'].includes(s?.status));
}

// Simulated CRM used until an admin connects and enables live sync. Clearly labeled in results.
export class SimulatedCrm {
  constructor() {
    this.simulated = true;
    this.contacts = new Map();
  }
  // Keyed per workspace so one tenant can never observe another tenant's simulated pushes.
  async pushContact({ workspaceId, contact }) {
    const key = `${workspaceId}:` + (contact.email || contact.phone || contact.firstName + contact.lastName).toLowerCase();
    const existed = this.contacts.has(key);
    this.contacts.set(key, contact);
    return { action: existed ? 'updated' : 'created', remoteId: 'sim_' + key.split(':').slice(1).join(':').replace(/[^a-z0-9]/g, '').slice(0, 16) };
  }
}
