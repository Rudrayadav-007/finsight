// FinSight core logic: pure functions, used by both the browser and the API route.
// Parse CSV -> categorise -> analyse -> run query plans.

/* ---------------- 1. CSV parsing ---------------- */

function splitCSV(text) {
  const rows = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
      } else cell += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(x => x.trim())).filter(r => r.some(x => x !== ''));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = n => String(n).padStart(2, '0');

export function parseDate(s) {
  s = (s || '').trim();
  let y, mo, d, m;
  if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) [, y, mo, d] = m;
  else if ((m = s.match(/^(\d{1,2})[\/\-. ](\d{1,2})[\/\-. ](\d{2,4})$/))) [, d, mo, y] = m;
  else if ((m = s.match(/^(\d{1,2})[\/\-\s.]([A-Za-z]{3,9})[\/\-\s,.]*(\d{2,4})$/))) {
    d = m[1]; y = m[3];
    mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
  } else if ((m = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/))) {
    mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1; d = m[2]; y = m[3];
  } else return null;
  y = Number(y); mo = Number(mo); d = Number(d);
  if (mo > 12 && d <= 12) [mo, d] = [d, mo]; // US style MM/DD/YYYY
  if (y < 100) y += 2000;
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

function parseAmount(s) {
  if (!s) return 0;
  const t = String(s).trim();
  const neg = /^\(.*\)$/.test(t) || /^-/.test(t) || /dr$/i.test(t);
  const n = parseFloat(t.replace(/[^0-9.]/g, ''));
  if (isNaN(n)) return 0;
  return neg ? -n : n;
}

export function parseStatement(text) {
  const rows = splitCSV(text);
  const hi = rows.findIndex(r => r.some(c => /date/i.test(c)) && r.some(c => /desc|narration|particular|detail|remark/i.test(c)));
  if (hi < 0) throw new Error('Could not find a header row with a Date column and a Description / Narration column.');
  const h = rows[hi].map(x => x.toLowerCase());
  const find = re => h.findIndex(x => re.test(x));

  let dateI = h.findIndex(x => /date/.test(x) && !/value/.test(x));
  if (dateI < 0) dateI = find(/date/);
  const descI = find(/desc|narration|particular|detail|remark/);
  const debI = find(/debit|withdraw/);
  const credI = find(/credit|deposit/);
  const amtI = debI < 0 && credI < 0 ? find(/amount|amt/) : -1;
  const typeI = find(/^(type|dr\/cr|cr\/dr)$/);
  if (debI < 0 && credI < 0 && amtI < 0) throw new Error('Need Debit/Credit columns or a signed Amount column.');

  const txns = [];
  for (const r of rows.slice(hi + 1)) {
    const date = parseDate(r[dateI]);
    if (!date) continue;
    const desc = r[descI] || '';
    let amount, type;
    if (debI >= 0 || credI >= 0) {
      const d = Math.abs(parseAmount(r[debI])), c = Math.abs(parseAmount(r[credI]));
      if (d > 0) { amount = d; type = 'debit'; }
      else if (c > 0) { amount = c; type = 'credit'; }
      else continue;
    } else {
      const a = parseAmount(r[amtI]);
      if (!a) continue;
      type = a < 0 ? 'debit' : 'credit';
      if (typeI >= 0) {
        const tv = (r[typeI] || '').toLowerCase();
        if (/^(d|dr|debit)/.test(tv)) type = 'debit';
        else if (/^(c|cr|credit)/.test(tv)) type = 'credit';
      }
      amount = Math.abs(a);
    }
    txns.push({ date, month: date.slice(0, 7), desc, amount, type, ...categorise(desc, type) });
  }
  if (!txns.length) throw new Error('No transactions found in this file.');
  txns.sort((a, b) => a.date.localeCompare(b.date));
  return txns.map((t, i) => ({ ...t, id: i }));
}

/* ---------------- 2. Categorisation (rule engine) ---------------- */

