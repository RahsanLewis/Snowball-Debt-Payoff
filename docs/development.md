# Development

[Back to the README](../README.md)

## Tech Stack

**Frontend**

- React
- TypeScript
- Plain CSS
- Recharts for the balance history and payoff projection charts
- React Plaid Link

**Backend**

- Node.js
- Next.js App Router and API route handlers
- Plaid SDK using Production
- Supabase Auth through `@supabase/ssr` (server-side only), with `src/proxy.ts` refreshing sessions and guarding private pages
- Supabase Postgres (Drizzle) for each user's account data: connections, cards, balance history, and the payoff plan. The server closes database connections after 20 seconds unused (and gives up connecting after 10), so a connection the pooler dropped, for example while the computer slept, isn't reused.
- AES-256-GCM encryption for stored Plaid access tokens
- Nodemailer for pace emails over SMTP
- PGlite (in-memory Postgres) for SQL-backed tests

## Project Structure

```text
snowball/
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── payoff-plan/route.ts     # Save and read the payoff plan, with its frozen payoff projection
│   │   │   ├── pace/route.ts            # Pace checks, the next check, and milestones reached
│   │   │   ├── cron/pace/route.ts       # Scheduled pace check; answers only to CRON_SECRET
│   │   │   ├── email-preferences/route.ts # Unsubscribe link for pace emails
│   │   │   ├── balance-history/route.ts  # Balance changes and chart series for every card and the total
│   │   │   ├── connections/route.ts      # Read, refresh, and disconnect
│   │   │   ├── fraud-alerts/route.ts     # Read alerts and save answers
│   │   │   ├── statements/route.ts       # List one card's statements
│   │   │   ├── statements/[connectionId]/[statementId]/route.ts # Stream one statement PDF
│   │   │   └── plaid/
│   │   │       ├── exchange/route.ts     # Exchange tokens and fetch details
│   │   │       └── link-token/route.ts   # Link tokens for new banks, asking for everything at once
│   │   ├── auth/
│   │   │   ├── callback/route.ts        # Finishes Google sign-in
│   │   │   └── confirm/route.ts         # Email confirmation and reset links
│   │   ├── (site)/                      # The real app; the folder isn't part of any address
│   │   │   ├── (auth)/
│   │   │   │   ├── actions.ts           # Server Actions: sign in/up, Google, reset, sign out
│   │   │   │   ├── sign-in/page.tsx
│   │   │   │   ├── sign-up/page.tsx
│   │   │   │   ├── forgot-password/page.tsx
│   │   │   │   └── reset-password/page.tsx # Choose a new password (needs a session)
│   │   │   ├── about/page.tsx           # Assumptions, pace, data, flagged purchases, bank connections, and account notes
│   │   │   ├── account/page.tsx         # Email, sign-in method, pace emails switch, change password, About, sign out
│   │   │   ├── alerts/page.tsx          # Every alert and its answer
│   │   │   ├── cards/
│   │   │   │   ├── page.tsx             # Redirects older /cards links home
│   │   │   │   └── [id]/page.tsx        # One card's details and disconnect
│   │   │   ├── oauth/page.tsx           # Return page for OAuth banks; Link resumes here
│   │   │   ├── plan/page.tsx            # Payoff plan calculator
│   │   │   ├── layout.tsx               # Who is signed in, navigation, status line, footer, shared connection state
│   │   │   └── page.tsx                 # Cards home page, or landing when signed out
│   │   ├── (demo)/demo/                 # The public demo's pages: Home, cards/[id], plan, alerts (and try-a-purchase), how-it-works, about
│   │   ├── globals.css                  # Design tokens, light/dark themes, components
│   │   ├── layout.tsx                   # Fonts and page title only
│   │   └── not-found.tsx                # Unknown addresses
│   ├── db/
│   │   ├── client.ts                    # Server-only Postgres connection (Drizzle)
│   │   └── schema.ts                    # Tables, row-level security, foreign keys
│   ├── components/
│   │   ├── about.tsx                    # What the About page says
│   │   ├── app-source.tsx               # Where screens get the plan, pace, statements, today's date, and link addresses
│   │   ├── site-source.ts               # The real app's source: the API
│   │   ├── app-header.tsx               # Logo and navigation: sidebar, or top bar and bottom tab bar
│   │   ├── auth-form.tsx                # Shared sign-in page frame, form, and Google button
│   │   ├── balance-change.tsx           # Balance change label that switches between % and $
│   │   ├── cards.tsx                    # Card list with each card's share of the debt, sorting, card detail, statements
│   │   ├── charts.tsx                   # Balance history, payoff projection, and pace charts, credit use bar
│   │   ├── connections-context.tsx      # The connections and alerts every screen reads, and the status line
│   │   ├── connections-provider.tsx     # Loads and changes connections and alerts, Plaid Link (and OAuth resume)
│   │   ├── dashboard.tsx                # Cards home page: a notice about open alerts, total and its history, next payment, plan summary, cards
│   │   ├── fraud-alerts.tsx             # Alert cards, the home page's notice about open alerts, and the full list
│   │   ├── info-tip.tsx                 # (i) and * info pop-ups
│   │   ├── landing.tsx                  # Signed-out home: pitch, sample preview, how it works, data handling
│   │   ├── oauth-return.tsx             # OAuth return status, or an expired-connection message
│   │   └── payoff-plan.tsx              # Payment slider, month picker, live estimate, payoff projection, pace and milestones, plan summary
│   ├── demo/
│   │   ├── ledger.ts                    # The made-up banks, cards, and a year of purchases, payments, and interest
│   │   ├── accounts.ts                  # The demo's cards, balance history, and saved plan, worked out by the app's own code
│   │   ├── demo.ts                      # A visitor's changes, kept in their browser, and the demo's data source
│   │   ├── provider.tsx                 # The demo's banner, navigation, notes, and reset
│   │   ├── results.ts                   # Reads the saved alert
│   │   ├── saved-alerts.json            # The fraud detector's saved alert; written by a script, never edited
│   │   ├── try-purchase.tsx             # The Try a purchase page
│   │   ├── try-session.ts               # Waking the live detector, scoring, and waiting when it's busy
│   │   ├── detector-client.ts           # Scoring by the live detector; only Try a purchase uses it
│   │   ├── wake-detector.ts             # The live detector's address, and the one request that wakes it early
│   │   ├── wake-on-open.tsx             # Wakes it from the landing page where only the demo is offered
│   │   ├── saved-examples.ts            # Reads the example purchases' saved results
│   │   ├── saved-examples.json          # The detector's saved answers; written by a script, never edited
│   │   ├── purchase-result.ts           # The purchases a visitor can make up, and results in plain words
│   │   ├── try-purchase.test.cjs        # Requests, waking, limits, failures, and wording, against a fake detector
│   │   ├── demo.test.cjs                # Saved alert, frozen day, visitor changes, storage, and reset tests
│   │   └── isolation.test.cjs           # Nothing the demo loads can reach the real app's services, and only one page can send the live detector anything
│   ├── proxy.ts                         # Session refresh and private-page redirects; skips the demo
│   └── lib/
│       ├── accounts.ts                  # Whether sign-in is set up
│       ├── no-settings.test.cjs         # Without settings, and the demo's requests skipping sign-in, tests
│       ├── auth.ts                      # Current user, redirect safety, auth error messages
│       ├── auth.test.cjs                # Auth helper tests
│       ├── balance-history.ts           # Rebuilt balances, balance changes, and chart series
│       ├── balance-history.test.cjs     # Worked rebuild, month-back, change, and series tests
│       ├── balance-history-api.test.cjs # Recording, rebuilding, history API, and disconnect tests
│       ├── derived-apr.ts               # Derived APRs from recent interest charges
│       ├── derived-apr.test.cjs         # Worked derivation and cross-check tests
│       ├── fetch-json.ts                # Browser API requests; page-load reads time out after 30 seconds
│       ├── fetch-json.test.cjs          # Error message, timeout, and network-failure tests
│       ├── crypto.ts                    # Access-token encryption (AES-256-GCM)
│       ├── crypto.test.cjs              # Encryption tests
│       ├── format.ts                    # Money and date display formatting
│       ├── format.test.cjs              # Formatting tests
│       ├── http.ts                      # Origin checks and safe responses
│       ├── http.test.cjs                # Origin validation tests
│       ├── plaid.ts                     # Production client, field mapping, access, statements, transactions
│       ├── fraud-scoring.ts             # Requests to the fraud detector: scoring a person's card transactions and explaining alerts
│       ├── fraud-scoring.test.cjs       # Transaction field, request, credit-card-only, failure, and log tests
│       ├── fraud-alerts.ts              # Which flagged purchases become alerts, pending charges that post, and explanation tries
│       ├── fraud-alerts.test.cjs        # Saving once, cutoff, explanations and retries, answers, privacy, and demo tests
│       ├── fraud-demo.ts                # Dev-only made-up alerts
│       ├── refresh.ts                   # When a connection is due for refresh (12 hours since its last attempt)
│       ├── refresh.test.cjs             # Due-for-refresh rule tests
│       ├── refresh-connections.ts       # Refreshes a person's connections from Plaid and has their transactions scored, for the Refresh route and the scheduled check
│       ├── sort-cards.ts                # Card sorting rules and the remembered choice's format
│       ├── sort-cards.test.cjs          # Sort order, missing values, and remembered choice tests
│       ├── statement-access.ts          # Ownership and access check for statement routes
│       ├── statements-api.test.cjs      # Statement list and PDF route tests
│       ├── pace.ts                      # Pace rules: month-end checks, slips, milestones, planned interest left
│       ├── pace.test.cjs                # Tolerance, missing balances, slip, milestone, and catch-up payment tests
│       ├── pace-check.ts                # Server side of pace: the card-set fingerprint, one person's pace, and the scheduled check
│       ├── pace-check.test.cjs          # Scheduled check, email wording, unsubscribe, cron secret, and SMTP tests
│       ├── email.ts                     # Pace email wording and SMTP sending
│       ├── pace-api.test.cjs            # Pace API, pausing, journey, and sent-email record tests
│       ├── payoff-plan.ts               # Rate balances, holds, daily payoff simulation, payoff projection, payment range, slider stops, and catch-up payment
│       ├── payoff-plan.test.cjs         # Calculator, ranking, and projection tests
│       ├── payoff-plan-api.test.cjs     # API, sign-in requirement, and user isolation tests
│       ├── connections-api.test.cjs     # Connect, refresh, automatic refresh, disconnect, and failure-handling tests
│       ├── save-plan.ts                 # What saving a plan means: estimate, frozen projection, journey, out-of-date rule
│       ├── store.ts                     # Account data in Postgres: connections, balance history, fraud alerts, payoff plan, pace emails sent, settings, account lock
│       ├── store.test.cjs               # Account lock, encryption-at-rest, saved access, and migration tests
│       ├── test-db.cjs                  # Test helper: PGlite with the real migrations
│       ├── supabase/server.ts           # Server-only Supabase client
│       ├── open-alerts.ts               # Which alerts still need the person, and what the home page says about them
│       ├── open-alerts.test.cjs         # Open alert counting and wording tests
│       ├── summary.ts                   # Total owed, next payment due, credit use, and debt split
│       ├── summary.test.cjs             # Total owed, next payment, credit use, and debt split tests
│       └── types.ts
├── scripts/check-demo.mjs           # Builds and serves a copy with no settings and checks the demo, and one with sign-in to check its landing page
├── scripts/save-demo-alerts.mjs     # Runs the demo's purchases through a local fraud detector and saves its answers
├── scripts/save-demo-examples.mjs   # Does the same for the Try a purchase examples
├── scripts/try-fraud-detector.mjs   # Dev only: made-up purchases through a local fraud detector
├── docs/                            # Details behind the README
│   ├── features.md                  # Every feature in full
│   ├── setup.md                     # Installation, Plaid, pace emails, and Supabase
│   ├── usage.md                     # Using the app, the payoff calculator's rules, and pace
│   ├── fraud-detection.md           # Scoring and alerts: settings, what is sent, what is saved
│   ├── demo.md                      # How the public demo works and is hosted
│   ├── security.md                  # Access, secrets, and database protection
│   ├── limitations.md               # Prototype limitations
│   ├── development.md               # Tech stack, structure, contributing, and checks
│   └── images/                      # README screenshots, taken from the public demo only
├── docs/agents/                     # Agent skill settings: issue tracker, triage labels, domain docs
├── docs/adr/                        # Architecture decision records (0001: pace against a projection frozen at save)
├── drizzle/                         # SQL migrations (0001 removes Sandbox data) and snapshots
├── .env.example
├── .gitignore
├── AGENTS.md
├── GLOSSARY.md                      # Domain terms (account data, connection, payoff plan, …)
├── drizzle.config.ts                # Migration settings (reads .env.local)
├── next-env.d.ts
├── next.config.ts
├── package.json
├── package-lock.json
├── tsconfig.json
└── README.md                        # Short overview; details are in docs/
```

