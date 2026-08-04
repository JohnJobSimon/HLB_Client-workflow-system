"use client";

// Where every emailed link lands: invitations and password resets.
//
// WHY THIS IS A CLIENT COMPONENT, and why /auth/confirm was not enough.
//
// Supabase's *default* email templates send the recipient to its own
// /auth/v1/verify endpoint. Supabase verifies the token itself and then
// redirects the browser to our redirect_to with the session in the URL
// **fragment**:
//
//   /auth/callback#access_token=…&refresh_token=…&type=invite
//
// A fragment is never transmitted to the server. /auth/confirm is a route
// handler, so it saw an empty query string, concluded the link had no token,
// and sent the visitor to "that link has expired" — for a link they had just
// received. That is what happened to the first real invitation, and the same
// bug silently applied to every password reset ever sent, because both use the
// same default templates. It could not be caught locally: it needs a real email
// to exist, and generateLink was never traced.
//
// So the session has to be established in the browser, which is the only place
// that can read the fragment. The @supabase/ssr browser client writes the same
// cookies the server reads, so once setSession resolves, the rest of the app is
// signed in exactly as if the server had done it.
//
// All three shapes are handled here rather than only the one this project
// happens to be configured for, because which one arrives depends on Supabase
// dashboard settings that can change without anybody touching this repository:
//
//   fragment tokens  default templates (implicit flow)  — the common case
//   ?code            PKCE flow
//   ?token_hash&type templates customised to use {{ .TokenHash }}
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { safeInternalPath } from "@/lib/safe-path";
import { AuthNotice, AuthShell } from "@/components/AuthShell";

// Mirrors otpTypeSchema on the server. Kept as a plain list because this runs in
// the browser and a bad value here only ever means "send them to ask for a new
// link" — the token is verified by Supabase either way.
const OTP_TYPES = ["recovery", "invite", "signup", "email", "magiclink"];

export default function AuthCallbackPage() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  // React 18/19 run effects twice in development. Establishing a session is not
  // idempotent — the second call can consume an already-used token and report a
  // failure for a link that worked — so this runs at most once.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    (async () => {
      const supabase = createClient();
      const query = new URLSearchParams(window.location.search);
      const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));

      const accessToken = fragment.get("access_token");
      const refreshToken = fragment.get("refresh_token");
      const code = query.get("code");
      const tokenHash = query.get("token_hash");
      const type = query.get("type") ?? fragment.get("type") ?? "";

      let failure: string | null = null;

      if (accessToken && refreshToken) {
        const { error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        failure = error?.message ?? null;
      } else if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        failure = error?.message ?? null;
      } else if (tokenHash && OTP_TYPES.includes(type)) {
        const { error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: type as "recovery",
        });
        failure = error?.message ?? null;
      } else {
        failure = "Link is missing its token";
      }

      if (failure) {
        // Expected more often than not: these links are single-use and expire in
        // an hour, so most failures here are simply a stale email.
        setFailed(true);
        router.replace("/forgot-password?error=expired");
        return;
      }

      // Take the tokens out of the address bar before going anywhere. They are
      // live credentials until they expire, and leaving them in the fragment
      // leaves them in browser history and in anything the user pastes.
      window.history.replaceState(null, "", window.location.pathname);

      // An invited employee has no password yet — Supabase created the account
      // without one — so they go to the page that sets a first one. A recovery
      // link carries ?next explicitly. Both are re-checked by safeInternalPath,
      // because `next` comes off a URL the recipient could have edited.
      const requested = query.get("next");
      const destination = requested
        ? safeInternalPath(requested, "/dashboard")
        : type === "invite"
          ? "/reset-password?welcome=1"
          : "/reset-password";

      router.replace(destination);
    })();
  }, [router]);

  return (
    <AuthShell title="Signing you in" subtitle="One moment">
      <div className="flex flex-col items-center gap-3 p-6">
        {failed ? (
          <AuthNotice tone="error">
            That link has expired or has already been used. Redirecting you…
          </AuthNotice>
        ) : (
          <p className="flex items-center gap-2 text-sm text-ink-muted">
            <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" />
            Verifying your link…
          </p>
        )}
        {/* If JavaScript is unavailable the effect above never runs, so the page
            would sit here forever with no explanation. */}
        <noscript>
          <span className="text-sm text-ink-muted">
            This page needs JavaScript to complete sign-in. Enable it and open the link again.
          </span>
        </noscript>
      </div>
    </AuthShell>
  );
}
