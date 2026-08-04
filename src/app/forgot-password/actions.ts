"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { logInfo, logWarn } from "@/lib/logger";
import { siteOrigin } from "@/lib/site-url";
import { passwordResetRequestSchema } from "@/lib/validation/auth";
import {
  RATE_LIMITS,
  bucketFor,
  checkRateLimits,
  clientIpFrom,
  recordRateLimitHits,
} from "@/lib/rate-limit";

export async function requestPasswordReset(formData: FormData) {
  const parsed = passwordResetRequestSchema.safeParse({ email: formData.get("email") });

  if (!parsed.success) {
    redirect("/forgot-password?error=invalid");
  }

  const { email } = parsed.data;
  const ip = clientIpFrom(await headers());
  const emailBucket = bucketFor.passwordResetEmail(email);
  const ipBucket = bucketFor.passwordResetIp(ip);

  // Tighter than the login budget on purpose. Every request here sends a real
  // email to a real person, so an unbounded endpoint is a way to flood a
  // colleague's inbox from outside the company — and it burns the sending
  // domain's reputation while doing it.
  const limit = await checkRateLimits([
    { bucket: emailBucket, rule: RATE_LIMITS.passwordResetEmail },
    { bucket: ipBucket, rule: RATE_LIMITS.passwordResetIp },
  ]);

  if (!limit.allowed) {
    logWarn("Password reset throttled", { email, ip, bucket: limit.exceeded });
    // Same destination as success. A throttle message here would answer
    // "does this address have an account?" for anyone willing to ask twice.
    redirect("/forgot-password?sent=1");
  }

  await recordRateLimitHits([emailBucket, ipBucket]);

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${await siteOrigin()}/auth/callback?next=/reset-password`,
  });

  // Logged, never shown. Whether an address is registered, and whether sending
  // failed, are both facts about the account — the page says the same thing
  // either way so the form cannot be used to enumerate the firm's staff.
  if (error) {
    logWarn("Password reset email not sent", { email, reason: error.message });
  } else {
    logInfo("Password reset email requested", { email });
  }

  redirect("/forgot-password?sent=1");
}
