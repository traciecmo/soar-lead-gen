# 01 — Competitive Research: B2B Prospecting & Contact-Intelligence Platforms

**Prepared for:** InfuseOS Prospecting (Fractional Impact)
**Research date:** 2026-10-26 (all "seen" dates below are 2026-10-26 unless stated)
**Method:** Public web only (WebSearch + WebFetch). No logins, no trials, no private systems.
**Scope:** Seamless.AI (primary), Apollo.io, ZoomInfo, Lusha, Cognism; RocketReach and Clay as brief add-ons.

> **Read this first: source limits**
> - Direct fetches of vendor **pricing pages** (seamless.ai/pricing, apollo.io/pricing, lusha.com/pricing, cognism.com/pricing) were **blocked by the research tool's allowlist** and could not be read. Pricing below therefore comes mostly from **third-party pricing write-ups, many published by competitors** (Valley, Zeliq, Landbase, Salesmotion, Emelia, ZoomInfo's own "pipeline" blog). These are labeled **SECONDARY** and should be re-checked on the vendor page before any external use.
> - Primary sources that **were** read: vendor privacy policies/notices, help-center/knowledge-base articles, California AG data-broker registry entries, the CPPA DROP page, the Texas SOS data-broker page, the Chrome Web Store listing, and a federal court opinion (govinfo.gov).
> - The research tool hit a session limit near the end, so a few planned checks (ZoomInfo signals docs, ZoomInfo settlement details, Texas registry lookups) were not completed. These are marked **NOT VERIFIED**.
> - Quotes are kept under 15 words; everything else is paraphrased.

Legend: **[P]** = primary source (vendor or government/court). **[S]** = secondary (press, law-firm blog, review site, competitor blog). **UNVERIFIED** = asserted somewhere but not confirmed from a source I could read.

---

## 1. Comparison table (high level)

| Dimension | Seamless.AI | Apollo.io | ZoomInfo | Lusha | Cognism |
|---|---|---|---|---|---|
| **Positioning** | "Real-time" AI search for contacts, plus Chrome extension | All-in-one database + sequencing + dialer | Enterprise GTM data and intelligence suite | Self-serve, SMB-friendly contact lookup | EMEA-strong, compliance-led, phone-verified mobiles |
| **Main data sources (vendor-stated)** | Third parties, public sources, **browser plugins**, networking/CRM/social platforms [P] | 2M+ **contributor network** (connected mailboxes, calendars, CRMs), partners, web crawl [P] | **Contributory network** (contact/signature extraction), web scanning, partners, in-house research team [P] | **Community program** (opt-in contributors), public sources, extension reads visible LinkedIn data, email-pattern inference [P] | Licensed third-party vendors, customer data-sharing agreements, email-pattern inference [P] |
| **What "verified" means** | Not defined on a page I could read; 3rd-party reports cite a multi-step check at search time [S] | Defined statuses: Verified / Unverified / Update required / Catch-all, etc.; 30-day bounce credit refund [P] | Confidence score per profile; human research team reviews [P] | **Does not define "verified"**; High/Medium/Low confidence instead [P] | "Diamond" = numbers checked by calling them; DNC-list screening [P] |
| **Public price signal** | Free tier; paid mostly sales-led, annual contracts [S] | Self-serve, about $49–$119/seat/mo annual [S] | Not published; reported median about $33.5K/yr [S] | Self-serve, about $37–$260/mo (promo) [S] | Not published; packages include 5 seats [S] |
| **Credit model** | 1 credit per contact "research"; standard vs universal credits [S] | Email 1 credit, phone 8 credits [S] | Credit = 1 profile export (incl. via API) [S] | Email 1, phone 5 credits; many actions metered [S] | 1 credit = 1 reveal; re-view free [S] |
| **Intent data** | Bombora-powered add-on [S] | Bombora-sourced, company-level, weekly refresh [P] | Buyer intent, website visitors, signals (tier-gated) [S] | Topic-based intent on paid tiers [S] | Bombora intent on Pro tier [S] |
| **CRM integrations** | Salesforce, HubSpot, Dynamics, Pipedrive, Zoho (some via Zapier) [S] | Salesforce (two-way), HubSpot, others [P] | HubSpot two-way, Salesforce, Dynamics [P/S] | Salesforce, HubSpot, Pipedrive, Zoho, Dynamics, Bullhorn, Outreach, Salesloft [P] | Salesforce, HubSpot, Dynamics, Pipedrive, Bullhorn, Outreach, Salesloft, Zapier [P] |
| **CA data-broker registry** | Yes, approved 2020-01-30 [P] | Yes (ZenLeads Inc.), approved 2020-07-01 [P] | Yes, approved 2020-01-29 [P] | Yes (Lusha Systems Inc), approved 2020-03-19 [P] | Yes, approved 2021-12-02 [P] |
| **Other registries (self-reported)** | Texas, Oregon, Vermont [P, self-reported] | "Registered B2B data broker"; references CA DROP [P] | Not stated in privacy policy [P] | Not checked | Not checked |
| **Notable legal/regulatory** | IRPA class action (Hoffower, N.D. Ill. 2022) and CA publicity suit (Spindler, N.D. Cal. 2022) survived dismissal [S] | 2018 breach of about 126M unique emails [S]; LinkedIn brand page removed in Mar 2025 [S] | Publicity class actions; proposed settlement about $26–29M (2024) [S]; 9th Cir. *Martinez* (2023) [S] | **Italian Garante: EUR 2M fine and processing ban (July 2026)** [S] | None found in this pass |

