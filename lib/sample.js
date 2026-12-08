// Generates a realistic 6-month sample statement (fake person, fake data).
// Seeded random, so every run gives the same file.

function rng(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleCSV() {
  const r = rng(42);
  const pick = a => a[Math.floor(r() * a.length)];
  const amt = (lo, hi) => Math.round(lo + r() * (hi - lo));
  const ref = () => String(Math.floor(1e11 + r() * 9e11));
  const tx = [];
  const add = (y, m, d, desc, debit, credit) => tx.push({ y, m, d, desc, debit, credit });

  const months = [[2026, 6], [2026, 7], [2026, 8], [2026, 9], [2026, 10], [2026, 11]];
  for (const [y, m] of months) {
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const day = () => 1 + Math.floor(r() * dim);
    const times = (lo, hi, fn) => { for (let i = 0, n = amt(lo, hi); i < n; i++) fn(); };

    add(y, m, 1, 'NEFT/SALARY CREDIT/NOVA SOFTTECH PVT LTD', 0, 85000);
    add(y, m, 3, 'NEFT/RENT/MR SURESH KUMAR', 22000, 0);
    add(y, m, 5, 'ACH DEBIT/PERSONAL LOAN EMI/LN00912', 9500, 0);
    add(y, m, 7, 'ACH DEBIT/SIP/MUTUAL FUND', 5000, 0);
    add(y, m, 10, `UPI/NETFLIX/${ref()}`, 649, 0);
    add(y, m, 12, `UPI/SPOTIFY INDIA/${ref()}`, 119, 0);
    add(y, m, 15, `UPI/AIRTEL POSTPAID/${ref()}`, 799, 0);
    add(y, m, 18, 'BILLPAY/ELECTRICITY BILL/TATA POWER', amt(1400, 2200), 0);

    times(10, 14, () => add(y, m, day(), `UPI/${pick(['SWIGGY', 'ZOMATO', 'SWIGGY', 'DOMINOS PIZZA'])}/${ref()}`, amt(180, 750), 0));
    times(1, 3, () => add(y, m, day(), `UPI/${pick(['CAFE COFFEE DAY', 'STARBUCKS'])}/${ref()}`, amt(220, 600), 0));
    times(4, 6, () => add(y, m, day(), `UPI/${pick(['BLINKIT', 'BIGBASKET', 'ZEPTO'])}/${ref()}`, amt(300, 2200), 0));
    times(7, 10, () => add(y, m, day(), `UPI/${pick(['UBER INDIA', 'OLA CABS', 'RAPIDO'])}/${ref()}`, amt(90, 450), 0));
    if (r() < 0.6) add(y, m, day(), `UPI/IRCTC/${ref()}`, amt(800, 2500), 0);
    times(2, 4, () => add(y, m, day(), `UPI/${pick(['AMAZON PAY', 'FLIPKART', 'MYNTRA'])}/${ref()}`, amt(400, 3500), 0));
    times(1, 2, () => add(y, m, day(), `UPI/BOOKMYSHOW/${ref()}`, amt(400, 900), 0));
    if (r() < 0.5) add(y, m, day(), `POS/APOLLO PHARMACY/${ref()}`, amt(200, 900), 0);
    times(2, 2, () => add(y, m, day(), `UPI/P2P/${pick(['RAHUL VERMA', 'ANKIT SINGH', 'PRIYA SHARMA'])}/${ref()}`, amt(500, 3000), 0));
    if (r() < 0.5) add(y, m, day(), `UPI/P2P/ANKIT SINGH/${ref()}`, 0, amt(200, 1500));
    add(y, m, day(), 'ATM CASH WDL/CONNAUGHT PLACE', pick([2000, 3000]), 0);
  }
  add(2026, 8, 9, `REFUND/AMAZON PAY/${ref()}`, 0, 1299);
  add(2026, 9, 22, 'POS/CROMA RETAIL/SAKET', 64990, 0);
  add(2026, 10, 14, `UPI/INDIGO AIRLINES/${ref()}`, 7840, 0);

  tx.sort((a, b) => a.m - b.m || a.d - b.d || b.credit - a.credit);
  let bal = 42000;
  const p = n => String(n).padStart(2, '0');
  const money = n => (n ? n.toFixed(2) : '');
  const lines = ['Date,Description,Debit,Credit,Balance'];
  for (const t of tx) {
    bal += t.credit - t.debit;
    lines.push(`${p(t.d)}-${p(t.m)}-${t.y},${t.desc},${money(t.debit)},${money(t.credit)},${bal.toFixed(2)}`);
  }
  return lines.join('\n');
}
