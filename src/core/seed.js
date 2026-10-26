// Synthetic demo data. Every firm uses a reserved *.example domain (RFC 2606) and every person is
// invented, so nothing here can be mistaken for, or used to contact, a real business.
import { toCsv } from './util.js';

export const USERS = [
  { key: 'owner', name: 'Tracie (Owner)', email: 'owner@fi-demo.example', orgRole: 'owner' },
  { key: 'prospector', name: 'Jamie (Prospector)', email: 'prospector@fi-demo.example', role: 'prospector' },
  { key: 'reviewer', name: 'Morgan (Reviewer)', email: 'reviewer@fi-demo.example', role: 'reviewer' },
  { key: 'viewer', name: 'Sam (Read-only)', email: 'viewer@fi-demo.example', role: 'viewer' },
  { key: 'clientadmin', name: 'Client Admin (Lakeside)', email: 'admin@lakeside-demo.example', role: 'admin', workspace: 'client' },
];

const SEC_HEADERS = ['Organization CRD#', 'SEC#', 'Primary Business Name', 'Legal Name', 'Main Office City', 'Main Office State', 'Main Office Country', 'Main Office Telephone Number', 'Website Address', '5A', '5C(1)', '5F(2)(c)', 'Latest ADV Filing Date'];
const RIAS = [
  ['Lone Star Legacy Wealth', 'Dallas', 'TX', 'lonestarlegacy.example', 18, 410, 640e6],
  ['Bluebonnet Private Advisors', 'Austin', 'TX', 'bluebonnetpa.example', 9, 220, 310e6],
  ['Trinity Ridge Capital Partners', 'Fort Worth', 'TX', 'trinityridge.example', 42, 1250, 2.1e9],
  ['Cedar Hollow Wealth Management', 'Plano', 'TX', 'cedarhollow.example', 6, 140, 185e6],
  ['Gulfline Family Office', 'Houston', 'TX', 'gulfline.example', 23, 95, 3.4e9],
  ['Red River Fiduciary Group', 'Oklahoma City', 'OK', 'redriverfid.example', 14, 380, 520e6],
  ['Flaky Creek Advisors', 'Frisco', 'TX', 'flaky-advisors.example', 11, 260, 450e6],
  ['Magnolia Path Financial Planning', 'Baton Rouge', 'LA', 'magnoliapath.example', 7, 180, 260e6],
  ['Summit Mesa Wealth', 'Denver', 'CO', 'summitmesa.example', 31, 900, 1.6e9],
  ['Harborview Retirement Advisors', 'Tampa', 'FL', 'harborviewra.example', 4, 75, 90e6],
  ['Pecan Street Investment Counsel', 'San Antonio', 'TX', 'pecanstreetic.example', 16, 330, 780e6],
  ['Northshore Global Advisors', 'Toronto', 'ON', 'northshoreglobal.example', 25, 600, 1.1e9, 'Canada'],
];
const LAW = [
  ['Whitfield & Ashby Injury Lawyers', 'Dallas', 'TX', 'whitfieldashby.example', 'Personal injury', 24],
  ['Sorensen Estate Planning Law', 'Plano', 'TX', 'sorensenestate.example', 'Estate planning; probate', 8],
  ['Marchetti Family Law Group', 'Houston', 'TX', 'marchettifamily.example', 'Family law; divorce', 15],
  ['Kincaid Employment Counsel', 'Austin', 'TX', 'kincaidemployment.example', 'Employment law', 12],
  ['Delacroix Criminal Defense', 'San Antonio', 'TX', 'delacroixdefense.example', 'Criminal defense', 5],
  ['Prescott Business Law PLLC', 'Fort Worth', 'TX', 'prescottbiz.example', 'Business law; contracts', 30],
  ['Outage Law Partners', 'Dallas', 'TX', 'outage-law.example', 'Personal injury', 40],
];
const PRO = [
  ['Holloway CPA Advisors', 'Dallas', 'TX', 'catchall-cpa.example', 'Accounting', 'Tax; advisory', 35],
  ['Vance Strategy Consulting', 'Houston', 'TX', 'vancestrategy.example', 'Consulting', 'Management consulting', 22],
  ['Okafor Commercial Realty', 'Irving', 'TX', 'okaforrealty.example', 'Real estate', 'Commercial brokerage', 48],
  ['Lindqvist Engineering Group', 'Austin', 'TX', 'lindqvisteng.example', 'Engineering', 'Civil engineering', 120],
];
const CONTACTS = [
  // name, title, email local, domain, city, state
  ['Dana Whitfield', 'Managing Partner', 'dana', 'whitfieldashby.example', 'Dallas', 'TX'],
  ['Luis Marchetti', 'Founding Partner', 'luis', 'marchettifamily.example', 'Houston', 'TX'],
  ['Priya Sorensen', 'Owner & Estate Attorney', 'priya', 'sorensenestate.example', 'Plano', 'TX'],
  ['Grant Prescott', 'Firm Administrator', 'gprescott', 'prescottbiz.example', 'Fort Worth', 'TX'],
  ['Elaine Holloway', 'Managing Partner', 'elaine', 'catchall-cpa.example', 'Dallas', 'TX'],
  ['Marcus Vance', 'CEO', 'marcus', 'vancestrategy.example', 'Houston', 'TX'],
  ['Renee Calloway', 'Founder & CEO', 'renee', 'lonestarlegacy.example', 'Dallas', 'TX'],
  ['Theo Ashford', 'Chief Operating Officer', 'theo', 'trinityridge.example', 'Fort Worth', 'TX'],
  ['Kendra Ross', 'Paralegal', 'kendra', 'whitfieldashby.example', 'Dallas', 'TX'],
];
// Recruitment candidates: stated professional experience only. No age, photos or protected traits.
const RECRUITS = [
  ['Avery Lancaster', 'Former CMO, regional wealth management firm', 'avery.lancaster', 'lancaster-consulting.example', 'Dallas', 'TX', 18, 'Financial services; wealth', 'Fractional; P&L ownership; team leadership'],
  ['Jordan Pike', 'VP Marketing, B2B professional services', 'jordan', 'pikeadvisory.example', 'Austin', 'TX', 14, 'Professional services; B2B', 'Demand generation; brand'],
  ['Morgan Ellery', 'Head of Marketing, AmLaw 200 firm', 'mellery', 'ellerymarketing.example', 'Houston', 'TX', 16, 'Legal', 'Brand; team leadership'],
  ['Casey Duarte', 'Marketing Coordinator', 'casey', 'duarte-mktg.example', 'Dallas', 'TX', 3, 'Retail', 'Social media'],
  ['Rowan Petrakis', 'Chief Marketing Officer, insurance carrier', 'rowan', 'petrakis.example', 'Chicago', 'IL', 22, 'Financial services; insurance', 'Fractional; P&L ownership'],
];

