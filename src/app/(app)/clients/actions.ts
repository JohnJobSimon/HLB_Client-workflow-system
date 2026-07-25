"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clientSchema } from "@/lib/validation/client";
import { withAuth } from "@/lib/current-user";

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
    redirect(`/clients/new?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  }

  // RLS also enforces that only managers/supervisors of the division can
  // insert (clients_write_managers) — this is not the only line of defence.
  await withAuth((tx) => tx.client.create({ data: toClientData(parsed) }));

  revalidatePath("/clients");
  redirect("/clients");
}

export async function updateClient(clientId: string, formData: FormData) {
  const parsed = parseClientForm(formData);

  if (!parsed.success) {
    redirect(`/clients/${clientId}?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  }

  await withAuth((tx) =>
    tx.client.update({ where: { id: clientId }, data: toClientData(parsed) }),
  );

  revalidatePath(`/clients/${clientId}`);
  redirect(`/clients/${clientId}`);
}

export async function approveOnboarding(clientId: string) {
  await withAuth((tx) =>
    tx.client.update({ where: { id: clientId }, data: { onboardingApproved: true } }),
  );

  revalidatePath(`/clients/${clientId}`);
}
