// Builds public/sample_statement.html from the same sample data the app uses.
// Print it to PDF with any browser (headless Edge/Chrome: --print-to-pdf).
// Usage: node scripts/make-sample-pdf.mjs
import { writeFileSync } from 'node:fs';
import { sampleCSV } from '../lib/sample.js';

const rows = sampleCSV().split('\n').slice(1).map(l => l.split(','));
const money = v => (v ? Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
const first = rows[0];
const opening = Number(first[4]) + Number(first[2] || 0) - Number(first[3] || 0);
const closing = Number(rows[rows.length - 1][4]);
const totDr = rows.reduce((s, r) => s + Number(r[2] || 0), 0);
const totCr = rows.reduce((s, r) => s + Number(r[3] || 0), 0);

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Sample statement</title><style>
@page { size: A4; margin: 14mm 12mm 16mm; }
body { font: 9.5pt/1.35 Arial, Helvetica, sans-serif; color: #111; margin: 0; }
.head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #2f4bd8; padding-bottom: 8px; }
.bank { font-size: 17pt; font-weight: 700; color: #2f4bd8; }
.tag { display: inline-block; margin-top: 4px; background: #fde8e8; color: #b42318; font-weight: 700; font-size: 8.5pt; padding: 2px 8px; border-radius: 4px; }
.info { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 30px; margin: 10px 0 12px; font-size: 9pt; }
.info b { display: inline-block; width: 120px; color: #444; font-weight: 600; }
h2 { font-size: 11pt; margin: 6px 0; }
table { width: 100%; border-collapse: collapse; }
th { background: #eef1ff; text-align: left; padding: 5px 6px; font-size: 8.5pt; border-bottom: 1px solid #c7cdf5; }
td { padding: 3.5px 6px; border-bottom: 1px solid #eee; white-space: nowrap; vertical-align: top; }
.n { text-align: right; font-variant-numeric: tabular-nums; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; }
.sum { margin-top: 12px; width: 60%; margin-left: auto; }
.sum td { border: none; padding: 2px 6px; }
.foot { position: fixed; bottom: -10mm; left: 0; right: 0; text-align: center; font-size: 7.5pt; color: #888; }
</style></head><body>
<div class="head">
  <div><div class="bank">FinSight Demo Bank</div><div class="tag">SAMPLE · FICTIONAL DATA · NOT A REAL BANK STATEMENT</div></div>
  <div style="text-align:right;font-size:9pt">Account Statement<br>01-06-2026 to 30-11-2026</div>
</div>
<div class="info">
  <div><b>Account holder</b> Aarav Mehta (fictional)</div><div><b>Account type</b> Savings</div>
  <div><b>Account no.</b> XXXXXXXX4821</div><div><b>Branch code</b> DEMO0001</div>
  <div><b>Currency</b> INR</div><div><b>Customer ID</b> DEMO-000000</div>
</div>
<table>
<thead><tr><th style="width:78px">Date</th><th>Narration</th><th class="n">Withdrawal (Dr)</th><th class="n">Deposit (Cr)</th><th class="n">Balance</th></tr></thead>
<tbody>
<tr><td></td><td><b>Opening Balance</b></td><td></td><td></td><td class="n"><b>${money(opening)}</b></td></tr>
${rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td class="n">${money(r[2])}</td><td class="n">${money(r[3])}</td><td class="n">${money(r[4])}</td></tr>`).join('\n')}
</tbody></table>
<table class="sum">
<tr><td>Opening Balance</td><td class="n">${money(opening)}</td></tr>
<tr><td>Total Withdrawals (${rows.filter(r => r[2]).length})</td><td class="n">${money(totDr)}</td></tr>
<tr><td>Total Deposits (${rows.filter(r => r[3]).length})</td><td class="n">${money(totCr)}</td></tr>
<tr><td><b>Closing Balance</b></td><td class="n"><b>${money(closing)}</b></td></tr>
</table>
<div class="foot">Computer-generated sample for the FinSight demo. Fictional person, fictional bank, fictional transactions.</div>
</body></html>`;

writeFileSync(new URL('../public/sample_statement.html', import.meta.url), html);
console.log('rows', rows.length, 'opening', opening, 'closing', closing);
