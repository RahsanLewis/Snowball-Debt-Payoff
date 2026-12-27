import "server-only";
import { addDerivedAprs } from "@/lib/derived-apr";
import { explanationWork, recordAlerts } from "@/lib/fraud-alerts";
import { alertsPrintable, printAlerts, scoreTransactions, scoringLogLine, type AlertDetail, type ScorableTransaction } from "@/lib/fraud-scoring";
import { errorMessage } from "@/lib/http";
import { fetchAccess, fetchCards, fetchTransactions } from "@/lib/plaid";
import { accessTokenFor, markConnectionError, markRefreshAttempted, saveAccess, saveBalanceHistory, saveCards } from "@/lib/store";
import type { Connection } from "@/lib/types";

// Refreshes every one of a person's connections from Plaid: cards, access, derived APRs, and
// balance history. A connection that can't be read keeps its earlier cards and is marked with the
// error. Once everything is saved, the transactions the refresh read are sent to the fraud detector
// in one request, and only the counts it answers with are logged (the dev-only FRAUD_PRINT_ALERTS
// option also prints each alert to the terminal). Newly flagged purchases are saved as alerts.
// Callers hold the account lock. Returns the work of explaining alerts, which can take 30 seconds or
// more, for the caller to run after releasing the lock and answering (runAfterResponse); null if none.
export async function refreshConnections(userId: string, current: Connection[]): Promise<(() => Promise<void>) | null> {
  await markRefreshAttempted(userId);
  const history: ScorableTransaction[] = [], connectionOf = new Map<string, string>();
  await Promise.all(current.map(async ({ id, cards: previous, access: saved }) => {
    let token: string;
    let fetched: Awaited<ReturnType<typeof fetchCards>>;
    try {
      token = (await accessTokenFor(userId, id))!;
      fetched = await fetchCards(token);
    } catch (error) { await markConnectionError(userId, id, errorMessage(error)); return; }
    // Access decides which prompts to show and whether transactions can be read; keep the last known value on failure.
    let allowed = saved;
    try { const access = await fetchAccess(token); allowed = access.allowed; await saveAccess(userId, id, access); } catch {}
    // The transactions read for derived APRs also rebuild balance history.
    const read: { transactions?: ScorableTransaction[]; from?: string } = {};
    const cards = await addDerivedAprs(fetched.cards, allowed, previous, async (accountIds, from, to) => {
      read.from = from;
      return read.transactions = await fetchTransactions(token, accountIds, from, to);
    });
    if (read.transactions) { history.push(...read.transactions); for (const card of fetched.cards) connectionOf.set(card.id, id); }
    try { await saveCards(userId, id, { ...fetched, cards }); }
    catch (error) { await markConnectionError(userId, id, errorMessage(error)); return; }
    // Balance history is secondary: if saving it fails, the refresh still succeeded and the next one fills it in.
    try { await saveBalanceHistory(userId, id, { cards, fetchedAt: fetched.fetchedAt, transactions: read.transactions ?? null, from: read.from ?? fetched.fetchedAt }); }
    catch {}
  }));
  // Fraud scoring is secondary: the refresh is already saved, and nothing here can undo or fail it.
  try {
    // Alert details exist only when the dev-only FRAUD_PRINT_ALERTS option allows printing them.
    let alerts: AlertDetail[] = [], flagged: ScorableTransaction[] = [];
    const cardIds = [...connectionOf.keys()];
    const outcome = await scoreTransactions(history, cardIds, undefined, alertsPrintable() ? (found) => { alerts = found; } : undefined, (found) => { flagged = found; });
    const line = scoringLogLine(outcome);
    if (line) console.info(line);
    printAlerts(alerts);
    // Without scores nothing is saved or explained, so a detector that is down doesn't use up tries.
    if (!outcome.ok) return null;
    await recordAlerts(userId, history, flagged, connectionOf);
    return await explanationWork(userId, history, cardIds);
  } catch { return null; }
}
