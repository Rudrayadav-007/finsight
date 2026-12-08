'use client';

import { useMemo, useRef, useState } from 'react';
import {
  parseStatement, analyse, buildMeta, sanitizePlan, localPlan, executePlan, describe,
  inr, fmtDate, fmtMonth, pdfLinesToCSV, rowsToCSV, detectCurrency, setCurrency,
} from '../lib/finance';
import { pdfToLines } from '../lib/pdf';
import { sampleCSV } from '../lib/sample';

// Suggested questions are built from the loaded statement, so they always return something.
function suggestions(txns) {
  const debits = txns.filter(t => t.type === 'debit');
  const months = [...new Set(txns.map(t => t.month))].sort();
  const latest = months[months.length - 1];
  const monthName = fmtMonth(latest).split(' ')[0];
  const count = key => Object.entries(debits.reduce((m, t) => ((m[key(t)] = (m[key(t)] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
  const skip = ['Rent', 'EMI & Loans', 'Investments', 'Transfers', 'Cash Withdrawal', 'Other', 'Bank Charges'];
  const topCat = count(t => t.category).find(([c]) => !skip.includes(c))?.[0];
  const topMerchant = count(t => t.merchant).find(([m]) => !['Rent', 'Loan EMI', 'Mutual Fund SIP', 'ATM'].includes(m))?.[0];
  const out = [];
  const catWord = { 'Food & Dining': 'food', 'Bills & Utilities': 'bills' }[topCat] || topCat?.toLowerCase();
  if (topCat) out.push(`How much did I spend on ${catWord} in ${monthName}?`);
  out.push('What was my biggest purchase?', 'Where does my money go?');
  if (topMerchant) out.push(`How many ${topMerchant} transactions?`, `Average ${topMerchant} spend`);
  out.push('Top 5 transactions', months.length > 1 ? 'Monthly spending breakdown' : 'Spend by merchant');
  if (txns.some(t => t.category === 'Salary')) out.push('How much salary did I receive?');
  return out;
}

const pct = v => `${Math.round(v * 100)}%`;
const shortMonth = ym => fmtMonth(ym).slice(0, 3) + ' ' + ym.slice(2, 4);

export default function Home() {
  const [txns, setTxns] = useState(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [method, setMethod] = useState('');
  const fileRef = useRef(null);

  const load = (text, name, how = '', currencyHint = text) => {
    try {
      setCurrency(detectCurrency(currencyHint));
      setTxns(parseStatement(text));
      setFileName(name);
      setMethod(how);
      setError('');
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  };

  const onFile = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    e.target.value = '';
    if (f.size > 5_000_000) return setError('File too large (max 5 MB).');
    const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    if (!isPdf) return load(await f.text(), f.name);
    let lines;
    try {
      setError('Reading PDF…');
      lines = await pdfToLines(f, () => window.prompt('This statement is password-protected. Enter its password (it stays in your browser):'));
    } catch (err) {
      return setError(err?.name === 'PasswordException' ? 'Wrong or missing password for this PDF.' : 'Could not read this PDF.');
    }
    if (!lines.length) return setError('No text found in this PDF. Scanned (image) statements need OCR, which this demo does not do.');
    const fullText = lines.map(l => l.text).join('\n');

    // 1) Layout rules (runs fully in the browser).
    const { csv, count } = pdfLinesToCSV(lines);
    if (count >= 2 && load(csv, f.name, `Read by layout rules · ${count} rows`, fullText)) return;

    // 2) Fallback: AI reads the statement text.
    setError('Layout not recognised, reading it with AI…');
    try {
      const r = await fetch('/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: fullText }) });
      const j = await r.json();
      if (r.ok && j.rows?.length) {
        if (load(rowsToCSV(j.rows), f.name, `Read by AI (${j.model}) · ${j.rows.length} rows · statement text was sent to Groq`, fullText)) return;
      }
      setError(j.error === 'no_key'
        ? 'Could not recognise this layout, and the AI fallback needs GROQ_API_KEY to be set.'
        : 'Could not find transactions in this PDF.');
    } catch {
      setError('Could not find transactions in this PDF.');
    }
  };

  const downloadSample = () => {
    const url = URL.createObjectURL(new Blob([sampleCSV()], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'sample_statement.csv' });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main>
      <header className="top">
        <div>
          <div className="logo">Fin<span>Sight</span></div>
          <div className="tagline">Talk to your bank statement</div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="badge">Demo project · not affiliated with any bank · sample data is fictional</span>
          {txns && <button onClick={() => setTxns(null)}>Load another statement</button>}
        </div>
      </header>

      <input ref={fileRef} type="file" accept=".csv,text/csv,.pdf,application/pdf" hidden onChange={onFile} />

      {!txns ? (
        <div className="card hero">
          <h1>Where did my money go?</h1>
          <p>
            Upload a bank statement (PDF or CSV). FinSight sorts every transaction into categories, spots recurring payments and
            unusual spends, and answers questions like “How much did I spend on Swiggy in October?”
          </p>
          <div className="actions">
            <button className="primary" onClick={() => load(sampleCSV(), 'Sample statement (6 months)', '', '₹')}>Try the sample statement</button>
            <button onClick={() => fileRef.current?.click()}>Upload statement (PDF or CSV)</button>
          </div>
          <div className="actions" style={{ marginTop: 10 }}>
            <a className="btn" href="/sample_statement.pdf" download>Download sample PDF</a>
            <button onClick={downloadSample}>Download sample CSV</button>
          </div>
          <div className="privacy">🔒 Your file is read in your browser and never uploaded. The AI only sees your question.</div>
          <div className="muted" style={{ marginTop: 8 }}>PDF: any text-based statement with a running Balance column. CSV: Date, Description/Narration, and Debit + Credit (or a signed Amount).</div>
          {error && <div className="error">{error}</div>}
        </div>
      ) : (
        <Dashboard txns={txns} fileName={fileName} method={method} />
      )}

      <footer>FinSight: a demo by Rudra Yadav · Next.js · Groq Llama 3.3 · deployed on Vercel</footer>
    </main>
  );
}

function Dashboard({ txns, fileName, method }) {
  const a = useMemo(() => analyse(txns), [txns]);
  const range = `${fmtDate(txns[0].date)} to ${fmtDate(txns[txns.length - 1].date)}`;

  return (
    <>
      <div className="muted" style={{ marginBottom: 10 }}>
        <b>{fileName}</b> · {txns.length} transactions · {range}{method && <> · {method}</>}
      </div>

      <div className="grid kpis">
        <Kpi label="Money in" value={inr(a.income)} cls="credit" />
        <Kpi label="Money out" value={inr(a.spend)} cls="debit" />
        <Kpi label="Net saved" value={inr(a.net)} />
        <Kpi label="Savings rate" value={pct(a.savingsRate)} />
      </div>

      <Ask txns={txns} />

      <div className="grid two section">
        <div className="card">
          <h3>Spend by category</h3>
          <Bars items={a.byCategory} total={a.spend} />
        </div>
        <div className="card">
          <h3>Money in vs out, by month</h3>
          <MonthChart data={a.byMonth} />
        </div>
      </div>

      <div className="grid two section">
        <div className="card">
          <h3>Top merchants</h3>
          <div className="sub">Excludes rent, EMIs, investments, cash and transfers</div>
          <Bars items={a.topMerchants} total={a.topMerchants[0]?.total || 1} relative />
        </div>
        <div className="card">
          <h3>Recurring payments</h3>
          <div className="sub">Same merchant in most months with a steady amount</div>
          {a.recurring.length ? (
            <table>
              <thead><tr><th>Merchant</th><th>Category</th><th className="num">Avg / month</th><th className="num">Months</th></tr></thead>
              <tbody>
                {a.recurring.map(r => (
                  <tr key={r.merchant}><td>{r.merchant}</td><td><span className="pill">{r.category}</span></td><td className="num">{inr(r.avg)}</td><td className="num">{r.months}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <div className="muted">None found.</div>}
        </div>
      </div>

      <div className="grid two section">
        <div className="card">
          <h3>Unusual transactions</h3>
          <div className="sub">Day-to-day spends more than 3 standard deviations above normal (z-score &gt; 3)</div>
          {a.anomalies.length ? a.anomalies.map(t => (
            <div className="alert" key={t.id}>
              <b>{inr(t.amount)} at {t.merchant}</b> on {fmtDate(t.date)}: about {Math.round(t.times)}× a typical spend (z = {t.z.toFixed(1)}).
            </div>
          )) : <div className="muted">Nothing unusual.</div>}
        </div>
        <div className="card">
          <h3>Products this customer may suit</h3>
          <div className="sub">Analytics view · simple demo rules, not real offers</div>
          {a.offers.map(o => (
            <div className="offer" key={o.title}><b>{o.title}</b>{o.why}</div>
          ))}
        </div>
      </div>

      <Transactions txns={txns} />
    </>
  );
}

function Kpi({ label, value, cls }) {
  return (
    <div className="card kpi">
      <div className="label">{label}</div>
      <div className={`value ${cls || ''}`}>{value}</div>
    </div>
  );
}

function Bars({ items, total, relative }) {
  return (
    <div className="bars">
      {items.map(i => (
        <div className="row" key={i.name}>
          <span title={i.name} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.name}</span>
          <div className="track"><div className="fill" style={{ width: `${(i.total / total) * 100}%` }} /></div>
          <span className="amt">{inr(i.total)}{!relative && <span className="muted"> · {pct(i.total / total)}</span>}</span>
        </div>
      ))}
    </div>
  );
}

function MonthChart({ data }) {
  const W = 560, H = 230, pad = { l: 46, r: 8, t: 10, b: 28 };
  const max = Math.max(...data.flatMap(d => [d.in, d.out]), 1);
  const cw = (W - pad.l - pad.r) / data.length;
  const bw = Math.min(22, cw / 3);
  const y = v => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => f * max);
  return (
    <>
      <div className="legend"><span><i style={{ background: 'var(--in)' }} />Money in</span><span><i style={{ background: 'var(--out)' }} />Money out</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Monthly money in and out">
        {ticks.map(t => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#eef0f3" />
            <text x={pad.l - 6} y={y(t) + 4} fontSize="10" textAnchor="end" fill="#667085">{t >= 1000 ? `${Math.round(t / 1000)}k` : 0}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = pad.l + cw * i + cw / 2;
          return (
            <g key={d.month}>
              <rect x={cx - bw - 2} y={y(d.in)} width={bw} height={y(0) - y(d.in)} rx="3" fill="var(--in)"><title>{`${fmtMonth(d.month)} in: ${inr(d.in)}`}</title></rect>
              <rect x={cx + 2} y={y(d.out)} width={bw} height={y(0) - y(d.out)} rx="3" fill="var(--out)"><title>{`${fmtMonth(d.month)} out: ${inr(d.out)}`}</title></rect>
              <text x={cx} y={H - 8} fontSize="11" textAnchor="middle" fill="#667085">{shortMonth(d.month)}</text>
            </g>
          );
        })}
      </svg>
    </>
  );
}

function Ask({ txns }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [ans, setAns] = useState(null);
  const meta = useMemo(() => buildMeta(txns), [txns]);
  const chips = useMemo(() => suggestions(txns), [txns]);

  const ask = async question => {
    question = question.trim();
    if (!question) return;
    setQ(question);
    setBusy(true);
    let plan = null, source = '';
    try {
      const r = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, meta }),
      });
      if (r.ok) {
        const j = await r.json();
        plan = sanitizePlan(j.plan, meta);
        source = `Planned by ${j.model} on Groq`;
      }
    } catch { /* fall back below */ }
    if (!plan) {
      plan = localPlan(question, meta);
      source = 'Planned by the built-in rule-based parser (no AI key set)';
    }
    const res = executePlan(plan, txns);
    setAns({ question, plan, res, text: describe(plan, res), source });
    setBusy(false);
  };

  return (
    <div className="card ask section">
      <h3>Ask your statement</h3>
      <form onSubmit={e => { e.preventDefault(); ask(q); }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. How much did I spend on Swiggy in October?" maxLength={300} />
        <button className="primary" disabled={busy}>{busy ? 'Thinking…' : 'Ask'}</button>
      </form>
      <div className="chips">
        {chips.map(s => <button key={s} className="chip" onClick={() => ask(s)} disabled={busy}>{s}</button>)}
      </div>
      {ans && (
        <div className="answer">
          <div className="text">{ans.text}</div>
          {ans.res.rows.length > 0 && <TxTable rows={ans.res.rows} />}
          {ans.res.groups.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <Bars items={ans.res.groups.slice(0, 12).map(g => ({ ...g, name: ans.plan.groupBy === 'month' ? fmtMonth(g.name) : g.name }))} total={ans.res.total} />
            </div>
          )}
          <div className="meta">{ans.source} · the numbers are computed by code from your data, not by the AI.</div>
          <details>
            <summary>See the query plan</summary>
            <pre>{JSON.stringify(ans.plan, null, 2)}</pre>
          </details>
        </div>
      )}
    </div>
  );
}

function TxTable({ rows }) {
  return (
    <table style={{ marginTop: 10, background: '#fff', borderRadius: 8 }}>
      <thead><tr><th>Date</th><th>Merchant</th><th>Category</th><th className="num">Amount</th></tr></thead>
      <tbody>
        {rows.map(t => (
          <tr key={t.id}>
            <td>{fmtDate(t.date)}</td>
            <td title={t.desc}>{t.merchant}</td>
            <td><span className="pill">{t.category}</span></td>
            <td className={`num ${t.type}`}>{t.type === 'debit' ? '−' : '+'}{inr(t.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Transactions({ txns }) {
  const [cat, setCat] = useState('');
  const [search, setSearch] = useState('');
  const cats = useMemo(() => [...new Set(txns.map(t => t.category))].sort(), [txns]);
  const s = search.toLowerCase();
  const rows = txns.filter(t => (!cat || t.category === cat) && (!s || t.desc.toLowerCase().includes(s) || t.merchant.toLowerCase().includes(s)));
  return (
    <div className="card section">
      <h3>All transactions</h3>
      <div className="filters">
        <input placeholder="Search merchant or description" value={search} onChange={e => setSearch(e.target.value)} />
        <select value={cat} onChange={e => setCat(e.target.value)}>
          <option value="">All categories</option>
          {cats.map(c => <option key={c}>{c}</option>)}
        </select>
        <span className="muted" style={{ alignSelf: 'center' }}>{rows.length} shown</span>
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>Date</th><th>Description</th><th>Merchant</th><th>Category</th><th className="num">Amount</th></tr></thead>
          <tbody>
            {[...rows].reverse().map(t => (
              <tr key={t.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(t.date)}</td>
                <td className="muted">{t.desc}</td>
                <td>{t.merchant}</td>
                <td><span className="pill">{t.category}</span></td>
                <td className={`num ${t.type}`}>{t.type === 'debit' ? '−' : '+'}{inr(t.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
