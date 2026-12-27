// Runs the public demo's made-up purchases through a fraud detector on this computer and saves what
// it answers in src/demo/saved-alerts.json, which is all the demo ever shows. The demo itself never
// calls the detector. It never reads your account, your banks, or the database.
//
//   node --env-file=.env.local scripts/save-demo-alerts.mjs [--score-only] [YYYY-MM-DD]
//
// The demo always takes place on the day given here (today without one), because the detector's text
// names the purchase's date. Scoring is free. Explaining makes 2 paid LLM requests, and happens only
// when the detector flags the one unusual purchase and nothing else. Nothing is saved unless the LLM
// wrote the text. --score-only stops before explaining. Commit the file it writes; never edit it.
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { demoLedger, FLAGGED_ID, ORDINARY_ID } from "../src/demo/ledger.ts";

const stop = (message) => { console.error(message); process.exit(1); };
const key = process.env.FRAUD_API_KEY?.trim();
let base;
try { base = new URL(process.env.FRAUD_API_URL?.trim() ?? ""); } catch { stop("Set FRAUD_API_URL in .env.local, such as http://127.0.0.1:8000."); }
if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) stop("This script only talks to a detector on this computer (http://127.0.0.1:8000).");
if (!key) stop("Set FRAUD_API_KEY in .env.local to the detector's own key.");

const args = process.argv.slice(2), scoreOnly = args.includes("--score-only");
const local = new Date();
const day = args.find((arg) => /^\d{4}-\d{2}-\d{2}$/.test(arg))
  ?? [local.getFullYear(), local.getMonth() + 1, local.getDate()].map((part) => String(part).padStart(2, "0")).join("-");

// The same fields, under Plaid's names, that a refresh in the real app sends.
const transactions = demoLedger(day).transactions.map((item) => ({
  transaction_id: item.transactionId, account_id: item.accountId, amount: item.amount, date: item.date, authorized_date: item.authorizedDate,
  name: item.name, merchant_name: item.merchantName, payment_channel: item.paymentChannel,
  personal_finance_category: { primary: item.personalFinanceCategory.primary, detailed: item.personalFinanceCategory.detailed, confidence_level: item.personalFinanceCategory.confidenceLevel },
  pending: item.pending, pending_transaction_id: item.pendingTransactionId,
}));

async function ask(path, body, seconds) {
  try {
    const response = await fetch(`${base.href.replace(/\/+$/, "")}${path}`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(seconds * 1000),
      headers: { "content-type": "application/json", "x-api-key": key }, body: JSON.stringify(body),
    });
    if (!response.ok) stop(`${path} answered with status ${response.status}.`);
    return await response.json();
  } catch (error) { return stop(`${path} didn't answer (${error.name}). Is the detector running?`); }
}

const { purchases, skipped } = await ask("/score", { transactions }, 30);
const alerts = purchases.filter((item) => item.alert);
const flagged = purchases.find((item) => item.transaction_id === FLAGGED_ID), ordinary = purchases.find((item) => item.transaction_id === ORDINARY_ID);
console.log(`${day}: ${purchases.length} purchases scored, ${skipped.length} other transactions skipped, ${alerts.length} flagged.`);
for (const item of alerts) console.log(`  flagged: ${item.transaction_id} (score ${item.score})`);
console.log(`  ordinary purchase: score ${ordinary?.score}, flagged: ${ordinary?.alert}`);
if (!flagged?.alert || alerts.length !== 1) stop("Nothing saved: the demo needs the one unusual purchase flagged and nothing else.");
if (!ordinary || ordinary.alert || ordinary.habit_rule_applied || ordinary.not_enough_history) stop("Nothing saved: the ordinary purchase has to be left alone on its score.");
if (scoreOnly) process.exit(0);

const { explanations } = await ask("/explain", { transactions, transaction_ids: [FLAGGED_ID] }, 45);
const explanation = explanations?.find((item) => item.transaction_id === FLAGGED_ID);
if (explanation?.status !== "explained" || !explanation.alert_text) stop("Nothing saved: the detector didn't explain the purchase.");
if (explanation.written_by !== "llm") stop("Nothing saved: the detector used its template instead of the LLM. Check its LLM credentials.");

// What the detector answered, word for word, and hashes that show the purchases it saw and that this
// file wasn't edited afterwards.
const sha256 = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const saved = { day, scored: purchases.length, skipped: skipped.length, alerts: alerts.length, flagged, ordinary, explanation, sentSha256: sha256(transactions) };
const file = new URL("../src/demo/saved-alerts.json", import.meta.url);
await writeFile(file, `${JSON.stringify({ ...saved, savedSha256: sha256(saved) }, null, 2)}\n`);
console.log(`\n${explanation.alert_text}\n\nSaved to src/demo/saved-alerts.json.`);
