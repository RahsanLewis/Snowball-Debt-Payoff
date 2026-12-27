import type { PaceView } from "@/lib/pace";
import { fetchJson, PAGE_LOAD_TIMEOUT_MS } from "@/lib/fetch-json";
import type { SavedPlanView } from "@/lib/save-plan";
import type { StatementSummary } from "@/lib/types";
import type { AppSource } from "./app-source";

// The real app: the signed-in person's data, through the API.
export const siteSource: AppSource = {
  now: () => new Date(),
  path: (href) => href,
  prefsPrefix: "snowball",
  loadPlan: () => fetchJson<SavedPlanView>("/api/payoff-plan", { timeoutMs: PAGE_LOAD_TIMEOUT_MS, fallback: "Couldn’t load your plan." }),
  savePlan: (body) => fetchJson<SavedPlanView>("/api/payoff-plan", { method: "POST", fallback: "Couldn’t save your plan. Please try again.", body }),
  loadPace: () => fetchJson<PaceView>("/api/pace", { timeoutMs: PAGE_LOAD_TIMEOUT_MS, fallback: "Couldn’t load your pace." }),
  loadStatements: async (connectionId, cardId) =>
    (await fetchJson<{ statements: StatementSummary[] }>(`/api/statements?connection=${encodeURIComponent(connectionId)}&card=${encodeURIComponent(cardId)}`,
      { timeoutMs: PAGE_LOAD_TIMEOUT_MS, fallback: "Couldn’t load statements." })).statements,
  statementHref: (connectionId, statementId) => `/api/statements/${encodeURIComponent(connectionId)}/${encodeURIComponent(statementId)}`,
};
