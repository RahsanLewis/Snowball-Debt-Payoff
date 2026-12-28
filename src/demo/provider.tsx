"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { DemoHeader } from "@/components/app-header";
import { AppLink, AppSourceContext } from "@/components/app-source";
import { ConnectionsContext, StatusLine, type Connections, type Message } from "@/components/connections-context";
import { demoAccounts, type DemoAccounts } from "@/demo/accounts";
import { clearDemoChanges, createDemo } from "@/demo/demo";
import { DEMO_DAY } from "@/demo/results";
import { wakeDetector } from "@/demo/wake-detector";
import type { AlertChange } from "@/lib/types";

const browserStorage = () => { try { return window.localStorage; } catch { return null; } };
const longDate = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${DEMO_DAY}T00:00:00Z`));

const CONNECT_NOTE = "This is where you’d connect a real bank. In the real app, Plaid opens here and you sign in to your bank. The demo has no banks to connect.";
const REFRESH_NOTE = "In the real app, this reads your latest balances from your banks through Plaid and checks new purchases for anything unusual. The demo’s data never changes on its own.";

// Everything around the demo's pages: the made-up data, the navigation, and the banner. It takes the
// place of ConnectionsProvider. The only request it makes wakes the fraud detector's public demo.
export function DemoShell({ children }: { children: ReactNode }) {
  const [accounts, setAccounts] = useState<DemoAccounts | null>(null);
  const [resets, setResets] = useState(0);
  // Counts the visitor's changes, so the screens read the data again after each.
  const [cardChanges, setCardChanges] = useState(0);
  const [answers, setAnswers] = useState(0);
  const [message, setMessage] = useState<Message | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const pathname = usePathname();
  useEffect(() => { demoAccounts(DEMO_DAY).then(setAccounts, () => setError("The demo couldn’t load. Reload this page to try again.")); }, []);
  // Only on the first page opened: moving between the demo's pages keeps this mounted.
  useEffect(() => wakeDetector(), []);
  // A note is about the page it was opened on.
  useEffect(() => { setNote(""); }, [pathname]);

  // Before the accounts are ready there is nothing to show, but links and dates already work.
  const demo = useMemo(() => createDemo(accounts ?? { today: DEMO_DAY, connections: [], history: [], plan: null }, accounts && browserStorage()), [accounts, resets]);
  const data = useMemo(() => ({ connections: demo.connections() }), [demo, cardChanges]);
  const changes = useMemo(() => demo.history(data.connections), [demo, data]);
  const alerts = useMemo(() => demo.alerts(), [demo, cardChanges, answers]);

  function reset() {
    clearDemoChanges(browserStorage());
    setResets((count) => count + 1); setMessage(null);
    setNote("The demo is back to how it started.");
  }

  const value: Connections = {
    data, changes, alerts: accounts && alerts, alertsError: false, loading: !accounts, busy: null, message, error, disabled: !accounts,
    answerAlert: async (id: string, change: AlertChange) => {
      if (!demo.answer(id, change)) throw new Error("This alert is no longer here. Reload the page.");
      setAnswers((count) => count + 1);
    },
    connect: async () => setNote(CONNECT_NOTE),
    refresh: async () => { setNote(REFRESH_NOTE); return true; },
    disconnect: async (id) => {
      demo.disconnect(id); setCardChanges((count) => count + 1);
      setMessage({ text: "Bank disconnected in this demo. Select Reset demo to bring it back.", path: "/demo" });
      return true;
    },
  };
  return <AppSourceContext.Provider value={demo.source}><ConnectionsContext.Provider value={value}>
    <div className="shell signed-in">
      <DemoHeader />
      <div className="content">
        <aside className="demo-banner" aria-label="About this demo">
          <p><strong>Demo, made-up data.</strong> No real banks, cards, or people. It’s always {longDate} here.</p>
          <div className="actions">
            <AppLink className="primary" href="/alerts/try-a-purchase" aria-current={pathname === demo.source.path("/alerts/try-a-purchase") ? "page" : undefined}>Try the fraud detector</AppLink>
            <AppLink className="link-text" href="/how-it-works">How this works</AppLink>
            <button type="button" className="text-button" disabled={!accounts} onClick={reset}>Reset demo</button>
          </div>
        </aside>
        {/* A reset starts every page over, including a payment chosen but not saved. */}
        <main className="page"><StatusLine /><Fragment key={resets}>{children}</Fragment></main>
        <footer className="footer"><AppLink href="/about">About Snowball</AppLink> · <Link href="/">Leave the demo</Link></footer>
      </div>
      <div className="demo-note" role="status">{note && <div>
        <p>{note}</p><button type="button" className="text-button" onClick={() => setNote("")}>Close</button>
      </div>}</div>
    </div>
  </ConnectionsContext.Provider></AppSourceContext.Provider>;
}
