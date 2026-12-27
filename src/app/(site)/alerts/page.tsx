import { redirect } from "next/navigation";
import { AllAlerts } from "@/components/fraud-alerts";
import { currentUser } from "@/lib/auth";

export default async function AlertsPage() {
  if (!await currentUser()) redirect("/sign-in?next=/alerts");
  return <AllAlerts />;
}
