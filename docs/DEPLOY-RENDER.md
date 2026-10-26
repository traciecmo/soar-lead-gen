# Deploy on Render (about 15 minutes)

You need: a GitHub account, a Render account, and this code in a **private** GitHub repository.

1. **Put the code on GitHub.** Create a private repo (e.g. `fractional-impact/infuseos-prospecting`) and upload the contents of this folder, or ask Claude to push it for you once the repo exists. `data/`, `node_modules/` and `preview/` are git-ignored and must not be uploaded.
2. **Create the service.** In Render: **New → Blueprint**, connect the repo. Render reads `render.yaml` and proposes one web service on the Starter plan (~$7/month) with a 1 GB disk at `/var/data`. Click **Apply**.
3. **Wait for the first deploy.** The health check at `/healthz` turns green when it's up. Render gives you an `https://infuseos-prospecting-xxxx.onrender.com` address; add your own domain later under Settings → Custom Domains if you want (e.g. `prospecting.fractionalimpact.co`).
4. **Create your owner account.** In the service, open **Shell** and run:
   ```
   node scripts/create-owner.js "Fractional Impact" you@fractionalimpact.co "Tracie Jones"
   ```
   It prints a one-time temporary password. Sign in and set your own password. This also installs your four starter profiles and sets credit caps for Hunter's free plan (50/month).
5. **Back up the vault key.** Under Environment, copy `FI_VAULT_KEY` into your password manager. If it is lost, stored API keys must be re-entered (nothing else is affected).
6. **Load data.** Data Settings → Imports → the SEC adviser file (see INTEGRATIONS.md §1).
7. **Hunter (free plan).** Create a free Hunter account → copy the API key → Export & CRM → Data providers → Add API key → **Test connection** (free; shows remaining credits) → Data Settings → tick "Approve paid Hunter.io usage".
8. **Invite teammates** from Members (each gets a one-time temporary password).

Backups: Render snapshots disks daily (kept 7 days on Starter). Keep that window ≤35 days so deletion requests propagate.

Updating: push to the repo's main branch; Render rebuilds and migrations run automatically on start.
