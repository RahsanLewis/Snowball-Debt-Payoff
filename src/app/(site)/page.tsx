import { Dashboard } from "@/components/dashboard";
import { Landing } from "@/components/landing";
import { accountsAvailable } from "@/lib/accounts";
import { currentUser } from "@/lib/auth";

export default async function Home() {
  return await currentUser() ? <Dashboard /> : <Landing accounts={accountsAvailable()} />;
}
