// Creates the first real organization and owner account. Usage:
//   node scripts/create-owner.js "Fractional Impact" you@yourfirm.com "Your Name"
// Prints a one-time temporary password (to your terminal only); change it at first sign-in.
import { bootstrap } from '../src/server/bootstrap.js';
import { hashPassword, generatePassword } from '../src/server/security.js';
const [orgName, email, name] = process.argv.slice(2);
if (!orgName || !email) { console.error('Usage: node scripts/create-owner.js "<Org name>" <email> "<Name>"'); process.exit(1); }
const { store, platform } = bootstrap(process.env);
const temp = generatePassword();
const { user } = await platform.bootstrapOrg({ orgName, owner: { email, name: name || email, passwordHash: hashPassword(temp) } });
await store.update('users', user.id, { mustChangePassword: true });
const ws = await platform.createWorkspace({ user }, { name: `${orgName} — Prospecting`, kind: 'internal' });
await platform.installStarterProfiles({ user }, ws.id);
// Caps sized for Hunter's free plan (50 credits/month). Raise them in Data Settings if you upgrade.
await platform.updateSettings({ user }, ws.id, { monthlyCreditCap: 50, perUserDailyCredits: 25, approvalThresholdCredits: 10, senderName: name || '', senderOrg: orgName });
process.stdout.write(`Owner created. Temporary password (shown once): ${temp}\n`);
