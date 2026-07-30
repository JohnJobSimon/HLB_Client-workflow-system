"use server";

import { z } from "zod";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { logWarn } from "@/lib/logger";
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
  const { error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    await recordRateLimitHits([emailBucket, ipBucket]);

    // Logged so a burst of failures against one account is visible. The email
    // is enough to investigate; the password never leaves this function.
    logWarn("Failed sign-in", { email: parsed.data.email, ip, reason: error.message });
    redirect("/login?error=credentials");
  }

  // Proved they own the account, so the failures leading up to this were theirs
  // — a fumbled password should not leave someone one typo from a lockout for
  // the rest of the window. The IP bucket is deliberately left alone: it exists
  // to bound a spray across many accounts, and one success does not clear that.
  await clearRateLimitHits([emailBucket]);

  redirect("/clients");
}
