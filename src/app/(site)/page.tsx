import { Dashboard } from "@/components/dashboard";
import { Landing } from "@/components/landing";
import { accountsAvailable } from "@/lib/accounts";
import { currentUser } from "@/lib/auth";
import { WakeOnOpen } from "@/demo/wake-on-open";

export default async function Home() {
  if (await currentUser()) return <Dashboard />;
  const accounts = accountsAvailable();
  // Where the demo is all there is, most visitors are on their way to it. The real app never calls the
  // detector's public demo.
  return <>{!accounts && <WakeOnOpen />}<Landing accounts={accounts} /></>;
}
