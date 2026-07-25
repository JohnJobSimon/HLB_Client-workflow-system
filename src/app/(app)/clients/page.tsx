import Link from "next/link";
import { withAuth, canManage } from "@/lib/current-user";
import { Card, CardHeader, EmptyState, inputClass } from "@/components/ui";

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;

  const { clients, user } = await withAuth(async (tx, user) => ({
    user,
    clients: await tx.client.findMany({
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
  }));

  return (
    <>
      <div className="mb-5 flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-900">Clients</h1>
        {canManage(user) && (
          <Link
            href="/clients/new"
            className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Add client
          </Link>
        )}
      </div>

      <form className="mb-5">
        <input
          type="search"
          name="q"
          defaultValue={q ?? ""}
          placeholder="Search by name or TRN…"
          className={`w-full ${inputClass}`}
        />
      </form>

      <Card>
        <CardHeader title={q ? `${clients.length} matching "${q}"` : `${clients.length} total`} />
        <ul className="divide-y divide-slate-100">
          {clients.map((client) => (
            <li key={client.id} className="flex items-center justify-between gap-4 px-5 py-4">
              <div className="min-w-0">
                <Link
                  href={`/clients/${client.id}`}
                  className="font-medium text-slate-900 hover:underline"
                >
                  {client.name}
                </Link>
                <p className="mt-0.5 text-sm text-slate-500">
                  {client.division.name}
                  {client.trn ? ` · TRN ${client.trn}` : ""}
                </p>
              </div>
              {!client.onboardingApproved && (
                <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-200">
                  Awaiting approval
                </span>
              )}
            </li>
          ))}
          {clients.length === 0 && <EmptyState>No clients found.</EmptyState>}
        </ul>
      </Card>
    </>
  );
}