// Order matters: first match wins. [regex, merchant name or null = derive from description]
const RULES = [
  { cat: 'Refunds', only: 'credit', keys: [[/refund|reversal|cashback/i, null]] },
  { cat: 'Salary', only: 'credit', keys: [[/salary|payroll|\bsal\b/i, 'Salary']] },
  { cat: 'Bank Charges', only: 'debit', keys: [[/\bfees?\b|charges|penalty/i, null]] },
  { cat: 'Rent', keys: [[/\brent\b/i, 'Rent']] },
  { cat: 'EMI & Loans', keys: [[/\bemi\b|\bloan\b/i, 'Loan EMI']] },
  { cat: 'Investments', keys: [[/\bsip\b|mutual fund|zerodha|groww|\bnps\b|\bppf\b/i, 'Mutual Fund SIP']] },
  { cat: 'Subscriptions', keys: [[/netflix/i, 'Netflix'], [/spotify/i, 'Spotify'], [/hotstar/i, 'Hotstar'], [/prime video|amazon prime/i, 'Amazon Prime'], [/youtube premium/i, 'YouTube Premium'], [/subscription|membership/i, null]] },
  { cat: 'Groceries', keys: [[/instamart/i, 'Swiggy Instamart'], [/blinkit/i, 'Blinkit'], [/bigbasket/i, 'BigBasket'], [/zepto/i, 'Zepto'], [/dmart/i, 'DMart'], [/grocer|supermarket|\bmarket\b|mart\b/i, null]] },
  { cat: 'Food & Dining', keys: [[/swiggy/i, 'Swiggy'], [/zomato/i, 'Zomato'], [/domino/i, "Domino's"], [/starbucks/i, 'Starbucks'], [/cafe coffee day|\bccd\b/i, 'Cafe Coffee Day'], [/mcdonald/i, "McDonald's"], [/\bkfc\b/i, 'KFC'], [/restaurant|\bcafe\b|coffee|dhaba|grill|bistro|pizza|burger|bakery|\bbar\b|diner/i, null]] },
  { cat: 'Shopping', keys: [[/amazon/i, 'Amazon'], [/flipkart/i, 'Flipkart'], [/myntra/i, 'Myntra'], [/ajio/i, 'Ajio'], [/nykaa/i, 'Nykaa'], [/croma/i, 'Croma'], [/reliance digital/i, 'Reliance Digital'], [/meesho/i, 'Meesho'], [/retail|\bstore\b|\bmall\b|shopping/i, null]] },
  { cat: 'Travel', keys: [[/\buber\b/i, 'Uber'], [/\bola\b/i, 'Ola'], [/rapido/i, 'Rapido'], [/irctc/i, 'IRCTC'], [/makemytrip/i, 'MakeMyTrip'], [/indigo/i, 'IndiGo'], [/air india/i, 'Air India'], [/redbus/i, 'redBus'], [/\bmetro\b/i, 'Metro'], [/fastag/i, 'FASTag'], [/petrol|fuel|\bhpcl\b|\biocl\b|\bbpcl\b/i, 'Fuel']] },
  { cat: 'Bills & Utilities', keys: [[/electricity/i, 'Electricity'], [/airtel/i, 'Airtel'], [/\bjio\b/i, 'Jio'], [/\bbsnl\b/i, 'BSNL'], [/broadband/i, 'Broadband'], [/recharge/i, 'Mobile Recharge'], [/\bdth\b/i, 'DTH'], [/gas bill|\blpg\b/i, 'Gas'], [/water bill/i, 'Water'], [/utility|power|electric|internet|fiber|insurance|premium|web services|hosting/i, null]] },
  { cat: 'Entertainment', keys: [[/bookmyshow/i, 'BookMyShow'], [/\bpvr\b|inox/i, 'PVR INOX']] },
  { cat: 'Health', keys: [[/apollo|pharm|\b1mg\b|hospital|clinic/i, null]] },
  { cat: 'Cash Withdrawal', keys: [[/\batm\b|cash wdl|cash withdrawal/i, 'ATM']] },
  { cat: 'Transfers', only: 'debit', keys: [[/transfer/i, null]] },
];

const NOISE = new Set(['UPI', 'P2P', 'P2A', 'P2M', 'NEFT', 'IMPS', 'RTGS', 'POS', 'ACH', 'ACH DEBIT', 'NACH', 'DEBIT', 'CREDIT', 'CR', 'DR', 'REFUND', 'REVERSAL', 'BILLPAY', 'BILLDESK']);

