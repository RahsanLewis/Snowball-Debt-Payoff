const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { createTestDb, dbClientModule } = require("./test-db.cjs");

// Supabase and Plaid are faked at their module boundaries; routes, store, and SQL run for real.
let user;
globalThis.__connectionsTestAuth = { getClaims: async () => ({ data: user ? { claims: { sub: user } } : null, error: null }) };
const plaid = {
  removed: [],
  exchange: async () => ({ item_id: "item-1", access_token: "access-sandbox-synthetic-1" }),
  fetchCards: async () => ({ cards: [{ id: "card-1", name: "Test card", mask: "1234", balance: 500, creditLimit: 1000, currency: "USD", minimumPayment: 25, dueDate: "2026-12-15", aprs: [{ percentage: 19.9, type: "purchase_apr" }] }], fetchedAt: "2026-11-27T12:00:00.000Z" }),
  remove: async (token) => { plaid.removed.push(token); },
  access: async () => ({ allowed: ["liabilities", "transactions"], offered: ["liabilities", "statements", "transactions"] }),
  transactions: async () => [],
};
globalThis.__connectionsTestPlaid = {
  itemPublicTokenExchange: async () => ({ data: await plaid.exchange() }),
  itemRemove: async ({ access_token }) => plaid.remove(access_token),
  linkTokenCreate: async (options) => { plaid.linkTokenOptions = options; return { data: { link_token: "link-production-synthetic" } }; },
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/db/client") return { url: dbClientModule, shortCircuit: true };
    if (specifier === "@/lib/supabase/server") return { url: "data:text/javascript,export async function createClient(){return {auth:globalThis.__connectionsTestAuth}}", shortCircuit: true };
    if (specifier === "@/lib/plaid") return { url: "data:text/javascript,export function plaid(){return globalThis.__connectionsTestPlaid} export function fetchCards(token){return globalThis.__connectionsTestCards(token)} export function fetchAccess(token){return globalThis.__connectionsTestAccess(token)} export function fetchTransactions(...args){return globalThis.__connectionsTestTransactions(...args)}", shortCircuit: true };
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier.startsWith("@/")) return nextResolve(pathToFileURL(path.join(__dirname, "..", specifier.slice(2)) + ".ts").href, context);
    return nextResolve(specifier, context);
  },
});
globalThis.__connectionsTestCards = (token) => plaid.fetchCards(token);
globalThis.__connectionsTestAccess = (token) => plaid.access(token);
globalThis.__connectionsTestTransactions = (...args) => plaid.transactions(...args);
const connections = require("../app/api/connections/route.ts");
const exchange = require("../app/api/plaid/exchange/route.ts");
const linkToken = require("../app/api/plaid/link-token/route.ts");
hooks.deregister();

