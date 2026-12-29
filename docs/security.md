# Security

[Back to the README](../README.md)

## Access and secrets

Access tokens are stored encrypted in Postgres, decrypted only for Plaid calls, and excluded from browser responses. Every API route requires a signed-in user (401 otherwise), except the scheduled pace check (which answers only to `CRON_SECRET`) and the unsubscribe link (whose token can only turn pace emails off), and the server verifies the Supabase token's signature rather than trusting the cookie. Sign-in errors never reveal whether an account exists, and post-sign-in redirects only go to paths inside the app. Errors exclude raw Plaid and Supabase responses and credentials. Mutations require the configured origin, and overlapping mutations for the same user are rejected through a per-user database lock that expires after 90 seconds. Local servers bind to loopback, and the development server uses HTTPS.

See [Setup](setup.md#installation) for keeping credentials out of the browser and Git, and [Fraud detection](fraud-detection.md) for exactly what is sent to the detector.

## Database

The tables (`plaid_items`, `balance_history`, `fraud_alerts`, `payoff_plans`, `pace_emails`, `account_settings`, `account_locks`) have row-level security enabled with no policies, so the browser's public key can't read them; only server code connecting with `DATABASE_URL` can. Access tokens are stored encrypted, bound to their user and Item. `plaid_items` blocks deleting a Supabase user who still has Items, so connected banks are removed at Plaid first.
