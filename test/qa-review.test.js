// QA review (Testing & Release Readiness + Security). Adversarial tests written independently of the
// implementation. Tests that FAIL expose real defects (see docs/QA-REVIEW.md, IDs in brackets);
// passing tests document protections that were verified.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup, contactId, companyId, icp, approvedProspect, rejects } from './helpers.js';
import { toCsv, parseCsv } from '../src/core/util.js';
import { PROVIDER_PRICING } from '../src/core/adapters/providers.js';
import { Platform } from '../src/core/services.js';
import { SqliteStore } from '../src/store/sqlite.js';
import { makeProviders } from '../src/core/adapters/providers.js';
import { SimulatedCrm } from '../src/core/adapters/ghl.js';
import { seed, USERS } from '../src/core/seed.js';
import { createApp } from '../src/server/app.js';
import { Vault, hashPassword } from '../src/server/security.js';

const contactCsv = (rows) => toCsv(['First Name', 'Last Name', 'Title', 'Email', 'Website'], rows);
const RENEE = 'renee@lonestarlegacy.example';

async function enrichableCompanies(t, n) {
  const r = await t.P.searchCompanies(t.ctx('owner'), t.ws, { pageSize: 100, hasWebsite: true });
  return r.results.filter((c) => c.domain && !/outage|flaky|catchall/.test(c.domain)).slice(0, n).map((c) => c.id);
}
async function deleteRenee(t) {
  const o = t.ctx('owner');
  const req = await t.P.createPrivacyRequest(o, t.ws, { type: 'deletion', email: RENEE });
  await t.P.resolvePrivacyRequest(o, t.ws, req.id, { confirm: 'DELETE' });
}

// ======================================================================================
// Credits, caps, jobs
// ======================================================================================

test('[QA-01] concurrent enrichment requests cannot together exceed the monthly cap', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  await t.P.updateSettings(o, t.ws, { monthlyCreditCap: 2, perUserDailyCredits: 1000, approvalThresholdCredits: 1000 });
  const ids = await enrichableCompanies(t, 4);
  assert.equal(ids.length, 4);
  const req = (k, two) => t.P.requestEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids: two, confirmCredits: 2, idempotencyKey: k });
  const res = await Promise.allSettled([req('race-a', ids.slice(0, 2)), req('race-b', ids.slice(2, 4))]);
  const ok = res.filter((r) => r.status === 'fulfilled').length;
  const u = await t.P.usageSummary(o, t.ws);
  assert.ok(u.charged + u.reserved <= 2, `cap is 2 credits but ${u.charged + u.reserved} were reserved (${ok} requests accepted)`);
});

test('[QA-01b] concurrent requests by one user cannot together exceed the per-user daily cap', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  await t.P.updateSettings(o, t.ws, { monthlyCreditCap: 1000, perUserDailyCredits: 2, approvalThresholdCredits: 1000 });
  await t.P.updateSettings(o, t.ws, { perUserDailyCredits: 2 });
  const ids = await enrichableCompanies(t, 4);
  const pr = t.ctx('prospector');
  const req = (k, two) => t.P.requestEnrichment(pr, t.ws, { provider: 'mock', action: 'domain_search', ids: two, confirmCredits: 2, idempotencyKey: k });
  await Promise.allSettled([req('d-a', ids.slice(0, 2)), req('d-b', ids.slice(2, 4))]);
  const ledger = await t.store.find('ledger', { workspaceId: t.ws });
  const reserved = ledger.filter((e) => e.type === 'reserve' && e.userId === t.s.users.prospector.id).reduce((s, e) => s + e.credits, 0);
  assert.ok(reserved <= 2, `daily cap is 2 credits but ${reserved} were reserved`);
});

test('[QA-02] a worker whose lease expires mid-item must not cause a second paid provider call', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const [co] = await enrichableCompanies(t, 1);
  const mock = t.P.providers.mock;
  const real = mock.domainSearch.bind(mock);
  let calls = 0, injected = false;
  mock.domainSearch = async (...a) => {
    calls++;
    if (!injected) { injected = true; t.clock.advance(61000); await t.P.runNextJob({ workerId: 'B' }); } // slow provider call; B takes over
    return real(...a);
  };
  const est = await t.P.estimateEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids: [co] });
  await t.P.requestEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids: [co], confirmCredits: est.credits, idempotencyKey: 'lease' });
  await t.P.runNextJob({ workerId: 'A' });
  const charges = (await t.store.find('ledger', { workspaceId: t.ws })).filter((e) => e.type === 'charge');
  assert.ok(charges.length <= 1, 'ledger must not double charge');
  assert.equal(calls, 1, `provider (a paid API in production) was called ${calls} times for one item`);
});

