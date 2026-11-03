# 02 — Data Providers & Licensing (SOAR Lead Gen)

Prepared: 2026-10-26, by the Data Providers & Licensing agent
Scope: Fractional Impact prospecting for (1) private wealth / RIA firms, (2) law firms, (3) other professional-services firms, (4) recruiting experienced marketing executives.

**Legend**
- **CONFIRMED**: read today on the cited official page, or in a third-party summary that quotes it (marked "via").
- **ASSUMED**: based on prior knowledge or unverified third-party claims. Check these before relying on them.

**Research constraints**
- The sandbox shell is blocked from sec.gov: the proxy returns 403 on CONNECT.
- Several vendor pages are not on the WebFetch allowlist: kickbox.com, neverbounce.com, finra.org/terms-of-use, texasbar.com and linkedin.com.
- The session's fetch quota ran out near the end of the research.
- Anything not confirmed is marked ASSUMED.

**Constraint from the user**
- Fractional Impact pays for no data provider today and wants to avoid a Seamless.AI subscription.
- The recommendation below therefore favours, in order:
  1. Free public and government data, used under its terms.
  2. The user's own records.
  3. The cheapest legitimate pay-as-you-go or low-tier API.

---

## 0. Recommendation (TL;DR)

**The MVP's single "initial provider" is a three-part stack.**

| # | Component | Role | Cost |
|---|---|---|---|
| 1 | **SEC "Information About Registered Investment Advisers and Exempt Reporting Advisers" monthly file, imported by the user** (ZIP holding a spreadsheet) | RIA firm universe: name, CRD, SEC#, address, phone, website, AUM, employees, accounts | $0 |
| 2 | **User CSV import**: the user's own CRM, contacts and event lists, plus their own LinkedIn "Download your data" connections export | Law firms, professional services, marketing-executive candidates, and existing relationships | $0 |
| 3 | **Hunter.io API** (Domain Search, Email Finder, Email Verifier) behind a `ContactEnrichmentProvider` interface. It ships with a **mock adapter by default** and a real adapter that is switched on by config once Tracie approves. | Finds and verifies business emails at a known firm domain (the domain comes from the ADV `Website Address` field or from the CSV) | Free tier: 50 credits/month. Starter: **$49/month** ($34/month billed yearly) for 2,000 credits. |

**Optional add-on:** **Bouncer** pay-as-you-go verification at **$8 per 1,000** (CONFIRMED). Use it if verification volume outgrows Hunter's credits.

### Why Hunter

