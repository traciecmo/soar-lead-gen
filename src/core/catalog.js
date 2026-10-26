// Shared vocabulary: verification statuses, provenance kinds, tracks, pipelines, allowed fields.

// Contact-detail verification statuses. Kept separate on purpose: each means something different.
export const VERIFICATION = {
  provider_supplied: {
    label: 'Provider-supplied',
    tone: 'neutral',
    meaning: 'A data provider returned this value. Nobody has independently confirmed it.',
  },
  source_confirmed: {
    label: 'Source-confirmed',
    tone: 'good',
    meaning: 'Seen on a cited first-party source (the firm’s own website, a regulator filing, or a record the person gave you) on the date shown.',
  },
  deliverable: {
    label: 'Deliverability checked',
    tone: 'good',
    meaning: 'An email verification service reported the mailbox as deliverable on the date shown. This does not establish consent, that the person still works there, or that a message will land in the inbox.',
  },
  catch_all: {
    label: 'Catch-all / uncertain',
    tone: 'warn',
    meaning: 'The domain accepts mail for any address, or the check was inconclusive, so this specific mailbox could not be confirmed.',
  },
  invalid: {
    label: 'Invalid',
    tone: 'bad',
    meaning: 'A verification service reported this address as undeliverable, or the value is malformed. It is excluded from exports.',
  },
  stale: {
    label: 'Stale',
    tone: 'warn',
    meaning: 'The last check or retrieval is older than this workspace’s freshness window. Re-verify before relying on it.',
  },
  unknown: {
    label: 'Unknown',
    tone: 'neutral',
    meaning: 'No check has been run, or the value was entered by a user without evidence.',
  },
};
export const VERIFICATION_KEYS = Object.keys(VERIFICATION);

// Where a value came from.
export const PROVENANCE = {
  public_record: 'Public record (government filing)',
  user_import: 'User-imported file',
  provider: 'Data provider',
  user_entry: 'Entered by a user',
  first_party_site: 'Company’s own website',
  synthetic: 'Synthetic demo data',
};

export const TRACKS = {
  client: { label: 'Client acquisition', noun: 'prospective client' },
  recruit: { label: 'CMO recruitment', noun: 'prospective CMO' },
};

export const PIPELINES = {
  client: [
    { key: 'new', label: 'New' },
    { key: 'researching', label: 'Researching' },
    { key: 'qualified', label: 'Qualified' },
    { key: 'approved', label: 'Approved for outreach' },
    { key: 'contacted', label: 'Contacted (logged)' },
    { key: 'meeting', label: 'Meeting set' },
    { key: 'proposal', label: 'Proposal' },
    { key: 'won', label: 'Won' },
    { key: 'nurture', label: 'Nurture' },
    { key: 'lost', label: 'Closed – not now' },
  ],
  recruit: [
    { key: 'sourced', label: 'Sourced' },
    { key: 'screening', label: 'Screening' },
    { key: 'qualified', label: 'Qualified' },
    { key: 'approved', label: 'Approved to contact' },
    { key: 'contacted', label: 'Contacted (logged)' },
    { key: 'conversation', label: 'Conversation' },
    { key: 'offer', label: 'Agreement sent' },
    { key: 'onboarded', label: 'Onboarded' },
    { key: 'not_a_fit', label: 'Not a fit' },
  ],
};
export const stageLabel = (track, key) => PIPELINES[track]?.find((s) => s.key === key)?.label ?? key;

export const QUALIFICATION = {
  unreviewed: 'Not yet reviewed',
  needs_info: 'Needs more information',
  qualified: 'Qualified',
  disqualified: 'Disqualified',
};

// Approval for outreach/export/CRM: separate from qualification, granted by a reviewer.
export const APPROVAL = { none: 'Not approved', approved: 'Approved for export/CRM', revoked: 'Approval revoked' };

// Fields an ICP may evaluate. Anything else is refused, which keeps sensitive or protected traits out of scoring.
export const ICP_FIELDS = {
  client: {
    industry: { label: 'Industry', level: 'company', type: 'set' },
    category: { label: 'Business category', level: 'company', type: 'set' },
    state: { label: 'State', level: 'company', type: 'set' },
    city: { label: 'City', level: 'company', type: 'set' },
    employees: { label: 'Employees (reported)', level: 'company', type: 'range' },
    services: { label: 'Services offered', level: 'company', type: 'overlap' },
    businessModel: { label: 'Business model', level: 'company', type: 'set' },
    regulatoryAum: { label: 'Regulatory AUM (as filed, USD)', level: 'company', type: 'range' },
    roles: { label: 'Decision-maker role', level: 'contact', type: 'keywords' },
    seniority: { label: 'Seniority', level: 'contact', type: 'set' },
    hasWebsite: { label: 'Has a website on file', level: 'company', type: 'bool' },
  },
  recruit: {
    roles: { label: 'Current or past title', level: 'contact', type: 'keywords' },
    seniority: { label: 'Seniority', level: 'contact', type: 'set' },
    yearsLeadership: { label: 'Years in marketing leadership (stated)', level: 'contact', type: 'range' },
    industriesServed: { label: 'Industries served (stated)', level: 'contact', type: 'overlap' },
    skills: { label: 'Stated skills / specialties', level: 'contact', type: 'overlap' },
    state: { label: 'State (for time zone / travel)', level: 'contact', type: 'set' },
    availability: { label: 'Stated availability', level: 'contact', type: 'set' },
  },
};

// Never collected, stored as a criterion, or inferred. Checked on ICP save, imports and free-text criteria.
export const PROHIBITED_FIELDS = [
  'age', 'birthdate', 'dob', 'dateofbirth', 'birthyear', 'graduationyear', 'gradyear', 'gender', 'sex', 'race', 'ethnicity',
  'religion', 'nationalorigin', 'citizenship', 'immigrationstatus', 'disability', 'health', 'pregnancy', 'maritalstatus',
  'sexualorientation', 'genderidentity', 'veteranstatus', 'photo', 'headshot', 'ssn', 'socialsecurity', 'creditscore',
  'income', 'salary', 'networth', 'homeaddress', 'personalphone', 'personalemail', 'politicalaffiliation', 'unionmembership',
  'criminalhistory', 'arrest', 'familystatus', 'children',
];
export function isProhibitedField(name) {
  const k = String(name || '').toLowerCase().replace(/[^a-z]/g, '');
  return PROHIBITED_FIELDS.some((p) => k === p || (p.length > 4 && k.includes(p)));
}

export const SENIORITY = ['owner', 'partner', 'c_suite', 'vp', 'director', 'manager', 'individual', 'unknown'];
export const SUPPRESSION_REASONS = {
  opt_out: 'Asked not to be contacted',
  deletion_request: 'Deletion request (tombstone)',
  do_not_contact: 'Do not contact (internal decision)',
  bounced: 'Hard bounce reported',
  existing_client: 'Existing client',
  competitor: 'Competitor or partner',
  deleted: 'Record deleted (tombstone)',
};