test('[QA-03] a CRM sync worker whose lease expires mid-item must not push the same contact twice', async () => {
  const t = await setup();
  const p = await approvedProspect(t);
  const real = t.P.crm.simulated;
  let pushes = 0, injected = false;
  t.P.crm.simulated = {
    async pushContact(a) {
      pushes++;
      if (!injected) { injected = true; t.clock.advance(61000); await t.P.runNextJob({ workerId: 'B' }); }
      return real.pushContact(a);
    },
  };
  const b = await t.P.requestCrmSync(t.ctx('prospector'), t.ws, { prospectIds: [p.id] });
  await t.P.approveCrmSync(t.ctx('reviewer'), t.ws, b.id, {});
  await t.P.runNextJob({ workerId: 'A' });
  assert.equal(pushes, 1, `same prospect pushed ${pushes} times (a live GHL push also posts a duplicate note)`);
});

test('[QA-04] unknown provider names are rejected as invalid input, not a server crash', async () => {
  const t = await setup();
  for (const provider of ['constructor', 'toString', '__proto__']) {
    await rejects(t.P.estimateEnrichment(t.ctx('owner'), t.ws, { provider, action: 'domain_search', ids: [] }), 400);
  }
});

test('protection: failed provider calls never charge; cancellation of a running job stops it and releases the reservation', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const ids = await enrichableCompanies(t, 3);
  const mock = t.P.providers.mock;
  const real = mock.domainSearch.bind(mock);
  let jobId, first = true;
  mock.domainSearch = async (...a) => {
    if (first) { first = false; await t.P.cancelJob(o, t.ws, jobId); }
    return real(...a);
  };
  const est = await t.P.estimateEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids });
  const r = await t.P.requestEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids, confirmCredits: est.credits, idempotencyKey: 'cx' });
  jobId = r.job.id;
  await t.P.runAllJobs();
  const j = await t.store.get('jobs', jobId);
  assert.equal(j.status, 'cancelled');
  const items = await t.store.find('job_items', { jobId });
  assert.ok(items.length <= 1, 'no further items processed after cancellation');
  const u = await t.P.usageSummary(o, t.ws);
  assert.equal(u.reserved, 0);
  assert.ok(u.charged <= 1);
});

test('protection: confirmation must equal the recomputed estimate; mismatched/missing confirmation never reserves', async () => {
  const t = await setup();
  const ids = await enrichableCompanies(t, 2);
  for (const confirmCredits of [undefined, null, '', 1, '1', 3, 'two']) {
    await rejects(t.P.requestEnrichment(t.ctx('prospector'), t.ws, { provider: 'mock', action: 'domain_search', ids, confirmCredits, idempotencyKey: 'k' + String(confirmCredits) }), 422);
  }
  assert.equal((await t.store.find('ledger', {})).length, 0);
  assert.equal((await t.store.find('jobs', {})).length, 0);
});

// ======================================================================================
// Audit
// ======================================================================================

test('[QA-05] concurrent audited actions keep the audit hash chain valid', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  await Promise.all([1, 2, 3].map((i) => t.P.createIcp(o, t.ws, { name: 'race ' + i })));
  const v = await t.P.verifyAuditChain(o);
  assert.equal(v.ok, true, `audit chain broken at seq ${v.brokenAt}`);
  const seqs = (await t.store.find('audit', { orgId: t.s.org.id })).map((e) => e.seq);
  assert.equal(new Set(seqs).size, seqs.length, 'duplicate audit sequence numbers');
});

// ======================================================================================
// Suppression, deletion, reintroduction
// ======================================================================================

test('[QA-06] deletion request: a record imported after the request was logged is still deleted on resolution', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const req = await t.P.createPrivacyRequest(o, t.ws, { type: 'deletion', email: 'late.person@acme.example' });
  assert.equal(req.matches.length, 0);
  await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'later.csv', text: contactCsv([{ 'First Name': 'Late', 'Last Name': 'Person', Email: 'late.person@acme.example', Website: 'acme.example' }]) });
  await t.P.resolvePrivacyRequest(o, t.ws, req.id, { confirm: 'DELETE', email: 'late.person@acme.example' });
  const left = (await t.store.find('contacts', { workspaceId: t.ws })).filter((c) => c.fields?.email?.value === 'late.person@acme.example');
  assert.equal(left.length, 0, 'person the deletion request was about still exists after "completed" deletion');
});

