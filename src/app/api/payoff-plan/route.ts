import { isDeepStrictEqual } from "node:util";
import { assertSameOrigin, failure, json, readBody, RequestError } from "@/lib/http";
import { cardSetFingerprint } from "@/lib/pace-check";
import { reviewedFigures } from "@/lib/payoff-plan";
import { calculateForSaving, planToSave, savedPlanView } from "@/lib/save-plan";
import { requireUser } from "@/lib/auth";
import { clearPaceEmails, getPayoffPlan, listBalanceHistory, listConnections, savePayoffPlan, withAccountLock } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    const saved = await getPayoffPlan(user.id);
    return json(savedPlanView(saved, cardSetFingerprint(await listConnections(user.id))));
  } catch (error) { return failure(error); }
}

// Saves a plan at the chosen monthly payment. Everything saved is calculated here, from the saved
// cards; the figures the person reviewed only have to match it. The plan keeps its payoff
// projection as calculated now, which pace is measured against until a plan is saved again.
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readBody(request);
    const payment = body.monthlyBudgetCents;
    if (!Object.keys(body).every((key) => ["monthlyBudgetCents", "reviewed"].includes(key))
      || typeof payment !== "number" || !Number.isSafeInteger(payment) || payment <= 0) {
      throw new RequestError("Choose a monthly payment. If this page has been open a while, reload it first.");
    }
    const user = await requireUser();
    return await withAccountLock(user.id, async () => {
      const connections = await listConnections(user.id);
      const now = new Date();
      let calculated;
      try { calculated = calculateForSaving(connections, payment, now); }
      catch (error) { throw new RequestError(error instanceof Error ? error.message : "Couldn’t calculate your plan."); }
      if (!isDeepStrictEqual(body.reviewed, reviewedFigures(calculated.estimate))) {
        throw new RequestError("Your card details or the date changed since this page loaded. Reload the page and review the updated plan before saving.", 409);
      }
      const { plan, journeyKept } = planToSave({ ...calculated, connections, earlier: await getPayoffPlan(user.id),
        history: await listBalanceHistory(user.id), fingerprint: cardSetFingerprint(connections), now });
      await savePayoffPlan(user.id, plan);
      // A newly saved plan is a new line to fall behind, and a new journey has new milestones.
      await clearPaceEmails(user.id, journeyKept ? "behind" : undefined);
      return json({ plan, stale: false, needsRecalculation: false });
    });
  } catch (error) { return failure(error); }
}
