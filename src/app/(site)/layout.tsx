import Link from "next/link";
import { AppHeader } from "@/components/app-header";
import { StatusLine } from "@/components/connections-context";
import { ConnectionsProvider } from "@/components/connections-provider";
import { accountsAvailable } from "@/lib/accounts";
import { currentUser } from "@/lib/auth";

// The real app: who is signed in, their connections, and the navigation.
export default async function SiteLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const signedIn = !!await currentUser();
  return <div className={`shell ${signedIn ? "signed-in" : "signed-out"}`}>
    <ConnectionsProvider enabled={signedIn}>
      <AppHeader signedIn={signedIn} accounts={accountsAvailable()} />
      <div className="content">
        <main className="page"><StatusLine />{children}</main>
        <footer className="footer"><Link href="/about">About Snowball</Link></footer>
      </div>
    </ConnectionsProvider>
  </div>;
}
