import "server-only";
import type { CardTransaction } from "./derived-apr";

// Plaid's personal_finance_category for a transaction, all three parts.
export type PlaidCategory = { primary: string | null; detailed: string | null; confidenceLevel: string | null };

// A card transaction with the extra Plaid fields the fraud detector reads. Derived APRs and balance
// history use only the CardTransaction part.
export type ScorableTransaction = CardTransaction & {
  transactionId: string; pendingTransactionId: string | null; authorizedDate: string | null;
  merchantName: string | null; paymentChannel: string | null; personalFinanceCategory: PlaidCategory | null;
};

// What scoring found, as counts only: card purchases given a fraud score, transactions the detector
// skipped (payments, fees, refunds, and so on), and alerts. Or why nothing was scored.
export type ScoringOutcome =
  | { ok: true; scored: number; skipped: number; alerts: number }
  | { ok: false; reason: string };

// One alert's details, for the dev-only terminal print. Never saved, and never passed to console.
export type AlertDetail = {
  date: string; merchant: string; amount: number; score: number;
  category: PlaidCategory | null; paymentChannel: string | null;
};

// What /explain said about each requested purchase, by transaction id. "explained" always has text.
// Or why it said nothing.
export type ExplainOutcome =
  | { ok: true; explanations: Map<string, { status: "explained"; text: string } | { status: "not_an_alert" | "skipped" | "not_found" }> }
  | { ok: false; reason: string };

// The refresh waits this long for the detector, then carries on without a score.
export const SCORING_TIMEOUT_MS = 10_000;
// The detector gives its LLM up to 30 seconds and scores the history first, so this is longer.
export const EXPLAIN_TIMEOUT_MS = 45_000;
// The detector's limits for one request.
export const MAX_TRANSACTIONS = 20_000;
export const MAX_EXPLAINED = 5;
// Longer than any explanation the detector writes (two to four sentences).
const MAX_EXPLANATION_LENGTH = 2_000;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

// The address of one of the detector's endpoints, or the reason there isn't one. Transactions only ever leave over
// HTTPS, except to a detector running on this machine.
function detectorUrl(path: "/score" | "/explain"): { url: string } | { reason: string } {
  const base = process.env.FRAUD_API_URL?.trim(), key = process.env.FRAUD_API_KEY?.trim();
  if (!base && !key) return { reason: "off" };
  if (!base || !key) return { reason: "not configured" };
  let url: URL;
  try { url = new URL(`${base.replace(/\/+$/, "")}${path}`); } catch { return { reason: "not configured" }; }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) return { reason: "url is not https" };
  return { url: url.href };
}

// A transaction under Plaid's own field names, as the detector expects it.
function toPlaidFields(transaction: ScorableTransaction) {
  const category = transaction.personalFinanceCategory;
  return {
    transaction_id: transaction.transactionId, account_id: transaction.accountId, amount: transaction.amount,
    date: transaction.date, authorized_date: transaction.authorizedDate, name: transaction.name,
    merchant_name: transaction.merchantName, payment_channel: transaction.paymentChannel,
    personal_finance_category: category && { primary: category.primary, detailed: category.detailed, confidence_level: category.confidenceLevel },
    pending: transaction.pending, pending_transaction_id: transaction.pendingTransactionId,
  };
}

// The transactions that may be sent: those on the given credit cards that have an id, each once.
function sendable(transactions: ScorableTransaction[], cardIds: string[]): ScorableTransaction[] {
  const cards = new Set(cardIds), seen = new Set<string>();
  return transactions.filter((transaction) => {
    if (!cards.has(transaction.accountId) || !transaction.transactionId || seen.has(transaction.transactionId)) return false;
    seen.add(transaction.transactionId);
    return true;
  });
}

// One request to the detector: its answer, or why there isn't one.
async function askDetector(url: string, body: unknown, timeoutMs: number): Promise<{ ok: true; body: unknown } | { ok: false; reason: string }> {
  const response = await fetch(url, {
    method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    headers: { "content-type": "application/json", "x-api-key": process.env.FRAUD_API_KEY!.trim() },
    body: JSON.stringify(body),
  });
  if (!response.ok) return { ok: false, reason: `status ${response.status}` };
  return { ok: true, body: await response.json() };
}

// The error's message could quote the address or the data, so only its kind is kept.
function failureReason(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  return name === "SyntaxError" ? "bad response" : "unreachable";
}

// Sends one person's full card transaction history to the fraud detector and returns the counts.
// Only transactions on the given credit cards are sent, each once. Never throws: when the detector
// is off, not configured, slow, unreachable, or answers badly, the outcome says why and the caller
// carries on. Nothing is saved, and neither the transactions nor the detector's answer is logged.
// Only when onAlerts is given are each alert's details worked out and handed to it. onFlagged gets the
// flagged transactions themselves, for saving as alerts.
export async function scoreTransactions(
  transactions: ScorableTransaction[], cardIds: string[], timeoutMs = SCORING_TIMEOUT_MS, onAlerts?: (alerts: AlertDetail[]) => void,
  onFlagged?: (flagged: ScorableTransaction[]) => void,
): Promise<ScoringOutcome> {
  try {
    const target = detectorUrl("/score");
    if ("reason" in target) return { ok: false, reason: target.reason };
    const own = sendable(transactions, cardIds);
    if (!own.length) return { ok: false, reason: "no transactions" };
    if (own.length > MAX_TRANSACTIONS) return { ok: false, reason: "too many transactions" };
    const answer = await askDetector(target.url, { transactions: own.map(toPlaidFields) }, timeoutMs);
    if (!answer.ok) return answer;
    const { purchases, skipped } = (answer.body ?? {}) as { purchases?: unknown; skipped?: unknown };
    if (!Array.isArray(purchases) || !Array.isArray(skipped)) return { ok: false, reason: "bad response" };
    const flagged = purchases.filter((purchase) => purchase?.alert === true);
    const sent = new Map(own.map((transaction) => [transaction.transactionId, transaction]));
    onFlagged?.(flagged.flatMap((purchase) => sent.get(purchase.transaction_id) ?? []));
    if (onAlerts) {
      onAlerts(flagged.flatMap((purchase): AlertDetail[] => {
        const transaction = sent.get(purchase.transaction_id);
        // The date and merchant the detector judged: the authorised day and Plaid's merchant name when it has them.
        return transaction ? [{ date: transaction.authorizedDate ?? transaction.date, merchant: transaction.merchantName ?? transaction.name,
          amount: transaction.amount, score: Number(purchase.score),
          category: transaction.personalFinanceCategory, paymentChannel: transaction.paymentChannel }] : [];
      }));
    }
    return { ok: true, scored: purchases.length, skipped: skipped.length, alerts: flagged.length };
  } catch (error) { return { ok: false, reason: failureReason(error) }; }
}

