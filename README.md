# SOAR Lead Gen

Prospecting and contact intelligence for Fractional Impact, built as an standalone Fractional Impact tool. It is multi-workspace and role-based, and every fact carries its source, date and verification status.

The workflow runs: profile → search authorized data → review → enrich (cost shown, confirmed) → see provenance and verification → qualify → reviewer approval → GoHighLevel CSV or CRM sync.

- `npm install && npm run build:preview && npm run seed && npm start`: local server with synthetic data.
- `npm test`: 93 tests covering isolation, roles, suppression and deletion, credits, jobs, export, CRM, HTTP security and governance.
- `preview/soar-lead-gen.html`: a self-contained preview that runs the real service layer in the browser on synthetic data.

Docs: [DEPLOY ON RENDER](docs/DEPLOY-RENDER.md) · [SETUP](docs/SETUP.md) · [INTEGRATIONS](docs/INTEGRATIONS.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [QA-REVIEW](docs/QA-REVIEW.md) · research in `research/`.

Never in this version: sending email, dialing, texting, sequences, scraping, guessed contact details, protected-trait criteria.
