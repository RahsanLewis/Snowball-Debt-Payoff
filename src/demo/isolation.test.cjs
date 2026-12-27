const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

// What the demo's pages can reach, followed import by import through the source. Type-only imports
// are left out because they don't exist when the code runs.
const src = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(file, "utf8");
const filesUnder = (folder) => fs.readdirSync(folder, { recursive: true }).map((name) => path.join(folder, name)).filter((file) => /\.tsx?$/.test(file));
const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

function importsOf(text) {
  const found = [];
  for (const [, clause, from] of text.matchAll(/^\s*(?:import|export)\s+([^;"']*?)\s*from\s*["']([^"']+)["']/gm)) if (!/^type\b/.test(clause)) found.push(from);
  for (const [, from] of text.matchAll(/^\s*import\s*["']([^"']+)["']/gm)) found.push(from);
  for (const [, from] of text.matchAll(/\b(?:import|require)\(\s*["']([^"']+)["']/g)) found.push(from);
  return found;
}
function reach(entries) {
  const files = new Set(), packages = new Set(), queue = [...entries];
  while (queue.length) {
    const file = queue.pop();
    if (files.has(file)) continue;
    files.add(file);
    if (!/\.tsx?$/.test(file)) continue;
    for (const name of importsOf(withoutComments(read(file)))) {
      if (!name.startsWith("@/") && !name.startsWith(".")) { packages.add(name); continue; }
      const base = name.startsWith("@/") ? path.join(src, name.slice(2)) : path.resolve(path.dirname(file), name);
      const target = [base, `${base}.ts`, `${base}.tsx`].find((option) => fs.existsSync(option) && fs.statSync(option).isFile());
      assert.ok(target, `${name}, imported by ${path.relative(src, file)}, wasn't found`);
      queue.push(target);
    }
  }
  return { files: [...files].map((file) => path.relative(src, file)), packages: [...packages] };
}
const demo = reach([path.join(src, "app/layout.tsx"), path.join(src, "app/not-found.tsx"), ...filesUnder(path.join(src, "app/(demo)"))]);

test("the demo loads only these packages: nothing for Plaid, the database, sign-in, email, or an LLM", () => {
  assert.deepEqual(demo.packages.sort(), ["next/font/google", "next/link", "next/navigation", "react", "recharts"]);
});

test("the demo reaches no server code, API helper, or detector client", () => {
  for (const file of ["lib/plaid.ts", "lib/store.ts", "lib/auth.ts", "lib/accounts.ts", "lib/supabase/server.ts", "lib/fraud-scoring.ts", "lib/fraud-alerts.ts", "lib/fraud-demo.ts",
    "lib/refresh-connections.ts", "lib/pace-check.ts", "lib/email.ts", "lib/fetch-json.ts", "db/client.ts", "components/connections-provider.tsx", "components/site-source.ts"]) {
    assert.ok(fs.existsSync(path.join(src, file)), `${file} moved: update this list`);
    assert.ok(!demo.files.includes(file), `the demo reaches ${file}`);
  }
});

test("no code the demo reaches can make a request, run on the server for it, or read a setting", () => {
  for (const file of demo.files.filter((name) => /\.tsx?$/.test(name))) {
    const code = withoutComments(read(path.join(src, file)));
    for (const forbidden of [/\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /EventSource/, /\/api\//, /["']use server["']/, /process\.env/, /document\.cookie/, /sessionStorage/]) {
      assert.doesNotMatch(code, forbidden, `${file} has ${forbidden}`);
    }
  }
});

test("the demo draws the real app's screens rather than copies", () => {
  for (const file of ["dashboard.tsx", "cards.tsx", "payoff-plan.tsx", "fraud-alerts.tsx", "charts.tsx", "balance-change.tsx", "about.tsx"]) assert.ok(demo.files.includes(`components/${file}`), file);
});

test("the same walk through the real app does find Plaid, sign-in, and the API helper", () => {
  const site = reach(filesUnder(path.join(src, "app/(site)")));
  for (const name of ["react-plaid-link", "@supabase/ssr"]) assert.ok(site.packages.includes(name), name);
  for (const file of ["lib/fetch-json.ts", "lib/auth.ts", "lib/store.ts"]) assert.ok(site.files.includes(file), file);
});
