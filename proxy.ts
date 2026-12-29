import { createServerClient } from "@supabase/ssr";
import { DEFAULT_PREFS, PREFS_COOKIE, serializePrefs, type Lang } from "@/lib/prefs";
import { IMP_COOKIE, verifyImpersonationForWriteBlock } from "@/lib/impersonation";
import { NextResponse, type NextRequest } from "next/server";

export const UID_HEADER = "x-medix-uid";
export const AAL_HEADER = "x-medix-aal";

const VIEW_ONLY_MESSAGE = "אתה במצב צפייה כמנהל, ולכן אי אפשר לערוך פרטים.";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(list) {
          list.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  const { data } = await supabase.auth.getClaims();
  const signedIn = !!data?.claims?.sub;
  const isLogin = request.nextUrl.pathname.startsWith("/login");
  const path = request.nextUrl.pathname;
  const isPublic = isLogin || path.startsWith("/invite/") || path.startsWith("/join/") || path.startsWith("/reset/") || path.startsWith("/forgot") || path.startsWith("/accessibility") || path.startsWith("/privacy") || path === "/api/keepalive";

  // "View as" is read-only by default: an admin viewing a patient/staff/doctor account cannot write
  // on their behalf. Set VIEW_AS_READ_ONLY=0 in Vercel only for a deliberate, temporary exception
  // (e.g. end-to-end testing against a non-production clinic) — never as the normal running mode,
  // since this is what stands between "view as" and a full account takeover of any real user.
  // Signing out is never blocked (see app/logout/route.ts): a stale "view as" session must always be escapable.
  if (process.env.VIEW_AS_READ_ONLY !== "0" && signedIn && request.method === "POST" && !isLogin && path !== "/logout") {
    // Verified by signature rather than by re-decoding the cookie's JSON by hand (a previous
    // version of this check parsed the unsigned payload directly). Deliberately ignores the
    // cookie's own `exp`: the underlying Supabase session created for "view as" outlives it, so
    // this restriction must keep applying even once the cookie is stale, not fall away with it.
    const imp = verifyImpersonationForWriteBlock(request.cookies.get(IMP_COOKIE)?.value);
    if (imp && imp.target === data?.claims?.sub) {
      // Answer in the format a server action expects, so the page shows a message instead of an error page:
      // the action "returns" { error }, and the header tells the client to open the explanation popup.
      const flight = `0:{"a":"$@1"}\n1:${JSON.stringify({ error: VIEW_ONLY_MESSAGE })}\n`;
      return new NextResponse(flight, { status: 200, headers: { "content-type": "text/x-component", "x-view-as-blocked": "1" } });
    }
  }

  if (!signedIn && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  // `error` is set when a signed-in user has no profile; don't bounce them back, or we loop forever.
  if (signedIn && isLogin && !request.nextUrl.searchParams.has("error")) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  // The session was verified once, here. Pass the result to the page so it does not verify it again
  // (that is a network round trip on every request for projects that still use the shared JWT secret).
  // Any value sent by the browser is discarded first, so these headers can only come from this function.
  const forwarded = new Headers(request.headers);
  forwarded.delete(UID_HEADER);
  forwarded.delete(AAL_HEADER);
  forwarded.set("x-medix-path", request.nextUrl.pathname);
  if (signedIn && data?.claims?.sub) {
    forwarded.set(UID_HEADER, data.claims.sub);
    forwarded.set(AAL_HEADER, String((data.claims as { aal?: string }).aal ?? "aal1"));
  }
  // A link from the clinic can carry ?lang=xx: a person who has not chosen a language yet sees the page in it.
  const wanted = request.nextUrl.searchParams.get("lang");
  const langCookie = wanted && ["he", "en", "ru", "ar"].includes(wanted) && !request.cookies.has(PREFS_COOKIE) ? wanted : null;
  if (langCookie) {
    const value = serializePrefs({ ...DEFAULT_PREFS, lang: langCookie as Lang });
    forwarded.set("cookie", [forwarded.get("cookie"), `${PREFS_COOKIE}=${value}`].filter(Boolean).join("; "));
  }
  const next = NextResponse.next({ request: { headers: forwarded } });
  if (langCookie) next.cookies.set(PREFS_COOKIE, JSON.stringify({ ...DEFAULT_PREFS, lang: langCookie as Lang }), { path: "/", maxAge: 31536000, sameSite: "lax" });
  response.cookies.getAll().forEach((c) => next.cookies.set(c));
  return next;
}

export const config = {
  // The icons, share image and manifest must load without signing in (home screen, WhatsApp previews).
  // sw.js must too: the service worker has to register before the browser knows whether anyone is
  // signed in, and a redirect response breaks registration outright (wrong MIME type, not JS).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|opengraph-image.png|twitter-image.png|manifest.webmanifest|icon-192.png|icon-512.png|sw.js).*)"],
};