test('[QA-07] deletion removes the person from research summaries, CRM batches and job results', async () => {
  const t = await setup();
  const p = await approvedProspect(t);
  await t.P.generateResearch(t.ctx('prospector'), t.ws, await companyId(t, 'Lone Star'));
  const b = await t.P.requestCrmSync(t.ctx('prospector'), t.ws, { prospectIds: [p.id] });
  await t.P.approveCrmSync(t.ctx('reviewer'), t.ws, b.id, {});
  await t.P.runAllJobs();
  await deleteRenee(t);
  const leftovers = [];
  for (const c of ['research', 'crm_batches', 'job_items', 'jobs', 'field_history', 'activities']) {
    const docs = await t.store.find(c, {});
    if (JSON.stringify(docs).includes('Renee Calloway')) leftovers.push(c);
  }
  assert.deepEqual(leftovers, [], `deleted person's name still stored in: ${leftovers.join(', ')}`);
});

test('[QA-08] a tombstoned (deleted) person is not reintroduced when a different, ordinary suppression matches first', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  await deleteRenee(t);
  await t.P.addSuppression(o, t.ws, { kind: 'email', value: 'r.calloway@lonestarlegacy.example', reason: 'Unsubscribed' });
  const r = await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'x.csv', text: contactCsv([{ 'First Name': 'Renee', 'Last Name': 'Calloway', Email: 'r.calloway@lonestarlegacy.example', Website: 'lonestarlegacy.example' }]) });
  assert.equal(r.skippedDeleted, 1, `deleted person re-created (import report: ${JSON.stringify(r.contacts)})`);
  assert.equal((await t.P.searchContacts(o, t.ws, { q: 'Renee', includeSuppressed: true })).total, 0);
});

test('[QA-09] enrichment does not reintroduce a deleted person whose provider email uses another domain', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  await deleteRenee(t);
  const co = await companyId(t, 'Lone Star');
  t.P.providers.mock = {
    id: 'mock', label: 'Mock', sourceType: 'mock_provider', simulated: true, pricing: PROVIDER_PRICING.mock,
    async domainSearch() { return { people: [{ fullName: 'Renee Calloway', firstName: 'Renee', lastName: 'Calloway', title: 'Founder & CEO', email: 'renee@lonestar-mail.example', sources: [] }], chargeable: true }; },
    async verifyEmail() { return { status: 'unknown', chargeable: false }; },
  };
  await t.P.requestEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids: [co], confirmCredits: 1, idempotencyKey: 'alias' });
  await t.P.runAllJobs();
  const back = (await t.P.searchContacts(o, t.ws, { q: 'Renee Calloway', includeSuppressed: true })).results;
  assert.equal(back.length, 0, 'deleted person re-added to her former firm by enrichment');
});

test('[QA-10] correcting a company website to a suppressed domain suppresses the company', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const co = await companyId(t, 'Lone Star');
  await t.P.correctField(o, t.ws, { entityType: 'company', id: co, field: 'website', value: 'delacroixdefense.example', status: 'unknown' });
  const r = await t.P.searchCompanies(o, t.ws, { q: 'Lone Star' });
  assert.equal(r.total, 0, 'company now on a suppressed domain is still shown and can be saved as a prospect');
});

test('[QA-19] two different firms with the same name and state (different websites) are not silently merged', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const before = await t.store.find('companies', { workspaceId: t.ws });
  const text = toCsv(['Company', 'Website', 'Company State', 'Industry'], [{ Company: 'Lone Star Legacy Wealth', Website: 'a-different-firm.example', 'Company State': 'TX', Industry: 'Legal' }]);
  const r = await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'same-name.csv', text });
  const after = await t.store.find('companies', { workspaceId: t.ws });
  const sec = after.find((c) => c.domain === 'lonestarlegacy.example');
  assert.equal(after.length, before.length + 1, `import report ${JSON.stringify(r.companies)}: the second firm was merged into the SEC record`);
  assert.equal(sec.fields.website.value, 'https://lonestarlegacy.example', `SEC (source-confirmed) website overwritten with ${sec.fields.website.value}`);
});

test('protection: suppression added after CRM approval is enforced at push time (nothing pushed)', async () => {
  const t = await setup();
  const p = await approvedProspect(t);
  let pushes = 0;
  const real = t.P.crm.simulated;
  t.P.crm.simulated = { pushContact: (a) => { pushes++; return real.pushContact(a); } };
  const b = await t.P.requestCrmSync(t.ctx('prospector'), t.ws, { prospectIds: [p.id] });
  await t.P.approveCrmSync(t.ctx('reviewer'), t.ws, b.id, {});
  await t.P.addSuppression(t.ctx('owner'), t.ws, { kind: 'email', value: RENEE, reason: 'Opted out' });
  await t.P.runAllJobs();
  assert.equal(pushes, 0);
  await rejects(t.P.generateDraft(t.ctx('prospector'), t.ws, p.id), 422);
});

