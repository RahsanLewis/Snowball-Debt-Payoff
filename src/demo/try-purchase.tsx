"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { AppLink } from "@/components/app-source";
import {
  capitalized, CATEGORIES, CHANNELS, describePurchase, EXAMPLES, isComplete, MAX_AMOUNT, MIN_AMOUNT, outcomeOf, readAmount, samePurchase, shownScore,
  type Purchase, type PurchaseScore,
} from "@/demo/purchase-result";
import { createTrySession, type TryState } from "@/demo/try-session";

// When the result sits beside the form: the same width as .try-grid in globals.css.
const SIDE_BY_SIDE = "(min-width: 1100px)";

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

function Result({ purchase, score, earlier }: { purchase: Purchase; score: PurchaseScore; earlier: boolean }) {
  const { headline, detail, reasonsTitle } = outcomeOf(score);
  return <>
    <p className="muted try-purchase-line">{earlier && <strong>Previous purchase: </strong>}{describePurchase(purchase)}</p>
    <h3 className="try-headline">{headline}</h3>
    <p>{detail}</p>
    <ScoreBar score={score.score} threshold={score.threshold} />
    {score.reasons.length ? <><h4>{reasonsTitle}</h4><ul>{score.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul></>
      : <p className="muted">The detector gives reasons only when a score reaches the threshold.</p>}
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
  const resultRef = useRef<HTMLElement>(null);
  const { server, selected, scoring, result, wait, failed } = state;
  // Set when the visitor asks for a score, until the page has scrolled to the answer. The first score,
  // which nobody asked for, never scrolls.
  const asked = useRef<{ scrollY: number; slept: boolean } | null>(null);
  const expectResult = () => { asked.current = { scrollY: window.scrollY, slept: false }; };
  // Waking can take a minute. Someone who has moved on by then isn't pulled back.
  useEffect(() => {
    if (server !== "waking") return;
    const movedOn = () => { asked.current = null; }, events = ["wheel", "touchmove", "pointerdown", "keydown"];
    for (const name of events) window.addEventListener(name, movedOn, { capture: true, passive: true });
    return () => { for (const name of events) window.removeEventListener(name, movedOn, { capture: true }); };
  }, [server]);
  useEffect(() => {
    if (!asked.current) return;
    if (server === "waking") asked.current.slept = true;
    if (server === "waking" || scoring) return;
    const { scrollY, slept } = asked.current;
    asked.current = null;
    // Beside the form, the result is already in view.
    if (window.matchMedia(SIDE_BY_SIDE).matches || (slept && Math.abs(window.scrollY - scrollY) > 10)) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    resultRef.current?.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
  }, [state, server, scoring]);
  const complete = isComplete(selected), status = statusOf(state), problem = server === "unreachable" || failed;

  return <div className="try-page">
    <h1 className="page-title">Try a purchase</h1>
    <p className="muted subtitle">Make up a purchase, and the real fraud detection model scores it live.</p>

    <section className="narrow group" aria-labelledby="shopper-title">
      <h2 id="shopper-title">The shopper</h2>
      <p>A made-up person, separate from the cards in the rest of this demo. In the last six months they spent about $1,100 a month on one card, across about 28 purchases a month:</p>
      <ul>
        <li><strong>Groceries:</strong> $39 to $71 a trip, about every five days.</li>
        <li><strong>Gas:</strong> $35 to $42 to fill up, and $8 to $12 for snacks at the same station.</li>
        <li><strong>Eating out and shopping:</strong> $18 to $64.</li>
        <li><strong>Travel:</strong> now and then, up to $210.</li>
      </ul>
    </section>

    <div className="try-grid">
      <div>
        <section className="group" aria-labelledby="examples-title">
          <h2 id="examples-title">Tap an example</h2>
          <div className="examples">{EXAMPLES.map(({ label, note, purchase }) =>
            <button key={note} type="button" className="secondary" aria-pressed={samePurchase(purchase, selected)} onClick={() => { setTyped(null); expectResult(); session.pickExample(purchase); }}>
              <strong>{label}</strong><span>{note}</span>
            </button>)}
          </div>
        </section>

        <form className="group try-form" aria-labelledby="form-title" onSubmit={(event) => {
          event.preventDefault(); expectResult(); session.scoreSelected();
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
      </div>

      <section ref={resultRef} className="group try-result" aria-labelledby="result-title">
        <h2 id="result-title">Result</h2>
        <p role="status" className={status ? `notice${problem ? " error" : ""}` : "sr-only"}>{status || (result ? `${outcomeOf(result.score).headline}.` : "")}</p>
        {server === "unreachable" && <button type="button" className="secondary" onClick={session.retry}>Try again</button>}
        {result && <Result {...result} earlier={!samePurchase(result.purchase, selected)} />}
      </section>
    </div>

    <div className="prose narrow">
      <h2>Why some results look odd</h2>
      <p>At a new store, $400 of groceries is flagged but $1,000 isn’t. That’s the model’s real answer, not a bug in this page. It learned from <strong>simulated</strong> fraud, which falls in certain amount ranges for each kind of purchase. An amount outside those ranges can score low, however unusual it is for this shopper.</p>
      <ul>
        <li>Small gas station charges score high for the same reason, even at the usual station. The habit rule is there to stop those alerts.</li>
        <li>Having used a merchant before barely changes the score itself. It matters mostly through the habit rule.</li>
      </ul>

      <h2>What this page sends</h2>
      <p>This is the only page in the demo that sends anything outside this site. It calls one address, the fraud detector’s public demo server:</p>
      <ul>
        <li><strong>When the page opens:</strong> a request that wakes the server up. It includes nothing you picked.</li>
        <li><strong>When a purchase is scored,</strong> including the first one, which is scored on its own: its amount, category, online or in store, and whether the merchant was used before. Nothing else about you or this demo.</li>
      </ul>
      <p>The detector doesn’t save or log what you send. Like any website, its server sees your internet address; the detector keeps it in memory for up to a minute, only to limit how many purchases are scored. No AI writes these results: the reasons are facts worked out by code.</p>
      <p><AppLink href="/how-it-works">How this works</AppLink> · <AppLink href="/alerts">Back to Alerts</AppLink></p>
    </div>
  </div>;
}
