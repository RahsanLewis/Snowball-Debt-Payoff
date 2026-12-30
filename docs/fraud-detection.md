# Fraud detection

[Back to the README](../README.md)

Snowball works without this. With a [Machine Learning Fraud Detector](https://github.com/RahsanLewis/machine-learning-fraud-detector) scoring API running, set both of these in `.env.local`:

```env
FRAUD_API_URL=https://your-fraud-detector.example.com
FRAUD_API_KEY=the_same_key_as_the_fraud_detector
```

Every refresh (the Refresh button, automatic refreshes, and the scheduled pace check) then sends the transactions it read to `POST {FRAUD_API_URL}/score`, once per person, with the key in the `X-API-Key` header. Linking a bank doesn't score. What happens:

- **What is sent**: that person's full credit card transaction history from every bank with transaction access (up to 730 days, posted and pending), in one request, under Plaid's field names: `transaction_id`, `account_id`, `amount`, `date`, `authorized_date`, `name`, `merchant_name`, `payment_channel`, `personal_finance_category`, `pending`, and `pending_transaction_id`. Only transactions on the credit cards Snowball shows are sent, each once; nothing from a checking or savings account is. No name, email address, or Snowball user ID goes with them.
- **What comes back** decides which purchases become alerts (below); scores themselves are never saved. The server log gets one line, such as `fraud scoring: 412 scored, 37 skipped, 2 alerts`: card purchases given a fraud score, transactions the detector skipped (payments, fees, refunds, and so on), and alerts. Purchase details are never logged.
- **It never fails a refresh.** Scoring runs after cards, derived APRs, and balance history are saved, and waits at most 10 seconds. If the detector is down, slow, or answers with an error, the log says so by kind alone (`fraud scoring: not scored (timeout)`, `(unreachable)`, `(status 500)`, `(bad response)`) and the refresh finishes as usual, up to 10 seconds later.
- **HTTPS only.** An `http` address is refused (`not scored (url is not https)`) unless the detector runs on the same computer (`localhost`, `127.0.0.1`, or `[::1]`). With only one of the two variables set, the log says `not scored (not configured)`; with neither, scoring is off and nothing is logged. More than 20,000 transactions (the detector's limit) aren't sent.

Flagged purchases become **alerts**:

- **Each purchase once.** An alert is saved in `fraud_alerts` under the purchase's transaction id. When a pending charge posts, its alert moves to the posted id through Plaid's `pending_transaction_id` and keeps its explanation, answer, and original amount; a different posted amount is saved next to it. If Plaid leaves that link out, the posted charge can be flagged a second time. Disconnecting and reconnecting a bank also starts over, because its alerts are deleted and Plaid gives new ids.
- **Recent purchases only.** A purchase must be no older than 7 days before its bank was connected, and no older than 30 days at the refresh that flagged it.
- **Explained afterwards.** Once the refresh has answered and released the account lock, Snowball sends the same transactions, plus the flagged ids (at most 5 per request), to `POST {FRAUD_API_URL}/explain` and waits up to 45 seconds. The detector may send each alert's amount, category, date, and reasons to Anthropic's Claude to write the text, never merchant names or ids. The detector must be a version that has `/explain`.
- **Retried up to 3 times in all**, at least an hour apart. Transactions are never saved, so a retry waits for a later refresh to read them again. A refresh whose scoring failed doesn't use up a try. The log gets one line, such as `fraud explanations: 1 of 1 saved` or `fraud explanations: none (timeout)`.
- **What is saved**: the card, transaction id, merchant, amount (and posted amount), date, explanation text, its status and tries, and the person's answer. Not the score, reasons, category, or any other transaction. Disconnecting the bank deletes its alerts.

To look at alerts without having a real one, set `FRAUD_DEMO_ALERTS=true` and restart `npm run dev`. Three made-up alerts marked **Example** appear, one for each state of an explanation. They work with the detector off, are never saved or sent anywhere, and forget their answers when the dev server restarts. A production build ignores the setting.

To check the connection to a real detector running on this computer, `node --env-file=.env.local scripts/try-fraud-detector.mjs` sends it made-up purchases and prints what `/score` and `/explain` answer. It refuses any other address and never reads your account or database. If the detector has LLM credentials, each alert makes 2 paid LLM requests.

To see which purchases were flagged while developing, also set `FRAUD_PRINT_ALERTS=true`. After the counts line, each alert is printed with its date (the day it was authorised, or posted when Plaid has no authorised date), merchant (Plaid's merchant name, or the statement text), amount, and fraud score. A second line has Plaid's primary and detailed category, its confidence in them, and the payment channel, with `none` for anything Plaid didn't give (Plaid's own `UNKNOWN` confidence is printed as it is):

```text
fraud alert: 2026-11-19  Made Up Jeweler  1250.00  score 0.97
    GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_ONLINE_MARKETPLACES  confidence HIGH  channel online
```

It is off unless the value is exactly `true`, and it is for development only:

- A production build (`npm run build` with `npm start`, or a hosted server) ignores it.
- The lines are printed only when the dev server's output is a terminal. If the output is redirected or piped, only the counts line appears.
- The lines are written straight to the terminal rather than through `console`, because `next dev` copies every server `console` line into `.next/dev/logs/next-development.log`. The counts line is in that file; alert lines never are, and Snowball writes them to no file. Your terminal's scrollback, or anything recording the terminal, still holds them.

All four variables are read only on the server.