export function syntheticSecCsv() {
  return toCsv(SEC_HEADERS, RIAS.map(([n, city, st, d, emp, cl, aum, country], i) => ({
    'Organization CRD#': String(900000 + i * 137), 'SEC#': `801-9${String(1000 + i)}`, 'Primary Business Name': n.toUpperCase(), 'Legal Name': `${n} LLC`,
    'Main Office City': city, 'Main Office State': st, 'Main Office Country': country || 'United States', 'Main Office Telephone Number': `(555) 01${String(10 + i).padStart(2, '0')}-0${100 + i}`,
    'Website Address': `www.${d}`, '5A': String(emp), '5C(1)': String(cl), '5F(2)(c)': String(aum), 'Latest ADV Filing Date': '2026-09-30',
  })));
}
export function syntheticCompanyCsv() {
  const h = ['Company', 'Website', 'Industry', 'Category', 'Services', 'Employees', 'Company City', 'Company State'];
  return toCsv(h, [
    ...LAW.map(([n, c, s, d, svc, e]) => ({ Company: n, Website: d, Industry: 'Legal', Category: 'Law firm', Services: svc, Employees: e, 'Company City': c, 'Company State': s })),
    ...PRO.map(([n, c, s, d, ind, svc, e]) => ({ Company: n, Website: d, Industry: ind, Category: ind === 'Real estate' ? 'Brokerage' : ind + ' firm', Services: svc, Employees: e, 'Company City': c, 'Company State': s })),
  ]);
}
export function syntheticContactCsv() {
  const h = ['First Name', 'Last Name', 'Title', 'Email', 'Company', 'Website', 'City', 'State'];
  return toCsv(h, CONTACTS.map(([n, t, l, d, c, s]) => ({ 'First Name': n.split(' ')[0], 'Last Name': n.split(' ').slice(1).join(' '), Title: t, Email: `${l}@${d}`, Website: d, City: c, State: s })));
}
export function syntheticRecruitCsv() {
  const h = ['First Name', 'Last Name', 'Title', 'Email', 'Website', 'City', 'State', 'Years Experience', 'Industries Served', 'Qualifications'];
  return toCsv(h, RECRUITS.map(([n, t, l, d, c, s, y, ind, q]) => ({ 'First Name': n.split(' ')[0], 'Last Name': n.split(' ').slice(1).join(' '), Title: t, Email: `${l}@${d}`, Website: d, City: c, State: s, 'Years Experience': y, 'Industries Served': ind, Qualifications: q })));
}

