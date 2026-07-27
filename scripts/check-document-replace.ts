// Verifies that replacing an uploaded document works, using the same Storage
// call the app makes — upload(path, file, { upsert: true }) through the user's
// own session, so Storage RLS is what is being tested.
//
// Before the documents_storage_update_policy migration the second upload failed
// with "new row violates row-level security policy": the bucket had
// select/insert/delete policies but no update, and an upsert over an existing
// object is an UPDATE.
//
// Also checks the two things "replaced, not orphaned" can mean, because the
// app's object path embeds the original filename:
//     <assignment_id>/<document_id>-<file name>
// so re-uploading under the SAME filename overwrites in place, while a
// DIFFERENT filename lands on a new path and leaves the previous object behind.
//
// Run: npx tsx scripts/check-document-replace.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

interface Fixture {
  users: { label: string; email: string; password: string; id: string }[];
  assignmentId: string;
  documentId: string;
}

let failures = 0;

function assert(ok: boolean, description: string, detail: string) {
  console.log(`  ${ok ? "✓" : "✗"} ${description} — ${detail}`);
  if (!ok) failures += 1;
}

async function sessionFor(email: string, password: string) {
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);
  return client;
}

async function main() {
  const raw = execFileSync("npx", ["tsx", "prisma/seed-rls-test-users.ts"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const jsonStart = raw.lastIndexOf("\n{");
  const fixture: Fixture = JSON.parse(raw.slice(jsonStart === -1 ? raw.indexOf("{") : jsonStart + 1));
  const [a, b] = fixture.users;

  const asA = await sessionFor(a.email, a.password);
  const asB = await sessionFor(b.email, b.password);
  const folder = fixture.assignmentId;

  // Mirrors uploadDocumentFile()'s path construction exactly.
  const pathFor = (fileName: string) => `${folder}/${fixture.documentId}-${fileName}`;

  async function folderContents(): Promise<string[]> {
    const { data, error } = await asA.storage.from("documents").list(folder);
    if (error) throw error;
    return (data ?? []).map((entry) => entry.name).sort();
  }

  async function contentAt(path: string): Promise<string> {
    const { data, error } = await asA.storage.from("documents").download(path);
    if (error) throw error;
    return await data.text();
  }

  // Start from a known state: remove anything the seed left behind.
  const existing = await folderContents();
  if (existing.length > 0) {
    await asA.storage.from("documents").remove(existing.map((name) => `${folder}/${name}`));
  }

  console.log("SAME FILENAME — the replace case\n");

  const stable = pathFor("licence.pdf");

  const first = await asA.storage
    .from("documents")
    .upload(stable, new Blob(["VERSION ONE"], { type: "text/plain" }), { upsert: true });
  assert(!first.error, "first upload (INSERT) succeeds", first.error?.message ?? "ok");

  const second = await asA.storage
    .from("documents")
    .upload(stable, new Blob(["VERSION TWO"], { type: "text/plain" }), { upsert: true });
  assert(
    !second.error,
    "second upload to same path (UPDATE) succeeds",
    second.error?.message ?? "ok — this is what the migration fixed",
  );

  const body = await contentAt(stable);
  assert(body === "VERSION TWO", "content is the new version", `read "${body}"`);

  const afterReplace = await folderContents();
  assert(
    afterReplace.length === 1,
    "exactly one object remains (replaced in place, not orphaned)",
    `${afterReplace.length}: ${afterReplace.join(", ")}`,
  );

  console.log("\nDIFFERENT FILENAME — what the app does when the file is renamed\n");

  const renamed = pathFor("licence-v2.pdf");
  const third = await asA.storage
    .from("documents")
    .upload(renamed, new Blob(["VERSION THREE"], { type: "text/plain" }), { upsert: true });
  assert(!third.error, "upload under a new filename succeeds", third.error?.message ?? "ok");

  const afterRename = await folderContents();
  console.log(`    folder now holds ${afterRename.length}: ${afterRename.join(", ")}`);
  if (afterRename.length === 1) {
    console.log("  ✓ old object was removed");
  } else {
    console.log(
      "  ! old object still present — the path embeds the filename, so a rename\n" +
        "    leaves the previous file behind. Not a security issue (same access\n" +
        "    rules apply to both), but storage grows. Reported, not fixed.",
    );
  }

  console.log("\nACCESS — the new UPDATE policy must not widen anything\n");

  const bWrite = await asB.storage
    .from("documents")
    .upload(stable, new Blob(["INTRUDER"], { type: "text/plain" }), { upsert: true });
  assert(
    Boolean(bWrite.error),
    "Employee B cannot overwrite a file under A's assignment",
    bWrite.error?.message ?? "SUCCEEDED — policy is too permissive",
  );

  const stillOurs = await contentAt(stable);
  assert(stillOurs === "VERSION TWO", "A's file is untouched after B's attempt", `read "${stillOurs}"`);

  // Leave the fixture as the RLS test expects: one object, matching file_url.
  await asA.storage.from("documents").remove([renamed]);

  console.log(failures === 0 ? "\nPASS" : `\nFAIL (${failures})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