---

## 2. Per-platform findings

### 2.1 Seamless.AI (Seamless Contacts, Inc., Dublin, OH)

**Branding note (UNVERIFIED):** G2 listings call it "Seamless (formally Seamless.AI)", and a help URL exists at `seamless.com/help/privacy/opt-out`. That page needed JavaScript and returned no content. I could not confirm a rebrand.

#### CONFIRMED (primary)
- **California consumer privacy policy, last updated Dec 14, 2025.** Source: https://seamless.ai/policies/ccpa-policy
  - Data comes from the individual, third parties, service providers, public sources, **"From our browser plugins"**, and professional networking, CRM or social platforms.
  - Says it **may sell** identifiers, phone numbers, demographic, commercial, employment, education and inference data to customers, data brokers and similar third parties.
  - Opt-out, access, correction, deletion and portability requests go through `preferences.seamless.ai` or phone 855-953-3265. Target turnaround is 45 days. Identity is verified by email.
  - Self-reports data-broker registration in **Texas, California, Oregon and Vermont**.
- **California AG data broker registry:** "Seamless Contacts, Inc. d/b/a Seamless.AI", approved 01/30/2020. Opt-out by online form or phone. https://oag.ca.gov/node/186158
- **Chrome Web Store listing:** about 80K users, rated 4.2 from 207 ratings, updated Oct 8, 2026 (v13.104.11). The developer discloses it handles PII, personal communications, location and website content. https://chromewebstore.google.com/detail/seamlessai/dbepenphjfofmnjmlacfcdehikakmaap
- **Court opinion (related, not Seamless):** see RocketReach section. The same IRPA theory was applied to Seamless.

