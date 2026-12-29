const assert = require("node:assert/strict");
const { after, beforeEach, test } = require("node:test");
const { createHash } = require("node:crypto");
const { registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const path = require("node:path");

// A fake detector stands in for fetch, so nothing here ever reaches the real one.
const requests = [];
let answers;
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const { pathname } = new URL(url);
  requests.push({ url: String(url), init });
  return new Promise((resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    Promise.resolve(answers[pathname](init)).then(resolve, reject);
  });
};
after(() => { globalThis.fetch = realFetch; });

const hooks = registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier.startsWith("@/") ? nextResolve(pathToFileURL(path.join(__dirname, "..", path.extname(specifier) ? specifier.slice(2) : `${specifier.slice(2)}.ts`)).href, context) : nextResolve(specifier, context),
});
const { isAwake, scorePurchase, SCORE_TIMEOUT_MS } = require("./detector-client.ts");
const { DETECTOR_URL } = require("./wake-detector.ts");
const { savedAnswer } = require("./saved-examples.ts");
const savedFile = require("./saved-examples.json");
const { EXAMPLES, FIRST_PURCHASE, isComplete, outcomeOf, readAmount, readScore, shownScore, toRequest } = require("./purchase-result.ts");
const { createTrySession, WAKE_LIMIT_MS } = require("./try-session.ts");
hooks.deregister();

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const silent = () => new Promise(() => {});
const down = () => { throw new TypeError("Failed to fetch"); };
const awake = () => json({ status: "ok", model_loaded: true });
const body = (over = {}) => ({ score: 0.986, threshold: 0.363, alert: true, not_enough_history: false, habit_rule_applied: false, reasons: ["The charge was $400.00."], alert_text: "…", ...over });
const LOW = { score: 0.0002, alert: false, reasons: [] };
const HABIT = { score: 0.79, alert: false, habit_rule_applied: true };
const LARGE = { score: 0.0075, alert: true, large_purchase_rule_applied: true };
const live = () => new AbortController().signal;
const [newGas, , , , restaurant] = EXAMPLES.map((example) => example.purchase);
const usualGas = { ...newGas, usedBefore: true };
const sentTo = (pathname) => requests.filter((request) => request.url === DETECTOR_URL + pathname);
const sentPurchases = () => sentTo("/demo/score").map((request) => JSON.parse(request.init.body));

beforeEach(() => { requests.length = 0; answers = { "/health": awake, "/demo/score": () => json(body()) }; });

// Moves the clock a second at a time, letting whatever is waiting go ahead at each step.
const settle = async () => { for (let turn = 0; turn < 30; turn++) await new Promise((resolve) => setImmediate(resolve)); };
async function pass(t, ms) { await settle(); for (let gone = 0; gone < ms; gone += 1000) { t.mock.timers.tick(1000); await settle(); } }
function open(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-27T12:00:00Z") });
  const session = createTrySession(), close = session.start();
  t.after(close);
  return { session, close };
}

test("scoring sends the four choices, only to the detector, and nothing that identifies the visitor", async () => {
  assert.equal((await scorePurchase(usualGas, live())).kind, "scored");
  const [{ url, init }] = requests;
  assert.equal(url, "https://snowball-fraud-demo.onrender.com/demo/score");
  assert.deepEqual(JSON.parse(init.body), { amount: 9, category: "gas", channel: "in store", used_before: true });
  assert.deepEqual([init.method, init.headers, init.credentials, init.referrerPolicy, init.redirect], ["POST", { "Content-Type": "application/json" }, "omit", "no-referrer", "error"]);
});

test("waking it sends no body, and only a loaded model counts as awake", async () => {
  assert.equal(await isAwake(1000, live()), true);
  assert.deepEqual([requests[0].init.method, requests[0].init.body], [undefined, undefined]);
  for (const answer of [() => json({ status: "model not loaded", model_loaded: false }), () => json({}), () => new Response("<html>"), () => json({ model_loaded: true }, 503), down]) {
    answers["/health"] = answer;
    assert.equal(await isAwake(1000, live()), false);
  }
});

test("a busy detector says how long to wait: the body, then the header, then a minute", async () => {
  for (const [answer, seconds] of [[json({ retry_after: 17 }, 429, { "Retry-After": "40" }), 17], [json({}, 429, { "Retry-After": "40" }), 40],
    [new Response("busy", { status: 429 }), 60], [json({ retry_after: -5 }, 429), 60], [json({ retry_after: "soon" }, 429), 60], [json({ retry_after: 1e9 }, 429), 300]]) {
    answers["/demo/score"] = () => answer;
    assert.deepEqual(await scorePurchase(usualGas, live()), { kind: "wait", seconds });
  }
});

