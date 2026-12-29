"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { cardKey } from "@/lib/balance-history";
import { dueDate, money } from "@/lib/format";
import { graceAtStart } from "@/lib/payoff-plan";
import { formatSort, parseSort, SORT_KEYS, sortCards, sortDetail, type CardSort, type SortKey } from "@/lib/sort-cards";
import { dateKey, debtSplit } from "@/lib/summary";
import type { Card, Connection, StatementSummary } from "@/lib/types";
import { AppLink, useAppSource } from "./app-source";
import { BalanceChange } from "./balance-change";
import { BalanceHistoryChart, cardShade, CreditUseBar, creditUseLabel } from "./charts";
import { useConnections } from "./connections-context";
import { InfoTip } from "./info-tip";

const cardHref = (id: string) => `/cards/${encodeURIComponent(id)}`;

// Whether the card's latest statement leaves it in a grace period, as plans see it.
function graceLabel(card: Card, now: Date): string | null {
  const statement = card.statement;
  if (!statement?.closedOn) return null;
  if (statement.paidSince === null || statement.interestCharged === null) return "Unknown without transaction access, so plans charge interest";
  const state = graceAtStart(statement, now);
  if (state.grace && state.awaitingDue) return `Yes, if the statement is paid in full by ${dueDate(statement.dueOn)}`;
  if (state.grace) return "Yes";
  return statement.interestCharged ? "No: the last statement charged interest" : "No: the last statement wasn’t paid in full";
}

// What the * after a derived APR explains: where it came from, and whether the newest cycle disagrees.
function derivedNote(card: Card, institution: string): string[] {
  const derived = card.derivedApr;
  if (!derived) return [];
  const cycles = [...derived.cycleEnds].sort().map(dueDate).join(" and ");
  return [
    `${institution} doesn’t report this APR, so we worked it out from the interest it charged. The cycles closing ${cycles} gave the same rate.`,
    ...(derived.newerCycleDisagrees ? ["Your latest statement suggests a different rate; we’ll update it once the next statement confirms it."] : []),
  ];
}

// The reported APR a derived APR is checked against: the purchase APR, or the card's only APR.
const comparedApr = (card: Card) => card.aprs.find((apr) => apr.type === "purchase_apr") ?? (card.aprs.length === 1 ? card.aprs[0] : undefined);

