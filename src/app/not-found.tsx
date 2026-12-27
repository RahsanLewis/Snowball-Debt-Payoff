import Link from "next/link";

// An address that doesn't exist. It has no navigation, because it belongs to neither the app nor the demo.
export default function NotFound() {
  return <div className="shell signed-out"><div className="content"><main className="page">
    <h1 className="page-title">Page not found</h1>
    <p className="muted subtitle">There’s nothing at this address. <Link href="/">Go to Snowball</Link></p>
  </main></div></div>;
}