test('protection: merge carries suppression to the kept record; correction to a tombstoned email re-suppresses', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'd.csv', text: contactCsv([{ 'First Name': 'Theo', 'Last Name': 'Ashford', Title: 'COO', Email: 'theo.a@trinityridge.example', Website: 'trinityridge.example' }]) });
  const all = (await t.P.searchContacts(o, t.ws, { q: 'Theo', includeSuppressed: true })).results;
  assert.ok(all.length >= 1);
  await t.P.addSuppression(o, t.ws, { kind: 'email', value: 'theo.a@trinityridge.example', reason: 'x' });
  const sup = (await t.P.searchContacts(o, t.ws, { q: 'Theo', includeSuppressed: true })).results.find((c) => c.suppressed);
  const clean = (await t.P.searchContacts(o, t.ws, { q: 'Theo', includeSuppressed: true })).results.find((c) => !c.suppressed);
  if (sup && clean) {
    await t.P.mergeRecords(o, t.ws, { type: 'contact', keepId: clean.id, mergeId: sup.id });
    assert.ok((await t.store.get('contacts', clean.id)).suppressed);
  }
  const dana = await contactId(t, 'Dana Whitfield');
  await deleteRenee(t);
  await t.P.correctField(o, t.ws, { entityType: 'contact', id: dana, field: 'email', value: RENEE });
  assert.ok((await t.store.get('contacts', dana)).suppressed);
});

// ======================================================================================
// CRM
// ======================================================================================

test('[QA-11] synthetic records never reach a live CRM, even after every field has been corrected by a user', async () => {
  const calls = [];
  const ghlFetch = async (url, opts) => {
    calls.push(url);
    if (url.includes('/contacts/search/duplicate')) return new Response(JSON.stringify({ contact: null }));
    if (url.includes('/contacts/upsert')) return new Response(JSON.stringify({ new: true, contact: { id: 'ghl_1' } }));
    return new Response('{}');
  };
  const t = await setup({ config: { allowLiveCrm: true }, ghlFetch });
  const o = t.ctx('owner');
  await t.P.updateSettings(o, t.ws, { crm: { mode: 'live', locationId: 'LOC1' } });
  await t.P.setCredential(o, t.ws, { provider: 'ghl', secret: 'pit-secret-token-xyz' });
  const p = await approvedProspect(t, 'Dana Whitfield', 1);
  const ct = await t.store.get('contacts', p.contactId);
  const co = await t.store.get('companies', p.companyId);
  assert.ok(ct.synthetic && co.synthetic, 'precondition: records are synthetic');
  for (const [entityType, e] of [['contact', ct], ['company', co]]) {
    for (const [field, f] of Object.entries(e.fields)) {
      await t.P.correctField(o, t.ws, { entityType, id: e.id, field, value: f.value, status: 'unknown' });
    }
  }
  assert.ok((await t.store.get('contacts', p.contactId)).synthetic, 'record is still flagged synthetic');
  await rejects(t.P.requestCrmSync(t.ctx('prospector'), t.ws, { prospectIds: [p.id] }), 422);
  assert.equal(calls.length, 0);
});

test('[QA-12] the simulated CRM does not leak whether another workspace pushed the same email', async () => {
  const t = await setup();
  // Internal workspace pushes Renee (simulated).
  const p = await approvedProspect(t);
  const b = await t.P.requestCrmSync(t.ctx('prospector'), t.ws, { prospectIds: [p.id] });
  await t.P.approveCrmSync(t.ctx('reviewer'), t.ws, b.id, {});
  await t.P.runAllJobs();
  // Client workspace independently has the same address and pushes it.
  const ca = t.ctx('clientadmin');
  await t.P.importFile(ca, t.cws, { kind: 'csv_user', attestation: true, filename: 'c.csv', text: contactCsv([{ 'First Name': 'Renee', 'Last Name': 'Calloway', Email: RENEE, Website: 'lonestarlegacy.example' }]) });
  const cid = (await t.P.searchContacts(ca, t.cws, { q: 'Renee' })).results[0].id;
  const cp = await t.P.saveProspect(ca, t.cws, { contactId: cid, icpId: (await t.P.listIcps(ca, t.cws))[0].id });
  await t.P.qualifyProspect(ca, t.cws, cp.id, { decision: 'qualified' });
  await t.P.approveProspect(ca, t.cws, cp.id, { decision: 'approved' });
  const cb = await t.P.requestCrmSync(ca, t.cws, { prospectIds: [cp.id] });
  await t.P.approveCrmSync(ca, t.cws, cb.id, {});
  await t.P.runAllJobs();
  const g = await t.P.getProspect(ca, t.cws, cp.id);
  assert.equal(g.prospect.crm.action, 'created', 'client workspace told the contact was "updated", revealing another tenant pushed it');
});

