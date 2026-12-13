# SOAR Lead Gen — status (2026-10-26)

Code is in soar-lead-gen.zip; the preview is published as the "SOAR Lead Gen" artifact.

## Done
- Research: research/01-competitors.md, 02-data-providers.md, 03-crm.md, 04-privacy-governance.md
- Working app (Node 22, built-in SQLite): profiles, SEC/CSV import, search with transparent fit, enrichment with cost preview/caps/approval, prospects, lists, pipeline (client + recruit), tasks, notes, corrections, merge, suppression, deletion requests, retention, audit chain, GoHighLevel CSV export, GHL API sync (built, off), drafts (never sent).
- Independent QA review: 20 defects found, all fixed (docs/QA-REVIEW.md). 87/87 tests pass.
- Docs: README, docs/SETUP.md, INTEGRATIONS.md, ARCHITECTURE.md

## Working / simulated / blocked / planned
- Working: everything above on your own imported data and the SEC file.
- Simulated: mock enrichment (synthetic *.example only), CRM sync until GHL is connected.
- Blocked until you approve: Hunter.io ($49/mo Starter or free 50 credits), live GHL sync (sub-account Private Integration Token + location ID + server flag).
- Planned: GHL opportunity creation + DND webhook, firm-website research fetcher, People Data Labs for recruiting, hosting.

## Next steps when resuming
1. Finish the build report doc (brief, findings, providers, roadmap, costs).
2. Tracie: decide Hunter Free vs Starter; create the GHL sub-account Private Integration Token; pick hosting.
3. Deploy, import the real SEC file, run a first real prospect list.

## Cost estimate (assumptions in research/02)
Hosting ~$7–12/mo + Hunter $0 (free) or $49/mo + optional AI summaries <$5/mo ≈ $10–65/mo, vs Seamless Basic reportedly ~$147/user/mo billed annually (third-party figure).

## Update 2026-10-26 (afternoon)
Decisions: Hunter.io free plan; host on Render; GoHighLevel CSV only (no API token for now).
Added: render.yaml + docs/DEPLOY-RENDER.md, /healthz, Hunter "Test connection" (free), owner caps sized for the free plan (50/month),
"Mark imported" for GHL CSV exports, import of GHL DND/unsubscribe lists into suppression. 93/93 tests pass.
Next: Tracie creates a private GitHub repo + Render account; deploy; create owner; import SEC file; add Hunter key.

## Update 2026-12-12
Code pushed to GitHub: traciecmo/soar-lead-gen (main). Repo was created public; recommend switching to private.
Next: Render → New → Blueprint → this repo; create owner via Shell; import SEC file; add Hunter key.
