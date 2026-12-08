// POST /api/extract  { text }  ->  { rows: [{ date, description, amount, type }] }
// Fallback for statement layouts the rule-based PDF reader can't understand.
// Sends the statement TEXT to the LLM (the UI tells the user this), page chunk by page chunk.
export const runtime = 'nodejs';
export const maxDuration = 60;

const MODEL = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
const PROMPT = `You extract transactions from bank statement text. Return ONLY JSON:
{"transactions":[{"date":"YYYY-MM-DD","description":"...","amount":123.45,"type":"debit"|"credit"}]}
Rules: one object per transaction row, in order. amount is a positive number without currency symbols or commas.
debit = money out (withdrawal, payment, Dr); credit = money in (deposit, salary, refund, Cr).
Use the running balance to decide debit vs credit when columns are unclear.
Skip opening/closing balances, totals, headers and summaries. Do not invent rows.`;

async function extractChunk(text) {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: 0, max_tokens: 8000,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: text }],
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!r.ok) throw new Error(`llm ${r.status}`);
  const data = await r.json();
  const parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
  return Array.isArray(parsed.transactions) ? parsed.transactions : [];
}

export async function POST(req) {
  if (!process.env.GROQ_API_KEY) return Response.json({ error: 'no_key' }, { status: 503 });
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'bad_json' }, { status: 400 }); }
  const text = String(body?.text || '').slice(0, 60000);
  if (!text.trim()) return Response.json({ error: 'empty' }, { status: 400 });

  // Split into ~9k-character chunks on line boundaries.
  const chunks = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if (cur.length + line.length > 9000) { chunks.push(cur); cur = ''; }
    cur += line + '\n';
  }
  if (cur.trim()) chunks.push(cur);

  try {
    const rows = [];
    for (const c of chunks) rows.push(...(await extractChunk(c)));
    return Response.json({ rows: rows.slice(0, 2000), model: MODEL });
  } catch {
    return Response.json({ error: 'llm_failed' }, { status: 502 });
  }
}