const origin = "http://127.0.0.1:3000";
const request = (url, method, body, extra = {}) => new Request(`${origin}${url}`, {
  method, headers: { origin, host: "127.0.0.1:3000", "content-type": "application/json", ...extra }, body: JSON.stringify(body),
});
const link = (institution = "Test Bank") => exchange.POST(request("/api/plaid/exchange", "POST", { publicToken: "public-production-synthetic", institution }));
// The statement range Link asks for: the last 3 calendar months up to today (UTC).
const lastThreeMonths = () => {
  const today = new Date();
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 3, today.getUTCDate()));
  return { start_date: start.toISOString().slice(0, 10), end_date: today.toISOString().slice(0, 10) };
};
const list = async () => (await (await connections.GET()).json()).connections;
const users = Array.from({ length: 15 }, (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
let testDb;

before(async () => {
  process.env.APP_ORIGIN = origin;
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  testDb = await createTestDb();
  for (const id of users) await testDb.addUser(id);
});
after(async () => {
  await testDb.close();
  delete globalThis.__connectionsTestAuth; delete globalThis.__connectionsTestPlaid; delete globalThis.__connectionsTestCards; delete globalThis.__connectionsTestAccess; delete globalThis.__connectionsTestTransactions;
});

test("linking a bank saves the connection and its cards to the signed-in person's account data", async () => {
  user = users[0];
  const response = await link();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.connections.length, 1);
  assert.equal(body.connections[0].id, "item-1");
  assert.equal(body.connections[0].institution, "Test Bank");
  assert.equal(body.connections[0].cards[0].balance, 500);
  assert.equal(body.connections[0].fetchedAt, "2026-11-27T12:00:00.000Z");
  assert.equal(body.connections[0].error, null);
  assert.deepEqual(body.connections[0].access, ["liabilities", "transactions"], "the access Plaid reports is saved");
  assert.deepEqual(body.connections[0].offered, ["liabilities", "statements", "transactions"]);
  assert.deepEqual(await list(), body.connections, "reading back returns the saved connection");
  assert.equal(JSON.stringify(body).includes("access-sandbox"), false, "tokens never leave the server");
});

test("refresh updates every connection, and a failed one keeps its last cards with an error", async (t) => {
  user = users[1];
  let next = 1;
  plaid.exchange = async () => ({ item_id: `item-r${next}`, access_token: `access-sandbox-r${next++}` });
  t.after(() => { plaid.exchange = async () => ({ item_id: "item-1", access_token: "access-sandbox-synthetic-1" }); });
  await link("Bank A");
  await link("Bank B");
  const original = plaid.fetchCards;
  t.after(() => { plaid.fetchCards = original; });
  plaid.fetchCards = async (token) => {
    if (token === "access-sandbox-r2") throw new Error("institution down");
    return { cards: [{ ...(await original()).cards[0], balance: 750 }], fetchedAt: "2026-11-28T09:00:00.000Z" };
  };
  const response = await connections.POST(request("/api/connections", "POST", {}));
  assert.equal(response.status, 200);
  const [a, b] = (await response.json()).connections;
  assert.equal(a.cards[0].balance, 750);
  assert.equal(a.fetchedAt, "2026-11-28T09:00:00.000Z");
  assert.equal(a.error, null);
  assert.equal(b.cards[0].balance, 500, "the failed connection keeps its last known cards");
  assert.equal(b.fetchedAt, "2026-11-27T12:00:00.000Z");
  assert.equal(b.error, "We couldn’t reach your card details. Please try again.");
});

test("a connection whose token can no longer be decrypted says so on refresh", async (t) => {
  user = users[2];
  plaid.exchange = async () => ({ item_id: "item-k", access_token: "access-sandbox-k" });
  t.after(() => { plaid.exchange = async () => ({ item_id: "item-1", access_token: "access-sandbox-synthetic-1" }); });
  await link();
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  t.after(() => { process.env.TOKEN_ENCRYPTION_KEY = key; });
  const [connection] = (await (await connections.POST(request("/api/connections", "POST", {}))).json()).connections;
  assert.equal(connection.error, "This connection can’t be read anymore. Disconnect it, then connect again.");
});

test("disconnecting revokes the connection at Plaid, then removes it; other people can't touch it", async () => {
  user = users[3];
  plaid.exchange = async () => ({ item_id: "item-d", access_token: "access-sandbox-d" });
  await link();
  user = users[4];
  const foreign = await connections.DELETE(request("/api/connections", "DELETE", { id: "item-d" }));
  assert.equal(foreign.status, 404);
  assert.equal(plaid.removed.includes("access-sandbox-d"), false);
  user = users[3];
  assert.equal((await list()).length, 1, "the owner still has it");
  const response = await connections.DELETE(request("/api/connections", "DELETE", { id: "item-d" }));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).connections, []);
  assert.equal(plaid.removed.at(-1), "access-sandbox-d", "revoked with the decrypted token");
  assert.deepEqual(await list(), []);
  assert.equal((await connections.DELETE(request("/api/connections", "DELETE", { id: "item-d" }))).status, 404);
});

test("if Plaid can't revoke a connection, it stays", async (t) => {
  user = users[5];
  plaid.exchange = async () => ({ item_id: "item-p", access_token: "access-sandbox-p" });
  await link();
  const original = plaid.remove;
  plaid.remove = async () => { throw new Error("plaid down"); };
  t.after(() => { plaid.remove = original; });
  assert.equal((await connections.DELETE(request("/api/connections", "DELETE", { id: "item-p" }))).status, 502);
  assert.equal((await list()).length, 1);
});