test('protection: simulated sync never marks a prospect "in CRM"; live needs flag + token + location + 2nd person + typed confirm', async () => {
  const t = await setup();
  const p = await approvedProspect(t);
  const b = await t.P.requestCrmSync(t.ctx('prospector'), t.ws, { prospectIds: [p.id] });
  await t.P.approveCrmSync(t.ctx('reviewer'), t.ws, b.id, {});
  await t.P.runAllJobs();
  const g = await t.P.getProspect(t.ctx('owner'), t.ws, p.id);
  assert.notEqual(g.prospect.stage, 'in_crm');
  assert.equal(g.prospect.crm.mode, 'simulated');
  assert.ok(g.activity.some((a) => /SIMULATED/.test(a.text)));
  // A server without FI_ALLOW_LIVE_CRM cannot even be configured for live.
  await rejects(t.P.updateSettings(t.ctx('owner'), t.ws, { crm: { mode: 'live', locationId: 'L' } }), 400);
});

// ======================================================================================
// Export
// ======================================================================================

async function exportCsv(t, p) {
  const ex = await t.P.requestExport(t.ctx('owner'), t.ws, { prospectIds: [p.id] });
  const out = await t.P.downloadExport(t.ctx('owner'), t.ws, ex.id);
  return parseCsv(out.csv).records;
}

test('[QA-13] GHL CSV: valid E.164 phone numbers are not corrupted by the formula-injection guard', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  await t.P.correctField(o, t.ws, { entityType: 'contact', id: await contactId(t, 'Renee Calloway'), field: 'phone', value: '(214) 555-0101', status: 'source_confirmed', note: 'firm website' });
  const p = await approvedProspect(t);
  const [row] = await exportCsv(t, p);
  assert.equal(row.Phone, '+12145550101', `Phone exported as ${JSON.stringify(row.Phone)}`);
});

test('[QA-14] GHL CSV: Fit Score column is populated from the saved fit snapshot', async () => {
  const t = await setup();
  const p = await approvedProspect(t);
  const [row] = await exportCsv(t, p);
  assert.notEqual(row['Fit Score'], '', 'Fit Score column is always blank (reads prospect.fit, which does not exist)');
});

test('protection: CSV formula injection neutralised for text fields; suppressed/unapproved never exported', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const id = await contactId(t, 'Renee Calloway');
  await t.P.correctField(o, t.ws, { entityType: 'contact', id, field: 'title', value: '=HYPERLINK("http://evil.example","x")' });
  await t.P.correctField(o, t.ws, { entityType: 'contact', id, field: 'city', value: '@SUM(1+1)' });
  const p = await approvedProspect(t);
  const ex = await t.P.requestExport(o, t.ws, { prospectIds: [p.id] });
  const out = await t.P.downloadExport(o, t.ws, ex.id);
  assert.ok(!/(^|,)"?=HYPERLINK/m.test(out.csv));
  assert.ok(!/(^|,)"?@SUM/m.test(out.csv));
  // unapproved prospect is excluded
  const theo = await t.P.saveProspect(t.ctx('prospector'), t.ws, { contactId: await contactId(t, 'Theo Ashford'), icpId: icp(t).id });
  const pv = await t.P.previewExport(o, t.ws, { prospectIds: [theo.id] });
  assert.equal(pv.included.length, 0);
});

// ======================================================================================
// Recruitment / protected characteristics
// ======================================================================================

test('[QA-15] a user-supplied column mapping cannot import a protected attribute into an allowed field', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const text = toCsv(['Name', 'Email', 'Website', 'Gender', 'Date of Birth'], [{ Name: 'Pat Example', Email: 'pat@pat-co.example', Website: 'pat-co.example', Gender: 'Female', 'Date of Birth': '1961' }]);
  await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'm.csv', text, overrideMapping: { fullName: 'Name', email: 'Email', website: 'Website', qualifications: 'Gender', yearsExperience: 'Date of Birth' } });
  const c = (await t.store.find('contacts', { workspaceId: t.ws })).find((x) => x.fields?.fullName?.value === 'Pat Example');
  assert.ok(c, 'row imported');
  assert.equal(JSON.stringify(c.fields).includes('Female'), false, 'gender stored in "qualifications" (usable as a recruitment criterion)');
  assert.notEqual(c.fields?.yearsExperience?.value, 1961, 'birth year stored as "years of experience"');
});

