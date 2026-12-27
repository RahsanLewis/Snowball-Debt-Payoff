const assert = require("node:assert/strict");
const { afterEach, beforeEach, test } = require("node:test");
const { MAX_TRANSACTIONS, SCORING_TIMEOUT_MS, scoreTransactions, scoringLogLine } = require("./fraud-scoring.ts");
const { alertDetailsLine, alertLine, alertsPrintable, printAlerts } = require("./fraud-scoring.ts");
const { toCardTransaction } = require("./plaid.ts");

// Every transaction here is made up. fetch is faked, so nothing leaves this process.
const realFetch = globalThis.fetch;
const realConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };
beforeEach(() => { process.env.FRAUD_API_URL = "https://fraud.test"; process.env.FRAUD_API_KEY = "made-up-key"; });
afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(console, realConsole);
  delete process.env.FRAUD_API_URL; delete process.env.FRAUD_API_KEY;
});

function fakeFetch(respond) {
  const calls = [];
  globalThis.fetch = (url, init) => { calls.push({ url, init }); return respond(init); };
  return calls;
}
const reply = (status, body) => Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
const hang = (init) => new Promise((_, reject) => { init.signal.addEventListener("abort", () => reject(init.signal.reason)); });

// A made-up transaction as Plaid's transactions/get returns it.
const fromPlaid = (extra = {}) => ({
  transaction_id: "txn-1", account_id: "card-1", amount: 42.5, date: "2026-03-02", authorized_date: "2026-03-01",
  name: "CORNER SHOP 123", merchant_name: "Corner Shop", payment_channel: "in store", pending: false, pending_transaction_id: "txn-0",
  personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_GROCERIES", confidence_level: "HIGH" },
  iso_currency_code: "USD", location: { city: "Springfield" }, ...extra,
});
const purchase = (extra = {}) => toCardTransaction(fromPlaid(extra));
const answer = { purchases: [{ transaction_id: "txn-1", score: 0.01, alert: false }, { transaction_id: "txn-2", score: 0.97, alert: true }], skipped: [{ transaction_id: "txn-3", reason: "rent" }] };

test("a Plaid transaction keeps the fields the detector reads, and the six that APRs and balances use are unchanged", () => {
  assert.deepEqual(purchase(), {
    accountId: "card-1", date: "2026-03-02", amount: 42.5, pending: false, category: "FOOD_AND_DRINK_GROCERIES", name: "CORNER SHOP 123",
    transactionId: "txn-1", pendingTransactionId: "txn-0", authorizedDate: "2026-03-01", merchantName: "Corner Shop", paymentChannel: "in store",
    personalFinanceCategory: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_GROCERIES", confidenceLevel: "HIGH" },
  });
});

test("a Plaid transaction with missing optional fields maps them to null", () => {
  const bare = toCardTransaction({ transaction_id: "txn-9", account_id: "card-1", amount: -20, date: "2026-03-05", name: "PAYMENT", pending: true });
  assert.deepEqual(bare, {
    accountId: "card-1", date: "2026-03-05", amount: -20, pending: true, category: null, name: "PAYMENT",
    transactionId: "txn-9", pendingTransactionId: null, authorizedDate: null, merchantName: null, paymentChannel: undefined ?? null, personalFinanceCategory: null,
  });
  assert.deepEqual(purchase({ personal_finance_category: { primary: "TRAVEL", detailed: "TRAVEL_FLIGHTS" } }).personalFinanceCategory,
    { primary: "TRAVEL", detailed: "TRAVEL_FLIGHTS", confidenceLevel: null });
});

