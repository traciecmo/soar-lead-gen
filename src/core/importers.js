// Turning user-provided files into normalized source records. Only mapped, allowed columns are kept
// (data minimization); columns that look like sensitive or protected data are dropped and reported.
import { parseCsv } from './csv.js';
import { isProhibitedField } from './catalog.js';
import { normDomain, normEmail, normPhone, clean, FREEMAIL } from './util.js';

export const IMPORT_FIELDS = {
  // company-level
  companyName: { label: 'Company name', level: 'company', attr: 'name', aliases: ['company', 'company name', 'firm', 'firm name', 'organization', 'account name', 'business name', 'primary business name'] },
  domain: { label: 'Company domain', level: 'company', attr: 'domain', aliases: ['domain', 'company domain', 'email domain'] },
  website: { label: 'Website', level: 'company', attr: 'website', aliases: ['website', 'company website', 'url', 'web site', 'website address'] },
  industry: { label: 'Industry', level: 'company', attr: 'industry', aliases: ['industry', 'vertical', 'sector'] },
  category: { label: 'Business category', level: 'company', attr: 'category', aliases: ['category', 'practice area', 'firm type', 'business category', 'sub industry', 'subindustry'] },
  companyCity: { label: 'Company city', level: 'company', attr: 'city', aliases: ['city', 'company city', 'office city'] },
  companyState: { label: 'Company state', level: 'company', attr: 'state', aliases: ['state', 'company state', 'office state', 'st'] },
  companyCountry: { label: 'Company country', level: 'company', attr: 'country', aliases: ['country', 'company country'] },
  companyPhone: { label: 'Company main phone', level: 'company', attr: 'phone', aliases: ['company phone', 'main phone', 'office phone', 'business phone'] },
  employees: { label: 'Employees', level: 'company', attr: 'employees', aliases: ['employees', 'employee count', '# employees', 'headcount', 'company size'] },
  services: { label: 'Services offered', level: 'company', attr: 'services', aliases: ['services', 'services offered', 'practice areas'] },
  businessModel: { label: 'Business model', level: 'company', attr: 'businessModel', aliases: ['business model', 'fee model', 'model'] },
  // contact-level
  firstName: { label: 'First name', level: 'contact', attr: 'firstName', aliases: ['first name', 'firstname', 'given name'] },
  lastName: { label: 'Last name', level: 'contact', attr: 'lastName', aliases: ['last name', 'lastname', 'surname', 'family name'] },
  fullName: { label: 'Full name', level: 'contact', attr: 'fullName', aliases: ['name', 'full name', 'contact name', 'contact'] },
  title: { label: 'Job title', level: 'contact', attr: 'title', aliases: ['title', 'job title', 'position', 'role'] },
  email: { label: 'Business email', level: 'contact', attr: 'email', aliases: ['email', 'email address', 'work email', 'business email'] },
  phone: { label: 'Business phone', level: 'contact', attr: 'phone', aliases: ['phone', 'direct phone', 'work phone', 'phone number', 'direct dial'] },
  phoneType: { label: 'Phone line type', level: 'contact', attr: 'phoneType', aliases: ['phone type', 'line type'] },
  contactCity: { label: 'Contact city', level: 'contact', attr: 'city', aliases: ['contact city', 'person city'] },
  contactState: { label: 'Contact state', level: 'contact', attr: 'state', aliases: ['contact state', 'person state'] },
  linkedinUrl: { label: 'LinkedIn profile URL (as provided)', level: 'contact', attr: 'linkedinUrl', aliases: ['linkedin', 'linkedin url', 'linkedin profile'] },
  yearsLeadership: { label: 'Years in marketing leadership (stated)', level: 'contact', attr: 'yearsLeadership', aliases: ['years leadership', 'years in marketing leadership', 'leadership years'] },
  industriesServed: { label: 'Industries served (stated)', level: 'contact', attr: 'industriesServed', aliases: ['industries served', 'industry experience'] },
  skills: { label: 'Skills / specialties (stated)', level: 'contact', attr: 'skills', aliases: ['skills', 'specialties', 'expertise'] },
  availability: { label: 'Availability (stated)', level: 'contact', attr: 'availability', aliases: ['availability'] },
  externalId: { label: 'Your record ID', level: 'record', attr: 'externalId', aliases: ['id', 'record id', 'external id', 'crm id'] },
};

const LIST_ATTRS = new Set(['services', 'industriesServed', 'skills']);
const NUM_ATTRS = new Set(['employees', 'yearsLeadership', 'regulatoryAum']);
const PERSONAL_HINTS = /(personal|home|private|cell ?phone personal|spouse|family)/i;

