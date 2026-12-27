import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { accountsAvailable } from "@/lib/accounts";

const signedInOnly = ["/cards", "/plan", "/account", "/reset-password"];
const signedOutOnly = ["/sign-in", "/sign-up", "/forgot-password"];
// Private pages that send signed-out visitors away themselves.
const selfGuarded = ["/alerts", "/oauth"];
const under = (path: string, roots: string[]) => roots.some((root) => path === root || path.startsWith(`${root}/`));

// Refreshes the Supabase session cookie on every request and keeps signed-out visitors off private pages.
// Pages and API routes still check the user themselves; this is not the only guard.
export async function proxy(request: NextRequest) {
  // The public demo is the same for everyone: its requests never read or refresh a session.
  if (under(request.nextUrl.pathname, ["/demo"])) return NextResponse.next();
  // Without sign-in set up, pages that need an account, and the ones for getting one, lead to the landing page.
  if (!accountsAvailable()) {
    return under(request.nextUrl.pathname, [...signedInOnly, ...signedOutOnly, ...selfGuarded])
      ? NextResponse.redirect(new URL("/", request.nextUrl)) : NextResponse.next();
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  const signedIn = typeof data?.claims?.sub === "string";
  const path = request.nextUrl.pathname;

  const redirect = (target: URL) => {
    const next = NextResponse.redirect(target);
    for (const cookie of response.cookies.getAll()) next.cookies.set(cookie);
    return next;
  };
  if (!signedIn && under(path, signedInOnly)) {
    const target = new URL("/sign-in", request.nextUrl);
    target.searchParams.set("next", `${path}${request.nextUrl.search}`);
    return redirect(target);
  }
  if (signedIn && under(path, signedOutOnly)) return redirect(new URL("/", request.nextUrl));
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
