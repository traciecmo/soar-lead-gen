import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, contactId, companyId, icp, approvedProspect, rejects } from './helpers.js';
import { toCsv } from '../src/core/util.js';

test('real SEC uploads require confirming they are the unmodified sec.gov file', async () => {
  const t = await setup();
  const text = toCsv(['Organization CRD#', 'Primary Business Name', 'Main Office State'], [{ 'Organization CRD#': '1', 'Primary Business Name': 'X', 'Main Office State': 'TX' }]);
  await rejects(t.P.importFile(t.ctx('owner'), t.ws, { kind: 'sec_adv', text, filename: 'f.csv' }), 400);
  const r = await t.P.importFile(t.ctx('owner'), t.ws, { kind: 'sec_adv', text, filename: 'f.csv', attestation: true, fileDate: '2026-10-01' });
  assert.equal(r.companies.created, 1);
  const co = await t.P.searchCompanies(t.ctx('owner'), t.ws, { q: 'X', source: 'sec_adv' });
  assert.equal(co.results[0].fields.name.status, 'source_confirmed');
});
test('drafts carry an opt-out line and postal address, and are blocked for non-US firms', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const p = await approvedProspect(t);
  let d = await t.P.generateDraft(o, t.ws, p.id);
  assert.match(d.body, /unsubscribe/);
  assert.match(d.body, /Add your postal address/);
  await t.P.updateSettings(o, t.ws, { senderAddress: '100 Main St, Dallas, TX 75201' });
  d = await t.P.generateDraft(o, t.ws, p.id);
  assert.match(d.body, /100 Main St/);
  await t.store.update('companies', p.companyId, { international: true });
  const e = await rejects(t.P.generateDraft(o, t.ws, p.id), 422);
  assert.equal(e.code, 'jurisdiction');
});
test('recruitment notes that mention personal characteristics are flagged', async () => {
  const t = await setup();
  const id = await contactId(t, 'Avery Lancaster');
  const p = await t.P.saveProspect(t.ctx('prospector'), t.ws, { contactId: id, icpId: icp(t, 'recruit').id });
  const n1 = await t.P.addNote(t.ctx('prospector'), t.ws, p.id, { body: 'Strong P&L ownership at two RIAs.' });
  assert.equal(n1.warnings.length, 0);
  const n2 = await t.P.addNote(t.ctx('prospector'), t.ws, p.id, { body: 'Seems older, may retire soon.' });
  assert.equal(n2.warnings.length, 1);
});
test('a correction after a deliverability check wins; a newer check wins over an older correction', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const id = await contactId(t, 'Theo Ashford');
  await t.P.correctField(o, t.ws, { entityType: 'contact', id, field: 'email', value: 'theo@trinityridge.example', status: 'source_confirmed', note: 'firm site' });
  t.clock.advance(1000);
  await t.P.requestEnrichment(o, t.ws, { provider: 'mock', action: 'email_verify', ids: [id], confirmCredits: 0.5, idempotencyKey: 'v1' });
  await t.P.runAllJobs();
  const after = (await t.P.getContact(o, t.ws, id)).contact.fields.email;
  assert.notEqual(after.status, undefined);
  assert.equal(after.provenanceStatus, 'source_confirmed', 'check result never overwrites the provenance status');
  t.clock.advance(1000);
  await t.P.correctField(o, t.ws, { entityType: 'contact', id, field: 'email', value: 'theo@trinityridge.example', status: 'source_confirmed', note: 'called office' });
  assert.equal((await t.P.getContact(o, t.ws, id)).contact.fields.email.status, 'source_confirmed');
});
test('getContact is scoped and masked', async () => {
  const t = await setup();
  const id = await contactId(t, 'Renee Calloway');
  const v = await t.P.getContact(t.ctx('viewer'), t.ws, id);
  assert.match(v.contact.fields.email.value, /•••/);
  await rejects(t.P.getContact(t.ctx('clientadmin'), t.cws, id), 404);
});
test('suppression fingerprints are salted per organization', async () => {
  const a = await setup();
  const b = await setup();
  await a.P.addSuppression(a.ctx('owner'), a.ws, { kind: 'email', value: 'same@x.example', reason: 'r' });
  await b.P.addSuppression(b.ctx('owner'), b.ws, { kind: 'email', value: 'same@x.example', reason: 'r' });
  const ha = (await a.store.find('suppressions', { kind: 'email' })).find((s) => s.hint.endsWith('@x.example')).hash;
  const hb = (await b.store.find('suppressions', { kind: 'email' })).find((s) => s.hint.endsWith('@x.example')).hash;
  assert.notEqual(ha, hb);
});
test('splitting work into small requests still triggers approval once today’s total passes the threshold', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  await t.P.updateSettings(o, t.ws, { approvalThresholdCredits: 1 });
  const cos = (await t.P.searchCompanies(o, t.ws, { pageSize: 100, hasWebsite: true })).results.map((c) => c.id);
  const pr = t.ctx('prospector');
  const r1 = await t.P.requestEnrichment(pr, t.ws, { provider: 'mock', action: 'domain_search', ids: [cos[0]], confirmCredits: 1, idempotencyKey: 's1' });
  assert.equal(r1.job.status, 'queued');
  const r2 = await t.P.requestEnrichment(pr, t.ws, { provider: 'mock', action: 'domain_search', ids: [cos[1]], confirmCredits: 1, idempotencyKey: 's2' });
  assert.equal(r2.job.status, 'awaiting_approval');
});