function titleCase(s) {
  return s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
}

export function cleanMerchant(desc) {
  const parts = desc.split(/[\/|]+/).map(p => p.trim()).filter(Boolean);
  const good = parts.find(p => !NOISE.has(p.toUpperCase()) && !/^\d+$/.test(p.replace(/\s/g, '')) && /[a-z]/i.test(p));
  const name = (good || desc).replace(/\b[A-Z]{2,4}-\d{3,}\b/g, '').replace(/\d{6,}/g, '').replace(/[–—-]\s*$/, '').trim();
  return titleCase(name).slice(0, 28) || 'Unknown';
}

export function categorise(desc, type) {
  for (const rule of RULES) {
    if (rule.only && rule.only !== type) continue;
    for (const [re, name] of rule.keys) {
      if (re.test(desc)) return { category: rule.cat, merchant: name || cleanMerchant(desc) };
    }
  }
  if (type === 'credit') return { category: 'Other Income', merchant: cleanMerchant(desc) };
  if (/\bupi\b|neft|imps|rtgs/i.test(desc)) return { category: 'Transfers', merchant: cleanMerchant(desc) };
  return { category: 'Other', merchant: cleanMerchant(desc) };
}

/* ---------------- 3. Analytics ---------------- */

const sum = list => list.reduce((s, t) => s + t.amount, 0);

export function groupSum(list, key) {
  const m = new Map();
  for (const t of list) {
    const k = key(t);
    const e = m.get(k) || { name: k, total: 0, count: 0 };
    e.total += t.amount; e.count++;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.total - a.total);
}

const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };

export function analyse(txns) {
  const debits = txns.filter(t => t.type === 'debit');
  const credits = txns.filter(t => t.type === 'credit');
  const income = sum(credits), spend = sum(debits), net = income - spend;
  const savingsRate = income ? net / income : 0;
  const byCategory = groupSum(debits, t => t.category);
  const months = [...new Set(txns.map(t => t.month))].sort();
  const byMonth = months.map(m => ({
    month: m,
    in: sum(credits.filter(t => t.month === m)),
    out: sum(debits.filter(t => t.month === m)),
  }));
  const fixed = ['Rent', 'EMI & Loans', 'Investments', 'Cash Withdrawal', 'Transfers'];
  const topMerchants = groupSum(debits.filter(t => !fixed.includes(t.category)), t => t.merchant).slice(0, 8);

  // Recurring: same merchant in 3+ different months with a stable amount (coefficient of variation <= 25%).
  const recurring = [];
  const byMerchant = new Map();
  for (const t of debits) byMerchant.set(t.merchant, [...(byMerchant.get(t.merchant) || []), t]);
  const minMonths = Math.max(3, Math.ceil(months.length * 0.6));
  for (const [merchant, list] of byMerchant) {
    if (['Cash Withdrawal', 'Transfers'].includes(list[0].category)) continue;
    const ms = new Set(list.map(t => t.month));
    if (ms.size < minMonths || list.length > ms.size + 1) continue;
    const amts = list.map(t => t.amount);
    if (sd(amts) / mean(amts) <= 0.2) {
      recurring.push({ merchant, category: list[0].category, avg: mean(amts), months: ms.size });
    }
  }
  recurring.sort((a, b) => b.avg - a.avg);

  // Unusual: z-score > 3 vs typical day-to-day spend (excludes fixed and recurring payments).
  const recurringSet = new Set(recurring.map(r => r.merchant));
  const base = debits.filter(t => !fixed.includes(t.category) && !recurringSet.has(t.merchant));
  const anomalies = [];
  if (base.length >= 10) {
    const amts = base.map(t => t.amount), m = mean(amts), s = sd(amts);
    for (const t of base) {
      const z = s ? (t.amount - m) / s : 0;
      if (z > 3 && t.amount >= 5000) anomalies.push({ ...t, z, times: t.amount / m });
    }
    anomalies.sort((a, b) => b.amount - a.amount);
  }

  return {
    income, spend, net, savingsRate, byCategory, byMonth, topMerchants, recurring, anomalies,
    offers: suggestOffers({ income, spend, savingsRate, byCategory, credits, months: months.length }),
  };
}

