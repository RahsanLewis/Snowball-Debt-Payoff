const assert = require("node:assert/strict");
const { after, afterEach, before, beforeEach, test } = require("node:test");
const { registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const { randomBytes, randomUUID } = require("node:crypto");
const { createTestDb, dbClientModule } = require("./test-db.cjs");

// Every bank, card, and purchase here is made up. Supabase, Plaid, the detector, and Next's after()
// are faked at their boundaries; the routes, store, and SQL run for real.
let user, testDb;
const fake = { cards: {}, transactions: {}, later: [] };
globalThis.__alertsTest = {
  NextResponse: require("next/server.js").NextResponse,
  after: (work) => { fake.later.push(work); },
  auth: { getClaims: async () => ({ data: user ? { claims: { sub: user } } : null, error: null }) },
  plaid: { itemRemove: async () => {} },
  fetchCards: async (token) => ({ cards: fake.cards[token], fetchedAt: new Date().toISOString() }),
  fetchTransactions: async (token) => fake.transactions[token],
};
const module_ = (source) => `data:text/javascript,const t=globalThis.__alertsTest;${encodeURIComponent(source)}`;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/db/client") return { url: dbClientModule, shortCircuit: true };
    if (specifier === "next/server") return { url: module_("export const NextResponse=t.NextResponse;export const after=(work)=>t.after(work);"), shortCircuit: true };
    if (specifier === "@/lib/supabase/server") return { url: module_("export async function createClient(){return {auth:t.auth}}"), shortCircuit: true };
    if (specifier === "@/lib/plaid") return { url: module_("export const plaid=()=>t.plaid;export const fetchCards=(...a)=>t.fetchCards(...a);export const fetchTransactions=(...a)=>t.fetchTransactions(...a);export const fetchAccess=async()=>({allowed:['transactions'],offered:['transactions']});"), shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(pathToFileURL(path.join(__dirname, "..", specifier.slice(2)) + ".ts").href, context);
    return nextResolve(specifier, context);
  },
});
const connections = require("../app/api/connections/route.ts");
const alertsRoute = require("../app/api/fraud-alerts/route.ts");
const cron = require("../app/api/cron/pace/route.ts");
const store = require("./store.ts");
const { alertCutoff, runAfterResponse } = require("./fraud-alerts.ts");
const { EXPLAIN_TIMEOUT_MS } = require("./fraud-scoring.ts");
hooks.deregister();

const origin = "http://127.0.0.1:3000";
const request = (url, method, body, headers = {}) => new Request(`${origin}${url}`, {
  method, headers: { origin, host: "127.0.0.1:3000", "content-type": "application/json", ...headers }, body: JSON.stringify(body),
});
const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const purchase = (id, extra = {}) => ({
  accountId: "card-1", date: day(0), amount: 950, pending: false, category: null, name: "MADE UP JEWELLER 42", transactionId: id, pendingTransactionId: null,
  authorizedDate: day(1), merchantName: "Made Up Jeweller", paymentChannel: "online", personalFinanceCategory: null, ...extra,
});
const card = (id) => ({ id, name: "Test card", mask: "1234", balance: 500, creditLimit: 1000, currency: "USD", minimumPayment: 25, dueDate: null, aprs: [] });

