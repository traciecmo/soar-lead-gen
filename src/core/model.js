// Domain vocabulary: verification statuses, pipelines, field catalog, restricted attributes.

// Verification statuses are kept separate and never collapsed into a single "verified" flag.
export const VERIFICATION = {
  provider_supplied: {
    label: 'Provider-supplied',
    tone: 'neutral',
    meaning: 'Returned by a data provider or import. Not independently checked by us.',
  },
  source_confirmed: {
    label: 'Source-confirmed',
    tone: 'good',
    meaning: 'Matches an authoritative source we can cite (e.g., the SEC adviser file or the firm’s own website), as of the date shown.',
  },
  deliverable: {
    label: 'Email deliverability checked',
    tone: 'good',
    meaning: 'A verification service reported the mailbox accepts mail. This does not establish consent, current employment, or guaranteed delivery.',
  },
  catch_all: {
    label: 'Catch-all / uncertain',
    tone: 'warn',
    meaning: 'The mail server accepts any address at this domain, so this mailbox could not be confirmed.',
  },
  invalid: {
    label: 'Invalid',
    tone: 'bad',
    meaning: 'A verification service reported this address or number does not exist or rejects mail. Do not use.',
  },
  stale: {
    label: 'Stale',
    tone: 'warn',
    meaning: 'Last retrieved or checked longer ago than this workspace’s freshness window. Re-check before use.',
  },
  unknown: {
    label: 'Unknown',
    tone: 'neutral',
    meaning: 'No verification has been done, or the check could not reach a conclusion.',
  },
};
export const VERIFICATION_KEYS = Object.keys(VERIFICATION);

export const PIPELINES = {
  client: {
    label: 'Client acquisition',
    stages: ['identified', 'researching', 'qualified', 'approved', 'in_crm', 'conversation', 'proposal', 'won', 'lost', 'not_a_fit'],
  },
  recruit: {
    label: 'CMO recruitment',
    stages: ['sourced', 'reviewing', 'qualified', 'approved', 'in_crm', 'conversation', 'interview', 'joined', 'declined', 'not_a_fit'],
  },
};
export const STAGE_LABELS = {
  identified: 'Identified', researching: 'Researching', qualified: 'Qualified', approved: 'Approved', in_crm: 'In CRM',
  conversation: 'In conversation', proposal: 'Proposal', won: 'Won', lost: 'Lost', not_a_fit: 'Not a fit',
  sourced: 'Sourced', reviewing: 'Reviewing', interview: 'Interview', joined: 'Joined', declined: 'Declined',
};

export const QUALIFICATION = ['new', 'qualified', 'approved', 'rejected'];

// Fields we expect per entity; missing fields are shown explicitly.
export const COMPANY_FIELDS = ['name', 'website', 'industry', 'category', 'city', 'state', 'phone', 'employees', 'services', 'businessModel', 'aum', 'clients', 'crd'];
export const CONTACT_FIELDS = ['fullName', 'title', 'email', 'phone', 'city', 'state', 'linkedinUrl', 'seniority', 'yearsExperience', 'industriesServed', 'qualifications'];
export const FIELD_LABELS = {
  name: 'Name', website: 'Website', industry: 'Industry', category: 'Business category', city: 'City', state: 'State', phone: 'Phone',
  employees: 'Employees', services: 'Services', businessModel: 'Business model', aum: 'Regulatory AUM', clients: 'Clients', crd: 'CRD #',
  fullName: 'Name', title: 'Role / title', email: 'Business email', linkedinUrl: 'LinkedIn URL', seniority: 'Seniority',
  yearsExperience: 'Years of experience (stated)', industriesServed: 'Industries served', qualifications: 'Stated qualifications',
};
// Fields that only exist for some industries and must never be invented.
export const NEVER_INFER = ['aum', 'revenue', 'budget', 'intent', 'clients'];

// Attributes that must never be stored, searched or used for qualification — especially in recruitment.
export const PROHIBITED_ATTRIBUTES = [
  'age', 'birth', 'birthdate', 'dob', 'graduation', 'grad_year', 'gradyear', 'gender', 'sex', 'race', 'ethnicity', 'religion', 'national_origin',
  'nationality', 'citizenship', 'immigration', 'disability', 'health', 'pregnancy', 'marital', 'family', 'children', 'sexual', 'orientation',
  'photo', 'headshot', 'pronouns', 'dob', 'veteran', 'genetic', 'salary', 'income', 'net_worth', 'credit', 'criminal', 'arrest', 'political', 'union', 'personal_email', 'home_address', 'personal_phone',
];
// Whole-word matching on the field/column name (camelCase, snake_case and spaces all split into words),
// so "yearsExperience" is allowed while "Gender", "Date of Birth" or "grad_year" are not.
export function isProhibitedField(name) {
  const words = String(name || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const joined = '_' + words.join('_') + '_';
  return PROHIBITED_ATTRIBUTES.some((p) => joined.includes('_' + p + '_'));
}

// Data-source registry: what each kind of source is and how its data may be used.
export const SOURCE_TYPES = {
  sec_adv: {
    label: 'SEC adviser registration file (Form ADV)',
    level: 'company',
    license: 'US government public record. Reuse permitted; cite the SEC and the file date. Covers SEC-registered advisers only.',
    restrictions: { export: true, crm: true },
    url: 'https://www.sec.gov/data-research/sec-markets-data/information-about-registered-investment-advisers-exempt-reporting-advisers',
  },
  csv_user: {
    label: 'Your own records (CSV import)',
    level: 'mixed',
    license: 'Provided by your team. You confirm you are allowed to use these records for prospecting.',
    restrictions: { export: true, crm: true },
  },
  hunter: {
    label: 'Hunter.io (licensed provider)',
    level: 'contact',
    license: 'Licensed under Hunter terms: internal use, your organization is the data controller, no resale or competing database.',
    restrictions: { export: true, crm: true, resale: false },
    url: 'https://hunter.io/terms-of-service',
  },
  synthetic: {
    label: 'Synthetic demo data',
    level: 'mixed',
    license: 'SYNTHETIC — invented records for development and demos. Not real people or firms.',
    restrictions: { export: true, crm: false },
  },
  mock_provider: {
    label: 'Mock enrichment provider (simulated)',
    level: 'contact',
    license: 'SIMULATED — invented results that stand in for a licensed provider. Not real data.',
    restrictions: { export: true, crm: false },
  },
  user_entry: {
    label: 'Entered by a team member',
    level: 'mixed',
    license: 'Typed in by a user; treat as unverified until confirmed.',
    restrictions: { export: true, crm: true },
  },
};
