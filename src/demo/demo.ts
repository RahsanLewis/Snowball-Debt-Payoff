import type { AppSource } from "@/components/app-source";
import { demoHistoryView, demoNow, type DemoAccounts } from "@/demo/accounts";
import { DEMO_VERSION, FLAGGED, FLAGGED_TEXT } from "@/demo/results";
import { paceView } from "@/lib/pace";
import { calculateForSaving, cardSetKey, planToSave, savedPlanView } from "@/lib/save-plan";
import type { AlertAnswer, AlertChange, Connection, FraudAlert, PayoffPlan } from "@/lib/types";

// The public demo's data and what a visitor does to it. Everything is calculated here in the browser
// with the app's own functions, and the visitor's changes are kept only in this browser's storage,
// under names the real app never uses.
export const DEMO_PREFIX = "snowball.demo";
export const DEMO_STORAGE_KEY = `${DEMO_PREFIX}.changes`;
// The demo's own storage: the changes, and the display choices the screens keep under the prefix.
const OWN_KEYS = [DEMO_STORAGE_KEY, `${DEMO_PREFIX}.cardSort`, `${DEMO_PREFIX}.balanceChange`];

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Changes = {
  version: string;
  // Banks the visitor disconnected, the plan they saved (null: the one the demo starts with), and their answers.
  removed: string[]; plan: PayoffPlan | null; answers: Partial<Record<string, { answer: AlertAnswer; done: boolean }>>;
};
const none = (): Changes => ({ version: DEMO_VERSION, removed: [], plan: null, answers: {} });

// Saved changes, unless they're unreadable or were made to an earlier version of the demo.
function readChanges(store: Store | null): Changes {
  try {
    const saved = JSON.parse(store?.getItem(DEMO_STORAGE_KEY) ?? "null");
    const readable = saved && saved.version === DEMO_VERSION && Array.isArray(saved.removed) && saved.answers && typeof saved.answers === "object"
      && (saved.plan === null || (saved.plan?.version === 4 && Array.isArray(saved.plan.projection) && Array.isArray(saved.plan.journey?.cards)));
    return readable ? saved : none();
  } catch { return none(); }
}

export type Demo = {
  source: AppSource;
  connections: () => Connection[];
  history: (connections: Connection[]) => ReturnType<typeof demoHistoryView>;
  alerts: () => FraudAlert[];
  // False when there is no such alert, or no steps to be done with.
  answer: (id: string, change: AlertChange) => boolean;
  disconnect: (id: string) => void;
};

// store: the browser's localStorage, or null when it's blocked, which keeps changes for this visit only.
export function createDemo(accounts: DemoAccounts, store: Store | null): Demo {
  let changes = readChanges(store);
  const change = (next: Partial<Changes>) => {
    changes = { ...changes, ...next };
    try { store?.setItem(DEMO_STORAGE_KEY, JSON.stringify(changes)); } catch { /* applies for this visit only */ }
  };
  const now = () => demoNow(accounts.today);
  const connections = () => accounts.connections.filter((connection) => !changes.removed.includes(connection.id));
  const planView = () => savedPlanView(changes.plan ?? accounts.plan, cardSetKey(connections()));
  const alerts = (): FraudAlert[] => {
    const connection = connections().find((item) => item.cards.some((card) => card.id === FLAGGED.cardId));
    if (!connection) return [];
    const { id, cardId, merchant, day, amountCents } = FLAGGED;
    return [{ id, connectionId: connection.id, cardId, merchant, day, amountCents, postedAmountCents: null,
      explanationState: "explained", explanation: FLAGGED_TEXT, answer: null, done: false, ...changes.answers[id] }];
  };
  return {
    connections, alerts,
    history: (current) => demoHistoryView(current, accounts.history, accounts.today),
    answer: (id, value) => {
      const alert = alerts().find((item) => item.id === id);
      if (!alert || ("done" in value && alert.answer !== "not_recognized")) return false;
      change({ answers: { ...changes.answers, [id]: "answer" in value ? { answer: value.answer, done: false } : { answer: alert.answer!, done: true } } });
      return true;
    },
    disconnect: (id) => change({ removed: [...new Set([...changes.removed, id])] }),
    source: {
      now,
      path: (href) => href === "/" ? "/demo" : `/demo${href}`,
      prefsPrefix: DEMO_PREFIX,
      loadPlan: async () => planView(),
      savePlan: async ({ monthlyBudgetCents }) => {
        const current = connections();
        const { plan } = planToSave({ ...calculateForSaving(current, monthlyBudgetCents, now()), connections: current,
          earlier: changes.plan ?? accounts.plan, history: accounts.history, fingerprint: cardSetKey(current), now: now() });
        change({ plan });
        return planView();
      },
      loadPace: async () => { const { plan, stale } = planView(); return paceView(plan, stale, connections(), accounts.history, accounts.today); },
      // The made-up banks don't share statements, so no card page asks for them.
      loadStatements: async () => [],
      statementHref: () => "/demo",
    },
  };
}

// Forgets everything the visitor changed.
export function clearDemoChanges(store: Store | null) {
  for (const key of OWN_KEYS) try { store?.removeItem(key); } catch { /* nothing was saved */ }
}
