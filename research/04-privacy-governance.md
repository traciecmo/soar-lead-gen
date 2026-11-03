# 04 — Privacy, Security & Data Governance: SOAR Lead Gen

**Owner:** Privacy, Security & Data Governance agent
**Prepared:** 2026-10-26
**Scope:** B2B contact intelligence on decision-makers at US wealth, law and professional-services firms, plus marketing executives it may recruit. Outreach is draft-only and never auto-sent. Multi-tenant SaaS is planned for later.

> **Not legal advice.** This is product-governance research. It does not establish that the product complies with any law. Every item marked **[COUNSEL]** needs review by a licensed attorney before launch. The **[COUNSEL]** items are most important before (a) any phone or SMS feature, (b) any multi-tenant or resale offering, and (c) any processing of California, EU or UK contacts.

**Legend**
- **CONFIRMED**: verified this session against the cited primary or regulator source, or against a reputable law-firm summary of the enrolled bill text (noted where that applies).
- **ASSUMED**: drawn from general knowledge, from secondary sources, or from a source I could not open. Verify it.
- Quotes are kept under 15 words.

Some sources could not be fetched because of allowlist or robots blocks: Texas statute pages for ch. 509, 521 and 541, LinkedIn's User Agreement and help pages, and the Vermont statute. In those cases I used the Texas AG and SOS pages, bill analyses, or law-firm summaries, and flagged them.

---

## Part A — Legal landscape

### 1. CAN-SPAM Act (FTC): commercial email

**CONFIRMED** (FTC, *CAN-SPAM Act: A Compliance Guide for Business*, https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)
- **It applies to B2B email.** The FTC guide says: "The law makes no exception for business-to-business email."
- **Requirements:**
  - Header information must be accurate.
  - Subject lines must not be deceptive.
  - The message must be identified as an ad.
  - It must include a valid physical postal address.
  - It must include a clear opt-out.
- **Opt-out mechanics:**
  - The opt-out mechanism must work for at least **30 days** after sending.
  - Opt-outs must be honored within **10 business days**.
  - No fee, and no information beyond an email address, may be required to opt out.