// Builds a demo org through the real service layer (no back doors).
export async function seed(platform, { passwordHashFor = () => null } = {}) {
  const ownerSpec = USERS[0];
  const { org, user: owner } = await platform.bootstrapOrg({ orgName: 'Fractional Impact (demo)', owner: { ...ownerSpec, passwordHash: await passwordHashFor(ownerSpec) } });
  const octx = { user: owner };
  const internal = await platform.createWorkspace(octx, { name: 'Fractional Impact — Prospecting', kind: 'internal' });
  const client = await platform.createWorkspace(octx, { name: 'Lakeside Law (client demo)', kind: 'client' });
  const users = { owner };
  for (const u of USERS.slice(1)) {
    const created = await platform.createUser(octx, { email: u.email, name: u.name, passwordHash: await passwordHashFor(u) });
    users[u.key] = { ...created };
    await platform.setMember(octx, u.workspace === 'client' ? client.id : internal.id, { userId: created.id, role: u.role });
  }
  await platform.updateSettings(octx, internal.id, { senderName: 'Tracie Jones', senderOrg: 'Fractional Impact' });
  const icps = await platform.installStarterProfiles(octx, internal.id);
  await platform.importFile(octx, internal.id, { kind: 'sec_adv', synthetic: true, filename: 'synthetic-sec-adviser-sample.csv', fileDate: '2026-10-01', text: syntheticSecCsv() });
  await platform.importFile(octx, internal.id, { kind: 'csv_user', synthetic: true, filename: 'synthetic-firms.csv', text: syntheticCompanyCsv() });
  await platform.importFile(octx, internal.id, { kind: 'csv_user', synthetic: true, filename: 'synthetic-contacts.csv', text: syntheticContactCsv() });
  await platform.importFile(octx, internal.id, { kind: 'csv_user', synthetic: true, filename: 'synthetic-cmo-candidates.csv', text: syntheticRecruitCsv() });
  // Client workspace gets its own, separate data.
  await platform.createIcp(octx, client.id, { name: 'Lakeside referral partners', track: 'client', criteria: { industries: ['wealth'], states: ['TX'] } });
  await platform.importFile(octx, client.id, { kind: 'csv_user', synthetic: true, filename: 'lakeside-partners.csv', text: toCsv(['Company', 'Website', 'Industry', 'Company State'], [{ Company: 'Lakeside Referral Partner One', Website: 'lakeside-partner1.example', Industry: 'Wealth management', 'Company State': 'TX' }]) });
  // A suppression and a past deletion request so those safeguards are visible.
  await platform.addSuppression(octx, internal.id, { kind: 'domain', value: 'delacroixdefense.example', reason: 'Asked not to be contacted (demo)' });
  return { org, users, workspaces: { internal, client }, icps };
}
