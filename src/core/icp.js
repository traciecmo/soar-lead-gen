// Ideal customer / candidate profiles and transparent fit evaluation.
// A fit assessment measures how well KNOWN facts match the saved profile. It is not a prediction
// that anyone will buy or join, and missing facts are reported as missing — never assumed.
import { invalid, str } from './util.js';
import { isProhibitedField } from './model.js';

const list = (v, max = 40) => (Array.isArray(v) ? v : String(v || '').split(','))
  .map((x) => str(x, 120)).filter(Boolean).slice(0, max);
const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));

const CLIENT_QUALIFIER_FIELDS = ['name', 'website', 'industry', 'category', 'city', 'state', 'phone', 'employees', 'services', 'businessModel', 'aum', 'clients', 'title', 'seniority'];
const RECRUIT_QUALIFIER_FIELDS = ['title', 'seniority', 'yearsExperience', 'industriesServed', 'qualifications', 'city', 'state'];
const OPS = ['present', 'contains', 'equals', 'gte', 'lte'];

export function normalizeIcp(input = {}) {
  const track = input.track === 'recruit' ? 'recruit' : 'client';
  const c = input.criteria || {};
  const criteria = {
    industries: list(c.industries), categories: list(c.categories), states: list(c.states).map((s) => s.toUpperCase()), cities: list(c.cities),
    employeesMin: num(c.employeesMin), employeesMax: num(c.employeesMax),
    roles: list(c.roles), services: list(c.services), businessModels: list(c.businessModels),
    aumMin: num(c.aumMin), aumMax: num(c.aumMax),
    yearsExperienceMin: num(c.yearsExperienceMin), industriesServed: list(c.industriesServed), qualifications: list(c.qualifications),
    qualifiers: (Array.isArray(c.qualifiers) ? c.qualifiers : []).slice(0, 20).map((q) => ({
      field: str(q.field, 40), op: OPS.includes(q.op) ? q.op : 'present', value: str(q.value, 120), label: str(q.label, 120) || str(q.field, 40), weight: Math.max(0, Math.min(5, num(q.weight) ?? 1)),
    })),
    exclusions: {
      domains: list(c.exclusions?.domains), keywords: list(c.exclusions?.keywords), states: list(c.exclusions?.states).map((s) => s.toUpperCase()), titles: list(c.exclusions?.titles),
    },
  };
  const allowed = track === 'recruit' ? RECRUIT_QUALIFIER_FIELDS : CLIENT_QUALIFIER_FIELDS;
  for (const q of criteria.qualifiers) {
    if (isProhibitedField(q.field)) throw invalid(`"${q.field}" is a protected or sensitive characteristic and cannot be used as a criterion.`);
    if (!allowed.includes(q.field)) throw invalid(`"${q.field}" is not an available criterion for a ${track === 'recruit' ? 'recruitment' : 'client'} profile. Allowed: ${allowed.join(', ')}.`);
  }
  if (track === 'recruit') {
    for (const k of ['aumMin', 'aumMax', 'employeesMin', 'employeesMax']) criteria[k] = null;
    criteria.businessModels = [];
  }
  const name = str(input.name, 120);
  if (!name) throw invalid('Profile name is required.');
  return { name, track, description: str(input.description, 1000), criteria };
}

const val = (entity, f) => entity?.fields?.[f]?.value;
const src = (entity, f) => entity?.fields?.[f] ? { source: entity.fields[f].sourceLabel, retrievedAt: entity.fields[f].retrievedAt, status: entity.fields[f].status } : null;
const has = (v) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);
const text = (v) => (Array.isArray(v) ? v.join(' ') : String(v ?? '')).toLowerCase();
const anyIn = (v, terms) => terms.find((t) => text(v).includes(t.toLowerCase()));

