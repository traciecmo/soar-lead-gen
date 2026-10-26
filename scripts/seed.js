// Seeds SYNTHETIC demo data. Generates a random password per demo user and writes them to a local file
// readable only by you (data/dev-credentials.txt). Passwords are never printed to logs.
import { writeFileSync } from 'node:fs';
import { bootstrap } from '../src/server/bootstrap.js';
import { seed, USERS } from '../src/core/seed.js';
import { hashPassword, generatePassword } from '../src/server/security.js';

const { store, platform } = bootstrap(process.env);
if ((await store.count('orgs', {})) > 0) { console.log('Database already has data. Delete data/infuse-prospect.db to reseed.'); process.exit(0); }
const passwords = {};
await seed(platform, { passwordHashFor: (u) => hashPassword((passwords[u.email] = generatePassword())) });
const path = 'data/dev-credentials.txt';
writeFileSync(path, ['# Synthetic demo users (development only). Delete this file after first sign-in.', ...USERS.map((u) => `${(u.orgRole || u.role).padEnd(12)} ${u.email.padEnd(30)} ${passwords[u.email]}`)].join('\n') + '\n', { mode: 0o600 });
console.log(`Seeded ${USERS.length} synthetic users and 2 workspaces. Sign-in details: ${path}`);
