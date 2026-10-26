import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, approvedProspect, contactId, rejects } from './helpers.js';
import { toCsv } from '../src/core/util.js';
import { Vault } from '../src/server/security.js';

test('Hunter test connection uses the free account endpoint and reports credits; admin only', async () => {
  const calls = [];
  const t = await setup({ hunterFetch: async (url, opts) => { calls.push(url); return new Response(JSON.stringify({ data: { plan_name: 'Free', reset_date: '2026-11-01', requests: { credits: { used: 3, available: 50 } } } })); } });
  const o = t.ctx('owner');
  await rejects(t.P.testConnection(o, t.ws, { provider: 'hunter' }), 400);
  await t.P.setCredential(o, t.ws, { provider: 'hunter', secret: 'hunter-test-key-123' });
  await rejects(t.P.testConnection(t.ctx('prospector'), t.ws, { provider: 'hunter' }), 403);
  const r = await t.P.testConnection(o, t.ws, { provider: 'hunter' });
  assert.equal(r.ok, true);
  assert.equal(r.plan, 'Free');
  assert.deepEqual(r.credits, { used: 3, available: 50 });
  assert.ok(calls[0].includes('/account') && !calls[0].includes('hunter-test-key'));
  assert.equal(await t.store.count('ledger', {}), 0, 'a connection test spends nothing');
});
test('a rejected Hunter key is reported, not thrown', async () => {
  const t = await setup({ hunterFetch: async () => new Response('{}', { status: 401 }) });
  await t.P.setCredential(t.ctx('owner'), t.ws, { provider: 'hunter', secret: 'bad-key-123456789' });
  const r = await t.P.testConnection(t.ctx('owner'), t.ws, { provider: 'hunter' });
  assert.equal(r.ok, false);
  assert.match(r.error, /rejected/);
});
test('marking a downloaded CSV as imported moves only still-eligible prospects to In CRM', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const a = await approvedProspect(t);
  const b = await approvedProspect(t, 'Theo Ashford');
  const ex = await t.P.requestExport(o, t.ws, { prospectIds: [a.id, b.id] });
  await rejects(t.P.confirmCsvImported(o, t.ws, ex.id), 409);
  await t.P.downloadExport(o, t.ws, ex.id);
  await t.P.addSuppression(o, t.ws, { kind: 'email', value: 'theo@trinityridge.example', reason: 'opted out' });
  const r = await t.P.confirmCsvImported(o, t.ws, ex.id);
  assert.deepEqual(r, { marked: 1, skipped: 1 });
  const pa = await t.P.getProspect(o, t.ws, a.id);
  assert.equal(pa.prospect.stage, 'in_crm');
  assert.equal(pa.prospect.crm.mode, 'csv');
  assert.notEqual((await t.P.getProspect(o, t.ws, b.id)).prospect.stage, 'in_crm');
  await rejects(t.P.confirmCsvImported(o, t.ws, ex.id), 409);
  await rejects(t.P.confirmCsvImported(t.ctx('viewer'), t.ws, ex.id), 403);
});
test('importing a GoHighLevel DND/unsubscribe export suppresses matching people', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const text = toCsv(['Contact Id', 'First Name', 'Email', 'Phone', 'DND'], [
    { 'Contact Id': 'a', 'First Name': 'Renee', Email: 'RENEE@lonestarlegacy.example', Phone: '', DND: 'true' },
    { 'Contact Id': 'b', 'First Name': 'X', Email: 'not-an-email', Phone: '(214) 555-0199', DND: 'true' },
    { 'Contact Id': 'c', 'First Name': 'Y', Email: '', Phone: '', DND: 'true' },
  ]);
  const r = await t.P.importSuppressions(o, t.ws, { text, filename: 'ghl-dnd.csv' });
  assert.deepEqual(r, { rows: 3, added: 2, alreadyListed: 0, invalid: 1 });
  const id = await contactId(t, 'Renee Calloway');
  assert.ok((await t.store.get('contacts', id)).suppressed);
  const again = await t.P.importSuppressions(o, t.ws, { text });
  assert.equal(again.alreadyListed, 2);
  await rejects(t.P.importSuppressions(t.ctx('viewer'), t.ws, { text }), 403);
  await rejects(t.P.importSuppressions(o, t.ws, { text: toCsv(['Name'], [{ Name: 'x' }]) }), 400);
});
test('vault accepts a host-generated secret and rejects short ones', async () => {
  const v = new Vault('render-generated-value-abcdefghijklmnopqrstuvwxyz0123');
  assert.equal(await v.decrypt(await v.encrypt('k', 'a'), 'a'), 'k');
  assert.throws(() => new Vault('short'), /at least 32/);
});
