// The purchases a visitor can make up, and how the detector's answer is put into words. The choices
// and limits are the detector's own: src/fraud_detector/demo_api.py and demo_shopper.py in its repository.
export const CATEGORIES = ["groceries", "restaurants", "gas", "shopping", "entertainment", "travel"] as const;
export const CHANNELS = ["in store", "online"] as const;
export const MIN_AMOUNT = 1, MAX_AMOUNT = 1000; // dollars

export type Purchase = { amount: number; category: (typeof CATEGORIES)[number]; channel: (typeof CHANNELS)[number]; usedBefore: boolean };
// The form while it's being filled in: amount is null when what's typed can't be scored.
export type Draft = Omit<Purchase, "amount"> & { amount: number | null };
export type PurchaseScore = { score: number; threshold: number; alert: boolean; habitRuleApplied: boolean; notEnoughHistory: boolean; largePurchaseRuleApplied: boolean; reasons: string[] };

// What the detector is asked: these four choices and nothing else.
export const toRequest = ({ amount, category, channel, usedBefore }: Purchase) => ({ amount, category, channel, used_before: usedBefore });

const fraction = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;

// The detector's answer, or null when it isn't one that makes sense.
export function readScore(body: unknown): PurchaseScore | null {
  // Detectors from before the large purchase rule don't send its field, so without it the rule didn't apply.
  const { score, threshold, alert, habit_rule_applied: habit, not_enough_history: tooLittle, large_purchase_rule_applied: large = false, reasons } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (!fraction(score) || !fraction(threshold)) return null;
  if (typeof alert !== "boolean" || typeof habit !== "boolean" || typeof tooLittle !== "boolean" || typeof large !== "boolean") return null;
  if (!Array.isArray(reasons) || !reasons.every((reason) => typeof reason === "string")) return null;
  // The habit rule stops alerts, so it can't have raised one, and it only stops what the score would flag.
  if (habit && (alert || score < threshold)) return null;
  // The large purchase rule is the only way to an alert below the threshold, and only raises what the
  // score didn't, for a shopper with enough history.
  if (large ? !alert || tooLittle || score >= threshold : alert && score < threshold) return null;
  return { score, threshold, alert, habitRuleApplied: habit, notEnoughHistory: tooLittle, largePurchaseRuleApplied: large, reasons };
}

export const EXAMPLES: { label: string; note: string; purchase: Purchase }[] = [
  { label: "$9 gas", note: "at the usual station", purchase: { amount: 9, category: "gas", channel: "in store", usedBefore: true } },
  { label: "$9 gas", note: "at a new station", purchase: { amount: 9, category: "gas", channel: "in store", usedBefore: false } },
  { label: "$400 groceries", note: "at a new store", purchase: { amount: 400, category: "groceries", channel: "in store", usedBefore: false } },
  { label: "$55 groceries", note: "an ordinary trip", purchase: { amount: 55, category: "groceries", channel: "in store", usedBefore: true } },
  { label: "$1,000 restaurant bill", note: "at a new place", purchase: { amount: 1000, category: "restaurants", channel: "in store", usedBefore: false } },
];
// Scored on its own once the detector is awake, unless the visitor picks something else first.
export const FIRST_PURCHASE = EXAMPLES[2].purchase;

export const isComplete = (draft: Draft): draft is Purchase =>
  draft.amount !== null && Number.isInteger(draft.amount) && draft.amount >= MIN_AMOUNT && draft.amount <= MAX_AMOUNT;
export const samePurchase = (a: Draft, b: Draft) =>
  a.amount === b.amount && a.category === b.category && a.channel === b.channel && a.usedBefore === b.usedBefore;

// The amount box takes digits, and cents only so it can say they aren't used. null: not something to type there.
export function readAmount(text: string): { amount: number | null } | null {
  if (!/^\d{0,4}(\.\d{0,2})?$/.test(text)) return null;
  const amount = /^\d+$/.test(text) ? Number(text) : NaN;
  return { amount: amount >= MIN_AMOUNT && amount <= MAX_AMOUNT ? amount : null };
}

export const capitalized = (text: string) => text[0].toUpperCase() + text.slice(1);
export const describePurchase = ({ amount, category, channel, usedBefore }: Purchase) =>
  `$${amount.toLocaleString("en-US")} · ${capitalized(category)} · ${capitalized(channel)} · ${usedBefore ? "Used before" : "New merchant"}`;
export const shownScore = (score: number) => score < 0.001 ? "under 0.001" : score.toFixed(score < 0.01 ? 3 : 2);

// A result says "flagged" and never says what the purchase is: the detector doesn't know.
export function outcomeOf({ alert, habitRuleApplied, notEnoughHistory, largePurchaseRuleApplied }: PurchaseScore): { headline: string; detail: string; reasonsTitle: string } {
  if (habitRuleApplied) return {
    headline: "Not flagged: the habit rule stopped it",
    detail: "The score alone would have flagged this purchase. But the shopper has paid this merchant similar amounts on several earlier days, so the habit rule leaves it alone.",
    reasonsTitle: "What raised the score",
  };
  if (largePurchaseRuleApplied) return {
    headline: "Flagged by the large purchase rule",
    detail: "The score alone wouldn’t have flagged this purchase. But it’s far larger than anything the shopper has bought before, at a merchant they’ve never paid, so the large purchase rule flags it. It looked unusual; that doesn’t mean anything is wrong.",
    reasonsTitle: "Why it was flagged",
  };
  if (alert) return {
    headline: "Flagged",
    detail: "The score reached the alert threshold, so the shopper would be asked whether they recognize this purchase. It looked unusual; that doesn’t mean anything is wrong.",
    reasonsTitle: "Why it was flagged",
  };
  return {
    headline: "Not flagged",
    detail: notEnoughHistory ? "There aren’t enough earlier purchases to compare this one with." : "The score is below the alert threshold and no rule flagged it, so the shopper wouldn’t hear about it.",
    reasonsTitle: "",
  };
}
