"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clientIdSchema, clientSchema } from "@/lib/validation/client";
import { withAuth } from "@/lib/current-user";
import { failWith, runAction } from "@/lib/actions";

function emptyToUndefined(value: FormDataEntryValue | null) {
  const str = (value ?? "").toString().trim();
  return str === "" ? undefined : str;
}

function parseClientForm(formData: FormData) {
  return clientSchema.safeParse({
    name: formData.get("name"),
    divisionId: formData.get("divisionId"),
    trn: emptyToUndefined(formData.get("trn")),
    contactName: emptyToUndefined(formData.get("contactName")),
    contactEmail: emptyToUndefined(formData.get("contactEmail")),
    contactPhone: emptyToUndefined(formData.get("contactPhone")),
  });
}

// Blank optional fields are stored as NULL rather than "" so "no value" has a
// single representation in the database.
function toClientData(input: ReturnType<typeof parseClientForm> & { success: true }) {
  const { name, divisionId, trn, contactName, contactEmail, contactPhone } = input.data;
  return {
    name,
    divisionId,
    trn: trn || null,
    contactName: contactName || null,
    contactEmail: contactEmail || null,
    contactPhone: contactPhone || null,
  };
}

export async function createClient(formData: FormData) {
  const parsed = parseClientForm(formData);

  if (!parsed.success) {
    failWith("/clients/new", parsed.error.issues[0].message);
  }

  // RLS also enforces that only managers/supervisors of the division can
  // insert (clients_write_managers) — this is not the only line of defence.
  await runAction({ name: "createClient", returnTo: "/clients/new" }, () =>
    withAuth((tx) => tx.client.create({ data: toClientData(parsed) })),
  );

  revalidatePath("/clients");
  revalidatePath("/management");
  redirect("/clients");
}

export async function updateClient(clientId: string, formData: FormData) {
  const parsedId = clientIdSchema.safeParse(clientId);
  if (!parsedId.success) {
    failWith("/clients", parsedId.error.issues[0].message);
  }
  const id = parsedId.data;

  const parsed = parseClientForm(formData);
  if (!parsed.success) {
    failWith(`/clients/${id}`, parsed.error.issues[0].message);
  }

  await runAction({ name: "updateClient", returnTo: `/clients/${id}` }, () =>
    withAuth((tx) => tx.client.update({ where: { id }, data: toClientData(parsed) })),
  );

  revalidatePath(`/clients/${id}`);
  redirect(`/clients/${id}`);
}

// Moving to the trash is a stamp, not a delete: the row keeps its assignments,
// stages and documents, drops out of every list (the reads filter on
// deleted_at) and is restored or purged from /trash. RLS
// (clients_write_managers) is what actually restricts this to a manager or
// supervisor of the client's own division.
export async function moveClientToTrash(clientId: string) {
  const parsedId = clientIdSchema.safeParse(clientId);
  if (!parsedId.success) {
    failWith("/clients", parsedId.error.issues[0].message);
  }
  const id = parsedId.data;

  await runAction({ name: "moveClientToTrash", returnTo: `/clients/${id}` }, () =>
    withAuth((tx) => tx.client.update({ where: { id }, data: { deletedAt: new Date() } })),
  );

  // No revalidatePath: /clients and /management are dynamic and render fresh on
  // arrival, and the redirect below is an arrival.
  redirect("/clients");
}

export async function approveOnboarding(clientId: string) {
  const parsedId = clientIdSchema.safeParse(clientId);
  if (!parsedId.success) {
    failWith("/clients", parsedId.error.issues[0].message);
  }
  const id = parsedId.data;

  await runAction({ name: "approveOnboarding", returnTo: `/clients/${id}` }, () =>
    withAuth((tx) => tx.client.update({ where: { id }, data: { onboardingApproved: true } })),
  );

  revalidatePath(`/clients/${id}`);
  // The management view counts clients still awaiting approval.
  revalidatePath("/management");
}