// Asks the detector to explain up to MAX_EXPLAINED flagged purchases. It needs the same full history as
// scoring, because it scores the purchases again. Never throws, and logs nothing. An entry that isn't
// readable is left out, so the caller can try that purchase again.
export async function explainTransactions(
  transactions: ScorableTransaction[], cardIds: string[], transactionIds: string[], timeoutMs = EXPLAIN_TIMEOUT_MS,
): Promise<ExplainOutcome> {
  try {
    const target = detectorUrl("/explain");
    if ("reason" in target) return { ok: false, reason: target.reason };
    const own = sendable(transactions, cardIds);
    if (!own.length || !transactionIds.length) return { ok: false, reason: "no transactions" };
    if (own.length > MAX_TRANSACTIONS) return { ok: false, reason: "too many transactions" };
    const answer = await askDetector(target.url, { transactions: own.map(toPlaidFields), transaction_ids: transactionIds }, timeoutMs);
    if (!answer.ok) return answer;
    const { explanations } = (answer.body ?? {}) as { explanations?: unknown };
    if (!Array.isArray(explanations)) return { ok: false, reason: "bad response" };
    const asked = new Set(transactionIds);
    const read: Extract<ExplainOutcome, { ok: true }>["explanations"] = new Map();
    for (const entry of explanations) {
      const id = entry?.transaction_id, status = entry?.status;
      if (!asked.has(id)) continue;
      if (status === "not_an_alert" || status === "skipped" || status === "not_found") read.set(id, { status });
      const text = typeof entry.alert_text === "string" ? entry.alert_text.trim() : "";
      if (status === "explained" && text && text.length <= MAX_EXPLANATION_LENGTH) read.set(id, { status, text });
    }
    return { ok: true, explanations: read };
  } catch (error) { return { ok: false, reason: failureReason(error) }; }
}

// The one line a refresh logs about fraud scoring: counts, or why nothing was scored. Null when
// there is nothing worth saying (scoring is off, or no transactions were read).
export function scoringLogLine(outcome: ScoringOutcome): string | null {
  if (outcome.ok) return `fraud scoring: ${outcome.scored} scored, ${outcome.skipped} skipped, ${outcome.alerts} alerts`;
  if (outcome.reason === "off" || outcome.reason === "no transactions") return null;
  return `fraud scoring: not scored (${outcome.reason})`;
}

// Whether each alert's details may be printed: only when FRAUD_PRINT_ALERTS is "true", never in a
// production build, and only when the server's output is a terminal rather than a file or a pipe.
// next dev sometimes passes the server's output through its own process; it sets
// NEXT_PRIVATE_PROMPT_OUTPUT only when that process is itself writing to a terminal.
export function alertsPrintable(): boolean {
  if (process.env.FRAUD_PRINT_ALERTS !== "true" || process.env.NODE_ENV === "production") return false;
  return process.stdout.isTTY === true || process.env.NEXT_PRIVATE_PROMPT_OUTPUT === "1";
}

// Text from Plaid without control characters, so it can't move the cursor or recolour the terminal.
const printable = (text: string | null) => String(text ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();

// One alert as a terminal line.
export function alertLine(alert: AlertDetail): string {
  const merchant = printable(alert.merchant) || "(no merchant)";
  const amount = Number.isFinite(alert.amount) ? alert.amount.toFixed(2) : "?";
  const score = Number.isFinite(alert.score) ? String(Number(alert.score.toFixed(4))) : "?";
  return `fraud alert: ${alert.date}  ${merchant}  ${amount}  score ${score}`;
}

// The indented line under an alert: Plaid's primary and detailed category, how confident Plaid is in
// them, and the payment channel. "none" marks a value Plaid didn't give, unlike its own UNKNOWN.
export function alertDetailsLine({ category, paymentChannel }: Pick<AlertDetail, "category" | "paymentChannel">): string {
  const shown = (text: string | null | undefined) => printable(text ?? null) || "none";
  return `    ${shown(category?.primary)} > ${shown(category?.detailed)}  confidence ${shown(category?.confidenceLevel)}  channel ${shown(paymentChannel)}`;
}

// Prints each alert and its details straight to the terminal. It deliberately doesn't use console: next dev copies
// every console line into a log file under .next, and these lines must never reach a file.
export function printAlerts(alerts: AlertDetail[], write: (text: string) => unknown = (text) => process.stdout.write(text)) {
  if (alerts.length) write(alerts.map((alert) => `${alertLine(alert)}\n${alertDetailsLine(alert)}\n`).join(""));
}
