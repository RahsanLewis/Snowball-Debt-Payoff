// Proves the public demo works by itself: copies the source to a temporary folder without any .env
// file, builds it with no settings, serves it with every outgoing connection blocked, and opens the
// pages with and without a sign-in cookie. At the same time it builds another copy with made-up sign-in
// settings, to check that the real app's landing page never wakes the fraud detector's public demo.
// Takes a minute or two and changes nothing in this folder.
//
//   node scripts/check-demo.mjs [--keep]
//
// The build downloads the font from Google Fonts. --keep leaves the copy, and prints where it is.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { constants } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const root = path.join(import.meta.dirname, "..");
// Only what's needed to run Node: none of this terminal's other variables.
const env = { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: "1" };
const SIGN_IN = { NEXT_PUBLIC_SUPABASE_URL: "https://made-up.supabase.invalid", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "made-up" };
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
const copies = [], servers = [];

// Builds a copy with these settings and serves it. attempts: what the server tried to connect to.
async function serve(settings) {
  const copy = await mkdtemp(path.join(tmpdir(), "snowball-demo-"));
  copies.push(copy);
  for (const file of files) if (!/(^|\/)\.env/.test(file)) await cp(path.join(root, file), path.join(copy, file)).catch((error) => { if (error.code !== "ENOENT") throw error; });
  await cp(path.join(root, "node_modules"), path.join(copy, "node_modules"), { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
  const next = path.join(copy, "node_modules/next/dist/bin/next");
  await promisify(execFile)(process.execPath, [next, "build"], { cwd: copy, env: { ...env, ...settings }, maxBuffer: 1e8 });

  // Loaded before the server: records and refuses every outgoing connection.
  const guard = path.join(copy, "guard.cjs"), attempts = path.join(copy, "attempts.txt");
  await writeFile(attempts, "");
  await writeFile(guard, `const net=require("node:net"),fs=require("node:fs");
net.Socket.prototype.connect=function(...args){const o=Array.isArray(args[0])?args[0][0]:args[0];fs.appendFileSync(${JSON.stringify(attempts)},JSON.stringify(o&&typeof o==="object"?{host:o.host,port:o.port,path:o.path}:o)+"\\n");process.nextTick(()=>this.destroy(new Error("blocked")));return this;};`);
  const port = await new Promise((resolve) => { const probe = createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  servers.push(spawn(process.execPath, ["--require", guard, next, "start", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: copy, env: { ...env, ...settings }, stdio: ["ignore", "ignore", "inherit"] }));
  const base = `http://127.0.0.1:${port}`;
  const open = (to, options = {}) => fetch(base + to, { redirect: "manual", ...options });
  for (let left = 60; ; left--) {
    try { await open("/demo"); break; } catch (error) { if (!left) throw error; await new Promise((resolve) => setTimeout(resolve, 500)); }
  }
  return { base, open, attempts: () => readFile(attempts, "utf8") };
}
// The code a page loads.
async function codeFor(open, html) {
  const code = [];
  for (const [, script] of html.matchAll(/src="(\/_next\/static\/[^"]+\.js[^"]*)"/g)) code.push(await (await open(script)).text());
  return code.join("\n");
}

try {
  console.log("Building one copy with no settings and one with sign-in…");
  const built = await Promise.allSettled([serve({}), serve(SIGN_IN)]);
  for (const { reason } of built) if (reason) throw reason;
  const [{ base, open, attempts }, real] = built.map(({ value }) => value);

  const cookie = "sb-example-auth-token=base64-made-up";
  for (const page of ["/demo", "/demo/cards/demo-everyday", "/demo/plan", "/demo/alerts", "/demo/alerts/try-a-purchase", "/demo/how-it-works", "/demo/about"]) {
    const plain = await open(page), signedIn = await open(page, { headers: { cookie } });
    assert.deepEqual([plain.status, signedIn.status], [200, 200], page);
    const html = await plain.text();
    assert.match(html, /Demo, made-up data/, `${page} has no banner`);
    const [button] = html.match(/<a [^>]*>Try the fraud detector<\/a>/) ?? [];
    assert.ok(button?.includes('href="/demo/alerts/try-a-purchase"'), `${page}: the banner doesn't open Try a purchase`);
    assert.equal(button.includes('aria-current="page"'), page === "/demo/alerts/try-a-purchase", `${page}: the banner's button and the current page`);
    assert.equal(await signedIn.text(), html, `${page} differs with a sign-in cookie`);
    assert.equal(signedIn.headers.get("set-cookie"), null, page);
    const code = await codeFor(open, html);
    for (const real of ["cdn.plaid.com", "/api/connections", "/api/payoff-plan", "/api/fraud-alerts"]) assert.ok(!code.includes(real), `${page} loads code with ${real}`);
    // The fraud detector's public demo: every page can wake it, and only Try a purchase can send it a purchase.
    assert.ok(code.includes("onrender.com"), `${page} doesn't wake the detector`);
    assert.equal(code.includes("/demo/score"), page === "/demo/alerts/try-a-purchase", `${page}: code that sends the detector a purchase`);
    console.log(`  ok ${page}`);
  }
  const landing = await (await open("/")).text();
  assert.match(landing, /href="\/demo"/);
  assert.doesNotMatch(landing, /href="\/sign-(in|up)"/);
  const landingCode = await codeFor(open, landing);
  assert.ok(landing.includes("WakeOnOpen") && !landingCode.includes("/demo/score"), "the demo-only landing page should wake the detector and nothing more");
  assert.equal((await open("/about")).status, 200);
  for (const page of ["/plan", "/account", "/alerts", "/sign-in", "/sign-up"]) assert.equal(new URL((await open(page)).headers.get("location"), base).pathname, "/", page);
  for (const api of ["/api/connections", "/api/payoff-plan", "/api/pace", "/api/balance-history", "/api/fraud-alerts"]) assert.equal((await open(api)).status, 401, api);
  console.log("  ok landing, About, private pages, and API routes");
  const realLanding = await (await real.open("/")).text();
  assert.match(realLanding, /href="\/sign-up"/);
  assert.ok(!realLanding.includes("WakeOnOpen") && !(await codeFor(real.open, realLanding)).includes("onrender.com"), "the real app's landing page wakes the detector");
  console.log("  ok the landing page with sign-in never wakes the detector");
  for (const tried of [await attempts(), await real.attempts()]) assert.equal(tried, "", "the server tried to connect to something");
  console.log("The demo works with no settings, and the server connected to nothing.");
} finally {
  for (const server of servers) server.kill();
  for (const copy of copies) if (process.argv.includes("--keep")) console.log(`Kept ${copy}`); else await rm(copy, { recursive: true, force: true });
}
