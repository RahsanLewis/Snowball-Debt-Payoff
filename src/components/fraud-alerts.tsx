"use client";

import { useState } from "react";
import { dollars, dueDate, money } from "@/lib/format";
import type { AlertChange, FraudAlert } from "@/lib/types";
import { AppLink } from "./app-source";
import { useConnections } from "./connections-context";

// Alerts that still need the person: unanswered ones, and unrecognized ones until they select Done.
const isOpen = (alert: FraudAlert) => alert.answer === null || (alert.answer === "not_recognized" && !alert.done);

const NO_EXPLANATION = {
  working: "Working on an explanation…",
  later: "We don’t have an explanation yet. We’ll try again after a later refresh.",
  unavailable: "We couldn’t get an explanation for this one.",
};

function AlertCard({ alert }: { alert: FraudAlert }) {
  const { data, answerAlert } = useConnections();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [changing, setChanging] = useState(false);
  const card = data.connections.find((connection) => connection.id === alert.connectionId)?.cards.find((item) => item.id === alert.cardId);
  // Amounts are in the card's currency; the made-up examples have no card.
  const amount = (cents: number) => card ? money(cents / 100, card.currency) : dollars(cents);
  const title = `alert-${alert.id}`;

  async function change(value: AlertChange) {
    setSaving(true); setError("");
    try { await answerAlert(alert.id, value); setChanging(false); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Couldn’t save your answer. Please try again."); }
    finally { setSaving(false); }
  }

  return <article className="alert" aria-labelledby={title}>
    <div className="alert-head">
      <h3 id={title}>{alert.example && <span className="alert-example">Example</span>}{alert.merchant}</h3>
      <span className="amount">{amount(alert.amountCents)}</span>
    </div>
    <p className="muted alert-facts">
      {[dueDate(alert.day), card && `${card.name}${card.mask ? ` •••• ${card.mask}` : ""}`, alert.postedAmountCents !== null && `Posted as ${amount(alert.postedAmountCents)}`].filter(Boolean).join(" · ")}
    </p>
    <p className={alert.explanationState === "explained" ? undefined : "muted"}>{alert.explanationState === "explained" ? alert.explanation : NO_EXPLANATION[alert.explanationState]}</p>
    {alert.answer === null || changing
      ? <div className="actions">
        <button className="secondary" disabled={saving} onClick={() => void change({ answer: "recognized" })}>I recognize this</button>
        <button className="secondary" disabled={saving} onClick={() => void change({ answer: "not_recognized" })}>I don’t recognize this</button>
        {changing && <button className="text-button" disabled={saving} onClick={() => setChanging(false)}>Cancel</button>}
      </div>
      : <>
        {alert.answer === "not_recognized" && <p className="notice"><strong>Call the number on the back of your card</strong> and tell them you don’t recognize this charge. Snowball can’t dispute it for you.</p>}
        <div className="actions">
          {alert.answer === "not_recognized" && !alert.done && <button className="primary" disabled={saving} onClick={() => void change({ done: true })}>Done</button>}
          <span className="muted">You said: {alert.answer === "recognized" ? "I recognize this" : "I don’t recognize this"}</span>
          <button className="text-button" disabled={saving} onClick={() => setChanging(true)}>Change answer</button>
        </div>
      </>}
    {error && <p className="notice error" role="alert">{error}</p>}
  </article>;
}

const FLAGGED_NOTE = "Flagged means a purchase looked different from your usual ones. It doesn’t mean it’s fraud.";

// Top of the home page: only alerts that still need the person, and nothing when there are none.
export function OpenAlerts() {
  const open = (useConnections().alerts ?? []).filter(isOpen);
  if (!open.length) return null;
  return <section className="group alerts" aria-labelledby="alerts-title">
    <header className="section-head">
      <h2 id="alerts-title">{open.length === 1 ? "1 purchase flagged" : `${open.length} purchases flagged`}</h2>
      <AppLink className="link-text" href="/alerts">All alerts</AppLink>
    </header>
    <p className="muted">{FLAGGED_NOTE}</p>
    {open.map((alert) => <AlertCard key={alert.id} alert={alert} />)}
  </section>;
}

// The Alerts page: every alert, answered or not, newest purchase first.
export function AllAlerts() {
  const { alerts, alertsError } = useConnections();
  return <div className="narrow">
    <h1 className="page-title">Alerts</h1>
    <p className="muted subtitle">{FLAGGED_NOTE} <AppLink href="/about#alerts">How alerts work</AppLink></p>
    {alertsError && !alerts ? <p className="notice error" role="alert">Couldn’t load your alerts. Reload this page to try again.</p>
      : !alerts ? <p className="muted" role="status">Loading…</p>
      : !alerts.length ? <p className="muted">No purchases have been flagged.</p>
      : <div className="alerts">{alerts.map((alert) => <AlertCard key={alert.id} alert={alert} />)}</div>}
  </div>;
}