// "BIU view": which products this customer looks like a good fit for. Demo rules only.
function suggestOffers({ income, spend, savingsRate, byCategory, credits, months }) {
  const total = c => byCategory.find(x => x.name === c)?.total || 0;
  const share = c => (spend ? total(c) / spend : 0);
  const perMonth = v => inr(v / Math.max(months, 1));
  const pct = v => `${Math.round(v * 100)}%`;
  const salary = sum(credits.filter(t => t.category === 'Salary')) || income;
  const emi = total('EMI & Loans');
  const out = [];

  if (share('Travel') >= 0.05) out.push({ title: 'Travel credit card', why: `Travel is ${pct(share('Travel'))} of spend (${perMonth(total('Travel'))}/month), so air miles and lounge access fit.` });
  if (share('Food & Dining') >= 0.07) out.push({ title: 'Dining rewards card', why: `Food delivery and dining is ${pct(share('Food & Dining'))} of spend (${perMonth(total('Food & Dining'))}/month).` });
  if (share('Shopping') >= 0.1) out.push({ title: 'Shopping cashback card', why: `Online shopping is ${pct(share('Shopping'))} of spend.` });
  if (total('Investments') > 0) out.push({ title: 'Wealth / mutual fund upsell', why: `Already investing ${perMonth(total('Investments'))}/month through SIPs, so they're comfortable with market products.` });
  else if (savingsRate >= 0.15) out.push({ title: 'Start a SIP', why: `Saves ${pct(savingsRate)} of income but has no investments yet.` });
  if (emi > 0) {
    const foir = emi / salary;
    if (foir >= 0.4) out.push({ title: 'Do not offer more credit', why: `EMIs are ${pct(foir)} of income (FOIR over 40%).` });
    else out.push({ title: 'Pre-approved top-up loan', why: `EMIs are only ${pct(foir)} of income (FOIR under 40%) and paid every month.` });
  }
  if (savingsRate < 0.05) out.push({ title: 'Budgeting nudge', why: `Only ${pct(Math.max(savingsRate, 0))} of income saved over this period.` });
  return out;
}

/* ---------------- 4. Query plans (the "Ask" feature) ---------------- */
// The LLM never computes numbers. It only turns the question into a plan like
// { intent:"sum", type:"debit", category:"Food & Dining", from:"2026-10-01", to:"2026-10-31" }
// and this code runs the plan on the data. Answers are exact and transactions never leave the browser.

export const INTENTS = ['sum', 'count', 'average', 'max', 'min', 'list', 'breakdown'];

export function buildMeta(txns) {
  const freq = groupSum(txns, t => t.merchant).sort((a, b) => b.count - a.count);
  const months = [...new Set(txns.map(t => t.month))].sort();
  return {
    categories: [...new Set(txns.map(t => t.category))].sort(),
    merchants: freq.slice(0, 150).map(m => m.name),
    months,
    latestMonth: months[months.length - 1],
  };
}

const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthRange = ym => {
  const [y, m] = ym.split('-').map(Number);
  return { from: `${ym}-01`, to: `${ym}-${pad(lastDay(y, m))}` };
};