- **Opted-out addresses** may not be sold or transferred, except to a vendor helping with compliance.
- **Penalties** run up to **$53,088 per email** (figure as of the FTC's Jan 2024 update; it is adjusted annually).
- **Liability is shared.** The advertised company and the sender can both be liable, and a company cannot contract the obligation away.

**Implications for SOAR Lead Gen**
- Draft-only does not remove obligations. The user still sends the email, so the drafts must make compliance easy:
  - The template footer must include a postal address and opt-out language.
  - Opt-outs must be captured back into suppression quickly, well inside 10 business days. Target: same day.
- If later versions send email through the platform, the tenant *and* SOAR Lead Gen may both be exposed. **[COUNSEL]**

### 2. TCPA / FCC and the FTC Telemarketing Sales Rule: calls and texts

**CONFIRMED**
- **Autodialed or prerecorded calls to wireless numbers** are unlawful without the called party's prior express consent or an emergency purpose. This applies whether or not the number is on the DNC list. (FCC, https://www.fcc.gov/encyclopedia/national-do-not-call-list-wireless-phones)
- **The National DNC registry protects "residential subscribers"** and "does not preclude calls to businesses." However:
  - The FCC declined to exempt home-based businesses and reviews those calls case by case.
  - Business numbers registered by mistake are not treated as violations.
  - Source: FCC 2005 Order, 70 FR 19330, https://www.govinfo.gov/content/pkg/FR-2005-04-13/html/05-7346.htm
- **FCC 2024 consent-revocation order (FCC 24-24)**, effective April 11, 2025 (Brownstein summary, https://www.bhfs.com/insight/fcc-announces-effective-date-for-new-revocation-of-consent-order/):
  - Consumers may revoke consent "in any reasonable manner."
  - Keywords such as STOP, QUIT, END and REVOKE are conclusive.
  - Do-not-call and revocation requests must be honored within **10 business days**.
  - One confirmation text with no marketing content is allowed.
- **The "revoke-all" provision, 47 CFR 64.1200(a)(10)**, means a revocation applies to all of a sender's unrelated robocalls and robotexts. Its effective date has been waived twice:
  - first to April 11, 2026;
  - then to **January 31, 2027** (DA 26-12, January 6, 2026).
  - Source: Burr & Forman, https://www.burr.com/telephone-consumer-protection-act/the-fcc-delays-effective-date-of-tcpa-revoke-all-rule-until-january-31-2027
- **FTC Telemarketing Sales Rule, 2024 amendments.** The TSR's misrepresentation prohibitions now extend to B2B calls, and telemarketers must keep records of whether each call is to a consumer or a business. (Hunton, https://www.hunton.com/insights/legal/telemarketing-sales-rule-changes-remove-exception-for-business-to-business-calls-and-impose-new-recordkeeping-requirements)

**ASSUMED**
- After *Facebook v. Duguid* (2021), "ATDS" is read narrowly. However, the prerecorded/artificial-voice rules (which can include AI voice) and many state "mini-TCPAs" are broader.
- A mobile phone used for business can still be treated as residential or wireless for TCPA purposes. **[COUNSEL]**

**Implications**
- Store `phone_line_type` (mobile / landline / VoIP / unknown) and `phone_usage` (business / personal / unknown).
- No auto-dial, no prerecorded or AI voice, and no bulk SMS in the MVP.
- Any manual click-to-call must:
  - check org suppression;
  - check DNC status (a future integration);
  - check local calling hours.

### 3. Texas

#### 3a. Texas Data Privacy and Security Act (TDPSA), Bus. & Com. Code ch. 541

**CONFIRMED**
- Effective **July 1, 2024**.
- Controllers must respond to requests within **45 days**, extendable once by 45 days.
- Rights covered: access, correction, deletion, and opt-outs of targeted advertising, sale and profiling.
- Businesses that meet the SBA "small business" definition are generally exempt, but must still get consent before *selling* sensitive data.
- Source: Texas AG, https://www.texasattorneygeneral.gov/consumer-protection/file-consumer-complaint/enforcing-privacy-and-data-security-laws-protect-texans/texas-data-privacy-and-security-act

**CONFIRMED via secondary source** (statute page was blocked)
- The definition of "consumer" excludes individuals "acting in a commercial or employment context." (Bradley, https://www.bradley.com/insights/publications/2023/07/dont-mess-with-texas-or-its-cybersecurity-and-data-privacy-laws)
- **Result:** B2B contact data about a person in their professional role is generally outside TDPSA consumer rights.

**ASSUMED**
- Fractional Impact likely qualifies as an SBA small business.
- Records that slip into personal context are not B2B. Examples: personal email, home address, personal mobile. Minimizing those fields keeps the product in the B2B carve-out. **[COUNSEL]**

#### 3b. Texas Data Broker Law, Bus. & Com. Code ch. 509 (SOS registration)

**CONFIRMED** (Texas AG, https://texasattorneygeneral.gov/es/node/259076)
- Data brokers must register annually with the **Texas Secretary of State**.
- They must post a conspicuous website notice saying they are a data broker.
- They must maintain a comprehensive security program under §509.007.
- Exemptions include:
  - employee data;
  - publicly available information;
  - FCRA consumer reporting agencies;
  - GLBA-covered data.
- Penalties: at least $100 per day, capped at $10,000 per 12 months, plus unpaid fees.

**SB 2121 (89th Leg., 2025), effective Sept 1, 2025** (bill analysis https://capitol.texas.gov/tlodocs/89R/analysis/html/SB02121F.htm; WilmerHale https://www.wilmerhale.com/en/insights/blogs/wilmerhale-privacy-and-cybersecurity-law/20250904-texas-expands-and-modifies-data-broker-registration-law)
- The definition **dropped the "principal source of revenue" test**.
- A data broker is now an entity that collects, processes, or transfers personal data it "did not collect directly from the individual."
- The chapter applies if, in a 12-month period, the entity:
  - earns more than 50% of revenue from processing or transferring such data, **or**
  - earns revenue from processing or transferring such data about **more than 50,000 individuals**.
- Excluded: service providers, government, nonprofits, consumer reporting agencies and financial institutions.

**Analysis (ASSUMED, [COUNSEL])**
- **Fractional Impact using the data for its own prospecting**, without selling it, probably does not *derive revenue from* processing or transferring that data. It would then fall outside the thresholds even though it holds indirectly collected data. However, "revenue from processing" could be read broadly.
- **A future multi-tenant SOAR Lead Gen** that *supplies* contact data to tenants (a shared enrichment database) could plausibly meet the 50,000-individual test. Tenants that import *their own* data, processed by SOAR Lead Gen on their instructions, point toward the **service-provider exclusion**. That only holds if SOAR Lead Gen has contracts saying so and does not pool tenant data.
- **Design decision: no cross-tenant data pooling and no "network" database without counsel sign-off.**

#### 3c. Texas telemarketing, Bus. & Com. Code ch. 302 (registration) and ch. 304 (Texas no-call)

**CONFIRMED** (ch. 302 text, https://tcss.legis.texas.gov/resources/BC/htm/BC.302.htm)
- Telephone solicitors must register with the **Texas SOS**. The fee is $200 and a **$10,000 security** is required (§§302.106–.107).
- Exemptions include:
  - §302.056, a narrow B2B exemption covering only purchasers who buy for resale or manufacturing;
  - §302.058, current or former customers of a business using the same name for at least 2 years;
  - §302.059, calls with no sale completed during the call;
  - §302.061, isolated transactions.

**CONFIRMED** (Paul Hastings, https://paulhastings.com/insights/ph-privacy/marketing-texts-in-texas-sb-140-broadens-state-telemarketing-regulations)
- **SB 140 (eff. Sept 1, 2025)** extended "telephone solicitation" to **text messages**.
- It made ch. 304 violations actionable under the **DTPA** (private right of action).
- It added a DTPA cause of action for ch. 305.

**ASSUMED**
- A fractional-CMO service is not "resale/manufacturing," so the §302.056 B2B exemption likely does **not** apply.
- §302.059 (no sale completed on the call) may cover discovery calls that only book a meeting. **[COUNSEL]**
- **Outbound calling or texting into Texas at scale needs a ch. 302 analysis first.**

### 4. California

#### 4a. CCPA/CPRA

**CONFIRMED**
- The B2B (and HR) partial exemption **expired January 1, 2023**. B2B contact data now carries full rights:
  - privacy notice;
  - access;
  - deletion;
  - correction;
  - opt-out of sale or sharing;
  - limit the use of sensitive personal information;
  - CPRA-compliant service-provider contracts.
  - Source: Foley, https://www.foley.com/en/insights/publications/2022/09/ccpa-b2b-employment-information-exceptions-ending
- **Revenue threshold** is **$26,625,000**, CPI-adjusted from $25M, effective January 1, 2025. (CPPA, https://www.cppa.ca.gov/regulations/cpi_adjustment.html)
- Other "business" triggers (statutory): buying, selling or sharing personal information of 100,000 or more consumers or households, **or** earning at least 50% of revenue from selling or sharing personal information.
- **Notice at collection** (11 CCR §7012, https://law.cornell.edu/regulations/california/11-CCR-7012):
  - **(h)** A business that neither collects directly from the consumer nor sells or shares the data does not need a Notice at Collection. It still needs a privacy policy.
  - **(i)** A registered data broker may rely on its registration link instead.
  - **(e)** Required contents: categories collected, purposes, whether data is sold or shared, retention period, and links.

**ASSUMED**
- Statutory request timelines:
  - 45 days to respond to know, delete and correct requests, extendable by 45 days (Civ. Code §1798.130).
  - Opt-out of sale or sharing honored within 15 business days (11 CCR §7026).
- **Fractional Impact today is likely *below* CCPA thresholds.** However:
  - A multi-tenant SOAR Lead Gen could cross 100,000 consumers.
  - Tenants (e.g., larger RIAs) may be covered "businesses" that need SOAR Lead Gen to act as their **service provider**, which requires CCPA §7051 contract terms.
  - **Build CCPA-grade rights workflows now. [COUNSEL]**

#### 4b. Delete Act (SB 362) and DROP

**CONFIRMED** (CPPA/CalPrivacy, https://cppa.ca.gov/data_brokers; statute https://cppa.ca.gov/regulations/pdf/data_broker_reg_delete_act_statute_eff_20260101.pdf; https://privacy.ca.gov/drop-for-data-brokers/)
- **Who is a data broker:** a business that "knowingly collects and sells to third parties" personal information of a consumer with whom it has no **direct relationship**.
- **Exclusions:** FCRA, GLBA, IIPPA and certain HIPAA-related entities, to the extent covered.
- **Registration:** annual, January 1–31. The fee is **$6,000** for 2026.
- **DROP obligations from August 1, 2026:**
  - Access DROP **at least every 45 days** and process deletions within 45 days.
  - Keep deleting that consumer's data every 45 days afterwards.
  - Do **not sell or share** new personal information of that consumer.
- **Penalties:**
  - $200 per day for failing to register;
  - **$200 per day per request** not processed.
- **Upcoming:**
  - AB 883 sets a **30-day** processing window from January 1, 2027.
  - Independent audits start **January 1, 2028**, then every 3 years.

**Analysis (ASSUMED, [COUNSEL])**
- **Fractional Impact using data internally:** it does not *sell* the data, so it is likely **not** a Delete Act data broker.
- **A SaaS where tenants import their own data:** SOAR Lead Gen processes for the tenant and does not sell, so it is likely not a broker. The tenant collected the data, so the tenant decides.
- **SOAR Lead Gen becomes a likely broker if it:**
  - provides or licenses its own contact database to tenants for value; or
  - lets tenant A's data enrich tenant B.
- **Even when not a broker,** consider *voluntarily* screening against DROP-sourced deletion lists. That is only possible if registered; non-brokers cannot access DROP. Track this as a roadmap question.

### 5. Other states: B2B carve-outs and data broker registries

| State | Comprehensive law excludes commercial or employment context? | Data broker registry |
|---|---|---|
| California (CCPA) | **No.** B2B exemption expired January 1, 2023 (CONFIRMED) | Yes: CalPrivacy and DROP (CONFIRMED) |
| Texas (TDPSA) | **Yes** (CONFIRMED via Bradley) | Yes: Texas SOS, ch. 509 (CONFIRMED) |
| Virginia (VCDPA) | Yes (ASSUMED, widely reported) | No |
| Colorado (CPA) | Yes (ASSUMED) | No |
| Connecticut (CTDPA) | Yes (ASSUMED) | No |
| Oregon (OCPA) | Yes, consumer excludes commercial or employment context (ASSUMED, verify) | **Yes:** DCBS/DFR registry, ORS 646A.593, $600 fee (CONFIRMED, https://dfr.oregon.gov/laws-rules/Documents/fsr03-2024_rule-order.pdf) |
| Vermont | Comprehensive law status: verify | **Yes:** SOS registry under 9 V.S.A. §2430/2446, covering those who "sell or license" brokered PI. Due January 1–31 (CONFIRMED, https://sos.vermont.gov/corporations/other-services/data-brokers/) |
| Other comprehensive-law states (e.g., Utah, Iowa, Tennessee, Montana, Delaware, NJ, NH, etc.) | Mostly yes (ASSUMED). **Verify each, especially NJ and Delaware** | Generally no |

**Takeaway:** California is the outlier. Treat California records as carrying full rights. The registries (CA, TX, OR, VT) only matter if SOAR Lead Gen *sells or licenses* data.

### 6. GDPR / UK GDPR / PECR (if EU or UK contacts appear)

**CONFIRMED**
- **GDPR Art. 14(3)**, for data not obtained from the person: notice is due "at the latest within one month." If the data is used to contact the person, notice is due at the first communication at the latest. **Art. 14(5)(b)** has a narrow disproportionate-effort exception. (https://gdpr-info.eu/art-14-gdpr/; UK text https://www.legislation.gov.uk/eur/2016/679/article/14/adopted)
- **ICO B2B guidance** (https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/):
  - Emailing **corporate subscribers** does not need PECR consent. The sender must be identified and give an opt-out.
  - **Sole traders and some partnerships** need consent or the soft opt-in. When unsure, treat the contact as an individual.
  - Named-person business emails are personal data under UK GDPR.
  - Legitimate interests requires the **three-part test**. Keep objectors suppressed rather than deleted.
  - Live B2B calls must be screened against TPS and CTPS.
  - The guidance is under review following the Data (Use and Access) Act 2025.

**Recommendation**
- Store `jurisdiction_country`, and **block outreach drafting by default for EU, EEA and UK records** until:
  - (a) a documented Legitimate Interests Assessment exists;
  - (b) the first-touch template includes Art. 14 notice content;
  - (c) the record is classified as corporate subscriber or sole trader (UK).
- EU or UK storage also raises data-transfer questions for a US SaaS. **[COUNSEL]**

### 7. Sector-specific considerations

- **Law firms (CONFIRMED in substance):** ABA Model Rule 7.3 governs **lawyers** soliciting prospective **clients** for legal services, including live person-to-person contact for pecuniary gain. (ABA, https://www.americanbar.org/news/abanews/aba-news-archives/2022/04/aba-issues-guidance-on-live-person-lawyer-solicitation/)
  - It does not restrict a *non-lawyer vendor* soliciting lawyers.
  - Caveat (ASSUMED): the fractional-CMO's **deliverables** to law-firm clients must comply with Rules 7.1–7.3 and the Texas Disciplinary Rules (Part VII).
  - If SOAR Lead Gen ever drafts outreach *for a law firm to prospective clients*, the 7.3 limits apply to that use. **[COUNSEL]**
- **Financial advisers (ASSUMED):** no rule restricts *receiving* vendor outreach.
  - SEC Marketing Rule (206(4)-1) and FINRA 2210 govern the adviser's or broker's *own* communications. They matter only if SOAR Lead Gen drafts content for an RIA to send to *its* prospects.
  - RIA tenants may also be GLBA "financial institutions." Treat any client (not prospect) data they upload as GLBA-sensitive and out of scope for the MVP.

### 8. Recruitment use (marketing executives)

**CONFIRMED**
- The EEOC notes the ADEA does not bar asking for age, but such requests are "closely scrutinize[d]." Employers "must not use such information to discriminate." This applies to graduation-year inquiries too. (EEOC informal letter, https://www.eeoc.gov/node/130365)
- **FCRA (FTC)** (https://ftc.gov/business-guidance/resources/what-employment-background-screening-companies-need-know-about-fair-credit-reporting-act):
  - A company that provides third parties with information about people for hiring decisions may be a **consumer reporting agency** "even if it doesn't see itself that way."
  - Information on "character, general reputation, personal characteristics, or mode of living" counts.

**ASSUMED / [COUNSEL]**
- Title VII, ADEA and ADA apply to employers, and generally at a 15-employee threshold (20 for ADEA). Fractional Impact may fall under these thresholds. Tenants may not, and state laws (e.g., Texas Labor Code ch. 21) can differ. Design for compliance regardless.
- **Do not store or infer protected characteristics or proxies:**
  - age, birth date or graduation year;
  - photos;
  - gender or pronoun inference;
  - ethnicity from name;
  - religion;
  - disability;
  - national origin;
  - marital or family status.
- Education may be stored as *degree and institution only, without dates*.
- **FCRA risk arises if SOAR Lead Gen (a third party) provides tenants with assembled reports used to decide eligibility for employment, including independent-contractor engagements.**
  - Courts and the FTC have applied FCRA to some contractor contexts.
  - The MVP must not offer candidate scoring, "fit" or "risk" assessments, criminal, credit or litigation lookups, or social-media vetting for hiring.
  - The recruit pipeline should be a contact-and-notes tool only.
- **Independent contractors:** treat recruiting fractional marketers as employment-like for anti-discrimination hygiene. Some state and local laws protect contractors.

### 9. Platform terms and data licenses as governance

- **LinkedIn** (ASSUMED; LinkedIn's User Agreement and help pages could not be fetched due to robots and allowlist blocks):
  - The User Agreement prohibits scraping, bots, browser extensions that automate activity, and copying profile data.
  - LinkedIn actively litigates and restricts accounts (e.g., the *hiQ* case ended in a judgment for LinkedIn on contract claims in 2022).
  - **Rules:**
    - No LinkedIn scraping or automation.
    - Store only a user-pasted profile URL.
    - Store manually transcribed facts, with `source=linkedin_manual`.
    - Do not bulk-store LinkedIn content.
- **Data providers** (Apollo, ZoomInfo, Clearbit/HubSpot, PDL, etc.) (ASSUMED; license terms vary):
  - Licenses usually restrict redistribution, export, sharing with third parties or tenants, and retention after termination.
  - Some require purging on contract end or refreshing data within a set window.
  - **Store `source_license_id`** on every record and enforce the license's export and retention flags.
  - Never commingle licensed data across tenants. **[COUNSEL]** on each license.

### 10. Security and retention

**ASSUMED** (well established)
- **FTC Act §5** reaches unreasonable data security as an unfair practice. The FTC Safeguards Rule (GLBA) applies to financial institutions, possibly including RIA tenants for *their* customer data.

**CONFIRMED**
- **Texas breach notice:** notify the **Texas AG within 30 days** of determining a breach affecting **250 or more Texans**, effective September 1, 2023 (SB 768; Constangy, https://constangy.com/constangy-cyber-advisor/texas-amends-data-breach-reporting-requirements).

**ASSUMED**
- Individual notice is due within 60 days (Bus. & Com. Code §521.053).
- "Sensitive personal information" is name plus SSN, driver's license, financial account or health data, among others. Business contact data alone usually does not trigger notice, but personal mobile numbers and emails plus other fields can raise risk under other states' laws.
- Ch. 509 data brokers also need a written security program (§509.007).

**Retention:** minimization is the best defense, under FTC data-minimization enforcement trends and the CCPA §7012 retention-disclosure duty.

---

## Part B — GOVERNANCE SPEC (software requirements)

Severity: **MUST** = MVP blocker. **SHOULD** = MVP target. **LATER** = before multi-tenant GA.

### B1. Provenance fields (MUST, on every person, contact-point and organization record)

| Field | Type | Notes |
|---|---|---|
| `source_type` | enum: `manual_entry`, `user_import_csv`, `provider_api`, `public_website`, `referral`, `inbound`, `linkedin_manual`, `event` | Required. No "unknown" allowed on new records. |
| `source_detail` | text | URL, file name, provider name, or event name |
| `source_license_id` | FK → `data_licenses` | Required when `source_type=provider_api` |
| `retrieved_at` | timestamp | Required |
| `last_verified_at` | timestamp | Updated on re-verification |
| `collected_by_user_id` | FK | Who added it |
| `tenant_id` | FK | Hard partition key; no cross-tenant joins |
| `jurisdiction_country`, `jurisdiction_state` | ISO codes | Derived from the business address, or from the person's location if known |
| `context` | enum: `business`, `personal`, `unknown` | Per contact point; personal points are restricted |
| `lawful_basis` | enum: `legitimate_interest_b2b`, `consent`, `existing_relationship`, `n/a_us` | Required for EU or UK records |
| `lia_ref` | FK to the LIA document | Required for EU or UK before drafting |
| `basis_notes` | text | Free text for counsel or audit |
| `purpose` | enum: `client_prospect`, `recruit_prospect`, `partner` | Drives retention and feature gates |

**`data_licenses` table:** `provider`, `contract_ref`, `allows_export` (bool), `allows_tenant_sharing` (bool), `max_retention_days`, `purge_on_termination` (bool), `attribution_required`, `expires_at`.

**Contact points:** `email` holds address, `context` and `deliverability_status`. `phone` holds E.164 number, `line_type` (mobile/landline/voip/unknown), `usage` (business/personal/unknown), `dnc_checked_at` and `dnc_status`.

### B2. Suppression model (MUST)

1. **Org-level (tenant) global suppression list**, table `suppressions`:
   - `tenant_id`;
   - `key_type` (`email_hash`, `domain`, `phone_hash`, `person_fingerprint`);
   - `key_hash`: SHA-256 with a per-tenant salt, over a normalized value (lowercase or trimmed email; E.164 phone; registrable domain);
   - `reason` (`opt_out_email`, `opt_out_call`, `stop_text`, `deletion_request`, `do_not_contact_request`, `legal_hold`, `client_conflict`, `bounced_hard`, `manual`);
   - `scope` (`all_channels`, `email`, `phone`, `sms`);
   - `source_event_id`, `created_at`, `created_by`.
   - Suppressions **never expire** by default.
2. **Person-level `do_not_contact` flag** with reason and scope, enforced in the UI and at draft generation.
3. **Domain suppression** covers firm-wide requests ("don't contact anyone at our firm") and **existing clients or conflicts**, which matters for law firms.
4. **Tombstones:**
   - On deletion, keep only `{tenant_id, key_type, key_hash, reason=deletion_request, deleted_at}`. No plain-text PII.
   - Every import, enrichment or manual-add path **must check tombstones and suppressions before insert**. Matches are rejected and logged as `blocked_reimport`.
5. **Enforcement points:**
   - draft generation (hard block);
   - copy-to-clipboard or "open in mail client";
   - export;
   - enrichment;
   - CSV import (pre-flight report).
6. **SLA:** opt-outs entered or ingested reach suppression **within 1 business day**, well inside the 10-business-day limits under CAN-SPAM and FCC 24-24. Show a banner if an opt-out is pending for more than 2 business days.
7. **Cross-tenant:** no shared suppression in the MVP. **LATER:** an optional platform-wide "global do-not-contact" for requests addressed to SOAR Lead Gen itself. **[COUNSEL]**

### B3. Data subject request (DSR) workflow (MUST: log and manual fulfilment; SHOULD: tooling)

- **`privacy_requests` table:**
  - `id`, `tenant_id`;
  - `type` (`access`, `delete`, `correct`, `opt_out_sale_share`, `do_not_contact`, `object_gdpr`);
  - `requester_identifier_hash`, `channel`, `received_at`;
  - `jurisdiction`, `verification_status`;
  - `due_at`, `extended_due_at`, `extension_reason`;
  - `status`, `completed_at`, `response_ref`, `handled_by`.
- **Deadlines computed automatically:**

| Request | Deadline |
|---|---|
| CCPA know, delete or correct | 45 days, with one 45-day extension and notice (ASSUMED statutory) |
| CCPA opt-out of sale or sharing | 15 business days |
| TDPSA | 45 days plus 45 (CONFIRMED) |
| GDPR | 1 month (+2 for complex requests) (ASSUMED Art. 12(3)) |
| Email opt-out | 10 business days (CONFIRMED) |
| TCPA revocation | 10 business days (CONFIRMED) |
| Default for unknown jurisdiction | the strictest applicable: 30 days |

- **Delete:**
  - hard-delete PII across records, notes, drafts, activity and search indexes;
  - write a tombstone;
  - purge from backups on the normal rotation (document the backup TTL, ≤35 days);
  - notify service providers (enrichment vendors) where required.
- **Correct:** a field-level edit with `corrected_via_request_id` in the audit log.
- **Access:** an export of the person's record plus provenance, as JSON or PDF.
- **Records:** keep DSR logs for **24 months** (CCPA §7101 recordkeeping; ASSUMED).

### B4. Notice-at-collection / privacy notice template (**[COUNSEL]: draft only**)

Publish this on fractionalimpact.co as a "Business Contact Privacy Notice." Link it in every outreach email footer.

> **How we use business contact information.** Fractional Impact collects professional contact information (name, title, employer, business email, business phone, business address, professional profile URLs, and notes about business interests) from public business sources, data providers we license, referrals, events, and from you. We use it to contact professionals about our marketing services and, where relevant, about professional opportunities. We **do not sell or share** this information for cross-context behavioral advertising. We keep prospect records for up to [18] months after our last meaningful interaction, then delete them, except for a minimal record needed to honor your opt-out. You may request access, correction, or deletion, or ask us not to contact you, at [privacy@fractionalimpact.co] or [form URL]. We respond within the time required by applicable law. Residents of the EU/UK: [Art. 14 details — controller identity, purposes, legitimate interest, categories, source, retention, rights, right to complain to a supervisory authority].

**Email footer snippet (MUST, auto-inserted in drafts):** sender name and company, physical postal address, "Not interested? Reply 'unsubscribe' or click [link] and we won't email you again," and a link to the notice.

### B5. Retention defaults (MUST be configurable per tenant; these are the defaults)

| Record state | Default retention | Action |
|---|---|---|
| Unqualified prospect, no engagement | **12 months** after `retrieved_at` | Purge, without a tombstone unless suppressed |
| Engaged but not converted | **18 months** after last interaction | Purge |
| Recruit prospect, not engaged | **12 months** | Purge |
| Recruit, engaged or interviewed | **24 months** after last contact (ASSUMED alignment with EEOC record-retention practice; **[COUNSEL]**) | Purge |
| Converted to client | Moves to the CRM/client system, outside prospecting retention | — |
| Provider-licensed fields | `min(default, license.max_retention_days)`; purge on license termination if flagged | Field-level purge |
| Suppressions and tombstones | Indefinite (hashed only) | — |
| Audit logs | 24 months (security events 12 months hot plus 12 cold) | — |
| Drafts not sent | 90 days | Purge |
| Personal-context contact points | Do not store by default. If stored, 6 months | Purge |

Retention runs as a nightly job. A purge report is written to the audit log, and users are warned 14 days before a record is purged.

### B6. Export restrictions (MUST)

- Export is role-gated (`admin` only by default). Every export is audit-logged with its row count, fields and purpose.
- Fields from `source_license_id` with `allows_export=false` are **stripped** from exports.
- Suppressed and do-not-contact persons are excluded, or marked DO-NOT-CONTACT if the export is for suppression sync.
- Exports are capped at 1,000 rows by default; larger exports need admin confirmation and a reason.
- No export of `context=personal` contact points without admin override and a reason.
- Exports carry a watermark (tenant, user, timestamp) in a header row or comment.
- **No API or bulk-feed of data to other tenants or third parties.** This avoids data-broker classification.

### B7. Audit logging (MUST)

- Use an append-only `audit_events` table: `id`, `tenant_id`, `actor_user_id`, `actor_type` (user, system, job), `action`, `object_type`, `object_id`, `field_changes` (diff with PII values redacted to hashes), `ip`, `user_agent`, `request_id` and `occurred_at`.
- **Actions that must be logged:**
  - create, update or delete person;
  - import (with counts and blocked-reimport counts);
  - enrichment call (provider, fields returned);
  - draft generated;
  - draft copied or opened in mail;
  - export;
  - suppression added or removed (removal requires admin and a reason);
  - DSR state change;
  - retention purge;
  - role change;
  - login, MFA and failed auth;
  - license config change.
- Logs are tamper-evident (hash chain or write-once storage) and readable only by admins.

### B8. Security baseline (MUST)

- **Tenant isolation:** `tenant_id` on every row, plus row-level security or a mandatory query scope, plus tests.
- **Encryption:** TLS 1.2+ in transit and AES-256 at rest. Personal-context contact points get field-level encryption.
- **Access:** SSO or MFA for all users, least-privilege roles (admin, member, read-only) and session timeout.
- **Secrets** live in a vault. Provider API keys are stored per tenant and never shown in the UI after save.
- **LLM drafting:** send the minimum fields to the model. Do not send notes marked sensitive. Use a provider with no training on inputs and a zero/limited retention agreement. **[COUNSEL/vendor review]**
- **Backups:** encrypted, with TTL ≤35 days so deletions propagate.
- **Incident response runbook** includes Texas AG notice (30 days, 250+ Texans) and other state clocks, a vendor DPA list and annual review. If SOAR Lead Gen ever becomes a ch. 509 data broker, it must adopt a written security program meeting §509.007.
- **Logging and monitoring:** anomalous export volume alerts.

### B9. Jurisdiction gating (MUST)

- **EU, EEA and UK records:** drafting is blocked unless `lawful_basis` and `lia_ref` are set and the template includes Art. 14 content. UK records also need a `subscriber_type` (corporate or sole_trader).
- **California records:** a "CA" badge. DSR deadlines are applied. A notice link is mandatory in the template.
- **Unknown country:** a warning, and the record is treated as the strictest regime until resolved.

### B10. Recruitment-mode guardrails (MUST)

- Recruit records have a restricted field set: name, current title and employer, professional URLs, skills or tags, degree and institution (**no dates**), and notes.
- **No fields** for age, birth date, graduation year, photo or avatar, gender, ethnicity, religion, disability, family status, nationality or immigration status.
- Notes get a linter that warns on protected-trait terms (e.g., "young," "older," "pregnant," "accent").
- No scoring, ranking or "fit" models applied to recruits. No third-party background, credit, criminal or litigation data. The UI states that this is not a hiring decision tool.

### B11. Features that MUST NOT be built in the MVP

1. **Auto-send** of email, LinkedIn messages or sequences. Drafts only; a human sends from their own mail client.
2. **Auto-dial, predictive dialing, prerecorded or AI voice, or bulk or automated SMS.**
3. **Scraping**, including LinkedIn, or browser-extension automation of any third-party platform.
4. **Inferring sensitive or protected traits**: age, gender, race or ethnicity, religion, health, sexual orientation, political affiliation, income or net worth of an *individual*, or any proxy for these.
5. **Personal-email or personal-phone "finding" or enrichment** (reverse lookup of private contact data).
6. **Cross-tenant data pooling or a shared "network" contact database**, or selling or licensing data to anyone. This would trigger data-broker regimes in CA, TX, OR and VT.
7. **Candidate scoring, background screening or employment eligibility reports** (FCRA risk).
8. **Email open or click tracking pixels** in drafts. This is ASSUMED good practice: it avoids "sharing" and tracking questions and supports deliverability. Revisit this. **[COUNSEL]**
9. **Bulk outreach drafting for EU or UK records** without an LIA.
10. **Any feature that removes a suppression without an admin, a reason and an audit trail.**

### B12. Open questions for counsel ([COUNSEL] checklist)

1. Texas ch. 509 as amended by SB 2121: does internal-only prospecting use, or tenant-instructed SaaS processing, fall within the thresholds or the service-provider exclusion?
2. Texas ch. 302: does any planned outbound calling or texting require SOS registration and the $10,000 security? Do §302.059 or §302.061 apply?
3. Delete Act: confirm SOAR Lead Gen is not a "data broker" under each contemplated tenant and data-supply model.
4. CCPA: Fractional Impact's own status, and the service-provider contract terms for tenants.
5. TCPA: the treatment of business-used mobile numbers and any future AI-voice feature. Prepare for the revoke-all rule (January 31, 2027).
6. GDPR, UK GDPR and PECR: LIA template, Art. 14 template, transfer mechanism.
7. FCRA: confirm the recruit pipeline design does not make SOAR Lead Gen a CRA.
8. Data provider licenses: export, retention and tenant-sharing terms.
9. Final privacy notice, email footer and retention periods.
10. Law-firm and RIA tenant use: Rule 7.3 and Texas Part VII, SEC Marketing Rule and FINRA 2210 if SOAR Lead Gen drafts *their* client-facing outreach.

---

### Sources (primary or regulator first)
- FTC CAN-SPAM guide: https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business
- FCC wireless and DNC: https://www.fcc.gov/encyclopedia/national-do-not-call-list-wireless-phones
- FCC 2005 DNC order (70 FR 19330): https://www.govinfo.gov/content/pkg/FR-2005-04-13/html/05-7346.htm
- FCC revocation rules summaries: https://www.bhfs.com/insight/fcc-announces-effective-date-for-new-revocation-of-consent-order/ ; https://www.burr.com/telephone-consumer-protection-act/the-fcc-delays-effective-date-of-tcpa-revoke-all-rule-until-january-31-2027
- TSR B2B amendments: https://www.hunton.com/insights/legal/telemarketing-sales-rule-changes-remove-exception-for-business-to-business-calls-and-impose-new-recordkeeping-requirements
- Texas AG TDPSA: https://www.texasattorneygeneral.gov/consumer-protection/file-consumer-complaint/enforcing-privacy-and-data-security-laws-protect-texans/texas-data-privacy-and-security-act
- Texas AG Data Broker Act: https://texasattorneygeneral.gov/es/node/259076
- SB 2121 bill analysis: https://capitol.texas.gov/tlodocs/89R/analysis/html/SB02121F.htm ; WilmerHale: https://www.wilmerhale.com/en/insights/blogs/wilmerhale-privacy-and-cybersecurity-law/20250904-texas-expands-and-modifies-data-broker-registration-law
- Tex. Bus. & Com. Code ch. 302: https://tcss.legis.texas.gov/resources/BC/htm/BC.302.htm
- SB 140 (Paul Hastings): https://paulhastings.com/insights/ph-privacy/marketing-texts-in-texas-sb-140-broadens-state-telemarketing-regulations
- Texas breach notice (Constangy): https://constangy.com/constangy-cyber-advisor/texas-amends-data-breach-reporting-requirements
- TDPSA B2B exclusion (Bradley): https://www.bradley.com/insights/publications/2023/07/dont-mess-with-texas-or-its-cybersecurity-and-data-privacy-laws
- CPPA thresholds: https://www.cppa.ca.gov/regulations/cpi_adjustment.html
- CPPA data brokers and DROP: https://cppa.ca.gov/data_brokers ; https://privacy.ca.gov/drop-for-data-brokers/ ; statute PDF https://cppa.ca.gov/regulations/pdf/data_broker_reg_delete_act_statute_eff_20260101.pdf
- 11 CCR §7012: https://law.cornell.edu/regulations/california/11-CCR-7012
- CCPA B2B sunset (Foley): https://www.foley.com/en/insights/publications/2022/09/ccpa-b2b-employment-information-exceptions-ending
- Oregon data broker rules: https://dfr.oregon.gov/laws-rules/Documents/fsr03-2024_rule-order.pdf
- Vermont SOS data brokers: https://sos.vermont.gov/corporations/other-services/data-brokers/
- GDPR Art. 14: https://gdpr-info.eu/art-14-gdpr/ ; UK text https://www.legislation.gov.uk/eur/2016/679/article/14/adopted
- ICO B2B marketing: https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/
- ABA Rule 7.3 guidance: https://www.americanbar.org/news/abanews/aba-news-archives/2022/04/aba-issues-guidance-on-live-person-lawyer-solicitation/
- EEOC age and graduation-date letter: https://www.eeoc.gov/node/130365
- FTC FCRA and background screening: https://ftc.gov/business-guidance/resources/what-employment-background-screening-companies-need-know-about-fair-credit-reporting-act
- LinkedIn prohibited software (not fetchable this session): https://www.linkedin.com/help/linkedin/answer/a1341387
