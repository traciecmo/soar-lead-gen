# QA review — Testing & Release Readiness / Security

Reviewer: independent QA (did not write the code). Date: 2026-10-26.
Scope: `src/core/**`, `src/store/**`, `src/server/**`, `web/**`, the built `public/app.js` and `preview/infuse-prospecting.html`.

How to reproduce: `npm test` (all suites), or `node --disable-warning=ExperimentalWarning --test test/qa-review.test.js`.

- The original 50 tests all still pass.
- `test/qa-review.test.js` has 30 tests. **20 fail on purpose**: each one exposes a defect, tagged `[QA-xx]` below. The other 10 pass and document protections that were verified.
- No production code was changed.

UI checks used Playwright and Chromium against `preview/infuse-prospecting.html`:

- a crawler that clicks every button in every view and tab for each role (owner, prospector, reviewer, viewer, clientadmin), plus each modal's primary action;
- scripted end-to-end flows;
- checks at 400 px width.

## Release verdict

**Not ready for release with real data.** No cross-workspace leak or permission bypass was found. Tenant isolation and RBAC held under an IDOR sweep. But these non-negotiables are broken:

- credit caps (race);
- no double CRM push or paid call (lease);
- deleted people are never reintroduced (four separate paths);
- synthetic data never goes to a live CRM;
- recruitment never uses protected characteristics (via the column mapping).

The UI cannot work at real catalog sizes (QA-U1, QA-U2).

---

## Findings

### Critical

**QA-01 — Credit caps can be exceeded by concurrent requests (monthly and per-user daily)**

- Where: `src/core/services.js:730-751` (`requestEnrichment`). The check is in `#estimate` (`:716-721`); the reservation is inserted later (`:749`).
- Problem: the cap check and the reservation are not atomic. Two requests running at the same time both read usage before either one inserts its `reserve` entry, so both pass.
- Repro (tests `[QA-01]` and `[QA-01b]`): set the monthly cap (or the daily cap) to 2. Fire two 2-credit `requestEnrichment` calls with `Promise.all` and different idempotency keys. Both are accepted and 4 credits are reserved. Over HTTP this is two browser tabs, or a double-click with fresh keys.
- Fix: serialize reservations per workspace. Options:
  - a SQLite `BEGIN IMMEDIATE` transaction that re-sums the ledger and inserts the reserve row inside it;
  - a per-workspace mutex in the service;
  - a `usage_counters` row updated with compare-and-set, `(month, reserved)`, retried on conflict.
- Re-check the per-user daily cap the same way.

**QA-02 / QA-03 — A worker whose lease expires mid-item repeats a paid provider call or a CRM push**

- Where: `src/core/services.js:833-847`. The lease is extended once per item (`:844`), and ownership is only re-checked at the top of the loop (`:834-835`). Item records are not claimed: a `pending` or `retrying` item is simply re-run (`:839`).
- Problem: if one provider or GHL call takes longer than `LEASE_MS` (60 s), a second worker legitimately claims the job and processes the same item. GHL can take up to 3 × 20 s timeouts per item. The ledger dedupes the charge, but:
  - the provider is billed twice (Hunter bills per call);
  - a live GHL contact gets a duplicate upsert and a duplicate note.
- Repro: test `[QA-02]` gets 2 provider calls for 1 item. Test `[QA-03]` gets 2 CRM pushes for 1 prospect. In both, the stub advances the clock by 61 s inside the call and runs `runNextJob({workerId:'B'})`.
- Fix:
  - Claim each item with compare-and-set (`pending → in_progress` with `owner` and `claimedAt`), and only re-run items whose claim is older than a timeout.
  - Heartbeat the job lease during long calls, or set `LEASE_MS` well above the worst-case item time.
  - Check `update(...)` return values: the final status update (`:875`) ignores a lost lease and still releases reservations and writes audit entries.
  - For GHL, store `remoteId` before posting the note, and skip the note if one already exists for this batch.

### High

**QA-06 — A deletion request does not delete records imported after the request was logged**

