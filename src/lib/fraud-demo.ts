import "server-only";
import { utcDay } from "@/lib/balance-history";
import type { AlertChange, FraudAlert } from "@/lib/types";

// Made-up alerts for looking at the screens while developing, because real ones are rare. They are
// never saved and nothing is sent anywhere; answers live in memory until the dev server restarts.
type Answers = Map<string, Pick<FraudAlert, "answer" | "done">>;
const globalStore = globalThis as typeof globalThis & { snowballDemoAnswers?: Answers };
const answers = () => globalStore.snowballDemoAnswers ??= new Map();

// Only when FRAUD_DEMO_ALERTS is exactly "true", and never in a production build.
export const demoAlertsOn = () => process.env.FRAUD_DEMO_ALERTS === "true" && process.env.NODE_ENV !== "production";

// One example of each way an explanation can stand, dated in the last few days.
export function demoAlerts(userId: string, now = new Date()): FraudAlert[] {
  if (!demoAlertsOn()) return [];
  const day = (ago: number) => utcDay(new Date(now.getTime() - ago * 86_400_000));
  const example = (id: string, ago: number, merchant: string, amountCents: number, rest: Partial<FraudAlert>): FraudAlert => ({
    id, connectionId: "", cardId: "", merchant, day: day(ago), amountCents, postedAmountCents: null, explanationState: "unavailable", explanation: null,
    answer: null, done: false, ...rest, ...answers().get(`${userId}:${id}`), example: true,
  });
  return [
    example("example-1", 1, "Made Up Jeweller", 125_000, { explanationState: "explained",
      explanation: "A $1,250.00 online shopping charge was flagged for review. The amount is 24.7 times your average earlier purchase on this card, and you have not paid this merchant on this card before. Please check whether you recognise this charge." }),
    example("example-2", 2, "Pretend Electronics", 64_999, { explanationState: "working" }),
    example("example-3", 4, "Imaginary Bistro", 21_000, { postedAmountCents: 25_200 }),
  ];
}

// Records an answer to an example. False when there is no such example, or no steps to be done with.
export function changeDemoAlert(userId: string, id: string, change: AlertChange): boolean {
  const alert = demoAlerts(userId).find((item) => item.id === id);
  if (!alert || ("done" in change && alert.answer !== "not_recognized")) return false;
  answers().set(`${userId}:${id}`, "answer" in change ? { answer: change.answer, done: false } : { answer: alert.answer, done: true });
  return true;
}