## Contributing

Read the shared instructions in `AGENTS.md` in the parent folder (`../AGENTS.md` from the project root) and the Snowball-specific [AGENTS.md](../AGENTS.md) in this project root before making changes. The shared file contains the universal approval, testing, security, and Git restrictions and how agent skills fit them; the project file contains Snowball README and docs maintenance requirements and agent skill settings. Claude Code loads the shared file from the parent folder; Codex reaches it through a one-line pointer in `~/.codex/AGENTS.md`. The shared file is local to your machine and is not included in this repository; other computers and cloud environments need their own copy. Start a new agent session after changing instruction files to load the new arrangement. Propose the intended changes, affected files, related tests, risks, and verification commands for approval. Keep edits within the approved scope and present the result for developer review.

Agent skills read their per-repo settings from `docs/agents/`: issues are tracked in GitHub Issues, triage uses the default label names, and domain docs (`GLOSSARY.md`, `docs/adr/`) are created only when needed. The `## Agent skills` section of `AGENTS.md` summarizes them.

Before each commit, review the README and the `docs/` files, and update the matching `docs/` file when changes affect features, setup, dependencies, configuration, usage, project structure, or limitations. Keep the README a short overview, as `AGENTS.md` describes. If no documentation change is needed, note that in the change summary. Human contributors should use Conventional Commits. Agents may commit, push feature branches, and open pull requests under the shared rules (never `main`, never force-push); the developer reviews and merges pull requests and handles publication and deployment.