- Where: `src/core/services.js:1520` computes `req.matches` once, at creation. `resolvePrivacyRequest` (`:1549-1566`) only deletes those stale matches.
- Problem: if nothing matched at creation, resolution only adds an email tombstone. That flags any current record as suppressed but never deletes it, yet the request is marked "completed, 0 deleted".
- Repro (test `[QA-06]`): log a deletion for `late.person@acme.example` (0 matches), import that person, then resolve with `DELETE` and the email. The contact still exists.
- Fix: recompute matches at resolution time, from the stored hashes plus the re-entered email. Delete everything that matches, then tombstone.

**QA-07 — Deletion leaves the person's name in research, CRM batches, jobs and job items**

- Where: the deletion path at `src/core/services.js:1547-1561` purges contacts, prospects and field history only.
- Problem: these still hold the name:
  - `research` text: "Known contacts on file: Renee Calloway (Founder & CEO)", which `getCompany` keeps showing;
  - `crm_batches.items` and `dryRun`;
  - `jobs.items[].name`;
  - `job_items.name`;
  - `privacy_requests.matches[].label`.
- Retention (`:1600`) has the same gap. It also leaves `field_history` rows, which can hold old email and phone values, for the contacts it deletes.
- Repro (test `[QA-07]`): generate research for Lone Star, sync Renee, delete Renee. Her name remains in `research`, `crm_batches`, `job_items` and `jobs`.
- Fix:
  - On deletion and retention, scrub or redact names in those collections (replace them with "deleted person"), or regenerate research.
  - Delete `field_history` for every deleted contact.
  - Store only IDs in batch and job items, and resolve names at display time.

**QA-08 — A tombstoned (deleted) person is re-imported when an ordinary suppression matches first**

- Where: `src/core/services.js:326-335`. `#suppressionHit` returns the first hit only. `:414-415` treats the record as deleted only if that first hit is a tombstone.
- Problem: if the incoming email is on the normal do-not-contact list, the person-level tombstone (`name|domain`) is never consulted. The deleted person is re-created as a suppressed record.
- Repro (test `[QA-08]`):
  1. Delete Renee.
  2. Suppress `r.calloway@lonestarlegacy.example`.
  3. Import "Renee Calloway, r.calloway@lonestarlegacy.example".
  4. Result: `skippedDeleted = 0`, and Renee is back in the catalog.
- Fix: in `#suppressionHit`, prefer tombstones. Check every pair and return a tombstone hit if any pair has one, or add a separate `#tombstoneHit` helper.

**QA-11 — Synthetic records can be pushed to a live CRM**

- Where: `src/core/services.js:1320` (`crmAllowed` is derived only from the per-field `sourceType` restrictions), `:1381` and `:1430`. The record-level `synthetic` flag (`r.synthetic`) is computed but never used for the live-CRM gate.
- Problem: after users correct each field (each corrected field becomes `user_entry`), a record still flagged `synthetic: true` passes the live-CRM check.
- Repro (test `[QA-11]`): live mode, token and location set. Correct every field of synthetic contact Dana Whitfield and her synthetic company, with the same values. `requestCrmSync` then creates a live batch for her; it should refuse.
- Fix: `crmAllowed = r.crm && rc.crm && !synthetic` (contact, company and prospect `synthetic` flags, plus any `mock_provider` or `synthetic` entry in `sources`). Enforce it in `requestCrmSync` and again in `#crmItem`.

**QA-15 — A protected attribute can be imported through the user column mapping**

- Where: `src/core/adapters/importers.js:108`. The `overrideMapping` from the client is used as-is. Prohibited headers are only reported (`prohibitedColumnsIgnored`), never excluded from the mapping.
- Repro (test `[QA-15]`): import with `overrideMapping: { qualifications: 'Gender', yearsExperience: 'Date of Birth' }`. "Female" is stored in `qualifications` and 1961 in `yearsExperience`. Both are recruitment criteria.
- Fix: validate the override server-side:
  - reject any mapping whose source header `isProhibitedField`;
  - only allow known target fields;
  - require mapping values to be actual headers.

**QA-U1 — Selecting individual rows does not enable bulk actions (UI)**