test("disconnecting a connection whose token can't be decrypted removes it with a warning", async (t) => {
  user = users[6];
  plaid.exchange = async () => ({ item_id: "item-u", access_token: "access-sandbox-u" });
  await link();
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  t.after(() => { process.env.TOKEN_ENCRYPTION_KEY = key; });
  const removedBefore = plaid.removed.length;
  const response = await connections.DELETE(request("/api/connections", "DELETE", { id: "item-u" }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.connections, []);
  assert.match(body.notice, /couldn’t be revoked at Plaid/);
  assert.equal(plaid.removed.length, removedBefore, "nothing could be sent to Plaid");
});

test("if saving a new connection fails, it is revoked at Plaid and nothing is saved", async () => {
  user = users[7];
  // item-1 already belongs to another person, so saving it again violates the unique Plaid Item id.
  plaid.exchange = async () => ({ item_id: "item-1", access_token: "access-sandbox-duplicate" });
  const response = await link();
  assert.equal(response.status, 500);
  assert.equal((await response.json()).error, "We couldn’t save this connection. Please try again.");
  assert.equal(plaid.removed.at(-1), "access-sandbox-duplicate");
  assert.deepEqual(await list(), []);
  user = users[0];
  assert.equal((await list())[0].id, "item-1", "the original owner's connection is untouched");
});

test("only Production connections are accepted; a Sandbox token is refused before reaching Plaid", async (t) => {
  user = users[0];
  let exchanged = false;
  const original = plaid.exchange;
  plaid.exchange = async () => { exchanged = true; return original(); };
  t.after(() => { plaid.exchange = original; });
  for (const publicToken of ["public-sandbox-synthetic", "public-development-synthetic", "public-production-", "not-a-token", 42]) {
    const response = await exchange.POST(request("/api/plaid/exchange", "POST", { publicToken, institution: "Test Bank" }));
    assert.equal(response.status, 400, `refuses ${publicToken}`);
    assert.equal((await response.json()).error, "A valid bank connection is required.");
  }
  assert.equal(exchanged, false);
  assert.equal((await list()).length, 1, "nothing was added");
});

test("Link is opened with Snowball's OAuth return page as the redirect URI", async () => {
  user = users[0];
  const response = await linkToken.POST(request("/api/plaid/link-token", "POST", {}));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).linkToken, "link-production-synthetic");
  assert.equal(plaid.linkTokenOptions.redirect_uri, `${origin}/oauth`);
  assert.equal(plaid.linkTokenOptions.user.client_user_id, users[0]);
  assert.deepEqual(plaid.linkTokenOptions.products, ["liabilities"]);
  assert.deepEqual(plaid.linkTokenOptions.optional_products, ["statements"], "statements are asked once, at link, without failing the connection when they can't be fetched");
  assert.equal(plaid.linkTokenOptions.required_if_supported_products, undefined);
  assert.deepEqual(plaid.linkTokenOptions.statements, lastThreeMonths());
  assert.deepEqual(plaid.linkTokenOptions.additional_consented_products, ["transactions"], "transactions consent is asked up front, billed only on use");
  assert.deepEqual(plaid.linkTokenOptions.transactions, { days_requested: 730 }, "Plaid's maximum history, which can't be raised later");
  assert.equal(plaid.linkTokenOptions.access_token, undefined);
});

test("Link only ever connects a new bank: a request naming a connection still asks for everything at once", async () => {
  user = users[0];
  const response = await linkToken.POST(request("/api/plaid/link-token", "POST", { connectionId: "item-1" }));
  assert.equal(response.status, 200);
  assert.equal(plaid.linkTokenOptions.access_token, undefined, "no update mode");
  assert.deepEqual(plaid.linkTokenOptions.products, ["liabilities"]);
  assert.deepEqual(plaid.linkTokenOptions.optional_products, ["statements"]);
  assert.deepEqual(plaid.linkTokenOptions.additional_consented_products, ["transactions"]);
});


test("refresh updates each connection's saved access", async (t) => {
  user = users[0];
  const original = plaid.access;
  plaid.access = async () => ({ allowed: ["liabilities", "statements", "transactions"], offered: ["liabilities", "statements", "transactions"] });
  t.after(() => { plaid.access = original; });
  const [connection] = (await (await connections.POST(request("/api/connections", "POST", {}))).json()).connections;
  assert.deepEqual(connection.access, ["liabilities", "statements", "transactions"]);
  assert.deepEqual(connection.offered, ["liabilities", "statements", "transactions"]);
});