### Review and verification

Automated tests cover origin validation, payoff calculations (hand-worked daily-interest examples, due-day timing, rate balances, the issuer payment rule, 0% APRs planned like any other, and missing-APR holds), interest rounding, minimums, Avalanche allocations, grace periods and trailing interest, derived APRs (worked cycles rebuilt from the statement balance, ignoring activity after the close, back-to-back cycle confirmation within 0.03 points, same-day and next-day purchase timing, keeping the last confirmed APR after a rate change or when statement facts are missing, the timing conflict rule, cycles without a real start, the history window, keep-on-no-interest, and the cross-check), statement activity, 730-day transaction history requests, saving derived APRs only with transaction access, input validation and ordering, signed-in-only, user-isolated plan and connection API behavior, connect/refresh/disconnect failure handling, balance history (worked rebuilds from transactions and from the latest statement's balance, pending and short-history handling, the one-month comparison with month clamping, the recorded-day tolerance, totals over cards with history, $0 baselines, recorded days winning over rebuilt ones, owner-only reads, row-level security, and deletion on disconnect), automatic refresh (the 12-hour due-for-refresh rule, no Plaid calls when nothing is due, refreshing every bank once one is due, failed attempts waiting 12 hours, and the Refresh button ignoring it), the per-user account lock, Production-only public tokens, the OAuth redirect URI, link tokens that always ask for everything at once (never update mode), saved access, statement listing and PDF streaming (owner only, never cached), the Sandbox cleanup migration, sign-in redirect safety and error messages, the total owed and next-payment selection, display formatting, the payment slider (the payment range, payment to month and back, months nothing finishes in, minimums that never clear the debt, slider stops, the good value payment, and typed amounts), pace (the 5% band with no minimum, month-end checks from the first payment month, months without a balance for every card, the recorded-day tolerance, slips, milestones reached once, the journey kept across saves and restarted when cards change or the debt is cleared, pausing when the card set changes, the catch-up payment, and each email recorded once), the scheduled pace check (refreshing only what's due, one behind email per slip, milestone emails only for the month that just ended, nothing for unchecked months or paused plans, retrying failed sends, the email switch and unsubscribe link, busy accounts skipped, the cron secret, email wording without amounts or names, and SMTP settings), fraud scoring on made-up transactions (the Plaid fields kept, the request and its key header, credit card transactions only, each transaction sent once, off without both settings, HTTPS except on this computer, the 10-second limit, a detector that is down or answers badly, the 20,000-transaction limit, logs with counts or a reason and no details, refreshes that still save everything when scoring fails, hangs, or is only half set up, purchases the detector holds back for too little history or as a habit counted as scored but not as alerts, and the development-only alert print: off by default, ignored in production and when output isn't a terminal, and never sent through `console`), fraud alerts on made-up purchases (saved and explained once, pending charges that post under a new id, the 7-day and 30-day cutoffs, the account lock left free during an explanation, overlapping refreshes, at most 5 per request, slow, failed, and unreadable answers, the 3-try limit an hour apart, refreshes that succeed when alerts can't be saved, only the needed fields saved, row-level security, owner-only reads and answers, deletion on disconnect, changing an answer, and the dev-only examples), the demo's live scoring against a fake detector (what is sent, waking it once and early, timeouts, busy and failed answers, the large purchase rule, saved example results, result wording, and that only one page can send it anything), access-token encryption (tampering, wrong keys, and tokens moved between users are rejected; tokens are encrypted at rest), and browser API requests (server error messages, the 30-second page-load timeout, network failures, and no timeout on writes). There are no automated React component tests; check UI behavior, HTTPS, and the OAuth return in a browser walkthrough. API tests fake Plaid, Supabase sign-in, SMTP, and the fraud detector, and run Snowball's real migration and queries against PGlite (in-memory Postgres); they don't contact Plaid, Supabase, the fraud detector, or your database. Developer review remains required.

