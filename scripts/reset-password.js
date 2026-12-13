// Issues a new one-time temporary password for an existing user (run from the server's shell).
// Usage: node scripts/reset-password.js you@yourfirm.com
// The user must change it at next sign-in. Signs the user out everywhere and clears login lockouts.
import { bootstrap } from '../src/server/bootstrap.js';
import { hashPassword, generatePassword } from '../src/server/security.js';
import { normEmail } from '../src/core/util.js';

const email = normEmail(String(process.argv[2] || '').replace(/[“”‘’"'<>]/g, ''));
if (!email) { console.error('Usage: node scripts/reset-password.js you@yourfirm.com'); process.exit(1); }
const { store, platform } = bootstrap(process.env);
const user = await store.findOne('users', { emailKey: email });
if (!user) { console.error(`No user with email ${email}.`); process.exit(1); }
const temp = generatePassword();
await store.update('users', user.id, { passwordHash: hashPassword(temp), mustChangePassword: true });
for (const s of await store.find('sessions', { userId: user.id })) await store.delete('sessions', s.id);
for (const k of [`login:${email}`, `pw:${user.id}`]) { const r = await store.findOne('login_attempts', { key: k }); if (r) await store.delete('login_attempts', r.id); }
await platform.audit({ user: { id: 'system', name: 'Server shell', orgId: user.orgId } }, 'auth.password_reset_by_admin_shell', { targetType: 'user', targetId: user.id });
const line = '='.repeat(56);
process.stdout.write(`\n${line}\n  New temporary password for ${email}:\n\n      ${temp}\n\n  Copy it now. It is shown only once.\n${line}\n\n`);