test("an answer that isn't a sensible score is a failure, never a result", async () => {
  for (const bad of [null, [], {}, body({ score: "0.9" }), body({ score: 1.2 }), body({ threshold: null }), body({ alert: "yes" }), body({ reasons: null }), body({ reasons: [1] }),
    body({ not_enough_history: undefined }), body({ habit_rule_applied: true }), body({ score: 0.1 }),
    // The large purchase rule, saying things it can't.
    body({ large_purchase_rule_applied: true }), body({ ...LARGE, alert: false }), body({ ...LARGE, habit_rule_applied: true }), body({ ...LARGE, not_enough_history: true }),
    body({ ...LARGE, large_purchase_rule_applied: false }), body({ ...LARGE, large_purchase_rule_applied: undefined }), body({ ...LARGE, large_purchase_rule_applied: "true" }), body({ ...LARGE, large_purchase_rule_applied: null })]) {
    answers["/demo/score"] = () => json(bad);
    assert.deepEqual(await scorePurchase(usualGas, live()), { kind: "failed" }, JSON.stringify(bad));
  }
  for (const [answer, kind] of [[() => new Response("oops"), "failed"], [() => json({ detail: "x" }, 422), "failed"], [() => json({ detail: "x" }, 500), "failed"], [() => json({}, 503), "unreachable"], [down, "unreachable"]]) {
    answers["/demo/score"] = answer;
    assert.equal((await scorePurchase(usualGas, live())).kind, kind);
  }
});

test("each kind of result leads with what matters and never says a purchase is fraud", () => {
  const read = (over) => ({ score: 0.9, threshold: 0.36, alert: false, habitRuleApplied: false, notEnoughHistory: false, largePurchaseRuleApplied: false, reasons: [], ...over });
  const flagged = outcomeOf(read({ alert: true })), habit = outcomeOf(read({ habitRuleApplied: true })), quiet = outcomeOf(read({ score: 0.1 })), short = outcomeOf(read({ notEnoughHistory: true }));
  assert.equal(flagged.headline, "Flagged");
  assert.match(habit.headline, /^Not flagged: the habit rule stopped it$/);
  assert.match(habit.detail, /score alone would have flagged/);
  const large = outcomeOf(read({ score: 0.01, alert: true, largePurchaseRuleApplied: true }));
  assert.equal(large.headline, "Flagged by the large purchase rule");
  assert.match(large.detail, /score alone wouldn’t have flagged/);
  assert.equal(quiet.headline, "Not flagged");
  assert.match(quiet.detail, /below the alert threshold/);
  assert.doesNotMatch(short.detail, /below/);
  for (const outcome of [flagged, habit, large, quiet, short]) assert.doesNotMatch(Object.values(outcome).join(" "), /fraud|suspicious|stolen/i);
});

test("an alert below the threshold counts only when the large purchase rule raised it, and an older detector's answers still work", async () => {
  answers["/demo/score"] = () => json(body(LARGE));
  const { kind, score } = await scorePurchase(restaurant, live());
  assert.deepEqual([kind, score.alert, score.largePurchaseRuleApplied, score.score < score.threshold, score.reasons.length], ["scored", true, true, true, 1]);
  for (const answer of [body(), body(HABIT), body(LOW)]) {
    assert.ok(!("large_purchase_rule_applied" in answer));
    assert.equal(readScore(answer).largePurchaseRuleApplied, false);
    assert.deepEqual(readScore({ ...answer, large_purchase_rule_applied: false }), readScore(answer));
  }
});

test("the saved results are the detector's answers about exactly the examples, and weren't edited", () => {
  const { savedSha256, ...rest } = savedFile;
  assert.equal(savedSha256, createHash("sha256").update(JSON.stringify(rest)).digest("hex"), "run scripts/save-demo-examples.mjs instead of editing saved-examples.json");
  assert.deepEqual(rest.examples.map(({ sent }) => sent), EXAMPLES.map(({ purchase }) => toRequest(purchase)), "the examples changed: run scripts/save-demo-examples.mjs again");
  for (const { answer } of rest.examples) assert.equal(typeof answer.large_purchase_rule_applied, "boolean");
  assert.deepEqual(EXAMPLES.map(({ purchase }) => outcomeOf(savedAnswer(purchase)).headline),
    ["Not flagged", "Flagged by the large purchase rule", "Flagged", "Not flagged", "Flagged"]);
  assert.equal(savedAnswer({ ...usualGas, amount: 10 }), null);
});

