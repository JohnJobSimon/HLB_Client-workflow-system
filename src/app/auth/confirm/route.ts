// Turns the one-time token in an emailed link into a session, then sends the
// visitor where the link was for — /reset-password after a password reset,
// /dashboard after an invite.
//
// Two shapes arrive here because Supabase's link format depends on how the
// project is configured, and a reset flow that silently works for only one of
// them is worse than one that works for neither:
//   - token_hash + type  — the default email templates
//   - code               — the PKCE flow
//
// Nothing here decides who the caller is. verifyOtp/exchangeCodeForSession do
// that at Supabase; this route only carries the answer into a cookie.
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { logWarn } from "@/lib/logger";
import { safeInternalPath } from "@/lib/site-url";
import { otpTypeSchema } from "@/lib/validation/auth";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const next = safeInternalPath(searchParams.get("next"), "/dashboard");
  const supabase = await createClient();

  const tokenHash = searchParams.get("token_hash");
  const parsedType = otpTypeSchema.safeParse(searchParams.get("type"));
  const code = searchParams.get("code");

  let failure: string | null = null;

  if (tokenHash && parsedType.success) {
    const { error } = await supabase.auth.verifyOtp({
      type: parsedType.data,
      token_hash: tokenHash,
    });
    failure = error?.message ?? null;
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    failure = error?.message ?? null;
  } else {
    failure = "Link is missing its token";
  }

  if (failure) {
    // Expected far more often than not: these links are single-use and expire
    // in an hour, so most failures here are simply a stale email. Logged at
    // warn, and the visitor is sent somewhere they can ask for a fresh one.
    logWarn("Auth link verification failed", { reason: failure, next });
    return NextResponse.redirect(new URL("/forgot-password?error=expired", request.url));
  }

  // An invited employee arrives here with a session but no password of their
  // own — Supabase created the account without one. Sending them to /dashboard
  // would work exactly once, until the session expired and they discovered they
  // had no way back in. /reset-password is the page that sets a first password
  // just as well as it replaces a forgotten one, so the invite lands there
  // unless the link explicitly asked for somewhere else.
  const destination =
    parsedType.success && parsedType.data === "invite" && !searchParams.get("next")
      ? "/reset-password?welcome=1"
      : next;

  return NextResponse.redirect(new URL(destination, request.url));
}