- Where: `web/app.js:298`, `:332` and `:571`. The row checkbox `onchange` mutates `S.selected` but never re-renders, so the bulk buttons keep their disabled state and the "N selected" counter never updates.
- Affected buttons: "Find decision-makers…", "Save as company prospects", "Verify emails…", "Save as prospects", "Export for GoHighLevel…", "Send to CRM…", "Add selected to list…".
- Repro (Playwright): Contact Search, choose a profile, tick Marcus Vance. "Save as prospects" stays disabled and the counter still reads "14 of 14 contacts". The same happens in Prospects & Lists for Export and Send to CRM. Only "Select all" works.
- Fix: call `render()`, or update the bulk-bar buttons and counter in place, from the row checkbox handler.

**QA-U2 — Lists are capped at 100 rows with no paging; contacts past 100 cannot be opened (UI)**

- Where:
  - `web/app.js:287` and `:321` request `pageSize: 100` and render no pager;
  - `web/app.js:462` (`drawContact`) looks up the contact in an unfiltered first page of 100.
- Repro (Playwright): import 110 contacts so the catalog has 124. The table shows 100 rows and no next-page control. Search "Kendra", then click Kendra Ross: the drawer says "Contact not found."
- The real SEC file has about 15,000 advisers, so Company Search shows only the top 100.
- Fix:
  - Add paging that uses `page` and `total`, which the API already supports.
  - Add a `getContact(ctx, ws, id)` service method (scoped and masked like `getCompany`), and use it in the drawer.

### Medium

**QA-05 — Concurrent audited actions break the audit hash chain**

- Where: `src/core/services.js:69-78`. The audit code reads the last `seq` and `hash`, then inserts, without atomicity. `audit` has no unique `(orgId, seq)` constraint (`src/store/schema.js`).
- Repro (test `[QA-05]`): three `createIcp` calls in `Promise.all`. `verifyAuditChain` returns `ok:false` with duplicate sequence numbers. The Audit tab then shows "Tamper check FAILED" when nothing was tampered with.
- Fix:
  - Add a unique index on `(orgId, seq)` and retry on duplicate.
  - Or append inside a `BEGIN IMMEDIATE` transaction, or serialize appends per org.

**QA-09 — Enrichment can reintroduce a deleted person whose provider email uses another domain**

- Where: `src/core/services.js:902` passes `company: null`, so `#upsertCandidate` derives `domain` from the person's email (`:412`). The `person|<name>|<company domain>` tombstone is never checked. `:905` then attaches the contact to the searched company.
- Repro (test `[QA-09]`): delete Renee. A provider returns "Renee Calloway, renee@lonestar-mail.example" for lonestarlegacy.example. She is re-created at Lone Star.
- Fix: pass the searched company (or at least its domain) into `#upsertCandidate`, and check person tombstones against both the company domain and the email domain.

**QA-10 — Correcting a company website to a suppressed domain does not suppress the company**

- Where: `src/core/services.js:1098-1106`. After a correction, suppression is only re-checked for contact email and phone. It is not re-checked for company `website`/`domain`, contact `linkedinUrl`, or `fullName` (person tombstones).
- Repro (test `[QA-10]`): correct Lone Star's website to the suppressed `delacroixdefense.example`. The company is still listed in Company Search and can be saved as a prospect. Export still catches it at generation time.
- Fix: after any correction, run `#suppressionHit(ws, #personPairs(...))` for contacts, or a domain check for companies. Set or clear `suppressed` accordingly, and skip silently re-adding a tombstoned person.

**QA-19 — Different firms with the same name and state are silently auto-merged; a source-confirmed SEC website is overwritten**

- Where: `src/core/services.js:350` (company key `n:<name>|<state>`) and `:384` (the first matching key wins, even when the domains differ).
- Repro (test `[QA-19]`): import "Lone Star Legacy Wealth, a-different-firm.example, TX". It is merged into the SEC firm (report `updated:1`), whose `website` becomes the other firm's site. `domain` keeps the old value, so the record contradicts itself.
- This also makes the Duplicates tab practically unreachable: the near-match keys are the same keys used for auto-merge, so the UI merge flow could not be exercised.
- Fix: never auto-merge on a name key when both records have different known domains or CRDs. Create a separate record and surface the pair in `findDuplicates`.

