// Suppression matching and tombstones.
// Suppression entries store only salted hashes of normalized identifiers (email, phone, domain, name+company),
// so a deletion tombstone can block re-imports without keeping the deleted person's details.
import { sha256, normEmail, normPhone, normDomain, normName, normCompany, FREEMAIL } from './util.js';

export const SUPPRESSION_KINDS = ['email', 'phone', 'domain', 'person'];

export function suppressionHash(orgSalt, kind, value) {
  return sha256(`${orgSalt}|${kind}|${value}`);
}

export function normalizeFor(kind, raw) {
  if (kind === 'email') return normEmail(raw);
  if (kind === 'phone') return normPhone(raw);
  if (kind === 'domain') { const d = normDomain(raw); return d && !FREEMAIL.has(d) ? d : ''; }
  if (kind === 'person') {
    // raw: { name, company } or "Name @ Company"
    const r = typeof raw === 'string' ? { name: raw.split('@')[0], company: raw.split('@')[1] } : raw || {};
    const n = normName(r.name); const c = normCompany(r.company);
    return n && c ? `${n}|${c}` : '';
  }
  return '';
}

// Identifiers present on a candidate record (contact + company attrs, plain values).
export function identifiersOf({ contact = {}, company = {} }) {
  const ids = [];
  const e = normEmail(contact.email); if (e) ids.push(['email', e]);
  const p = normPhone(contact.phone); if (p) ids.push(['phone', p]);
  const d = normalizeFor('domain', company.domain || company.website || (e && e.split('@')[1])); if (d) ids.push(['domain', d]);
  const pc = normalizeFor('person', { name: contact.fullName || [contact.firstName, contact.lastName].filter(Boolean).join(' '), company: company.name });
  if (pc) ids.push(['person', pc]);
  return ids;
}

// Domain suppression applies to the company and everyone at it; person/email/phone apply to that contact only.
export function matchSuppression(index, orgSalt, candidate) {
  const hits = [];
  for (const [kind, value] of identifiersOf(candidate)) {
    const h = suppressionHash(orgSalt, kind, value);
    const entries = index.get(h);
    if (entries) for (const s of entries) hits.push({ id: s.id, kind, reason: s.reason, scope: s.scope, tombstone: !!s.tombstone });
  }
  return hits;
}

// Reasons that block saving/enrichment/export entirely. Others (existing client, competitor) flag but allow saving.
export const BLOCKING = new Set(['opt_out', 'deletion_request', 'do_not_contact', 'bounced', 'deleted']);
export const isBlocking = (hits) => hits.some((h) => BLOCKING.has(h.reason) || h.tombstone);