Available checks, subject to the approval workflow:

- `node --conditions=react-server --experimental-transform-types --test src/lib/*.test.cjs src/demo/*.test.cjs` — local unit and API tests; transforms TypeScript in memory.
- `node scripts/check-demo.mjs` — builds a temporary copy with no settings, serves it with outgoing connections blocked, and opens the demo; at the same time builds one with made-up sign-in settings and checks that its landing page never wakes the live detector. Deletes both afterwards. The build downloads the font from Google Fonts.
- `npm run typecheck` — TypeScript validation without incremental cache output.
- `npm run build` — production compilation; writes `.next/`, may update generated Next.js typings, and downloads the Plus Jakarta Sans font files from Google Fonts.
- `npm run dev` — local browser walkthrough over HTTPS; writes development output to `.next/` and certificates to `certificates/` (first run asks to trust a local certificate authority), and calls Supabase when signing in and Plaid Production (your real banks) when connecting, refreshing (including automatic refreshes when the app is opened and a bank is due), or disconnecting.
- `node --env-file=.env.local scripts/try-fraud-detector.mjs` — sends made-up purchases to the fraud detector on this computer, which can make paid LLM requests.
- `npx drizzle-kit generate` — writes a new migration to `drizzle/` after schema changes; needs no database.
- `npx drizzle-kit migrate` — applies migrations to the database in `MIGRATION_DATABASE_URL` (or `DATABASE_URL`).

## License

No license is currently specified, and no `LICENSE` file is included.
