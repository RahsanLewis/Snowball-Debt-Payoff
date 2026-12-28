import { readScore, samePurchase, type Purchase, type PurchaseScore } from "@/demo/purchase-result";
import saved from "@/demo/saved-examples.json" with { type: "json" };

// The detector's real answers for the example purchases, saved by scripts/save-demo-examples.mjs to
// show while it's asleep. Never edited by hand.
export const SAVED_DAY = saved.day;

export function savedAnswer(purchase: Purchase): PurchaseScore | null {
  const found = saved.examples.find(({ sent }) => samePurchase({ ...sent, usedBefore: sent.used_before } as Purchase, purchase));
  return found ? readScore(found.answer) : null;
}
