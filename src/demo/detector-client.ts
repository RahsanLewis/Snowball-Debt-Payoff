import { readScore, toRequest, type Purchase, type PurchaseScore } from "@/demo/purchase-result";
import { DETECTOR_URL } from "@/demo/wake-detector";

// Asks the public demo of the fraud detector for scores. Only the Try a purchase page may import this;
// isolation.test.cjs checks that.
export const HEALTH_TIMEOUT_MS = 30_000;
export const SCORE_TIMEOUT_MS = 20_000;
const DEFAULT_WAIT_SECONDS = 60, LONGEST_WAIT_SECONDS = 300;

export type ScoreAnswer =
  | { kind: "scored"; score: PurchaseScore }
  | { kind: "wait"; seconds: number }
  // Couldn't be reached or took too long: it may have gone back to sleep.
  | { kind: "unreachable" }
  // It answered, but not with a score.
  | { kind: "failed" };

type Answer = { status: number; headers: Headers; body: unknown };

// null when there was no answer in time. Never throws: signal is the caller giving up.
async function ask(path: string, timeoutMs: number, signal: AbortSignal, init: RequestInit = {}): Promise<Answer | null> {
  const stop = new AbortController(), give = () => stop.abort();
  const timer = setTimeout(give, timeoutMs);
  signal.addEventListener("abort", give);
  if (signal.aborted) give();
  try {
    const response = await fetch(DETECTOR_URL + path, { ...init, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: stop.signal });
    const text = await response.text();
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { /* not JSON, so not an answer from the detector */ }
    return { status: response.status, headers: response.headers, body };
  } catch { return null; }
  finally { clearTimeout(timer); signal.removeEventListener("abort", give); }
}

const fields = (body: unknown) => (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

export async function isAwake(timeoutMs: number, signal: AbortSignal): Promise<boolean> {
  const answer = await ask("/health", Math.min(timeoutMs, HEALTH_TIMEOUT_MS), signal);
  return answer?.status === 200 && fields(answer.body).model_loaded === true;
}

function secondsToWait({ headers, body }: Answer) {
  for (const value of [fields(body).retry_after, Number(headers.get("retry-after") ?? NaN)]) {
    if (typeof value === "number" && value > 0 && Number.isFinite(value)) return Math.min(Math.ceil(value), LONGEST_WAIT_SECONDS);
  }
  return DEFAULT_WAIT_SECONDS;
}

export async function scorePurchase(purchase: Purchase, signal: AbortSignal): Promise<ScoreAnswer> {
  const answer = await ask("/demo/score", SCORE_TIMEOUT_MS, signal, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(toRequest(purchase)),
  });
  if (!answer || [502, 503, 504].includes(answer.status)) return { kind: "unreachable" };
  if (answer.status === 429) return { kind: "wait", seconds: secondsToWait(answer) };
  const score = answer.status === 200 ? readScore(answer.body) : null;
  return score ? { kind: "scored", score } : { kind: "failed" };
}
