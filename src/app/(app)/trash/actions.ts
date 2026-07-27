"use server";

// Restoring and permanent deletion — the two things only the trash can do.
//
// Restore is the reverse of the stamp: clear deleted_at and the row is back in
// every list. Purging is the only operation in the app that destroys anything,
// which is why it lives behind two steps (trash, then purge) rather than one
// button on a detail page.
//
// What a purge takes with it: deleting an assignment cascades to its stages and
// documents in the database (see schema.prisma), and deleting a client is done
// by deleting its assignments first, because the client -> assignment relation
// restricts rather than cascades. Stored files are removed afterwards, since
// they live in Supabase Storage rather than in the transaction.
import { revalidatePath } from "next/cache";
import { clientIdSchema } from "@/lib/validation/client";
import { assignmentIdSchema } from "@/lib/validation/assignment";
import { withAuth } from "@/lib/current-user";
import { createClient as createSupabaseClient } from "@/lib/supabase/server";
import { failWith, runAction } from "@/lib/actions";
import { logWarn } from "@/lib/logger";

const TRASH = "/trash";

function parseClientId(clientId: string) {
  const parsed = clientIdSchema.safeParse(clientId);
  if (!parsed.success) {
    failWith(TRASH, parsed.error.issues[0].message);
  }
  return parsed.data;
}

function parseAssignmentId(assignmentId: string) {
  const parsed = assignmentIdSchema.safeParse(assignmentId);
  if (!parsed.success) {
    failWith(TRASH, parsed.error.issues[0].message);
  }
  return parsed.data;
}

// Files go BEFORE the rows, and that order is load-bearing: the Storage
// policies authorise a path by looking up the assignment it belongs to (see the
// documents_storage migration), so once the assignment row is deleted nobody
// can reach its objects any more — including us. Deleting rows first would
// leave every file behind, unreachable and uncountable.
//
// Removal goes through the user's own session, so Storage's RLS decides,
// exactly as uploads do.
//
// The whole assignment folder is listed rather than the paths recorded in
// file_url, because replacing a file with one of a different name leaves the
// previous object behind (a known issue, logged in CLAUDE.md). Those orphans
// sit in this folder and belong to this assignment, so a purge should take them
// too.
async function removeStoredFiles(assignmentIds: string[]) {
  if (assignmentIds.length === 0) {
    return;
  }

  const supabase = await createSupabaseClient();

  for (const assignmentId of assignmentIds) {
    const { data: objects, error: listError } = await supabase.storage
      .from("documents")
      .list(assignmentId);

    if (listError) {
      logWarn("Could not list an assignment's files before purging it", {
        assignmentId,
        error: listError.message,
      });
      failWith(TRASH, listError.message);
    }

    const paths = (objects ?? []).map((object) => `${assignmentId}/${object.name}`);

    if (paths.length === 0) {
      continue;
    }

    const { error } = await supabase.storage.from("documents").remove(paths);

    // Stop rather than press on: nothing has been destroyed yet, so a failure
    // here leaves the item in the trash to be purged again, which is a better
    // outcome than records gone and files stranded.
    if (error) {
      logWarn("Could not remove an assignment's files, so its records were left alone", {
        assignmentId,
        error: error.message,
      });
      failWith(TRASH, error.message);
    }
  }
}

export async function restoreClient(clientId: string) {
  const id = parseClientId(clientId);

  await runAction({ name: "restoreClient", returnTo: TRASH }, () =>
    withAuth((tx) => tx.client.update({ where: { id }, data: { deletedAt: null } })),
  );

  revalidatePath(TRASH);
}

export async function restoreAssignment(assignmentId: string) {
  const id = parseAssignmentId(assignmentId);

  await runAction({ name: "restoreAssignment", returnTo: TRASH }, () =>
    withAuth((tx) => tx.assignment.update({ where: { id }, data: { deletedAt: null } })),
  );

  revalidatePath(TRASH);
}

export async function purgeClient(clientId: string) {
  const id = parseClientId(clientId);

  const assignments = await runAction({ name: "purgeClient", returnTo: TRASH }, () =>
    withAuth((tx) => tx.assignment.findMany({ where: { clientId: id }, select: { id: true } })),
  );

  await removeStoredFiles(assignments.map((assignment) => assignment.id));

  await runAction({ name: "purgeClient", returnTo: TRASH }, () =>
    withAuth(async (tx) => {
      // Assignments first: the client -> assignment relation restricts, so the
      // client cannot be deleted while any of them remain. Stages and documents
      // go with them by cascade.
      await tx.assignment.deleteMany({ where: { clientId: id } });
      await tx.client.delete({ where: { id } });
    }),
  );

  revalidatePath(TRASH);
}

export async function purgeAssignment(assignmentId: string) {
  const id = parseAssignmentId(assignmentId);

  await removeStoredFiles([id]);

  await runAction({ name: "purgeAssignment", returnTo: TRASH }, () =>
    withAuth((tx) => tx.assignment.delete({ where: { id } })),
  );

  revalidatePath(TRASH);
}
