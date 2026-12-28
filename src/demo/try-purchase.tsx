"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { AppLink } from "@/components/app-source";
import { dueDate } from "@/lib/format";
import {
  capitalized, CATEGORIES, CHANNELS, describePurchase, EXAMPLES, isComplete, MAX_AMOUNT, MIN_AMOUNT, outcomeOf, readAmount, samePurchase, shownScore,
  type Purchase, type PurchaseScore,
} from "@/demo/purchase-result";
import { SAVED_DAY } from "@/demo/saved-examples";
import { createTrySession, type TryState } from "@/demo/try-session";

const percent = (share: number) => `${share * 100}%`;

// The score on a line from 0 to 1, with a mark where alerts start.
function ScoreBar({ score, threshold }: { score: number; threshold: number }) {
  return <div className="score-bar">
    <div className="score-track" role="img" aria-label={`Score ${shownScore(score)} out of 1. The alert threshold is ${shownScore(threshold)}.`}>
      <span className="score-fill" style={{ width: percent(score) }} /><span className="score-mark" style={{ left: percent(threshold) }} />
    </div>
    <p className="score-figures"><span>Score <strong>{shownScore(score)}</strong> out of 1</span><span className="muted">Alert threshold <strong>{shownScore(threshold)}</strong></span></p>
  </div>;
}

