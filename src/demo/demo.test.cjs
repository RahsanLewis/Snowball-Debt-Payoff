const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createHash } = require("node:crypto");
const { registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const path = require("node:path");

// Any request while the demo runs is recorded and fails.
const requests = [];
const realFetch = globalThis.fetch;
before(() => { globalThis.fetch = async (url) => { requests.push(String(url)); throw new Error("The demo made a request."); }; });
after(() => { globalThis.fetch = realFetch; });

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!specifier.startsWith("@/")) return nextResolve(specifier, context);
    const file = path.join(__dirname, "..", specifier.slice(2));
    return nextResolve(pathToFileURL(path.extname(file) ? file : `${file}.ts`).href, context);
  },
});
const { demoAccounts, demoNow } = require("./accounts.ts");
const { clearDemoChanges, createDemo, DEMO_STORAGE_KEY } = require("./demo.ts");
const { demoLedger, FLAGGED_ID, ORDINARY_ID } = require("./ledger.ts");
const { DEMO_DAY, FLAGGED, FLAGGED_TEXT, LEFT_ALONE } = require("./results.ts");
const { catchUpPayment, payoffModel, reviewedFigures } = require("../lib/payoff-plan.ts");
const { paceView } = require("../lib/pace.ts");
const saved = require("./saved-alerts.json");
hooks.deregister();

const sha256 = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
// A browser's storage, already holding a signed-in person's own choices.
const REAL = { "snowball.cardSort": "apr", "snowball.balanceChange": "{\"unit\":\"amount\"}", "snowball.linkSession": "theirs" };
function storage() {
  const items = new Map(Object.entries(REAL));
  return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value); }, removeItem: (key) => { items.delete(key); } };
}
const realItems = (store) => Object.fromEntries(Object.keys(REAL).map((key) => [key, store.items.get(key)]));
const save = async (demo, monthlyBudgetCents) =>
  demo.source.savePlan({ monthlyBudgetCents, reviewed: reviewedFigures(payoffModel(demo.connections(), demo.source.now()).estimate(monthlyBudgetCents)) });

test("the saved results are the detector's answers about exactly the purchases in the demo, and weren't edited", () => {
  const { savedSha256, ...rest } = saved;
  assert.equal(savedSha256, sha256(rest), "run scripts/save-demo-alerts.mjs instead of editing saved-alerts.json");
  const sent = demoLedger(saved.day).transactions.map((item) => ({
    transaction_id: item.transactionId, account_id: item.accountId, amount: item.amount, date: item.date, authorized_date: item.authorizedDate,
    name: item.name, merchant_name: item.merchantName, payment_channel: item.paymentChannel,
    personal_finance_category: { primary: item.personalFinanceCategory.primary, detailed: item.personalFinanceCategory.detailed, confidence_level: item.personalFinanceCategory.confidenceLevel },
    pending: item.pending, pending_transaction_id: item.pendingTransactionId }));
  assert.equal(sha256(sent), saved.sentSha256, "the demo's purchases changed since the detector saw them: run scripts/save-demo-alerts.mjs again");
  assert.equal(saved.explanation.written_by, "llm");
});

test("one purchase was flagged and an ordinary one was left alone on its score", () => {
  assert.equal(saved.alerts, 1);
  assert.deepEqual([saved.flagged.transaction_id, saved.flagged.alert], [FLAGGED_ID, true]);
  assert.deepEqual([saved.ordinary.transaction_id, saved.ordinary.alert, saved.ordinary.habit_rule_applied, saved.ordinary.not_enough_history], [ORDINARY_ID, false, false, false]);
  assert.ok(LEFT_ALONE.score < FLAGGED.score);
});