- **It covers both finding and verifying in one credit pool**, on a single key and with one ToS.
  - Verifying one email costs **0.5 credit**.
  - A search costs credits only when an email is found.
  - Repeats within a billing period count once.
  - The target load (500 finds plus 1,000 verifications, about 1,000 credits) fits inside Starter's 2,000 credits.
  - CONFIRMED: [hunter.io/pricing](https://hunter.io/pricing).
- **Its data is built from publicly published web sources**, and its UI shows the source pages. That gives us a citation story that fits regulated clients. (ASSUMED as a description of provenance; the source list is a Hunter product feature.)
- **It is domain-first.** That matches our pipeline: the ADV file or CSV gives the firm domain, and Hunter returns people at that domain.
- **Apollo comes close as an alternative.** Basic is $49/seat/month with 2,500 credits (via [cleanlist.ai](https://www.cleanlist.ai/blog/2026-10-15-apollo-api-guide), not verified on apollo.io). The trade-offs:
  - Its People Search returns **no emails**.
  - Its API terms limit use to "solely for your internal business purposes."
  - It forbids using the API "to replicate or compete with any Apollo products," which is a risk for a product named SOAR Lead Gen ([apollo.io/terms/api](https://www.apollo.io/terms/api) §2, §5(i), CONFIRMED).
  - Keep Apollo as the second adapter.
- **People Data Labs** charges $0.28 per person record, with a $98 minimum on monthly Pro (CONFIRMED, [docs.peopledatalabs.com/docs/pricing-detail](https://docs.peopledatalabs.com/docs/pricing-detail)). That is better for title and job-history data (useful for recruiting marketing executives) but costs about 3x more per email than Hunter.

### What we deliberately do not do

- Scrape LinkedIn, FINRA BrokerCheck, state bar directories or Google Places into a stored database.
- Harvest contact details from firm websites.

The reasons are in section 4.

---

## 1. Company and contact data APIs

| Provider | Search / enrich / verify endpoints | Auth | Rate limits | Pricing / credits | Licensing and terms highlights | Integration effort |
|---|---|---|---|---|---|---|
| **Apollo.io** | `POST /api/v1/mixed_people/api_search` (people search, **0 credits, no emails**); `/people/match` and `/people/bulk_match` (enrichment, up to 10 people per call); `/organizations/enrich`; `/mixed_companies/search` | API key in an `x-api-key` header. Keys are scoped by default; a **master key** is needed for "a few endpoints, such as listing users" (via cleanlist) | Basic and Professional: 200 calls/min for standard and search, 1,000/min for enrichment. Free: 50/min. Organization plan: 600/hour, 6,000/day. HTTP 429 with `retry-after` (via cleanlist, ASSUMED) | **CONFIRMED** ([docs.apollo.io/docs/api-pricing](https://docs.apollo.io/docs/api-pricing)): people enrichment costs 1 credit for email or demographics and **+8 credits for mobile**, charged only when data is found. Organization enrichment costs 1 credit, organization search 1 credit per page, and endpoints not listed cost 0. Plans: Free has a small allowance; Basic is $49 yearly or $65 monthly per seat with 2,500 credits; Professional is $79 or $99 with 4,000 credits. Credits do not roll over (via cleanlist, ASSUMED). | **CONFIRMED** ([apollo.io/terms/api](https://www.apollo.io/terms/api)): internal business use only (§2); no resale, sublicensing or sharing (§2, §5(ii)); no use "to replicate or compete with" Apollo (§5(i)); no stated caching limit. Data comes from Apollo's own database (a mix of contributed and crawled data; ASSUMED). | Low |
| **People Data Labs** | Person Enrichment, Person Search (Elasticsearch/SQL), Company Enrichment and Search, Person Identify | API key | By plan (ASSUMED) | **CONFIRMED** ([pricing-detail](https://docs.peopledatalabs.com/docs/pricing-detail)): **100 free records/month per API**. Pro monthly person enrichment or search: $0.280, $0.265 or $0.250 per record by tier ($98 minimum). Company: $0.10, $0.075 or $0.065. Identify: $0.55 per call, even with no match. Billed per record returned. | The pricing page has no storage terms. PDL's data licence lets customers build products on the data, but resale as a raw dataset is restricted (ASSUMED; read the MSA). Data is aggregated from many licensed and public sources (ASSUMED). | Low to medium |
| **Hunter.io** | `GET /v2/domain-search`, `/v2/email-finder`, `/v2/email-verifier`, `/v2/email-count` (free) | `api_key` query parameter | 15 requests/sec and 500/min on search; 10/sec on the verifier (ASSUMED from earlier docs) | **CONFIRMED** ([hunter.io/pricing](https://hunter.io/pricing)): Free gives 50 credits/month. Starter is $49/month ($34 yearly) for 2,000 credits; Growth $149 ($104) for 10,000; Scale $299 ($209) for 25,000. One credit per email found; Bulk Domain Search returns up to 10 emails per credit; **verification is 0.5 credit**; failures are free; repeats in a billing period count once. The API-only "Data Platform" is $6,500 for 1,000 search and 200,000 verify credits. Whether the Free plan includes API access was not confirmed, because the checkmarks did not render (ASSUMED yes). | **CONFIRMED** ([hunter.io/terms-of-service](https://www.hunter.io/terms-of-service)): no building "a similar or competitive service" (§8). The user remains an **independent controller** of the personal data and must follow data-protection law (§11). Hunter may change or end the API at any time (§4). Caching is not addressed. Data is crawled from public web pages, with sources shown (ASSUMED). | Low |
| **Lusha** | Person API and Bulk Person (up to 100), Company and Bulk Company, Prospecting search, Lookalike, Signals, Data Waterfall (paid only) | API key on **every plan including Free** (CONFIRMED) | Free and Starter: 40/min, 100/day. Pro: 50/min, 150/hour, 1,500/day (CONFIRMED) | **CONFIRMED** ([docs.lusha.com](https://docs.lusha.com/user-guide/lushas-api/all-there-is-to-know-about-lushas-api)): email costs 1 credit, phone 5 credits, plus a request charge of 1 credit per result. Email plus phone comes to 7 credits per contact. Plan prices were not captured (ASSUMED Pro at roughly $30–50 per user per month). | Not reviewed (ASSUMED internal use only, no resale). Lusha's data is partly community-contributed through contact-sharing, so treat its provenance with care for regulated clients. | Low |
| **Cognism** | Search API (preview, no credits), Enrich API, Redeem API (uses credits) | Token. The subscription must include API access and per-field "entitlements" (CONFIRMED, [help.cognism.com](https://help.cognism.com/hc/en-gb/articles/37383359556498)) | Not public | Sales-led annual contract, typically low five figures (ASSUMED) | Contract-governed | Medium; sales gate |
| **ZoomInfo** | Enterprise API: search, enrich, intent and more ([api-docs.zoominfo.com](https://api-docs.zoominfo.com/)) | OAuth or JWT with a username and private key (ASSUMED) | By contract | SalesOS starts around $15,000/year; bulk credits are set per contract and overages are opaque (via [enrich.so](https://enrich.so/blog/zoominfo-pricing-breakdown), ASSUMED). In practice the API is enterprise-only. | Strict contract-governed usage; redistribution is barred (ASSUMED) | Rule out for the MVP |
| **Coresignal** | Company, Employee, Jobs and Posts APIs. `/search/filter` and `/search/es_dsl` are **free**; `/collect` and `/enrich` use credits | API key | By plan | **CONFIRMED** ([docs.coresignal.com/pricing](https://docs.coresignal.com/pricing)): 7-day trial with 2,000 credits; Mini $49/month for 2,500 credits; Starter $199/month for 12,000. Costs: Multi-source Employee 20 credits, Real-time Employee 12. **Whether it includes emails is unclear**; employee data is mostly professional-profile data (ASSUMED). | Data is largely public professional-network data (ASSUMED). That suits the marketing-executive recruiting use case, but read the terms around LinkedIn-derived data. | Medium |
| **Seamless.AI** | An API exists, but it **is not self-serve**: "available NOW with license and org credit pricing options." Access is through sales, with a sandbox on request (CONFIRMED, [seamless.ai/news/releases/api](https://seamless.ai/news/releases/api)). | Licence key | Not public | Org licence plus credits (ASSUMED several thousand dollars a year) | Contract-governed | **Not recommended**, given the user's goal of avoiding a Seamless subscription |

---

## 2. Email verification

| Provider | Statuses returned | Cheapest public price | Free allowance |
|---|---|---|---|
| **ZeroBounce** | Status is one of `valid`, `invalid`, `catch-all`, `spamtrap`, `abuse`, `do_not_mail`, `unknown`. `do_not_mail` sub-statuses include `role_based`, `disposable`, `role_based_catch_all`, `toxic` and `possible_trap`. `valid` sub-statuses include `accept_all` and `role_based_accept_all`. `unknown` sub-statuses include `greylisted`, `antispam_system` and `timeout_exceeded`. CONFIRMED, [zerobounce.net v2 status codes](https://www.zerobounce.net/docs/email-validation-api-quickstart/v2-status-codes). | Pay-as-you-go starts at **2,000 for $39** ($0.0195 each). The ONE subscription is from $99/month for 10,000 credits. CONFIRMED, [zerobounce.net/pricing](https://zerobounce.net/pricing). | 100/month on Freemium (CONFIRMED) |
| **NeverBounce** | Results are numbered 0 to 4: `valid`, `invalid`, `disposable`, `catchall`, `unknown`. Endpoint: `POST https://api.neverbounce.com/v3/single`. CONFIRMED, [developers.neverbounce.com](https://developers.neverbounce.com/v3.0/reference/single) (that is the v3 reference; the current API is v4, same result set, ASSUMED). | About **$0.008 per email** pay-as-you-go (via cleanlist.ai, ASSUMED; the official page was not fetchable) | One-time trial of 1,000 (ASSUMED) |
| **Kickbox** | `result` is one of `deliverable`, `undeliverable`, `risky`, `unknown`. Reasons include `rejected_email`, `accepted_email`, `low_deliverability`, `no_connect`, `timeout` and others. Boolean flags: `role`, `free`, `disposable`, `accept_all`. Also returns a `sendex` score from 0 to 1 and `did_you_mean`. CONFIRMED, [kickbox npm README](https://cdn.jsdelivr.net/npm/kickbox@2.0.4/README.md). | About $5 per 500 ($0.01 each) (ASSUMED; kickbox.com was not fetchable) | 100 free (ASSUMED) |
| **Hunter verifier** | `valid`, `accept_all`, `invalid`, `disposable`, `unknown` (with `blocked` grouped under unknown), plus a confidence score. CONFIRMED, [help.hunter.io](https://help.hunter.io/en/articles/6103281-what-are-the-possible-verification-statuses-for-an-email). The API also returns `webmail` and `block` flags (ASSUMED). | 0.5 Hunter credit, about **$0.0123** on monthly Starter (CONFIRMED arithmetic: $49 ÷ 4,000 verifications) | Inside the 50 free credits |
| **Bouncer** | `deliverable`, `risky`, `undeliverable`, `unknown`, each with reason codes; also a 0–100 score, a toxicity score and a `retryAfter` value for greylisting. CONFIRMED, [usebouncer.com/llm-info](https://www.usebouncer.com/llm-info/). | **1,000 for $8**, 5,000 for $35, 10,000 for $60. Credits never expire. **No charge for duplicates or unknown results.** CONFIRMED, [usebouncer.com/pricing](https://www.usebouncer.com/pricing/). | 100 free, no card needed (CONFIRMED) |

**Normalised status enum for SOAR Lead Gen:** `valid | invalid | accept_all | unknown | disposable | role | do_not_mail`. Keep `provider_raw` and `checked_at` alongside it.

### Is checking over SMTP without sending reliable?

It is partly reliable. Verifiers connect to the MX host, issue `RCPT TO` and read the 250 or 550 reply without sending any data.

**Limitations (general industry knowledge, ASSUMED unless noted):**

1. **Catch-all / accept-all domains** accept every address, so the result cannot be confirmed. Hunter says most tools "can't verify if the email is currently deliverable" for these (CONFIRMED). Many law and RIA firms run Microsoft 365 or Google Workspace with protective gateways (Mimecast, Proofpoint), so expect a material share of accept-all or unknown results. 15–35% in professional services is a plausible range (ASSUMED).
2. **Greylisting, tarpits and anti-spam systems** produce `unknown`.
3. **Results go stale.** People change jobs; roughly 20–30% of B2B contact data decays each year (ASSUMED industry figure). Re-verify anything older than 30–90 days before sending.
4. **Hiding the sender:** a provider's IP reputation matters, and verifying from our own server risks blocklisting. **Never build in-house SMTP probing**; use a vendor.
5. **Treat `accept_all` as "send with low volume or skip."** It is not the same as valid.

---

## 3. Public and government sources

### 3.1 SEC investment adviser data (the primary RIA source)

**Two distinct SEC products exist.** Both are CONFIRMED.

**A. "Information About Registered Investment Advisers and Exempt Reporting Advisers"** (monthly)

- URL: [sec.gov/help/foiadocsinvafoiahtm.html](https://sec.gov/help/foiadocsinvafoiahtm.html). It is also listed on data.gov, which shows `accrualPeriodicity` R/P1M (monthly).
- **Files**: two per month.
  - Registered Investment Advisers (SEC-registered), about 5 MB ZIP.
  - Exempt Reporting Advisers, about 0.8 MB ZIP.
- **Latest listed**: August 2026.
  - `https://sec.gov/files/investment/data/other/information-about-registered-investment-advisers-exempt-reporting-advisers/ia08032026_0.zip`
  - `.../ia08032026-exempt_0.zip`
- **Format**: the ZIPs contain a spreadsheet. Roughly September 2019 to September 2025 were posted as `.xlsx` directly. October and November 2025 are PDFs labelled "no data."
- **Coverage**: SEC-registered advisers and ERAs **only; state-registered advisers are not included**. ERA files contain only Items 1, 2, 3, 6, 7, 10 and 11.
- **Column documentation**: **there is no separate data dictionary.** Headers are Form ADV item numbers, for example `5B(2)` means Item 5B(2), per the [Form ADV Part 1A PDF](https://www.sec.gov/files/formadv-part1a_1.pdf). Some country fields have been removed.
- **Exact headers could not be retrieved.** sec.gov is blocked from the sandbox, and WebFetch cannot read the binary xlsx. **For that reason `sec-adv-columns.txt` was NOT written**; we will not publish a fabricated "exact" list.
- **Expected headers (ASSUMED, from prior knowledge of these files)**:
  - Identifiers and status: `SEC Region`, `Organization CRD#`, `SEC#`, `Firm Type`, `Latest ADV Filing Date`, `Status Effective Date`.
  - Names and contact: `Primary Business Name`, `Legal Name`, `Main Office Street Address 1`, `Main Office Street Address 2`, `Main Office City`, `Main Office State`, `Main Office Country`, `Main Office Postal Code`, `Main Office Telephone Number`, `Website Address`.
  - Item columns: item-coded fields such as `1O`, `5A` (approximate total employees), `5B(1)` (employees doing investment advisory work), `5C(1)` (approximate number of clients), `5F(2)(a)` (discretionary AUM), `5F(2)(b)` (non-discretionary AUM), `5F(2)(c)` (**total regulatory AUM**), `5F(2)(d)`, `5F(2)(e)` and `5F(2)(f)` (number of accounts).
- **Build implication**: the importer must **read the header row dynamically** and map it through an alias table. For example, map `5F(2)(c)` to `aum_total`, and map `Organization CRD#` or `CRD Number` to `crd`. Show a column-mapping step whenever a header is not recognised. After Tracie's first real download, capture the actual header row into `sec-adv-columns.txt` from the file itself.

**B. "Form ADV Data"** (historical, multi-table CSV)

- URL: [sec.gov/foia-services/frequently-requested-documents/form-adv-data](https://www.sec.gov/foia-services/frequently-requested-documents/form-adv-data).
- Part 1 and ADV-W are released as multi-table CSV sets by date range, for example `adv-filing-data-20111105-20241231-part1.zip`. Part 2 brochures and Part 3 Form CRS are PDFs inside ZIPs, published monthly, with mapping CSVs.
- **Data from 2025 onward is on IAPD rather than this page.**
- It is useful later for brochure text summarisation (Part 2A is a firm's own public disclosure).

**SEC access rules**

- **10 requests per second** per user, "regardless of the number of machines." The SEC does not allow "unclassified" bots. CONFIRMED, [sec.gov/developer](https://www.sec.gov/developer).
- A declared `User-Agent` in the form `Company Name admin@domain.com` is required by the EDGAR fair-access guidance (ASSUMED; widely documented, not re-fetched).
- **For the MVP the user downloads the file manually**, so no automated SEC access is needed.

**Reuse**

- Works of the US government are not subject to copyright (17 U.S.C. §105).
- The data.gov listing shows `accessLevel: public` with **no stated licence** (CONFIRMED).
- Reuse for prospecting is permitted, which is ASSUMED to be low risk.
- Cite the source as "SEC, Information About Registered Investment Advisers, <month year>" on each record.

**State-registered advisers**

- No bulk firm file was found.
- NASAA points users to IAPD for individual reports and to state regulators ([nasaa.org IAR reports](https://www.nasaa.org/industry-resources/investment-advisers/resources/iar-reports/)).
- **Gap**: smaller state-registered RIAs (generally under $100M AUM) are absent from the monthly SEC file. Options:
  - The user's CSV.
  - Manual IAPD lookups, one firm at a time.
  - Individual state securities-regulator public lists, where they exist (ASSUMED).

### 3.2 FINRA BrokerCheck

**CONFIRMED** ([finra.org permitted uses](https://www.finra.org/investors/investing/working-with-investment-professional/about-brokercheck/permitted-uses)):

- Data mining or compiling is allowed **only** for investor-protection, academic, compliance or regulatory purposes.
- The data may **not** be used for "unsolicited marketing of goods or services."
- Other uses are not permitted, with limited exceptions (Terms §6).

**Verdict**: **do not ingest BrokerCheck data for prospecting.** A single manual lookup as due diligence is fine.

### 3.3 State bar directories (State Bar of Texas "Find a Lawyer", ABA)

- texasbar.com was not fetchable. Everything here is ASSUMED.
- State bar directories exist for public protection and lawyer verification. Their terms commonly forbid automated access and use for commercial solicitation or mailing lists. Several bars sell mailing lists or member data under separate licence instead.
- The ABA directory is member-facing and limited.

**Verdict**: no harvesting. If Tracie wants Texas lawyer lists, either:
- ask the State Bar of Texas whether it licenses a member mailing list (ASSUMED that it sells labels or lists), or
- rely on firm websites, which give firm-level data with citations, plus the user's CSV.

### 3.4 Google Places API (New)

**Pricing**

- CONFIRMED, [developers.google.com/maps/billing/pricing](https://developers.google.com/maps/billing/pricing), USD per 1,000 calls, for 0–100k calls/month.

| SKU | Price per 1,000 | Free calls/month |
|---|---|---|
| Text Search Pro | $32 | 5,000 |
| Text Search Enterprise | $35 | 1,000 |
| Place Details Essentials | $5 | 10,000 |
| Place Details Pro | $17 | 5,000 |
| Place Details Enterprise | $20 | 1,000 |
| Nearby Search Pro | $32 | 5,000 |

- **IDs Only** Text Search and Place Details Essentials (IDs Only) are **unlimited and free**.
- Website and phone fields are Enterprise-tier fields (ASSUMED field-to-SKU mapping).

**Terms**

- CONFIRMED, Service Specific Terms (archived version dated 2026-06-10), [cloud.google.com](https://cloud.google.com/archive/maps-platform/terms/maps-service-terms-20260610).
  - **`place_id` may be cached indefinitely.**
  - **Latitude and longitude may be cached for up to 30 consecutive days**, then deleted.
  - Places content must not be used "in conjunction with a non-Google map."
  - Attribution is required "in accordance with the Documentation."
- The general Maps terms bar pre-fetching, indexing or storing content beyond these exceptions (ASSUMED §3.2.3).

**Implication**: Places can be used for **live discovery** ("law firms in Dallas"). The app stores only `place_id`. Name, website and phone must be **re-fetched on display**, or re-confirmed from the firm's own website and saved as user-confirmed data. **We cannot build a durable law-firm database from Places.**

### 3.5 OpenCorporates

- CONFIRMED, [api.opencorporates.com/documentation](https://api.opencorporates.com/documentation/Home).
- Data is under a **share-alike attribution ODbL**. Free access is only for open projects that release their database under the same licence; a **paid account removes the share-alike requirement**.
- An API token is required. The default limit is about **200 calls/month and 50/day**.
- Attribution must link to the OpenCorporates URL of each object.

**Verdict**: not needed for the MVP. On the free tier, share-alike would contaminate our proprietary database. Use it only with a paid plan, and only for entity verification (legal name, status, registered agent).

### 3.6 Company websites

Fetch **only the target firm's own public site**. Pages: home, about, services, team-overview.

- **Purpose**: write an AI summary with page-level citations (URL plus date fetched), for "why this firm / talking points."
- **Respect robots.txt** (RFC 9309) and the site's ToS.
- **Throttle**: about 1 request per second, with a maximum of about 10 pages per firm.
- **Identify ourselves** in the User-Agent string.
- **Do not** extract or store email addresses or phone numbers from site pages into a contact database, for these reasons:
  1. Many site ToS forbid automated harvesting.
  2. **CAN-SPAM §5(b)(1) treats harvested addresses as an aggravated violation** (ASSUMED that this applies to our use).
  3. Texas and other state laws apply, as does the GDPR when EU people are involved.
  4. Regulated buyers (RIAs, law firms) are reputationally sensitive.
- Contact details should come from a licensed provider (Hunter) whose terms make the user the data controller, or from the user's own records.

---

## 4. LinkedIn

- **User Agreement**: §8.2 prohibits scraping, bots, crawlers, browser plug-ins and other automated methods for accessing the Services or copying profiles. This is ASSUMED: linkedin.com blocks fetching ("robots_disallowed"), but the clause is long-standing and was central in hiQ.
- **hiQ v. LinkedIn outcome**: CONFIRMED via [ZwillGen](https://www.zwillgen.com/alternative-data/hiq-v-linkedin-wrapped-up-web-scraping-lessons-learned/).
  - In November 2022 LinkedIn won summary judgment that hiQ **breached the User Agreement** by scraping and by using fake profiles.
  - In December 2022 a consent judgment imposed a **permanent injunction**, ordered **destruction** of the scraped data and code, and required **$500,000** in damages.
  - The earlier Ninth Circuit CFAA ruling ("public data isn't 'without authorization'") **did not save hiQ from contract liability**.
- **Official API access**: CONFIRMED, [learn.microsoft.com LinkedIn getting access](https://learn.microsoft.com/en-gb/linkedin/shared/authentication/getting-access).
  - Only Sign In (OpenID) and Share are open.
  - Sales integrations need approval as a **Sales Navigator Application Platform (SNAP) partner** (`r_sales_nav_*` permissions).
  - Talent integrations need a partner application (RSC, Apply Connect).
  - The Advertising API needs approval.
  - SNAP is aimed at established CRM and sales-tool vendors, so it is **not realistic for the MVP** (ASSUMED).
- **Legitimate LinkedIn uses in the MVP**:
  1. The user's own "Download your data" Connections.csv export, imported as their own records. It contains first and last name, URL, email if shared, company, position and date connected (ASSUMED column list).
  2. A manual "open in LinkedIn" deep-link button.
  3. Sales Navigator used by a human in the browser, if Tracie subscribes.

---

## 5. Operating-cost estimate

**Load**: 500 enrichments (email finds) plus 1,000 verifications per month.

**Assumptions**
- About 50% of enrichment attempts return an email.
- Hunter and Apollo charge only on success.
- PDL charges per record returned.
- Monthly billing, USD, excluding tax.
- SEC and CSV imports are $0.

| Scenario | Components | Monthly cost | Notes |
|---|---|---|---|
| **A. Free-only (dev/demo)** | SEC file + CSV + Hunter Free (50 credits) + ZeroBounce Freemium (100) + Bouncer trial (100, one-time) | **$0** | Covers only about 50 finds or 100 Hunter verifications. **Fine for building and testing; not enough for real prospecting.** |
| **B. Recommended** | SEC + CSV + **Hunter Starter** | **$49** ($34 billed yearly) | Credits: up to 500 for finds + 500 for 1,000 verifications = up to 1,000 of 2,000. Room to grow to about 1,500 finds. |
| B+ | B + Bouncer pay-as-you-go for overflow verification | $49 + about $8 per extra 1,000 | Bouncer does not charge for unknown results |
| C. Apollo-based | Apollo Basic, 1 seat, monthly ($65) + Bouncer 1,000 ($8) | **about $73** | About 500 enrichment credits of 2,500. Search is free but returns no emails. Note the "replicate or compete" term. |
| D. PDL-based | PDL Person Enrichment 500 × $0.28 = $140 + Bouncer $8 | **about $148** | Best for titles and history (recruiting). Email coverage varies. |
| E. ZeroBounce for verification | Pay-as-you-go 2,000 for $39 (lasts 2 months at 1,000/month) | about $19.50 | An alternative to Bouncer |
| F. Enterprise databases | ZoomInfo / Cognism / Seamless.AI | about $1,000–$1,500+ a month equivalent (ASSUMED; ZoomInfo from about $15k/year) | Excluded for the MVP |

### 5a. Free tiers in detail, and the comparison with Seamless.AI

Fractional Impact currently pays for no data tool.

| Option | Free allowance | API usable on free? | Licence notes on free |
|---|---|---|---|
| **Hunter Free** | 50 credits/month: about 50 finds, or 100 verifications ([pricing](https://hunter.io/pricing), CONFIRMED) | Yes (ASSUMED; Hunter has historically issued API keys on Free, but the plan-comparison checkmarks did not render) | Same ToS as paid: no competing service, user is the data controller |
| **Apollo Free** | "Small monthly allowance" of credits. Exact number not confirmed (ASSUMED around 100 email credits/month). Needs a work email. | "every pricing plan includes at least basic API access"; Free is limited to 50 calls/min (via [cleanlist](https://www.cleanlist.ai/blog/2026-10-15-apollo-api-guide), ASSUMED until checked in-app). People Search works (0 credits, no emails); enrichment uses the free credits. | Same API terms: internal use only, no "replicate or compete" |
| **PDL Free** | 100 records/month **per API** (CONFIRMED) | Yes | Read the MSA before relying on it in production |
| **Lusha Free** | Small credit allowance (ASSUMED); 100 API calls/day | Yes, an API key on every plan including Free (CONFIRMED) | Community-sourced data: provenance caution |
| **ZeroBounce** | 100/month (CONFIRMED) | Yes | — |
| **Bouncer** | 100 one-time, no card needed (CONFIRMED) | Yes | — |
| **NeverBounce** | 1,000 one-time trial (ASSUMED) | Yes | — |
| **Seamless.AI Free** | 50 **lifetime** credits (via [lindy.ai](https://lindy.ai/blog/seamless-ai-pricing), ASSUMED) | No. The API needs a separate licence plus org credits arranged through sales ([seamless.ai](https://seamless.ai/news/releases/api), CONFIRMED) | — |

**Stacking free tiers** (Hunter 50 + Apollo free + PDL 100 + verifier freebies) gives about **150–250 enriched contacts a month at $0**. That is enough for a pilot. Two cautions:
- Each vendor's terms bind each account. Don't open multiple free accounts with the same vendor to multiply credits; that breaches typical ToS.
- Free tiers can change without notice.

**Monthly cost compared with Seamless.AI**

| Option | Monthly cost | Contacts per month | API? |
|---|---|---|---|
| **Seamless.AI Basic** | **$147/month billed yearly** ($1,764/year). Only shown after signup; Pro and Enterprise are quote-only. Via [lindy.ai](https://lindy.ai/blog/seamless-ai-pricing), ASSUMED (no official public price page). | 3,000 credits **per year**, about 250 a month | **No** self-serve API |
| Free stack (Scenario A) | $0 | about 150–250 | Yes |
| **Hunter Starter (recommended)** | $49 monthly / $34 billed yearly | up to 2,000 finds, or 4,000 verifications | Yes |
| Apollo Basic + Bouncer | about $73 | about 2,500 credits | Yes |
| PDL + Bouncer (500 records) | about $148 | 500 enriched records | Yes |

**Result**: the recommended stack costs about **one-third of Seamless Basic** ($49 vs $147) and offers about **8x the monthly email volume**. It also has a documented API, which Seamless reserves for licensed org accounts.

What Seamless includes that the stack lacks: phone reveals and a broad real-time person-search UI across all industries. See section 6 for the limits of a self-built tool.

---

## 6. Honest coverage gap: what a do-it-yourself stack cannot replace

All figures in this section are ASSUMED estimates for planning.

| Need | DIY stack (SEC + CSV + Hunter) | Large contact database (ZoomInfo, Apollo, Seamless) |
|---|---|---|
| **RIA firm universe** | **Strong.** About 15,000+ SEC-registered advisers with AUM, employees, accounts, website and phone, which is authoritative and free. | Similar or weaker for RIA-specific fields such as AUM |
| **State-registered RIAs** (about 15,000–17,000 small firms) | **Weak.** No bulk file, so it depends on CSV and manual IAPD lookups. | Partial |
| **Named decision-maker at an RIA** (principal, CCO, COO) | Medium. The monthly file has **no individual names** (Schedule A owners are in the historical ADV CSVs and IAPD, not the monthly report). Hunter Domain Search for small firms often returns 0–5 emails, many of them generic (info@). | High: titles, org charts |
| **Law firms** | **Weak to medium.** No free authoritative bulk source; the bar directories are off-limits. It relies on Places (live only), the user's CSV and firm sites. | High |
| **Direct dials and mobiles** | **None.** Hunter does not sell phones; Apollo charges 8 extra credits for a mobile. | Core feature |
| **Job-change and intent signals; recruiting senior marketing executives** | **None** beyond the user's own LinkedIn export. PDL or Coresignal could add titles and history later. | Core feature |
| **Email find rate** for a named person at a known domain | About 40–65% returned with a usable confidence. **15–35% of professional-services domains are accept-all**, so the result cannot be confirmed. | About 60–80%, still subject to the same accept-all limits |
| **Scale** | Hundreds of verified contacts a month for about $49 | Tens of thousands a month at roughly 20–30x the cost |

**A self-built tool cannot replicate a proprietary contact database.**

- ZoomInfo, Apollo and Seamless combine contributed data, crawling, phone validation and research teams across hundreds of millions of profiles. They also maintain those profiles continuously. That compilation is their product and is protected by contract.
- SOAR Lead Gen will **orchestrate** licensed lookups. It will **not** own a comparable contact graph.
- Any contacts stored stay governed by the source vendor's terms. With Hunter that means internal use, with the user as data controller.
- Contacts decay at roughly 20–30% a year (ASSUMED), so they need periodic re-verification.

**Bottom line**: the DIY stack is strong for **RIA firm targeting**, which is the primary ICP, because the SEC data is better than most commercial sources there. It is **adequate for small-volume, high-touch outreach** to law and professional-services firms the user already knows or can name. It **cannot replace** a large database for these:
- mobile phones,
- org-chart depth,
- job-change and intent signals,
- cold discovery of individual lawyers, and
- marketing-executive recruiting at scale.

Revisit Apollo (Scenario C) or PDL (Scenario D) when monthly volume or the recruiting lane justifies about $70–150 a month.

---

## 7. Build notes for the engineering agents

- Use one `ContactEnrichmentProvider` interface:
  - `findEmails(domain)`
  - `findEmail(first, last, domain)`
  - `verify(email)`
- Ship `MockProvider` as the default. `HunterProvider` is enabled when the env var `HUNTER_API_KEY` is set **and** the admin setting `provider_approved=true` is on.
- Store per field: `source` (sec_adv | csv | hunter | user), `source_url`, `retrieved_at`, `licence_note`. Record verification status with `checked_at`.
- Add a suppression list and opt-out handling. Re-verify emails older than 90 days before export.
- SEC importer:
  - Accepts a `.zip`, `.xlsx` or `.csv` upload.
  - Detects headers dynamically and uses an alias map.
  - Filters on `Main Office State`, `5F(2)(c)` ranges and `5A` employee bands.
  - Stamps the file month on every record.

---

## Sources

Official and primary:
- [SEC adviser monthly data](https://sec.gov/help/foiadocsinvafoiahtm.html)
- [SEC Form ADV data](https://www.sec.gov/foia-services/frequently-requested-documents/form-adv-data)
- [Form ADV Part 1A](https://www.sec.gov/files/formadv-part1a_1.pdf)
- [SEC developer fair access](https://www.sec.gov/developer)
- [data.gov listing](https://catalog-beta.data.gov/dataset/information-about-registered-investment-advisers-and-exempt-reporting-advisers)
- [FINRA BrokerCheck permitted uses](https://www.finra.org/investors/investing/working-with-investment-professional/about-brokercheck/permitted-uses)
- [NASAA IAR reports](https://www.nasaa.org/industry-resources/investment-advisers/resources/iar-reports/)
- [Google Maps pricing](https://developers.google.com/maps/billing/pricing)
- [Google Maps service terms (archived 2026-06-10)](https://cloud.google.com/archive/maps-platform/terms/maps-service-terms-20260610)
- [OpenCorporates API docs](https://api.opencorporates.com/documentation/Home)
- [LinkedIn API access](https://learn.microsoft.com/en-gb/linkedin/shared/authentication/getting-access)

Vendors:
- [Apollo API pricing](https://docs.apollo.io/docs/api-pricing)
- [Apollo API terms](https://www.apollo.io/terms/api)
- [Hunter pricing](https://hunter.io/pricing)
- [Hunter ToS](https://www.hunter.io/terms-of-service)
- [Hunter statuses](https://help.hunter.io/en/articles/6103281-what-are-the-possible-verification-statuses-for-an-email)
- [PDL pricing](https://docs.peopledatalabs.com/docs/pricing-detail)
- [Lusha API](https://docs.lusha.com/user-guide/lushas-api/all-there-is-to-know-about-lushas-api)
- [Cognism API](https://help.cognism.com/hc/en-gb/articles/37383359556498)
- [Coresignal pricing](https://docs.coresignal.com/pricing)
- [Seamless.AI API](https://seamless.ai/news/releases/api)
- [ZeroBounce pricing](https://zerobounce.net/pricing)
- [ZeroBounce status codes](https://www.zerobounce.net/docs/email-validation-api-quickstart/v2-status-codes)
- [NeverBounce API](https://developers.neverbounce.com/v3.0/reference/single)
- [Kickbox README](https://cdn.jsdelivr.net/npm/kickbox@2.0.4/README.md)
- [Bouncer pricing](https://www.usebouncer.com/pricing/)
- [Bouncer info](https://www.usebouncer.com/llm-info/)

Secondary:
- [cleanlist.ai Apollo guide](https://www.cleanlist.ai/blog/2026-10-15-apollo-api-guide)
- [cleanlist.ai NeverBounce pricing](https://www.cleanlist.ai/blog/2026-07-17-neverbounce-pricing-guide)
- [ZwillGen on hiQ](https://www.zwillgen.com/alternative-data/hiq-v-linkedin-wrapped-up-web-scraping-lessons-learned/)
- [enrich.so on ZoomInfo](https://enrich.so/blog/zoominfo-pricing-breakdown)
