import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/current-user";
import { withRLS } from "@/lib/db";
import { updateClient, approveOnboarding } from "../actions";

export default async function ClientDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
  const user = await getCurrentUser();

  const [client, divisions] = await withRLS(user.id, (tx) =>
    Promise.all([
      tx.client.findUnique({ where: { id } }),
      tx.division.findMany({ orderBy: { name: "asc" } }),
    ]),
  );

  if (!client) {
    notFound();
  }

  const canEdit = user.role === "manager" || user.role === "supervisor";
  const updateClientWithId = updateClient.bind(null, client.id);
  const approveOnboardingWithId = approveOnboarding.bind(null, client.id);

  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="mb-2 text-xl font-semibold">{client.name}</h1>
      {!client.onboardingApproved && (
        <div className="mb-6 flex items-center justify-between rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm">
          <span>Onboarding not yet approved.</span>
          {canEdit && (
            <form action={approveOnboardingWithId}>
              <button type="submit" className="font-medium underline">
                Approve
              </button>
            </form>
          )}
        </div>
      )}
      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

      <form action={updateClientWithId} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">
          Name
          <input name="name" defaultValue={client.name} required disabled={!canEdit} className="rounded border px-3 py-2 disabled:bg-neutral-100" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Division
          <select name="divisionId" defaultValue={client.divisionId} required disabled={!canEdit} className="rounded border px-3 py-2 disabled:bg-neutral-100">
            {divisions.map((division) => (
              <option key={division.id} value={division.id}>
                {division.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          TRN
          <input name="trn" defaultValue={client.trn ?? ""} disabled={!canEdit} className="rounded border px-3 py-2 disabled:bg-neutral-100" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Contact name
          <input name="contactName" defaultValue={client.contactName ?? ""} disabled={!canEdit} className="rounded border px-3 py-2 disabled:bg-neutral-100" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Contact email
          <input name="contactEmail" type="email" defaultValue={client.contactEmail ?? ""} disabled={!canEdit} className="rounded border px-3 py-2 disabled:bg-neutral-100" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Contact phone
          <input name="contactPhone" defaultValue={client.contactPhone ?? ""} disabled={!canEdit} className="rounded border px-3 py-2 disabled:bg-neutral-100" />
        </label>
        {canEdit && (
          <button type="submit" className="rounded bg-neutral-900 px-3 py-2 text-white">
            Save changes
          </button>
        )}
      </form>
    </main>
  );
}
