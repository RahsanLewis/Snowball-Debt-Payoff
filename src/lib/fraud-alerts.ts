import "server-only";
import { after } from "next/server";
import { cents, utcDay } from "@/lib/balance-history";
import { explainTransactions, MAX_EXPLAINED, type ScorableTransaction } from "@/lib/fraud-scoring";
import { addFraudAlerts, claimExplanations, connectedAt, listFraudAlerts, movePendingAlert, saveExplanation, type SavedAlert } from "@/lib/store";
import type { FraudAlert } from "@/lib/types";

const DAY_MS = 24 * 60 * 60 * 1000;
// Which purchases may become alerts: none older than this before its bank was connected, and none
// older than this before the refresh that flagged it.
export const DAYS_BEFORE_CONNECTING = 7;
export const RECENT_DAYS = 30;
// An explanation is tried this many times in all, this far apart, each after a refresh.
export const MAX_TRIES = 3;
export const RETRY_AFTER_MS = 60 * 60 * 1000;
// How long a try may still be running: the detector's time limit, and a little for saving.
const WORKING_MS = 60_000;

// The day a purchase is judged by: when it was authorised, or posted when Plaid doesn't say.
const purchaseDay = (transaction: ScorableTransaction) => transaction.authorizedDate ?? transaction.date;

// The first day whose purchases may become alerts, for a bank connected at this time.
export function alertCutoff(connected: Date, now: Date): string {
  return utcDay(new Date(Math.max(connected.getTime() - DAYS_BEFORE_CONNECTING * DAY_MS, now.getTime() - RECENT_DAYS * DAY_MS)));
}

// Saves what a refresh found: first moves the alert of each pending charge that has now posted to the
// posted one, then adds the flagged purchases that have no alert yet and aren't older than the cutoff.
// connectionOf: each credit card's connection. Callers hold the account lock.
export async function recordAlerts(
  userId: string, transactions: ScorableTransaction[], flagged: ScorableTransaction[], connectionOf: Map<string, string>, now = new Date(),
) {
  const alerts = new Map((await listFraudAlerts(userId)).map((alert) => [alert.transactionId, alert]));
  for (const { transactionId, pendingTransactionId, amount } of transactions) {
    const alert = pendingTransactionId ? alerts.get(pendingTransactionId) : undefined;
    if (!alert || alerts.has(transactionId)) continue;
    const posted = cents(amount);
    await movePendingAlert(userId, pendingTransactionId!, { transactionId, postedAmountCents: posted === alert.amountCents ? null : posted });
    alerts.delete(pendingTransactionId!); alerts.set(transactionId, alert);
  }
  const fresh = flagged.filter((transaction) => !alerts.has(transaction.transactionId));
  if (!fresh.length) return;
  const connected = await connectedAt(userId);
  await addFraudAlerts(userId, fresh.flatMap((transaction) => {
    const plaidItemId = connectionOf.get(transaction.accountId), since = plaidItemId && connected.get(plaidItemId);
    if (!since || purchaseDay(transaction) < alertCutoff(since, now)) return [];
    return [{ plaidItemId, cardId: transaction.accountId, transactionId: transaction.transactionId, day: purchaseDay(transaction),
      merchant: transaction.merchantName ?? transaction.name, amountCents: cents(transaction.amount) }];
  }));
}

const mayTry = (alert: SavedAlert, now: Date) => alert.explanationStatus === "waiting" && alert.explanationTries < MAX_TRIES
  && (!alert.lastTriedAt || now.getTime() - alert.lastTriedAt.getTime() > RETRY_AFTER_MS);

// The alerts due a try whose purchases are among these transactions; the detector can't explain others.
async function dueAlerts(userId: string, transactions: ScorableTransaction[], now: Date): Promise<string[]> {
  const read = new Set(transactions.map((transaction) => transaction.transactionId));
  return (await listFraudAlerts(userId)).filter((alert) => mayTry(alert, now) && read.has(alert.transactionId)).map((alert) => alert.id);
}

// The work of explaining this person's alerts, to run once the account lock is released; null when
// none is due. It holds the transactions in memory until then, because they are never saved. Each try
// is counted before it's made. Never throws, and logs counts or a reason only.
export async function explanationWork(userId: string, transactions: ScorableTransaction[], cardIds: string[], now = new Date()): Promise<(() => Promise<void>) | null> {
  const due = await dueAlerts(userId, transactions, now);
  if (!due.length) return null;
  return async () => {
    try {
      for (let start = 0; start < due.length; start += MAX_EXPLAINED) {
        const at = new Date(Math.max(Date.now(), now.getTime()));
        const claimed = await claimExplanations(userId, due.slice(start, start + MAX_EXPLAINED), { maxTries: MAX_TRIES, triedBefore: new Date(at.getTime() - RETRY_AFTER_MS), now: at });
        if (!claimed.length) continue;
        const outcome = await explainTransactions(transactions, cardIds, claimed.map((alert) => alert.transactionId));
        // The other alerts keep their tries for a refresh when the detector answers.
        if (!outcome.ok) { console.info(`fraud explanations: none (${outcome.reason})`); return; }
        let saved = 0;
        for (const alert of claimed) {
          const found = outcome.explanations.get(alert.transactionId);
          // Not found: the charge posted under a new id after these transactions were read. A later refresh has it.
          if (!found || found.status === "not_found") continue;
          // The detector no longer sees an alert, so asking again won't bring an explanation.
          await saveExplanation(userId, alert.id, found.status === "explained" ? found.text : null);
          if (found.status === "explained") saved++;
        }
        console.info(`fraud explanations: ${saved} of ${claimed.length} saved`);
      }
    } catch { console.info("fraud explanations: none (couldn’t be saved)"); }
  };
}

// Runs a refresh's explanation work after its response is sent. A refresh never fails over it.
export function runAfterResponse(work: (() => Promise<void>) | null) {
  if (!work) return;
  try { after(work); } catch { console.info("fraud explanations: none (couldn’t be scheduled)"); }
}

// A saved alert as the app shows it: no transaction id, and where its explanation stands.
export function alertView(alert: SavedAlert, now = new Date()): FraudAlert {
  const { id, plaidItemId: connectionId, cardId, merchant, day, amountCents, postedAmountCents, explanation, answer, done } = alert;
  const running = now.getTime() - (alert.lastTriedAt ?? alert.createdAt).getTime() < WORKING_MS;
  const explanationState = alert.explanationStatus !== "waiting" ? alert.explanationStatus
    : running ? "working" : alert.explanationTries < MAX_TRIES ? "later" : "unavailable";
  return { id, connectionId, cardId, merchant, day, amountCents, postedAmountCents, explanationState, explanation, answer, done };
}