export function sanitizePlan(raw, meta) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const intent = INTENTS.includes(raw.intent) ? raw.intent : 'sum';
  const type = ['debit', 'credit', 'any'].includes(raw.type) ? raw.type : 'debit';
  const category = meta.categories.find(c => c.toLowerCase() === String(raw.category || '').toLowerCase()) || null;
  let merchant = typeof raw.merchant === 'string' ? raw.merchant.replace(/[^\w &'.-]/g, '').trim().slice(0, 40) : '';
  if (merchant) merchant = meta.merchants.find(m => m.toLowerCase() === merchant.toLowerCase()) || merchant;
  const date = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const groupBy = ['category', 'merchant', 'month'].includes(raw.groupBy) ? raw.groupBy : intent === 'breakdown' ? 'category' : null;
  const limit = Math.min(Math.max(parseInt(raw.limit, 10) || 5, 1), 20);
  return { intent, type, category, merchant: merchant || null, from: date(raw.from), to: date(raw.to), groupBy, limit };
}

export function executePlan(plan, txns) {
  const mq = plan.merchant?.toLowerCase();
  const rows = txns.filter(t =>
    (plan.type === 'any' || t.type === plan.type) &&
    (!plan.category || t.category === plan.category) &&
    (!mq || t.merchant.toLowerCase().includes(mq) || t.desc.toLowerCase().includes(mq)) &&
    (!plan.from || t.date >= plan.from) &&
    (!plan.to || t.date <= plan.to));
  const total = sum(rows), count = rows.length;
  const byAmount = [...rows].sort((a, b) => b.amount - a.amount);
  const res = { total, count, average: count ? total / count : 0, rows: [], groups: [] };
  if (plan.intent === 'max') res.rows = byAmount.slice(0, 1);
  else if (plan.intent === 'min') res.rows = byAmount.slice(-1);
  else if (plan.intent === 'list') res.rows = byAmount.slice(0, plan.limit);
  else if (plan.intent === 'breakdown') {
    const key = plan.groupBy === 'merchant' ? t => t.merchant : plan.groupBy === 'month' ? t => t.month : t => t.category;
    res.groups = groupSum(rows, key);
    if (plan.groupBy === 'month') res.groups.sort((a, b) => a.name.localeCompare(b.name));
  }
  return res;
}

/* ---------------- 5. Turning results into a sentence ---------------- */

let CURRENCY = 'INR';
export const setCurrency = c => { CURRENCY = c || 'INR'; };
export const inr = v => new Intl.NumberFormat(CURRENCY === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: CURRENCY, maximumFractionDigits: CURRENCY === 'INR' ? 0 : 2 }).format(v);
export const fmtDate = d => { const [y, m, dd] = d.split('-').map(Number); return `${dd} ${MONTH_NAMES[m - 1].slice(0, 3)} ${y}`; };
export const fmtMonth = ym => { const [y, m] = ym.split('-').map(Number); return `${MONTH_NAMES[m - 1]} ${y}`; };

