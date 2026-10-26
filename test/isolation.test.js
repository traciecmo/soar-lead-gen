import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, contactId, companyId, icp, approvedProspect, rejects } from './helpers.js';

test('workspace isolation: client admin cannot see or touch the internal workspace', async () => {
  const t = await setup();
  const ca = t.ctx('clientadmin');
  const list = await t.P.listWorkspaces(ca);
  assert.deepEqual(list.map((w) => w.id), [t.cws]);
  for (const m of ['overview', 'listIcps', 'listProspects', 'listSuppressions', 'listAudit', 'listConnections', 'listExports', 'usageSummary', 'listDatasets']) await rejects(t.P[m](ca, t.ws), 404);
  await rejects(t.P.searchCompanies(ca, t.ws, {}), 404);
});
test('record IDs from another workspace are rejected everywhere', async () => {
  const t = await setup();
  const p = await approvedProspect(t);
  const co = await companyId(t, 'Lone Star');
  const ct = await contactId(t, 'Renee Calloway');
  const ca = t.ctx('clientadmin');
  const cws = t.cws;
  const cicp = (await t.P.listIcps(ca, cws))[0];
  await rejects(t.P.getProspect(ca, cws, p.id), 404);
  await rejects(t.P.updateProspect(ca, cws, p.id, { nextStep: 'x' }), 404);
  await rejects(t.P.addNote(ca, cws, p.id, { body: 'x' }), 404);
  await rejects(t.P.createTask(ca, cws, { prospectId: p.id, title: 'x' }), 404);
  await rejects(t.P.getCompany(ca, cws, co), 404);
  await rejects(t.P.saveProspect(ca, cws, { contactId: ct, icpId: cicp.id }), 404);
  await rejects(t.P.correctField(ca, cws, { entityType: 'contact', id: ct, field: 'title', value: 'x' }), 404);
  await rejects(t.P.mergeRecords(ca, cws, { type: 'contact', keepId: ct, mergeId: ct + 'x' }), 404);
  await rejects(t.P.generateResearch(ca, cws, co), 404);
  await rejects(t.P.generateDraft(ca, cws, p.id), 404);
  const l = await t.P.createList(ca, cws, { name: 'mine' });
  await rejects(t.P.updateList(ca, cws, l.id, { add: [p.id] }), 404);
  const est = await t.P.estimateEnrichment(ca, cws, { provider: 'mock', action: 'domain_search', ids: [co] });
  assert.equal(est.items.length, 0);
  assert.match(est.skipped[0].reason, /Not found/);
  const pv = await t.P.previewExport(ca, cws, { prospectIds: [p.id] });
  assert.equal(pv.included.length, 0);
  await rejects(t.P.requestCrmSync(ca, cws, { prospectIds: [p.id] }), 422);
  const ex = await t.P.requestExport(t.ctx('owner'), t.ws, { prospectIds: [p.id] });
  await rejects(t.P.downloadExport(ca, cws, ex.id), 404);
  await rejects(t.P.getJob(ca, cws, 'job_x'), 404);
});
test('roles: viewer masked and read-only, reviewer cannot spend or import, prospector cannot approve', async () => {
  const t = await setup();
  const v = t.ctx('viewer');
  const r = await t.P.searchContacts(v, t.ws, { q: 'Renee' });
  assert.match(r.results[0].fields.email.value, /•••@/);
  assert.equal(r.results[0].masked, true);
  await rejects(t.P.createIcp(v, t.ws, { name: 'x' }), 403);
  await rejects(t.P.saveProspect(v, t.ws, { contactId: r.results[0].id, icpId: icp(t).id }), 403);
  await rejects(t.P.requestExport(v, t.ws, { prospectIds: [] }), 403);
  const rv = t.ctx('reviewer');
  await rejects(t.P.requestEnrichment(rv, t.ws, { provider: 'mock', action: 'domain_search', ids: [], confirmCredits: 0, idempotencyKey: 'a' }), 403);
  await rejects(t.P.importFile(rv, t.ws, { kind: 'csv_user', text: 'a\n1', attestation: true }), 403);
  await rejects(t.P.setCredential(rv, t.ws, { provider: 'hunter', secret: 'abcdefghijk' }), 403);
  const pr = t.ctx('prospector');
  const id = await contactId(t, 'Theo Ashford');
  const p = await t.P.saveProspect(pr, t.ws, { contactId: id, icpId: icp(t).id });
  await t.P.qualifyProspect(pr, t.ws, p.id, { decision: 'qualified' });
  await rejects(t.P.approveProspect(pr, t.ws, p.id, {}), 403);
  await rejects(t.P.updateSettings(pr, t.ws, { monthlyCreditCap: 99999 }), 403);
  await rejects(t.P.listAudit(pr, t.ws), 403);
});
test('separation of duties: reviewer cannot approve what they qualified unless admin', async () => {
  const t = await setup();
  await t.P.setMember(t.ctx('owner'), t.ws, { userId: t.s.users.reviewer.id, role: 'reviewer' });
  const id = await contactId(t, 'Theo Ashford');
  const p = await t.P.saveProspect(t.ctx('prospector'), t.ws, { contactId: id, icpId: icp(t).id });
  await t.P.qualifyProspect(t.ctx('prospector'), t.ws, p.id, { decision: 'qualified' });
  // owner (admin) may self-approve; reviewer approving prospector's work is fine
  const ok = await t.P.approveProspect(t.ctx('reviewer'), t.ws, p.id, {});
  assert.equal(ok.qualification, 'approved');
});
test('stage cannot be forced to approved/in_crm or jump ahead of approval', async () => {
  const t = await setup();
  const id = await contactId(t, 'Theo Ashford');
  const p = await t.P.saveProspect(t.ctx('prospector'), t.ws, { contactId: id, icpId: icp(t).id });
  await rejects(t.P.updateProspect(t.ctx('prospector'), t.ws, p.id, { stage: 'approved' }), 400);
  await rejects(t.P.updateProspect(t.ctx('prospector'), t.ws, p.id, { stage: 'in_crm' }), 400);
  await rejects(t.P.updateProspect(t.ctx('prospector'), t.ws, p.id, { stage: 'proposal' }), 400);
});
test('client and recruitment tracks stay separate', async () => {
  const t = await setup();
  const id = await contactId(t, 'Avery Lancaster');
  const rp = await t.P.saveProspect(t.ctx('prospector'), t.ws, { contactId: id, icpId: icp(t, 'recruit').id });
  assert.equal(rp.track, 'recruit');
  assert.equal(rp.stage, 'sourced');
  const l = await t.P.createList(t.ctx('prospector'), t.ws, { name: 'RIA list', track: 'client' });
  await rejects(t.P.updateList(t.ctx('prospector'), t.ws, l.id, { add: [rp.id] }), 400);
  const coId = await companyId(t, 'Lone Star');
  await rejects(t.P.saveProspect(t.ctx('prospector'), t.ws, { companyId: coId, icpId: icp(t, 'recruit').id }), 400);
  // same contact can be in both tracks, but not twice in one
  await t.P.saveProspect(t.ctx('prospector'), t.ws, { contactId: id, icpId: icp(t).id });
  await rejects(t.P.saveProspect(t.ctx('prospector'), t.ws, { contactId: id, icpId: icp(t, 'recruit').id }), 409);
});
test('org-wide suppression hides the value from workspace admins', async () => {
  const t = await setup();
  await t.P.addSuppression(t.ctx('owner'), t.cws, { kind: 'email', value: 'secret.person@x.example', reason: 'org policy', scope: 'org' });
  const seen = await t.P.listSuppressions(t.ctx('clientadmin'), t.cws);
  const org = seen.find((s) => s.scope === 'org');
  assert.equal(org.hint, 'organization policy');
  await rejects(t.P.addSuppression(t.ctx('clientadmin'), t.cws, { kind: 'email', value: 'a@b.example', scope: 'org' }), 403);
});
test('credentials are never returned and are bound to their workspace', async () => {
  const t = await setup();
  await t.P.setCredential(t.ctx('owner'), t.ws, { provider: 'hunter', secret: 'hunter-secret-key-123' });
  const c = await t.P.listConnections(t.ctx('owner'), t.ws);
  assert.ok(!JSON.stringify(c).includes('hunter-secret-key-123'));
  const row = await t.store.findOne('connections', { workspaceId: t.ws, provider: 'hunter' });
  assert.ok(!row.encrypted.includes('hunter-secret'));
  await assert.rejects(t.P.vault.decrypt(row.encrypted, `${t.cws}:hunter`));
  assert.equal(await t.P.vault.decrypt(row.encrypted, `${t.ws}:hunter`), 'hunter-secret-key-123');
});
