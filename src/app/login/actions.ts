"use server";

import { z } from "zod";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { logWarn } from "@/lib/logger";
import { accountStatusForEmail, recordSuccessfulLogin } from "@/lib/account-status";
import {
  RATE_LIMITS,
  bucketFor,
  checkRateLimits,
  clearRateLimitHits,
  clientIpFrom,
  recordRateLimitHits,
} from "@/lib/rate-limit";

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

export async function login(formData: FormData) {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    redirect("/login?error=invalid");
  }

  const ip = clientIpFrom(await headers());
  const emailBucket = bucketFor.loginEmail(parsed.data.email);
  const ipBucket = bucketFor.loginIp(ip);

  // Checked before the attempt, not after: the point is to stop the guess from
  // reaching Supabase at all. Only failures are recorded (below), so signing in
  // correctly never spends any of the budget.
  //
  // No fail-open path if this query throws. The limiter shares the database
  // every page already depends on, so "the limiter is unavailable" and "the app
  // is unavailable" are the same outage — degrading to unlimited password
  // guesses would give up the one thing this protects in exchange for nothing.
  const limit = await checkRateLimits([
    { bucket: emailBucket, rule: RATE_LIMITS.loginEmail },
    { bucket: ipBucket, rule: RATE_LIMITS.loginIp },
  ]);

  if (!limit.allowed) {
    logWarn("Sign-in throttled", { email: parsed.data.email, ip, bucket: limit.exceeded });
    redirect(`/login?error=throttled&wait=${Math.ceil(limit.retryAfterSeconds / 60)}`);
  }

  const supabase = await createClient();
  const { data: signIn, error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    await recordRateLimitHits([emailBucket, ipBucket]);

    // A suspended account is banned at Supabase, so it fails here with the same
    // "invalid credentials" as a wrong password. Telling those two apart is the
    // difference between a colleague trying their password four more times and
    // one who knows to call their manager.
    //
    // The trade-off, stated plainly: this confirms an address belongs to a
    // suspended account to whoever asked. That is a mild enumeration signal.
    // It is accepted because this is an invite-only internal tool where the
    // staff list is not a secret from anyone who can reach the login page, the
    // rate limiter still bounds how fast the question can be asked, and the
    // alternative is a locked-out employee with no idea why.
    const account = await accountStatusForEmail(parsed.data.email);

    if (account && !account.deletedAt && account.status === "suspended") {
      logWarn("Suspended account sign-in attempt", { email: parsed.data.email, ip });
      redirect("/login?error=suspended");
    }

    // Logged so a burst of failures against one account is visible. The email
    // is enough to investigate; the password never leaves this function.
    logWarn("Failed sign-in", { email: parsed.data.email, ip, reason: error.message });
    redirect("/login?error=credentials");
  }

  // Belt and braces. The ban above is what actually stops a suspended user, but
  // it is applied at Supabase and this check is applied here, so a failure to
  // ban (an admin API error that was logged and swallowed) cannot silently
  // leave someone with a working login. Also covers an account removed while a
  // password was in flight.
  const account = await accountStatusForEmail(parsed.data.email);

  if (account && (account.deletedAt || account.status === "suspended")) {
    await supabase.auth.signOut();
    logWarn("Signed out a suspended or removed account at login", {
      email: parsed.data.email,
      ip,
    });
    redirect("/login?error=suspended");
  }

  // Proved they own the account, so the failures leading up to this were theirs
  // — a fumbled password should not leave someone one typo from a lockout for
  // the rest of the window. The IP bucket is deliberately left alone: it exists
  // to bound a spray across many accounts, and one success does not clear that.
  await clearRateLimitHits([emailBucket]);

  // First login is what turns an invited account into an active one — no
  // manager confirms it and nothing has to be clicked. Also stamps last login
  // for the employee list. Never throws; see recordSuccessfulLogin.
  if (signIn.user) {
    await recordSuccessfulLogin(signIn.user.id);
  }

  redirect("/clients");
}