// Evaluate fit of (company, contact) against an ICP. Returns transparent evidence rows.
export function evaluateFit(icp, company, contact) {
  const c = icp.criteria;
  const ev = [];
  const fact = (entity, f) => ({ value: val(entity, f), from: src(entity, f) });
  const add = (criterion, weight, entity, f, test, expected) => {
    const { value, from } = fact(entity, f);
    if (!has(value)) return ev.push({ criterion, expected, status: 'missing', weight, field: f, detail: 'Not available from authorized sources' });
    const hit = test(value);
    ev.push({ criterion, expected, status: hit ? 'match' : 'no_match', weight, field: f, value: Array.isArray(value) ? value.join(', ') : value, from });
  };
  const C = company, P = contact;
  if (icp.track === 'client') {
    if (c.industries.length) add('Industry', 3, C, 'industry', (v) => !!anyIn(v, c.industries), c.industries.join(' / '));
    if (c.categories.length) add('Business category', 2, C, 'category', (v) => !!anyIn(v, c.categories), c.categories.join(' / '));
    if (c.services.length) add('Services offered', 2, C, 'services', (v) => !!anyIn(v, c.services), c.services.join(' / '));
    if (c.businessModels.length) add('Business model', 1, C, 'businessModel', (v) => !!anyIn(v, c.businessModels), c.businessModels.join(' / '));
    if (c.employeesMin != null || c.employeesMax != null)
      add('Company size (employees)', 2, C, 'employees', (v) => (c.employeesMin == null || Number(v) >= c.employeesMin) && (c.employeesMax == null || Number(v) <= c.employeesMax), `${c.employeesMin ?? 0}–${c.employeesMax ?? '∞'}`);
    if (c.aumMin != null || c.aumMax != null)
      add('Regulatory AUM (as reported)', 2, C, 'aum', (v) => (c.aumMin == null || Number(v) >= c.aumMin) && (c.aumMax == null || Number(v) <= c.aumMax), `$${fmtBig(c.aumMin ?? 0)}–${c.aumMax == null ? '∞' : '$' + fmtBig(c.aumMax)}`);
  }
  const geoEntity = icp.track === 'recruit' ? P : (C || P);
  if (c.states.length) add('Geography (state)', 2, geoEntity, 'state', (v) => c.states.includes(String(v).toUpperCase()), c.states.join(', '));
  if (c.cities.length) add('Geography (city)', 1, geoEntity, 'city', (v) => !!anyIn(v, c.cities), c.cities.join(', '));
  if (c.roles.length && P) add(icp.track === 'recruit' ? 'Professional role' : 'Decision-maker role', 3, P, 'title', (v) => !!anyIn(v, c.roles), c.roles.join(' / '));
  if (icp.track === 'recruit') {
    if (c.yearsExperienceMin != null) add('Stated years of experience', 3, P, 'yearsExperience', (v) => Number(v) >= c.yearsExperienceMin, `${c.yearsExperienceMin}+`);
    if (c.industriesServed.length) add('Industries served', 2, P, 'industriesServed', (v) => !!anyIn(v, c.industriesServed), c.industriesServed.join(' / '));
    if (c.qualifications.length) add('Stated qualifications', 2, P, 'qualifications', (v) => !!anyIn(v, c.qualifications), c.qualifications.join(' / '));
  }
  for (const q of c.qualifiers) {
    const entity = ['title', 'seniority', 'yearsExperience', 'industriesServed', 'qualifications'].includes(q.field) ? P : (C || P);
    const test = (v) => q.op === 'present' ? true : q.op === 'contains' ? text(v).includes(q.value.toLowerCase()) : q.op === 'equals' ? text(v) === q.value.toLowerCase()
      : q.op === 'gte' ? Number(v) >= Number(q.value) : Number(v) <= Number(q.value);
    add(q.label, q.weight, entity, q.field, test, q.op === 'present' ? 'Present' : `${q.op} ${q.value}`);
  }
  // Exclusions
  const exclusions = [];
  const domain = val(C, 'website') || '';
  const ex = c.exclusions;
  for (const d of ex.domains) if (d && text(domain).includes(d.toLowerCase())) exclusions.push(`Excluded domain: ${d}`);
  const hay = [val(C, 'name'), val(C, 'category'), val(C, 'services'), val(C, 'industry'), val(P, 'title')].map(text).join(' ');
  for (const k of ex.keywords) if (k && hay.includes(k.toLowerCase())) exclusions.push(`Excluded keyword: ${k}`);
  const st = String(val(geoEntity, 'state') || '').toUpperCase();
  if (st && ex.states.includes(st)) exclusions.push(`Excluded state: ${st}`);
  for (const t of ex.titles) if (t && text(val(P, 'title')).includes(t.toLowerCase())) exclusions.push(`Excluded title: ${t}`);

  const evaluated = ev.filter((e) => e.status !== 'missing');
  const wEval = evaluated.reduce((s, e) => s + e.weight, 0);
  const wAll = ev.reduce((s, e) => s + e.weight, 0);
  const wHit = evaluated.filter((e) => e.status === 'match').reduce((s, e) => s + e.weight, 0);
  const score = wEval ? Math.round((wHit / wEval) * 100) : null;
  const coverage = wAll ? Math.round((wEval / wAll) * 100) : 0;
  let band;
  if (exclusions.length) band = 'excluded';
  else if (!ev.length) band = 'no_criteria';
  else if (coverage < 40) band = 'insufficient_data';
  else if (score >= 75) band = 'strong';
  else if (score >= 45) band = 'partial';
  else band = 'weak';
  return { score: exclusions.length ? 0 : score, coverage, band, evidence: ev, exclusions, icpId: icp.id, icpName: icp.name, note: 'Fit to your saved profile using available facts. Not a prediction of interest or purchase.' };
}
export const BAND_LABELS = { strong: 'Strong fit', partial: 'Partial fit', weak: 'Weak fit', excluded: 'Excluded', insufficient_data: 'Not enough data', no_criteria: 'No criteria set' };
function fmtBig(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(n % 1e9 ? 1 : 0) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(0) + 'K';
  return String(n);
}
export { fmtBig };

