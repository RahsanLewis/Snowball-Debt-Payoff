// The fraud detector's public demo, the only address outside the site that any page here can call. It
// isn't a secret. It's here, not in a setting, because the hosted demo must have no settings.
export const DETECTOR_URL = "https://snowball-fraud-demo.onrender.com";

let asked = false;

// Says the detector has been asked already, so wakeDetector has nothing left to do.
export function alreadyWaking() { asked = true; }

// Wakes the detector ahead of time, since it sleeps when idle and takes about a minute to start. Sends
// nothing about the visitor's choices, asks at most once each time the site is loaded, and doesn't
// look at the answer, so a failure changes nothing.
export function wakeDetector() {
  if (asked) return;
  asked = true;
  fetch(`${DETECTOR_URL}/health`, { mode: "no-cors", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", priority: "low" }).catch(() => {});
}
