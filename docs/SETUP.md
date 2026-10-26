# InfuseOS Prospecting — Setup & Operations

## Requirements
- Node.js 22.13 or newer (uses the built-in `node:sqlite`; no database server needed).
- One small Linux host (Render, Fly.io, Railway, a $6–12/month VPS) or your own Google Cloud project.
- HTTPS in front of the app (all managed hosts provide this).

## First run (local, synthetic data)
```bash
npm install            # installs esbuild (build tool only)
npm run build:preview  # builds public/ (server UI) and preview/infuse-prospecting.html
npm run seed           # SYNTHETIC demo org; passwords go to data/dev-credentials.txt (mode 600)
npm start              # http://127.0.0.1:8787
npm test               # full test suite
```
Delete `data/dev-credentials.txt` after you sign in.

## First real deployment
```bash
export NODE_ENV=production
export FI_VAULT_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")
npm run build:preview
node scripts/create-owner.js "Fractional Impact" you@fractionalimpact.co "Tracie Jones"
npm start
```
`create-owner` prints a one-time temporary password to your terminal and installs the four Fractional Impact starter profiles. You must change it at first sign-in. Invite teammates from **Members**. Each invite shows a temporary password once.

Store `FI_VAULT_KEY` in your host's secret manager. If you lose it, stored API keys can't be decrypted and must be re-entered. Nothing else is affected.

## Environment variables
| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | — | `production` requires `FI_VAULT_KEY` and turns on secure cookies + HSTS |
| `PORT`, `HOST` | `8787`, `127.0.0.1` | Listen address (`HOST=0.0.0.0` on most hosts) |
| `FI_DB_PATH` | `data/infuse-prospect.db` | SQLite file. Put it on a persistent disk. Created with mode 600. |
| `FI_VAULT_KEY` | dev: generated in `data/vault.key` | 32-byte base64 key for AES-256-GCM credential encryption |
| `FI_SECURE_COOKIES` | `true` in production | `__Host-` cookie, `Secure` flag, HSTS |
| `FI_ALLOW_PAID_PROVIDERS` | `false` | Server-level switch for paid enrichment (Hunter). Workspace admins must *also* approve, and each run needs typed confirmation. |
| `FI_ALLOW_LIVE_CRM` | `false` | Server-level switch for live GoHighLevel writes. Batches still need second-person approval and a typed `SYNC n`. |
| `FI_GHL_VERSION` | `v3` | GoHighLevel API `Version` header. Fall back to `2021-07-28` if an endpoint rejects v3. |
| `ANTHROPIC_API_KEY` | — | Optional. Rewords research summaries from cited facts only. Off = template summaries. |
| `FI_AI_MODEL` | `claude-sonnet-5-5` | Model for the optional summaries |
| `FI_INLINE_WORKER` | `true` | Set `false` and run `npm run worker` as a separate process if you scale the web tier |

## Migrations
`npm run migrate` applies pending migrations. They also run automatically at startup. Migrations are append-only (`src/store/sqlite.js → MIGRATIONS`); never edit an applied one.

## Backups
Back up `FI_DB_PATH` daily (e.g. `sqlite3 data/infuse-prospect.db ".backup backup.db"`), encrypt backups, and keep them **35 days or less** so deletion requests propagate. Restoring an older backup can resurrect deleted people, so after any restore re-run deletion requests completed since the backup date.

## Day-to-day operation
- **Monthly:** download the SEC "Information About Registered Investment Advisers" file, save the sheet as CSV, import it under **Data Settings → Imports**. Re-imports update existing firms and refresh dates. They never duplicate firms or overwrite your corrections.
- **Weekly:** check **Overview → Needs attention** (reviews, approvals, privacy requests).
- **Quarterly:** preview and run **Data Settings → Limits & retention → Run retention**.
- **Privacy requests:** log within 1 business day of receipt. The due date defaults to 45 days.

## Logs
Logs contain method, path, status and duration only. Bodies, cookies, query strings, emails and keys are never logged. Unexpected errors are logged with secrets and email addresses redacted.
