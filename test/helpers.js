import { Platform } from '../src/core/services.js';
import { MemoryStore } from '../src/store/memory.js';
import { SqliteStore } from '../src/store/sqlite.js';
import { MockProvider, HunterProvider } from '../src/core/adapters/providers.js';
import { SimulatedCrm, GhlAdapter } from '../src/core/adapters/ghl.js';
import { seed } from '../src/core/seed.js';
import { Vault } from '../src/server/security.js';
import { randomBytes } from 'node:crypto';

export function makeClock(start = Date.parse('2026-10-26T15:00:00Z')) {
  let t = start;
  const clock = () => t;
  clock.advance = (ms) => { t += ms; };
  return clock;
}
export async function setup({ sqlite = false, config = {}, hunterFetch, ghlFetch } = {}) {
  const store = sqlite ? new SqliteStore(':memory:') : new MemoryStore();
  store.migrate();
  const clock = makeClock();
  const providers = { mock: new MockProvider(), hunter: new HunterProvider({ fetchImpl: hunterFetch || (async () => { throw new Error('network disabled in tests'); }) }) };
  const crm = { simulated: new SimulatedCrm(), ghl: new GhlAdapter({ fetchImpl: ghlFetch || (async () => { throw new Error('network disabled in tests'); }) }) };
  const platform = new Platform({ store, providers, crm, vault: new Vault(randomBytes(32).toString('base64')), clock, config });
  const s = await seed(platform);
  const ctx = (k) => ({ user: s.users[k] });
  return { store, platform, clock, s, ctx, ws: s.workspaces.internal.id, cws: s.workspaces.client.id, P: platform };
}
export async function contactId(t, name) {
  const r = await t.P.searchContacts(t.ctx('owner'), t.ws, { q: name, includeSuppressed: true });
  return r.results.find((c) => c.name === name)?.id;
}
export async function companyId(t, q) {
  const r = await t.P.searchCompanies(t.ctx('owner'), t.ws, { q, includeSuppressed: true });
  return r.results[0]?.id;
}
export const icp = (t, track = 'client', i = 0) => t.s.icps.filter((x) => x.track === track)[i];
export async function approvedProspect(t, name = 'Renee Calloway', icpIdx = 0) {
  const id = await contactId(t, name);
  const p = await t.P.saveProspect(t.ctx('prospector'), t.ws, { contactId: id, icpId: icp(t, 'client', icpIdx).id });
  await t.P.qualifyProspect(t.ctx('prospector'), t.ws, p.id, { decision: 'qualified', reason: 'fits' });
  await t.P.approveProspect(t.ctx('reviewer'), t.ws, p.id, { decision: 'approved' });
  return p;
}
export async function rejects(promise, status) {
  try { await promise; } catch (e) { if (status && e.status !== status) throw new Error(`Expected ${status}, got ${e.status}: ${e.message}`); return e; }
  throw new Error('Expected rejection');
}
