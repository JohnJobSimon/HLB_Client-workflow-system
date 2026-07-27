// Integrity for the user id the proxy forwards to the page it wraps.
//
// Why this exists: the proxy validates the Supabase session and passes the
// resulting user id on a request header so the page does not repeat the ~300ms
// Auth round trip. On its own that header is just a string an attacker can also
// send. It was safe only because the proxy deletes any inbound copy first — a
// guarantee living in a different file, and one that silently disappears the
// moment somebody adds "api|" to the proxy matcher (the most commonly
// copy-pasted Next.js matcher does exactly that). Verified: with that matcher,
// a forged header alone authenticates a request with no cookie at all.
//
// So the id is now stamped with an HMAC the client cannot compute. The page
// recomputes it; a mismatch means "not stamped by our proxy" and the caller
// falls back to a real Supabase Auth check. The header is a fast path, never
// the source of truth.
//
// Signing the id alone (no nonce or timestamp) is sufficient: these are request
// headers travelling proxy -> page inside the server, never present on any
// response, so there is no captured pair for an attacker to replay.
//
// Web Crypto is used rather than node:crypto because this module is imported by
// both the proxy (Edge runtime on Vercel) and the page (Node runtime), and it
// is the only implementation present in both.

export const USER_ID_HEADER = "x-authenticated-user-id";
export const USER_SIG_HEADER = "x-authenticated-user-sig";

const encoder = new TextEncoder();

let cachedKey: Promise<CryptoKey> | null = null;

function getKey(): Promise<CryptoKey> | null {
  const secret = process.env.AUTH_FORWARD_SECRET;

  // No secret configured — fail closed. Callers treat "cannot sign" as
  // "cannot verify" and do the full Auth check, which is correct, just slower.
  if (!secret) {
    return null;
  }

  cachedKey ??= crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  return cachedKey;
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// Compares without leaking where two values first differ. Overkill for a
// server-to-server header, but the cost is a loop over 64 characters.
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }

  return difference === 0;
}

export async function signUserId(userId: string): Promise<string | null> {
  const key = getKey();
  if (!key) {
    return null;
  }

  return toHex(await crypto.subtle.sign("HMAC", await key, encoder.encode(userId)));
}

export async function isForwardedIdTrustworthy(
  userId: string | null,
  signature: string | null,
): Promise<boolean> {
  if (!userId || !signature) {
    return false;
  }

  const expected = await signUserId(userId);
  if (!expected) {
    return false;
  }

  return timingSafeEqual(expected, signature);
}
