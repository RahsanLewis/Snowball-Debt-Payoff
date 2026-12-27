import { balanceChanges, balanceSeries, rebuildBalances, type BalanceHistoryView, type HistoryDay } from "@/lib/balance-history";
import { addDerivedAprs, statementClose } from "@/lib/derived-apr";
import { calculateForSaving, cardSetKey, planToSave } from "@/lib/save-plan";
import type { Card, Connection, PayoffPlan } from "@/lib/types";
import { DEMO_BANKS, DEMO_PAYMENT_CENTS, demoLedger, type DemoLedger } from "@/demo/ledger";

// The made-up accounts as the real app would hold them after a refresh on the demo day: derived
// APRs, balance history, and the saved plan are worked out by the app's own code, not written here.
export type DemoAccounts = { today: string; connections: Connection[]; history: HistoryDay[]; plan: PayoffPlan | null };

// The demo's clock: a moment that falls on the demo day both in UTC, which plans use, and in the
// visitor's own time zone, which due dates use.
export function demoNow(day: string): Date {
  const noon = new Date(`${day}T12:00:00Z`);
  return noon.getDate() === Number(day.slice(8)) ? noon : new Date(`${day}T09:00:00Z`);
}

const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

// Connections as they were on a day, from the ledger's balances at the end of `asOf`.
async function connectionsAt(ledger: DemoLedger, asOf: string, now: Date): Promise<Connection[]> {
  const known = ledger.transactions.filter((transaction) => transaction.date <= asOf);
  const cards = await addDerivedAprs(ledger.cardsAt(asOf), ["transactions"], [], async () => known, now);
  const fetchedAt = now.toISOString();
  return DEMO_BANKS.map(({ id, institution, cards: ids }) => ({ id, institution, cards: ids.map((cardId) => cards.find((card) => card.id === cardId)!),
    fetchedAt, refreshAttemptedAt: fetchedAt, error: null, access: ["liabilities", "transactions"], offered: ["liabilities", "transactions"] }));
}

export async function demoAccounts(today: string): Promise<DemoAccounts> {
  const ledger = demoLedger(today);
  const connections = await connectionsAt(ledger, dayBefore(today), demoNow(today));
  // Balance history is rebuilt from the transactions, as a refresh does it.
  const from = ledger.transactions[0].date;
  const history = connections.flatMap((connection) => connection.cards.flatMap((card: Card) => {
    const own = ledger.transactions.filter((transaction) => transaction.accountId === card.id);
    return rebuildBalances(Math.round(card.balance! * 100), own, from, today, statementClose(card, own))
      .map(({ day, cents }): HistoryDay => ({ connectionId: connection.id, cardId: card.id, day, cents, source: "rebuilt" }));
  }));
  // The plan as it was saved months ago, from the cards as they were then.
  const savedAt = demoNow(ledger.planSavedOn);
  const then = await connectionsAt(ledger, ledger.planSavedOn, savedAt);
  const { plan } = planToSave({ ...calculateForSaving(then, DEMO_PAYMENT_CENTS, savedAt), connections: then, earlier: null, history: [], fingerprint: cardSetKey(then), now: savedAt });
  return { today, connections, history, plan };
}

export const demoHistoryView = (connections: Connection[], history: HistoryDay[], today: string): BalanceHistoryView =>
  ({ ...balanceChanges(connections, history, today), series: balanceSeries(connections, history, today) });
