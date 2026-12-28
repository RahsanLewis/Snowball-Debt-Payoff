import { isAwake, scorePurchase } from "@/demo/detector-client";
import { FIRST_PURCHASE, isComplete, samePurchase, type Draft, type Purchase, type PurchaseScore } from "@/demo/purchase-result";
import { savedAnswer } from "@/demo/saved-examples";
import { alreadyWaking } from "@/demo/wake-detector";

// What happens on the Try a purchase page, apart from drawing it: waking the detector, scoring, and
// waiting when it's busy. Nothing here is saved; leaving the page forgets it.
export const WAKE_LIMIT_MS = 120_000;
export const WAKE_PAUSE_MS = 3_000;

export type TryState = {
  server: "waking" | "ready" | "unreachable";
  selected: Draft;
  scoring: boolean;
  // The latest score, with the purchase it's for. The form may have moved on since. saved: from an earlier
  // run of the detector, for an example picked while it's asleep, not scored live.
  result: { purchase: Purchase; score: PurchaseScore; saved: boolean } | null;
  // Seconds until the detector takes another purchase. 0: it does now.
  wait: number;
  failed: boolean;
};

export function createTrySession() {
  let state: TryState = { server: "waking", selected: FIRST_PURCHASE, scoring: false, result: null, wait: 0, failed: false };
  // Whether what's selected is an example the visitor tapped, or the page opened with, untouched since.
  let example: Purchase | null = FIRST_PURCHASE;
  const listeners = new Set<() => void>();
  const set = (next: Partial<TryState>) => { state = { ...state, ...next }; for (const listener of listeners) listener(); };
  // One thing happens at a time: starting another gives up on the one before.
  let current = new AbortController();
  const begin = () => { current.abort(); current = new AbortController(); return current.signal; };
  let ticking: ReturnType<typeof setTimeout> | undefined;

  const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
    const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });

  // Purchases people make up are only ever scored live, so nothing saved is shown for them.
  function showSaved() {
    const score = example && savedAnswer(example);
    if (example && score && !(state.result && samePurchase(state.result.purchase, example))) set({ result: { purchase: example, score, saved: true } });
  }

  // Asks until the detector is awake, then scores whatever is selected by then.
  async function wake(signal: AbortSignal, retried: boolean) {
    set({ server: "waking", scoring: false, failed: false });
    showSaved();
    const end = Date.now() + WAKE_LIMIT_MS;
    while (!(await isAwake(end - Date.now(), signal))) {
      if (signal.aborted) return;
      if (Date.now() + WAKE_PAUSE_MS >= end) return set({ server: "unreachable" });
      await pause(WAKE_PAUSE_MS, signal);
      if (signal.aborted) return;
    }
    if (signal.aborted) return;
    set({ server: "ready" });
    if (isComplete(state.selected) && !state.wait) await score(state.selected, signal, retried);
  }

  async function score(purchase: Purchase, signal: AbortSignal, retried: boolean) {
    set({ scoring: true, failed: false });
    const answer = await scorePurchase(purchase, signal);
    if (signal.aborted) return;
    // It sleeps after a quiet spell, so no answer may only mean it has to be woken again. Once.
    if (answer.kind === "unreachable" && !retried) return wake(signal, true);
    if (answer.kind === "scored") return set({ scoring: false, result: { purchase, score: answer.score, saved: false } });
    if (answer.kind === "wait") { set({ scoring: false }); return countDown(Date.now() + answer.seconds * 1000); }
    set({ scoring: false, failed: true });
  }

  function countDown(until: number) {
    clearTimeout(ticking);
    const wait = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    set({ wait });
    if (wait) ticking = setTimeout(() => countDown(until), 1000);
  }

  const session = {
    getState: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    // Call when the page opens. Returns what to call when it closes.
    start() {
      alreadyWaking();
      void wake(begin(), false);
      return () => { current.abort(); clearTimeout(ticking); state = { ...state, scoring: false, wait: 0 }; };
    },
    retry() { void wake(begin(), false); },
    change(next: Partial<Draft>) {
      example = null;
      set({ selected: { ...state.selected, ...next }, ...(state.result?.saved ? { result: null } : {}) });
    },
    // Scores what's selected. While the detector is waking up, that happens by itself once it's ready.
    scoreSelected() {
      if (state.server === "ready" && !state.wait && isComplete(state.selected)) void score(state.selected, begin(), false);
    },
    pickExample(purchase: Purchase) {
      example = purchase;
      set({ selected: purchase });
      if (state.server === "ready") session.scoreSelected(); else showSaved();
    },
  };
  return session;
}
