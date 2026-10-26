// Import parsers for authorized sources. Each returns normalized { company, contact } candidates with
// per-field provenance. Nothing here fetches from the web: files are supplied by the user.
import { normDomain, normEmail, normPhone, str, isNum } from './helpers.js';
import { isProhibitedField } from '../model.js';

// ---- SEC "Information About Registered Investment Advisers" monthly file (exported to CSV) ----
// Headers are read dynamically through an alias table, because the SEC file has no published data
// dictionary and headers are Form ADV item numbers. Unrecognized headers are reported, not guessed.
export const SEC_ALIASES = {
  crd: ['Organization CRD#', 'Organization CRD #', 'CRD Number', 'CRD#', 'Firm CRD#'],
  secNumber: ['SEC#', 'SEC Number', 'SEC File Number'],
  name: ['Primary Business Name', 'Business Name'],
  legalName: ['Legal Name'],
  street: ['Main Office Street Address 1'],
  city: ['Main Office City'],
  state: ['Main Office State'],
  country: ['Main Office Country'],
  postalCode: ['Main Office Postal Code'],
  phone: ['Main Office Telephone Number', 'Main Office Phone'],
  website: ['Website Address', 'Website', 'Web Address'],
  firmType: ['Firm Type'],
  filingDate: ['Latest ADV Filing Date'],
  employees: ['5A', 'Item 5A', '5A Approximate Total Employees'],
  clients: ['5C(1)', 'Item 5C(1)'],
  aum: ['5F(2)(c)', 'Item 5F(2)(c)', '5F2c'],
  accounts: ['5F(2)(f)', 'Item 5F(2)(f)'],
};

export function mapHeaders(headers, aliases) {
  const norm = (h) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
  const byNorm = new Map(headers.map((h) => [norm(h), h]));
  const mapping = {};
  for (const [field, opts] of Object.entries(aliases)) {
    for (const o of opts) if (byNorm.has(norm(o))) { mapping[field] = byNorm.get(norm(o)); break; }
  }
  const used = new Set(Object.values(mapping));
  return { mapping, unmapped: headers.filter((h) => !used.has(h)) };
}