// ======================================================================================
// Tenant isolation, IDOR and role leakage
// ======================================================================================

test('protection: IDOR sweep — client admin cannot act on internal jobs, exports, batches, lists, ICPs, tasks, drafts, suppressions or privacy requests', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const p = await approvedProspect(t);
  const ids = await enrichableCompanies(t, 1);
  await t.P.updateSettings(o, t.ws, { approvalThresholdCredits: 0 });
  const job = (await t.P.requestEnrichment(t.ctx('prospector'), t.ws, { provider: 'mock', action: 'domain_search', ids, confirmCredits: 1, idempotencyKey: 'idor' })).job;
  assert.equal(job.status, 'awaiting_approval');
  const ex = await t.P.requestExport(t.ctx('prospector'), t.ws, { prospectIds: [p.id] });
  const b = await t.P.requestCrmSync(t.ctx('prospector'), t.ws, { prospectIds: [p.id] });
  const list = await t.P.createList(o, t.ws, { name: 'internal' });
  const task = await t.P.createTask(o, t.ws, { prospectId: p.id, title: 'x' });
  const draft = await t.P.generateDraft(o, t.ws, p.id);
  const ss = await t.P.saveSearch(o, t.ws, { name: 's', kind: 'contacts', params: {} });
  const sup = await t.P.addSuppression(o, t.ws, { kind: 'email', value: 'x@y.example', reason: 'r' });
  const pq = await t.P.createPrivacyRequest(o, t.ws, { type: 'opt_out', email: 'x@y.example' });
  const theIcp = icp(t);
  const ca = t.ctx('clientadmin');
  const c = t.cws;
  const attempts = {
    approveJob: () => t.P.approveJob(ca, c, job.id, { decision: 'approve' }),
    cancelJob: () => t.P.cancelJob(ca, c, job.id),
    getJob: () => t.P.getJob(ca, c, job.id),
    approveExport: () => t.P.approveExport(ca, c, ex.id, {}),
    downloadExport: () => t.P.downloadExport(ca, c, ex.id),
    approveCrmSync: () => t.P.approveCrmSync(ca, c, b.id, {}),
    previewExportList: () => t.P.previewExport(ca, c, { listId: list.id }),
    listProspectsList: () => t.P.listProspects(ca, c, { listId: list.id }),
    deleteList: () => t.P.deleteList(ca, c, list.id),
    updateIcp: () => t.P.updateIcp(ca, c, theIcp.id, { name: 'pwned' }),
    archiveIcp: () => t.P.archiveIcp(ca, c, theIcp.id),
    searchWithIcp: () => t.P.searchContacts(ca, c, { icpId: theIcp.id }),
    saveProspectIcp: () => t.P.saveProspect(ca, c, { companyId: 'x', icpId: theIcp.id }),
    updateTask: () => t.P.updateTask(ca, c, task.id, { done: true }),
    updateDraft: () => t.P.updateDraft(ca, c, draft.id, { body: 'x' }),
    deleteSavedSearch: () => t.P.deleteSavedSearch(ca, c, ss.id),
    removeSuppression: () => t.P.removeSuppression(ca, c, sup.id, { reason: 'x' }),
    resolvePrivacy: () => t.P.resolvePrivacyRequest(ca, c, pq.id, { email: 'x@y.example' }),
    qualify: () => t.P.qualifyProspect(ca, c, p.id, { decision: 'rejected' }),
    approveProspect: () => t.P.approveProspect(ca, c, p.id, {}),
    deleteProspect: () => t.P.deleteProspect(ca, c, p.id),
    merge: () => t.P.mergeRecords(ca, c, { type: 'company', keepId: ids[0], mergeId: ids[0] + 'z' }),
    crossWsArg: () => t.P.getProspect(ca, t.ws, p.id),
  };
  for (const [name, fn] of Object.entries(attempts)) {
    const e = await rejects(fn());
    assert.ok([404, 400].includes(e.status), `${name}: expected 404/400, got ${e.status} ${e.message}`);
  }
  assert.equal((await t.store.get('jobs', job.id)).status, 'awaiting_approval');
  assert.equal((await t.store.get('icps', theIcp.id)).name, theIcp.name);
  assert.equal((await t.store.get('exports', ex.id)).status, 'pending_approval');
  // Client-workspace lists of everything stay empty of internal data.
  const leaks = JSON.stringify([
    await t.P.listJobs(ca, c), await t.P.listExports(ca, c), await t.P.listCrmBatches(ca, c), await t.P.listLists(ca, c), await t.P.listTasks(ca, c, {}),
    await t.P.listSuppressions(ca, c), await t.P.listPrivacyRequests(ca, c), await t.P.listAudit(ca, c), await t.P.listDatasets(ca, c), await t.P.findDuplicates(ca, c),
    await t.P.usageSummary(ca, c), await t.P.listMembers(ca, c),
  ]);
  for (const needle of [job.id, ex.id, b.id, list.id, task.id, 'Renee', 'lonestarlegacy', 'x@y', 'Jamie (Prospector)']) assert.ok(!leaks.includes(needle), `client workspace sees ${needle}`);
});

