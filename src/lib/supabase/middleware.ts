// Refreshes the Supabase session cookie on every request, redirects signed-out
// users to /login, and forwards the validated user id to the page it wraps.
// Called from src/proxy.ts.
//
// Why forward the id: getUser() validates the JWT against Supabase Auth over
// the network (~300ms). This runs on every request already, so the page
// underneath would otherwise pay for a second identical call just to learn who
// it is rendering for.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = ["/login"];

// Only ever set by this file. Any value arriving from the client is stripped
// below before validation, so a page can trust what it reads here.
export const USER_ID_HEADER = "x-authenticated-user-id";

export async function updateSession(request: NextRequest) {
  request.headers.delete(USER_ID_HEADER);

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
    request.headers.set(USER_ID_HEADER, user.id);
    // Rebuild so the mutated request headers reach the page.
    response = NextResponse.next({ request });
  }

  return response;
}