// The fake detector: flags what flagged() says, and explains with explain(). Records every request.
const detector = {};
const explained = (id) => ({ transaction_id: id, status: "explained", alert_text: `Explained ${id}.`, reasons: ["A private fact."], written_by: "llm" });
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
const real = { fetch: globalThis.fetch, info: console.info, timeout: AbortSignal.timeout };
let logged;
beforeEach(async () => {
  Object.assign(detector, { scores: [], explains: [], flagged: (sent) => sent.amount >= 900, explain: (ids) => answer({ explanations: ids.map(explained) }) });
  fake.later = []; logged = [];
  process.env.FRAUD_API_URL = "https://fraud.test"; process.env.FRAUD_API_KEY = "made-up-key";
  console.info = (...args) => logged.push(args.join(" "));
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.endsWith("/explain")) { detector.explains.push({ url, init, body }); return detector.explain(body.transaction_ids, init); }
    detector.scores.push(body);
    if (detector.down) throw new TypeError("fetch failed");
    return answer({ purchases: body.transactions.map((sent) => ({ transaction_id: sent.transaction_id, score: 0.5, alert: detector.flagged(sent) })), skipped: [] });
  };
  user = randomUUID();
  await testDb.addUser(user);
});
afterEach(() => {
  globalThis.fetch = real.fetch; console.info = real.info; AbortSignal.timeout = real.timeout; delete detector.down;
  for (const name of ["FRAUD_API_URL", "FRAUD_API_KEY", "FRAUD_DEMO_ALERTS", "CRON_SECRET"]) delete process.env[name];
});
before(async () => {
  process.env.APP_ORIGIN = origin; process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  testDb = await createTestDb();
  // The scheduled check reads the sign-in email, which Supabase's own table has.
  await testDb.client.exec("alter table auth.users add column if not exists email text");
});
after(async () => { await testDb.close(); delete globalThis.__alertsTest; });

// One made-up bank with one card, whose transactions a test sets.
async function bank(transactions, { owner = user, cardId = "card-1", daysAgo = 0 } = {}) {
  const id = `item-${randomUUID()}`, token = `access-${id}`;
  await store.addConnection(owner, { id, institution: "Test Bank", accessToken: token });
  if (daysAgo) await testDb.client.query("update plaid_items set created_at = now() - make_interval(days => $2) where plaid_item_id = $1", [id, daysAgo]);
  fake.cards[token] = [card(cardId)]; fake.transactions[token] = transactions;
  return { id, set: (next) => { fake.transactions[token] = next; } };
}
const refresh = async () => { const response = await connections.POST(request("/api/connections", "POST", {})); assert.equal(response.status, 200); return response.json(); };
const runLater = async () => { for (const work of fake.later.splice(0)) await work(); };
const refreshAndExplain = async () => { await refresh(); await runLater(); };
const view = async () => { const response = await alertsRoute.GET(); assert.equal(response.status, 200); return (await response.json()).alerts; };
const change = (body, headers) => alertsRoute.POST(request("/api/fraud-alerts", "POST", body, headers));
const rows = async () => (await testDb.client.query("select * from fraud_alerts where user_id = $1", [user])).rows;
// Moves every try and alert this many minutes into the past.
const pass = (minutes) => testDb.client.query("update fraud_alerts set last_tried_at = last_tried_at - make_interval(mins => $2), created_at = created_at - make_interval(mins => $2) where user_id = $1", [user, minutes]);

test("a flagged purchase is saved once and explained once, however often it's refreshed", async () => {
  await bank([purchase("t1"), purchase("t2", { amount: 12 })]);
  await refresh();
  assert.equal(detector.explains.length, 0, "the refresh answers before anything is explained");
  assert.equal((await view())[0].explanationState, "working");
  await runLater();
  const [{ url, init, body }] = detector.explains;
  assert.equal(url, "https://fraud.test/explain");
  assert.equal(init.headers["x-api-key"], "made-up-key");
  assert.equal(init.redirect, "error");
  assert.deepEqual(body.transaction_ids, ["t1"]);
  assert.deepEqual(body.transactions, detector.scores[0].transactions, "the same full history as scoring");
  await pass(600);
  await refreshAndExplain();
  assert.equal(detector.explains.length, 1);
  const alerts = await view();
  assert.equal(alerts.length, 1);
  const { id, connectionId, ...shown } = alerts[0];
  assert.deepEqual(shown, { cardId: "card-1", merchant: "Made Up Jeweller", day: day(1), amountCents: 95000, postedAmountCents: null, explanationState: "explained", explanation: "Explained t1.", answer: null, done: false });
});

