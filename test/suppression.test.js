import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, contactId, companyId, icp, approvedProspect, rejects } from './helpers.js';
import { toCsv } from '../src/core/util.js';

const csv = (rows) => toCsv(['First Name', 'Last Name', 'Title', 'Email', 'Website'], rows);

test('suppressed records are hidden by default, cannot be saved, and are excluded from export', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const p = await approvedProspect(t);
  await t.P.addSuppression(o, t.ws, { kind: 'email', value: 'renee@lonestarlegacy.example', reason: 'Unsubscribed' });
  const r = await t.P.searchContacts(o, t.ws, { q: 'Renee' });
  assert.equal(r.total, 0);
  const all = await t.P.searchContacts(o, t.ws, { q: 'Renee', includeSuppressed: true });
  assert.ok(all.results[0].suppressed);
  const pv = await t.P.previewExport(o, t.ws, { prospectIds: [p.id] });
  assert.equal(pv.included.length, 0);
  assert.match(pv.excluded[0].reason, /Suppressed/);
  await rejects(t.P.generateDraft(o, t.ws, p.id), 422);
  const theo = await contactId(t, 'Theo Ashford');
  await t.P.addSuppression(o, t.ws, { kind: 'domain', value: 'trinityridge.example', reason: 'Existing client' });
  await rejects(t.P.saveProspect(o, t.ws, { contactId: theo, icpId: icp(t).id }), 422);
});
test('suppression added after export approval is enforced when the file is generated', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const p = await approvedProspect(t);
  const ex = await t.P.requestExport(o, t.ws, { prospectIds: [p.id] });
  await t.P.addSuppression(o, t.ws, { kind: 'email', value: 'renee@lonestarlegacy.example', reason: 'Opted out' });
  const out = await t.P.downloadExport(o, t.ws, ex.id);
  assert.equal(out.manifest.rows, 0);
  assert.ok(!out.csv.includes('renee@'));
});
test('re-importing a suppressed person keeps them suppressed (not silently reintroduced)', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  await t.P.addSuppression(o, t.ws, { kind: 'email', value: 'new.person@acme.example', reason: 'Asked us to stop' });
  const r = await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'x.csv', text: csv([{ 'First Name': 'New', 'Last Name': 'Person', Email: 'new.person@acme.example', Website: 'acme.example' }]) });
  assert.equal(r.suppressed, 1);
  const c = await t.P.searchContacts(o, t.ws, { q: 'New Person', includeSuppressed: true });
  assert.ok(c.results[0].suppressed);
});
test('deletion request removes the person and blocks re-import and re-enrichment', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const p = await approvedProspect(t);
  await t.P.addNote(o, t.ws, p.id, { body: 'note' });
  const req = await t.P.createPrivacyRequest(o, t.ws, { type: 'deletion', email: 'renee@lonestarlegacy.example' });
  assert.equal(req.matches.length, 1);
  assert.ok(!JSON.stringify(req).includes('renee@'), 'request stores only hashes/hints');
  await rejects(t.P.resolvePrivacyRequest(o, t.ws, req.id, {}), 422);
  const out = await t.P.resolvePrivacyRequest(o, t.ws, req.id, { confirm: 'DELETE' });
  assert.equal(out.deleted, 1);
  await rejects(t.P.getProspect(o, t.ws, p.id), 404);
  assert.equal((await t.P.searchContacts(o, t.ws, { q: 'Renee', includeSuppressed: true })).total, 0);
  // Re-import by email AND by name+domain without email: both blocked.
  const r = await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'again.csv', text: csv([{ 'First Name': 'Renee', 'Last Name': 'Calloway', Email: 'renee@lonestarlegacy.example', Website: 'lonestarlegacy.example' }, { 'First Name': 'Renee', 'Last Name': 'Calloway', Website: 'lonestarlegacy.example' }]) });
  assert.equal(r.skippedDeleted, 2);
  assert.equal((await t.P.searchContacts(o, t.ws, { q: 'Renee', includeSuppressed: true })).total, 0);
  // Deletion records cannot be removed.
  const sup = (await t.P.listSuppressions(o, t.ws)).find((s) => s.type === 'tombstone');
  await rejects(t.P.removeSuppression(o, t.ws, sup.id, { reason: 'oops' }), 403);
  // Audit log holds no personal values.
  const audit = await t.P.listAudit(o, t.ws);
  assert.ok(!JSON.stringify(audit).includes('renee'));
});
test('deletion tombstone also blocks provider enrichment from re-adding the person', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const co = await companyId(t, 'Bluebonnet');
  const run = async (key) => {
    const est = await t.P.estimateEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids: [co] });
    await t.P.requestEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids: [co], confirmCredits: est.credits, idempotencyKey: key });
    await t.P.runAllJobs();
  };
  await run('one');
  const found = (await t.P.searchContacts(o, t.ws, { includeSuppressed: true, pageSize: 100 })).results.filter((c) => c.company?.domain === 'bluebonnetpa.example');
  assert.ok(found.length >= 1);
  const email = (await t.store.get('contacts', found[0].id)).fields.email.value;
  const req = await t.P.createPrivacyRequest(o, t.ws, { type: 'deletion', email });
  await t.P.resolvePrivacyRequest(o, t.ws, req.id, { confirm: 'DELETE' });
  // Allow re-search by clearing the 30-day guard.
  t.clock.advance(31 * 86400000);
  await run('two');
  const after = (await t.P.searchContacts(o, t.ws, { includeSuppressed: true, pageSize: 100 })).results.filter((c) => c.company?.domain === 'bluebonnetpa.example');
  assert.equal(after.length, found.length - 1);
  const job = (await t.P.listJobs(o, t.ws))[0];
  const detail = await t.P.getJob(o, t.ws, job.id);
  assert.match(detail.itemResults[0].summary, /1 blocked by deletion records/);
});
test('opt-out with no records still blocks future imports', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const req = await t.P.createPrivacyRequest(o, t.ws, { type: 'opt_out', email: 'nobody@else.example' });
  await rejects(t.P.resolvePrivacyRequest(o, t.ws, req.id, { email: 'other@else.example' }), 400);
  await t.P.resolvePrivacyRequest(o, t.ws, req.id, { email: 'nobody@else.example' });
  const r = await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'x.csv', text: csv([{ 'First Name': 'No', 'Last Name': 'Body', Email: 'nobody@else.example' }]) });
  assert.equal(r.suppressed, 1);
});
test('user corrections are locked against later imports, and history records both', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const id = await contactId(t, 'Theo Ashford');
  await rejects(t.P.correctField(o, t.ws, { entityType: 'contact', id, field: 'title', value: 'COO', status: 'source_confirmed' }), 400);
  await t.P.correctField(o, t.ws, { entityType: 'contact', id, field: 'title', value: 'President', status: 'source_confirmed', note: 'firm website 2026-10-26' });
  await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'y.csv', text: csv([{ 'First Name': 'Theo', 'Last Name': 'Ashford', Title: 'Intern', Email: 'theo@trinityridge.example' }]) });
  const c = await t.store.get('contacts', id);
  assert.equal(c.fields.title.value, 'President');
  assert.equal(c.fields.title.status, 'source_confirmed');
  const hist = await t.store.find('field_history', { entityId: id });
  assert.ok(hist.some((h) => h.kept === 'correction' && h.new === 'Intern'));
  await rejects(t.P.correctField(o, t.ws, { entityType: 'contact', id, field: 'gender', value: 'x' }), 400);
});
test('re-importing the same records updates instead of duplicating; near-duplicates can be merged', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const before = (await t.P.searchContacts(o, t.ws, { includeSuppressed: true, pageSize: 100 })).total;
  const r = await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'dupe.csv', text: csv([{ 'First Name': 'Dana', 'Last Name': 'Whitfield', Title: 'Managing Partner', Email: 'DANA@whitfieldashby.example' }]) });
  assert.equal(r.contacts.unchanged || r.contacts.updated, 1);
  assert.equal((await t.P.searchContacts(o, t.ws, { includeSuppressed: true, pageSize: 100 })).total, before);
  // Same name + firm domain with a different email is treated as the same person automatically.
  const r2 = await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'dupe2.csv', text: csv([{ 'First Name': 'Dana', 'Last Name': 'Whitfield', Title: 'Partner', Email: 'dwhitfield@whitfieldashby.example', Website: 'whitfieldashby.example' }]) });
  assert.equal(r2.contacts.created, undefined);
  // A typo'd name creates a separate record; once corrected it shows up as a near-duplicate to merge.
  await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'typo.csv', text: csv([{ 'First Name': 'Dana', 'Last Name': 'Whitfeld', Email: 'dw2@whitfieldashby.example', Website: 'whitfieldashby.example' }]) });
  const typo = (await t.P.searchContacts(o, t.ws, { q: 'Whitfeld' })).results[0].id;
  await t.P.correctField(o, t.ws, { entityType: 'contact', id: typo, field: 'fullName', value: 'Dana Whitfield', note: 'typo' });
  const groups = await t.P.findDuplicates(o, t.ws);
  const g = groups.find((x) => x.type === 'contact');
  assert.ok(g && g.records.length === 2);
  const keep = g.records[0].id, drop = g.records[1].id;
  const p = await t.P.saveProspect(o, t.ws, { contactId: drop, icpId: icp(t, 'client', 1).id });
  await t.P.mergeRecords(o, t.ws, { type: 'contact', keepId: keep, mergeId: drop });
  const moved = await t.P.getProspect(o, t.ws, p.id);
  assert.equal(moved.contact.id, keep);
  // merged key now prevents re-creating the dropped record
  await t.P.importFile(o, t.ws, { kind: 'csv_user', attestation: true, filename: 'dupe3.csv', text: csv([{ 'First Name': 'Dana', 'Last Name': 'Whitfeld', Email: 'dw2@whitfieldashby.example' }]) });
  assert.equal((await t.P.findDuplicates(o, t.ws)).filter((x) => x.type === 'contact').length, 0);
});
test('retention preview and run', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  t.clock.advance(400 * 86400000);
  const dry = await t.P.runRetention(o, t.ws, { dryRun: true });
  assert.ok(dry.contacts > 0);
  const before = (await t.P.searchContacts(o, t.ws, { includeSuppressed: true, pageSize: 100 })).total;
  await t.P.runRetention(o, t.ws, { dryRun: false });
  assert.equal((await t.P.searchContacts(o, t.ws, { includeSuppressed: true, pageSize: 100 })).total, before - dry.contacts);
});
