const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const { NextRequest } = require("next/server.js");

// Supabase and Next's cookies are faked and count how often they're used.
const used = { supabase: 0, cookies: 0 };
globalThis.__noSettingsTest = {
  createServerClient: () => { used.supabase++; return { auth: { getClaims: async () => ({ data: { claims: { sub: "someone" } }, error: null }) } }; },
  cookies: async () => { used.cookies++; return { getAll: () => [], set: () => {} }; },
};
const fake = (source) => `data:text/javascript,const t=globalThis.__noSettingsTest;${encodeURIComponent(source)}`;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@supabase/ssr") return { url: fake("export const createServerClient=(...a)=>t.createServerClient(...a);"), shortCircuit: true };
    if (specifier === "next/headers") return { url: fake("export const cookies=()=>t.cookies();"), shortCircuit: true };
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier.startsWith("@/")) return nextResolve(pathToFileURL(path.join(__dirname, "..", specifier.slice(2)) + ".ts").href, context);
    return nextResolve(specifier, context);
  },
});
const { proxy } = require("../proxy.ts");
const { currentUser, requireUser } = require("./auth.ts");
hooks.deregister();

const NAMES = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"];
const settings = (on) => { for (const name of NAMES) if (on) process.env[name] = "https://example.supabase.co"; else delete process.env[name]; };
const visit = async (to) => (await proxy(new NextRequest(`https://snowball.example${to}`, { headers: { cookie: "sb-example-auth-token=made-up" } }))).headers.get("location");
beforeEach(() => { settings(false); used.supabase = 0; used.cookies = 0; });

test("without settings nobody is signed in, and anything that needs a person is refused", async () => {
  assert.equal(await currentUser(), null);
  await assert.rejects(requireUser(), { status: 401 });
  settings(true);
  assert.equal((await currentUser()).id, "someone");
});

test("without settings, private and sign-in pages lead to the landing page, and public ones open", async () => {
  for (const page of ["/cards", "/cards/abc", "/plan", "/account", "/alerts", "/oauth", "/reset-password", "/sign-in?next=/plan", "/sign-up", "/forgot-password"]) assert.equal(await visit(page), "https://snowball.example/", page);
  for (const page of ["/", "/about", "/demo", "/demo/plan"]) assert.equal(await visit(page), null, page);
  assert.equal(used.supabase, 0);
});

test("the demo never reads a session, even with settings and a sign-in cookie", async () => {
  settings(true);
  for (const page of ["/demo", "/demo/plan", "/demo/cards/demo-store"]) assert.equal(await visit(page), null, page);
  assert.equal(used.supabase, 0);
  await visit("/demonstration");
  assert.equal(used.supabase, 1, "only the demo's own address is skipped");
});