**QA-13 — Every phone number in the GHL CSV is corrupted**

- Where: `src/core/util.js:127-131`. `csvCell` prefixes `'` to any value starting with `+`, and `ghl.js` always writes E.164 (`+1…`).
- Repro (test `[QA-13]`): the exported `Phone` is `'+12145550101`, so GHL imports a malformed number.
- Fix: for the Phone column, emit only values matching `^\+\d{8,15}$` without the guard (they cannot be formulas). Or strip the `+` and set the country column. Keep the guard for free-text fields.

**QA-12 — The simulated CRM is shared across workspaces and reveals another tenant's pushes**

- Where: `src/server/bootstrap.js:26` creates one `SimulatedCrm` per process, keyed by email (`src/core/adapters/ghl.js:114-123`).
- Repro (test `[QA-12]`): the internal workspace pushes renee@…, then the client workspace pushes the same address. The client's prospect shows "Simulated CRM: updated", which reveals another tenant holds that contact. The map also grows unbounded and is lost on restart.
- Fix: key the simulated store by workspace (`${wsId}:${email}`), or create it per workspace and persist it in the store.

**QA-U3 — Draft chip says "Generated from verified facts"**

- Where: `web/app.js:533`.
- Problem: template drafts usually draw on provider-supplied or synthetic facts, which are not verified. This conflicts with keeping verification statuses separate.
- Fix: label it "Generated from stored facts (see sources)".

### Low

- **QA-04: unknown provider names crash instead of returning 400** (`src/core/services.js:685`). `this.providers[provider]` resolves `constructor`, `toString` and `__proto__` to Object prototype members, then throws a TypeError, which becomes a 500 with a stack trace in the log. Test `[QA-04]`. Fix: `Object.hasOwn(this.providers, provider)`.
- **QA-16: `getSettings` returns `crm.locationId` to every role** (`src/core/services.js:177`), while `listConnections` deliberately hides it from non-admins. Test `[QA-16]`. Fix: mask it for non-admins in `getSettings`.
- **QA-17: a malformed percent-encoded static path returns 500** (`src/server/app.js:158`). `decodeURIComponent` throws, so `GET /%E0%A4%A` returns 500 and logs a stack trace. Test `[QA-17]`. Fix: wrap it in try/catch and return 400.
- **QA-18: after a 413, the keep-alive connection is left half-read** (`src/server/app.js:49-56`). The next requests from that client fail with ECONNRESET (observed: 200, ECONNRESET, 200, 200). Test `[QA-18]`. Fix: send `Connection: close` with the 413 and destroy the socket after responding, or drain the body. Also check `Content-Length` up front.
- **QA-14: the `Fit Score` CSV column is always blank** (`src/core/adapters/ghl.js:41`). It reads `prospect.fit`, but the field is `fitSnapshot`. Test `[QA-14]`.
- **The `/api/users` endpoint does password hashing before the authorization check** (`src/server/app.js`, `/api/users`). It runs `hashPassword(temp)` (scrypt) before `createUser` checks owner rights, so any logged-in member can force scrypt work. There is also no attempt limit on `/api/password`, which lets someone with a stolen session guess the current password. Fix: check `orgRole === 'owner'` first, and throttle `/api/password` like login.
- **Bulk-action buttons disabled for an empty selection give no reason** (`web/app.js:291`, `:292`, `:325`, `:566`, `:567`). They have no `title` or hint (the crawler flagged 5 per role). Add "Select rows first".
- **`confirmModal` swallows errors** (`web/app.js:545`): `catch {}` means a failed "Remove prospect" or "Run retention" shows nothing. Use `act()`.
- **An approval-threshold request can be split** into several requests under the threshold (each up to 25 credits by default) to avoid admin approval. Only the daily and monthly caps limit this. Consider a per-user rolling threshold.
- **Synthetic rows in the GHL CSV carry no `synthetic` tag.** Only the manifest and the UI warn about them. Add a `synthetic-demo` tag to the Tags column so a CSV imported into a real GHL is easy to identify and purge.
- **A user-uploaded "SEC" file is trusted as authoritative** (`src/core/services.js:480`). Any prospector can upload a CSV with SEC headers, and every value becomes "Source-confirmed", the strongest label. No attestation is required for this kind. Consider requiring an attestation, or validating the source and file date.
- **Email verification overwrites `fields.email.status`** (`src/core/services.js:928`). An "unknown" verify result downgrades a user's source-confirmed correction. Keep deliverability in `checks` and derive the displayed status, rather than replacing provenance status.