test('protection: viewer sees masked email/phone everywhere (search, prospect, history, company, lists, jobs)', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const id = await contactId(t, 'Renee Calloway');
  await t.P.correctField(o, t.ws, { entityType: 'contact', id, field: 'phone', value: '214-555-0199', status: 'unknown' });
  await t.P.correctField(o, t.ws, { entityType: 'contact', id, field: 'email', value: RENEE.replace('renee', 'renee.c'), status: 'unknown' });
  await t.P.correctField(o, t.ws, { entityType: 'contact', id, field: 'email', value: RENEE, status: 'unknown' });
  const p = await approvedProspect(t);
  await t.P.requestEnrichment(o, t.ws, { provider: 'mock', action: 'email_verify', ids: [id], confirmCredits: 0.5, idempotencyKey: 'v' });
  await t.P.runAllJobs();
  await t.P.generateDraft(o, t.ws, p.id);
  await t.P.generateResearch(o, t.ws, p.companyId);
  const v = t.ctx('viewer');
  const blob = JSON.stringify([
    await t.P.searchContacts(v, t.ws, { q: 'Renee' }), await t.P.getProspect(v, t.ws, p.id), await t.P.listProspects(v, t.ws, {}),
    await t.P.getCompany(v, t.ws, p.companyId), await t.P.listJobs(v, t.ws), await t.P.getJob(v, t.ws, (await t.P.listJobs(v, t.ws))[0].id),
    await t.P.overview(v, t.ws), await t.P.listCrmBatches(v, t.ws), await t.P.listExports(v, t.ws), await t.P.findDuplicates(v, t.ws),
  ]);
  for (const raw of ['renee@', 'renee.c@', '5550199', '555-0199']) assert.ok(!blob.includes(raw), `viewer sees ${raw}`);
  for (const m of ['listSuppressions', 'listPrivacyRequests', 'listAudit', 'usageSummary']) await rejects(t.P[m](v, t.ws), 403);
  await rejects(t.P.estimateEnrichment(v, t.ws, { provider: 'mock', action: 'email_verify', ids: [id] }), 403);
  await rejects(t.P.previewExport(v, t.ws, { prospectIds: [p.id] }), 403);
});

test('[QA-16] non-admins do not get the CRM location ID via getSettings (listConnections hides it)', async () => {
  const t = await setup();
  await t.P.updateSettings(t.ctx('owner'), t.ws, { crm: { locationId: 'LOC-SECRET-123' } });
  const conns = await t.P.listConnections(t.ctx('viewer'), t.ws);
  assert.notEqual(conns.crm.locationId, 'LOC-SECRET-123');
  const s = await t.P.getSettings(t.ctx('viewer'), t.ws);
  assert.notEqual(s.crm.locationId, 'LOC-SECRET-123', 'viewer gets the location ID from getSettings');
});

test('protection: no password hash or credential ciphertext is ever returned by the service layer', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  await t.P.setCredential(o, t.ws, { provider: 'hunter', secret: 'hunter-secret-key-123' });
  await t.store.update('users', t.s.users.owner.id, { passwordHash: 'scrypt$SALT$KEY' });
  const blob = JSON.stringify([
    await t.P.listUsers({ user: await t.store.get('users', t.s.users.owner.id) }), await t.P.listMembers(o, t.ws), await t.P.me(o, t.ws),
    await t.P.listConnections(o, t.ws), await t.P.getSettings(o, t.ws), await t.P.listAudit(o, t.ws), await t.P.overview(o, t.ws),
  ]);
  for (const s of ['scrypt$', 'hunter-secret', 'v1:', 'encrypted']) assert.ok(!blob.includes(s), `response contains ${s}`);
});

