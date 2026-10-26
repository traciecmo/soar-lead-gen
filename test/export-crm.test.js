import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, approvedProspect, contactId, icp, rejects } from './helpers.js';
import { parseCsv } from '../src/core/util.js';

test('only approved prospects export; prospector exports need someone else to approve', async () => {
  const t = await setup();
  const p = await approvedProspect(t);
  const theo = await t.P.saveProspect(t.ctx('prospector'), t.ws, { contactId: await contactId(t, 'Theo Ashford'), icpId: icp(t).id });
  const ex = await t.P.requestExport(t.ctx('prospector'), t.ws, { prospectIds: [p.id, theo.id] });
  assert.equal(ex.status, 'pending_approval');
  assert.equal(ex.prospectIds.length, 1);
  await rejects(t.P.downloadExport(t.ctx('prospector'), t.ws, ex.id), 403);
  await rejects(t.P.approveExport(t.ctx('prospector'), t.ws, ex.id), 403);
  await t.P.approveExport(t.ctx('reviewer'), t.ws, ex.id, { decision: 'approve' });
  const out = await t.P.downloadExport(t.ctx('prospector'), t.ws, ex.id);
  const rows = parseCsv(out.csv).records;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].Email, 'renee@lonestarlegacy.example');
  assert.equal(rows[0].Source, 'InfuseOS Prospecting');
  assert.match(rows[0].Tags, /infuse-prospect/);
  assert.match(rows[0]['Data Provenance'], /Synthetic/);
  assert.equal(out.manifest.synthetic, true);
  assert.equal(out.manifest.sha256.length, 64);
});
test('export field permissions and invalid emails are respected', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const p = await approvedProspect(t);
  await t.P.updateSettings(o, t.ws, { exportFields: { email: false } });
  let ex = await t.P.requestExport(o, t.ws, { prospectIds: [p.id] });
  let rows = parseCsv((await t.P.downloadExport(o, t.ws, ex.id)).csv).records;
  assert.equal(rows[0].Email, '');
  await t.P.updateSettings(o, t.ws, { exportFields: { email: true } });
  await t.P.correctField(o, t.ws, { entityType: 'contact', id: p.contactId, field: 'email', value: 'renee@lonestarlegacy.example', status: 'invalid', note: 'bounced' });
  ex = await t.P.requestExport(o, t.ws, { prospectIds: [p.id] });
  rows = parseCsv((await t.P.downloadExport(o, t.ws, ex.id)).csv).records;
  assert.equal(rows[0].Email, '');
});
test('CSV export neutralises spreadsheet formulas from imported data', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const p = await approvedProspect(t);
  await t.P.correctField(o, t.ws, { entityType: 'contact', id: p.contactId, field: 'title', value: '=cmd|"/c calc"!A1', note: 'test' });
  const ex = await t.P.requestExport(o, t.ws, { prospectIds: [p.id] });
  const out = await t.P.downloadExport(o, t.ws, ex.id);
  assert.ok(out.csv.includes(`"'=cmd|""/c calc""!A1"`));
});
test('simulated CRM sync needs approval and is labeled simulated', async () => {
  const t = await setup();
  const p = await approvedProspect(t);
  const b = await t.P.requestCrmSync(t.ctx('prospector'), t.ws, { prospectIds: [p.id] });
  assert.equal(b.mode, 'simulated');
  assert.equal(b.status, 'pending_approval');
  await t.P.runAllJobs();
  assert.equal((await t.P.getProspect(t.ctx('owner'), t.ws, p.id)).prospect.crm, undefined, 'nothing pushed before approval');
  await rejects(t.P.approveCrmSync(t.ctx('prospector'), t.ws, b.id), 403);
  await t.P.approveCrmSync(t.ctx('reviewer'), t.ws, b.id, { decision: 'approve' });
  await t.P.runAllJobs();
  const g = await t.P.getProspect(t.ctx('owner'), t.ws, p.id);
  assert.equal(g.prospect.crm.mode, 'simulated');
  assert.equal(g.prospect.stage, 'approved', 'simulated sync does not claim the record is in the CRM');
  assert.ok(g.activity.some((a) => a.text.startsWith('SIMULATED')));
});
test('live CRM: blocked by server flag; requires location, token, second person and typed confirmation', async () => {
  const t0 = await setup();
  await rejects(t0.P.updateSettings(t0.ctx('owner'), t0.ws, { crm: { mode: 'live' } }), 400);

  const calls = [];
  const ghlFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body && JSON.parse(opts.body) });
    if (url.includes('/contacts/search/duplicate')) return new Response(JSON.stringify({ contact: url.includes('theo') ? { id: 'g1', dnd: false, dndSettings: { Email: { status: 'active' } } } : null }));
    if (url.includes('/contacts/upsert')) return new Response(JSON.stringify({ new: true, contact: { id: 'ghl_123' } }));
    return new Response('{}');
  };
  const t = await setup({ config: { allowLiveCrm: true }, ghlFetch });
  const o = t.ctx('owner');
  await t.P.updateSettings(o, t.ws, { crm: { mode: 'live', locationId: 'LOC123' } });
  const p = await approvedProspect(t);
  // synthetic data never goes to a live CRM
  await rejects(t.P.requestCrmSync(t.ctx('prospector'), t.ws, { prospectIds: [p.id] }), 422);
  // mark the underlying records as non-synthetic real imports for this test
  for (const c of ['contacts', 'companies']) for (const r of await t.store.find(c, {})) {
    for (const f of Object.values(r.fields)) f.sourceType = 'csv_user';
    for (const src of r.sources || []) src.sourceType = 'csv_user';
    r.synthetic = false; await t.store.replace(c, r.id, r);
  }
  await t.store.update('prospects', p.id, { synthetic: false });
  const theo = await approvedProspect(t, 'Theo Ashford');
  const b = await t.P.requestCrmSync(t.ctx('prospector'), t.ws, { prospectIds: [p.id, theo.id] });
  assert.equal(b.mode, 'live');
  await rejects(t.P.approveCrmSync(t.ctx('reviewer'), t.ws, b.id, { confirm: 'SYNC 2' }), 403); // no token stored yet
  await t.P.setCredential(o, t.ws, { provider: 'ghl', secret: 'pit-secret-token-abc' });
  const err = await rejects(t.P.approveCrmSync(t.ctx('reviewer'), t.ws, b.id, { confirm: 'yes' }), 422);
  assert.match(err.message, /SYNC 2/);
  await t.P.approveCrmSync(t.ctx('reviewer'), t.ws, b.id, { confirm: 'SYNC 2' });
  await t.P.runAllJobs();
  assert.ok(calls.every((c) => c.headers.Authorization === 'Bearer pit-secret-token-abc' && c.headers.Version === 'v3'));
  const up = calls.find((c) => c.url.includes('/contacts/upsert'));
  assert.equal(up.body.locationId, 'LOC123');
  assert.deepEqual(up.body.tags.slice(0, 1), ['infuse-prospect']);
  const g = await t.P.getProspect(o, t.ws, p.id);
  assert.equal(g.prospect.crm.remoteId, 'ghl_123');
  assert.equal(g.prospect.stage, 'in_crm');
  // Theo had DND in GHL: skipped and added to local suppression
  const gt = await t.P.getProspect(o, t.ws, theo.id);
  assert.notEqual(gt.prospect.stage, 'in_crm');
  assert.ok(gt.suppressed);
  // requester cannot approve their own live batch
  const p3 = await approvedProspect(t, 'Dana Whitfield', 1);
  const b2 = await t.P.requestCrmSync(o, t.ws, { prospectIds: [p3.id] });
  await rejects(t.P.approveCrmSync(o, t.ws, b2.id, { confirm: 'SYNC 1' }), 403);
  // settings changed after request -> refuse
  await t.P.updateSettings(o, t.ws, { crm: { locationId: 'OTHER' } });
  await rejects(t.P.approveCrmSync(t.ctx('reviewer'), t.ws, b2.id, { confirm: 'SYNC 1' }), 403);
});
test('drafts use only stored facts, are never sendable, and have no send operation', async () => {
  const t = await setup();
  const p = await approvedProspect(t);
  const d = await t.P.generateDraft(t.ctx('prospector'), t.ws, p.id);
  assert.equal(d.sendable, false);
  assert.equal(d.check.ok, true);
  assert.ok(d.citations.length > 0);
  const edited = await t.P.updateDraft(t.ctx('prospector'), t.ws, d.id, { subject: 's', body: 'Congrats on the recent acquisition!' });
  assert.equal(edited.check.ok, false);
  assert.equal(typeof t.P.sendEmail, 'undefined');
  const rs = await t.P.generateResearch(t.ctx('prospector'), t.ws, p.companyId);
  assert.ok(rs.facts.every((f) => f.citations.length > 0));
  assert.match(rs.text, /as filed; not a measure of revenue/);
});
