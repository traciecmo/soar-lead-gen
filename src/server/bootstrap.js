// Wires configuration from environment variables. See docs/SETUP.md for every variable.
import { mkdirSync, chmodSync, existsSync } from 'node:fs';
import { SqliteStore } from '../store/sqlite.js';
import { Platform } from '../core/services.js';
import { makeProviders } from '../core/adapters/providers.js';
import { GhlAdapter, SimulatedCrm } from '../core/adapters/ghl.js';
import { Vault, devVaultKey } from './security.js';
import { makeAi } from './ai.js';

export function bootstrap(env = process.env) {
  const prod = env.NODE_ENV === 'production';
  mkdirSync('data', { recursive: true });
  const dbPath = env.FI_DB_PATH || 'data/infuse-prospect.db';
  const store = new SqliteStore(dbPath);
  store.migrate();
  // Contact data at rest: readable by the service account only.
  for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) if (existsSync(f)) try { chmodSync(f, 0o600); } catch {}
  let vaultKey = env.FI_VAULT_KEY;
  if (!vaultKey) {
    if (prod) throw new Error('FI_VAULT_KEY is required in production.');
    vaultKey = devVaultKey('data/vault.key');
  }
  const platform = new Platform({
    store,
    providers: makeProviders(),
    crm: { ghl: new GhlAdapter({ version: env.FI_GHL_VERSION || 'v3' }), simulated: new SimulatedCrm() },
    vault: new Vault(vaultKey),
    config: { allowPaidProviders: env.FI_ALLOW_PAID_PROVIDERS === 'true', allowLiveCrm: env.FI_ALLOW_LIVE_CRM === 'true' },
    ai: makeAi({ apiKey: env.ANTHROPIC_API_KEY, model: env.FI_AI_MODEL || undefined }),
  });
  return { store, platform, prod };
}

export function startWorker(platform, { intervalMs = 3000, log = console.log } = {}) {
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { const n = await platform.runAllJobs(); if (n) log(`[worker] processed ${n} job run(s)`); } catch (e) { log(`[worker] error: ${e.message}`); } finally { busy = false; }
  }, intervalMs);
  t.unref?.();
  return () => clearInterval(t);
}
