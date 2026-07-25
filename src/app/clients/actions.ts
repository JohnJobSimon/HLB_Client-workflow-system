"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clientSchema } from "@/lib/validation/client";
import { withRLS } from "@/lib/db";
import { getCurrentUser } from "@/lib/current-user";

function emptyToUndefined(value: FormDataEntryValue | null) {
  const str = (value ?? "").toString().trim();
  return str === "" ? undefined : str;
}

export async function createClient(formData: FormData) {
  const user = await getCurrentUser();

  const parsed = clientSchema.safeParse({
    name: formData.get("name"),
    divisionId: formData.get("divisionId"),
    trn: emptyToUndefined(formData.get("trn")),
    contactName: emptyToUndefined(formData.get("contactName")),
    contactEmail: emptyToUndefined(formData.get("contactEmail")),
    contactPhone: emptyToUndefined(formData.get("contactPhone")),
  });

  if (!parsed.success) {
    redirect(`/clients/new?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  }

  const { name, divisionId, trn, contactName, contactEmail, contactPhone } = parsed.data;

  // RLS also enforces this (clients_write_managers), this is a friendlier error message.
  await withRLS(user.id, (tx) =>
    tx.client.create({
      data: {
        name,
        divisionId,
        trn: trn || null,
        contactName: contactName || null,
        contactEmail: contactEmail || null,
        contactPhone: contactPhone || null,
      },
    }),
  );

  revalidatePath("/clients");
  redirect("/clients");
}

export async function updateClient(clientId: string, formData: FormData) {
  const user = await getCurrentUser();

  const parsed = clientSchema.safeParse({
    name: formData.get("name"),
    divisionId: formData.get("divisionId"),
    trn: emptyToUndefined(formData.get("trn")),
    contactName: emptyToUndefined(formData.get("contactName")),
    contactEmail: emptyToUndefined(formData.get("contactEmail")),
    contactPhone: emptyToUndefined(formData.get("contactPhone")),
  });

  if (!parsed.success) {
    redirect(`/clients/${clientId}?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  }

  const { name, divisionId, trn, contactName, contactEmail, contactPhone } = parsed.data;

  await withRLS(user.id, (tx) =>
    tx.client.update({
      where: { id: clientId },
      data: {
        name,
        divisionId,
        trn: trn || null,
        contactName: contactName || null,
        contactEmail: contactEmail || null,
        contactPhone: contactPhone || null,
      },
    }),
  );

  revalidatePath(`/clients/${clientId}`);
  redirect(`/clients/${clientId}`);
}

export async function approveOnboarding(clientId: string) {
  const user = await getCurrentUser();

  await withRLS(user.id, (tx) =>
    tx.client.update({
      where: { id: clientId },
      data: { onboardingApproved: true },
    }),
  );

  revalidatePath(`/clients/${clientId}`);
}
