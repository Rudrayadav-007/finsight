# FinSight: talk to your bank statement

Upload a bank statement (PDF or CSV) and see where your money goes: spend by category, monthly in vs out, recurring payments, unusual transactions, and products the customer may suit. You can also ask questions in plain English, like "How much did I spend on Swiggy in October?"

> Demo project. Not affiliated with any bank. The sample data is fictional.

## How it works

```
 Browser (Next.js, React)                                   Server (Vercel function)
 ┌──────────────────────────────────────────────┐          ┌──────────────────────────┐
 │ CSV ─► parse ─► categorise (rule engine)      │          │ POST /api/ask            │
 │            │                                  │ question │  prompt + schema         │
 │            ▼                                  │ + names  │        │                 │
 │       analyse():                              │ ───────► │        ▼                 │
 │       categories, months, recurring,          │          │  Groq: Llama 3.3 70B     │
 │       anomalies (z > 3), offers               │ ◄─────── │  returns a JSON plan     │
 │            │                                  │   plan   │  validated, whitelisted  │
 │ question ─► plan ─► executePlan() ─► answer   │          └──────────────────────────┘
 │ (no key or AI down: local rule-based planner) │
 └──────────────────────────────────────────────┘
```

Two design decisions:

1. **The AI never does the maths.** The LLM only converts the question into a query plan, for example `{intent:"sum", category:"Food & Dining", from:"2026-10-01", to:"2026-10-31"}`. Code runs that plan on the data, so the numbers are always exact and never hallucinated.
2. **Transactions never leave the browser.** The server only gets the question plus the list of category and merchant names. No amounts, no account data. That's privacy by design, which matters for banking.

If there's no API key, or the AI call fails, a rule-based planner takes over, so the demo never breaks.

## Run locally

```
npm install
npm run dev
```

Optionally, copy `.env.example` to `.env.local` and add a free `GROQ_API_KEY` from console.groq.com.

## Deploy on Vercel

1. Push this folder to a GitHub repo.
2. In Vercel, choose Add New → Project and import the repo. It's detected as Next.js automatically.
3. Optionally add the environment variable `GROQ_API_KEY`.
4. Deploy. After that, every push to `main` redeploys automatically, and each pull request gets its own preview URL.

## PDF statements

PDFs are read in the browser with pdf.js, so nothing is uploaded. The text is grouped into lines by y position. Each line that starts with a date is read like this: the last money value is the running balance, and the one before it is the amount. Whether it's a debit or a credit comes from the balance: `previous − amount = balance` means a debit, `previous + amount = balance` means a credit. The rows are then converted to CSV and go through the same parser.

`public/sample_statement.pdf` is an 8-page sample statement. The bank, the person and the transactions are all fictional. To rebuild it, run `node scripts/make-sample-pdf.mjs` and print the HTML to PDF.

## CSV format

You need a Date column, a Description/Narration column, and either Debit and Credit columns or one signed Amount column. Supported date formats are DD-MM-YYYY, DD/MM/YY, YYYY-MM-DD and DD-Mon-YYYY. The app can download a sample file for you.

## Files

- `lib/finance.js`: CSV parser, categoriser, analytics, query plan executor and the fallback planner. All pure functions.
- `lib/pdf.js`: PDF text extraction (pdf.js) in the browser.
- `lib/sample.js`: seeded generator for a 6-month sample statement.
- `app/api/ask/route.js`: the LLM call that turns a question into a plan.
- `app/page.js`: the dashboard UI.