test("if Plaid can't report access while linking, the connection is still saved", async (t) => {
  user = users[5];
  const original = plaid.access;
  plaid.access = async () => { throw new Error("plaid down"); };
  t.after(() => { plaid.access = original; });
  plaid.exchange = async () => ({ item_id: "item-a", access_token: "access-sandbox-a" });
  t.after(() => { plaid.exchange = async () => ({ item_id: "item-1", access_token: "access-sandbox-synthetic-1" }); });
  const response = await link();
  assert.equal(response.status, 200);
  const saved = (await response.json()).connections.find((connection) => connection.id === "item-a");
  assert.deepEqual(saved.access, []);
  assert.deepEqual(saved.offered, []);
  assert.equal(saved.cards.length, 1);
});

test("transactions give each card a derived APR on link and refresh, only with transaction access", async (t) => {
  user = users[8];
  const originals = { exchange: plaid.exchange, fetchCards: plaid.fetchCards, transactions: plaid.transactions, access: plaid.access };
  t.after(() => Object.assign(plaid, originals));
  // Three interest charges 30 days apart on $1,000 at 24%, each cycle compounding daily on the balance
  // so far. Each posts the day after its statement closes; the newest statement closed 6 days ago.
  const day = (offset) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
  let balance = 100000;
  const charges = [65, 35, 5].map((offset) => {
    const cents = Math.round(balance * (Math.pow(1 + 0.24 / 365, 30) - 1));
    balance += cents;
    return { accountId: "card-t", date: day(offset), amount: cents / 100, pending: false, category: "BANK_FEES_INTEREST_CHARGE", name: "Interest charge" };
  });
  const calls = [];
  plaid.exchange = async () => ({ item_id: "item-t", access_token: "access-sandbox-t" });
  plaid.fetchCards = async () => ({ cards: [{ id: "card-t", name: "No APR card", mask: null, balance: balance / 100, creditLimit: null, currency: "USD", minimumPayment: 25, dueDate: null, aprs: [],
    statement: { closedOn: day(6), balance: balance / 100, dueOn: day(-20), paidSince: null, interestCharged: null } }], fetchedAt: "2026-11-27T12:00:00.000Z" });
  plaid.transactions = async (...args) => { calls.push(args); return charges; };
  const linked = (await (await link()).json()).connections[0].cards[0];
  assert.ok(Math.abs(linked.derivedApr.percentage - 24) <= 0.02, String(linked.derivedApr.percentage));
  assert.equal(linked.derivedApr.matchesPlaid, null);
  assert.deepEqual(calls[0].slice(0, 2), ["access-sandbox-t", ["card-t"]]);
  assert.deepEqual(calls[0].slice(2), [day(730), day(0)]);
  assert.deepEqual(linked.derivedApr.cycleEnds, [day(6), day(36)]);
  assert.deepEqual(linked.statement, { closedOn: day(6), balance: balance / 100, dueOn: day(-20), paidSince: 0, interestCharged: true }, "statement activity is saved");
  assert.equal(JSON.stringify(await list()).includes("Interest charge"), false, "transactions aren't saved");

  plaid.transactions = async () => { throw new Error("PRODUCT_NOT_READY"); };
  const kept = (await (await connections.POST(request("/api/connections", "POST", {}))).json()).connections[0];
  assert.equal(kept.error, null, "a failed transactions read doesn't fail the refresh");
  assert.deepEqual(kept.cards[0].derivedApr, linked.derivedApr, "the earlier derived APR is kept");

  plaid.access = async () => ({ allowed: ["liabilities"], offered: ["liabilities", "transactions"] });
  plaid.transactions = async (...args) => { calls.push(args); return charges; };
  const withoutAccess = (await (await connections.POST(request("/api/connections", "POST", {}))).json()).connections[0];
  assert.equal(calls.length, 1, "transactions aren't read without access");
  assert.equal(withoutAccess.cards[0].derivedApr ?? null, null);
});

const automaticRefresh = () => connections.POST(request("/api/connections", "POST", { automatic: true }));
// Moves a connection's last refresh attempt into the past, as if time had passed.
const attemptedAgo = (id, hours) => testDb.client.query(
  "update plaid_items set refresh_attempted_at = $1 where plaid_item_id = $2", [new Date(Date.now() - hours * 3_600_000), id]);
