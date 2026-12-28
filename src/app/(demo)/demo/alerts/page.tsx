import { AppLink } from "@/components/app-source";
import { AllAlerts } from "@/components/fraud-alerts";
import { DetectorResults } from "@/demo/detector-results";

export default function DemoAlertsPage() {
  return <>
    <AllAlerts />
    <section className="narrow group demo-extra" aria-labelledby="try-title">
      <h2 id="try-title">Try a purchase</h2>
      <p className="muted">Make up a purchase, and the real model scores it live.</p>
      <AppLink className="primary" href="/alerts/try-a-purchase">Try a purchase</AppLink>
    </section>
    <section className="narrow group demo-extra" aria-labelledby="results-title">
      <h2 id="results-title">Flagged and left alone</h2>
      <p className="muted">Only in the demo: the real app doesn’t list purchases that weren’t flagged.</p>
      <DetectorResults />
    </section>
  </>;
}
