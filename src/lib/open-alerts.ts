import type { FraudAlert } from "./types";

// Alerts that still need the person: unanswered ones, and unrecognized ones until they select Done.
export const openAlertCount = (alerts: Pick<FraudAlert, "answer" | "done">[] | null) =>
  (alerts ?? []).filter(({ answer, done }) => answer === null || (answer === "not_recognized" && !done)).length;

// What the home page says about them.
export const openAlertsNotice = (count: number) =>
  count === 1 ? { title: "1 purchase flagged", action: "Review it" } : { title: `${count} purchases flagged`, action: "Review them" };