// Counts Plaid card fetches while a test runs.
const countFetches = (t) => {
  const original = plaid.fetchCards;
  const counter = { calls: 0 };
  plaid.fetchCards = async (token) => { counter.calls++; return original(token); };
  t.after(() => { plaid.fetchCards = original; });
  return counter;
};
const linkTwo = async (t, prefix) => {
  let next = 1;
  plaid.exchange = async () => ({ item_id: `item-${prefix}${next}`, access_token: `access-sandbox-${prefix}${next++}` });
  t.after(() => { plaid.exchange = async () => ({ item_id: "item-1", access_token: "access-sandbox-synthetic-1" }); });
  await link("Bank A");
  await link("Bank B");
};

test("linking records a refresh attempt, so a new connection isn't due for refresh", async (t) => {
  user = users[9];
  await linkTwo(t, "n");
  const fetches = countFetches(t);
  for (const connection of await list()) assert.ok(Date.now() - Date.parse(connection.refreshAttemptedAt) < 60_000);
  const response = await automaticRefresh();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.refreshed, false);
  assert.equal(body.connections.length, 2);
  assert.equal(fetches.calls, 0, "Plaid isn't called when nothing is due");
});

test("an automatic refresh refreshes every connection once any one is due", async (t) => {
  user = users[10];
  await linkTwo(t, "a");
  await attemptedAgo("item-a1", 13);
  const fetches = countFetches(t);
  const body = await (await automaticRefresh()).json();
  assert.equal(body.refreshed, true);
  assert.equal(fetches.calls, 2, "both connections, not just the due one");
  for (const connection of body.connections) assert.ok(Date.now() - Date.parse(connection.refreshAttemptedAt) < 60_000);
  assert.equal((await (await automaticRefresh()).json()).refreshed, false, "and then none is due");
  assert.equal(fetches.calls, 2);
});

test("a failed automatic refresh still counts, so it isn't retried within 12 hours", async (t) => {
  user = users[11];
  await linkTwo(t, "f");
  await attemptedAgo("item-f1", 13);
  await attemptedAgo("item-f2", 13);
  const original = plaid.fetchCards;
  let calls = 0;
  plaid.fetchCards = async () => { calls++; throw new Error("institution down"); };
  t.after(() => { plaid.fetchCards = original; });
  const failed = await (await automaticRefresh()).json();
  assert.equal(failed.refreshed, true);
  assert.equal(calls, 2);
  assert.ok(failed.connections.every((connection) => connection.error), "each failure is reported");
  const again = await (await automaticRefresh()).json();
  assert.equal(again.refreshed, false);
  assert.equal(calls, 2, "no retry yet");
  assert.ok(again.connections.every((connection) => connection.error), "the errors stay visible");
  await attemptedAgo("item-f1", 12.5);
  await (await automaticRefresh()).json();
  assert.equal(calls, 4, "retried once 12 hours have passed");
});

test("the Refresh button refreshes even when nothing is due", async (t) => {
  user = users[9];
  const fetches = countFetches(t);
  const body = await (await connections.POST(request("/api/connections", "POST", {}))).json();
  assert.equal(body.refreshed, true);
  assert.equal(fetches.calls, 2);
  const noBody = await connections.POST(new Request(`${origin}/api/connections`, { method: "POST", headers: { origin, host: "127.0.0.1:3000" } }));
  assert.equal(noBody.status, 200, "the button sends no body");
  assert.equal(fetches.calls, 4);
});

test("account actions are refused while another is in progress", async () => {
  user = users[0];
  const store = require("./store.ts");
  await store.withAccountLock(users[0], async () => {
    for (const response of [
      await link(),
      await connections.POST(request("/api/connections", "POST", {})),
      await connections.DELETE(request("/api/connections", "DELETE", { id: "item-1" })),
      await automaticRefresh(),
    ]) {
      assert.equal(response.status, 409);
      assert.equal((await response.json()).error, "Another account action is in progress. Please try again shortly.");
    }
  });
});

