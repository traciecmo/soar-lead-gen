// Enrichment / verification providers behind one interface.
// - MockProvider: SIMULATED. Only serves synthetic records on reserved *.example domains, so it can
//   never fabricate an email address for a real firm.
// - HunterProvider: real Hunter.io API v2 client. Disabled until an admin stores an API key AND
//   approves provider spending. API key is injected server-side at call time, never stored here.
import { sha256, normDomain, normEmail } from '../util.js';

export class ProviderError extends Error {
  constructor(code, message, { retryable = false, status } = {}) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.status = status;
  }
}

// Prices are in "credits" and US cents per action (estimates; actual billing is the provider's).
export const PROVIDER_PRICING = {
  mock: {
    domain_search: { credits: 1, cents: 0, note: 'Simulated: no real money' },
    email_verify: { credits: 0.5, cents: 0, note: 'Simulated: no real money' },
  },
  hunter: {
    // Hunter Starter: $49 / 2,000 credits = 2.45¢ per credit (hunter.io/pricing, checked 2026-10-26).
    domain_search: { credits: 1, cents: 2.45, note: '1 credit per search that returns results' },
    email_verify: { credits: 0.5, cents: 1.225, note: '0.5 credit per verification' },
  },
};

const SYN_FIRST = ['Avery', 'Jordan', 'Morgan', 'Riley', 'Casey', 'Quinn', 'Harper', 'Rowan', 'Elliot', 'Sage', 'Reese', 'Drew'];
const SYN_LAST = ['Calloway', 'Whitfield', 'Okafor', 'Lindqvist', 'Marchetti', 'Prescott', 'Vance', 'Holloway', 'Delacroix', 'Ashby', 'Kincaid', 'Sorensen'];
const SYN_TITLES = ['Founder & Managing Partner', 'Chief Operating Officer', 'Director of Marketing', 'Principal', 'Firm Administrator', 'Chief Compliance Officer', 'Partner', 'Client Service Associate'];

export class MockProvider {
  constructor() {
    this.id = 'mock';
    this.label = 'Mock enrichment provider (simulated)';
    this.sourceType = 'mock_provider';
    this.simulated = true;
    this.pricing = PROVIDER_PRICING.mock;
    this.calls = 0;
  }
  #guard(domain, attempt) {
    if (!domain.endsWith('.example')) {
      throw new ProviderError('not_supported', 'The mock provider only serves synthetic *.example records. Connect a licensed provider to enrich real firms.', { retryable: false });
    }
    if (domain.includes('outage')) throw new ProviderError('provider_unavailable', 'Simulated provider outage (HTTP 503).', { retryable: true, status: 503 });
    if (domain.includes('flaky') && attempt < 2) throw new ProviderError('rate_limited', 'Simulated rate limit (HTTP 429).', { retryable: true, status: 429 });
  }
  async domainSearch({ domain }, { attempt = 1 } = {}) {
    this.calls++;
    const d = normDomain(domain);
    this.#guard(d, attempt);
    const h = sha256(d);
    const n = parseInt(h.slice(0, 2), 16) % 4; // 0..3 people
    const people = [];
    for (let i = 0; i < n; i++) {
      const fi = parseInt(h.slice(2 + i * 4, 4 + i * 4), 16);
      const first = SYN_FIRST[fi % SYN_FIRST.length], last = SYN_LAST[(fi >> 3) % SYN_LAST.length];
      people.push({
        firstName: first, lastName: last, fullName: `${first} ${last}`,
        title: SYN_TITLES[(fi >> 1) % SYN_TITLES.length],
        email: `${first}.${last}@${d}`.toLowerCase(),
        confidence: 60 + (fi % 40),
        sources: [{ uri: `https://${d}/team`, extractedOn: '2026-09-15' }],
      });
    }
    return { people, chargeable: people.length > 0 };
  }
  async verifyEmail({ email }, { attempt = 1 } = {}) {
    this.calls++;
    const e = normEmail(email);
    const d = e.split('@')[1] || '';
    this.#guard(d, attempt);
    if (d.includes('catchall')) return { status: 'catch_all', raw: 'accept_all', score: 50, chargeable: true };
    const v = parseInt(sha256(e).slice(0, 2), 16) % 10;
    const [status, raw] = v < 6 ? ['deliverable', 'valid'] : v < 8 ? ['catch_all', 'accept_all'] : v < 9 ? ['invalid', 'invalid'] : ['unknown', 'unknown'];
    return { status, raw, score: v * 10, chargeable: true };
  }
}

