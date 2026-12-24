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

// The refresh waits this long for the detector, then carries on without a score.
export const SCORING_TIMEOUT_MS = 10_000;
// The detector's limit for one request.
export const MAX_TRANSACTIONS = 20_000;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

// The detector's /score address, or the reason there isn't one. Transactions only ever leave over
// HTTPS, except to a detector running on this machine.
function scoreUrl(): { url: string } | { reason: string } {
  const base = process.env.FRAUD_API_URL?.trim(), key = process.env.FRAUD_API_KEY?.trim();
  if (!base && !key) return { reason: "off" };
  if (!base || !key) return { reason: "not configured" };
  let url: URL;
  try { url = new URL(`${base.replace(/\/+$/, "")}/score`); } catch { return { reason: "not configured" }; }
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

// Sends one person's full card transaction history to the fraud detector and returns the counts.
// Only transactions on the given credit cards are sent, each once. Never throws: when the detector
// is off, not configured, slow, unreachable, or answers badly, the outcome says why and the caller
// carries on. Nothing is saved, and neither the transactions nor the detector's answer is logged.
export async function scoreTransactions(transactions: ScorableTransaction[], cardIds: string[], timeoutMs = SCORING_TIMEOUT_MS): Promise<ScoringOutcome> {
  try {
    const target = scoreUrl();
    if ("reason" in target) return { ok: false, reason: target.reason };
    const cards = new Set(cardIds), seen = new Set<string>();
    const own = transactions.filter((transaction) => {
      if (!cards.has(transaction.accountId) || !transaction.transactionId || seen.has(transaction.transactionId)) return false;
      seen.add(transaction.transactionId);
      return true;
    });
    if (!own.length) return { ok: false, reason: "no transactions" };
    if (own.length > MAX_TRANSACTIONS) return { ok: false, reason: "too many transactions" };
    const response = await fetch(target.url, {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      headers: { "content-type": "application/json", "x-api-key": process.env.FRAUD_API_KEY!.trim() },
      body: JSON.stringify({ transactions: own.map(toPlaidFields) }),
    });
    if (!response.ok) return { ok: false, reason: `status ${response.status}` };
    const body: unknown = await response.json();
    const { purchases, skipped } = (body ?? {}) as { purchases?: unknown; skipped?: unknown };
    if (!Array.isArray(purchases) || !Array.isArray(skipped)) return { ok: false, reason: "bad response" };
    return { ok: true, scored: purchases.length, skipped: skipped.length, alerts: purchases.filter((purchase) => purchase?.alert === true).length };
  } catch (error) {
    // The error's message could quote the address or the data, so only its kind is kept.
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") return { ok: false, reason: "timeout" };
    return { ok: false, reason: name === "SyntaxError" ? "bad response" : "unreachable" };
  }
}

// The one line a refresh logs about fraud scoring: counts, or why nothing was scored. Null when
// there is nothing worth saying (scoring is off, or no transactions were read).
export function scoringLogLine(outcome: ScoringOutcome): string | null {
  if (outcome.ok) return `fraud scoring: ${outcome.scored} scored, ${outcome.skipped} skipped, ${outcome.alerts} alerts`;
  if (outcome.reason === "off" || outcome.reason === "no transactions") return null;
  return `fraud scoring: not scored (${outcome.reason})`;
}