// Fractional Impact starter profiles (editable).
export const FI_DEFAULT_ICPS = [
  {
    name: 'Private wealth firms (RIAs)', track: 'client',
    description: 'Independent SEC-registered advisory firms large enough to need marketing leadership but without a full-time CMO.',
    criteria: {
      industries: ['wealth management', 'investment advis'], categories: ['RIA', 'registered investment adviser', 'wealth'],
      states: ['TX', 'OK', 'LA', 'AR', 'CO', 'FL', 'OH'], employeesMin: 5, employeesMax: 150, aumMin: 250000000, aumMax: 5000000000,
      roles: ['founder', 'principal', 'managing partner', 'president', 'ceo', 'coo', 'chief operating', 'director of marketing', 'head of growth'],
      services: ['financial planning', 'wealth management', 'retirement'],
      exclusions: { keywords: ['broker-dealer only', 'insurance agency'], titles: ['intern', 'assistant'] },
    },
  },
  {
    name: 'Law firms', track: 'client',
    description: 'Small and mid-size firms in consumer-facing practice areas where AI search visibility drives intake.',
    criteria: {
      industries: ['legal', 'law'], categories: ['law firm'], states: ['TX'], employeesMin: 5, employeesMax: 200,
      roles: ['managing partner', 'founding partner', 'owner', 'marketing director', 'director of marketing', 'firm administrator', 'coo'],
      services: ['personal injury', 'estate planning', 'family law', 'employment', 'criminal defense', 'business law'],
      exclusions: { titles: ['paralegal', 'legal assistant', 'intern'] },
    },
  },
  {
    name: 'Other professional services', track: 'client',
    description: 'CPA, consulting and specialty professional firms selling high-trust services.',
    criteria: {
      industries: ['accounting', 'consulting', 'professional services', 'real estate'], employeesMin: 10, employeesMax: 250, states: ['TX'],
      roles: ['managing partner', 'founder', 'ceo', 'president', 'coo', 'marketing'],
      exclusions: { titles: ['intern', 'assistant'] },
    },
  },
  {
    name: 'Experienced marketing executives (Fractional CMO recruits)', track: 'recruit',
    description: 'Senior marketing leaders with stated experience in professional services or financial services who may want fractional work. Qualification uses stated professional experience only.',
    criteria: {
      roles: ['cmo', 'chief marketing', 'vp marketing', 'vice president of marketing', 'head of marketing', 'marketing director'],
      yearsExperienceMin: 12, industriesServed: ['financial services', 'wealth', 'legal', 'professional services', 'b2b'],
      qualifications: ['fractional', 'p&l', 'team leadership', 'demand generation', 'brand'],
      exclusions: { titles: ['intern', 'coordinator'] },
    },
  },
];
