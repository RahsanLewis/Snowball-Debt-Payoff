"use client";

import Link from "next/link";
import { createContext, useContext, type ComponentProps } from "react";
import type { PaceView } from "@/lib/pace";
import type { reviewedFigures } from "@/lib/payoff-plan";
import type { SavedPlanView } from "@/lib/save-plan";
import type { StatementSummary } from "@/lib/types";

// Where the screens get everything that differs between the real app and the public demo, besides
// connections and alerts (connections-context.tsx). The real one is site-source.ts, which calls the
// API; the demo's is in src/demo, which calculates in the browser and calls nothing. (The demo's Try
// a purchase page does call the fraud detector, but not through here.)
export type AppSource = {
  // The current time. The demo's never moves.
  now: () => Date;
  // Where one of the app's own paths lives, such as "/plan".
  path: (href: string) => string;
  // What this browser's saved display choices are stored under.
  prefsPrefix: string;
  loadPlan: () => Promise<SavedPlanView>;
  savePlan: (save: { monthlyBudgetCents: number; reviewed: ReturnType<typeof reviewedFigures> }) => Promise<SavedPlanView>;
  loadPace: () => Promise<PaceView>;
  loadStatements: (connectionId: string, cardId: string) => Promise<StatementSummary[]>;
  statementHref: (connectionId: string, statementId: string) => string;
};

export const AppSourceContext = createContext<AppSource | null>(null);

// There is no default on purpose: a screen without a source is a mistake, not the real app.
export function useAppSource(): AppSource {
  const source = useContext(AppSourceContext);
  if (!source) throw new Error("useAppSource must be used inside an AppSourceContext.");
  return source;
}

// A link to one of the app's own pages, which stays inside the demo when it's drawn there.
export function AppLink({ href, ...rest }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  return <Link href={useAppSource().path(href)} {...rest} />;
}