test("a refresh sends one person's card transactions to the fraud detector once, and logs only counts", async (t) => {
  user = users[12];
  const originals = { fetchCards: plaid.fetchCards, transactions: plaid.transactions, fetch: globalThis.fetch, info: console.info };
  t.after(() => {
    plaid.fetchCards = originals.fetchCards; plaid.transactions = originals.transactions;
    globalThis.fetch = originals.fetch; console.info = originals.info;
    delete process.env.FRAUD_API_URL; delete process.env.FRAUD_API_KEY;
  });
  await linkTwo(t, "s");
  // Made-up transactions: one purchase per bank's card, plus one on a checking account the bank sent anyway.
  const made = (id, accountId) => ({ accountId, date: "2026-11-20", amount: 18.4, pending: false, category: "FOOD_AND_DRINK_COFFEE", name: "MADE UP COFFEE",
    transactionId: id, pendingTransactionId: null, authorizedDate: "2026-11-19", merchantName: "Made Up Coffee", paymentChannel: "in store",
    personalFinanceCategory: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_COFFEE", confidenceLevel: "HIGH" } });
  plaid.fetchCards = async (token) => ({ cards: [{ ...(await originals.fetchCards()).cards[0], id: `card-${token}`, balance: 640 }], fetchedAt: "2026-11-28T09:00:00.000Z" });
  plaid.transactions = async (token, accountIds) => [made(`txn-${token}`, accountIds[0]), made(`txn-checking-${token}`, "checking-1")];
  const sent = [], logged = [];
  let respond = async () => new Response(JSON.stringify({ purchases: [{ transaction_id: "a", score: 0.02, alert: false }, { transaction_id: "b", score: 0.99, alert: true }], skipped: [] }));
  globalThis.fetch = async (url, init) => { sent.push({ url, init }); return respond(); };
  console.info = (...args) => logged.push(args.join(" "));
  const refresh = async () => (await (await connections.POST(request("/api/connections", "POST", {}))).json()).connections;

  let refreshed = await refresh();
  assert.equal(sent.length, 0, "nothing is sent until the detector is set up");
  assert.deepEqual(logged, []);

  process.env.FRAUD_API_URL = "https://fraud.test"; process.env.FRAUD_API_KEY = "made-up-key";
  refreshed = await refresh();
  assert.equal(sent.length, 1, "both banks go in one request");
  assert.equal(sent[0].url, "https://fraud.test/score");
  assert.deepEqual(JSON.parse(sent[0].init.body).transactions.map((transaction) => transaction.account_id).sort(),
    ["card-access-sandbox-s1", "card-access-sandbox-s2"], "only credit card transactions are sent");
  assert.deepEqual(logged, ["fraud scoring: 2 scored, 0 skipped, 1 alerts"]);
  const saved = JSON.stringify(refreshed) + JSON.stringify((await testDb.client.query("select * from balance_history where user_id = $1", [user])).rows);
  assert.doesNotMatch(saved, /Made Up Coffee|MADE UP COFFEE|txn-|fraud|alert|score/i, "neither transactions nor scores are saved or returned");

  // Down, erroring, or too slow: the refresh still saves everything and answers as usual.
  const failures = [
    [async () => { throw new TypeError("fetch failed"); }, "fraud scoring: not scored (unreachable)"],
    [async () => new Response("{}", { status: 500 }), "fraud scoring: not scored (status 500)"],
    [async () => { throw new DOMException("The operation timed out.", "TimeoutError"); }, "fraud scoring: not scored (timeout)"],
  ];
  for (const [index, [failing, line]] of failures.entries()) {
    respond = failing; logged.length = 0;
    plaid.fetchCards = async (token) => ({ cards: [{ ...(await originals.fetchCards()).cards[0], id: `card-${token}`, balance: 700 + index }], fetchedAt: "2026-11-28T10:00:00.000Z" });
    const response = await connections.POST(request("/api/connections", "POST", {}));
    assert.equal(response.status, 200);
    const after = (await response.json()).connections;
    assert.deepEqual(after.map((connection) => [connection.cards[0].balance, connection.error]), [[700 + index, null], [700 + index, null]]);
    assert.deepEqual(logged, [line]);
    const history = (await testDb.client.query("select balance_cents from balance_history where user_id = $1 and source = 'recorded' and day = '2026-11-28'", [user])).rows;
    assert.deepEqual(history.map((row) => Number(row.balance_cents)), [(700 + index) * 100, (700 + index) * 100], "balance history is still recorded");
  }
});

test("with the dev-only option, a refresh prints each alert to the terminal and never through console", async (t) => {
  user = users[13];
  const originals = { fetchCards: plaid.fetchCards, transactions: plaid.transactions, fetch: globalThis.fetch, write: process.stdout.write,
    tty: Object.getOwnPropertyDescriptor(process.stdout, "isTTY"), mode: process.env.NODE_ENV };
  const consoles = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  t.after(() => {
    plaid.fetchCards = originals.fetchCards; plaid.transactions = originals.transactions; globalThis.fetch = originals.fetch;
    process.stdout.write = originals.write; Object.assign(console, consoles);
    if (originals.tty) Object.defineProperty(process.stdout, "isTTY", originals.tty); else delete process.stdout.isTTY;
    if (originals.mode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = originals.mode;
    delete process.env.FRAUD_API_URL; delete process.env.FRAUD_API_KEY; delete process.env.FRAUD_PRINT_ALERTS;
  });
  await linkTwo(t, "p");
  // Made-up transactions: one small purchase and one large one per bank.
  const made = (id, accountId, amount, merchantName) => ({ accountId, date: "2026-11-20", amount, pending: false, category: "GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE",
    name: merchantName.toUpperCase(), transactionId: id, pendingTransactionId: null, authorizedDate: "2026-11-19", merchantName, paymentChannel: "online",
    personalFinanceCategory: { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE", confidenceLevel: "HIGH" } });
  plaid.fetchCards = async (token) => ({ cards: [{ ...(await originals.fetchCards()).cards[0], id: `card-${token}` }], fetchedAt: "2026-11-28T09:00:00.000Z" });
  plaid.transactions = async (token, accountIds) => [made(`small-${token}`, accountIds[0], 18.4, "Made Up Coffee"), made(`large-${token}`, accountIds[0], 1250, "Made Up Jeweller")];
  globalThis.fetch = async (url, init) => new Response(JSON.stringify({
    purchases: JSON.parse(init.body).transactions.map((sent) => ({ transaction_id: sent.transaction_id, score: sent.amount > 1000 ? 0.97 : 0.02, alert: sent.amount > 1000 })), skipped: [] }));
  const logged = [], written = [];
  for (const method of Object.keys(consoles)) console[method] = (...args) => logged.push(args.join(" "));
  process.stdout.write = (text) => { written.push(String(text)); return true; };
  const setTerminal = (isTTY) => Object.defineProperty(process.stdout, "isTTY", { value: isTTY, configurable: true });
  const refresh = async () => { logged.length = 0; written.length = 0; assert.equal((await connections.POST(request("/api/connections", "POST", {}))).status, 200); };
  const counts = ["fraud scoring: 4 scored, 0 skipped, 2 alerts"];
  const alerts = "fraud alert: 2026-11-19  Made Up Jeweller  1250.00  score 0.97\n    GENERAL_MERCHANDISE > GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE  confidence HIGH  channel online\n".repeat(2);
  process.env.FRAUD_API_URL = "https://fraud.test"; process.env.FRAUD_API_KEY = "made-up-key"; process.env.NODE_ENV = "development";
  setTerminal(true);

  await refresh();
  assert.deepEqual([logged, written], [counts, []], "off by default: counts only");

  process.env.FRAUD_PRINT_ALERTS = "true";
  await refresh();
  assert.deepEqual(logged, counts, "console gets the counts line and no purchase details");
  assert.deepEqual(written, [alerts], "each alert goes straight to the terminal");

  setTerminal(undefined);
  await refresh();
  assert.deepEqual([logged, written], [counts, []], "output that isn't a terminal gets no details");

  setTerminal(true); process.env.NODE_ENV = "production";
  await refresh();
  assert.deepEqual([logged, written], [counts, []], "a production build never prints details");
});

test("a refresh still saves everything with one fraud setting missing, a hung detector, or the detector's history and habit fields", async (t) => {
  user = users[14];
  const originals = { fetchCards: plaid.fetchCards, transactions: plaid.transactions, fetch: globalThis.fetch, info: console.info, timeout: AbortSignal.timeout };
  t.after(() => {
    plaid.fetchCards = originals.fetchCards; plaid.transactions = originals.transactions;
    globalThis.fetch = originals.fetch; console.info = originals.info; AbortSignal.timeout = originals.timeout;
    delete process.env.FRAUD_API_URL; delete process.env.FRAUD_API_KEY;
  });
  await linkTwo(t, "g");
  plaid.transactions = async (token, accountIds) => [{ accountId: accountIds[0], date: "2026-11-20", amount: 18.4, pending: false, category: null, name: "MADE UP COFFEE",
    transactionId: `txn-${token}`, pendingTransactionId: null, authorizedDate: null, merchantName: "Made Up Coffee", paymentChannel: "in store", personalFinanceCategory: null }];
  const limits = [], logged = [];
  let sent = 0, aborted = 0, respond;
  globalThis.fetch = (url, init) => { sent++; return respond(init); };
  console.info = (...args) => logged.push(args.join(" "));
  // The real time limit, cut to 20 ms; a longer timer keeps the process alive until it fires.
  AbortSignal.timeout = (ms) => { limits.push(ms); return originals.timeout.call(AbortSignal, 20); };
  const hang = (init) => new Promise((_, reject) => {
    const alive = setTimeout(() => reject(new Error("never cut off")), 2000);
    init.signal.addEventListener("abort", () => { clearTimeout(alive); aborted++; reject(init.signal.reason); });
  });
  const answer = async () => new Response(JSON.stringify({ purchases: [
    { transaction_id: "txn-access-sandbox-g1", score: 0.99, alert: false, not_enough_history: true, habit_rule_applied: false },
    { transaction_id: "txn-access-sandbox-g2", score: 0.98, alert: false, not_enough_history: false, habit_rule_applied: true },
  ], skipped: [] }));
  const url = "https://fraud.test", key = "made-up-key";
  const cases = [
    { name: "only the address set", url, respond: answer, sent: 0, line: "fraud scoring: not scored (not configured)" },
    { name: "only the key set", key, respond: answer, sent: 0, line: "fraud scoring: not scored (not configured)" },
    { name: "a detector that hangs", url, key, respond: hang, sent: 1, line: "fraud scoring: not scored (timeout)" },
    { name: "history and habit fields", url, key, respond: answer, sent: 1, line: "fraud scoring: 2 scored, 0 skipped, 0 alerts" },
  ];
  for (const [index, now] of cases.entries()) {
    delete process.env.FRAUD_API_URL; delete process.env.FRAUD_API_KEY;
    if (now.url) process.env.FRAUD_API_URL = now.url;
    if (now.key) process.env.FRAUD_API_KEY = now.key;
    respond = now.respond; sent = 0; logged.length = 0;
    const balance = 800 + index;
    plaid.fetchCards = async (token) => ({ cards: [{ ...(await originals.fetchCards()).cards[0], id: `card-${token}`, balance }], fetchedAt: "2026-11-28T09:00:00.000Z" });
    const response = await connections.POST(request("/api/connections", "POST", {}));
    assert.equal(response.status, 200, now.name);
    const refreshed = (await response.json()).connections;
    assert.deepEqual(refreshed.map((connection) => [connection.cards[0].balance, connection.error]), [[balance, null], [balance, null]], now.name);
    const history = (await testDb.client.query("select balance_cents from balance_history where user_id = $1 and source = 'recorded' and day = '2026-11-28'", [user])).rows;
    assert.deepEqual(history.map((row) => Number(row.balance_cents)), [balance * 100, balance * 100], now.name);
    assert.equal(sent, now.sent, now.name);
    assert.deepEqual(logged, [now.line], now.name);
  }
  assert.equal(aborted, 1, "the hung request was cut off by the time limit");
  assert.deepEqual(limits, [10_000, 10_000], "a refresh waits at most 10 seconds");
});

test("signed-out requests are refused and change nothing", async () => {
  user = undefined;
  assert.equal((await connections.GET()).status, 401);
  assert.equal((await link()).status, 401);
  assert.equal((await connections.POST(request("/api/connections", "POST", {}))).status, 401);
  assert.equal((await connections.DELETE(request("/api/connections", "DELETE", { id: "item-1" }))).status, 401);
  assert.equal((await linkToken.POST(request("/api/plaid/link-token", "POST", {}))).status, 401);
  user = users[0];
  assert.equal((await list()).length, 1);
});
