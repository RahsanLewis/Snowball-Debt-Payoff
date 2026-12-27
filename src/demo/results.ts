import { FLAGGED_ID, demoLedger, ORDINARY_ID } from "@/demo/ledger";
import saved from "@/demo/saved-alerts.json" with { type: "json" };

// The fraud detector's real answers about the demo's made-up purchases, saved from an earlier run by
// scripts/save-demo-alerts.mjs. The alert text is the detector's own, word for word.
export type DetectorResult = { id: string; cardId: string; merchant: string; day: string; amountCents: number; score: number };

// The demo always takes place on the day the detector was run, since its text names a date.
export const DEMO_DAY = saved.day;
// Changes whenever the results are saved again, so a visitor's changes from before aren't mixed in.
export const DEMO_VERSION = saved.savedSha256;
export const DEMO_COUNTS = { scored: saved.scored, alerts: saved.alerts };
export const FLAGGED_TEXT = saved.explanation.alert_text;

function result(id: string, score: number): DetectorResult {
  const purchase = demoLedger(DEMO_DAY).transactions.find((transaction) => transaction.transactionId === id)!;
  return { id, cardId: purchase.accountId, merchant: purchase.merchantName!, day: purchase.date, amountCents: Math.round(purchase.amount * 100), score };
}
export const FLAGGED = result(FLAGGED_ID, saved.flagged.score);
export const LEFT_ALONE = result(ORDINARY_ID, saved.ordinary.score);
