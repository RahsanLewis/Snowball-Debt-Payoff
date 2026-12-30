import { AppLink } from "@/components/app-source";
import { DEMO_DAY } from "@/demo/results";
import { dueDate } from "@/lib/format";

export default function HowItWorksPage() {
  return <article className="prose narrow">
    <h1 className="page-title">How this works</h1>
    <p className="muted subtitle">For anyone looking at Snowball as a piece of work.</p>

    <h2>What’s real here</h2>
    <p>These are the real app’s screens and calculations, not copies: the payoff plan, interest, pace, and balance history all run the same code. In the real app, card data comes from banks through Plaid and is saved in Postgres for each signed-in person.</p>
    <p>In the demo, every bank, card, and purchase is made up. Your changes stay in this browser, and nothing you do is sent anywhere, except on one page: <AppLink href="/alerts/try-a-purchase">Try a purchase</AppLink> sends the purchase you make up (its amount, category, online or in store, and whether the merchant was used before) to the fraud detector’s public demo server to be scored. The detector doesn’t save it. Opening the demo also calls that server once to wake it up, with nothing about what you do here.</p>

    <h2>How purchases get flagged</h2>
    <ol>
      <li>An XGBoost model scores each purchase from 0 to 1, comparing it with that card’s earlier purchases.</li>
      <li>A high score flags the purchase, unless it matches something the person buys often. A separate rule also flags unusually large purchases, whatever their score.</li>
      <li>For a flagged purchase, code works out why: the facts that raised its score the most, or the ones the large purchase rule went by.</li>
      <li>Claude, an AI model from Anthropic, turns those facts into a short explanation. The wording is checked against the facts, and a plain template is used if it fails. Purchases flagged by the large purchase rule always use the template.</li>
    </ol>
    <p>The demo’s flagged purchase and its explanation were saved from a real run of the detector on made-up purchases on {dueDate(DEMO_DAY)}, not scored live. The model has been retrained since then.</p>
    <p><AppLink href="/alerts/try-a-purchase">Try the fraud detector</AppLink> to see the model score a purchase live. That page shows the facts themselves, without step 4.</p>

    <h2>How well it works</h2>
    <p>The model was trained and tested on <strong>simulated</strong> card purchases. On its simulated test data it caught about 47% of the fraud, and about 84% of the purchases it flagged really were fraud.</p>
    <ul>
      <li>Simulated fraud is easier to spot than real fraud, so expect real results to be worse.</li>
      <li>Those figures include the detector’s three rules. Two hold back likely false alerts, and can also make it miss fraud. The third flags unusually large purchases; on simulated data it caught no extra fraud and added some false alerts.</li>
      <li>It hasn’t been shown to catch real fraud.</li>
    </ul>

    <h2>The code</h2>
    <ul>
      <li><a href="https://github.com/RahsanLewis/Snowball-Debt-Payoff">Snowball</a>: this app, in TypeScript with Next.js, React, and Postgres.</li>
      <li><a href="https://github.com/RahsanLewis/machine-learning-fraud-detector">Machine Learning Fraud Detector</a>: the model, its evaluation, and its API, in Python.</li>
    </ul>
  </article>;
}