export function guessMapping(headers) {
  const mapping = {};
  const used = new Set();
  const norm = (h) => h.toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [key, def] of Object.entries(IMPORT_FIELDS)) {
    const h = headers.find((x) => !used.has(x) && (def.aliases.includes(norm(x)) || norm(x) === norm(def.label)));
    if (h) { mapping[key] = h; used.add(h); }
  }
  return mapping;
}

export function deriveSeniority(title) {
  const t = String(title || '').toLowerCase();
  if (!t) return null;
  if (/\b(founder|owner|principal|proprietor)\b/.test(t)) return 'owner';
  if (/\b(managing partner|partner|shareholder|member)\b/.test(t)) return 'partner';
  if (/\b(ceo|cfo|coo|cmo|cto|cio|chief|president)\b/.test(t)) return 'c_suite';
  if (/\b(vp|vice president|svp|evp|head of)\b/.test(t)) return 'vp';
  if (/\bdirector\b/.test(t)) return 'director';
  if (/\bmanager\b/.test(t)) return 'manager';
  return 'individual';
}

function cleanValue(attr, raw) {
  let v = clean(raw, attr === 'services' || attr === 'skills' ? 600 : 300);
  if (!v) return null;
  if (attr === 'email') return normEmail(v) || { invalid: v };
  if (attr === 'domain') return normDomain(v) || null;
  if (attr === 'website') return /^https?:\/\//i.test(v) ? v : normDomain(v) ? 'https://' + normDomain(v) : null;
  if (attr === 'phone') return normPhone(v) || { invalid: v };
  if (NUM_ATTRS.has(attr)) {
    const n = Number(String(v).replace(/[$,\s]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  if (LIST_ATTRS.has(attr)) return v.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
  if (attr === 'state') return v.length === 2 ? v.toUpperCase() : v;
  return v;
}

// Returns { records, report } where each record is { kind, externalId, company:{attr:value}, contact:{attr:value}, issues[] }.
export function mapCsvRecords(text, mapping) {
  const { headers, records: rows } = parseCsv(text);
  const report = { rows: rows.length, headers, droppedColumns: [], sensitiveColumns: [], invalidValues: 0, emptyRows: 0, freemailEmails: 0 };
  const mappedHeaders = new Set(Object.values(mapping || {}));
  for (const h of headers) {
    if (isProhibitedField(h) || PERSONAL_HINTS.test(h)) report.sensitiveColumns.push(h);
    else if (!mappedHeaders.has(h)) report.droppedColumns.push(h);
  }
  for (const [key, h] of Object.entries(mapping || {})) {
    if (!IMPORT_FIELDS[key]) throw new Error(`Unknown import field ${key}`);
    if (!headers.includes(h)) throw new Error(`Column “${h}” isn’t in the file.`);
    if (isProhibitedField(h) || PERSONAL_HINTS.test(h)) throw new Error(`Column “${h}” looks like sensitive or personal data and can’t be imported.`);
  }
  const out = [];
  for (const row of rows) {
    const rec = { company: {}, contact: {}, issues: [], externalId: null };
    for (const [key, h] of Object.entries(mapping)) {
      const def = IMPORT_FIELDS[key];
      const v = cleanValue(def.attr, row[h]);
      if (v == null) continue;
      if (typeof v === 'object' && !Array.isArray(v) && v.invalid) { rec.issues.push(`${def.label} “${String(v.invalid).slice(0, 60)}” is malformed and was not kept`); report.invalidValues++; continue; }
      if (def.level === 'record') rec.externalId = String(v);
      else rec[def.level][def.attr] = v;
    }
    const c = rec.contact;
    if (!c.fullName && (c.firstName || c.lastName)) c.fullName = [c.firstName, c.lastName].filter(Boolean).join(' ');
    if (c.fullName && !c.firstName && !c.lastName) {
      const parts = c.fullName.split(/\s+/);
      if (parts.length >= 2) { c.firstName = parts[0]; c.lastName = parts.slice(1).join(' '); }
    }
    if (c.title && !c.seniority) c.seniority = deriveSeniority(c.title);
    if (c.email) {
      const d = c.email.split('@')[1];
      if (FREEMAIL.has(d)) { rec.issues.push('Email is a personal webmail address; kept only because you supplied it — confirm it is a business address'); report.freemailEmails++; }
      else if (!rec.company.domain) rec.company.domain = d;
    }
    if (!rec.company.domain && rec.company.website) rec.company.domain = normDomain(rec.company.website) || undefined;
    const hasContact = !!(c.fullName || c.email);
    const hasCompany = !!(rec.company.name || rec.company.domain);
    if (!hasContact && !hasCompany) { report.emptyRows++; continue; }
    rec.kind = hasContact ? 'contact' : 'company';
    out.push(rec);
  }
  return { records: out, report };
}

// ---- SEC Form ADV (Investment Adviser) data files ----
// The SEC publishes Form ADV Part 1A data for registered and exempt reporting advisers as downloadable files.
// Header names vary slightly between releases, so each field accepts several known spellings; the importer reports
// which headers it found. AUM and employee counts are the values the firm reported on its filing, labeled as such.
export const SEC_ADV_FIELDS = {
  crd: ['Organization CRD#', 'Organization CRD #', 'CRD Number', 'Firm CRD#', 'CRD#'],
  secNumber: ['SEC#', 'SEC #', 'SEC Number', 'SEC File Number'],
  name: ['Primary Business Name', 'Business Name', 'Firm Name'],
  legalName: ['Legal Name'],
  street: ['Main Office Street Address 1', 'Main Office Street 1', 'Street Address 1'],
  city: ['Main Office City', 'City'],
  state: ['Main Office State', 'State'],
  postal: ['Main Office Postal Code', 'Postal Code', 'Zip'],
  country: ['Main Office Country', 'Country'],
  phone: ['Main Office Telephone Number', 'Telephone Number', 'Phone'],
  website: ['Website Address', 'Website', 'Web Address'],
  employees: ['5A', 'Total Employees', 'Number of Employees', '5A Total Employees'],
  regulatoryAum: ['5F(2)(c)', '5F2c', 'Total Regulatory AUM', 'Regulatory Assets Under Management', '5F(2)(c) Total'],
  accounts: ['5F(2)(f)', '5F2f', 'Total Number of Accounts'],
  status: ['SEC Current Status', 'Status', 'Registration Status'],
  statusDate: ['SEC Status Effective Date', 'Status Effective Date'],
  latestFiling: ['Latest ADV Filing Date', 'Filing Date'],
};

export function mapSecAdvRecords(text, { sourceUrl } = {}) {
  const { headers, records: rows } = parseCsv(text);
  const find = (alts) => headers.find((h) => alts.some((a) => a.toLowerCase() === h.toLowerCase()));
  const cols = {};
  for (const [k, alts] of Object.entries(SEC_ADV_FIELDS)) { const h = find(alts); if (h) cols[k] = h; }
  const report = { rows: rows.length, headers, recognized: cols, missingColumns: Object.keys(SEC_ADV_FIELDS).filter((k) => !cols[k]), invalidValues: 0, emptyRows: 0 };
  if (!cols.name || !cols.crd) throw new Error('This doesn’t look like an SEC Form ADV data file: it needs at least the firm name and CRD number columns.');
  const out = [];
  for (const row of rows) {
    const get = (k) => (cols[k] ? clean(row[cols[k]], 300) : '');
    const name = get('name') || get('legalName');
    if (!name) { report.emptyRows++; continue; }
    const company = { name, industry: 'Wealth management', category: 'Registered investment adviser' };
    if (get('legalName') && get('legalName') !== name) company.legalName = get('legalName');
    if (get('crd')) company.crd = get('crd');
    if (get('secNumber')) company.secNumber = get('secNumber');
    if (get('city')) company.city = get('city');
    if (get('state')) company.state = get('state').length === 2 ? get('state').toUpperCase() : get('state');
    if (get('country')) company.country = get('country');
    const street = [get('street'), get('city'), get('state'), get('postal')].filter(Boolean).join(', ');
    if (street) company.officeAddress = street;
    const ph = normPhone(get('phone'));
    if (ph) company.phone = ph; else if (get('phone')) report.invalidValues++;
    const site = get('website');
    if (site) {
      const d = normDomain(site.split(/[\s;,]+/)[0]);
      if (d) { company.domain = d; company.website = 'https://' + d; }
    }
    company.hasWebsite = !!company.domain;
    const n = (v) => { const x = Number(String(v).replace(/[$,\s]/g, '')); return v !== '' && Number.isFinite(x) ? x : null; };
    if (n(get('employees')) != null) company.employees = n(get('employees'));
    if (n(get('regulatoryAum')) != null) company.regulatoryAum = n(get('regulatoryAum'));
    if (n(get('accounts')) != null) company.accounts = n(get('accounts'));
    if (get('status')) company.registrationStatus = get('status');
    if (get('latestFiling')) company.latestFiling = get('latestFiling');
    out.push({ kind: 'company', externalId: company.crd ? `CRD-${company.crd}` : null, company, contact: {}, issues: [], sourceUrl: sourceUrl || null });
  }
  return { records: out, report };
}