test("the history goes to POST /score under Plaid's field names, with the key in the X-API-Key header", async () => {
  process.env.FRAUD_API_URL = "https://fraud.test/";
  const calls = fakeFetch(() => reply(200, answer));
  const outcome = await scoreTransactions([purchase(), purchase({ transaction_id: "txn-2", pending_transaction_id: null, personal_finance_category: null })], ["card-1"]);
  assert.deepEqual(outcome, { ok: true, scored: 2, skipped: 1, alerts: 1 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://fraud.test/score");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["x-api-key"], "made-up-key");
  assert.equal(calls[0].init.headers["content-type"], "application/json");
  assert.equal(calls[0].init.redirect, "error", "the key is never forwarded to another address");
  assert.deepEqual(JSON.parse(calls[0].init.body), { transactions: [
    { transaction_id: "txn-1", account_id: "card-1", amount: 42.5, date: "2026-03-02", authorized_date: "2026-03-01", name: "CORNER SHOP 123",
      merchant_name: "Corner Shop", payment_channel: "in store", pending: false, pending_transaction_id: "txn-0",
      personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_GROCERIES", confidence_level: "HIGH" } },
    { transaction_id: "txn-2", account_id: "card-1", amount: 42.5, date: "2026-03-02", authorized_date: "2026-03-01", name: "CORNER SHOP 123",
      merchant_name: "Corner Shop", payment_channel: "in store", pending: false, pending_transaction_id: null, personal_finance_category: null },
  ] });
});

test("only transactions on the person's credit cards are sent, never checking or savings", async () => {
  const calls = fakeFetch(() => reply(200, { purchases: [], skipped: [] }));
  await scoreTransactions([
    purchase(), purchase({ transaction_id: "txn-2", account_id: "card-2" }),
    purchase({ transaction_id: "txn-3", account_id: "checking-1" }), purchase({ transaction_id: "txn-4", account_id: "savings-1" }),
  ], ["card-1", "card-2"]);
  assert.deepEqual(JSON.parse(calls[0].init.body).transactions.map((sent) => sent.account_id), ["card-1", "card-2"]);

  const none = fakeFetch(() => reply(200, answer));
  assert.deepEqual(await scoreTransactions([purchase({ account_id: "checking-1" })], ["card-1"]), { ok: false, reason: "no transactions" });
  assert.deepEqual(await scoreTransactions([purchase()], []), { ok: false, reason: "no transactions" });
  assert.equal(none.length, 0, "nothing is sent when no transaction belongs to a credit card");
});

test("a transaction is sent once, and one without an id isn't sent", async () => {
  const calls = fakeFetch(() => reply(200, { purchases: [], skipped: [] }));
  await scoreTransactions([purchase(), purchase(), { accountId: "card-1", date: "2026-03-02", amount: 5, pending: false, category: null, name: "No id" }], ["card-1"]);
  assert.deepEqual(JSON.parse(calls[0].init.body).transactions.map((sent) => sent.transaction_id), ["txn-1"]);
});

test("without both settings nothing is sent", async () => {
  const calls = fakeFetch(() => reply(200, answer));
  delete process.env.FRAUD_API_KEY;
  assert.deepEqual(await scoreTransactions([purchase()], ["card-1"]), { ok: false, reason: "not configured" });
  process.env.FRAUD_API_KEY = "made-up-key"; process.env.FRAUD_API_URL = "  ";
  assert.deepEqual(await scoreTransactions([purchase()], ["card-1"]), { ok: false, reason: "not configured" });
  process.env.FRAUD_API_URL = "not a url";
  assert.deepEqual(await scoreTransactions([purchase()], ["card-1"]), { ok: false, reason: "not configured" });
  delete process.env.FRAUD_API_URL; delete process.env.FRAUD_API_KEY;
  assert.deepEqual(await scoreTransactions([purchase()], ["card-1"]), { ok: false, reason: "off" });
  assert.equal(calls.length, 0);
});

test("transactions only leave over HTTPS, except to a detector on this machine", async () => {
  const calls = fakeFetch(() => reply(200, answer));
  for (const url of ["http://fraud.test", "http://192.168.1.20:8000", "ftp://fraud.test", "http://localhost.fraud.test"]) {
    process.env.FRAUD_API_URL = url;
    assert.deepEqual(await scoreTransactions([purchase()], ["card-1"]), { ok: false, reason: "url is not https" }, url);
  }
  assert.equal(calls.length, 0);
  for (const url of ["http://localhost:8000", "http://127.0.0.1:8000", "http://[::1]:8000", "https://fraud.test/api"]) {
    process.env.FRAUD_API_URL = url;
    assert.equal((await scoreTransactions([purchase()], ["card-1"])).ok, true, url);
  }
  assert.deepEqual(calls.map((call) => call.url), ["http://localhost:8000/score", "http://127.0.0.1:8000/score", "http://[::1]:8000/score", "https://fraud.test/api/score"]);
});

test("a detector that never answers is given up on after the time limit", async () => {
  assert.equal(SCORING_TIMEOUT_MS, 10_000);
  fakeFetch(hang);
  const started = Date.now();
  assert.deepEqual(await scoreTransactions([purchase()], ["card-1"], 30), { ok: false, reason: "timeout" });
  assert.ok(Date.now() - started < 2000);
});

test("a detector that is down or answers badly gives a reason and never throws", async () => {
  fakeFetch(() => Promise.reject(new TypeError("fetch failed: connect ECONNREFUSED fraud.test")));
  assert.deepEqual(await scoreTransactions([purchase()], ["card-1"]), { ok: false, reason: "unreachable" });
  for (const status of [401, 422, 500]) {
    fakeFetch(() => reply(status, { detail: "Badly formed request.", problems: [{ where: "body.transactions.0.amount", problem: "Corner Shop" }] }));
    assert.deepEqual(await scoreTransactions([purchase()], ["card-1"]), { ok: false, reason: `status ${status}` });
  }
  fakeFetch(() => reply(200, "<html>gateway</html>"));
  assert.deepEqual(await scoreTransactions([purchase()], ["card-1"]), { ok: false, reason: "bad response" });
  for (const body of [null, {}, { purchases: [] }, { purchases: "many", skipped: [] }]) {
    fakeFetch(() => reply(200, body));
    assert.deepEqual(await scoreTransactions([purchase()], ["card-1"]), { ok: false, reason: "bad response" });
  }
  fakeFetch(() => reply(200, { purchases: [null, { alert: "yes" }, { alert: true }], skipped: [] }));
  assert.deepEqual(await scoreTransactions([purchase()], ["card-1"]), { ok: true, scored: 3, skipped: 0, alerts: 1 }, "only a true alert counts");
});

test("more transactions than the detector accepts aren't sent", async () => {
  const calls = fakeFetch(() => reply(200, answer));
  const many = Array.from({ length: MAX_TRANSACTIONS + 1 }, (_, index) => purchase({ transaction_id: `txn-${index}` }));
  assert.deepEqual(await scoreTransactions(many, ["card-1"]), { ok: false, reason: "too many transactions" });
  assert.equal(calls.length, 0);
  assert.equal((await scoreTransactions(many.slice(1), ["card-1"])).ok, true);
});

test("the log line holds counts or a reason, and scoring itself logs nothing", async () => {
  const logged = [];
  for (const method of Object.keys(realConsole)) console[method] = (...args) => logged.push(args.join(" "));
  fakeFetch(() => reply(200, answer));
  const scored = await scoreTransactions([purchase()], ["card-1"]);
  fakeFetch(() => reply(500, { detail: "Corner Shop 42.5 txn-1" }));
  const failed = await scoreTransactions([purchase()], ["card-1"]);
  fakeFetch(() => Promise.reject(new Error("https://fraud.test/score made-up-key Corner Shop")));
  const down = await scoreTransactions([purchase()], ["card-1"]);
  assert.deepEqual(logged, []);
  assert.equal(scoringLogLine(scored), "fraud scoring: 2 scored, 1 skipped, 1 alerts");
  assert.equal(scoringLogLine(failed), "fraud scoring: not scored (status 500)");
  assert.equal(scoringLogLine(down), "fraud scoring: not scored (unreachable)");
  assert.equal(scoringLogLine({ ok: false, reason: "off" }), null);
  assert.equal(scoringLogLine({ ok: false, reason: "no transactions" }), null);
  for (const line of [scored, failed, down].map(scoringLogLine)) assert.doesNotMatch(line, /Corner Shop|42\.5|txn-|made-up-key|fraud\.test/);
});

// The dev-only FRAUD_PRINT_ALERTS option.
const withTerminal = (t, isTTY) => {
  const original = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
  Object.defineProperty(process.stdout, "isTTY", { value: isTTY, configurable: true });
  const saved = { print: process.env.FRAUD_PRINT_ALERTS, mode: process.env.NODE_ENV, prompt: process.env.NEXT_PRIVATE_PROMPT_OUTPUT };
  delete process.env.FRAUD_PRINT_ALERTS; delete process.env.NODE_ENV; delete process.env.NEXT_PRIVATE_PROMPT_OUTPUT;
  t.after(() => {
    if (original) Object.defineProperty(process.stdout, "isTTY", original); else delete process.stdout.isTTY;
    for (const [name, value] of [["FRAUD_PRINT_ALERTS", saved.print], ["NODE_ENV", saved.mode], ["NEXT_PRIVATE_PROMPT_OUTPUT", saved.prompt]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
};

test("alert details are printable only with the option on, outside production, and on a terminal", (t) => {
  withTerminal(t, true);
  assert.equal(alertsPrintable(), false, "off by default");
  for (const value of ["1", "yes", "TRUE", "false", ""]) { process.env.FRAUD_PRINT_ALERTS = value; assert.equal(alertsPrintable(), false, `"${value}" doesn't turn it on`); }
  process.env.FRAUD_PRINT_ALERTS = "true";
  assert.equal(alertsPrintable(), true);
  process.env.NODE_ENV = "development";
  assert.equal(alertsPrintable(), true);
  process.env.NODE_ENV = "production";
  assert.equal(alertsPrintable(), false, "ignored in a production build");
  process.env.NODE_ENV = "development";
  Object.defineProperty(process.stdout, "isTTY", { value: undefined, configurable: true });
  assert.equal(alertsPrintable(), false, "output going to a file or pipe gets no details");
  process.env.NEXT_PRIVATE_PROMPT_OUTPUT = "1";
  assert.equal(alertsPrintable(), true, "next dev passing output through to its own terminal counts as a terminal");
  process.env.NODE_ENV = "production";
  assert.equal(alertsPrintable(), false);
});

test("an alert line shows the date, merchant, amount, and score, without control characters", () => {
  assert.equal(alertLine({ date: "2026-11-19", merchant: "Made Up Coffee", amount: 18.4, score: 0.97 }), "fraud alert: 2026-11-19  Made Up Coffee  18.40  score 0.97");
  assert.equal(alertLine({ date: "2026-11-19", merchant: "Made Up Jeweller", amount: 1250, score: 0.973149 }), "fraud alert: 2026-11-19  Made Up Jeweller  1250.00  score 0.9731");
  assert.equal(alertLine({ date: "2026-11-19", merchant: "Bad\u001b[31m Name\nfraud scoring: 0 scored", amount: 5, score: 1 }), "fraud alert: 2026-11-19  Bad [31m Name fraud scoring: 0 scored  5.00  score 1");
  assert.equal(alertLine({ date: "2026-11-19", merchant: " \n", amount: NaN, score: NaN }), "fraud alert: 2026-11-19  (no merchant)  ?  score ?");
});

test("an alert's details line shows its categories, confidence, and channel, with none for what Plaid didn't give", () => {
  const category = { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES", confidenceLevel: "HIGH" };
  assert.equal(alertDetailsLine({ category, paymentChannel: "online" }), "    GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_ONLINE_MARKETPLACES  confidence HIGH  channel online");
  assert.equal(alertDetailsLine({ category: null, paymentChannel: "other" }), "    none > none  confidence none  channel other");
  assert.equal(alertDetailsLine({ category: { ...category, confidenceLevel: null }, paymentChannel: null }), "    GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_ONLINE_MARKETPLACES  confidence none  channel none");
  assert.equal(alertDetailsLine({ category: { primary: "OTHER", detailed: null, confidenceLevel: "UNKNOWN" }, paymentChannel: "" }), "    OTHER > none  confidence UNKNOWN  channel none", "Plaid's own UNKNOWN isn't a missing value");
  assert.equal(alertDetailsLine({ category: { primary: "BAD\u001b[31m", detailed: "LINE\nBREAK", confidenceLevel: "\u0007" }, paymentChannel: "in\rstore" }), "    BAD [31m > LINE BREAK  confidence none  channel in store");
});

test("each alert's details come from the transaction with its id, whatever order the detector answers in", async () => {
  const travel = { primary: "TRAVEL", detailed: "TRAVEL_FLIGHTS", confidence_level: "LOW" };
  fakeFetch(() => reply(200, { purchases: [{ transaction_id: "txn-2", score: 0.98, alert: true }, { transaction_id: "txn-1", score: 0.96, alert: true }], skipped: [] }));
  let found;
  await scoreTransactions([purchase(), purchase({ transaction_id: "txn-2", amount: 900, payment_channel: "online", personal_finance_category: travel })], ["card-1"], undefined, (alerts) => { found = alerts; });
  assert.deepEqual(found.map((alert) => [alert.amount, alert.score, alert.category.detailed, alert.category.confidenceLevel, alert.paymentChannel]),
    [[900, 0.98, "TRAVEL_FLIGHTS", "LOW", "online"], [42.5, 0.96, "FOOD_AND_DRINK_GROCERIES", "HIGH", "in store"]]);
});

test("purchases the detector held back, for too little history or as a habit, are scored but aren't alerts", async () => {
  const sent = ["txn-new-card", "txn-habit", "txn-alert"].map((id) => purchase({ transaction_id: id }));
  fakeFetch(() => reply(200, { purchases: [
    { transaction_id: "txn-new-card", score: 0.99, alert: false, not_enough_history: true, habit_rule_applied: false },
    { transaction_id: "txn-habit", score: 0.98, alert: false, not_enough_history: false, habit_rule_applied: true },
    { transaction_id: "txn-alert", score: 0.97, alert: true, not_enough_history: false, habit_rule_applied: false },
  ], skipped: [] }));
  let found;
  assert.deepEqual(await scoreTransactions(sent, ["card-1"], undefined, (alerts) => { found = alerts; }), { ok: true, scored: 3, skipped: 0, alerts: 1 });
  assert.deepEqual(found.map((alert) => alert.score), [0.97], "only the real alert is handed over for printing");
});

test("alerts are written straight to the terminal, never through console", () => {
  const logged = [], written = [];
  for (const method of Object.keys(realConsole)) console[method] = (...args) => logged.push(args.join(" "));
  printAlerts([
    { date: "2026-11-19", merchant: "Made Up Coffee", amount: 18.4, score: 0.97, category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_COFFEE", confidenceLevel: "VERY_HIGH" }, paymentChannel: "in store" },
    { date: "2026-11-20", merchant: "Made Up Jeweller", amount: 1250, score: 0.99, category: null, paymentChannel: null },
  ], (text) => written.push(text));
  printAlerts([], (text) => written.push(text));
  assert.deepEqual(written, ["fraud alert: 2026-11-19  Made Up Coffee  18.40  score 0.97\n    FOOD_AND_DRINK > FOOD_AND_DRINK_COFFEE  confidence VERY_HIGH  channel in store\n"
    + "fraud alert: 2026-11-20  Made Up Jeweller  1250.00  score 0.99\n    none > none  confidence none  channel none\n"]);
  assert.deepEqual(logged, [], "next dev copies console lines into a log file under .next");
});

test("alert details are worked out only when asked for, from the transactions that were sent", async () => {
  const sent = [
    purchase(), purchase({ transaction_id: "txn-2", authorized_date: null, merchant_name: null, amount: 1250, date: "2026-03-09", name: "MADE UP JEWELLER 9" }),
    purchase({ transaction_id: "txn-3" }),
  ];
  const detectorAnswer = { purchases: [{ transaction_id: "txn-1", score: 0.01, alert: false }, { transaction_id: "txn-2", score: 0.97, alert: true },
    { transaction_id: "txn-unknown", score: 0.99, alert: true }], skipped: [{ transaction_id: "txn-3", reason: "rent" }] };
  fakeFetch(() => reply(200, detectorAnswer));
  const found = [];
  const outcome = await scoreTransactions(sent, ["card-1"], undefined, (alerts) => found.push(alerts));
  assert.deepEqual(outcome, { ok: true, scored: 3, skipped: 1, alerts: 2 }, "the counts are the same with or without details");
  assert.deepEqual(found, [[{ date: "2026-03-09", merchant: "MADE UP JEWELLER 9", amount: 1250, score: 0.97,
    category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_GROCERIES", confidenceLevel: "HIGH" }, paymentChannel: "in store" }]], "the posted date and statement text stand in when Plaid has no authorised date or merchant name");
  fakeFetch(() => reply(200, detectorAnswer));
  assert.deepEqual(await scoreTransactions(sent, ["card-1"]), outcome);
  fakeFetch(() => reply(500, {}));
  await scoreTransactions(sent, ["card-1"], undefined, (alerts) => found.push(alerts));
  assert.equal(found.length, 1, "a failed scoring hands over nothing");
});
