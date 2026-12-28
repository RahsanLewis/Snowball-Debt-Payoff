import { AppLink } from "@/components/app-source";
import { Dashboard } from "@/components/dashboard";

export default function DemoHome() {
  return <>
    <AppLink className="try-card" href="/alerts/try-a-purchase">
      <span className="row-main"><span className="row-title">Try the fraud detector</span><span className="muted">Make up a purchase and see if it gets flagged.</span></span>
      <span className="chev" aria-hidden="true">›</span>
    </AppLink>
    <Dashboard />
  </>;
}
