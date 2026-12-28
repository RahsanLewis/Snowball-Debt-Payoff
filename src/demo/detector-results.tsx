import { AppLink } from "@/components/app-source";
import { DEMO_COUNTS, DEMO_DAY, FLAGGED, LEFT_ALONE, type DetectorResult } from "@/demo/results";
import { dollars, dueDate } from "@/lib/format";

const shownScore = (score: number) => score < 0.001 ? "under 0.001" : score.toFixed(2);

function Result({ outcome, result, children }: { outcome: string; result: DetectorResult; children: string }) {
  return <li className="panel">
    <h3>{outcome}</h3>
    <p><strong>{result.merchant}</strong> · {dollars(result.amountCents)} · {dueDate(result.day)}</p>
    <p>Fraud score: <strong>{shownScore(result.score)}</strong> out of 1</p>
    <p className="muted">{children}</p>
  </li>;
}

// The purchase the detector flagged beside an ordinary one it left alone. The real app shows only
// flagged purchases and never keeps scores, so this appears only in the demo.
export function DetectorResults() {
  return <>
    <p className="muted">These results were saved from an earlier run on {dueDate(DEMO_DAY)}, not scored live. The detector scored {DEMO_COUNTS.scored} made-up purchases and flagged {DEMO_COUNTS.alerts}. To see it score one live, <AppLink className="link-text" href="/alerts/try-a-purchase">try a purchase</AppLink>.</p>
    <ul className="detector-results">
      <Result outcome="Flagged" result={FLAGGED}>A much larger amount than usual, bought online.</Result>
      <Result outcome="Left alone" result={LEFT_ALONE}>A usual amount at a store this card uses every week.</Result>
    </ul>
  </>;
}
