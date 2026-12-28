import type { Purchase, PurchaseScore } from "@/demo/purchase-result";

// The only code in the demo that makes a request, and the only address it can reach: the public demo
// of the fraud detector. Only the Try a purchase page may import this; isolation.test.cjs checks that.
// The address isn't a secret. It's here, not in a setting, because the hosted demo must have no settings.
export const DETECTOR_URL = "https://snowball-fraud-demo.onrender.com";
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

const fraction = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;

function readScore(body: unknown): PurchaseScore | null {
  const { score, threshold, alert, habit_rule_applied: habit, not_enough_history: tooLittle, reasons } = fields(body);
  if (!fraction(score) || !fraction(threshold) || typeof alert !== "boolean" || typeof habit !== "boolean" || typeof tooLittle !== "boolean") return null;
  if (!Array.isArray(reasons) || !reasons.every((reason) => typeof reason === "string")) return null;
  // A purchase is flagged or held back by the rule, never both, and only from the threshold up.
  if ((alert && habit) || ((alert || habit) && score < threshold)) return null;
  return { score, threshold, alert, habitRuleApplied: habit, notEnoughHistory: tooLittle, reasons };
}

function secondsToWait({ headers, body }: Answer) {
  for (const value of [fields(body).retry_after, Number(headers.get("retry-after") ?? NaN)]) {
    if (typeof value === "number" && value > 0 && Number.isFinite(value)) return Math.min(Math.ceil(value), LONGEST_WAIT_SECONDS);
  }
  return DEFAULT_WAIT_SECONDS;
}

// Sends these four choices and nothing else.
export async function scorePurchase({ amount, category, channel, usedBefore }: Purchase, signal: AbortSignal): Promise<ScoreAnswer> {
  const answer = await ask("/demo/score", SCORE_TIMEOUT_MS, signal, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount, category, channel, used_before: usedBefore }),
  });
  if (!answer || [502, 503, 504].includes(answer.status)) return { kind: "unreachable" };
  if (answer.status === 429) return { kind: "wait", seconds: secondsToWait(answer) };
  const score = answer.status === 200 ? readScore(answer.body) : null;
  return score ? { kind: "scored", score } : { kind: "failed" };
}
