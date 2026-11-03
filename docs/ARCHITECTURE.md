# Architecture, data model and permissions

## Shape
```
browser (web/app.js) ──HTTP JSON (session cookie + CSRF)──▶ src/server/app.js ──▶ src/core/services.js (Platform)
                                                                              ├─ src/store/sqlite.js  (node:sqlite, migrations)
preview (same web/app.js) ──in-memory──────────────────────────────────────────┤  src/store/memory.js (tests + preview)
                                                                              ├─ adapters: importers (SEC, CSV), providers (Mock, Hunter), ghl (CSV, API, Simulated)
background worker (src/server/worker.js or inline) ──▶ Platform.runNextJob() ──┘
```
- **One service layer** (`Platform`) holds every rule: authentication context in, authorization, tenant scoping, validation, provenance, suppression, cost controls, approvals, audit. The HTTP layer only establishes identity, CSRF and headers, and exposes a whitelisted set of methods. The browser preview runs the same `Platform` on an in-memory store, so the preview behaves like production.
- **No framework, one dependency** (esbuild, build-time only). Node 22 built-in SQLite. That keeps the attack surface and hosting cost minimal and makes the module easy to merge into SOAR Lead Gen later.

## Tenancy
Organization → workspaces (internal or client) → memberships (user × workspace × role). Every record carries `workspaceId`. Every service call goes through `#access(ctx, workspaceId, permission)`, which returns 404 (not 403) for workspaces outside the caller's membership so other clients' workspaces can't be discovered. Every record lookup checks `record.workspaceId === workspaceId`. Credentials are encrypted with AES-256-GCM using the workspace and provider as authenticated data, so a ciphertext copied between workspaces will not decrypt. Suppressions are per workspace, with an optional organization-wide list that only the organization owner can read in clear.

## Roles
| Permission | admin | prospector | reviewer | viewer |
|---|:-:|:-:|:-:|:-:|
| Read workspace | ✓ | ✓ | ✓ | ✓ (contact details masked) |
| Profiles, imports, saved searches, lists, drafts | ✓ | ✓ | | |
| Request enrichment (within caps) | ✓ | ✓ | | |
| Approve enrichment over threshold | ✓ | | | |
| Save, qualify, correct, merge prospects | ✓ | ✓ | correct only | |
| Approve prospects, exports, CRM batches | ✓ | | ✓ | |
| Notes and tasks | ✓ | ✓ | ✓ | |
| Credentials, CRM config, settings, members | ✓ | | | |
| Privacy requests, retention, audit log | ✓ | | | |
The organization owner is admin in every workspace and is the only one who creates workspaces, users and org-wide suppressions. Separation of duties: a non-admin can't approve their own export or their own live CRM batch.

## Data model (collections)
| Collection | Key fields |
|---|---|
| orgs, workspaces, users, memberships, sessions, login_attempts | identity and access |
| settings | caps, approval threshold, freshness window, retention, provider approval, export fields, CRM mode/location |
| connections | provider, encrypted secret, fingerprint (never returned) |
| icps | track (`client`/`recruit`), criteria, exclusions |
| datasets | source type, license text, file, attestation, header mapping, import report |
| companies | `dedupeKey` (domain → CRD → name+state) + `altKeys`, `fields{}`, `sources[]`, `suppressed`, `enrichments[]` |
| contacts | `companyId`, `dedupeKey` (email → LinkedIn → name+domain) + `altKeys`, `fields{}`, `suppressed` |
| prospects | track, icp, contact/company, owner, qualification (new → qualified → approved / rejected), stage, fit snapshot, next step, CRM result |
| lists, saved_searches, notes, tasks, activities, drafts, research | workflow |
| field_history | every value change with old/new/source, including corrections and kept corrections |
| suppressions | `scopeKey` (workspace or org), `hash` of normalized value, kind, type (`suppression` or `tombstone`), masked hint |
| privacy_requests | type, hashed subject identifiers, matches, due date, result |
| jobs, job_items, ledger | background work, per-item idempotency, credit reserve/charge/release |
| exports, crm_batches | approvals and manifests |
| audit | append-only (DB triggers), SHA-256 hash chain per organization, no personal values |

**Field provenance.** Every fact is stored as `{ value, sourceType, sourceLabel, sourceUrl, datasetId, retrievedAt, status, checks[], locked }`. Company facts and person facts live on different records and are shown separately. Verification `status` is one of: provider_supplied, source_confirmed, deliverable, catch_all, invalid, unknown. `stale` is computed at read time from the workspace freshness window. A user correction sets `locked`, so later imports and enrichment record the conflicting value in history but never overwrite it.

## Key flows
- **Import:** parse → map headers via alias table → reject/flag (personal mailboxes, sensitive columns, non-US) → check tombstones → upsert by any matching key → flag suppressed → report counts. Nothing is silently dropped or re-added.
- **Enrichment:** estimate (eligible vs skipped with reasons, max credits, caps including outstanding reservations, provider status) → typed confirmation → job + credit reservation (idempotency key) → optional admin approval → worker claims with a compare-and-set lease → each item runs once (`job_items` unique per job+item), each charge is unique per job+item → retryable errors back off exponentially (max 3 attempts), others fail without charge → unused reservation released.
- **Qualification:** fit = matched weight ÷ weight of criteria that had data; coverage shown separately; exclusions zero the score; missing facts are "missing", never "no match". Labeled "not a prediction of interest or purchase".
- **Export / CRM:** approved + not suppressed + license allows + field allowlist → request → second-person approval (unless admin) → regenerate with re-checks → CSV with formula-injection protection + SHA-256 manifest; CRM batches add live-mode gates (server flag, token, location unchanged since request, different approver, typed `SYNC n`) and per-record remote DND check.
- **Deletion request:** matches by email or name+domain → typed `DELETE` → purge contact, prospects, notes, drafts, tasks, history → write tombstones (email, phone, LinkedIn, name+domain) so imports and enrichment can't re-add the person.