test("only whole dollars from $1 to $1,000 can be scored, and only a number can be typed", () => {
  for (const [text, amount] of [["1", 1], ["1000", 1000], ["009", 9], ["0", null], ["1001", null], ["", null], ["9.50", null], ["9.", null]]) assert.deepEqual(readAmount(text), { amount }, text);
  for (const text of ["abc", "-5", "1e3", "$9", "10000", "9.505", " 9"]) assert.equal(readAmount(text), null, text);
  for (const { purchase } of EXAMPLES) assert.ok(isComplete(purchase));
  for (const amount of [null, 0, 9.5, 1001]) assert.equal(isComplete({ ...usualGas, amount }), false);
  assert.deepEqual([0.00016, 0.0017, 0.363, 1].map(shownScore), ["under 0.001", "0.002", "0.36", "1.00"]);
});

test("opening the page wakes the detector, then scores the first purchase by itself", async (t) => {
  let ready = false;
  answers["/health"] = () => ready ? awake() : down();
  const { session } = open(t);
  await pass(t, 45_000);
  assert.deepEqual([session.getState().server, sentPurchases()], ["waking", []]);
  ready = true;
  await pass(t, 4_000);
  const { server, scoring, result } = session.getState();
  assert.deepEqual([server, scoring, result.purchase, result.score.alert], ["ready", false, FIRST_PURCHASE, true]);
  assert.deepEqual(sentPurchases(), [{ amount: 400, category: "groceries", channel: "in store", used_before: false }]);
  await pass(t, 300_000);
  assert.equal(requests.filter((request) => request.url.endsWith("/health")).length < 25, true);
  assert.equal(sentPurchases().length, 1, "nothing more is sent until the visitor asks");
});

test("a server that holds the request while it starts is waited for", async (t) => {
  answers["/health"] = () => new Promise((resolve) => setTimeout(() => resolve(awake()), 25_000));
  const { session } = open(t);
  await pass(t, 26_000);
  assert.deepEqual([session.getState().server, sentTo("/health").length], ["ready", 1]);
});

test("what's selected when it wakes is what's scored, and an unfinished amount isn't", async (t) => {
  let ready = false;
  answers["/health"] = () => ready ? awake() : down();
  const { session } = open(t);
  session.pickExample(newGas);
  session.scoreSelected();
  await pass(t, 5_000);
  assert.deepEqual(sentPurchases(), [], "nothing is sent before it's awake");
  session.change({ amount: 12 });
  ready = true;
  await pass(t, 4_000);
  assert.deepEqual(sentPurchases().map((sent) => sent.amount), [12]);
  session.change({ amount: null });
  session.retry();
  await pass(t, 1_000);
  assert.deepEqual([session.getState().server, sentPurchases().length], ["ready", 1]);
});

test("a detector that never wakes is given up on after two minutes, and Try again starts over", async (t) => {
  for (const asleep of [down, silent]) {
    answers["/health"] = asleep;
    const session = createTrySession();
    if (asleep === down) t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
    t.after(session.start());
    await pass(t, WAKE_LIMIT_MS - 10_000);
    assert.equal(session.getState().server, "waking");
    await pass(t, 11_000);
    assert.equal(session.getState().server, "unreachable");
    const asked = requests.length;
    await pass(t, 60_000);
    assert.equal(requests.length, asked, "it stops asking");
    answers["/health"] = awake;
    session.retry();
    await pass(t, 1_000);
    assert.equal(session.getState().result.score.alert, true);
  }
});

test("examples score at once; changing the form doesn't, and keeps the earlier result with its purchase", async (t) => {
  const { session } = open(t);
  await pass(t, 0);
  answers["/demo/score"] = () => json(body(HABIT));
  session.pickExample(usualGas);
  await pass(t, 0);
  assert.equal(session.getState().result.score.habitRuleApplied, true);
  session.change({ amount: 700 });
  await pass(t, 5_000);
  assert.equal(sentPurchases().length, 2);
  assert.deepEqual([session.getState().result.purchase.amount, session.getState().selected.amount], [9, 700]);
  answers["/demo/score"] = () => json(body(LOW));
  session.scoreSelected();
  await pass(t, 0);
  assert.deepEqual([sentPurchases()[2].amount, session.getState().result.purchase.amount, session.getState().result.score.alert], [700, 700, false]);
});

test("a slow answer never replaces the one for a purchase picked later", async (t) => {
  const { session } = open(t);
  await pass(t, 0);
  answers["/demo/score"] = (init) => JSON.parse(init.body).used_before ? new Promise((resolve) => setTimeout(() => resolve(json(body(HABIT))), 5_000)) : json(body());
  session.pickExample(usualGas);
  await pass(t, 1_000);
  session.pickExample(newGas);
  await pass(t, 10_000);
  assert.deepEqual([session.getState().result.purchase, session.getState().scoring], [newGas, false]);
});

