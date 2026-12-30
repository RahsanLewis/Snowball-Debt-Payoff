# Snowball

Snowball helps people see their credit card debt in one place and plan how to pay it off. It connects real US credit cards through Plaid, builds a payoff plan, and flags purchases that look like fraud.

**[Try the live demo](https://snowball-demo-navy.vercel.app/demo)**: no account needed, and all the data is made up.

| Debt at a glance | Fraud model, scored live |
| --- | --- |
| [![Demo home page showing the total owed, its history, the next payment, the payoff plan, and cards by bank](docs/images/demo-home.png)](https://snowball-demo-navy.vercel.app/demo) | [![Demo page where a made-up $400 grocery purchase is flagged with a fraud score of 0.98](docs/images/demo-try-a-purchase.png)](https://snowball-demo-navy.vercel.app/demo/alerts/try-a-purchase) |

*Screenshots from the public demo, using made-up data.*

## Features

- **Connected cards:** balances, APRs, minimum payments, and due dates from each bank.
- **Payoff plan:** drag a slider to see the debt-free month and interest change instantly.
- **Realistic math:** interest is simulated daily, with grace periods and several APRs per card.
- **Pace:** each month shows whether you're behind, on pace, or ahead, with a catch-up payment.
- **Trends:** balance history, monthly changes, and credit use.
- **Fraud alerts:** flagged purchases explained in plain English for you to review.
- **Pace emails (optional):** slips and milestones, with no amounts or bank names.

## Fraud detection

The [Machine Learning Fraud Detector](https://github.com/RahsanLewis/machine-learning-fraud-detector) is my companion machine learning project. When it's set up, each refresh sends card transactions to its scoring API. Snowball turns recent flagged purchases into alerts, then asks the detector to explain them. If the detector is down, refreshes still work.

[Make up a purchase](https://snowball-demo-navy.vercel.app/demo/alerts/try-a-purchase) and the real model scores it live. The model was trained on simulated data. [How it connects](docs/fraud-detection.md)

## Tech stack

- **Frontend:** React, TypeScript, plain CSS, Recharts
- **Backend:** Next.js, Node.js, Plaid, Supabase Auth, Postgres with Drizzle
- **Testing:** Node's test runner with PGlite, an in-memory Postgres

## Security

Plaid access tokens are encrypted with AES-256-GCM and never sent to the browser. Snowball never sees bank passwords. Private data requires sign-in, and row-level security keeps the browser's public key out of the database. [Security details](docs/security.md)

## Key limits

- This is a prototype. Only the demo is hosted; the real app runs locally.
- Payoff results are estimates, and Snowball doesn't make payments.
- Available card details depend on the bank.
- A fraud flag is a prompt to review, not confirmed fraud.

[All limitations](docs/limitations.md)

## Quick start

Run the demo locally with Node.js 24 and no accounts or settings:

```bash
git clone https://github.com/RahsanLewis/Snowball-Debt-Payoff.git snowball
cd snowball
npm ci
npm run build
npx next start
```

Open <http://localhost:3000/demo>. To connect real cards, you need Plaid Production and Supabase: see [Setup](docs/setup.md).

## More details

- [Features](docs/features.md)
- [Usage and payoff calculations](docs/usage.md)
- [Demo](docs/demo.md)
- [Development, structure, and tests](docs/development.md)
- [Glossary](GLOSSARY.md)