test("only what an alert needs is saved, and logs have counts only", async () => {
  await bank([purchase("t1")]);
  await refreshAndExplain();
  const [row] = await rows();
  assert.deepEqual(Object.keys(row).sort(), ["amount_cents", "answer", "card_id", "created_at", "day", "done", "explanation", "explanation_status", "explanation_tries", "id", "last_tried_at", "merchant", "plaid_item_id", "posted_amount_cents", "transaction_id", "user_id"]);
  assert.doesNotMatch(JSON.stringify(row), /private fact|llm|0\.5|MADE UP JEWELLER 42/);
  assert.deepEqual(logged, ["fraud scoring: 1 scored, 0 skipped, 1 alerts", "fraud explanations: 1 of 1 saved"]);
});

test("a pending charge that posts under a new id keeps its alert, explanation, and answer", async () => {
  const mine = await bank([purchase("pending-1", { pending: true, amount: 900 })]);
  await refreshAndExplain();
  const [{ id }] = await view();
  assert.equal((await change({ id, answer: "not_recognized" })).status, 200);
  mine.set([purchase("posted-1", { pendingTransactionId: "pending-1", amount: 948.5 })]);
  await pass(600);
  await refreshAndExplain();
  await refreshAndExplain();
  const alerts = await view();
  assert.equal(alerts.length, 1, "no second alert");
  assert.deepEqual([alerts[0].id, alerts[0].amountCents, alerts[0].postedAmountCents, alerts[0].explanation, alerts[0].answer], [id, 90000, 94850, "Explained pending-1.", "not_recognized"]);
  assert.equal(detector.explains.length, 1, "not explained again");
  assert.equal((await rows())[0].transaction_id, "posted-1");
});

test("an alert stays when the posted charge isn't flagged, with no posted amount when it's the same", async () => {
  const mine = await bank([purchase("pending-1", { pending: true })]);
  await refreshAndExplain();
  detector.flagged = () => false;
  mine.set([purchase("posted-1", { pendingTransactionId: "pending-1" })]);
  await refreshAndExplain();
  assert.deepEqual((await view()).map((alert) => [alert.amountCents, alert.postedAmountCents]), [[95000, null]]);
});

test("a charge that posts while its explanation is running is explained at a later refresh", async () => {
  const mine = await bank([purchase("pending-1", { pending: true })]);
  await refresh();
  const older = fake.later.splice(0);
  mine.set([purchase("posted-1", { pendingTransactionId: "pending-1" })]);
  detector.down = true; await refresh(); delete detector.down;
  assert.equal((await rows())[0].transaction_id, "pending-1", "nothing changes while the detector is down");
  // The next refresh moves the alert before the first one's explanation work starts.
  await refresh(); fake.later = [];
  detector.explain = (ids) => answer({ explanations: ids.map((id) => ({ transaction_id: id, status: "not_found" })) });
  for (const work of older) await work();
  assert.equal((await rows())[0].explanation_status, "waiting");
  detector.explain = (ids) => answer({ explanations: ids.map(explained) });
  await pass(61); await refreshAndExplain();
  assert.equal((await view())[0].explanation, "Explained posted-1.");
});

test("purchases older than the cutoff never become alerts", async () => {
  await bank([purchase("new", { authorizedDate: day(7) }), purchase("old", { authorizedDate: day(8) }), purchase("older", { date: day(400), authorizedDate: null })]);
  await refreshAndExplain();
  assert.deepEqual((await rows()).map((row) => row.transaction_id), ["new"]);
  assert.deepEqual(detector.explains.map(({ body }) => body.transaction_ids), [["new"]]);
});