test("the alert text's date and amount are the purchase's, and the demo's day is right after it", () => {
  const written = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${FLAGGED.day}T00:00:00Z`));
  assert.ok(FLAGGED_TEXT.includes(written), written);
  assert.ok(FLAGGED_TEXT.includes("$1,150.00"));
  assert.equal(FLAGGED.amountCents, 115_000);
  assert.equal(Date.parse(DEMO_DAY) - Date.parse(FLAGGED.day), 86_400_000);
});

test("the demo's day never moves, whatever the real date and time zone", async (t) => {
  const accounts = await demoAccounts(DEMO_DAY);
  const first = createDemo(accounts, null);
  const before = { now: first.source.now().toISOString(), connections: first.connections(), pace: await first.source.loadPace() };
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2031-05-05T05:05:05Z") });
  const later = createDemo(await demoAccounts(DEMO_DAY), null);
  assert.deepEqual({ now: later.source.now().toISOString(), connections: later.connections(), pace: await later.source.loadPace() }, before);
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  for (const name of ["Pacific/Kiritimati", "Pacific/Auckland", "UTC", "America/New_York", "Pacific/Honolulu", "Pacific/Pago_Pago"]) {
    process.env.TZ = name;
    const now = demoNow(DEMO_DAY);
    assert.deepEqual([now.getDate(), now.getUTCDate()], [Number(DEMO_DAY.slice(8)), Number(DEMO_DAY.slice(8))], name);
  }
});

test("on any day the results are saved, the made-up person was on pace, then slipped, with a card paid off", async () => {
  for (let index = 0; index < 60; index++) {
    // Every 7th day covers each day of the month and the short month.
    const day = new Date(Date.UTC(2026, 11, 27 + index * 7)).toISOString().slice(0, 10);
    const { connections, history, plan } = await demoAccounts(day);
    const pace = paceView(plan, false, connections, history, day);
    assert.deepEqual(pace.months.map((month) => month.status), ["on_pace", "on_pace", "on_pace", "on_pace", "behind"], day);
    assert.ok(pace.milestones.some((milestone) => milestone.kind === "card" && milestone.cardName === "Travel Points"), day);
    const catchUp = catchUpPayment(payoffModel(connections, demoNow(day)), plan.estimatedPayoffMonth);
    assert.ok(catchUp.reachable && catchUp.cents > plan.monthlyBudgetCents, day);
    const store = connections.flatMap((connection) => connection.cards).find((card) => card.name === "Home Store Card");
    assert.ok(store.aprs.length === 0 && Math.abs(store.derivedApr.percentage - 27.99) <= 0.03, day);
  }
});

test("everything a visitor can do works without a request, stays in the demo's own storage, and resets", async () => {
  const accounts = await demoAccounts(DEMO_DAY), store = storage();
  const demo = createDemo(accounts, store), start = JSON.stringify([demo.connections(), demo.alerts(), await demo.source.loadPlan(), await demo.source.loadPace()]);
  assert.equal(demo.connections().flatMap((connection) => connection.cards).length, 4);
  assert.ok(demo.history(demo.connections()).series.total.points.length > 300);

  const [alert] = demo.alerts();
  assert.deepEqual([alert.explanation, alert.answer], [FLAGGED_TEXT, null]);
  assert.equal(demo.answer(alert.id, { done: true }), false, "there are no steps to finish before an answer");
  assert.equal(demo.answer("someone-elses-alert", { answer: "recognized" }), false);
  assert.ok(demo.answer(alert.id, { answer: "not_recognized" }) && demo.answer(alert.id, { done: true }));
  assert.deepEqual([demo.alerts()[0].answer, demo.alerts()[0].done], ["not_recognized", true]);

  const view = await save(demo, 80_000);
  assert.deepEqual([view.plan.monthlyBudgetCents, view.stale], [80_000, false]);
  assert.deepEqual(view.plan.journey, accounts.plan.journey, "saving again keeps the journey, as in the real app");
  await assert.rejects(save(demo, 100), /within the range/);
  assert.deepEqual(await demo.source.loadStatements("demo-imaginary", "demo-store"), []);

  demo.disconnect("demo-imaginary");
  assert.equal((await demo.source.loadPlan()).stale, true);
  assert.equal((await demo.source.loadPace()).state, "paused");
  assert.equal(createDemo(accounts, store).connections().length, 2, "changes are still there on the next visit");
  demo.disconnect("demo-pretend-national");
  assert.deepEqual(demo.alerts(), [], "a bank's alerts go with it");

  assert.deepEqual([...store.items.keys()].filter((key) => !(key in REAL)), [DEMO_STORAGE_KEY]);
  store.setItem("snowball.demo.cardSort", "due"); store.setItem("snowball.demo.balanceChange", "{}");
  clearDemoChanges(store);
  assert.deepEqual([...store.items.keys()], Object.keys(REAL), "a reset removes everything of the demo's and nothing else");
  const again = createDemo(accounts, store);
  assert.equal(JSON.stringify([again.connections(), again.alerts(), await again.source.loadPlan(), await again.source.loadPace()]), start);
  assert.deepEqual(realItems(store), REAL, "a signed-in person's own choices are untouched");
  assert.deepEqual(requests, []);
});

test("changes that are unreadable, or from earlier results, are ignored, and blocked storage still works", async () => {
  const accounts = await demoAccounts(DEMO_DAY);
  for (const raw of ["not json", "null", "{}", JSON.stringify({ version: "older", removed: ["demo-imaginary"], plan: null, answers: {} }),
    JSON.stringify({ version: saved.savedSha256, removed: ["demo-imaginary"], plan: { version: 4 }, answers: {} })]) {
    const store = storage(); store.setItem(DEMO_STORAGE_KEY, raw);
    assert.equal(createDemo(accounts, store).connections().length, 3, raw);
  }
  const blocked = () => { throw new Error("blocked"); };
  for (const store of [null, { getItem: blocked, setItem: blocked, removeItem: blocked }]) {
    const demo = createDemo(accounts, store);
    demo.disconnect("demo-imaginary");
    assert.equal(demo.connections().length, 2);
    clearDemoChanges(store);
  }
});

test("links stay inside the demo", () => {
  const { path: to } = createDemo({ today: DEMO_DAY, connections: [], history: [], plan: null }, null).source;
  assert.deepEqual(["/", "/plan", "/cards/demo-store", "/about#pace"].map(to), ["/demo", "/demo/plan", "/demo/cards/demo-store", "/demo/about#pace"]);
});
