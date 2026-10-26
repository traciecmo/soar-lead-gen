# Integration setup

Nothing here costs money or touches a live system until you complete every step for that integration.

## 1. SEC adviser data (free, working now)
1. Go to sec.gov → Data & Research → "Information About Registered Investment Advisers and Exempt Reporting Advisers".
2. Download the latest monthly **registered advisers** file (ZIP holding a spreadsheet).
3. Open it in Excel or Google Sheets and save the sheet as **CSV**.
4. In InfuseOS: **Data Settings → Imports → SEC adviser file**, set the file date to the report month, and import.
5. Read the import report. Unrecognized columns are listed, not guessed. If the SEC renames a column, add it to `SEC_ALIASES` in `src/core/adapters/importers.js`.

What you get: every SEC-registered RIA with CRD #, address, phone, website, employees (Item 5A), clients (5C(1)) and regulatory AUM (5F(2)(c)), marked **Source-confirmed** with the file date. What you don't get: state-registered advisers (under ~$100M AUM) and any individual names. Use Hunter or your own lists for people.

## 2. Hunter.io (paid, built and tested, blocked until you approve)
Cost: Free plan has 50 credits/month. Starter is $49/month (or $34/month billed yearly) for 2,000 credits. A domain search with results costs 1 credit; a verification costs 0.5 (hunter.io/pricing, checked 2026-10-26).
1. Create a Hunter account. Pick a plan **only when you're ready**; the Free plan is enough to test.
2. Copy your API key (Dashboard → API).
3. In InfuseOS as a workspace admin: **Export & CRM → Data providers → Hunter.io → Add API key**. It's encrypted, bound to this workspace and never shown again.
4. Click **Test connection** next to Hunter. It's free and shows your plan and remaining credits.
5. **Data Settings → Limits & retention**: set the monthly cap and per-user daily limit, then tick "Approve paid Hunter.io usage".
6. On the server set `FI_ALLOW_PAID_PROVIDERS=true` and restart (already set in `render.yaml`).
7. Every run then shows its credit cost and requires typing the credit amount. Runs above the approval threshold need an admin.

Licensing: Hunter's terms make your organization the data controller and prohibit resale or building a competing database. Keep its data in the workspace that paid for it.

## 3. GoHighLevel CSV import (working now)
1. Approve prospects (a reviewer approves after a prospector qualifies).
2. **Prospects & Lists** → select → **Export for GoHighLevel**. A reviewer or admin approves the export.
3. Download the CSV from **Export & CRM**. Approval, suppression and licensing are re-checked when the file is generated, and each download records a SHA-256 manifest in the audit log.
4. In GoHighLevel (Fractional Impact's own sub-account): **Contacts → Import**, choose "Create and Update", tick "Don't update empty values", and map the columns. Create these custom fields first: `Job Title`, `ICP Segment`, `Fit Score`, `InfuseOS Prospect ID`, `Data Provenance`, `Approved By`, `Approved At`.
5. Back in InfuseOS, click **Mark imported** on that export. Approved, unsuppressed prospects in it move to "In CRM".
6. Keep suppression in sync: in GoHighLevel, filter contacts to DND or unsubscribed, export to CSV, and import it under **Data Settings → Suppression → Import a do-not-contact list**. Do this before each new export.
7. Tags `infuse-prospect`, `icp-…`, `batch-…` and (by default) `no-sms-no-call` are included. Add a sub-account workflow that sets SMS and Call DND on that tag. Keep InfuseOS imports out of broad "new contact" automations by filtering triggers on `infuse-prospect`.

## 4. GoHighLevel API sync (built and tested against a mock; disabled until you enable it)
Recommended setup for an **agency account**: use a **Private Integration Token (PIT) created inside Fractional Impact's own sub-account**, not at agency level. A sub-account PIT can only reach that one location, so it can never touch a client's sub-account.
1. In GoHighLevel, switch into the Fractional Impact sub-account → **Settings → Private Integrations → Create**. Scopes: `contacts.readonly`, `contacts.write`, `opportunities.readonly`, `opportunities.write`. Name it "InfuseOS Prospecting". Rotate every 90 days.
2. Copy the sub-account **Location ID** (Settings → Business Profile).
3. In the sub-account, set **Contact Duplication Preferences**: Allow Duplicate = off, primary Email, secondary Phone.
4. In InfuseOS (admin): **Export & CRM → GoHighLevel connection**: paste the Location ID, **Add token**, choose the SMS/call DND mode.
5. Set `FI_ALLOW_LIVE_CRM=true` on the server, restart, then switch the workspace's CRM mode to **Live**.
6. Smoke test with one internal test contact first.

How a live batch works: a prospector requests a batch → a *different* reviewer/admin reviews the dry run and types `SYNC n` → the worker, for each record: re-checks approval and suppression → `GET /contacts/search/duplicate` → skips and suppresses locally if the contact has DND in GoHighLevel → `POST /contacts/upsert` (tags, source "InfuseOS Prospecting", SMS/Call DND) → adds a provenance note. One-way push only; nothing in GoHighLevel is deleted or overwritten beyond the upserted contact fields. Rate limits (100 requests/10 s, 200,000/day per location) are far above MVP volume; 429s back off and retry automatically.

Not yet built: opportunity creation in a pipeline stage, and DND webhook read-back (a GoHighLevel workflow can call a future InfuseOS webhook). Until then, DND is read at push time.

## 5. Optional AI wording
Set `ANTHROPIC_API_KEY`. Research summaries are then reworded by the model from numbered, cited facts. Any output that drops citations, cites a non-existent fact, or contains unsupported claims is discarded in favor of the template summary. Introduction drafts stay template-based in this version.
