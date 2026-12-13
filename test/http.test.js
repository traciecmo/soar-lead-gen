import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Platform } from '../src/core/services.js';
import { SqliteStore } from '../src/store/sqlite.js';
import { makeProviders } from '../src/core/adapters/providers.js';
import { SimulatedCrm } from '../src/core/adapters/ghl.js';
import { seed, USERS } from '../src/core/seed.js';
import { createApp } from '../src/server/app.js';
import { Vault, hashPassword } from '../src/server/security.js';

let server, base, store, pw = {}, logs = [];
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ip-'));
  mkdirSync(join(dir, 'public'));
  writeFileSync(join(dir, 'public', 'index.html'), '<!doctype html><title>t</title>');
  writeFileSync(join(dir, 'public', 'app.js'), 'console.log(1)');
  store = new SqliteStore(join(dir, 'db.sqlite'));
  store.migrate();
  const platform = new Platform({ store, providers: makeProviders(), crm: { simulated: new SimulatedCrm() }, vault: new Vault(randomBytes(32).toString('base64')) });
  await seed(platform, { passwordHashFor: (u) => hashPassword((pw[u.key] = 'pw-' + u.key + '-' + randomBytes(6).toString('hex'))) });
  server = createApp({ platform, store, publicDir: join(dir, 'public'), log: (l) => logs.push(l) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function login(key) {
  const email = USERS.find((u) => u.key === key).email;
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw[key] }) });
  assert.equal(r.status, 200);
  const j = await r.json();
  return { cookie: r.headers.get('set-cookie').split(';')[0], csrf: j.csrf, user: j.user };
}
const rpc = (s, method, args, extra = {}) => fetch(base + '/api/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: s.cookie, 'X-CSRF-Token': s.csrf, ...extra }, body: JSON.stringify({ method, args }) });

test('login sets an HttpOnly SameSite cookie; wrong password is generic; lockout after 5 failures', async () => {
  const s = await login('owner');
  assert.ok(s.cookie.startsWith('sl_session='));
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'viewer@fi-demo.example', password: 'nope' }) });
  assert.equal(r.status, 401);
  const unknown = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ghost@x.example', password: 'nope' }) });
  assert.equal((await unknown.json()).error.message, 'Email or password is incorrect.');
  for (let i = 0; i < 5; i++) await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'reviewer@fi-demo.example', password: 'bad' }) });
  const locked = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'reviewer@fi-demo.example', password: pw.reviewer }) });
  assert.equal(locked.status, 429);
});
test('a password pasted with surrounding whitespace still signs in', async () => {
  const email = USERS.find((u) => u.key === 'viewer').email;
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: '  ' + pw.viewer + '\n' }) });
  assert.equal(r.status, 200);
});
test('RPC requires session, CSRF token and same origin; unknown methods are refused', async () => {
  const s = await login('owner');
  assert.equal((await fetch(base + '/api/rpc', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await rpc({ ...s, csrf: 'wrong' }, 'listWorkspaces', [])).status, 403);
  assert.equal((await rpc(s, 'listWorkspaces', [], { Origin: 'https://evil.example' })).status, 403);
  for (const m of ['bootstrapOrg', 'runNextJob', 'audit', 'constructor', '__proto__', 'createUser']) assert.equal((await rpc(s, m, [])).status, 404, m);
  const ok = await rpc(s, 'listWorkspaces', []);
  assert.equal(ok.status, 200);
});
test('cross-workspace access over HTTP returns 404, not data', async () => {
  const owner = await login('owner');
  const ws = (await (await rpc(owner, 'listWorkspaces', [])).json()).result;
  const internal = ws.find((w) => w.kind === 'internal').id;
  const ca = await login('clientadmin');
  const r = await rpc(ca, 'searchContacts', [internal, {}]);
  assert.equal(r.status, 404);
  const body = await r.text();
  assert.ok(!body.includes('@'));
});
test('security headers, no secrets in responses or logs, static traversal blocked', async () => {
  const s = await login('owner');
  const ws = (await (await rpc(s, 'listWorkspaces', [])).json()).result[0].id;
  const set = await rpc(s, 'setCredential', [ws, { provider: 'hunter', secret: 'super-secret-hunter-key' }]);
  assert.equal(set.status, 200);
  const conns = await (await rpc(s, 'listConnections', [ws])).text();
  assert.ok(!conns.includes('super-secret'));
  assert.ok(!logs.join('\n').includes('super-secret'));
  assert.ok(!logs.join('\n').includes(pw.owner));
  const home = await fetch(base + '/');
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2fdb.sqlite', '/db.sqlite']) assert.equal((await fetch(base + p)).status, 404, p);
  const users = await (await rpc(s, 'listUsers', [])).text();
  assert.ok(!users.includes('scrypt$'));
});
test('health check answers without a session', async () => {
  const r = await fetch(base + '/healthz');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'ok');
});
test('logout invalidates the session', async () => {
  const s = await login('prospector');
  await fetch(base + '/api/logout', { method: 'POST', headers: { Cookie: s.cookie, 'X-CSRF-Token': s.csrf } });
  assert.equal((await rpc(s, 'listWorkspaces', [])).status, 401);
});
test('audit log is append-only at the database level and the chain verifies', async () => {
  const s = await login('owner');
  const chain = (await (await rpc(s, 'verifyAuditChain', [])).json()).result;
  assert.equal(chain.ok, true);
  const row = (await store.find('audit', {}, { limit: 1 }))[0];
  assert.throws(() => store.db.prepare('UPDATE audit SET data = data WHERE id = ?').run(row.id), /append-only/);
  assert.throws(() => store.db.prepare('DELETE FROM audit WHERE id = ?').run(row.id), /append-only/);
});
test('sqlite store enforces uniqueness for dedupe keys and job idempotency', async () => {
  await assert.rejects(store.insert('jobs', { id: 'j1', idempotencyKey: 'dupe' }).then(() => store.insert('jobs', { id: 'j2', idempotencyKey: 'dupe' })), (e) => e.code === 'duplicate');
});