const toNumber = (v) => {
  const n = Number(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null;
};

export function parseSecAdvRows(headers, records, { fileDate } = {}) {
  const { mapping, unmapped } = mapHeaders(headers, SEC_ALIASES);
  const missingRequired = ['name', 'crd'].filter((f) => !mapping[f]);
  if (missingRequired.length) return { error: `This does not look like the SEC adviser file: missing column(s) for ${missingRequired.join(', ')}.`, mapping, unmapped };
  const out = [];
  const g = (r, f) => (mapping[f] ? r[mapping[f]] : undefined);
  for (const r of records) {
    const name = str(g(r, 'name'), 200);
    if (!name) continue;
    const country = str(g(r, 'country'), 60);
    const company = {
      name,
      legalName: str(g(r, 'legalName'), 200) || undefined,
      crd: str(g(r, 'crd'), 20) || undefined,
      secNumber: str(g(r, 'secNumber'), 30) || undefined,
      website: normDomain(g(r, 'website')) ? 'https://' + normDomain(g(r, 'website')) : undefined,
      city: str(g(r, 'city'), 80) || undefined,
      state: str(g(r, 'state'), 20).toUpperCase() || undefined,
      country: country || undefined,
      phone: normPhone(g(r, 'phone')) || undefined,
      employees: toNumber(g(r, 'employees')) ?? undefined,
      clients: toNumber(g(r, 'clients')) ?? undefined,
      aum: toNumber(g(r, 'aum')) ?? undefined,
      industry: 'Wealth management / investment advisory',
      category: 'Registered investment adviser (SEC)',
      street: str(g(r, 'street'), 200) || undefined,
      postalCode: str(g(r, 'postalCode'), 20) || undefined,
    };
    out.push({ company, contact: null, international: !!country && !/^(united states|us|usa)$/i.test(country), sourceRef: company.crd ? `CRD ${company.crd}` : name });
  }
  return { rows: out, mapping, unmapped, fileDate };
}

// ---- User CSV (company and/or contact rows) ----
export const CSV_ALIASES = {
  // company
  companyName: ['Company', 'Company Name', 'Firm', 'Firm Name', 'Organization', 'Account Name', 'Business Name'],
  website: ['Website', 'Company Website', 'Domain', 'Company Domain', 'URL'],
  industry: ['Industry'],
  category: ['Category', 'Business Category', 'Practice Type', 'Firm Type'],
  services: ['Services', 'Practice Areas', 'Specialties'],
  businessModel: ['Business Model'],
  employees: ['Employees', 'Employee Count', 'Company Size', '# Employees'],
  companyPhone: ['Company Phone', 'Main Phone', 'Office Phone'],
  companyCity: ['Company City'],
  companyState: ['Company State'],
  // contact
  firstName: ['First Name', 'First', 'Given Name'],
  lastName: ['Last Name', 'Last', 'Surname', 'Family Name'],
  fullName: ['Name', 'Full Name', 'Contact Name'],
  title: ['Title', 'Job Title', 'Position', 'Role'],
  email: ['Email', 'Email Address', 'Work Email', 'Business Email', 'E-mail Address'],
  phone: ['Phone', 'Direct Phone', 'Work Phone', 'Business Phone'],
  city: ['City', 'Location City'],
  state: ['State', 'Region', 'State/Province'],
  linkedinUrl: ['LinkedIn', 'LinkedIn URL', 'Linkedin Profile', 'URL (LinkedIn)'],
  yearsExperience: ['Years Experience', 'Years of Experience'],
  industriesServed: ['Industries Served', 'Industry Experience'],
  qualifications: ['Qualifications', 'Skills', 'Certifications'],
  connectedOn: ['Connected On'],
};

export function parseUserCsv(headers, records, { overrideMapping } = {}) {
  if (overrideMapping) {
    // A user-supplied mapping may only point known target fields at real, non-sensitive columns.
    if (typeof overrideMapping !== 'object' || Array.isArray(overrideMapping)) return { error: 'Column mapping must be an object of field → column.' };
    const clean = {};
    for (const [field, header] of Object.entries(overrideMapping)) {
      if (!Object.hasOwn(CSV_ALIASES, field)) return { error: `"${field}" is not an importable field.` };
      if (!headers.includes(header)) return { error: `Column "${header}" is not in the file.` };
      if (!isProhibitedField(header)) clean[field] = header; // sensitive columns are dropped and reported below
    }
    overrideMapping = clean;
  }
  const { mapping, unmapped } = overrideMapping ? { mapping: overrideMapping, unmapped: headers.filter((h) => !Object.values(overrideMapping).includes(h)) } : mapHeaders(headers, CSV_ALIASES);
  const prohibited = headers.filter((h) => isProhibitedField(h));
  const g = (r, f) => (mapping[f] ? r[mapping[f]] : undefined);
  const rows = [];
  const rejected = [];
  records.forEach((r, i) => {
    const companyName = str(g(r, 'companyName'), 200);
    const email = normEmail(g(r, 'email'));
    const rawEmail = str(g(r, 'email'), 200);
    let fullName = str(g(r, 'fullName'), 160);
    const first = str(g(r, 'firstName'), 80), last = str(g(r, 'lastName'), 80);
    if (!fullName && (first || last)) fullName = `${first} ${last}`.trim();
    const domain = normDomain(g(r, 'website')) || (email && !FREE.has(email.split('@')[1]) ? email.split('@')[1] : '');
    if (!companyName && !fullName && !domain) { rejected.push({ row: i + 2, reason: 'No company, person or domain' }); return; }
    const company = companyName || domain ? {
      name: companyName || undefined,
      website: domain ? 'https://' + domain : undefined,
      industry: str(g(r, 'industry'), 120) || undefined,
      category: str(g(r, 'category'), 120) || undefined,
      services: splitList(g(r, 'services')),
      businessModel: str(g(r, 'businessModel'), 120) || undefined,
      employees: toNumber(g(r, 'employees')) ?? undefined,
      phone: normPhone(g(r, 'companyPhone')) || undefined,
      city: str(g(r, 'companyCity'), 80) || undefined,
      state: str(g(r, 'companyState'), 20).toUpperCase() || undefined,
    } : null;
    const personalEmail = email && FREE.has(email.split('@')[1]);
    const contact = fullName || email ? {
      fullName: fullName || undefined,
      firstName: first || (fullName ? fullName.split(' ')[0] : undefined),
      lastName: last || (fullName ? fullName.split(' ').slice(1).join(' ') : undefined),
      title: str(g(r, 'title'), 160) || undefined,
      // Personal mailboxes are not collected for prospecting (data minimization).
      email: personalEmail ? undefined : email || undefined,
      phone: normPhone(g(r, 'phone')) || undefined,
      city: str(g(r, 'city'), 80) || undefined,
      state: str(g(r, 'state'), 20).toUpperCase() || undefined,
      linkedinUrl: /linkedin\.com\//i.test(String(g(r, 'linkedinUrl') || '')) ? str(g(r, 'linkedinUrl'), 300) : undefined,
      yearsExperience: toNumber(g(r, 'yearsExperience')) ?? undefined,
      industriesServed: splitList(g(r, 'industriesServed')),
      qualifications: splitList(g(r, 'qualifications')),
    } : null;
    const notes = [];
    if (rawEmail && !email) notes.push('Email was not a valid address and was not imported');
    if (personalEmail) notes.push('Personal mailbox (e.g., Gmail) not imported');
    rows.push({ company, contact, notes, sourceRef: `row ${i + 2}` });
  });
  return { rows, rejected, mapping, unmapped, prohibitedColumnsIgnored: prohibited };
}
const FREE = new Set(['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com', 'icloud.com', 'me.com', 'live.com', 'msn.com', 'protonmail.com', 'proton.me', 'gmx.com']);
function splitList(v) {
  const a = String(v || '').split(/[;|,]/).map((x) => x.trim()).filter(Boolean).slice(0, 20);
  return a.length ? a : undefined;
}
export { isNum };
