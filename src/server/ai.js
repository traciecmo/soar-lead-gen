// Optional AI wording for research summaries (Anthropic Messages API). Off unless ANTHROPIC_API_KEY is set.
// The model only sees numbered, already-sourced facts and must cite them; output that drops citations
// or adds unsupported claims is discarded and the template summary is used instead.
export function makeAi({ apiKey, model = 'claude-sonnet-5-5', fetchImpl = globalThis.fetch } = {}) {
  if (!apiKey) return null;
  return {
    async summarize({ facts }) {
      const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          max_tokens: 400,
          system: 'You write short, neutral company research notes for a B2B sales team. Use ONLY the numbered facts provided. Every sentence must end with the bracketed number(s) of the facts it uses, like [2]. Do not add any information, inference, opinion, recent events, needs, challenges or interest that is not in the facts. If facts are thin, say so.',
          messages: [{ role: 'user', content: `Facts:\n${facts.join('\n')}\n\nWrite 2-4 sentences.` }],
        }),
        signal: AbortSignal.timeout?.(20000),
      });
      if (!res.ok) return null;
      const j = await res.json();
      const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(' ').trim();
      const sentences = text.split(/(?<=[.!?\]])\s+/).filter((s) => s.trim());
      if (!sentences.length || sentences.some((s) => !/\[\d+(?:,\s*\d+)*\]/.test(s))) return null;
      const maxRef = facts.length;
      const refs = [...text.matchAll(/\[(\d+)/g)].map((m) => Number(m[1]));
      if (refs.some((n) => n < 1 || n > maxRef)) return null;
      return text;
    },
  };
}
