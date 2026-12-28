import type { Metadata } from "next";
import { DemoShell } from "@/demo/provider";

export const metadata: Metadata = {
  title: "Snowball demo · Made-up data",
  description: "Try Snowball with made-up cards. No account, no bank, nothing to set up.",
};

// The public demo. It draws the real app's screens over made-up data in the visitor's browser, and
// knows nothing about who is signed in. Nothing under here may import sign-in, the database, or Plaid,
// and the only requests allowed go to the fraud detector's public demo: every page may wake it, and only
// Try a purchase may send it anything. src/demo/isolation.test.cjs checks that.
export default function DemoLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <DemoShell>{children}</DemoShell>;
}
