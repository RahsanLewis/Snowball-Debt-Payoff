# Public demo

[Back to the README](../README.md)

`/demo` shows the app to anyone, with no sign-up and no setup. It draws the same components and runs the same calculations as the real app; only the source of the data differs (`src/components/app-source.tsx`). Everything runs in the visitor's browser: the demo never calls Plaid, the database, Supabase, or an LLM, and never reads who is signed in. The one address it calls outside the site is the fraud detector's public demo server: every demo page wakes it up, and only [Try a purchase](#try-a-purchase) sends it anything.

- **What works**: the plan slider and saving a plan, pace and the catch-up payment, answering the alert, sorting, and disconnecting a bank. **Connect card** and **Refresh** only explain what they do in the real app. The made-up banks don't share statements.
- **Changes** stay in that browser's local storage under `snowball.demo.`, apart from the real app's saved choices. **Reset demo** removes them.
- **The day never moves.** The demo always takes place on the day its fraud alert was made, because the detector's text names a date. The banner says which day.
- **The fraud alert is real but saved.** `src/demo/saved-alerts.json` holds what the detector answered about the one made-up purchase it flagged, and its explanation; How this works says so. That purchase was written to be flagged, so it says nothing about accuracy. The detector was trained on simulated data.

## Try a purchase

`/demo/alerts/try-a-purchase` lets a visitor make up a purchase (or tap an example) and shows the real model's score against its alert threshold, whether it was flagged, and the reasons. The **Try the fraud detector** button in the demo's banner opens it, and How this works links to it. The purchase is compared with a made-up shopper's history that lives in the [detector's repository](https://github.com/RahsanLewis/machine-learning-fraud-detector) (`demo_api.py` and `demo_shopper.py`); if that history changes, update the shopper's description in `src/demo/try-purchase.tsx`.

- **What it sends**: the amount, category, online or in store, and whether the merchant was used before, from the browser straight to `https://snowball-fraud-demo.onrender.com`. The detector doesn't log or save it. The address isn't secret and is in `src/demo/wake-detector.ts`, so the hosted demo still needs no environment variables.
- **Waking up**: the server is on a free plan and sleeps when idle. Opening any demo page calls `/health` once to wake it early, and so does the landing page where sign-in isn't set up; the real app never does. That call says nothing about the visitor's choices, and a failure is ignored. Try a purchase itself calls `/health` until it answers, for up to 2 minutes, then scores the selected purchase. If it can't be reached, only this page is affected.
- **Saved results**: until the server is awake, tapping an example shows the detector's own answer from an earlier run, labeled as saved. It's scored live once the server is awake. Purchases a visitor makes up are only ever scored live.
- **The large purchase rule** can flag a purchase whose score is below the threshold; the page says the rule flagged it, not the score. The $439 online gas example shows this. A detector from before that rule leaves out its field, which counts as not applied.
- **Limits**: the detector scores 10 purchases a minute per visitor and 60 in all. Past that, the page counts down until it can score again.
- **Where it works**: the detector accepts browsers only from the hosted demo's address and `localhost`, so on any other address, including Vercel previews, this page says the detector couldn't be reached.

To save the example results again, after the detector, its made-up shopper, or the examples change, run this with a clean copy of the detector's current main branch (with its `.venv` installed). It's free, starts that copy on this computer, and calls neither the live server nor an LLM:

```bash
node scripts/save-demo-examples.mjs ../snowball-fraud-detector/Snowball-Fraud-Detector
```

Commit `src/demo/saved-examples.json` and never edit it: tests fail if it was edited or doesn't match the examples.

**Where it's hosted**: the public demo is a Vercel project with no environment variables, at <https://snowball-demo-navy.vercel.app/demo>.

**Never add environment variables to that Vercel project.** Having none is what keeps the site to the landing page, About, and the demo. Adding them could turn on sign-in, the database, or bank connections on a public site, and would put real secrets there. The real app's settings belong only in `.env.local` on your computer.

**Hosting it by itself**: with no environment variables at all, `npm run build` and `npx next start` serve the landing page, About, and the demo. The landing page then offers only the demo, private and sign-in pages lead back to it, and every API route answers 401 (the pace check, 404). Sign-in counts as set up only when both Supabase values are set at build time, so a build missing one also shows this version of the landing page.

To make the results again, with the detector running on this computer with LLM credentials:

```bash
node --env-file=.env.local scripts/save-demo-alerts.mjs               # moves the demo to today
node --env-file=.env.local scripts/save-demo-alerts.mjs --score-only  # free: scores only, saves nothing
```

Saving makes 2 paid LLM requests. The script saves nothing unless exactly the one unusual purchase is flagged and the LLM (not the template) wrote the text. Commit the file and never edit it: tests fail if it was edited, or if the made-up purchases in `src/demo/ledger.ts` changed since the detector saw them.