---

## Verified as working (tests passing, or checked by hand or with Playwright)

**Tenant isolation and IDOR.** A client-workspace admin who passes internal IDs gets 404 or 400 on every one of these, and nothing is modified:

- jobs: approve, cancel, get;
- exports: approve, download, preview by list;
- CRM batches: approve;
- lists: list-filter, delete;
- ICPs: update, archive, search by ICP, save with ICP;
- tasks, drafts and saved searches;
- suppression removal and privacy-request resolution;
- prospect qualify, approve and delete;
- merge;
- calling with another workspace's ID.

None of the client workspace's list endpoints contain internal IDs, names, domains or members. This covers jobs, exports, batches, lists, tasks, suppressions, privacy requests, audit, datasets, duplicates, usage and members (protection test "IDOR sweep").

**Viewer masking.** Email and phone are masked across search, the prospect view (fields and change history), the prospect list, the company drawer, jobs and job results, overview, batches, exports and duplicates. The viewer gets 403 on suppressions, privacy requests, audit, usage, estimates and export preview. In the UI, the viewer's drawers show only "Close".

**No secrets leak.**

- Service responses contain no password hashes, credential ciphertext or plaintext keys.
- HTTP logs contain no API key.
- `public/app.js` and the preview HTML contain no keys or tokens. A grep for key, secret, password, token and Bearer patterns found only code identifiers.
- A fresh build in a scratch copy matched the committed bundles except for minifier identifier names.

**Credits.**

- Typed confirmation must equal the recomputed estimate. Empty, null, wrong, or string values are refused, and nothing is reserved.
- A failed provider call is never charged.
- Cancelling a running job stops it after the current item and releases the reservation.
- Existing tests cover idempotency keys, the provider key + admin approval + server flag gate, and the run-time re-check.

**Suppression.**

- A suppression added after CRM approval is enforced at push time: nothing is pushed.
- Drafts are refused for suppressed records.
- A merge carries suppression to the kept record.
- Correcting an email to a tombstoned address re-suppresses the record.

**CRM.**

- Simulated sync never sets stage `in_crm`, is labeled "SIMULATED" in activity, and shows "Simulated CRM: created" in the UI.
- Live mode cannot be configured unless `FI_ALLOW_LIVE_CRM` is set.
- The existing test covers token, location, second-person approval and the `SYNC n` typed confirmation.

**Export.**

- Formula injection is neutralized for `=` and `@` in text fields.
- Unapproved and suppressed rows are excluded at preview and at generation time.

**HTTP.**

- Path traversal is blocked (`..%2f`, `%2e%2e`, `..%5c`, and double-encoded variants).
- Internal methods (`audit`, `runNextJob`, `runAllJobs`, `bootstrapOrg`, `constructor`, `__proto__`) cannot be called over RPC.
- Oversized bodies are refused with 413.
- A viewer gets 404 for another workspace over HTTP.
- Existing tests cover CSRF, origin checks, HttpOnly SameSite cookies, generic login errors, lockout after 5 failures, and security headers.

**UI (Playwright, all 5 roles).**

- The crawler clicked every main-area button and every modal's primary action in all 11 views and all 6 Data Settings tabs. There were **0 page errors and 0 uncaught exceptions**. All error toasts were expected validation messages.
- These flows work end to end:
  1. search with a profile;
  2. enrich through the cost modal (typed credits, then the job, then the Results modal);
  3. select-all and save prospects;
  4. qualify, then reviewer approval;
  5. correct a field;
  6. add a task, a note, an introduction draft (labeled "Draft only"), and a new list, and add a prospect to the list;
  7. export: request, reviewer approval, then View CSV as the prospector;
  8. CRM batch: request, then the reviewer's Review… and Approve (simulated);
  9. add a suppression;
  10. a deletion privacy request: resolve with DELETE (1 deleted);
  11. switch pipeline tabs, mark a task done, change a member's role.