// "balance_transfer_apr" reads as "Balance transfer APR".
function aprLabel(type: string): string {
  const words = type.replaceAll("_", " ").replace(/\bapr\b/i, "APR");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// The chosen sort, remembered in this browser. If it can't be saved, it applies for this visit only.
const SORT_LABELS: Record<SortKey, string> = { bank: "Bank", balance: "Balance", apr: "APR", due: "Due date" };
const sortListeners = new Set<() => void>();
// By storage key, since the demo keeps its own choice.
const unsavedSorts = new Map<string, string>();

function useSavedSort(): [CardSort, (sort: CardSort) => void] {
  const key = `${useAppSource().prefsPrefix}.cardSort`;
  const raw = useSyncExternalStore((listener) => {
    sortListeners.add(listener);
    const onStorage = (event: StorageEvent) => { if (event.key === key) listener(); };
    window.addEventListener("storage", onStorage);
    return () => { sortListeners.delete(listener); window.removeEventListener("storage", onStorage); };
  }, () => {
    const unsaved = unsavedSorts.get(key);
    if (unsaved !== undefined) return unsaved;
    try { return window.localStorage.getItem(key); } catch { return null; }
  }, () => null);
  return [parseSort(raw), (sort) => {
    const next = formatSort(sort);
    try { window.localStorage.setItem(key, next); unsavedSorts.delete(key); } catch { unsavedSorts.set(key, next); }
    sortListeners.forEach((listener) => listener());
  }];
}

function SortControl({ sort, onChange }: { sort: CardSort; onChange: (sort: CardSort) => void }) {
  const [first, last] = sort.key === "due" ? ["Soonest first", "Latest first"] : ["Highest first", "Lowest first"];
  const [current, other] = sort.reversed ? [last, first] : [first, last];
  const ascending = (sort.key === "due") !== sort.reversed;
  return <div className="sort">
    <label htmlFor="card-sort">Sort by</label>
    <select id="card-sort" value={sort.key} onChange={(event) => onChange({ key: event.target.value as SortKey, reversed: false })}>
      {SORT_KEYS.map((key) => <option key={key} value={key}>{SORT_LABELS[key]}</option>)}
    </select>
    {sort.key !== "bank" && <button type="button" className="sort-order" title={current} aria-label={`${current}. Switch to ${other.toLowerCase()}`}
      onClick={() => onChange({ ...sort, reversed: !sort.reversed })}><span aria-hidden="true">{ascending ? "↑" : "↓"}</span></button>}
  </div>;
}

// Each card's share of the total owed, as its row says it ("42% of debt"), keyed by cardKey. Empty
// unless two or more cards owe money: one card's share is always all of it.
type Shares = Map<string, string>;
function debtShares(connections: Connection[]): Shares {
  const split = debtSplit(connections);
  if (split.length < 2) return new Map();
  return new Map(split.map(({ card, connection, share }) => [cardKey(connection.id, card.id), `${share < 0.005 ? "under 1%" : `${Math.round(share * 100)}%`} of debt`]));
}

// One card's row. details: what the muted line under its name says, before its credit use and its
// share of the debt. The card's link covers the whole row; the balance change is a separate button
// on top of it.
function CardRow({ connection, card, details, shares }: { connection: Connection; card: Card; details: (string | null)[]; shares: Shares }) {
  const { changes } = useConnections();
  const line = [...details, creditUseLabel(card), shares.get(cardKey(connection.id, card.id))].filter(Boolean).join(" · ");
  return <li>
    <div className="row">
      <span className="card-art" aria-hidden="true" style={{ "--shade": cardShade(card) } as CSSProperties} />
      <span className="row-main"><AppLink className="row-title row-link" href={cardHref(card.id)}>{card.name}</AppLink>{line && <span className="muted">{line}</span>}<CreditUseBar card={card} /></span>
      <span className="row-side">
        <span className="amount">{money(card.balance, card.currency)}</span>
        <BalanceChange comparison={changes?.cards[cardKey(connection.id, card.id)]} currency={card.currency} />
      </span>
      <span className="chev" aria-hidden="true">›</span>
    </div>
  </li>;
}

const maskLabel = (card: Card) => card.mask && `•••• ${card.mask}`;

// An institution's heading, any problem with it, and its cards unless they're listed elsewhere.
function InstitutionGroup({ connection, showCards, shares }: { connection: Connection; showCards: boolean; shares: Shares }) {
  const { disabled, disconnect } = useConnections();
  return <section className="group" aria-labelledby={`institution-${connection.id}`}>
    <div className="group-head">
      <h3 id={`institution-${connection.id}`}>{connection.institution}</h3>
      {/* Card pages hold the disconnect action; an institution without cards needs it here. */}
      {!connection.cards.length && <button className="text-button" disabled={disabled} onClick={() => void disconnect(connection.id)}>Disconnect</button>}
    </div>
    {connection.error && <p className="notice error" role="alert">{connection.error}{connection.fetchedAt ? " Showing previously fetched details." : ""}</p>}
    {showCards && connection.cards.length > 0 && <ul className="rows">
      {connection.cards.map((card) => <CardRow key={card.id} connection={connection} card={card} details={[maskLabel(card)]} shares={shares} />)}
    </ul>}
    {!connection.cards.length && !connection.error && <p className="notice">No credit cards were returned for this connection.</p>}
  </section>;
}

// Every card for the home page: grouped by institution, or sorted in one list. The sorted list
// keeps the groups of institutions that have a problem or no cards, above it.
export function CardGroups() {
  const { data } = useConnections();
  const { now } = useAppSource();
  const [saved, saveSort] = useSavedSort();
  const sortable = data.connections.reduce((count, connection) => count + connection.cards.length, 0) > 1;
  const grouped = !sortable || saved.key === "bank";
  const today = dateKey(now());
  const shares = useMemo(() => debtShares(data.connections), [data.connections]);
  return <>
    {sortable && <SortControl sort={saved} onChange={saveSort} />}
    {data.connections.filter((connection) => grouped || connection.error || !connection.cards.length)
      .map((connection) => <InstitutionGroup key={connection.id} connection={connection} showCards={grouped} shares={shares} />)}
    {!grouped && <ul className="rows" aria-label={`Cards sorted by ${saved.key === "apr" ? "APR" : SORT_LABELS[saved.key].toLowerCase()}`}>
      {sortCards(data.connections, saved, today).map(({ card, connection }) => <CardRow key={cardKey(connection.id, card.id)} connection={connection} card={card}
        details={[connection.institution, maskLabel(card), sortDetail(card, saved.key, today)]} shares={shares} />)}
    </ul>}
  </>;
}

export function CardDetail() {
  const { data, changes, loading, disabled, disconnect } = useConnections();
  const { now, path } = useAppSource();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [leaving, setLeaving] = useState(false);
  // Accept the route segment whether or not Next.js has already decoded it.
  const matches = (cardId: string) => cardId === id || encodeURIComponent(cardId) === id;
  const connection = data.connections.find((item) => item.cards.some((card) => matches(card.id)));
  const card = connection?.cards.find((item) => matches(item.id));

  async function confirmDisconnect() {
    if (!connection) return;
    setLeaving(true);
    const ok = await disconnect(connection.id);
    dialog.current?.close();
    if (ok) router.push(path("/")); else setLeaving(false);
  }

  if (loading || leaving) return <p className="muted" role="status">{leaving ? "Disconnecting…" : "Loading…"}</p>;
  if (!connection || !card) return <div className="narrow">
    <AppLink className="back" href="/"><span aria-hidden="true">‹</span> Cards</AppLink>
    <h1 className="page-title">Card not found</h1>
    <p className="muted subtitle">It may have been disconnected, or the server restarted.</p>
  </div>;

  const grace = graceLabel(card, now());
  const history = changes?.series.cards[cardKey(connection.id, card.id)] ?? [];
  return <div className="narrow">
    <AppLink className="back" href="/"><span aria-hidden="true">‹</span> Cards</AppLink>
    <section className="hero">
      <h1 className="page-title">{card.name}</h1>
      <p className="muted">{connection.institution}{card.mask ? ` · •••• ${card.mask}` : ""}</p>
      <p className="hero-amount"><span className="sr-only">Current balance </span>{money(card.balance, card.currency)}</p>
      <BalanceChange comparison={changes?.cards[cardKey(connection.id, card.id)]} currency={card.currency} />
    </section>
    {connection.error && <p className="notice error" role="alert">{connection.error}{connection.fetchedAt ? " Showing previously fetched details." : ""}</p>}
    {history.length > 1 && <section className="group">
      <div className="group-head"><h2>Balance history</h2></div>
      <div className="panel"><BalanceHistoryChart points={history} currency={card.currency} /></div>
    </section>}
    <section className="group">
      <div className="group-head"><h2>Payment</h2></div>
      <dl className="details">
        <div><dt>Payment</dt><dd>{sortDetail(card, "due", dateKey(now()))}</dd></div>
        <div><dt>Minimum payment</dt><dd>{money(card.minimumPayment, card.currency)}</dd></div>
      </dl>
    </section>
    <section className="group">
      <div className="group-head"><h2>Rates and limit</h2></div>
      <dl className="details">
        {card.aprs.map((apr, index) => <div key={`${apr.type}-${index}`}><dt>{aprLabel(apr.type)}</dt><dd>
          {apr.percentage.toLocaleString("en-US")}%
          {apr === comparedApr(card) && card.derivedApr?.matchesPlaid === false && <InfoTip mark="*" label="Why this APR may be off">
            The interest {connection.institution} charged recently works out to {card.derivedApr.percentage.toLocaleString("en-US")}% APR, which doesn’t match the APR it reports. Plans use the reported APR.
          </InfoTip>}
          {typeof apr.balance === "number" && <small>on {money(apr.balance, card.currency)}</small>}
        </dd></div>)}
        {!card.aprs.length && <div><dt>APR</dt><dd>{card.derivedApr ? <>{card.derivedApr.percentage.toLocaleString("en-US")}%<InfoTip mark="*" label="How this APR was worked out">
          {derivedNote(card, connection.institution).map((line) => <span key={line} className="info-line">{line}</span>)}
        </InfoTip></> : "Not provided"}</dd></div>}
        {grace && <div><dt>Grace period</dt><dd>{grace}</dd></div>}
        <div><dt>Credit limit</dt><dd>{money(card.creditLimit, card.currency)}</dd></div>
        {creditUseLabel(card) && <div><dt>Credit use</dt><dd className="use-detail">{creditUseLabel(card)}<CreditUseBar card={card} /></dd></div>}
      </dl>
    </section>
    {(card.statement?.closedOn || typeof card.statement?.paidSince === "number") && <section className="group">
      <div className="group-head"><h2>Latest statement</h2></div>
      <dl className="details">
        {card.statement?.closedOn && <>
          <div><dt>Closed</dt><dd>{dueDate(card.statement.closedOn)}</dd></div>
          <div><dt>Balance</dt><dd>{money(card.statement.balance, card.currency)}</dd></div>
        </>}
        {typeof card.statement?.paidSince === "number" && <div><dt>Paid since</dt><dd>{money(card.statement.paidSince, card.currency)}</dd></div>}
      </dl>
    </section>}
    <Statements connection={connection} card={card} />
    <button className="row-button danger-text" disabled={disabled} onClick={() => dialog.current?.showModal()}>Disconnect {connection.institution}</button>
    <p className="footnote">Last fetched: {connection.fetchedAt ? new Date(connection.fetchedAt).toLocaleString() : "not yet"}</p>
    <dialog ref={dialog} aria-labelledby="disconnect-title">
      <h2 id="disconnect-title">Disconnect {connection.institution}?</h2>
      <p className="muted">This removes {connection.cards.length === 1 ? "this card" : `all ${connection.cards.length} cards from this institution`} from Snowball. You can connect again later.</p>
      <div className="actions">
        <button className="secondary" disabled={disabled} onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="danger" disabled={disabled} onClick={() => void confirmDisconnect()}>Disconnect</button>
      </div>
    </dialog>
  </div>;
}

const monthName = (statement: StatementSummary) =>
  new Date(Date.UTC(statement.year, statement.month - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

// A card's statements from Plaid, shown only when its bank shares them.
function Statements({ connection, card }: { connection: Connection; card: Card }) {
  const { loadStatements, statementHref } = useAppSource();
  const allowed = connection.access.includes("statements");
  const [statements, setStatements] = useState<StatementSummary[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!allowed) return;
    let active = true;
    setStatements(null); setError("");
    loadStatements(connection.id, card.id)
      .then((found) => { if (active) setStatements(found); })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Couldn’t load statements."); });
    return () => { active = false; };
  }, [allowed, connection.id, card.id, loadStatements]);

  if (!allowed) return null;
  return <section className="group">
    <div className="group-head"><h2>Statements</h2></div>
    {error ? <p className="notice error" role="alert">{error}</p>
      : statements === null ? <p className="muted" role="status">Loading statements…</p>
      : !statements.length ? <p className="muted">{connection.institution} didn’t provide statements for this card.</p>
      : <ul className="rows">{statements.map((statement) => <li key={statement.id}>
        <a className="row" href={statementHref(connection.id, statement.id)} target="_blank" rel="noopener noreferrer">
          <span className="row-main"><span className="row-title">{monthName(statement)}</span>{statement.datePosted && <span className="muted">Posted {dueDate(statement.datePosted)}</span>}</span>
          <span className="muted">PDF</span><span className="chev" aria-hidden="true">›</span>
        </a>
      </li>)}</ul>}
  </section>;
}
