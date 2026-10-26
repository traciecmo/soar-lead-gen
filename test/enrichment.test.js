import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, companyId, contactId, rejects } from './helpers.js';
import { HunterProvider, MockProvider } from '../src/core/adapters/providers.js';

async function est(t, who, ids, action = 'domain_search', provider = 'mock') { return t.P.estimateEnrichment(t.ctx(who), t.ws, { provider, action, ids }); }

test('chargeable actions need the exact typed credit confirmation', async () => {
  const t = await setup();
  const ids = [await companyId(t, 'Bluebonnet')];
  const e = await est(t, 'prospector', ids);
  assert.equal(e.credits, 1);
  const err = await rejects(t.P.requestEnrichment(t.ctx('prospector'), t.ws, { provider: 'mock', action: 'domain_search', ids, confirmCredits: 2, idempotencyKey: 'k' }), 422);
  assert.equal(err.code, 'confirmation_required');
  assert.equal(await t.store.count('jobs', {}), 0);
});
test('idempotency key returns the same job; no double reservation', async () => {
  const t = await setup();
  const ids = [await companyId(t, 'Bluebonnet')];
  const a = await t.P.requestEnrichment(t.ctx('prospector'), t.ws, { provider: 'mock', action: 'domain_search', ids, confirmCredits: 1, idempotencyKey: 'same' });
  const b = await t.P.requestEnrichment(t.ctx('prospector'), t.ws, { provider: 'mock', action: 'domain_search', ids, confirmCredits: 1, idempotencyKey: 'same' });
  assert.equal(a.job.id, b.job.id);
  assert.equal(b.duplicate, true);
  assert.equal((await t.store.find('ledger', { type: 'reserve' })).length, 1);
});
test('monthly cap, per-user daily cap and approval threshold', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const cos = (await t.P.searchCompanies(o, t.ws, { pageSize: 100 })).results.map((c) => c.id);
  await t.P.updateSettings(o, t.ws, { monthlyCreditCap: 3, approvalThresholdCredits: 2 });
  let e = await est(t, 'prospector', cos.slice(0, 4));
  assert.equal(e.canRun, false);
  assert.match(e.blockers.join(' '), /monthly cap/);
  await t.P.updateSettings(o, t.ws, { monthlyCreditCap: 100, perUserDailyCredits: 2 });
  e = await est(t, 'prospector', cos.slice(0, 3));
  assert.match(e.blockers.join(' '), /daily limit/);
  await t.P.updateSettings(o, t.ws, { perUserDailyCredits: 50 });
  e = await est(t, 'prospector', cos.slice(0, 3));
  assert.equal(e.requiresApproval, true);
  const r = await t.P.requestEnrichment(t.ctx('prospector'), t.ws, { provider: 'mock', action: 'domain_search', ids: cos.slice(0, 3), confirmCredits: 3, idempotencyKey: 'big' });
  assert.equal(r.job.status, 'awaiting_approval');
  await t.P.runAllJobs();
  assert.equal((await t.store.get('jobs', r.job.id)).status, 'awaiting_approval', 'worker never runs unapproved jobs');
  await rejects(t.P.approveJob(t.ctx('prospector'), t.ws, r.job.id), 403);
  // reservation counts against cap while waiting
  const u = await t.P.usageSummary(o, t.ws);
  assert.equal(u.reserved, 3);
  await t.P.approveJob(o, t.ws, r.job.id, { decision: 'approve' });
  await t.P.runAllJobs();
  const j = await t.store.get('jobs', r.job.id);
  assert.ok(['succeeded', 'queued', 'partially_failed'].includes(j.status));
});
test('cancel releases the reservation; cancelled jobs never run', async () => {
  const t = await setup();
  const ids = [await companyId(t, 'Bluebonnet')];
  const r = await t.P.requestEnrichment(t.ctx('prospector'), t.ws, { provider: 'mock', action: 'domain_search', ids, confirmCredits: 1, idempotencyKey: 'c' });
  await rejects(t.P.cancelJob(t.ctx('viewer'), t.ws, r.job.id), 403);
  await t.P.cancelJob(t.ctx('prospector'), t.ws, r.job.id);
  await t.P.runAllJobs();
  assert.equal((await t.store.get('jobs', r.job.id)).status, 'cancelled');
  const u = await t.P.usageSummary(t.ctx('owner'), t.ws);
  assert.equal(u.reserved, 0);
  assert.equal(u.charged, 0);
});
test('retryable provider errors back off and retry; permanent outage fails without charging', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const flaky = await companyId(t, 'Flaky Creek');
  const r = await t.P.requestEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids: [flaky], confirmCredits: 1, idempotencyKey: 'f' });
  await t.P.runAllJobs();
  let j = await t.store.get('jobs', r.job.id);
  assert.equal(j.status, 'queued');
  assert.ok(j.nextRunAt);
  t.clock.advance(5000);
  await t.P.runAllJobs();
  j = await t.store.get('jobs', r.job.id);
  assert.equal(j.status, 'succeeded');
  // outage
  const law = await t.P.searchCompanies(o, t.ws, { q: 'Outage' });
  const r2 = await t.P.requestEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids: [law.results[0].id], confirmCredits: 1, idempotencyKey: 'o' });
  for (let i = 0; i < 5; i++) { await t.P.runAllJobs(); t.clock.advance(400000); }
  j = await t.store.get('jobs', r2.job.id);
  assert.equal(j.status, 'failed');
  assert.equal(j.chargedCredits, 0);
  const items = await t.store.find('job_items', { jobId: j.id });
  assert.equal(items[0].attempts, 3);
  assert.equal((await t.P.usageSummary(o, t.ws)).reserved, 0);
});
test('concurrent workers cannot both claim a job; lost-lease rerun does not double charge', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const ids = [await companyId(t, 'Bluebonnet')]; // mock returns people here, so the item is chargeable
  const r = await t.P.requestEnrichment(o, t.ws, { provider: 'mock', action: 'domain_search', ids, confirmCredits: 1, idempotencyKey: 'cc' });
  const [a, b] = await Promise.all([t.P.runNextJob({ workerId: 'A' }), t.P.runNextJob({ workerId: 'B' })]);
  assert.equal([a, b].filter(Boolean).length, 1);
  // Simulate a worker that charged but crashed before marking the job done: reset to running w/ expired lease.
  await t.store.update('jobs', r.job.id, { status: 'running', leaseOwner: 'dead', leaseUntil: new Date(t.clock() - 1000).toISOString() });
  const item = (await t.store.find('job_items', { jobId: r.job.id }))[0];
  await t.store.update('job_items', item.id, { status: 'pending' });
  await t.P.runNextJob({ workerId: 'C' });
  const charges = (await t.store.find('ledger', { jobId: r.job.id })).filter((e) => e.type === 'charge');
  assert.equal(charges.length, 1);
});
test('mock provider refuses real domains (never fabricates contacts for real firms)', async () => {
  const m = new MockProvider();
  await assert.rejects(m.domainSearch({ domain: 'realfirm.com' }), /only serves synthetic/);
});
test('paid provider is blocked without key, admin approval and server flag', async () => {
  const t = await setup();
  const o = t.ctx('owner');
  const ids = [await companyId(t, 'Bluebonnet')];
  let e = await est(t, 'owner', ids, 'domain_search', 'hunter');
  assert.equal(e.canRun, false);
  assert.match(e.blockers.join(' '), /No API key/);
  assert.match(e.blockers.join(' '), /not approved/);
  assert.match(e.blockers.join(' '), /disabled on this server/);
  await t.P.setCredential(o, t.ws, { provider: 'hunter', secret: 'test-key-1234567' });
  await t.P.updateSettings(o, t.ws, { providerApproved: { hunter: true } });
  e = await est(t, 'owner', ids, 'domain_search', 'hunter');
  assert.equal(e.canRun, false, 'server flag still off');
  assert.equal(e.cents, 2.45);
});
test('Hunter adapter: key in header, statuses mapped, live run with flags on', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, headers: opts.headers });
    if (url.includes('/email-verifier')) return new Response(JSON.stringify({ data: { status: 'accept_all', score: 70 } }), { status: 200 });
    return new Response(JSON.stringify({ data: { emails: [{ value: 'ana.ruiz@bluebonnetpa.example', first_name: 'Ana', last_name: 'Ruiz', position: 'COO', confidence: 91, sources: [{ uri: 'https://bluebonnetpa.example/team', extracted_on: '2026-09-01' }] }] } }), { status: 200 });
  };
  const t = await setup({ config: { allowPaidProviders: true }, hunterFetch: fetchImpl });
  const o = t.ctx('owner');
  await t.P.setCredential(o, t.ws, { provider: 'hunter', secret: 'test-key-1234567' });
  await t.P.updateSettings(o, t.ws, { providerApproved: { hunter: true } });
  const ids = [await companyId(t, 'Bluebonnet')];
  const e = await est(t, 'owner', ids, 'domain_search', 'hunter');
  assert.equal(e.canRun, true);
  await t.P.requestEnrichment(o, t.ws, { provider: 'hunter', action: 'domain_search', ids, confirmCredits: 1, idempotencyKey: 'h' });
  await t.P.runAllJobs();
  assert.ok(!calls[0].url.includes('test-key'), 'API key must not be in the URL');
  assert.equal(calls[0].headers['X-API-KEY'], 'test-key-1234567');
  const ana = await contactId(t, 'Ana Ruiz');
  const c = await t.store.get('contacts', ana);
  assert.equal(c.fields.email.status, 'provider_supplied');
  assert.equal(c.fields.email.sourceUrl, 'https://bluebonnetpa.example/team');
  await t.P.requestEnrichment(o, t.ws, { provider: 'hunter', action: 'email_verify', ids: [ana], confirmCredits: 0.5, idempotencyKey: 'v' });
  await t.P.runAllJobs();
  const c2 = await t.P.getContact(o, t.ws, ana);
  assert.equal(c2.contact.fields.email.status, 'catch_all');
  assert.equal(c2.contact.fields.email.provenanceStatus, 'provider_supplied', 'deliverability is kept separate from provenance');
  const u = await t.P.usageSummary(o, t.ws);
  assert.equal(u.charged, 1.5);
  assert.equal(u.centsCharged, 3.68);
});
test('Hunter adapter error mapping', async () => {
  const mk = (status) => new HunterProvider({ fetchImpl: async () => new Response('{}', { status }) });
  await assert.rejects(mk(401).verifyEmail({ email: 'a@b.com' }, { apiKey: 'k' }), (e) => e.code === 'auth' && !e.retryable);
  await assert.rejects(mk(429).verifyEmail({ email: 'a@b.com' }, { apiKey: 'k' }), (e) => e.retryable);
  await assert.rejects(mk(503).verifyEmail({ email: 'a@b.com' }, { apiKey: 'k' }), (e) => e.retryable);
  await assert.rejects(mk(200).verifyEmail({ email: 'a@b.com' }, {}), (e) => e.code === 'not_configured');
});
test('provider disabled after request: job item fails at run time without charge', async () => {
  const t = await setup({ config: { allowPaidProviders: true }, hunterFetch: async () => new Response('{"data":{"emails":[]}}') });
  const o = t.ctx('owner');
  await t.P.setCredential(o, t.ws, { provider: 'hunter', secret: 'test-key-1234567' });
  await t.P.updateSettings(o, t.ws, { providerApproved: { hunter: true } });
  const ids = [await companyId(t, 'Bluebonnet')];
  const r = await t.P.requestEnrichment(o, t.ws, { provider: 'hunter', action: 'domain_search', ids, confirmCredits: 1, idempotencyKey: 'x' });
  await t.P.updateSettings(o, t.ws, { providerApproved: { hunter: false } });
  await t.P.runAllJobs();
  const j = await t.store.get('jobs', r.job.id);
  assert.equal(j.status, 'failed');
  assert.equal(j.chargedCredits, 0);
});
