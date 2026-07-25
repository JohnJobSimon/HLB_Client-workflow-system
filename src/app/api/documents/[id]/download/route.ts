// Generates a short-lived signed URL for a document's file and redirects to
// it. The Prisma lookup runs through withRLS so a document the caller can't
// see (per the documents RLS policies) 404s before we ever touch Storage.
import { NextResponse } from "next/server";
import { withAuth } from "@/lib/current-user";
import { createClient as createSupabaseClient } from "@/lib/supabase/server";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const document = await withAuth((tx) => tx.document.findUnique({ where: { id } }));

  if (!document || !document.fileUrl) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const supabase = await createSupabaseClient();
  const { data, error } = await supabase.storage
    .from("documents")
    .createSignedUrl(document.fileUrl, 60);

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "Could not sign URL" }, { status: 500 });
  }

  return NextResponse.redirect(data.signedUrl);
}
