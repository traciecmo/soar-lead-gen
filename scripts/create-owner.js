// Creates the first real organization and owner account. Usage:
//   node scripts/create-owner.js "Fractional Impact" you@yourfirm.com "Your Name"
// Prints a one-time temporary password (to your terminal only); change it at first sign-in.
// Forgiving about pasted text: curly quotes, <brackets> around the email, and the email in any position.
import { bootstrap } from '../src/server/bootstrap.js';
import { hashPassword, generatePassword } from '../src/server/security.js';

const clean = (s) => String(s).replace(/[“”‘’"'<>]/g, '').trim();
const parts = process.argv.slice(2).map(clean).filter(Boolean);
const emailIdx = parts.findIndex((p) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p));
if (emailIdx < 0) {
  console.error('No valid email found. Usage: node scripts/create-owner.js Fractional\\ Impact you@yourfirm.com Tracie\\ Jones');
  console.error(`You typed: ${process.argv.slice(2).join(' | ')}`);
  process.exit(1);
}
const email = parts[emailIdx];
const orgName = parts.slice(0, emailIdx).join(' ') || 'Fractional Impact';
const name = parts.slice(emailIdx + 1).join(' ') || email;

const { store, platform } = bootstrap(process.env);
const temp = generatePassword();
let user;
try {
  ({ user } = await platform.bootstrapOrg({ orgName, owner: { email, name, passwordHash: hashPassword(temp) } }));
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
await store.update('users', user.id, { mustChangePassword: true });
const ws = await platform.createWorkspace({ user }, { name: `${orgName} — Prospecting`, kind: 'internal' });
await platform.installStarterProfiles({ user }, ws.id);
// Caps sized for Hunter's free plan (50 credits/month). Raise them in Data Settings if you upgrade.
await platform.updateSettings({ user }, ws.id, { monthlyCreditCap: 50, perUserDailyCredits: 25, approvalThresholdCredits: 10, senderName: name, senderOrg: orgName });
const line = '='.repeat(56);
process.stdout.write(`\n${line}\n  Owner created for ${email} in "${orgName}".\n  Temporary password:\n\n      ${temp}\n\n  Copy it now. It is shown only once.\n  Lost it? Run: node scripts/reset-password.js ${email}\n${line}\n\n`);
