"use client";

import { useSyncExternalStore } from "react";
import { describeChange, type Comparison, type TotalComparison } from "@/lib/balance-history";
import { money } from "@/lib/format";
import { useAppSource } from "./app-source";

// The unit every balance change uses, remembered in this browser. What's saved once also held a
// time frame, which is now ignored.
type Unit = "percent" | "amount";
type Prefs = { unit: Unit };
const DEFAULT_PREFS: Prefs = { unit: "percent" };
const listeners = new Set<() => void>();
// By storage key, since the demo keeps its own choice.
const cached = new Map<string, { raw: string | null; prefs: Prefs }>();

function readPrefs(key: string): Prefs {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(key); } catch { /* storage blocked: use defaults */ }
  const known = cached.get(key);
  if (known?.raw === raw) return known.prefs;
  let prefs = DEFAULT_PREFS;
  try {
    const saved = JSON.parse(raw ?? "null");
    if (saved && (saved.unit === "percent" || saved.unit === "amount")) prefs = { unit: saved.unit };
  } catch { /* unreadable: use defaults */ }
  cached.set(key, { raw, prefs });
  return prefs;
}
function savePrefs(key: string, prefs: Prefs) {
  try { window.localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* applies for this visit only */ }
  cached.set(key, { raw: JSON.stringify(prefs), prefs });
  listeners.forEach((listener) => listener());
}
function useBalanceChangePrefs(): [Prefs, (prefs: Prefs) => void] {
  const key = `${useAppSource().prefsPrefix}.balanceChange`;
  const prefs = useSyncExternalStore((listener) => {
    listeners.add(listener);
    const onStorage = (event: StorageEvent) => { if (event.key === key) listener(); };
    window.addEventListener("storage", onStorage);
    return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
  }, () => readPrefs(key), () => DEFAULT_PREFS);
  return [prefs, (next) => savePrefs(key, next)];
}

// A balance change ("▼ 12.3% from last month") that, when selected, switches every change between
// a percentage and an amount. comparison: this card's (or the total's) comparison with a month back; null without enough history, and
// undefined while loading. The total also says how many cards it covers when some have no history.
export function BalanceChange({ comparison, currency }: {
  comparison: Comparison | TotalComparison | null | undefined;
  currency: string | null;
}) {
  const [prefs, savePrefs] = useBalanceChangePrefs();
  if (comparison === undefined) return null;
  let text = "Not enough history";
  let since = "";
  let tone = "none";
  let detail = "";
  let note = "";
  if (comparison && "included" in comparison && comparison.included < comparison.count) note = `${comparison.included} of ${comparison.count} cards`;
  if (comparison) {
    const change = describeChange(comparison);
    tone = change.direction;
    const arrow = { up: "▲", down: "▼", none: "" }[change.direction];
    const amount = money(Math.abs(change.deltaCents) / 100, currency);
    const showPercent = prefs.unit === "percent" && change.percent !== null;
    const value = change.direction === "none" ? "No change" : `${arrow} ${showPercent ? `${Math.abs(change.percent!).toFixed(1)}%` : amount}`;
    text = value;
    since = " from last month";
    if (prefs.unit === "percent" && change.percent === null && change.direction !== "none") detail = "No percentage from a $0 balance";
  }
  const label = `${text}${since}${detail ? `. ${detail}` : ""}${note ? `. ${note}` : ""}`;
  const shownSince = since && <span className="change-since">{since}</span>;
  const other: Unit = prefs.unit === "percent" ? "amount" : "percent";
  return <span className="balance-change">
    {/* Without a change there is nothing to switch, so it's plain text. Card rows on phones hide
        "from last month" so long names have room; the label keeps it. */}
    {tone === "none" ? <span className="change-value change-none">{text}{shownSince}</span>
      : <button type="button" className={`change-value change-button change-${tone}`} aria-label={`${label}. Show as ${other === "amount" ? "an amount" : "a percentage"}`}
        onClick={() => savePrefs({ unit: other })}>{text}{shownSince}</button>}
    {(detail || note) && <span className="muted change-note">{[detail, note].filter(Boolean).join(" · ")}</span>}
  </span>;
}