const HUNTER_STATUS = { valid: 'deliverable', invalid: 'invalid', accept_all: 'catch_all', disposable: 'invalid', unknown: 'unknown', webmail: 'unknown' };

export class HunterProvider {
  constructor({ fetchImpl = globalThis.fetch, baseUrl = 'https://api.hunter.io/v2' } = {}) {
    this.id = 'hunter';
    this.label = 'Hunter.io';
    this.sourceType = 'hunter';
    this.simulated = false;
    this.pricing = PROVIDER_PRICING.hunter;
    this.fetch = fetchImpl;
    this.baseUrl = baseUrl;
  }
  async #get(path, params, apiKey) {
    if (!apiKey) throw new ProviderError('not_configured', 'Hunter API key is not configured.', { retryable: false });
    const url = `${this.baseUrl}${path}?${new URLSearchParams(params)}`;
    let res;
    try {
      // Key goes in a header, not the URL, so it never lands in proxy/access logs.
      res = await this.fetch(url, { headers: { 'X-API-KEY': apiKey, Accept: 'application/json' }, signal: AbortSignal.timeout?.(20000) });
    } catch (e) {
      throw new ProviderError('network', 'Could not reach Hunter.', { retryable: true });
    }
    if (res.status === 401 || res.status === 403) throw new ProviderError('auth', 'Hunter rejected the API key.', { retryable: false, status: res.status });
    if (res.status === 429) throw new ProviderError('rate_limited', 'Hunter rate limit reached.', { retryable: true, status: 429 });
    if (res.status >= 500) throw new ProviderError('provider_unavailable', `Hunter error ${res.status}.`, { retryable: true, status: res.status });
    if (!res.ok) {
      let msg = `Hunter request failed (${res.status}).`;
      try { const j = await res.json(); if (j?.errors?.[0]?.details) msg = `Hunter: ${String(j.errors[0].details).slice(0, 200)}`; } catch {}
      throw new ProviderError('bad_request', msg, { retryable: false, status: res.status });
    }
    return res.json();
  }
  async domainSearch({ domain }, { apiKey } = {}) {
    const d = normDomain(domain);
    if (!d) throw new ProviderError('bad_request', 'A valid company domain is required.');
    // Restrict to personal (named) addresses at senior levels to minimise data collected.
    const j = await this.#get('/domain-search', { domain: d, limit: '10', type: 'personal' }, apiKey);
    const people = (j?.data?.emails || []).filter((e) => normEmail(e.value)).map((e) => ({
      firstName: e.first_name || undefined, lastName: e.last_name || undefined,
      fullName: [e.first_name, e.last_name].filter(Boolean).join(' ') || undefined,
      title: e.position || undefined, seniority: e.seniority || undefined,
      email: normEmail(e.value), confidence: e.confidence,
      linkedinUrl: e.linkedin || undefined,
      providerVerification: e.verification?.status || null,
      sources: (e.sources || []).slice(0, 3).map((s) => ({ uri: s.uri, extractedOn: s.extracted_on, lastSeenOn: s.last_seen_on, stillOnPage: s.still_on_page })),
    }));
    return { people, chargeable: people.length > 0 };
  }
  // GET /account is free. Field names vary by plan generation, so both shapes are read.
  async account({ apiKey } = {}) {
    const j = await this.#get('/account', {}, apiKey);
    const d = j?.data || {};
    const req = d.requests || {};
    const pick = (o) => (o && typeof o === 'object' ? { used: o.used ?? null, available: o.available ?? null } : null);
    return { plan: d.plan_name || d.plan_level || 'unknown', resetDate: d.reset_date || null, credits: pick(req.credits), searches: pick(req.searches), verifications: pick(req.verifications) };
  }
  async verifyEmail({ email }, { apiKey } = {}) {
    const e = normEmail(email);
    if (!e) throw new ProviderError('bad_request', 'Invalid email.');
    const j = await this.#get('/email-verifier', { email: e }, apiKey);
    const raw = j?.data?.status || 'unknown';
    return { status: HUNTER_STATUS[raw] || 'unknown', raw, score: j?.data?.score ?? null, chargeable: true };
  }
}

export function makeProviders({ fetchImpl } = {}) {
  return { mock: new MockProvider(), hunter: new HunterProvider({ fetchImpl }) };
}
