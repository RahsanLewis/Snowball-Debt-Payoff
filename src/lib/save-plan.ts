import { cardKey, utcDay, type HistoryDay } from "@/lib/balance-history";
import { milestones } from "@/lib/pace";
import { payoffModel, type Estimate } from "@/lib/payoff-plan";
import type { Connection, PayoffPlan, SavedProjectionPoint } from "@/lib/types";

// What saving a payoff plan means, apart from where it's stored: the API route keeps plans in the
// database, and the public demo keeps one in the visitor's browser.

// The saved plan as the Plan page and the home page read it.
export type SavedPlanView = { plan: PayoffPlan | null; stale: boolean; needsRecalculation: boolean };

// Which set of cards a plan was saved with. Balances, rates, and dates aren't part of it: those
// changes are what pace measures. The server stores its hash (cardSetFingerprint in pace-check.ts).
export function cardSetKey(connections: Connection[]): string {
  return JSON.stringify(connections.flatMap(({ id, cards }) => cards.map((card) => cardKey(id, card.id))).sort());
}

// Plans from earlier calculators (manual entry, then monthly interest) must be recalculated.
export const isCurrentPlan = (plan: PayoffPlan | null): plan is PayoffPlan => !!plan && (plan.version === 3 || plan.version === 4);

// Out of date when the set of cards changed. Plans saved before pace existed read as out of date
// too, so saving them again starts their pace. fingerprint: of the current cards.
export function savedPlanView(saved: PayoffPlan | null, fingerprint: string): SavedPlanView {
  if (!isCurrentPlan(saved)) return { plan: null, needsRecalculation: !!saved, stale: false };
  return { plan: saved, needsRecalculation: false, stale: saved.sourceFingerprint !== fingerprint };
}

// The estimate and payoff projection at a payment, calculated from the cards as they are now.
// Throws, with a message for the person, when there can't be one.
export function calculateForSaving(connections: Connection[], paymentCents: number, now: Date): { estimate: Estimate; projection: SavedProjectionPoint[] } {
  const model = payoffModel(connections, now);
  return { estimate: model.estimate(paymentCents), projection: model.savedProjection(paymentCents) };
}

// The plan to save. The journey carries on through saves for the same cards, so milestones can't be
// earned twice. It starts over when the cards change or once everything has been paid off.
export function planToSave({ estimate, projection, connections, earlier, history, fingerprint, now }: {
  estimate: Estimate; projection: SavedProjectionPoint[]; connections: Connection[]; earlier: PayoffPlan | null; history: HistoryDay[]; fingerprint: string; now: Date;
}): { plan: PayoffPlan; journeyKept: boolean } {
  const today = utcDay(now);
  const kept = isCurrentPlan(earlier) && earlier.journey && earlier.sourceFingerprint === fingerprint
    && !milestones(earlier.journey, connections, history, today).some((milestone) => milestone.kind === "debt_free")
    ? earlier.journey : null;
  const journey = kept ?? { startedOn: today, startingTotalCents: projection[0].cents,
    cards: estimate.initialPayments.map((card) => cardKey(card.connectionId, card.cardId)) };
  return { plan: { ...estimate, sourceFingerprint: fingerprint, projection, journey }, journeyKept: !!kept };
}