test("when it's busy, scoring stops for as long as it says, then waits for the visitor", async (t) => {
  const { session } = open(t);
  await pass(t, 0);
  answers["/demo/score"] = () => json({ detail: "Too many requests.", retry_after: 12 }, 429);
  session.pickExample(usualGas);
  await pass(t, 0);
  assert.deepEqual([session.getState().wait, session.getState().result.purchase], [12, FIRST_PURCHASE]);
  await pass(t, 5_000);
  assert.equal(session.getState().wait, 7);
  session.pickExample(newGas);
  await pass(t, 0);
  assert.equal(sentPurchases().length, 2, "nothing is sent while waiting");
  answers["/demo/score"] = () => json(body());
  await pass(t, 10_000);
  assert.deepEqual([session.getState().wait, sentPurchases().length], [0, 2], "it doesn't send again by itself");
  session.scoreSelected();
  await pass(t, 0);
  assert.deepEqual(session.getState().result.purchase, newGas);
});

test("a detector that fell asleep is woken and asked once more; after that it's an error", async (t) => {
  const { session } = open(t);
  await pass(t, 0);
  let calls = 0;
  answers["/demo/score"] = () => ++calls === 1 ? silent() : json(body(HABIT));
  session.pickExample(usualGas);
  await pass(t, SCORE_TIMEOUT_MS + 1_000);
  assert.deepEqual([calls, session.getState().result.purchase, session.getState().failed], [2, usualGas, false]);

  answers["/demo/score"] = () => { calls++; return down(); };
  session.pickExample(newGas);
  await pass(t, 60_000);
  // It had gone back to sleep, so the example's saved result is up, still labeled as saved.
  assert.deepEqual([calls, session.getState().failed, session.getState().scoring, session.getState().result.purchase, session.getState().result.saved], [4, true, false, newGas, true]);
});

test("leaving the page stops everything", async (t) => {
  answers["/health"] = down;
  const { close } = open(t);
  await pass(t, 5_000);
  close();
  const asked = requests.length;
  await pass(t, 60_000);
  assert.equal(requests.length, asked);
});

test("while it's asleep, examples show their saved results at once, then are scored live", async (t) => {
  let ready = false;
  answers["/health"] = () => ready ? awake() : down();
  const { session } = open(t);
  await pass(t, 0);
  assert.deepEqual([session.getState().result.saved, session.getState().result.purchase], [true, FIRST_PURCHASE]);
  session.pickExample(restaurant);
  assert.deepEqual([session.getState().result.saved, session.getState().result.score], [true, savedAnswer(restaurant)]);
  assert.deepEqual(sentPurchases(), []);
  answers["/demo/score"] = () => json(body(LOW));
  ready = true;
  await pass(t, 4_000);
  const { result } = session.getState();
  assert.deepEqual([result.saved, result.purchase, result.score.alert, sentPurchases().length], [false, restaurant, false, 1], "the live answer wins, whatever was saved");
  session.pickExample(usualGas);
  assert.equal(session.getState().result.purchase, restaurant, "awake, nothing saved is shown");
  await pass(t, 0);
  assert.deepEqual([session.getState().result.purchase, session.getState().result.saved], [usualGas, false]);
});

test("a made-up purchase never shows a saved result, even one just like an example", async (t) => {
  answers["/health"] = down;
  const { session } = open(t);
  await pass(t, 0);
  session.change({ amount: 401 });
  assert.equal(session.getState().result, null);
  session.change({ amount: 400 });
  assert.equal(session.getState().result, null);
  await pass(t, WAKE_LIMIT_MS + 1_000);
  assert.deepEqual([session.getState().server, session.getState().result], ["unreachable", null]);
  session.pickExample(newGas);
  assert.deepEqual([session.getState().result.purchase, session.getState().result.saved], [newGas, true], "examples still work when it can't be reached");
  assert.deepEqual(sentPurchases(), []);
});

// A fresh copy of the module, as after loading the site.
let loads = 0;
const freshWake = () => import(`${pathToFileURL(path.join(__dirname, "wake-detector.ts")).href}?load=${++loads}`);

test("waking it early is one plain request each time the site is loaded, and a failure changes nothing", async () => {
  for (const answer of [awake, down, () => json({}, 503)]) {
    requests.length = 0;
    answers["/health"] = answer;
    const { wakeDetector } = await freshWake();
    assert.equal(wakeDetector(), undefined, "nothing to wait for");
    wakeDetector();
    await new Promise((resolve) => setImmediate(resolve));
    wakeDetector();
    assert.deepEqual(requests.map(({ url }) => url), [`${DETECTOR_URL}/health`]);
    const { init } = requests[0];
    assert.deepEqual([init.method, init.body, init.headers, init.credentials, init.referrerPolicy], [undefined, undefined, undefined, "omit", "no-referrer"]);
  }
});

test("a page that wakes it itself isn't doubled by the early one", async () => {
  const { alreadyWaking, wakeDetector } = await freshWake();
  alreadyWaking();
  wakeDetector();
  assert.deepEqual(requests, []);
});
