// Development only: sends made-up purchases to a fraud detector running on this computer, and prints
// what its real /score and /explain answer. It never reads your account, your banks, or the database.
//
//   node --env-file=.env.local scripts/try-fraud-detector.mjs
//
// If the detector has LLM credentials, explaining makes 2 paid LLM requests for each alert.
const key = process.env.FRAUD_API_KEY?.trim();
const stop = (message) => { console.error(message); process.exit(1); };

let base;
try { base = new URL(process.env.FRAUD_API_URL?.trim() ?? ""); } catch { stop("Set FRAUD_API_URL in .env.local, such as http://127.0.0.1:8000."); }
if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) stop("This script only talks to a detector on this computer (http://127.0.0.1:8000).");
if (!key) stop("Set FRAUD_API_KEY in .env.local to the detector's own key.");

const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const purchase = (id, ago, amount, merchant, primary, detailed, channel) => ({
  transaction_id: id, account_id: "made-up-card", amount, date: day(ago), authorized_date: day(ago), name: merchant.toUpperCase(), merchant_name: merchant,
  payment_channel: channel, personal_finance_category: { primary, detailed, confidence_level: "HIGH" }, pending: false, pending_transaction_id: null,
});
// Four months of small, regular purchases, then two large ones at new merchants yesterday.
const usual = Array.from({ length: 40 }, (_, index) => index % 2
  ? purchase(`usual-${index}`, 125 - index * 3, 38 + index % 7, "Pretend Grocer", "FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES", "in store")
  : purchase(`usual-${index}`, 125 - index * 3, 14 + index % 5, "Imaginary Cafe", "FOOD_AND_DRINK", "FOOD_AND_DRINK_RESTAURANT", "in store"));
const transactions = [...usual,
  purchase("large-online", 1, 1150, "Made Up Electronics", "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_ELECTRONICS", "online"),
  purchase("large-in-store", 1, 950, "Made Up Jeweller", "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE", "in store")];

async function ask(path, body, seconds) {
  try {
    const response = await fetch(`${base.href.replace(/\/+$/, "")}${path}`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(seconds * 1000),
      headers: { "content-type": "application/json", "x-api-key": key }, body: JSON.stringify(body),
    });
    if (response.status === 404) stop(`The detector has no ${path}. Is it running a version that includes it?`);
    if (!response.ok) stop(`${path} answered with status ${response.status}.`);
    return await response.json();
  } catch (error) { return stop(`${path} didn't answer (${error.name}). Is the detector running?`); }
}

const { purchases } = await ask("/score", { transactions }, 10);
const alerts = purchases.filter((item) => item.alert);
console.log(`Scored ${purchases.length} made-up purchases: ${alerts.length} flagged.`);
if (!alerts.length) stop("Nothing was flagged, so there is nothing to explain.");
const { explanations } = await ask("/explain", { transactions, transaction_ids: alerts.slice(0, 5).map((item) => item.transaction_id) }, 45);
for (const { transaction_id: id, status, alert_text: text, written_by: author } of explanations) console.log(`\n${id}: ${status}${author ? ` (written by ${author})` : ""}\n${text ?? ""}`);
