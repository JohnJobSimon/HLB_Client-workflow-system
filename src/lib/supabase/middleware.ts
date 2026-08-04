// Refreshes the Supabase session cookie on every request, redirects signed-out
// users to /login, and forwards the validated user id to the page it wraps.
// Called from src/proxy.ts.
//
// Why forward the id: getUser() validates the JWT against Supabase Auth over
// the network (~300ms). This runs on every request already, so the page
// underneath would otherwise pay for a second identical call just to learn who
// it is rendering for.
//
// The id travels with an HMAC signature (see lib/auth-forward.ts) so the page
// can tell a header we stamped from one a client sent. Deleting inbound copies
// below is still the first line of defence; the signature is what makes the
// page safe if this proxy ever stops running for some route.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { USER_ID_HEADER, USER_SIG_HEADER, signUserId } from "@/lib/auth-forward";

// Reachable without a session, by necessity: someone who has forgotten their
// password has no session to arrive with, and /auth/confirm is the route that
// turns their emailed token into one.
//
// /reset-password is deliberately NOT here. By the time it renders,
// /auth/confirm has established a session, so the ordinary gate below is what
// keeps a stranger off the page that sets a password.
// /auth/callback must be here for the same reason /auth/confirm is: it is the
// page that turns an emailed link into a session, so by definition the visitor
// has no session when they arrive. Gating it would bounce every invitation and
// every password reset to /login.
const PUBLIC_PATHS = [
  "/login",
  "/forgot-password",
  "/auth/confirm",
  "/auth/callback",
  "/robots.txt",
];

export { USER_ID_HEADER, USER_SIG_HEADER };

// Validating a token costs a network call to Supabase Auth (~200ms measured
// from here). One click does not make one request: the router prefetches the
// links on the page it lands on, so a single navigation was paying that four
// times over — for the same unchanged token.
//
// So a successful validation is remembered for a short while, keyed by the
// token it validated. A different or refreshed token misses and is validated
// properly; the same token within the window is taken as already checked.
//
// What this costs: a session revoked at Supabase (admin sign-out, user deleted)
// keeps working for up to a minute. Signing out in the app clears the cookie,
// so that path is immediate, and RLS still decides what any session can
// actually see. Entries near expiry are not served from here at all, so token
// refresh still happens through getUser() as before.
const VALIDATION_TTL_MS = 60_000;
const REFRESH_MARGIN_MS = 120_000;
const validatedTokens = new Map<string, { userId: string; checkedAt: number }>();

// The raw token is a bearer credential; its digest is enough to key on.
async function tokenKey(accessToken: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function recentlyValidated(key: string): string | null {
  const entry = validatedTokens.get(key);

  if (!entry) {
    return null;
  }

  if (Date.now() - entry.checkedAt > VALIDATION_TTL_MS) {
    validatedTokens.delete(key);
    return null;
  }

  return entry.userId;
}

export async function updateSession(request: NextRequest) {
  request.headers.delete(USER_ID_HEADER);
  request.headers.delete(USER_SIG_HEADER);

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  // getSession() only reads and decodes the cookie — no network — so it is used
  // to get at the token, never to decide who the caller is. That decision still
  // comes from getUser(), or from a getUser() answer for this exact token that
  // is under a minute old.
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const expiresInMs = session?.expires_at ? session.expires_at * 1000 - Date.now() : 0;
  const key = session && expiresInMs > REFRESH_MARGIN_MS ? await tokenKey(session.access_token) : null;
  const knownUserId = key ? recentlyValidated(key) : null;

  let userId = knownUserId;

  if (!userId) {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    userId = user?.id ?? null;

    if (userId && key) {
      validatedTokens.set(key, { userId, checkedAt: Date.now() });
    }
  }

  const isPublicPath = PUBLIC_PATHS.some((path) => request.nextUrl.pathname.startsWith(path));

  if (!userId && !isPublicPath) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (userId) {
    const signature = await signUserId(userId);

    // Unsigned means AUTH_FORWARD_SECRET is not configured. Forward nothing
    // rather than an id the page would refuse anyway — the page then does the
    // full Auth check itself.
    if (signature) {
      request.headers.set(USER_ID_HEADER, userId);
      request.headers.set(USER_SIG_HEADER, signature);
    }

    // Rebuild so the mutated request headers reach the page.
    response = NextResponse.next({ request });
  }

  return response;
}
