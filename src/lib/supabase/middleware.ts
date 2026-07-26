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

const PUBLIC_PATHS = ["/login"];

export { USER_ID_HEADER, USER_SIG_HEADER };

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

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isPublicPath = PUBLIC_PATHS.some((path) => request.nextUrl.pathname.startsWith(path));

  if (!user && !isPublicPath) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (user) {
    const signature = await signUserId(user.id);

    // Unsigned means AUTH_FORWARD_SECRET is not configured. Forward nothing
    // rather than an id the page would refuse anyway — the page then does the
    // full Auth check itself.
    if (signature) {
      request.headers.set(USER_ID_HEADER, user.id);
      request.headers.set(USER_SIG_HEADER, signature);
    }

    // Rebuild so the mutated request headers reach the page.
    response = NextResponse.next({ request });
  }

  return response;
}
