import { AppLink } from "@/components/app-source";
import { DetectorResults } from "@/demo/detector-results";

export default function HowItWorksPage() {
  return <article className="prose narrow">
    <h1 className="page-title">How this works</h1>
    <p className="muted subtitle">For anyone looking at Snowball as a piece of work.</p>

    <h2>What’s real here</h2>
    <p>These are the real app’s screens and calculations, not copies: the payoff plan, interest, pace, and balance history all run the same code. In the real app, card data comes from banks through Plaid and is saved in Postgres for each signed-in person.</p>
    <p>In the demo, every bank, card, and purchase is made up. Your changes stay in this browser, and nothing you do is sent anywhere, except on one page: <AppLink href="/alerts/try-a-purchase">Try a purchase</AppLink>. It sends the purchase you make up (its amount, category, online or in store, and whether the merchant was used before) to the fraud detector’s public demo server to be scored. The detector doesn’t save it.</p>

    <h2>How purchases get flagged</h2>
    <ol>
      <li>An XGBoost model scores each purchase from 0 to 1, comparing it with that card’s earlier purchases.</li>
      <li>For a flagged purchase, code works out the facts that raised its score the most.</li>
      <li>Claude, an AI model from Anthropic, turns those facts into a short explanation. The wording is checked against the facts, and a plain template is used if it fails.</li>
    </ol>
    <p><AppLink href="/alerts/try-a-purchase">Try a purchase</AppLink> to see the model score one live. That page shows the facts themselves, without step 3.</p>
    <DetectorResults />
    <p>These two purchases were written to show one of each result. They show what the detector does, not how accurate it is.</p>

    <h2>How well it works</h2>
    <p>The model was trained and tested on <strong>simulated</strong> card purchases. On its simulated test data it caught about 65% of the fraud, and about 89% of the purchases it flagged really were fraud.</p>
    <ul>
      <li>Simulated fraud is easier to spot than real fraud, so expect real results to be worse.</li>
      <li>Those figures were measured before two rules were added to cut false alerts. The rules also make it miss some fraud.</li>
      <li>It hasn’t been shown to catch real fraud.</li>
    </ul>

    <h2>The code</h2>
    <ul>
      <li><a href="https://github.com/RahsanLewis/Snowball-Debt-Payoff">Snowball</a>: this app, in TypeScript with Next.js, React, and Postgres.</li>
      <li><a href="https://github.com/RahsanLewis/Snowball-Fraud-Detector">Snowball Fraud Detector</a>: the model, its evaluation, and its API, in Python.</li>
    </ul>
  </article>;
}