test("a bank connected long ago uses the 30-day limit, and each bank has its own cutoff", async () => {
  await bank([purchase("in", { authorizedDate: day(30) }), purchase("out", { authorizedDate: day(31) })], { daysAgo: 200 });
  await bank([purchase("other", { accountId: "card-2", authorizedDate: day(20) })], { cardId: "card-2" });
  await refresh();
  assert.deepEqual((await rows()).map((row) => row.transaction_id), ["in"]);
  const now = new Date("2026-06-30T12:00:00Z");
  assert.equal(alertCutoff(new Date("2026-06-28T23:00:00Z"), now), "2026-06-21");
  assert.equal(alertCutoff(new Date("2025-01-01T00:00:00Z"), now), "2026-05-31");
});

test("the account lock is free while an explanation runs, and overlapping work doesn't repeat it", async () => {
  await bank([purchase("t1")]);
  await refresh(); await refresh();
  assert.equal(fake.later.length, 2);
  let finish;
  detector.explain = (ids) => new Promise((resolve) => { finish = () => resolve(answer({ explanations: ids.map(explained) })); });
  const running = fake.later.splice(0).map((work) => work());
  while (!finish) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(await store.withAccountLock(user, async () => "free"), "free");
  await refresh();
  assert.equal(fake.later.length, 0, "a refresh during the try starts no other");
  finish(); await Promise.all(running);
  assert.equal(detector.explains.length, 1);
  assert.equal((await view())[0].explanationState, "explained");
});

test("a failed explanation leaves the alert and is tried 3 times, at least an hour apart", async () => {
  await bank([purchase("t1")]);
  detector.explain = () => answer({ detail: "Explaining failed." }, 500);
  await refreshAndExplain(); await refreshAndExplain();
  assert.equal(detector.explains.length, 1, "refreshing again at once doesn't use a try");
  await pass(59); await refreshAndExplain();
  assert.equal(detector.explains.length, 1);
  await pass(2);
  assert.equal((await view())[0].explanationState, "later");
  for (let i = 0; i < 4; i++) { await refreshAndExplain(); await pass(61); }
  assert.equal(detector.explains.length, 3);
  const [alert] = await view();
  assert.deepEqual([alert.explanationState, alert.explanation], ["unavailable", null]);
  assert.ok(logged.includes("fraud explanations: none (status 500)"));
});

test("a slow, unreachable, or unreadable answer is retried and later succeeds", async () => {
  const limits = [];
  AbortSignal.timeout = (ms) => { limits.push(ms); return real.timeout.call(AbortSignal, ms === EXPLAIN_TIMEOUT_MS ? 20 : ms); };
  const hang = (_, init) => new Promise((_, reject) => {
    const alive = setTimeout(() => reject(new Error("never cut off")), 2000);
    init.signal.addEventListener("abort", () => { clearTimeout(alive); reject(init.signal.reason); });
  });
  const bad = [
    [hang, "fraud explanations: none (timeout)"],
    [async () => { throw new TypeError("fetch failed"); }, "fraud explanations: none (unreachable)"],
    [async () => new Response("<html>"), "fraud explanations: none (bad response)"],
    [async () => answer({}), "fraud explanations: none (bad response)"],
    [async () => answer({ explanations: [{ transaction_id: "t1", status: "explained", alert_text: " " }, null, explained("someone-else")] }), "fraud explanations: 0 of 1 saved"],
    [async () => answer({ explanations: [{ transaction_id: "t1", status: "explained", alert_text: "x".repeat(2001) }] }), "fraud explanations: 0 of 1 saved"],
  ];
  for (const [respond, line] of bad) {
    user = randomUUID(); await testDb.addUser(user);
    await bank([purchase("t1")]);
    detector.explain = respond;
    await refreshAndExplain();
    assert.equal(logged.at(-1), line);
    assert.equal((await rows())[0].explanation_status, "waiting", line);
    detector.explain = (ids) => answer({ explanations: ids.map(explained) });
    await pass(61); await refreshAndExplain();
    assert.equal((await view())[0].explanation, "Explained t1.", line);
  }
  assert.ok(EXPLAIN_TIMEOUT_MS > 30_000 && limits.includes(EXPLAIN_TIMEOUT_MS));
});