function periodLabel(from, to) {
  if (!from && !to) return '';
  if (from && to && from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && to === monthRange(from.slice(0, 7)).to) return ` in ${fmtMonth(from.slice(0, 7))}`;
  if (from && to && from.endsWith('-01')) {
    const [y, m] = to.split('-').map(Number);
    if (Number(to.slice(8)) === lastDay(y, m)) return ` from ${fmtMonth(from.slice(0, 7))} to ${fmtMonth(to.slice(0, 7))}`;
  }
  if (from && to) return ` between ${fmtDate(from)} and ${fmtDate(to)}`;
  return from ? ` since ${fmtDate(from)}` : ` until ${fmtDate(to)}`;
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function describe(plan, res) {
  const credit = plan.type === 'credit';
  const verb = credit ? 'received' : plan.type === 'any' ? 'moved' : 'spent';
  const target = plan.merchant || plan.category;
  const what = target ? `${credit ? ' from' : ' on'} ${target}` : '';
  const when = periodLabel(plan.from, plan.to);
  if (!res.count) return `No matching transactions${what}${when}.`;
  const share = g => (res.total ? ` (${Math.round((g.total / res.total) * 100)}%)` : '');
  switch (plan.intent) {
    case 'count': return `${plural(res.count, 'transaction')}${what}${when}, totalling ${inr(res.total)}.`;
    case 'average': return `Average transaction${what}${when}: ${inr(res.average)}, over ${plural(res.count, 'transaction')}.`;
    case 'max':
    case 'min': {
      const t = res.rows[0];
      return `${plan.intent === 'max' ? 'Biggest' : 'Smallest'} ${credit ? 'credit' : 'spend'}${what}${when}: ${inr(t.amount)} at ${t.merchant} on ${fmtDate(t.date)}.`;
    }
    case 'list': return `Top ${res.rows.length} ${credit ? 'credits' : 'transactions'}${what}${when} are below (${inr(res.total)} total across ${plural(res.count, 'transaction')}).`;
    case 'breakdown': {
      const g = res.groups[0];
      const label = plan.groupBy === 'month' ? fmtMonth(g.name) : g.name;
      return `You ${verb} ${inr(res.total)}${what}${when}. Split by ${plan.groupBy} below; the biggest is ${label} at ${inr(g.total)}${share(g)}.`;
    }
    default: return `You ${verb} ${inr(res.total)}${what}${when} across ${plural(res.count, 'transaction')}.`;
  }
}

/* ---------------- 6. Fallback planner (works with no API key) ---------------- */

const ALIASES = {
  'Food & Dining': ['food', 'dining', 'eating out', 'restaurant', 'order'],
  Groceries: ['grocer'],
  Shopping: ['shopping', 'shop'],
  Travel: ['travel', 'cab', 'ride', 'flight', 'train', 'commute', 'transport'],
  'Bills & Utilities': ['bill', 'utilit', 'electricity', 'recharge'],
  Rent: ['rent'],
  'EMI & Loans': ['emi', 'loan'],
  Entertainment: ['entertainment', 'movie'],
  Subscriptions: ['subscription', 'ott'],
  Health: ['health', 'medic', 'pharma', 'doctor'],
  Investments: ['invest', 'sip', 'mutual fund'],
  'Cash Withdrawal': ['atm', 'cash'],
  Transfers: ['transfer'],
  Salary: ['salary'],
  Refunds: ['refund'],
};

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function localPlan(question, meta) {
  const s = question.toLowerCase();
  const raw = { intent: 'sum', type: 'debit' };

  if (/break ?down|split|by category|categories|by merchant|by month|monthly|each month|per month|where (did|does|do) (my|the) money go/.test(s)) {
    raw.intent = 'breakdown';
    raw.groupBy = /merchant|shop|store/.test(s) ? 'merchant' : /month/.test(s) ? 'month' : 'category';
  } else if (/how many|count|number of|how often/.test(s)) raw.intent = 'count';
  else if (/average|avg|typical/.test(s)) raw.intent = 'average';
  else if (/biggest|largest|highest|maximum|\bmax\b|most expensive|costliest/.test(s)) raw.intent = 'max';
  else if (/smallest|lowest|minimum|\bmin\b|cheapest/.test(s)) raw.intent = 'min';
  else if (/\blist\b|\bshow\b|which|what were|top \d+/.test(s)) raw.intent = 'list';
  else if (/(spend|spent) (the )?most|most money/.test(s)) { raw.intent = 'breakdown'; raw.groupBy = /merchant|where|shop/.test(s) ? 'merchant' : 'category'; }

  const top = s.match(/top (\d+)/);
  if (top) raw.limit = Number(top[1]);

  if (/\b(earn|earned|income|received|credited|credits?|got paid|salary)\b/.test(s)) raw.type = 'credit';

  const merchant = [...meta.merchants].sort((a, b) => b.length - a.length)
    .find(m => m.length > 2 && new RegExp(`\\b${escapeRe(m.toLowerCase())}`).test(s));
  if (merchant) raw.merchant = merchant;
  else {
    for (const [cat, words] of Object.entries(ALIASES)) {
      if (meta.categories.includes(cat) && words.some(w => new RegExp(`\\b${escapeRe(w)}`).test(s))) { raw.category = cat; break; }
    }
  }
  if (raw.category === 'Salary' || raw.category === 'Refunds') raw.type = 'credit';

  const lastN = s.match(/last (\d+) months?/);
  if (lastN && meta.latestMonth) {
    const n = Math.min(Number(lastN[1]), meta.months.length);
    raw.from = monthRange(meta.months[meta.months.length - n]).from;
    raw.to = monthRange(meta.latestMonth).to;
  } else if (/last month|this month|latest month/.test(s) && meta.latestMonth) {
    Object.assign(raw, monthRange(meta.latestMonth));
  } else {
    const idx = MONTH_NAMES.findIndex((name, i) => new RegExp(`\\b(${name.toLowerCase()}|${MONTHS[i]})\\b`).test(s));
    if (idx >= 0) {
      const ym = [...meta.months].reverse().find(m => Number(m.slice(5)) === idx + 1);
      if (ym) Object.assign(raw, monthRange(ym));
    }
  }
  return sanitizePlan(raw, meta);
}

/* ---------------- 7. PDF statements (any layout) ---------------- */
// A PDF has no real columns, only positioned text. Steps:
// 1. Group text into lines (done in lib/pdf.js, keeping each piece's x position).
// 2. A line with a date near its start begins a transaction; following lines without a date
//    are wrapped narration/amounts of the same transaction.
// 3. Inside a transaction, money values are found by regex. Debit or credit is decided by, in order:
//    a) running balance: previous - amount = balance -> debit, previous + amount = balance -> credit
//    b) which header column (Debit / Credit) the amount sits under (x position)
//    c) Dr/Cr suffix or minus sign, d) keywords.
// 4. Statements printed newest-first are detected (balance chain fits better reversed).
// The result is turned into CSV and goes through the same parseStatement().

const DATE_ANY = /(\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}|\d{1,2}[-\/. ](?:\d{1,2}|[A-Za-z]{3,9})[-\/. ,]+\d{2,4}|[A-Za-z]{3,9}\.? \d{1,2},? \d{4})/;
const MONEY = /(?<![\w,.])[-+]?\(?(?:[₹$€£]|Rs\.?|INR|USD)?\s?(?:\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+\.\d{2})(?![\d%])\)?(?:\s?(?:Cr|Dr|CR|DR)\b)?/g;
const NOISE_LINE = /statement period|statement date|period:|as of|as on|generated on|printed on|page \d|total|closing balance|carried forward|account summary/i;
const OPENING = /opening balance|balance b\/?f|brought forward|previous balance|beginning balance/i;
const CREDIT_WORDS = /salary|payroll|deposit|refund|reversal|interest|cashback|\bcr\b|credited|received|by transfer|neft cr|imps cr/i;