- At 400 px, no view, drawer or modal overflows the page horizontally. The kanban and tables scroll inside their own containers.
- Not exercisable in the UI: merging duplicates (see QA-19). Bulk actions only work through "Select all" (QA-U1).

---

## Resolution (lead engineer, 2026-10-26)

All 20 failing QA tests now pass, unmodified. The suite is 87 tests and all of them pass: 50 original, 30 from QA, and 7 new governance tests.

| ID | Fix |
|---|---|
| QA-01 | Cap check and credit reservation run inside one per-workspace critical section (`#lock`); job approval uses the same lock. One web process per database is documented in SETUP.md. |
| QA-02/03 | The job lease and the item claim (10 min each) now outlast the slowest possible item. Items are claimed with compare-and-set (`in_progress`, owner, claimedAt). A worker that finds a fresh claim by someone else stops. A CRM item already pushed in the same batch is skipped. The final status update checks lease ownership before releasing credits or auditing. |
| QA-04 | Provider names are checked with `Object.hasOwn`, so unknown names return 400. |
| QA-05 | Audit appends are serialized per organization. A unique `(orgId, seq)` index (migration 3) plus retry handles other processes. |
| QA-06 | Matches are recomputed at resolution from salted fingerprints. A re-entered email must match the request. |
| QA-07 | `#purgeContact` scrubs names from jobs, job items, CRM batches and privacy-request matches, deletes research that names the person, and deletes field history. Retention uses the same path. |
| QA-08 | `#suppressionHit` checks every identifier and prefers a deletion record. |
| QA-09 | Enrichment passes the searched company's domain. Person fingerprints are produced for both the company domain and the email domain. |
| QA-10 | Every correction re-evaluates suppression and deletion records for the record (and for a company's contacts), both setting and clearing the flag. |
| QA-11 | `crmAllowed` requires that no `synthetic` flag and no synthetic or mock source exists on the contact, company or prospect. Synthetic rows are also tagged `synthetic-demo` in CSV exports. |
| QA-12 | The simulated CRM is keyed per workspace. |
| QA-13 | The formula guard leaves E.164 phone numbers and plain numbers intact. |
| QA-14 | Fit Score reads `fitSnapshot.score`. |
| QA-15 | User column mappings are validated: known target fields only, real headers only, and sensitive columns are dropped and reported. |
| QA-16 | Non-admins see only `set` or blank for the CRM location ID in `getSettings`. |
| QA-17 | Malformed percent-encoding returns 400 (static paths and cookies). |
| QA-18 | `Content-Length` is checked up front. A 413 sends `Connection: close` and closes the socket. |
| QA-19 | A name and state match is never merged when the websites or CRDs differ. The new firm is kept separate and appears under Duplicates. |
| QA-U1 | Bulk controls declare their needs (`data-sel`) and update in place on every checkbox change. Disabled controls explain why ("Select rows first" or "Choose a profile first"). |
| QA-U2 | Server-side paging (50 per page) is in Company and Contact Search, and client-side paging in Prospects. The new `getContact` service method is scoped and masked, and the contact drawer uses it. |
| QA-U3 | The chip now reads "Generated from stored facts (see sources)". |
| Lows | `/api/users` checks the owner before hashing. `/api/password` is throttled like login. Approval is required once a user's daily total passes the threshold, which blocks splitting. Real SEC uploads require an attestation. Deliverability checks are kept separate from provenance status, and the newer one is displayed. `confirmModal` errors were already surfaced by `call()` toasts. |

Also added from the privacy research:
- per-organization salted suppression fingerprints;
- a CAN-SPAM footer in drafts (postal address and opt-out line);
- drafting blocked for non-US firms pending counsel;
- a 1,000-row export cap;
- a warning on recruitment notes that mention personal characteristics.