#### SECONDARY (reported, not vendor-confirmed)
- **Pricing and credits** (Landbase, Mar 31 2026, https://www.landbase.com/blog/seamless-ai-pricing; Databar, Sep 2026, https://databar.ai/blog/article/databar-vs-seamless-ai-enrichment-comparison; Salesforge, Feb 2026, https://www.salesforge.ai/blog/seamless-ai-review):
  - Free tier exists, but sources disagree on the allowance (50 lifetime credits vs 1,000 per year).
  - Basic is reported at about $147/user/month annual. Pro and Enterprise are quote-only.
  - Pro reportedly includes a daily credit refresh (about 1,000/day). "Universal" credits are bought in bulk and used for Autopilot, enrichment and AI features.
  - A credit is consumed when the system **researches** a contact. The charge is tied to the attempt, not to a confirmed result (Databar's reading of the pricing page).
  - Annual contracts with **60-day cancellation notice before auto-renewal**. Terms of Use (Jul 12, 2024) reportedly say sales are final.
  - Bulk-credit page reportedly says credits return for invalid emails or bad data. Users dispute how reliable this is.
- **Data method:** markets "real-time" AI search that looks up contacts on demand rather than serving a static database. ZoomInfo's competitor page describes a "10-step" check at search time. The vendor reportedly claims 98% accuracy, while some users report 20–30% bounce rates (Hackceleration review, https://hackceleration.com/labs/review/seamless). **No independently audited accuracy figure found.**
- **Features** (ZoomInfo competitor page, Aug 2026, https://pipeline.zoominfo.com/sales/seamless-ai-features, treat as biased):
  - Filters: title, company, industry, location, size, revenue, tech stack. "Find All" for bulk.
  - Chrome sidebar works on LinkedIn, Sales Navigator and company sites.
  - CRM Enrich add-on: completeness scorecard, scheduled enrichment, rollback.
  - Job Changes tracking.
  - Intent: Bombora-powered add-on, 3–5 topics, trend measured against a 12-week baseline.
  - API: REST, 60 requests/min, search free and research billed. MCP server.
  - Many integrations run via Zapier.
- **LinkedIn:** Seamless.ai's and Apollo's LinkedIn company pages disappeared around Mar 6, 2025. MarTech links this to LinkedIn's anti-scraping terms. No LinkedIn statement was published. https://martech.org/a-pair-of-lead-gen-providers-have-disappeared-from-linkedin/
- **Reviews:** G2 about 4.3–4.4. GetApp 3.8 and Trustpilot 3.3 (per Salesforge). Recurring complaints: data quality, auto-renewal and billing, sales tactics.

#### Litigation (SECONDARY, court-reported)
- ***Hoffower v. Seamless Contacts Inc.*** (N.D. Ill., Judge Kennelly, Nov 23 2022). An IRPA class action alleging Seamless built a profile with her name and contact details without consent and used it to attract subscribers. The court found standing, so the case proceeds. https://news.bloomberglaw.com/litigation/suit-over-seamless-contacts-use-of-personal-info-clears-hurdle
- ***Spindler v. Seamless Contacts, Inc.*** (N.D. Cal., Oct 24 2022). A California publicity claim. Profiles appeared in search results alongside a paywall, and free-trial credits revealed data. The motion to dismiss was denied, and CDA 230 immunity was rejected at the pleading stage. https://blog.ericgoldman.org/archives/2022/11/another-tough-people-search-ruling-spindler-v-seamless.htm
- Final outcomes of both cases: **NOT VERIFIED**.

---

### 2.2 Apollo.io (ZenLeads Inc., San Francisco)

#### CONFIRMED (primary)
- **Data sources** (Apollo Data Overview, https://knowledge.apollo.io/hc/en-us/articles/45824429846669):
  - 2M+ contributors, plus 200M+ third-party records processed monthly, plus a proprietary web crawl.
  - Connected mailboxes and calendars can have contact data extracted from email content and metadata.
  - A data point is added only when multiple separate accounts share the same verified value.
  - Bounces and replies feed validity.
  - Real-time updates on detected signals, plus monthly checks.
- **Contributor network is effectively default** on Free, Basic and Professional. Connecting a mailbox, calendar or CRM, or uploading a CSV, enrolls you. Opting out on those plans isn't available unless agreed with Apollo. https://knowledge.apollo.io/hc/en-us/articles/20727684184589
  - **This matters for regulated users:** connecting a firm mailbox may contribute client and prospect contacts to a shared database.
- **Email statuses** (https://knowledge.apollo.io/hc/en-us/articles/4423314404621):
  - **Verified** costs 1 credit, and the credit is refunded if the email bounces within 30 days.
  - **Unverified** covers edited, imported or low-confidence emails.
  - **Update required** usually follows a job change.
  - **Unavailable**, **User managed** and **Catch-all** (hidden unless toggled on) are separate statuses.
  - Verification is a 7-step process including SMTP checks. The article cites about 84% match rate and over 90–91% accuracy. These are self-reported and not audited.
- **Buying intent** (https://knowledge.apollo.io/hc/en-us/articles/8047704465933-Buying-Intent-Overview):
  - Bombora company-level scores. High is 75–100, medium is 61–74, and below 61 is hidden.
  - Weekly refresh with a 12-week trend.
  - Explicitly **company-level**, so the people shown "may not be the ones doing the research."
  - Topics by plan: Free 1, Basic/Pro 6, Organization 12.
- **Salesforce integration** is bidirectional. It pulls leads, contacts, accounts and opportunities, and pushes contacts, leads, accounts, deals and activities. Typical sync takes 15–30 minutes. https://knowledge.apollo.io/hc/en-us/articles/7525314188173-Important-Information-about-the-Salesforce-Integration
- **Privacy policy, updated Aug 10, 2026** (https://www.apollo.io/privacy-policy):
  - States Apollo **sells** personal information in its Contributor Database.
  - Opt-out via the Privacy Center or privacy@apollo.io. Keeps a minimal **suppression list**.
  - Global Privacy Control alone doesn't remove database records.
  - Legitimate interest is the main GDPR basis. Has an Article 14 processing notice and is DPF-certified.
  - Calls itself a registered B2B data broker and references California's DROP program.
- **California AG registry:** ZenLeads Inc. d/b/a Apollo.io, approved 07/01/2020. https://oag.ca.gov/data-broker/registration/186881

#### SECONDARY
- **Pricing** (Valley, updated Oct 26 2026 and says it was checked against apollo.io/pricing, https://www.joinvalley.co/blog/apollo-pricing-and-credits-explained-2026):
  - Free: 75 credits/month.
  - Basic: $49/seat/month annual ($65 monthly).
  - Professional: $79 annual ($99 monthly).
  - Organization: $119, 3-seat minimum, annual only.
  - Credit costs: email 1, phone **8**, enrichment 1–8.
  - Unused credits reportedly expire each cycle. Record-selection limits run from 25 to 10,000.
- **2018 breach:** about 200M contact records exposed, about 126M unique emails per HIBP. The database was built largely from public sources, including scraping. https://securityaffairs.com/76878/data-breach/apollo-data-breach.html
- **LinkedIn company page removed around Mar 2025.** The CEO called it a "brand page restriction". https://martech.org/a-pair-of-lead-gen-providers-have-disappeared-from-linkedin/

---

### 2.3 ZoomInfo (Vancouver, WA)

#### CONFIRMED (primary)
- **Privacy policy, updated Oct 13 2025, effective Oct 20 2025** (https://www.zoominfo.com/privacy-policy):
  - Sources include the **Contributory Network / ZoomInfo Lite**, which extracts names, emails, phones and titles from users' contacts and **email signatures**. The policy says it doesn't read email bodies.
  - Other sources: customer contributions, automated web scanning, licensed third parties and affiliates, an in-house research team (surveys, phone interviews), and self-submission.
  - Profile removal via the Trust Center. Has a Do Not Sell/Share link and honors GPC.
  - Company profiles are not removed. GDPR Article 13/14 notices for EEA/UK/CH. DPF certified.
  - No data-broker registrations are listed in the policy.
- **Data FAQ** (https://www.zoominfo.com/faqs/data):
  - Confidence score per contact. Scans 38M+ online sources.
  - Claims "updated daily". Human researchers review data.
  - Community Edition data mostly confirms existing records.
- **California AG registry:** approved 01/29/2020. https://oag.ca.gov/data-broker/registration/185627
- **HubSpot integration:** bidirectional. HubSpot data imports into ZoomInfo for search and scoring, and ZoomInfo pushes back via seller or automation. Includes a Chrome overlay and API/MCP. https://www.zoominfo.com/integrations/hubspot

#### SECONDARY
- **Pricing** is not published. Valley (Oct 2026, https://www.joinvalley.co/blog/zoominfo-pricing-explained-2026) reports:
  - Professional from about $15K/yr. Advanced about $25–30K. Elite about $36–40K.
  - Vendr median about $33.5K/yr.
  - Credit = 1 profile export, including via API or integrations. No rollover.
  - Annual auto-renew, with some escalation clauses.
- **Intent and signals:** buyer intent, website visitors and job changes on higher tiers. "Streaming Intent" is a separate add-on (same source).
- **Litigation:**
  - *Martinez v. ZoomInfo* (9th Cir., Sep 21 2023): a California publicity class action over "teaser profiles" with subscription links. Denial of anti-SLAPP motion affirmed. https://www.loeb.com/en/insights/publications/2023/09/martinez-v-zoominfo-technologies-inc
  - An Illinois IRPA case over free-trial previews survived dismissal in 2021. https://www.zwillgen.com/privacy/illinois-courts-open-door-advertising-suits/
  - ZoomInfo disclosed a **proposed settlement of about $26–29M** for Illinois and California publicity suits (Feb 2024). https://columbian.com/news/2024/feb/27/vancouver-tech-company-zoominfo-proposes-settlement-of-up-to-29-million-in-right-to-publicity-lawsuits/
  - Final settlement terms: **NOT VERIFIED** (fetch limit reached).
- **UNVERIFIED:** search results indicate ZoomInfo changed its Nasdaq ticker from ZI to GTM and redirects its docs to `docs.gtm.ai`. A redirect was observed, but the page content could not be read.

---

### 2.4 Lusha (Lusha Systems Inc./Ltd., Boston and Tel Aviv)

#### CONFIRMED (primary)
- **Personal Information Notice (New Contacts), effective May 2026, v2026.2** (https://www.lusha.com/legal/personal-information-notice/):
  - Joint controllers. Sources: an opt-in **Community Program**, affiliates, "trusted data brokers" and public APIs, an auto-complete algorithm that infers email patterns, and the browser extension reading visible LinkedIn profile data.
  - **Notable practice:** newly added people get a **14-day window to opt out before inclusion**.
  - Opt-out at any time leads to removal **plus a suppression list**, and **customers who accessed the data are notified**.
- **Data quality doc** (https://docs.lusha.com/user-guide/getting-started/understanding-data-quality-and-coverage):
  - High/Medium/Low email confidence. Admits no provider has full coverage or accuracy.
  - Coverage is stronger for English-speaking markets and tech.
  - Says it doesn't buy from third-party brokers. **This conflicts with the Notice's mention of "trusted data brokers"**, a discrepancy worth noting.
- **CRM integrations** (https://docs.lusha.com/user-guide/native-crm-integrations): Salesforce, HubSpot, Pipedrive (push), Zoho, Dynamics 365, Bullhorn, Outreach and Salesloft (two-way).
- **California AG registry:** Lusha Systems Inc, approved 03/19/2020. https://oag.ca.gov/data-broker/registration/188097

#### SECONDARY
- **Italian Garante fine** (decision Jul 14 2026, published Jul 27 2026, https://ppc.land/italy-fines-lusha-2-million-euros-orders-erasure-of-italian-contact-data/):
  - **EUR 2M fine, ban on processing data of people in Italy, and an erasure order.**
  - Findings: legitimate interest was not an adequate basis, and notice was not clear or accessible.
  - The regulator treated ongoing record updating as "monitoring", which brought Lusha under GDPR Art. 3(2)(b).
  - **The single most relevant regulatory precedent for this space.**
- **Pricing** (Zeliq, Oct 2026, https://www.zeliq.com/blog/lusha-pricing):
  - Free 40 credits/month. Starter about $37/month and Pro about $45/month (annual, promo). Premium about $260/month for 5 seats. Scale is custom.
  - Credit costs: email 1, phone 5. Signals, CSV export, CRM export, AI prompts and enrichment cells are all metered.
  - API access is contradictory between the pricing page and docs.

---

### 2.5 Cognism (London; US entity)

#### CONFIRMED (primary)
- **Privacy policy, version 3 Sep 2026** (https://www.cognism.com/en/privacy-policy):
  - Sources: licensed third-party vendors (list available on request), customer data-sharing agreements, direct correspondence, and email-pattern generation.
  - No web crawl or contributor network is mentioned.
  - Erasure via Privacy Centre or email. Correction rights.
  - Article 14 notification practice is not stated on the page. CCPA is in a separate US notice that wasn't read.
- **Diamond Data** (https://www.cognism.com/diamond-data):
  - Mobiles are verified by **calling them** to confirm the right person answers. The page doesn't say whether calls are made by people or automated systems.
  - Screened against **16 national DNC lists** (US, UK TPS/CTPS, and others).
  - 10M+ phone-verified contacts. About 95% of director-level and above contacts refreshed every 30 days.
  - On-demand verification within 48 hours.
  - Cites a study showing 45% vs 18% correct-person pickups, but the sponsor isn't named.
- **Integrations** (https://help.cognism.com/hc/en-gb/articles/34166464391314-Cognism-Integrations-Overview): Salesforce, HubSpot, Outreach, Salesloft, Pipedrive, Bullhorn, Dynamics 365, Zapier. The doc describes export, create/update and dedupe checks. Sync direction is not stated.
- **California AG registry:** approved 12/02/2021. Opt-out form at cognism.com/data-opt-out. https://oag.ca.gov/node/548128

#### SECONDARY
- **Packages** (Salesmotion, Oct 2026, https://salesmotion.io/blog/cognism-pricing):
  - Standard and Pro, 5 seats included. Prices not published.
  - 1 credit per reveal. Re-viewing is free.
  - Pro adds better mobiles, on-demand verification and Bombora intent. Standard includes API/MCP.

---

### 2.6 RocketReach (brief)
- **CONFIRMED [P]:** ***Krause v. RocketReach, LLC***, N.D. Ill. No. 21-cv-1938, opinion Sep 21 2021 (https://www.govinfo.gov/content/pkg/USCOURTS-ilnd-1_21-cv-01938/pdf/USCOURTS-ilnd-1_21-cv-01938-0.pdf).
  - Free name searches showed preview pages (name, location, work history, education) next to links to paid plans.
  - The court denied dismissal of the Illinois Right of Publicity Act class claim, finding the previews were commercial speech.
  - CDA 230 didn't apply because the defendant allegedly curated the data for commercial gain.
- **SECONDARY:** an injunctive settlement barring use of Illinois class members' PII in **free trials** received final approval (Mealey's, Mar 13 2026, https://www.mealeys.com/mealeys/articles/2453075). The page doesn't clearly name the defendant (RELX appears in attachments), so attribution is **UNVERIFIED**.
- **SECONDARY pricing** (Emelia, Aug 2026, https://emelia.io/hub/rocketreach-pricing):
  - Essentials, Pro and Ultimate cost about $19–$115/month annual. Team from about $6K/yr.
  - **A lookup counts only when a verified email or phone is found.** This is a notable buyer-friendly credit rule.
  - Exports are capped.

### 2.7 Clay (brief)
- **SECONDARY** (Zeliq, Oct 2026, https://www.zeliq.com/blog/clay-pricing):
  - An orchestration layer over 100+ data providers using "waterfall" enrichment, where providers are tried in sequence.
  - Plans: Free, Launch from about $185/month, Growth from about $495/month.
  - Two meters: "Data Credits" and "Actions" (the latter added Mar 2026). Unlimited seats. No native sequencer.
- **Relevance:** shows the market is moving toward **multi-source waterfall plus per-field provenance**, a model InfuseOS can adopt in its own original way.

---

## 3. Regulatory context (CONFIRMED, primary)
- **California Delete Act / DROP** (https://privacy.ca.gov/drop-for-data-brokers/):
  - Since **Aug 1 2026**, registered brokers must process DROP deletion requests at least every 45 days.
  - Penalty: $200/day per unprocessed request.
  - From **Jan 1 2027**, deletions must be processed within 30 days (AB 883).
  - Annual registration fee is $6,000.
- **Texas data-broker law** (Bus. & Com. Code ch. 509/510; https://www.sos.texas.gov/statdoc/data-brokers.shtml):
  - Registration with the Secretary of State, $300/yr.
  - Conspicuous website notice and an information security program required.
  - The registry is searchable at the Texas SOS portal. **I did not complete lookups** of these vendors there. Seamless self-reports Texas registration.
- **Illinois IRPA / California Civ. Code 3344 line of cases** (RocketReach, Seamless, ZoomInfo):
  - **Showing a real person's name or profile in free search previews or trials to sell subscriptions is a live litigation risk.**
  - This is directly relevant to any public-facing "search preview" or demo InfuseOS might build.

---

## 4. Synthesis

### 4a. Core customer workflow these products serve
1. **Define ICP:** industry, company size or AUM proxy, geography, titles, seniority, tech stack, plus "signals" such as job change, hiring, funding or intent.
2. **Search:** company search, then people search. Filters are mostly free, and the list builds from metadata.
3. **Reveal / enrich:** spend credits to unmask email or phone, one at a time (UI or Chrome extension on LinkedIn) or in bulk (CSV, CRM enrich, API).
4. **Verify:** vendor-side statuses or confidence scores, sometimes credit-back on bounce (Apollo, Seamless claims) or "credit only if found" (RocketReach).
5. **List / segment:** save to lists, dedupe against the CRM, schedule refresh and job-change alerts.
6. **CRM push:** usually one-click or automated push to Salesforce or HubSpot. Some are two-way (Apollo, ZoomInfo, Lusha with Salesloft).
7. **Sequence / engage:** built-in sequences and dialers (Apollo, Lusha, Seamless "Connect"), or hand-off to Outreach or Salesloft.
8. **Measure and recycle:** bounces and replies feed back into the vendor's data. With contributor models, **the customer's own mailbox also feeds the vendor.**

### 4b. Where they create risk
| Risk | Evidence | Why it matters for FI's clients (RIAs, law firms) |
|---|---|---|
| **"Verified" is vendor-defined and unaudited** | Apollo self-reports about 91%. Seamless reportedly claims 98% while users report 20–30% bounces. Lusha doesn't define "verified" | Bounces harm sender domains. Advisors' domains carry compliance-archived email |
| **Credit burn on attempts, not results** | Seamless charges per research attempt (per Databar). Phone reveals cost 5–8x an email (Lusha, Apollo). Credits expire (Apollo) | Unpredictable cost for a small consultancy. Hard to bill clients transparently |
| **Contributor networks harvest the customer's mailbox** | Apollo is default on non-enterprise plans. ZoomInfo extracts contacts and email signatures. Lusha's Community is opt-in | **Material risk for RIAs and law firms**: client identities and confidential relationships could leak into a third-party database (Reg S-P, attorney confidentiality). *This is my inference, not legal advice* |
| **Scraped and browser-extension data** | Seamless lists browser plugins as a source. Lusha's extension reads LinkedIn. The 2018 Apollo breach involved scraped data. LinkedIn removed brand pages in 2025 | Platform ToS exposure, data of uncertain lawful basis, reputational risk |
| **Intent claims overreach** | Apollo states intent is company-level and the researcher may not be the person shown. Most vendors resell Bombora | Using intent to justify personalized outreach to a specific individual is misleading |
| **Publicity and preview litigation** | Hoffower, Spindler, Krause, Martinez; ZoomInfo's about $26–29M proposed settlement | Any public demo or preview that shows real people's names to sell a service carries risk |
| **GDPR legitimate-interest fragility** | Lusha's EUR 2M fine and Italy ban (2026) | Any EU or UK contacts (e.g., cross-border law-firm prospects) need an explicit basis and notice |
| **Contract lock-in** | 60-day auto-renew notice (Seamless). Annual-only plans with escalators (ZoomInfo) | Small firms get trapped. Transparency is a selling point |
| **Telemarketing compliance** | Only Cognism prominently screens against DNC lists | TCPA and state mini-TCPA (incl. Texas) exposure when calling mobiles |

### 4c. Product requirements and differentiators for InfuseOS Prospecting (original, transparency-first)
These are original requirements, not copies of any vendor's UI, branding or methods.

1. **Field-level provenance ledger.** Every email, phone, title and company value stores its source class (user-entered, licensed provider X, public web page URL, inferred pattern), acquisition date and lawful-basis note, and shows it on hover. No "black-box" records.
2. **Plain-language verification states with evidence.** Use explicit states such as `Mailbox confirmed (SMTP) on date`, `Domain catch-all: unconfirmable`, `Pattern-inferred: not verified`, `Phone line-type checked`, `Phone DNC-screened on date`. Never use a bare "Verified" badge. Show the check method and date.
3. **Pay-for-results metering.** Charge internal credits (or client-billable units) only when a value is returned **and** passes verification. Auto-refund on hard bounce within N days. Show a cost preview before any bulk action, and a per-client usage ledger for re-billing.
4. **No mailbox harvesting, ever.** Connecting Gmail or Outlook for sequencing never contributes contacts to any shared pool. State this in the UI and the DPA. This is a major differentiator for RIAs and law firms.
5. **Bring-your-own-data-provider waterfall.** A pluggable connector layer for licensed APIs, tried in order with per-provider cost caps. Provider terms are recorded with each value. Design is FI's own; do not replicate any vendor's waterfall product.
6. **Built-in suppression and DROP-aware deletion.** A global suppression list checked before every enrich, import and send. Ingest opt-out and deletion requests. Keep an audit log. Support periodic re-checks against client do-not-contact lists and regulatory opt-outs.
7. **Compliance pre-flight per send or list.** Flag contacts that are EU/UK residents (needs a lawful-basis note), mobile numbers not DNC-screened, catch-all or unverified emails, and existing clients of the advisor (avoid accidentally "prospecting" a client).
8. **Regulated-industry ICP templates.** Pre-built ICPs for RIAs (AUM band, custodian, CRD and Form ADV fields from public SEC IAPD data), law firms (practice area, firm size, bar state), and CPA and real estate brokerages. Fractional-CMO recruiting ICPs (seniority, past CMO roles, availability signal entered by the user).
9. **Honest signals layer.** Label every signal with its scope (company-level vs person-level), source and date. Prefer first-party or public signals (Form ADV changes, new office filings, press releases, job postings, the client's own website visits) over opaque third-party "intent". Never present company intent as an individual's interest.
10. **No public person previews.** Internal-only search. No SEO pages or free-trial previews showing real individuals, which avoids the IRPA and §3344 pattern. Demos use synthetic data.
11. **Two-way CRM sync with field ownership rules.** HubSpot and Salesforce first, with per-field "source of truth" and "never overwrite user-entered" rules. Push only provenance-tagged values. Write a provenance note into CRM custom fields.
12. **Freshness SLAs and decay alerts.** Show the age of every value. Auto-queue re-verification at configurable intervals (e.g., 90 days for email, 30 for phone). Alert on job change using a verifiable public source link.
13. **Compliance-reviewable outreach exports.** One-click export of a list plus its provenance and verification evidence as a PDF or CSV packet for RIA compliance officers and law-firm ethics review.
14. **Transparent commercial terms.** Monthly, cancel-anytime by default. No auto-renew traps. Credits roll over at least one cycle. Publish the rate card. This contrasts directly with observed 60-day-notice annual lock-ins.
15. **Individual-facing transparency page.** A simple notice and opt-out page for people whose data FI or its clients process, with a short notice-before-use window where feasible (an independently designed take on the practice of notifying newly added contacts), confirmation of suppression, and a reply SLA.

---

## 5. Open items / to verify before external use
- Live vendor pricing pages (blocked during this research): Seamless, Apollo, Lusha, Cognism, ZoomInfo, RocketReach.
- Texas SOS data-broker registry lookups for each vendor (portal not queried).
- Final disposition of *Hoffower* and *Spindler* (Seamless), and the final ZoomInfo settlement terms.
- Whether Seamless.AI has formally rebranded to "Seamless" (seamless.com).
- ZoomInfo signals documentation (redirected to docs.gtm.ai, not fetched) and the ZI-to-GTM ticker change.
- Lusha's internal contradiction on buying from data brokers (Notice vs Docs).
- Seamless's separate "Chrome Policy" document (linked from the CCPA page, not read).