const toNum = s => {
  const t = s.trim();
  const n = parseFloat(t.replace(/[^0-9.]/g, ''));
  return /dr$/i.test(t) || /^-/.test(t) || /^\(.*\)$/.test(t) ? -n : n;
};
const csvCell = s => `"${String(s).replace(/"/g, '""')}"`;

export function detectCurrency(text) {
  if (/₹|\bINR\b|\bRs\.?\s?\d/.test(text)) return 'INR';
  if (/\$|\bUSD\b/.test(text)) return 'USD';
  if (/€|\bEUR\b/.test(text)) return 'EUR';
  if (/£|\bGBP\b/.test(text)) return 'GBP';
  return 'INR';
}

const center = p => p.x + (p.w || p.s.length * 4) / 2;

export function pdfLinesToCSV(input) {
  const lines = input.map(l => (typeof l === 'string' ? { text: l, parts: [] } : l))
    .map(l => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter(l => l.text);

  // Column headers (for position-based debit/credit) and the opening balance.
  let cols = null, opening = null, pendingOpening = false;
  const records = [];
  let cur = null;
  for (const l of lines) {
    const t = l.text;
    if (/date|description|narration|particulars|details/i.test(t) && !OPENING.test(t) && /debit|withdraw|\bdr\b/i.test(t) && /credit|deposit|\bcr\b/i.test(t) && l.parts.length) {
      const find = re => l.parts.find(p => re.test(p.s));
      const d = find(/debit|withdraw|\bdr\b/i), c = find(/credit|deposit|\bcr\b/i), b = find(/balance/i);
      if (d && c) cols = { debit: center(d), credit: center(c), balance: b ? center(b) : null };
      cur = null; continue;
    }
    if (OPENING.test(t)) {
      const m = t.match(MONEY);
      if (m) opening = toNum(m[0]); else pendingOpening = true;
      cur = null; continue;
    }
    if (pendingOpening) {
      const m = t.match(MONEY);
      if (m) { opening = toNum(m[0]); pendingOpening = false; cur = null; continue; }
    }
    const dm = t.match(DATE_ANY);
    if (dm && dm.index <= 25 && parseDate(dm[1]) && !NOISE_LINE.test(t)) {
      cur = { date: parseDate(dm[1]), text: t.slice(0, dm.index) + ' ' + t.slice(dm.index + dm[0].length), parts: [...l.parts] };
      records.push(cur);
      continue;
    }
    if (NOISE_LINE.test(t)) { cur = null; continue; }
    if (cur && t.length < 120) { cur.text += ' ' + t; cur.parts.push(...l.parts); }
  }

  const parsed = records.map(r => {
    let text = r.text.trim();
    const vd = text.match(DATE_ANY); // drop a value-date column if present
    if (vd && vd.index <= 3 && parseDate(vd[1])) text = text.slice(vd.index + vd[0].length);
    const tokens = [...text.matchAll(MONEY)];
    const nums = tokens.map(m => ({ raw: m[0], v: toNum(m[0]) })).filter(n => n.v !== 0);
    const desc = (tokens.length ? text.slice(0, tokens[0].index) : text).replace(/[—–]+/g, ' ').replace(/\s+/g, ' ').trim();
    const pos = raw => {
      const part = r.parts.find(p => p.s.includes(raw.trim()) || raw.includes(p.s.trim()) && /\d/.test(p.s));
      return part ? center(part) : null;
    };
    return { date: r.date, desc, nums: nums.map(n => ({ ...n, x: pos(n.raw) })) };
  }).filter(r => r.nums.length && r.desc);

  const classify = list => {
    let prev = opening, matches = 0;
    const out = list.map(r => {
      const n = r.nums;
      let amt = null, type = null, bal = null;
      // a) running balance
      if (prev !== null) {
        for (let j = n.length - 1; j > 0 && !type; j--) for (let i = j - 1; i >= 0 && !type; i--) {
          const a = Math.abs(n[i].v);
          if (Math.abs(prev - a - n[j].v) < 0.011) { amt = a; type = 'debit'; bal = n[j].v; }
          else if (Math.abs(prev + a - n[j].v) < 0.011) { amt = a; type = 'credit'; bal = n[j].v; }
        }
        if (type) matches++;
      }
      if (!type) {
        const hasBal = n.length >= 2 && (!cols?.balance || n[n.length - 1].x === null || Math.abs(n[n.length - 1].x - cols.balance) < Math.abs(n[n.length - 1].x - cols.credit));
        const pick = hasBal ? n[n.length - 2] : n[n.length - 1];
        bal = hasBal ? n[n.length - 1].v : null;
        amt = Math.abs(pick.v);
        // b) column position
        if (cols && pick.x !== null) type = Math.abs(pick.x - cols.debit) <= Math.abs(pick.x - cols.credit) ? 'debit' : 'credit';
        // c) sign / suffix
        else if (/cr\b/i.test(pick.raw) || /^\+/.test(pick.raw)) type = 'credit';
        else if (/dr\b/i.test(pick.raw) || pick.v < 0) type = 'debit';
        // d) keywords
        else type = CREDIT_WORDS.test(r.desc) ? 'credit' : 'debit';
      }
      if (bal !== null) prev = bal;
      return { ...r, amt, type };
    });
    return { out, matches };
  };

  let best = classify(parsed);
  if (parsed.length >= 3 && best.matches < parsed.length * 0.5) {
    const rev = classify([...parsed].reverse());
    if (rev.matches > best.matches) best = rev;
  }

  const rows = ['Date,Description,Debit,Credit'];
  for (const r of best.out) {
    if (!r.amt) continue;
    rows.push([r.date, csvCell(r.desc), r.type === 'debit' ? r.amt : '', r.type === 'credit' ? r.amt : ''].join(','));
  }
  return { csv: rows.join('\n'), count: rows.length - 1 };
}

// Rows returned by the AI fallback -> CSV.
export function rowsToCSV(rows) {
  const out = ['Date,Description,Debit,Credit'];
  for (const r of rows || []) {
    const date = parseDate(String(r.date || ''));
    const amt = Math.abs(Number(r.amount));
    if (!date || !amt || !isFinite(amt)) continue;
    const credit = String(r.type).toLowerCase().startsWith('c');
    out.push([date, csvCell(String(r.description || '').slice(0, 120)), credit ? '' : amt, credit ? amt : ''].join(','));
  }
  return out.join('\n');
}