test("an alert the detector no longer sees as one is kept and not asked about again", async () => {
  await bank([purchase("t1")]);
  detector.explain = (ids) => answer({ explanations: ids.map((id) => ({ transaction_id: id, status: "not_an_alert", alert_text: null, reasons: [], written_by: null })) });
  await refreshAndExplain(); await pass(61); await refreshAndExplain();
  assert.equal(detector.explains.length, 1);
  assert.equal((await view())[0].explanationState, "unavailable");
});

test("more than 5 alerts are explained in requests of at most 5, stopping when one fails", async () => {
  await bank(Array.from({ length: 12 }, (_, index) => purchase(`t${index}`)));
  let calls = 0;
  detector.explain = (ids) => ++calls === 2 ? answer({}, 503) : answer({ explanations: ids.map(explained) });
  await refreshAndExplain();
  assert.deepEqual(detector.explains.map(({ body }) => body.transaction_ids.length), [5, 5]);
  assert.deepEqual((await rows()).map((row) => row.explanation_tries).sort(), [0, 0, ...Array(10).fill(1)], "alerts not asked about keep their tries");
  await pass(61); await refreshAndExplain();
  assert.deepEqual(detector.explains.map(({ body }) => body.transaction_ids.length), [5, 5, 5, 2]);
  assert.ok((await view()).every((alert) => alert.explanationState === "explained"));
});

test("a refresh succeeds and uses no tries when the detector is off, down, or alerts can't be saved", async () => {
  await bank([purchase("t1")]);
  detector.down = true;
  assert.equal((await refresh()).connections[0].error, null);
  assert.deepEqual([await rows(), fake.later.length], [[], 0]);
  delete detector.down;
  await testDb.client.exec("alter table fraud_alerts rename to fraud_alerts_away");
  try { assert.equal((await refresh()).connections[0].error, null); }
  finally { await testDb.client.exec("alter table fraud_alerts_away rename to fraud_alerts"); }
  delete process.env.FRAUD_API_URL; delete process.env.FRAUD_API_KEY;
  assert.equal((await refresh()).refreshed, true);
  assert.equal(fake.later.length, 0);
});

test("explanation work that can't be scheduled doesn't fail its caller", (t) => {
  const { after: original } = globalThis.__alertsTest;
  t.after(() => { globalThis.__alertsTest.after = original; });
  globalThis.__alertsTest.after = () => { throw new Error("outside a request"); };
  runAfterResponse(async () => {});
  runAfterResponse(null);
});

test("disconnecting a bank deletes its alerts, even while one is being explained", async () => {
  const gone = await bank([purchase("t1")]);
  await bank([purchase("t2", { accountId: "card-2" })], { cardId: "card-2" });
  await refresh();
  assert.equal((await connections.DELETE(request("/api/connections", "DELETE", { id: gone.id }))).status, 200);
  await runLater();
  assert.deepEqual((await rows()).map((row) => row.transaction_id), ["t2"]);
});

test("the table has row-level security, and nobody else can see or answer an alert", async () => {
  const [{ relrowsecurity }] = (await testDb.client.query("select relrowsecurity from pg_class where relname = 'fraud_alerts'")).rows;
  assert.equal(relrowsecurity, true);
  await bank([purchase("t1")]);
  await refreshAndExplain();
  const owner = user, [{ id }] = await view();
  user = randomUUID(); await testDb.addUser(user);
  assert.deepEqual(await view(), []);
  assert.equal((await change({ id, answer: "recognized" })).status, 404);
  // The same transaction id under another person is a different alert.
  await bank([purchase("t1")]); await refresh();
  assert.equal((await view()).length, 1);
  user = null;
  assert.equal((await alertsRoute.GET()).status, 401);
  assert.equal((await change({ id, answer: "recognized" })).status, 401);
  user = owner;
  assert.equal((await view())[0].answer, null);
});

