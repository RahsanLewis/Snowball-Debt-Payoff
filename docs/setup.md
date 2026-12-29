# Setup

[Back to the README](../README.md)

## Prerequisites

- Node.js 24 and npm
- A Plaid account approved for Production with the Liabilities product, and its client ID and Production secret
- A Supabase project for sign-in (see [Supabase setup](#supabase-setup))

## Installation

**1. Obtain the project**

If you already have this folder, open it in your terminal. Otherwise, clone it:

```bash
git clone https://github.com/RahsanLewis/Snowball-Debt-Payoff.git snowball
cd snowball
```

**2. Install dependencies**

Install the versions recorded in `package-lock.json`:

```bash
npm ci
```

**3. Configure environment variables**

Copy the example configuration:

```bash
cp .env.example .env.local
```

Privately fill in your Plaid credentials in `.env.local`:

```env
PLAID_CLIENT_ID=your_plaid_client_id
PLAID_SECRET=your_plaid_production_secret
APP_ORIGIN=https://127.0.0.1:3000
```

The local environment file is covered by `.gitignore`. Never expose credentials through `NEXT_PUBLIC_` variables (the Supabase URL and publishable key are the only public values) or commit secrets. The server always uses Plaid Production and accepts only Production public tokens. Production calls reach your real banks and may be billed to your Plaid account.

In the Plaid Dashboard, under **Developers → API → Allowed redirect URIs**, add `https://127.0.0.1:3000/oauth` (your `APP_ORIGIN` followed by `/oauth`). Banks that use OAuth, such as Chase, Capital One, and Citi, return there to finish connecting. The same page finishes the access steps below.

Linking a bank asks for everything once: `products: ["liabilities"]`, `optional_products: ["statements"]` with the last 3 months (Plaid fetches them where it can, and the connection still succeeds where it can't: a required-if-supported product failed whole connections for Chase, since Plaid supports Statements only for depository accounts), `transactions: { days_requested: 730 }`, and `additional_consented_products: ["transactions"]` (Plaid bills Transactions only when Snowball first uses it). Plaid prices Statements by the number of statements in the range, billed when the connection is created. Snowball doesn't use Link's update mode: a bank linked before transactions or statements were asked for, or whose statements couldn't be fetched at link, gets them only by being disconnected and connected again. Plaid's docs list Statements for bank (depository) accounts only; whether an institution returns credit-card statements has to be checked per bank.

**4. Start the development server**

```bash
npm run dev
```

Open **https://127.0.0.1:3000**. `npm run dev` uses `next dev --experimental-https`: the first run creates a local certificate in `certificates/` (ignored by Git) with mkcert and asks for your computer password to trust it. `APP_ORIGIN` must match the browser origin exactly, including `https`, the hostname, and the port. If you use a different port, update the setting and the Plaid redirect URI to match. `npm start` serves plain HTTP, so OAuth banks can't finish connecting there.

## Pace emails and the scheduled check (optional)

Pace works in the app without any of this. To also send pace emails:

1. Set `CRON_SECRET` in `.env.local` to at least 32 random characters. Without it, `POST /api/cron/pace` answers 404 to everyone.

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

2. Set `SMTP_HOST`, `SMTP_PORT` (587 by default, with STARTTLS required; 465 uses TLS from the start), `SMTP_USER`, `SMTP_PASSWORD`, and `EMAIL_FROM` for an SMTP provider you control. Each person's email address and the email text go to that provider. Without these, the check still runs and each email counts as failed and is retried later.
3. Call the route once a day while the server is running, from anything that can make a request (cron or launchd on your computer now; a host's scheduler later):

   ```bash
   curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://127.0.0.1:3000/api/cron/pace
   ```

   It answers with counts only: `{ "accounts", "refreshed", "emails", "skipped", "failed" }`.

For everyone with a saved plan, the check refreshes their banks through Plaid Production when one is due for refresh (with nobody signed in), works out their pace, and sends what's due. A behind email goes out only when the month that just ended is behind and that slip hasn't been emailed; saving a plan again lets a later slip email. A milestone email covers the milestones reached in the month that just ended. Nothing is sent for a month that couldn't be checked, while pace is paused, to an account without an email address, or after the person turned pace emails off. Each email is recorded before it's sent and released if sending fails, so a missed day or a failed send is caught up at the next run, and nothing goes out twice. An account in the middle of another action is skipped until the next run.

Links in the emails use `APP_ORIGIN`, so with the local address they only open on this computer. The unsubscribe link works signed out; a mail scanner that follows links can trigger it, and the Account page turns the emails back on.

For fraud scoring and alerts, which are also optional, see [Fraud detection](fraud-detection.md).

## Supabase setup

Snowball requires a Supabase project for sign-in and for storing each user's connections and payoff plan in Postgres.

1. Create a Supabase project (a separate one for development is recommended).
2. In `.env.local`, set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (Project Settings → API), `DATABASE_URL` (transaction pooler, port 6543), and `MIGRATION_DATABASE_URL` (session pooler or direct connection, port 5432). The publishable key is designed to be public; every other value is a secret.
3. Generate `TOKEN_ENCRYPTION_KEY` and add it to `.env.local`. Keep it out of Supabase; losing it makes stored Plaid tokens unusable.

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

4. Apply the migrations in `drizzle/`: `npx drizzle-kit migrate`. This changes the database. `0002_connection_access` and `0003_connection_offered` add the saved access columns and change no data; select **Refresh** afterwards so each bank's access is recorded. `0005_balance_history` adds the balance history table and changes no existing data; history fills in at the next refresh. `0007_fraud_alerts` adds the fraud alerts table and changes no existing data. `0006_pace` adds the tables for pace emails already sent and per-person settings, and changes no existing data. `0004_connection_refresh_attempt` adds when each connection was last refreshed or tried and changes no data; until a connection's first attempt is recorded, its last-fetched time decides when it's due for refresh. `0001_remove_sandbox_data` permanently deletes every saved connection and payoff plan, because everything saved before the switch to Production came from Plaid Sandbox; those Sandbox Items are not revoked at Plaid.
5. In the Supabase dashboard, under **Authentication → URL Configuration**, set the Site URL to `https://127.0.0.1:3000` (your `APP_ORIGIN`) and add `https://127.0.0.1:3000/**` as a redirect URL. (Sign-in links include a return path, so an exact callback URL is not enough.)
6. Optional, and only possible after setting up custom SMTP: under **Authentication → Email Templates**, change the link in **Confirm signup** to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email` and in **Reset password** to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password`. These links work in any browser. With the default templates, confirmation and reset links go through `/auth/callback` and must be opened in the same browser where you signed up or requested the reset; otherwise sign-in shows that the link has expired.
7. For Google sign-in, create an OAuth client in Google Cloud with the authorized redirect URI `https://<project-ref>.supabase.co/auth/v1/callback`, then enter its client ID and secret under **Authentication → Providers → Google**.

Supabase's built-in email service only delivers to your project's team members and sends very few messages per hour. That's enough to test with your own address; configure custom SMTP before letting anyone else sign up.

For how the tables are protected, see [Security](security.md#database).

## Plaid documentation

See the [Plaid Quickstart](https://plaid.com/docs/quickstart/), [Liabilities documentation](https://plaid.com/docs/liabilities/), and [OAuth guide](https://plaid.com/docs/link/oauth/) for integration details.
