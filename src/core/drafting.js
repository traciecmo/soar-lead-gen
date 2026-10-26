// Research summaries and outreach drafts built ONLY from stored, sourced facts.
// The template engine never invents relationships, events, challenges or interest. An optional AI
// generator may rephrase, but its output is checked against the same rules and is labeled AI-generated.
import { fmtBig } from './icp.js';

const v = (e, k) => e?.fields?.[k]?.value;
const cite = (e, k) => {
  const f = e?.fields?.[k];
  return f ? { field: k, source: f.sourceLabel, url: f.sourceUrl || null, retrievedAt: f.retrievedAt, status: f.status } : null;
};

export function buildResearchSummary(company, contacts = []) {
  const facts = [];
  const add = (text, ...cites) => facts.push({ text, citations: cites.filter(Boolean) });
  const name = v(company, 'name');
  if (!name) return { facts: [], gaps: ['Company name'], text: '' };
  const loc = [v(company, 'city'), v(company, 'state')].filter(Boolean).join(', ');
  add(`${name}${loc ? ` is based in ${loc}` : ''}.`, cite(company, 'name'), loc ? cite(company, 'city') || cite(company, 'state') : null);
  if (v(company, 'category') || v(company, 'industry')) add(`Category: ${v(company, 'category') || v(company, 'industry')}.`, cite(company, 'category') || cite(company, 'industry'));
  if (v(company, 'aum') != null) add(`Reported regulatory assets under management: $${fmtBig(v(company, 'aum'))} (as filed; not a measure of revenue).`, cite(company, 'aum'));
  if (v(company, 'employees') != null) add(`Approximately ${v(company, 'employees')} employees, as reported.`, cite(company, 'employees'));
  if (v(company, 'clients') != null) add(`Approximately ${v(company, 'clients')} advisory clients, as reported.`, cite(company, 'clients'));
  if (v(company, 'services')?.length) add(`Services listed: ${[].concat(v(company, 'services')).join(', ')}.`, cite(company, 'services'));
  if (v(company, 'website')) add(`Website: ${v(company, 'website')}.`, cite(company, 'website'));
  const people = contacts.filter((c) => v(c, 'fullName') && v(c, 'title'));
  if (people.length) add(`Known contacts on file: ${people.slice(0, 5).map((c) => `${v(c, 'fullName')} (${v(c, 'title')})`).join('; ')}.`, ...people.slice(0, 5).map((c) => cite(c, 'title')));
  const gaps = ['website', 'employees', 'services', 'city'].filter((k) => v(company, k) == null).map((k) => k);
  return {
    facts,
    gaps,
    text: facts.map((f) => f.text).join(' '),
    method: 'template',
    disclaimer: 'Assembled only from stored facts with the sources shown. No web browsing or inference was used.',
  };
}

// Phrases that would imply facts we do not have. Drafts containing them are rejected.
const FORBIDDEN = [
  /\bcongrat/i, /\bi (saw|noticed|read|heard)\b/i, /\byou (mentioned|expressed|asked|requested|reached out)/i, /\bas (we|you) discussed\b/i,
  /\bour (mutual|shared) (friend|connection|contact)/i, /\breferred (me|by)\b/i, /\bfollowing up on our\b/i, /\byou('re| are) (looking|struggling|interested)/i,
  /\brecent(ly)? (news|announcement|funding|acquisition|hire|award|launch)/i, /\bguarantee/i, /\bpain point/i, /\bstruggl/i,
];
export function checkDraft(text) {
  const issues = FORBIDDEN.filter((r) => r.test(text)).map((r) => `Contains a claim we cannot support: ${r.source.replace(/\\b|\\/g, '')}`);
  return { ok: !issues.length, issues };
}

// CAN-SPAM: a commercial email needs a valid postal address and a clear way to opt out.
function footer(addr) {
  return ['', addr || '[Add your postal address in Data Settings before sending]', 'Not interested? Reply "unsubscribe" and I will not email you again.'];
}
export function buildIntroDraft({ track, company, contact, senderName = 'Tracie Jones', senderOrg = 'Fractional Impact', senderAddress = '' }) {
  const first = v(contact, 'firstName') || String(v(contact, 'fullName') || '').split(' ')[0] || 'there';
  const firm = v(company, 'name');
  const used = [];
  const use = (e, k) => { const c = cite(e, k); if (c) used.push(c); return v(e, k); };
  let body;
  if (track === 'recruit') {
    const title = use(contact, 'title');
    const served = use(contact, 'industriesServed');
    body = [
      `Hi ${first},`,
      '',
      `I lead ${senderOrg}, a fractional CMO practice serving private wealth firms, law firms and other professional services businesses.${title ? ` Your background as ${title}` : ' Your marketing leadership background'}${served ? ` with experience in ${[].concat(served).slice(0, 3).join(', ')}` : ''} is the kind of experience our clients need.`,
      '',
      'We are building a bench of senior marketing leaders for fractional engagements. Would you be open to a short conversation to see if it fits what you want next?',
      '',
      `${senderName}`,
      senderOrg,
      ...footer(senderAddress),
    ].join('\n');
  } else {
    const loc = use(company, 'city');
    const cat = use(company, 'category') || use(company, 'industry');
    use(company, 'name');
    body = [
      `Hi ${first},`,
      '',
      `I lead ${senderOrg}, a fractional CMO practice for ${/wealth|advis/i.test(cat || '') ? 'private wealth firms' : /law|legal/i.test(cat || '') ? 'law firms' : 'professional services firms'}${loc ? ` and work with firms around ${loc}` : ''}.`,
      '',
      `We help firms like ${firm || 'yours'} build senior marketing leadership without a full-time hire, including how the firm shows up when prospective clients ask AI assistants for recommendations.`,
      '',
      'Would a 20-minute conversation be useful? If the timing is not right, just say so and I will not follow up.',
      '',
      `${senderName}`,
      senderOrg,
      ...footer(senderAddress),
    ].join('\n');
  }
  const check = checkDraft(body);
  return { subject: track === 'recruit' ? `Fractional CMO opportunities at ${senderOrg}` : `Marketing leadership for ${firm || 'your firm'}`, body, citations: used, method: 'template', check };
}
