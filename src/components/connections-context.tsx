"use client";

import { createContext, useContext } from "react";
import { usePathname } from "next/navigation";
import type { BalanceHistoryView } from "@/lib/balance-history";
import type { AlertChange, DashboardData, FraudAlert } from "@/lib/types";

// A success message belongs to one page, so it disappears when the user navigates away.
export type Message = { text: string; path: string };
// What every screen reads. ConnectionsProvider fills it for the real app, and DemoProvider for the demo.
export type Connections = {
  data: DashboardData;
  // Balance changes and chart series for the current connections; null until loaded or when they can't be.
  changes: BalanceHistoryView | null;
  // Purchases flagged for review; null until loaded. alertsError: the last load failed.
  alerts: FraudAlert[] | null;
  alertsError: boolean;
  answerAlert: (id: string, change: AlertChange) => Promise<void>;
  loading: boolean;
  busy: string | null;
  message: Message | null;
  error: string;
  disabled: boolean;
  connect: () => Promise<void>;
  refresh: () => Promise<boolean>;
  disconnect: (id: string) => Promise<boolean>;
};

export const ConnectionsContext = createContext<Connections | null>(null);

export function useConnections(): Connections {
  const value = useContext(ConnectionsContext);
  if (!value) throw new Error("useConnections must be used inside a ConnectionsContext.");
  return value;
}

// One status line for the whole app: progress and page-specific messages, plus persistent errors.
export function StatusLine() {
  const { busy, message, error } = useConnections();
  const pathname = usePathname();
  const text = busy ? `${busy}…` : message?.path === pathname ? message.text : "";
  return <>
    <p className="status" role="status">{text}</p>
    {error && <p className="notice error" role="alert">{error}</p>}
  </>;
}
