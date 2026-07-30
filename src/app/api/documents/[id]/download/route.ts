// Generates a short-lived signed URL for a document's file and redirects to
// it. The Prisma lookup runs through withRLS so a document the caller can't
// see (per the documents RLS policies) 404s before we ever touch Storage.
import { z } from "zod";
import { NextResponse } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { getAuthUserId, withAuth } from "@/lib/current-user";
import { createClient as createSupabaseClient } from "@/lib/supabase/server";
import { logError, logWarn } from "@/lib/logger";
import { RATE_LIMITS, bucketFor, consumeRateLimit } from "@/lib/rate-limit";

const documentIdSchema = z.uuid();

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // A non-uuid can only be a hand-typed or tampered URL. Answering 404 rather
  // than letting Prisma throw keeps it indistinguishable from a document the
  // caller simply is not allowed to see.
  const parsed = documentIdSchema.safeParse(id);
  if (!parsed.success) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    // Each call mints a signed URL, so this endpoint is the one place where a
    // loop — a runaway script, a stuck client — turns into Storage API calls
    // and egress. Bounded per user rather than per IP because the caller is
    // always authenticated by the time we get here.
    const userId = await getAuthUserId();
    const limit = await consumeRateLimit(bucketFor.download(userId), RATE_LIMITS.download);

    if (!limit.allowed) {
      logWarn("Document download throttled", { userId, documentId: parsed.data });
      return NextResponse.json(
        { error: "Too many requests" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }

    // Trashed work is unreachable here too: a document whose assignment (or
    // whose assignment's client) is in the trash 404s like any other document
    // the caller cannot see.
    const document = await withAuth((tx) =>
      tx.document.findFirst({
        where: {
          id: parsed.data,
          assignment: { deletedAt: null, client: { deletedAt: null } },
        },
      }),
    );

    if (!document || !document.fileUrl) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const supabase = await createSupabaseClient();
    const { data, error } = await supabase.storage
      .from("documents")
      .createSignedUrl(document.fileUrl, 60);

    if (error || !data) {
      logError("Could not sign document URL", error, { documentId: parsed.data });
      return NextResponse.json({ error: "Could not prepare the download" }, { status: 500 });
    }

    return NextResponse.redirect(data.signedUrl);
  } catch (error) {
    // getAuthUserId() redirects to /login by throwing when there is no session.
    // Without this rethrow the catch below turned that into a 500, so an
    // unauthenticated download looked like a server fault instead of a sign-in
    // prompt.
    unstable_rethrow(error);
    logError("Document download failed", error, { documentId: parsed.data });
    return NextResponse.json({ error: "Could not prepare the download" }, { status: 500 });
  }
}