// ======================================================================================
// HTTP surface
// ======================================================================================

async function startServer() {
  const dir = mkdtempSync(join(tmpdir(), 'qa-'));
  mkdirSync(join(dir, 'public'));
  writeFileSync(join(dir, 'public', 'index.html'), '<!doctype html><title>t</title>');
  writeFileSync(join(dir, 'public', 'app.js'), 'console.log(1)');
  writeFileSync(join(dir, 'secret.json'), '{"k":"TOPSECRET"}');
  const store = new SqliteStore(join(dir, 'db.sqlite'));
  store.migrate();
  const platform = new Platform({ store, providers: makeProviders(), crm: { simulated: new SimulatedCrm() }, vault: new Vault(randomBytes(32).toString('base64')) });
  const pw = {};
  await seed(platform, { passwordHashFor: (u) => hashPassword((pw[u.key] = 'pw-' + u.key + '-' + randomBytes(6).toString('hex'))) });
  const logs = [];
  const server = createApp({ platform, store, publicDir: join(dir, 'public'), log: (l) => logs.push(l) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = async (key) => {
    const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: USERS.find((u) => u.key === key).email, password: pw[key] }) });
    const j = await r.json();
    return { cookie: r.headers.get('set-cookie').split(';')[0], csrf: j.csrf };
  };
  const rpc = (s, method, args) => fetch(base + '/api/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: s.cookie, 'X-CSRF-Token': s.csrf }, body: JSON.stringify({ method, args }) });
  return { server, base, login, rpc, logs, store };
}

test('[QA-17] malformed percent-encoding in a static path returns 400/404, not a 500 server error', async () => {
  const s = await startServer();
  try {
    const r = await fetch(s.base + '/%E0%A4%A');
    assert.ok([400, 404].includes(r.status), `got ${r.status}`);
  } finally { s.server.close(); }
});

test('protection: HTTP — traversal blocked, internal methods not callable, oversize bodies refused, no secrets in responses', async () => {
  const s = await startServer();
  try {
    for (const p of ['/..%2fsecret.json', '/%2e%2e/secret.json', '/..%5csecret.json', '/public/..%2f..%2fsecret.json', '/%2e%2e%2f%2e%2e%2fpackage.json']) {
      const r = await fetch(s.base + p);
      const body = await r.text();
      assert.ok(!body.includes('TOPSECRET') && !body.includes('"devDependencies"'), `traversal via ${p}`);
    }
    const o = await s.login('owner');
    for (const m of ['audit', 'runNextJob', 'runAllJobs', 'bootstrapOrg', 'constructor', '__proto__', 'createUser']) {
      const r = await s.rpc(o, m, []);
      assert.equal(r.status, 404, `${m} callable over RPC`);
    }
    const ws = (await (await s.rpc(o, 'listWorkspaces', [])).json()).result[0].id;
    await s.rpc(o, 'setCredential', [ws, { provider: 'hunter', secret: 'hk-live-abcdef123456' }]);
    const r = await (await s.rpc(o, 'listMembers', [ws])).text();
    assert.ok(!r.includes('scrypt$'));
    assert.ok(!s.logs.join('\n').includes('hk-live-abcdef123456'));
    // Viewer cannot use another workspace's id over HTTP.
    const v = await s.login('viewer');
    const all = (await (await s.rpc(o, 'listWorkspaces', [])).json()).result;
    const client = all.find((w) => w.kind === 'client').id;
    assert.equal((await s.rpc(v, 'overview', [client])).status, 404);
    const big = await fetch(s.base + '/api/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: o.cookie, 'X-CSRF-Token': o.csrf }, body: 'x'.repeat(28 * 1024 * 1024) }).catch(() => ({ status: 'reset' }));
    assert.ok([413, 'reset'].includes(big.status));
  } finally { s.server.close(); }
});

test('[QA-18] after a 413 (oversized body) the keep-alive connection is closed cleanly; later requests do not fail', async () => {
  const s = await startServer();
  try {
    const o = await s.login('owner');
    const big = await fetch(s.base + '/api/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: o.cookie, 'X-CSRF-Token': o.csrf }, body: 'x'.repeat(28 * 1024 * 1024) });
    assert.equal(big.status, 413);
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await s.rpc(o, 'listWorkspaces', []).then((r) => r.status, (e) => e.cause?.code || 'fetch failed'));
    assert.deepEqual(results, [200, 200, 200, 200], `requests after the 413: ${results.join(', ')}`);
  } finally { s.server.close(); }
});
