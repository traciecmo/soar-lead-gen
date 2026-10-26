# 03 — CRM Integrations & Pipeline Ops (InfuseOS Prospecting)

Researched 2026-10-26 against current official docs. Legend:
- **[C] CONFIRMED** = read on an official vendor page cited inline (fetched 2026-10-26).
- **[A] ASSUMED** = inferred, from third-party sources, or not verifiable in this pass. Verify before build.
- Quotes are kept under 15 words.

Context: Fractional Impact runs a **GoHighLevel AGENCY account**. Target for writes is **one sub-account (Fractional Impact's own location)**. Client sub-accounts must never be touched.

---

## 0. TL;DR decisions

1. **MVP = CSV export** in a GHL-importable column spec (Section 5). No API credentials needed and lowest risk.
2. **Phase 2 = GHL adapter** behind a human approval gate. It uses a **sub-account-level Private Integration Token (PIT)** created *inside Fractional Impact's own location*, with least-privilege scopes. That keeps it blast-radius-limited to one location. Do **not** use an agency-level token or agency OAuth for this.
3. Header: `Version: v3` is what current docs list. Older version pages list `2021-07-28` (Section 1.2).
4. Write path: `GET /contacts/search/duplicate` → `POST /contacts/upsert` → optional `POST /contacts/{id}/notes` → optional `POST /opportunities/`.
5. Rate limits: 100 requests / 10 s burst and 200,000 / day per app per location. Read the `X-RateLimit-*` headers.
6. Agency specifics (agency vs location tokens, OAuth `/oauth/locationToken` exchange vs sub-account PIT, plan tiers, which sub-account FI prospects live in) are in **§3A**. Prospects go in FI's own sub-account; never a client location.

---

## 1. GoHighLevel (HighLevel) API v2

### 1.1 Authentication

**API v1 status [C]:** "V1 APIs has reached end-of-support as on 31-December-2025". Existing v1 keys may run, but get no support. Source: https://help.gohighlevel.com/support/solutions/articles/48001060529-highlevel-api-documentation
- [A] A third-party summary of a HighLevel account notice says v1 "will be shut down on November 30, 2026" (https://www.ghlscaleup.com/blog/highlevel-api-v1-deprecation). Not on an official page I could read. Regardless, **do not build on v1**.
- The PIT doc says the older API Keys (v1.0) have reached end-of-life [C]: https://marketplace.gohighlevel.com/docs/Authorization/PrivateIntegrationsToken.md

**Plans [C/A]:**
- [C] "Basic API access is included with our Starter and Unlimited plans". Agency Pro adds "advanced" access, including OAuth 2.0 endpoints and Agency API keys. Source: help article 48001060529 (above).
- [A] Prices: Starter $97/mo, Unlimited $297/mo, Agency Pro $497/mo. These come from third-party pricing roundups (e.g., https://www.apexure.com/blog/gohighlevel-pricing, dated 2026-09-04), not an official price page. Confirm in-app under agency billing.
- [A] Whether PITs require a specific plan is **not stated** in official docs read. Assumption: PITs work on any plan with API access. Verify that Fractional Impact's agency plan shows **Settings → Private Integrations** at the sub-account level.

#### Option A — Private Integration Tokens (PIT) — RECOMMENDED for our single-location use
[C] Source: https://marketplace.gohighlevel.com/docs/Authorization/PrivateIntegrationsToken.md and https://help.gohighlevel.com/support/solutions/articles/155000003054-private-integrations-everything-you-need-to-know
- Static tokens that use API v2.0. Available at **both Agency and Sub-Account level**.
- Up to **20 PITs** per agency and per sub-account.
- Created with "Create new Integration" → name/description → **select scopes** → copy token. The token is shown once and cannot be retrieved later.
- Scopes are editable after creation, and editing them does not change the token.
- Agency admins can create PITs by default. The owner can restrict this per admin under Settings → Team → Roles & Permissions, separately for agency-level and sub-account-level integrations.
- If the menu is missing, it may need enabling in **Labs**.
- No auto-expiry. Rotate every **90 days** (recommended). "Rotate and expire later" keeps both tokens valid for **7 days**. "Rotate and expire now" is for a compromised token.
- Usage: `Authorization: Bearer <PIT>`.
- Endpoint pages state they accept "Sub-Account OAuth access token or Private Integration Token" [C] (e.g., upsert, duplicate search, add tags, custom fields).
- [A] Docs do not explicitly say whether an **agency-level PIT** can call sub-account endpoints for any location. Because that is unverified and would widen blast radius anyway, we **do not use an agency PIT**.

#### Option B — OAuth 2.0 Marketplace app
[C] Sources: https://marketplace.gohighlevel.com/docs/Authorization/OAuth2.0/, https://marketplace.gohighlevel.com/docs/oauth/Faqs, https://marketplace.gohighlevel.com/docs/Authorization/TargetUserSubAccount
- Authorization Code grant. Token endpoint: `POST https://services.leadconnectorhq.com/oauth/token`.
- `user_type`: **Company** (agency-level) vs **Location** (sub-account-level).
- Access token lifetime is about **24 h** (`expires_in` 86399). Refresh tokens are valid for **1 year** if unused and are **single-use**: each refresh returns a new pair, and the old refresh token dies. Persist both tokens atomically.
- **Agency → location token exchange [C]:**
  - Current (v3) docs: `POST /oauth/location-token`, `Content-Type: application/x-www-form-urlencoded`, body `companyId` + `locationId`, header `Version: v3`. Source: https://marketplace.gohighlevel.com/docs/ghl/oauth/get-location-access-token/index.html
  - 2021-07-28 docs: `POST /oauth/locationToken` (same body). Source: https://marketplace.gohighlevel.com/docs/2021-07-28/ghl/oauth/get-location-access-token
  - Both path spellings appear in official docs; test both against our token. [A] Treat `/oauth/locationToken` as the long-standing spelling.
  - Requires agency (Company) token with scope **`oauth.write`** (Agency access type). Source: https://marketplace.gohighlevel.com/docs/Authorization/Scopes
  - Response includes `access_token`, `expires_in`, `scope`, `locationId`, `refresh_token`.
- Install targeting [C]: with "Agency Only" install, agency admin installs → Company token, `isBulkInstallation: true` → exchange per location. With "Everyone", a sub-account user install yields a Location token directly. The `INSTALL` webhook carries the `locationId`.
- Scopes can only be changed while the app is in **draft** [C] (Webhook guide).
- **Why not for MVP:** a Company token + `oauth.write` can mint tokens for **any** sub-account in the agency. That is excessive for writing into one location. Use OAuth only if we later need webhooks (Section 1.8) or multi-location (client) sync. In that case, install the app **from inside Fractional Impact's sub-account** (Location token directly), not via agency bulk install.

### 1.2 Base URL and headers
- Base URL [C]: `https://services.leadconnectorhq.com`
- `Authorization: Bearer <token>` [C]
- `Content-Type: application/json`, `Accept: application/json` [C]
- **`Version`** header (required) [C]:
  - Current docs (https://marketplace.gohighlevel.com/docs/Versioning) say the version is set "per-request using the `Version` request header". They name **`v3`** as current, `v4` as upcoming, and list date versions `2023-02-21`, `2021-07-28`, `2021-04-15`.
  - Current endpoint pages (upsert, duplicate search, custom fields, tags) list **`Version: v3`** as the only option.
  - The PIT doc examples and all 2021-07-28 pages use **`Version: 2021-07-28`**. Those pages say "no longer actively maintained".
  - Retired versions will "no longer be accepted". No retirement dates are published (supported-versions table empty).
  - **Decision [A]:** make Version a config value, default `v3`. Integration-test once with v3; fall back to `2021-07-28` if v3 is rejected for an endpoint.

### 1.3 Contacts endpoints
All endpoints take a Sub-Account token or PIT.

| Purpose | Method + path | Scope | Status |
|---|---|---|---|
| Upsert | `POST /contacts/upsert` | `contacts.write` | [C] https://marketplace.gohighlevel.com/docs/ghl/contacts/upsert-contact.md |
| Duplicate lookup | `GET /contacts/search/duplicate?locationId=&email=&number=` (URL-encode `+`, `@`) | `contacts.readonly` | [C] https://marketplace.gohighlevel.com/docs/ghl/contacts/get-duplicate-contact.md |
| Create | `POST /contacts/` | `contacts.write` | [A] path from API convention; page not fetchable this pass |
| Update | `PUT /contacts/{contactId}` | `contacts.write` | [A] same |
| Add tags | `POST /contacts/{contactId}/tags` body `{"tags":[...]}` | `contacts.write` | [C] https://marketplace.gohighlevel.com/docs/ghl/contacts/add-tags.md |
| Remove tags | `DELETE /contacts/{contactId}/tags` | `contacts.write` | [A] |
| Notes | `POST /contacts/:contactId/notes` (also `PUT`/`DELETE .../notes/:id`) | `contacts.write` | [C] Scopes page https://marketplace.gohighlevel.com/docs/Authorization/Scopes |
| Tasks | `POST /contacts/:contactId/tasks`; `PUT .../tasks/:taskId`; `PUT .../tasks/:taskId/completed` | `contacts.write` | [C] Scopes page |
| Custom fields — create | `POST /locations/{locationId}/customFields` | `locations/customFields.write` | [C] https://marketplace.gohighlevel.com/docs/ghl/locations/create-custom-field.md |
| Custom fields — get one | `GET /locations/{locationId}/customFields/{id or fieldKey}` | none listed | [C] https://marketplace.gohighlevel.com/docs/ghl/locations/get-custom-field.md |
| Custom fields — list | `GET /locations/{locationId}/customFields?model=contact` | `locations/customFields.readonly` | [A] |

**Upsert body (confirmed fields) [C]:**
- Identity: `locationId` (required), `firstName`, `lastName`, `name`, `email`, `phone`.
- Address and company: `address1`, `city`, `state`, `postalCode`, `country` (ISO alpha-2), `website`, `timezone`, `companyName`.
- Other: `source` (free text), `assignedTo` (user ID).
- `tags[]`: note that it "will overwrite all current tags". Use Add Tags for incremental changes.
- `customFields[]`: `{ "id" | "key": "...", "fieldValue": ... }`. Arrays for checkbox/multi-select; `field_value` is deprecated.
- `dnd` (bool).
- `dndSettings`: `{ call|email|sms|whatsApp|gmb|fb: { status: active|inactive|permanent, message?, code? } }`.
- `inboundDndSettings.all.status`.
- `createNewIfDuplicateAllowed` (default false).
- Response: `{ new: bool, contact: {...}, traceId }`. Errors: 400 / 401 / 422.

**Custom fields [C]:**
- dataTypes: TEXT, LARGE_TEXT, NUMERICAL, PHONE, MONETORY, CHECKBOX, SINGLE_OPTIONS, MULTIPLE_OPTIONS, FLOAT, DATE, RADIO, and others. URL and DATE_TIME are Labs-only.
- `model` is `contact` | `opportunity`.
- `fieldKey` is server-assigned, shaped `contact.<name>` (example `contact.pincode`). [A] The exact slug rule is undocumented, so always read back `id`/`fieldKey` after creation and store the mapping.

**Source field:** `source` is free text [C]. We set `"InfuseOS Prospecting"`.

### 1.4 Duplicate handling
- **Location setting** [C] (https://help.gohighlevel.com/support/solutions/articles/48001181714-allow-duplicate-contacts-contact-deduplication-preferences-):
  - Lives at Settings → Business Profile → Contact Duplication Preferences.
  - "Allow Duplicate Contact" on/off.
  - "Find Existing Contacts Based On": Email (default) or Phone, plus an optional secondary field. The primary field is checked first; the secondary only if the primary finds no match.
- **Upsert** [C]:
  - Matching follows that setting.
  - If email matches contact A and phone matches contact B, the API updates the contact matching the **first** field in the configured sequence and ignores the other.
  - `createNewIfDuplicateAllowed: true` forces a create only when the location allows duplicates.
- **Duplicate search** [C]: when duplicates are disallowed, it uses the configured unique identifier. When they are allowed, it checks email first, then phone.
- **CSV import** [C]: the setting "doesn't apply" to CSV. Imports merge by Contact ID → Email → Phone, and CSV uploads can't create duplicates (help article 48001181714 and https://help.gohighlevel.com/support/solutions/articles/155000004432-importing-contacts).

### 1.5 Opportunities and pipelines
- Create [C]: `POST /opportunities/`. Required: `pipelineId`, `locationId`, `name`, `status` (open|won|lost|abandoned), `contactId`. Optional: `pipelineStageId`, `monetaryValue`, `assignedTo`, `customFields`, forecast fields. Source: https://marketplace.gohighlevel.com/docs/2021-07-28/ghl/opportunities/create-opportunity. That page marks the endpoint "deprecated" in 2021-07-28; [A] re-check the v3 page for a renamed path.
- Upsert opportunity exists [C] (https://marketplace.gohighlevel.com/docs/2021-07-28/ghl/opportunities/upsert-opportunity). Fields not fetched [A].
- Pipelines [C]: Get/Create/Get one/Update/Delete pipeline endpoints exist (https://marketplace.gohighlevel.com/docs/2021-07-28/ghl/opportunities/pipelines). [A] List path is `GET /opportunities/pipelines?locationId=`. Pipeline **Delete removes all its opportunities** — never call it.
- Scopes [C]: `opportunities.readonly` / `opportunities.write` (Sub-Account).

### 1.6 Rate limits [C]
Sources: https://marketplace.gohighlevel.com/docs/other/rate-limits.md and https://marketplace.gohighlevel.com/docs/oauth/Faqs
- **Burst:** 100 requests / 10 seconds per Marketplace app per resource (Location or Company).
- **Daily:** 200,000 requests / day per app per resource.
- Each install gets its own budget.
- Response headers: `X-RateLimit-Limit-Daily`, `X-RateLimit-Daily-Remaining`, `X-RateLimit-Interval-Milliseconds`, `X-RateLimit-Max`, `X-RateLimit-Remaining`.
- [A] Docs describe limits for OAuth apps. We assume PITs get equivalent per-location limits. Rely on headers either way.

### 1.7 Errors and retry
- [C] Documented upsert errors: 400, 401, 422. The OAuth FAQ says to refresh on expired token, persist new tokens, and retry.
- [A] Standard handling (not found in an official GHL page this pass):
  - **429** → back off until `X-RateLimit-Remaining` resets (interval from `X-RateLimit-Interval-Milliseconds`), exponential backoff with jitter, max 5 tries.
  - **5xx / network** → retry with backoff (upsert is idempotent by email/phone match).
  - **400/422** → no retry; mark record `sync_failed` with the error body for human review.
  - **401** → with OAuth, refresh once then retry. With a PIT, halt the batch and alert (token revoked or rotated).
  - **403** → scope or location mismatch; halt.

### 1.8 Webhooks and DND read-back
- [C] `ContactDndUpdate` fires on changes to `dnd`, `dndSettings`, or `inboundDndSettings`. The payload includes `id`, `email`, `phone`, `dnd` (absent means "treat it as false") and per-channel `dndSettings` (SMS, Email, GMB, FB, WhatsApp, Call). Source: https://marketplace.gohighlevel.com/docs/2023-02-21/webhook/ContactDndUpdate. A `ContactUpdate` event also exists: https://marketplace.gohighlevel.com/docs/webhook/ContactUpdate
- [C] Webhooks are configured **in a Marketplace OAuth app** (advanced settings → events + URL). The guide does not mention PITs. Source: https://marketplace.gohighlevel.com/docs/webhook/WebhookIntegrationGuide
- [C] Signature: `X-GHL-Signature` (Ed25519) is current. Legacy `X-WH-Signature` (RSA-SHA256) was deprecated Sept 1, 2026. Up to **12 retries** with exponential backoff and jitter on non-2xx responses.
- **DND is readable** [C]: the upsert/contact objects return `dnd` and `dndSettings`, and duplicate search returns the contact.
- **Implication:** with PIT-only (MVP Phase 2), do DND read-back by **polling**: before each push, run duplicate search and read `dnd`/`dndSettings`. Optionally run a nightly reconcile of synced contacts. [A] An alternative is a GHL **Workflow** in the sub-account ("DND changed" trigger → outbound webhook action to our endpoint), which needs no Marketplace app. Webhooks proper require a Marketplace app (Phase 3).

### 1.9 Data-use restrictions (HighLevel Terms)
Source [C]: https://www.gohighlevel.com/terms-of-service
- The platform is for "lawful purposes" only. The customer is responsible for compliance with all applicable laws.
- API use: you must have "obtained all necessary rights and consents to transmit your data". Don't use the APIs in an "excessive or abusive" manner.
- Third-party services: you must have the appropriate consents for importing any data.
- Telecom: TCPA, CAN-SPAM, and do-not-call laws are explicitly listed. You may "not use the Platform to contact any individual who has not provided" consent. The customer is "solely responsible" for consent records.
- Code of Conduct: no spam ("unlawful advertising or promotional material"). No robots/spiders to access the Platform.
- [A] No explicit clause on purchased or scraped lists was found in the readable text; Section 3 "Prohibited Uses" was not fully read.
- **Product implications:**
  1. Store provenance and lawful basis per prospect, and push it into a custom field.
  2. Never auto-enroll imported prospects into SMS/call workflows.
  3. Default `dndSettings.sms` and `dndSettings.call` to **active** for cold B2B prospects (no prior express consent). Email outreach only, CAN-SPAM-compliant, with suppression honored.
  4. Human approval before any write.

---

## 2. HubSpot (alternative)
- **Auth [C]** (https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/overview):
  - **Static auth** is for a single account (`type: static`, `distribution: private`).
  - **OAuth** is required for multi-account distribution. Private distribution allows ≤10 installs.
  - Legacy **private apps** (static access token; https://developers.hubspot.com/docs/api/private-apps) still have rate-limit rows in the usage guidelines.
  - [A] Prefer a static-auth app for a single client portal.
- **Batch upsert [C]** (https://developers.hubspot.com/docs/api-reference/crm-contacts-v3/guide):
  - `POST /crm/v3/objects/contacts/batch/upsert` with `idProperty: "email"` (or a custom unique property). Limit "100 records at a time".
  - "Partial upserts are not supported when using `email` as the `idProperty`".
  - Companies: `POST /crm/v3/objects/companies/batch/upsert`, scope `crm.objects.companies.write` [C] (https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/companies/batch/upsert-companies.md).
  - [A] `domain` is **not** a unique property by default, so it can't serve as `idProperty`. Create a custom unique property (e.g., `infuse_company_key`) or search by domain first.
- **Associations [C]:** pass `associations[]` on create with `to.id` and `types[{associationCategory: "HUBSPOT_DEFINED", associationTypeId}]` (contact→company 279 per example). For batch, use the Associations v4 batch API [A].
- **Rate limits [C]** (https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines.md), for privately distributed apps:

  | Tier | Per 10 s (per app) | Per day (per account) |
  |---|---|---|
  | Free and Starter | 100 | 250,000 |
  | Professional | 190 | 625,000 |
  | Enterprise | 190 | 1,000,000 |
  | API limit increase | 250 | +1M each |

  - Marketplace OAuth apps get 110 / 10 s per installing account.
  - A 429 includes `policyName`. Use the `X-HubSpot-RateLimit-*` headers. Keep errors under 5% of daily requests. The Search API has separate limits and no rate-limit headers.
- **Marketing-contact billing [C]** (https://knowledge.hubspot.com/account/understand-marketing-contacts-billing):
  - Only marketing contacts are billed. Imports and automations can set contacts as marketing.
  - Exceeding the tier by one auto-upgrades the tier, and "HubSpot doesn't downgrade contact tiers mid-term".
  - **Implication:** push prospects as **non-marketing** (`hs_marketing_contact_status=false` [A] property name), and set a marketing-contact maximum in the portal.

## 3. Salesforce (Everhart-style clients)
Auth is OAuth 2.0 via a Connected App (or the newer External Client App) [A]. For server-to-server use, the JWT bearer or client-credentials flow against a dedicated integration user with a minimal permission set [A].

Upsert uses an **External ID** field: `PATCH /services/data/vXX.X/sobjects/{Object}/{ExternalIdField}/{value}` [C]. It creates the record if none matches and updates it if exactly one matches. Multiple matches return **300** and nothing is written. The body must not include `Id` or the external-ID field. Source: https://developer.salesforce.com/docs/atlas.en-us.238.0.api_rest.meta/api/resources_sobject_upsert_patch.htm

We'd create `InfuseOS_Prospect_Id__c` (External ID, unique) on Lead/Contact, and use Composite/Bulk API 2.0 for volume [A]. For Everhart, coordinate with compliance (Steven) before any write.

---

## 3A. Agency-account specifics (Fractional Impact = GHL AGENCY account)

### 3A.1 Agency-level vs location-level tokens (for an agency owner)

| | Agency-level (Company) | Location-level (Sub-Account) |
|---|---|---|
| What it acts on | Agency functions, e.g. creating sub-accounts [C] | One sub-account's data: contacts, opportunities, custom fields [C] |
| How obtained | OAuth app installed by agency admin/owner → `user_type: Company` (bulk install, `isBulkInstallation: true`) [C]; or an agency-level PIT made in Agency Settings → Private Integrations [C] | OAuth: exchange a Company token via `/oauth/locationToken` [C], or a sub-account user installs the app (Location token directly) [C]; or a PIT created inside the sub-account [C] |
| Scope types | Agency scopes, e.g. `oauth.write`, `oauth.readonly`, `locations.readonly` [C] | Sub-Account scopes, e.g. `contacts.write`, `opportunities.write` [C] |
| Can call contact/opportunity endpoints? | Not directly. Endpoint pages accept "Sub-Account OAuth access token or Private Integration Token" [C]; an agency OAuth token must be exchanged first [C]. Whether an agency PIT can call them for any location is not documented [A] | Yes, for its own location |
| Risk | High: with `oauth.write` it can mint tokens for every client sub-account | Low: limited to one location [A, verify] |

Sources: https://marketplace.gohighlevel.com/docs/Authorization/OAuth2.0/ , https://marketplace.gohighlevel.com/docs/Authorization/TargetUserSubAccount , https://marketplace.gohighlevel.com/docs/Authorization/Scopes , https://help.gohighlevel.com/support/solutions/articles/155000003054-private-integrations-everything-you-need-to-know

An agency owner can switch into any sub-account in the UI, and as an agency admin can create PITs in sub-accounts [C, default admin permission]. A token's power comes from **where it is created plus its scopes**, not from who created it.

### 3A.2 Two ways to get a location-scoped token

**Path 1: OAuth location-token exchange (multi-location, needed for webhooks)**
1. Register a Marketplace app (target user: Sub-Account). Scopes: `oauth.write`, `oauth.readonly`, plus the sub-account scopes needed. Scopes are locked once the app leaves draft [C].
2. The agency admin installs it. The authorization code is exchanged at `POST /oauth/token` and returns a Company token (~24 h) plus a refresh token (1 year, single-use) [C].
3. The `INSTALL` webhook gives the `locationId`s [C].
4. Call `POST /oauth/locationToken` (form-urlencoded; `companyId`, `locationId`; `Version` header) with the agency token [C]. The response is a Location `access_token` plus `refresh_token` per location [C].
5. Refresh each location token before 24 h. Persist the rotated refresh tokens.

Trade-offs: OAuth backend, token store, and refresh logic to build and run. The agency token can reach all client sub-accounts. This is the right path only for a product that serves many locations (e.g. later client-facing or Sunday Wealth use).

**Path 2: Private Integration Token created inside the sub-account (RECOMMENDED for MVP)**
1. Switch into the target sub-account → Settings → Private Integrations → Create [C] (if hidden, enable in Labs [C]).
2. Select only the Sub-Account scopes listed in §4 step 4.
3. Copy the token (shown once) [C]. It is static with no 24 h refresh; rotate every 90 days with a 7-day overlap [C].

Trade-offs: no OAuth infrastructure, and the smallest blast radius. No Marketplace webhooks [C: webhooks configured on OAuth apps], so DND read-back is by polling or a sub-account Workflow webhook [A].

Avoid an **agency-level PIT** for this purpose. Its reach over sub-accounts is undocumented [A], and the principle of least privilege argues against it.

### 3A.3 Which plan tier includes API access
- [C] "Basic API access is included with our Starter and Unlimited plans". Agency Pro adds advanced access (OAuth 2.0 endpoints and Agency API keys). Source: https://help.gohighlevel.com/support/solutions/articles/48001060529-highlevel-api-documentation
- [A] Prices are $97 / $297 / $497 per month (third-party: https://www.apexure.com/blog/gohighlevel-pricing).
- Implication: **Path 2 (sub-account PIT) works on any agency plan** [A: PIT plan gating not stated officially; confirm the menu appears]. Path 1 (agency OAuth with location-token exchange) is what the help article ties to the **Agency Pro** "advanced" tier [C wording; A on exact gating]. Check Agency → Billing for the current plan.

### 3A.4 Recommendation: where FI's own prospects should live
- **Put FI prospects in Fractional Impact's own dedicated sub-account**, e.g. "Fractional Impact (Internal / BD)". This is the location FI itself uses for its marketing and sales. Never use a client sub-account. Do not create contacts at the agency level (agency view has no contact CRM; contacts live in locations [A, by GHL design]).
- If FI's existing own sub-account already holds customers and newsletter subscribers with active workflows, choose one of:
  - (a) **Same sub-account (recommended default):** one CRM view of the whole relationship, and duplicate search catches existing clients/subscribers before a prospect push. Guard with the tag `infuse-prospect` and keep prospects out of broad "new contact" workflow triggers (filter triggers on that tag).
  - (b) **Separate "FI – Prospecting" sub-account:** use this only if workflows can't be isolated, or if prospect volume would clutter FI's main CRM. Costs: no cross-check against existing clients unless we also read FI's main location (a second PIT, read-only), and possible sub-account fees on the plan [A].
- Do not use the LawFirmCMO white-label location for FI's own prospects. Keep each channel's data in its own location; if LawFirmCMO prospecting is wanted later, give it its own PIT and config.
- Whichever location is chosen, its Location ID is the single allowlisted `GHL_LOCATION_ID` in the adapter.

---

## 4. GHL least-privilege setup — ONE sub-account only (agency account)

Goal: write contacts/opportunities into **Fractional Impact's own location**, with zero ability to touch client sub-accounts.

1. **Identify the location.** In Agency view → Sub-Accounts, open Fractional Impact's own sub-account. Copy its **Location ID** (Settings → Business Profile; also in the URL `/location/<id>/`). Store it as `GHL_LOCATION_ID`. Hard-code an allowlist of exactly this ID in the adapter config.
2. **Enable PITs** if they're hidden: Agency → Labs → Private Integrations [C: may require Labs].
3. **Create the token INSIDE the sub-account, not at agency level.** Switch into Fractional Impact's sub-account → Settings → Private Integrations → "Create new Integration". Name it `InfuseOS Prospecting – <date>`.
   - [C] Sub-account PITs exist; up to 20 per sub-account.
   - [A] A sub-account PIT is scoped to that location only. Verify by calling `GET /contacts/search/duplicate?locationId=<a client location>` and expecting 401/403.
4. **Select only these scopes** (all Sub-Account type [C], https://marketplace.gohighlevel.com/docs/Authorization/Scopes):
   - `contacts.readonly` (duplicate search / DND read-back)
   - `contacts.write` (upsert, tags, notes, tasks)
   - `opportunities.readonly` (read pipelines/stages)
   - `opportunities.write` (create opportunity)
   - `locations/customFields.readonly` (map field keys)
   - `users.readonly` (resolve `assignedTo` user IDs)
   - Optional, one-time setup only: `locations/customFields.write`. Remove it after the fields are created (scope edits don't change the token [C]).
   - **Do NOT grant:** `oauth.write` / `oauth.readonly` (agency token minting), `locations.write`, `conversations.*`, `workflows.*`, `campaigns.*`, or any agency/company scopes.
5. **Never create an agency-level PIT or agency OAuth install for this.** An agency Company token plus `oauth.write` can mint location tokens for any sub-account via `/oauth/locationToken` [C], which violates least privilege.
6. **Restrict who can make PITs:** Agency → Settings → Team → each admin → Roles & Permissions → disable Private Integrations for admins who don't need them [C].
7. **Secrets:** store the PIT in the secrets manager (`GHL_PIT`), never in the repo or logs. Calendar a **90-day rotation** using "rotate and expire later" (7-day overlap) [C].
8. **Location setting:** in the sub-account, set Contact Duplication Preferences to **Allow Duplicate = OFF**, primary **Email**, secondary **Phone** [C setting exists; values are our choice].
9. **Bootstrap fields/pipeline (one-time, human-run):**
   - Create the custom fields in Section 6.
   - Create pipeline "InfuseOS Prospecting" with stages *Approved → Contacted → Engaged → Meeting Booked → Disqualified*.
   - Record `pipelineId` and stage IDs in config.
10. **Smoke test** with one internal test contact and verify the `new` flag, tags, fields, and DND. Then verify a client location ID is rejected (step 3).
11. **Adapter guard:** every request asserts `locationId == GHL_LOCATION_ID` before sending. Any other ID throws.
12. **Later, if webhooks are needed:** create a Marketplace app with target user Sub-Account and install it **from inside Fractional Impact's sub-account** (yields a Location token directly [C]). Avoid "Agency Only" bulk install.

---

## 5. MVP CSV export spec (GHL contact + opportunity import)

GHL import facts [C] (https://help.gohighlevel.com/support/solutions/articles/155000004432-importing-contacts, https://help.gohighlevel.com/support/solutions/articles/155000003905-importing-contacts-and-opportunities-via-csv):
- Format: .csv, single sheet, under 30 MB (an FAQ says 50 MB; use 30). The header row is required.
- Each row needs Name, Email, or Phone.
- Admin-only.
- Mode is "Update" or "Create and Update". Matching order: Contact ID → Email → Phone. The "Don't update Empty Values" checkbox prevents blank overwrites.
- Custom fields **must exist before import**.
- One note per contact (≤5,000 chars).
- Contacts + Opportunities can be imported in one file, and a row's contact and opportunity link automatically.
- **DND:** if a DND column is present, GHL "automatically applies DND for all communication channels". There's no per-channel DND via CSV; use tags + workflow for that.
- Tags: a tag can be added to all imported contacts at the review step. [A] A "Tags" column with comma-separated values is commonly mapped. Verify in-app.
- Phone: strip spaces, dashes, and letters. [A] Use E.164 (`+12145551234`).

**File conventions:**
- UTF-8, comma-delimited, RFC 4180 quoting.
- One row per approved prospect, deduplicated by lower(email) within the file.
- Filename: `infuse_ghl_<locationSlug>_<YYYYMMDD-HHMM>_<batchId>.csv`.
- A companion `..._manifest.json` holds row count, approver, approval timestamp, suppression-check timestamp, and file SHA-256.

| CSV header | GHL mapping | Rule |
|---|---|---|
| First Name | firstName | required if no email |
| Last Name | lastName | |
| Email | email | lowercase, validated; required for B2B |
| Phone | phone | E.164 or blank (blank if no lawful source) |
| Company Name | companyName | |
| Website | website | https URL |
| Address / City / State / Postal Code / Country | address1/city/state/postalCode/country | country ISO-2 |
| Source | source | constant `InfuseOS Prospecting` |
| Tags | tags | e.g. `infuse-prospect,icp-law-firm,batch-<id>` [A column format] |
| DND | dnd | `true` for every row where SMS/call consent is absent (applies all channels [C]); omit column if you want email workflows to run |
| Job Title | custom `contact.job_title` | |
| LinkedIn URL | custom `contact.linkedin_url` | |
| Industry / Segment | custom `contact.icp_segment` | SINGLE_OPTIONS |
| Fit Score | custom `contact.infuse_fit_score` | NUMERICAL 0-100 |
| Prospect ID | custom `contact.infuse_prospect_id` | our UUID (idempotency) |
| Data Source + Lawful Basis | custom `contact.infuse_provenance` | e.g. `public-website; legitimate-interest B2B` |
| Approved By / Approved At | custom `contact.infuse_approved_by`, `contact.infuse_approved_at` | DATE |
| Note | note | ≤5000 chars: research summary |
| Pipeline / Stage / Opportunity Name / Status / Lead Value | opportunity | `InfuseOS Prospecting` / `Approved` / `<Company> – <Name>` / `open` / blank |

**DND trade-off:** the CSV DND column is all-or-nothing [C]. Choose per batch:
- (a) Include DND=true. This is the safest option, but blocks GHL email too.
- (b) Omit the DND column and add tag `no-sms-no-call`, plus a sub-account workflow that sets SMS/Call DND on that tag.

Default to (b) for email-outreach campaigns and (a) for "CRM record only".

---

## 6. GHL adapter design (Phase 2, behind approval gate)

**Sync direction:** one-way push (InfuseOS → GHL) for contacts, notes, and opportunities. Optional read-back of DND/unsubscribe only (GHL → InfuseOS suppression list). We never pull or overwrite other GHL data.

**Flow per approved batch:**
1. A human approves the batch in InfuseOS (records approver, timestamp, and a dry-run diff). Writes are impossible without an `approval_id`.
2. **Suppression pre-check (local):** drop any prospect on the global suppression list (unsubscribed, bounced, DND read-back, do-not-contact domains, existing clients). **Suppressed records are never pushed**, and they are logged as `skipped_suppressed`.
3. **Remote check:** `GET /contacts/search/duplicate?locationId&email[&number]`.
   - If found and `dnd==true` or any `dndSettings.*.status in (active, permanent)` → add to local suppression, skip, log `skipped_remote_dnd`.
   - If found and owned or tagged as a client/customer → skip (`skipped_existing_relationship`), and add a note only if the policy allows.
4. **Upsert:** `POST /contacts/upsert`.
   - Body: mapped fields; `source`; `assignedTo`; `customFields` keyed by stored `id`; `dndSettings` with `sms`/`call` set to `active` when no consent; and `createNewIfDuplicateAllowed: false`.
   - Tags: for **new** contacts (`new: true`) send `tags` in the upsert body. For **existing** contacts **never** send `tags` in the upsert (it overwrites [C]). Call `POST /contacts/{id}/tags` instead.
5. **Note:** `POST /contacts/{id}/notes` with the research summary plus provenance. Skip if an identical-hash note was already written (store the hash locally).
6. **Opportunity (optional per batch):** `POST /opportunities/` with `pipelineId`, `pipelineStageId=Approved`, `name`, `status=open`, `contactId`, `assignedTo`. First check the local map `(prospect_id → opportunity_id)` to avoid duplicates. [A] Or use upsert-opportunity once verified.
7. Persist `ghl_contact_id`, `ghl_opportunity_id`, `traceId`, `synced_at`, and status per record. Write an audit log.

**Field mapping (prospect → GHL):**

| InfuseOS prospect field | GHL target | Type / notes |
|---|---|---|
| first_name / last_name | `firstName` / `lastName` | |
| email (work) | `email` | primary match key |
| phone (direct) | `phone` | only if lawfully sourced; E.164 |
| company.name | `companyName` | |
| company.website | `website` | |
| company.address.* | `address1`, `city`, `state`, `postalCode`, `country` | |
| timezone | `timezone` | |
| title | custom `contact.job_title` (TEXT) | |
| linkedin_url | custom `contact.linkedin_url` (TEXT) | |
| icp_segment (law / RIA / real estate) | custom `contact.icp_segment` (SINGLE_OPTIONS) + tag `icp-<segment>` | |
| fit_score | custom `contact.infuse_fit_score` (NUMERICAL) | |
| prospect_id | custom `contact.infuse_prospect_id` (TEXT) | idempotency / back-reference |
| provenance + lawful_basis | custom `contact.infuse_provenance` (LARGE_TEXT) | compliance |
| approved_by / approved_at | custom `contact.infuse_approved_by` (TEXT) / `contact.infuse_approved_at` (DATE) | |
| campaign / batch_id | tags `infuse-prospect`, `batch-<id>`, `campaign-<slug>` | via Add Tags for existing contacts |
| research_summary | note (`POST /contacts/{id}/notes`) | |
| owner (FI user) | `assignedTo` (GHL user ID) | resolved via users list [A path `GET /users/?locationId=`] and cached |
| consent flags | `dndSettings.sms/call/whatsApp = active` unless consent; `email` inactive unless suppressed | |
| suppressed | **not pushed** | if found in GHL, local suppression only |
| stage | opportunity `pipelineStageId` | Approved |
| est. deal value | opportunity `monetaryValue` | optional |

Custom field keys shown are **target names**. Real `fieldKey`s are server-assigned [C], so read them back and store them in config.

**Duplicate strategy:**
- Location set to Allow Duplicate OFF, Email primary, Phone secondary.
- Always duplicate-search first, then upsert, with `createNewIfDuplicateAllowed=false`.
- Dedupe within each batch by lowercase email.
- Our `infuse_prospect_id` custom field plus the local `ghl_contact_id` map gives idempotent re-runs.
- If email matches one contact and phone matches another, GHL updates the primary-key match [C]. Flag it for human review and omit `phone` from the payload in that case.

**Ownership:** a default `assignedTo` comes from config (Tracie's GHL user ID). Per-batch overrides happen in the approval UI. Never reassign an existing contact's owner. If an existing contact has `assignedTo` set, omit `assignedTo` from the upsert.

**Suppression handling:**
- Never push suppressed records.
- Set SMS/Call DND by default for cold prospects.
- If a remote contact is DND, ingest it into local suppression.
- Unsubscribes captured in InfuseOS or in email tools are pushed as `dndSettings.email.status = active` **only for contacts already in GHL** (updating DND is allowed; creating new contacts just to mark DND is not).
- DND read-back runs as a pre-push check plus a nightly reconcile of synced contacts via duplicate search, or event-driven via a GHL Workflow outbound webhook [A] or a Marketplace app `ContactDndUpdate` [C] in Phase 3.

**API limit handling:**
- Client-side token bucket of **≤80 requests / 10 s** (20% headroom under the 100 limit [C]), shared by all workers for the location.
- Each record costs up to about 5 calls, so roughly 16 records / 10 s, or about 5,700 / hour, well under the 200k daily limit.
- Read the `X-RateLimit-Remaining` / `X-RateLimit-Daily-Remaining` headers after each call. Pause when remaining is under 10, or the daily remaining is under 5%.
- 429 → wait the interval with jitter.
- Single concurrency per location for MVP.

**Error handling:** see §1.7.
- Per-record status: `pending_approval`, `approved`, `synced`, `skipped_*`, `failed_retryable`, `failed_permanent`.
- Batch summary is shown to the approver.
- A dead-letter queue holds `failed_permanent`, with a "retry after fix" action.
- Partial batch success is OK because the operation is idempotent.

**Dry-run mode:** the default. It performs the duplicate searches (reads only) and renders the would-create / would-update / would-skip diff for approval. Only an approved run executes writes.

---

## 7. Open items to verify (all [A])
1. Whether `Version: v3` is accepted by every endpoint we call, or whether some still need `2021-07-28`.
2. The `/oauth/location-token` vs `/oauth/locationToken` path (only relevant if OAuth is used).
3. That a sub-account PIT is rejected for other locations (test in setup step 10).
4. Whether PIT calls are subject to the same 100/10 s and 200k/day limits.
5. The v3 paths for create contact, list custom fields, list pipelines, and list users.
6. The CSV "Tags" column format and how a "DND" column value is parsed.
7. Agency plan tier and current price (in-app billing page).
8. HighLevel Terms Section 3 "Prohibited Uses" full text regarding purchased or scraped lists.
9. HubSpot `hs_marketing_contact_status` default for API-created contacts.
