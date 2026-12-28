"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { openAlertCount } from "@/lib/open-alerts";
import { AppLink, useAppSource } from "./app-source";
import { useConnections } from "./connections-context";

const icon = (shapes: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes}</svg>;

// Alerts, in the navigation and on the home page's card about them.
export const bell = icon(<><path d="M12 3.75a5.75 5.75 0 0 0-5.75 5.75c0 5-2 6.5-2 6.5h15.5s-2-1.5-2-6.5A5.75 5.75 0 0 0 12 3.75z" /><path d="M10.25 19.25a2 2 0 0 0 3.5 0" /></>);

type NavLink = { href: string; label: string; icon: ReactNode };
const cards: NavLink = { href: "/", label: "Cards", icon: icon(<><rect x="2.75" y="5.25" width="18.5" height="13.5" rx="2.5" /><path d="M2.75 10h18.5M6.5 15h3.5" /></>) };
const plan: NavLink = { href: "/plan", label: "Plan", icon: icon(<><path d="M3.5 4v14.5a1.5 1.5 0 0 0 1.5 1.5h15.5" /><path d="M7.5 8.5l4 4 3-2.5 5 5.5" /></>) };
const account: NavLink = { href: "/account", label: "Account", icon: icon(<><circle cx="12" cy="12" r="9.25" /><circle cx="12" cy="9.75" r="3.25" /><path d="M5.75 18.75c1.1-2.5 3.5-3.75 6.25-3.75s5.15 1.25 6.25 3.75" /></>) };
const alerts: NavLink = { href: "/alerts", label: "Alerts", icon: bell };
const howItWorks: NavLink = { href: "/how-it-works", label: "How it works", icon: icon(<><circle cx="12" cy="12" r="9.25" /><path d="M12 11v5.25M12 7.75v.01" /></>) };

// The logo: a snowball rolling down a slope.
function Brand() {
  return <AppLink className="brand" href="/">
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" /><circle cx="18.5" cy="13.5" r="6.5" /><path d="M5.2 20.4a1.3 1.3 0 0 1 1.7-.7l20 8.2a1.3 1.3 0 0 1-1 2.4l-20-8.2a1.3 1.3 0 0 1-.7-1.7z" /></svg>
    snowball
  </AppLink>;
}

// How many alerts still need the person, on the Alerts link. Screen readers hear "Alerts, 1 to review".
function AlertBadge() {
  const count = openAlertCount(useConnections().alerts);
  if (!count) return null;
  return <><span className="sr-only">, {count} to review</span><span className="nav-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span></>;
}

// The logo and the app's destinations, laid out by CSS as a sidebar on wide screens and as a top bar
// with a bottom tab bar on narrow ones.
function MainNav({ links }: { links: NavLink[] }) {
  const pathname = usePathname();
  const { path } = useAppSource();
  const under = (href: string) => pathname === path(href) || pathname.startsWith(`${path(href)}/`);
  // Cards live on the home page; a single card's page is under /cards.
  const current = (href: string) => href === "/" ? pathname === path("/") || under("/cards") : under(href);
  return <header className="nav">
    <Brand />
    <nav className="nav-links" aria-label="Main">{links.map(({ href, label, icon }) =>
      <AppLink key={href} href={href} className={href === "/account" ? "nav-account" : undefined} aria-current={current(href) ? "page" : undefined}>{icon}<span>{label}</span>{href === "/alerts" && <AlertBadge />}</AppLink>)}
    </nav>
  </header>;
}

// Signed in: the four destinations. Signed out: the logo and a sign-in link, or a link to the demo
// where there is no sign-in.
export function AppHeader({ signedIn, accounts }: { signedIn: boolean; accounts: boolean }) {
  const pathname = usePathname();
  if (signedIn) return <MainNav links={[cards, plan, alerts, account]} />;
  return <header className="nav">
    <Brand />
    {!accounts ? <Link className="link-text" href="/demo">Try the demo</Link>
      : !pathname.startsWith("/sign-in") && <Link className="link-text" href="/sign-in">Sign in</Link>}
  </header>;
}

// The demo has no account, so How it works is here instead.
export const DemoHeader = () => <MainNav links={[cards, plan, alerts, howItWorks]} />;