function Details({ score }: { score: PurchaseScore }) {
  const { detail, reasonsTitle } = outcomeOf(score);
  return <>
    <p>{detail}</p>
    <ScoreBar score={score.score} threshold={score.threshold} />
    {score.reasons.length ? <><h3>{reasonsTitle}</h3><ul>{score.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul></>
      : <p className="muted">The detector gives reasons only for a flagged purchase, or one the habit rule stopped.</p>}
  </>;
}

// What the detector is doing, when that isn't simply showing a result.
function statusOf({ server, scoring, wait, failed, selected }: TryState) {
  if (server === "waking") return `Waking up the detector… It sleeps when nobody is using it, and can take about a minute to wake up. ${isComplete(selected) ? "The purchase you’ve picked is scored as soon as it’s ready." : ""}`;
  if (server === "unreachable") return "The detector couldn’t be reached, so nothing can be scored right now. The rest of the demo works without it.";
  if (scoring) return "Scoring…";
  if (wait) return "Too many purchases were scored in the last minute. You can score again shortly.";
  if (failed) return "The detector didn’t give an answer for that purchase. Try again in a moment.";
  return "";
}

// The latest result, or what the detector is doing, fixed to the bottom of the screen. It opens upward
// to show the rest.
function ResultBar({ state, onRetry }: { state: TryState; onRetry: () => void }) {
  const { server, selected, result, failed } = state;
  const [open, setOpen] = useState(false);
  const barRef = useRef<HTMLElement>(null), toggleRef = useRef<HTMLButtonElement>(null), detailsId = useId();
  const status = statusOf(state), waking = server === "waking", problem = server === "unreachable" || failed;
  const message = waking ? "Waking up the detector… This can take about a minute." : status;
  // A saved answer stays up while the detector wakes, with the message under it. A live one gives way to it.
  const showing = result && (!status || result.saved) ? result : null, flagged = showing?.score.alert === true;
  const hasDetails = waking || result !== null, shown = open && hasDetails;
  // The page leaves this much room at its end, and the demo's note sits above it: see globals.css.
  useEffect(() => {
    const root = document.documentElement, bar = barRef.current!;
    const observer = new ResizeObserver(() => root.style.setProperty("--result-bar", `${bar.offsetHeight}px`));
    observer.observe(bar);
    return () => { observer.disconnect(); root.style.removeProperty("--result-bar"); };
  }, []);

  return <section ref={barRef} className="result-bar" aria-labelledby="result-title" onKeyDown={(event) => { if (event.key === "Escape" && shown) { setOpen(false); toggleRef.current?.focus(); } }}>
    <h2 id="result-title" className="sr-only">Result</h2>
    <div className="result-head">
      <div role="status">
        <p className={`result-headline${flagged || (problem && !showing) ? " danger-text" : ""}${showing ? "" : " is-message"}`}>
          {/* A flag as well as the color, so the two results differ without it. */}
          {flagged && <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 14.5v-13M3.5 2.5h9l-2.2 3 2.2 3h-9z" /></svg>}
          {showing ? outcomeOf(showing.score).headline : message}
        </p>
        {showing?.saved && <p className="result-note"><strong>Saved result</strong> from {dueDate(SAVED_DAY)}. <span className={problem ? "danger-text" : undefined}>{message}</span></p>}
      </div>
      <div className="actions">
        {server === "unreachable" && <button type="button" className="secondary" onClick={onRetry}>Try again</button>}
        {hasDetails && <button ref={toggleRef} type="button" className="secondary result-toggle" aria-expanded={shown} aria-controls={shown ? detailsId : undefined} onClick={() => setOpen(!shown)}>
          See why<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 7.5 6 4l3.5 3.5" /></svg>
        </button>}
      </div>
    </div>
    {result && <p className="result-line muted">
      <span>{!samePurchase(result.purchase, selected) && <strong>Previous purchase: </strong>}{describePurchase(result.purchase)}</span>
      {!shown && <span>Score <strong>{shownScore(result.score.score)}</strong> · Alert threshold <strong>{shownScore(result.score.threshold)}</strong></span>}
    </p>}
    {/* Focusable so the arrow keys can scroll it. */}
    {shown && <div id={detailsId} className="result-details" role="group" aria-labelledby="result-title" tabIndex={0}>
      {waking && <p>{status}</p>}
      {result && <Details score={result.score} />}
    </div>}
  </section>;
}

function Choices<T extends string>({ legend, name, options, value, onChange }: { legend: string; name: string; options: readonly { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  return <fieldset className="choices">
    <legend>{legend}</legend>
    <div>{options.map((option) => <label key={option.value}>
      <input type="radio" name={name} value={option.value} checked={option.value === value} onChange={() => onChange(option.value)} /><span>{option.label}</span>
    </label>)}</div>
  </fieldset>;
}

export function TryPurchase() {
  const [session] = useState(createTrySession);
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  useEffect(() => session.start(), [session]);
  // What's in the amount box while it's being typed in. null: the selected amount.
  const [typed, setTyped] = useState<string | null>(null);
  const { server, selected, scoring, wait } = state;
  const complete = isComplete(selected);

  return <div className="narrow try-page">
    <h1 className="page-title">Try a purchase</h1>
    <p className="muted subtitle">Make up a purchase, and the real fraud detection model scores it live.</p>

    <section className="group" aria-labelledby="shopper-title">
      <h2 id="shopper-title">The shopper</h2>
      <p>A made-up person, separate from the cards in the rest of this demo. In the last six months they spent about $1,100 a month on one card, across about 28 purchases a month:</p>
      <ul>
        <li><strong>Groceries:</strong> $39 to $71 a trip, about every five days.</li>
        <li><strong>Gas:</strong> $35 to $42 to fill up, and $8 to $12 for snacks at the same station.</li>
        <li><strong>Eating out and shopping:</strong> $18 to $64.</li>
        <li><strong>Travel:</strong> now and then, up to $210.</li>
      </ul>
    </section>

    <section className="group" aria-labelledby="examples-title">
      <h2 id="examples-title">Tap an example</h2>
      <div className="examples">{EXAMPLES.map(({ label, note, purchase }) =>
        <button key={note} type="button" className="secondary" aria-pressed={samePurchase(purchase, selected)} onClick={() => { setTyped(null); session.pickExample(purchase); }}>
          <strong>{label}</strong><span>{note}</span>
        </button>)}
      </div>
    </section>

    <form className="group try-form" aria-labelledby="form-title" onSubmit={(event) => {
      event.preventDefault(); session.scoreSelected();
    }}>
      <h2 id="form-title">Or make up your own</h2>
      <div className="field amount-field">
        <label htmlFor="amount">Amount, in whole dollars</label>
        <span className="amount-box"><span aria-hidden="true">$</span><input id="amount" type="text" inputMode="numeric" autoComplete="off" value={typed ?? String(selected.amount ?? "")}
          aria-invalid={!complete} aria-describedby={complete ? undefined : "amount-problem"} onBlur={() => { if (complete) setTyped(null); }}
          onChange={(event) => {
            const read = readAmount(event.target.value);
            if (read) { setTyped(event.target.value); session.change(read); }
          }} /></span>
      </div>
      <div className="payment-slider">
        <input type="range" min={MIN_AMOUNT} max={MAX_AMOUNT} step={1} value={selected.amount ?? MIN_AMOUNT} aria-label="Amount" aria-valuetext={`$${selected.amount ?? MIN_AMOUNT}`}
          style={{ "--filled": percent(((selected.amount ?? MIN_AMOUNT) - MIN_AMOUNT) / (MAX_AMOUNT - MIN_AMOUNT)) } as CSSProperties}
          onChange={(event) => { setTyped(null); session.change({ amount: Number(event.target.value) }); }} />
        <div className="slider-ends muted"><span>$1</span><span>$1,000</span></div>
      </div>
      {!complete && <p id="amount-problem" className="danger-text" role="alert">Enter a whole number of dollars from $1 to $1,000.</p>}
      <Choices legend="Category" name="category" value={selected.category} options={CATEGORIES.map((value) => ({ value, label: capitalized(value) }))} onChange={(category) => session.change({ category })} />
      <Choices legend="Where" name="channel" value={selected.channel} options={CHANNELS.map((value) => ({ value, label: capitalized(value) }))} onChange={(channel) => session.change({ channel })} />
      <Choices legend="Has the shopper used this merchant before?" name="used-before" value={selected.usedBefore ? "yes" : "no"} options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]}
        onChange={(value) => session.change({ usedBefore: value === "yes" })} />
      <button className="primary large" disabled={server !== "ready" || scoring || wait > 0 || !complete}>
        {server === "waking" ? "Waking up…" : scoring ? "Scoring…" : wait ? `Score again in ${wait}s` : "Score this purchase"}
      </button>
    </form>

    <ResultBar state={state} onRetry={session.retry} />

    <div className="prose">
      <h2>Why some results look odd</h2>
      <p>At a new store, $400 of groceries scores 0.99 but $1,000 scores only 0.06. That’s the model’s real answer, not a bug in this page. It learned from <strong>simulated</strong> fraud, which falls in certain amount ranges for each kind of purchase. An amount outside those ranges can score low, however unusual it is for this shopper.</p>
      <ul>
        <li>The <strong>large purchase rule</strong> is there for that gap. Whatever the score, it flags a purchase of $500 or more that’s at least twice the shopper’s largest earlier one, at a merchant they’ve never paid. That’s why the $1,000 restaurant bill is flagged with a score near 0. This shopper’s largest purchase was $210, so $500 or more at any new merchant is flagged.</li>
        <li>Small gas station charges score high for the same reason, even at the usual station. The <strong>habit rule</strong> is there to stop those alerts.</li>
        <li>Having used a merchant before barely changes the score itself. It matters mostly through those two rules.</li>
      </ul>

      <h2>What this page sends</h2>
      <p>The demo calls only one address outside this site, the fraud detector’s public demo server, and this is the only page that sends it a purchase:</p>
      <ul>
        <li><strong>When you open the demo, on any page:</strong> a request that wakes the server up. It includes nothing you picked. This page repeats it until the server is awake.</li>
        <li><strong>When a purchase is scored,</strong> including the first one, which is scored on its own: its amount, category, online or in store, and whether the merchant was used before. Nothing else about you or this demo.</li>
        <li><strong>When a saved result is shown:</strong> nothing. Saved results come with this page. The example you picked is then scored live once the server is awake.</li>
      </ul>
      <p>The detector doesn’t save or log what you send. Like any website, its server sees your internet address; the detector keeps it in memory for up to a minute, only to limit how many purchases are scored. No AI writes these results: the reasons are facts worked out by code.</p>
      <p><AppLink href="/how-it-works">How this works</AppLink> · <AppLink href="/alerts">Back to Alerts</AppLink></p>
    </div>
  </div>;
}
