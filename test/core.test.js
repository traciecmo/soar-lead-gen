import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256, normEmail, normDomain, normPhone, parseCsv, toCsv, suppressionHash } from '../src/core/util.js';
import { isProhibitedField } from '../src/core/model.js';
import { normalizeIcp, evaluateFit } from '../src/core/icp.js';
import { parseSecAdvRows, parseUserCsv } from '../src/core/adapters/importers.js';
import { checkDraft, buildIntroDraft } from '../src/core/drafting.js';

test('pure-JS sha256 matches node crypto', () => {
  for (const s of ['', 'abc', 'x'.repeat(1000), 'émoji 🚀']) assert.equal(sha256(s), createHash('sha256').update(s).digest('hex'));
});
test('normalizers', () => {
  assert.equal(normEmail(' Jane@Firm.COM '), 'jane@firm.com');
  assert.equal(normEmail('not-an-email'), '');
  assert.equal(normDomain('https://www.Firm.com/about?x=1'), 'firm.com');
  assert.equal(normDomain('jane@firm.com'), 'firm.com');
  assert.equal(normPhone('(214) 555-0101'), '+12145550101');
  assert.equal(normPhone('12'), '');
  assert.equal(suppressionHash('email', 'A@B.com'), suppressionHash('email', 'a@b.com'));
});
test('CSV round trip and formula injection neutralised', () => {
  const csv = toCsv(['a', 'b'], [{ a: '=HYPERLINK("x")', b: 'line\nbreak, "q"' }]);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  const back = parseCsv(csv);
  assert.equal(back.records[0].b, 'line\nbreak, "q"');
});
test('protected attributes are matched as whole words', () => {
  for (const x of ['Gender', 'Date of Birth', 'grad_year', 'Graduation Year', 'Photo URL', 'age', 'Race', 'Religion', 'Pronouns']) assert.equal(isProhibitedField(x), true, x);
  for (const x of ['yearsExperience', 'Years Experience', 'title', 'Message', 'Average Deal Size', 'industriesServed', 'Stage']) assert.equal(isProhibitedField(x), false, x);
});
test('recruitment profiles reject protected criteria and client-only fields', () => {
  assert.throws(() => normalizeIcp({ name: 'x', track: 'recruit', criteria: { qualifiers: [{ field: 'age', op: 'lte', value: '45' }] } }), /protected/);
  assert.throws(() => normalizeIcp({ name: 'x', track: 'recruit', criteria: { qualifiers: [{ field: 'graduationYear', op: 'gte', value: '2000' }] } }), /protected/);
  assert.throws(() => normalizeIcp({ name: 'x', track: 'recruit', criteria: { qualifiers: [{ field: 'aum', op: 'gte', value: '1' }] } }), /not an available criterion/);
  const r = normalizeIcp({ name: 'x', track: 'recruit', criteria: { aumMin: 5, employeesMin: 3 } });
  assert.equal(r.criteria.aumMin, null);
  assert.throws(() => normalizeIcp({ track: 'client' }), /name/);
});
test('fit reports missing facts as missing, never as matches, and exclusions zero the score', () => {
  const icp = normalizeIcp({ name: 'RIA', criteria: { industries: ['wealth'], aumMin: 1e8, states: ['TX'], exclusions: { keywords: ['insurance'] } } });
  const co = { fields: { industry: { value: 'Wealth management' }, state: { value: 'TX' } } };
  const f = evaluateFit(icp, co, null);
  const aum = f.evidence.find((e) => e.field === 'aum');
  assert.equal(aum.status, 'missing');
  assert.equal(f.score, 100);
  assert.ok(f.coverage < 100);
  assert.match(f.note, /Not a prediction/);
  const ex = evaluateFit(icp, { fields: { ...co.fields, name: { value: 'Acme Insurance Agency' } } }, null);
  assert.equal(ex.band, 'excluded');
  assert.equal(ex.score, 0);
});
test('SEC importer reads headers dynamically and refuses non-SEC files', () => {
  const ok = parseSecAdvRows(['Organization CRD#', 'Primary Business Name', 'Main Office State', '5F(2)(c)', 'Website Address', 'Mystery Column'], [{ 'Organization CRD#': '123', 'Primary Business Name': 'X ADVISORS', 'Main Office State': 'tx', '5F(2)(c)': '1,234,567', 'Website Address': 'www.x.com', 'Mystery Column': '?' }]);
  assert.equal(ok.rows[0].company.aum, 1234567);
  assert.equal(ok.rows[0].company.state, 'TX');
  assert.equal(ok.rows[0].company.website, 'https://x.com');
  assert.deepEqual(ok.unmapped, ['Mystery Column']);
  const bad = parseSecAdvRows(['Name', 'Email'], []);
  assert.match(bad.error, /does not look like the SEC/);
});
test('user CSV drops personal mailboxes and reports sensitive columns', () => {
  const r = parseUserCsv(['Name', 'Email', 'Company', 'Gender'], [{ Name: 'A B', Email: 'ab@gmail.com', Company: 'Firm', Gender: 'x' }]);
  assert.equal(r.rows[0].contact.email, undefined);
  assert.deepEqual(r.prohibitedColumnsIgnored, ['Gender']);
  assert.ok(r.rows[0].notes.some((n) => /Personal mailbox/.test(n)));
});
test('draft guardrails reject invented relationships, events and interest', () => {
  for (const bad of ['Congrats on the new office!', 'I noticed you are hiring', 'As we discussed last week', 'Our mutual friend Sam suggested', 'You expressed interest in AEO', 'Saw the recent funding news']) assert.equal(checkDraft(bad).ok, false, bad);
  const d = buildIntroDraft({ track: 'client', company: { fields: { name: { value: 'Firm' }, category: { value: 'Law firm' } } }, contact: { fields: { fullName: { value: 'Ana Ruiz' } } } });
  assert.equal(d.check.ok, true);
  assert.match(d.body, /Hi Ana/);
});