test("an answer is saved, can be changed, and Done applies only to a purchase that isn't recognized", async () => {
  await bank([purchase("t1")]);
  await refreshAndExplain();
  const [{ id }] = await view();
  const after = async (body) => { const response = await change(body); assert.equal(response.status, 200); const [alert] = (await response.json()).alerts; return [alert.answer, alert.done]; };
  assert.equal((await change({ id, done: true })).status, 404, "nothing to be done with yet");
  assert.deepEqual(await after({ id, answer: "not_recognized" }), ["not_recognized", false]);
  assert.deepEqual(await after({ id, done: true }), ["not_recognized", true]);
  assert.deepEqual(await after({ id, answer: "recognized" }), ["recognized", false]);
  assert.equal((await change({ id, done: true })).status, 404);
  assert.deepEqual(await after({ id, answer: "not_recognized" }), ["not_recognized", false], "changing back shows the steps again");
  await refreshAndExplain();
  assert.equal((await view())[0].answer, "not_recognized", "a refresh keeps the answer");
});

test("invalid answers and requests from other sites are refused", async () => {
  await bank([purchase("t1")]);
  await refreshAndExplain();
  const [{ id }] = await view();
  for (const body of [{ id }, { id, answer: "fraud" }, { id, answer: null }, { id, done: false }, { id, answer: "recognized", done: true }, { answer: "recognized", other: 1, id }]) {
    assert.equal((await change(body)).status, 400, JSON.stringify(body));
  }
  for (const wrong of [randomUUID(), "x' or 1=1", "example-1", 7]) assert.equal((await change({ id: wrong, answer: "recognized" })).status, 404, String(wrong));
  assert.equal((await change({ id, answer: "recognized" }, { origin: "https://evil.test" })).status, 403);
  assert.equal((await view())[0].answer, null);
});

test("the scheduled pace check also saves alerts, and explains them after answering", async () => {
  await bank([purchase("t1")]);
  await testDb.client.query("update plaid_items set refresh_attempted_at = '2020-01-01' where user_id = $1", [user]);
  await store.savePayoffPlan(user, { version: 4, sourceFingerprint: "another set of cards" });
  process.env.CRON_SECRET = randomBytes(32).toString("base64url");
  const response = await cron.POST(new Request(`${origin}/api/cron/pace`, { method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }));
  assert.equal((await response.json()).refreshed, 1);
  assert.equal(detector.explains.length, 0);
  await runLater();
  assert.equal((await view())[0].explanation, "Explained t1.");
});

test("the dev-only demo shows labeled examples that can be answered and are never saved or sent", async (t) => {
  const mode = process.env.NODE_ENV;
  t.after(() => { if (mode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = mode; });
  assert.deepEqual(await view(), [], "off by default");
  process.env.FRAUD_DEMO_ALERTS = "true"; process.env.NODE_ENV = "production";
  assert.deepEqual(await view(), [], "ignored in a production build");
  assert.equal((await change({ id: "example-1", answer: "recognized" })).status, 404);
  process.env.NODE_ENV = "development"; process.env.FRAUD_DEMO_ALERTS = "1";
  assert.deepEqual(await view(), []);
  process.env.FRAUD_DEMO_ALERTS = "true";
  const alerts = await view();
  assert.deepEqual(alerts.map((alert) => [alert.example, alert.explanationState]), [[true, "explained"], [true, "working"], [true, "unavailable"]]);
  assert.equal((await change({ id: "example-1", done: true })).status, 404);
  for (const body of [{ answer: "not_recognized" }, { done: true }]) assert.equal((await change({ id: "example-1", ...body })).status, 200);
  assert.deepEqual((({ answer, done }) => [answer, done])((await view())[0]), ["not_recognized", true]);
  assert.deepEqual(await rows(), []);
  assert.equal(detector.scores.length + detector.explains.length, 0);
  user = randomUUID(); await testDb.addUser(user);
  assert.equal((await view())[0].answer, null, "each person's answers are their own");
});
