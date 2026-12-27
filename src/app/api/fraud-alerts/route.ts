import { requireUser } from "@/lib/auth";
import { alertView } from "@/lib/fraud-alerts";
import { changeDemoAlert, demoAlerts } from "@/lib/fraud-demo";
import { assertSameOrigin, failure, json, readBody, RequestError } from "@/lib/http";
import { changeFraudAlert, listFraudAlerts } from "@/lib/store";
import type { AlertChange } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Every alert this person has, after any made-up ones from the dev-only demo.
const alertsFor = async (userId: string) => ({ alerts: [...demoAlerts(userId), ...(await listFraudAlerts(userId)).map((alert) => alertView(alert))] });

export async function GET() {
  try { return json(await alertsFor((await requireUser()).id)); }
  catch (error) { return failure(error); }
}

// Exactly one change: { id, answer } or { id, done: true }.
function readChange(body: Record<string, unknown>): AlertChange {
  if (Object.keys(body).length === 2) {
    if (body.answer === "recognized" || body.answer === "not_recognized") return { answer: body.answer };
    if (body.done === true) return { done: true };
  }
  throw new RequestError("Choose whether you recognize this purchase.");
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const body = await readBody(request);
    const change = readChange(body), id = body.id;
    const changed = typeof id === "string" && (UUID.test(id) ? await changeFraudAlert(user.id, id, change) : changeDemoAlert(user.id, id, change));
    if (!changed) throw new RequestError("This alert is no longer here. Reload the page.", 404);
    return json(await alertsFor(user.id));
  } catch (error) { return failure(error); }
}
