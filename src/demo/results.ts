import { FLAGGED_ID, demoLedger } from "@/demo/ledger";
import saved from "@/demo/saved-alerts.json" with { type: "json" };

// The fraud detector's real answer about the demo's one flagged purchase, saved from an earlier run by
// scripts/save-demo-alerts.mjs. The alert text is the detector's own, word for word.

// The demo always takes place on the day the detector was run, since its text names a date.
export const DEMO_DAY = saved.day;
// Changes whenever the alert is saved again, so a visitor's changes from before aren't mixed in.
export const DEMO_VERSION = saved.savedSha256;
export const FLAGGED_TEXT = saved.explanation.alert_text;

const purchase = demoLedger(DEMO_DAY).transactions.find((transaction) => transaction.transactionId === FLAGGED_ID)!;
export const FLAGGED = { id: FLAGGED_ID, cardId: purchase.accountId, merchant: purchase.merchantName!, day: purchase.date, amountCents: Math.round(purchase.amount * 100) };
