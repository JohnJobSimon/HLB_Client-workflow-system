import Link from "next/link";
import { getCurrentUser } from "@/lib/current-user";
import { withRLS } from "@/lib/db";

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  const user = await getCurrentUser();

  const clients = await withRLS(user.id, (tx) =>
    tx.client.findMany({
      where: q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" } },
              { trn: { contains: q, mode: "insensitive" } },
            ],
          }
        : undefined,
      orderBy: { name: "asc" },
      include: { division: true },
    }),
  );

  const canCreate = user.role === "manager" || user.role === "supervisor";

  return (
    <main className="mx-auto max-w-3xl p-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Clients</h1>
        {canCreate && (
          <Link href="/clients/new" className="rounded bg-neutral-900 px-3 py-2 text-sm text-white">
            Add client
          </Link>
        )}
      </div>

      <form className="mb-6">
        <input
          type="search"
          name="q"
          defaultValue={q ?? ""}
          placeholder="Search by name or TRN…"
          className="w-full rounded border px-3 py-2"
        />
      </form>

      <ul className="divide-y">
        {clients.map((client) => (
          <li key={client.id} className="py-3">
            <Link href={`/clients/${client.id}`} className="font-medium hover:underline">
              {client.name}
            </Link>
            <div className="text-sm text-neutral-500">
              {client.division.name}
              {client.trn ? ` · TRN ${client.trn}` : ""}
              {!client.onboardingApproved ? " · Pending onboarding approval" : ""}
            </div>
          </li>
        ))}
        {clients.length === 0 && <li className="py-6 text-sm text-neutral-500">No clients found.</li>}
      </ul>
    </main>
  );
}
