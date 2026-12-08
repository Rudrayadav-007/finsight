// POST /api/ask
// Input:  { question, meta: { categories, merchants, months, latestMonth } }
// Output: { plan, model }
// Only the question and the list of category/merchant names reach the LLM, never amounts or transactions.
// The LLM returns a JSON query plan; the browser runs it on the data, so the numbers are exact.
import { sanitizePlan, INTENTS } from '../../../lib/finance';

export const runtime = 'nodejs';

const MODEL = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

function systemPrompt(meta) {
  return `You turn a bank customer's question about their statement into a JSON query plan.
You NEVER answer the question or compute numbers yourself. Output ONLY a JSON object with these keys:
- intent: one of ${JSON.stringify(INTENTS)}
    sum = total amount, count = number of transactions, average = average amount,
    max/min = single biggest/smallest transaction, list = top N transactions by amount,
    breakdown = totals grouped by groupBy
- type: "debit" (money spent / paid / sent), "credit" (money received / earned / salary / refunds) or "any"
- category: exactly one of ${JSON.stringify(meta.categories)} or null
- merchant: exactly one of the known merchants below, or a short merchant name the user typed, or null.
    Prefer merchant over category when the user names a specific company.
- from, to: "YYYY-MM-DD" date range or null. The statement covers months ${JSON.stringify(meta.months)}.
    A month name with no year means that month inside the statement. "last month" / "this month" = ${meta.latestMonth}.
    "last N months" = the last N months of the statement, ending ${meta.latestMonth}.
- groupBy: "category", "merchant" or "month" (only for breakdown, else null)
- limit: integer 1-20 for list (default 5)
Known merchants: ${JSON.stringify(meta.merchants)}`;
}

export async function POST(req) {
  if (!process.env.GROQ_API_KEY) {
    return Response.json({ error: 'no_key' }, { status: 503 });
  }
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'bad_json' }, { status: 400 }); }

  const question = String(body?.question || '').slice(0, 300).trim();
  const m = body?.meta || {};
  const list = (a, n) => (Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(0, n).map(x => x.slice(0, 40)) : []);
  const meta = {
    categories: list(m.categories, 30),
    merchants: list(m.merchants, 150),
    months: list(m.months, 36).filter(x => /^\d{4}-\d{2}$/.test(x)),
  };
  meta.latestMonth = meta.months[meta.months.length - 1] || null;
  if (!question) return Response.json({ error: 'empty_question' }, { status: 400 });

  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt(meta) },
          { role: 'user', content: question },
        ],
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) return Response.json({ error: 'llm_failed', status: r.status }, { status: 502 });
    const data = await r.json();
    const raw = JSON.parse(data.choices?.[0]?.message?.content || '{}');
    return Response.json({ plan: sanitizePlan(raw, meta), model: MODEL });
  } catch {
    return Response.json({ error: 'llm_failed' }, { status: 502 });
  }
}
