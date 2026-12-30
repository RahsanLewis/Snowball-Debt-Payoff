// Runs the example purchases on the demo's Try a purchase page through the fraud detector's own code on
// this computer, and saves what it answers in src/demo/saved-examples.json. The page shows those while
// the live detector is asleep. Free, and never calls the live detector or an LLM.
//
//   node scripts/save-demo-examples.mjs <path to the machine-learning-fraud-detector repository>
//
// That copy must be exactly the detector's current main branch on GitHub, with its .venv installed. It
// is only read and run, never changed. Run this again whenever the detector, its demo shopper, or the
// examples change. Commit the file it writes; never edit it.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { EXAMPLES, readScore, toRequest } from "../src/demo/purchase-result.ts";

const stop = (message) => { console.error(message); process.exit(1); };
const detector = process.argv[2] && path.resolve(process.argv[2]);
if (!detector) stop("Give the path to the machine-learning-fraud-detector repository.");

const git = (...args) => execFileSync("git", ["-C", detector, ...args], { encoding: "utf8" }).trim();
const commit = git("rev-parse", "HEAD");
if (git("status", "--porcelain")) stop("Nothing saved: the detector's folder has changes that aren't committed.");
if (git("ls-remote", "origin", "refs/heads/main").split(/\s/)[0] !== commit) stop("Nothing saved: the detector's folder isn't at its current main branch on GitHub.");

const port = await new Promise((resolve) => { const probe = createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`;
const server = spawn(path.join(detector, ".venv/bin/python"), ["-m", "uvicorn", "fraud_detector.demo_api:create_demo_app", "--factory", "--no-access-log", "--host", "127.0.0.1", "--port", String(port)],
  { cwd: detector, env: { PATH: process.env.PATH, HOME: process.env.HOME, PYTHONPATH: path.join(detector, "src"), PYTHONDONTWRITEBYTECODE: "1" }, stdio: ["ignore", "ignore", "inherit"] });
server.on("error", () => stop("Nothing saved: the detector didn't start. Is its .venv installed?"));
process.on("exit", () => server.kill());

for (let left = 60; ; left--) {
  if (await fetch(`${base}/health`).then((response) => response.json(), () => null).then((health) => health?.model_loaded)) break;
  if (!left || server.exitCode !== null) stop("Nothing saved: the detector didn't start.");
  await new Promise((resolve) => setTimeout(resolve, 500));
}

const examples = [];
for (const { label, note, purchase } of EXAMPLES) {
  const sent = toRequest(purchase);
  const response = await fetch(`${base}/demo/score`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sent) });
  const answer = await response.json();
  if (!response.ok || !readScore(answer) || typeof answer.large_purchase_rule_applied !== "boolean") stop(`Nothing saved: ${label} ${note} got an answer this app doesn't understand.`);
  examples.push({ sent, answer });
  console.log(`${label} ${note}: score ${answer.score}, flagged: ${answer.alert}${answer.habit_rule_applied ? ", stopped by the habit rule" : ""}${answer.large_purchase_rule_applied ? ", by the large purchase rule" : ""}`);
}

const now = new Date();
const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
const saved = { day, detectorCommit: commit, examples };
const savedSha256 = createHash("sha256").update(JSON.stringify(saved)).digest("hex");
await writeFile(new URL("../src/demo/saved-examples.json", import.meta.url), `${JSON.stringify({ ...saved, savedSha256 }, null, 2)}\n`);
console.log(`\nSaved to src/demo/saved-examples.json from detector commit ${commit.slice(0, 7)}.`);
process.exit(0);
