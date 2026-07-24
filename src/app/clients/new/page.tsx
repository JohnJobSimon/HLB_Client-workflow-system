import { getCurrentUser } from "@/lib/current-user";
import { withRLS } from "@/lib/db";
import { createClient } from "../actions";

export default async function NewClientPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const user = await getCurrentUser();
  const divisions = await withRLS(user.id, (tx) => tx.division.findMany({ orderBy: { name: "asc" } }));

  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="mb-6 text-xl font-semibold">Add client</h1>
      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
      <form action={createClient} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">
          Name
          <input name="name" required className="rounded border px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Division
          <select name="divisionId" required defaultValue={user.divisionId} className="rounded border px-3 py-2">
            {divisions.map((division) => (
              <option key={division.id} value={division.id}>
                {division.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          TRN
          <input name="trn" className="rounded border px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Contact name
          <input name="contactName" className="rounded border px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Contact email
          <input name="contactEmail" type="email" className="rounded border px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Contact phone
          <input name="contactPhone" className="rounded border px-3 py-2" />
        </label>
        <button type="submit" className="rounded bg-neutral-900 px-3 py-2 text-white">
          Create client
        </button>
      </form>
    </main>
  );
}
