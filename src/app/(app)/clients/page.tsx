// Client list with search (brief Stage 1). RLS decides which clients appear:
// managers/supervisors see their whole division, employees only the clients
// they hold an assignment for.
import Link from "next/link";
import { Plus, SearchX, Users } from "lucide-react";
import { withAuth, canManage } from "@/lib/current-user";
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  LinkButton,
  PageHeader,
  inputClass,
  rowClass,
} from "@/components/ui";

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;

  const { clients, user } = await withAuth(async (tx, user) => ({
    user,
    clients: await tx.client.findMany({
      // Trashed clients are hidden here and everywhere else; /trash is the only
      // page that reads them.
      where: {
        deletedAt: null,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: "insensitive" } },
                { trn: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { name: "asc" },
      include: { division: true },
    }),
  }));

  return (
    <>
      <PageHeader
        title="Clients"
        description="Everyone your division works for."
        action={canManage(user) ? <LinkButton href="/clients/new">
              <Plus />
              Add client
            </LinkButton> : undefined}
      />

      <form className="mb-6">
        <input
          type="search"
          name="q"
          defaultValue={q ?? ""}
          placeholder="Search by name or TRN…"
          aria-label="Search clients"
          className={`w-full sm:max-w-md ${inputClass}`}
        />
      </form>

      <Card>
        <CardHeader
          title={q ? `Results for “${q}”` : "All clients"}
          subtitle={`${clients.length} ${clients.length === 1 ? "client" : "clients"}`}
        />
        <ul className="divide-y divide-border-subtle">
          {clients.map((client) => (
            <li key={client.id} className={`flex items-center justify-between gap-4 ${rowClass}`}>
              <div className="min-w-0">
                <Link
                  href={`/clients/${client.id}`}
                  className="font-medium text-ink hover:underline"
                >
                  {client.name}
                </Link>
                <p className="mt-1 text-sm text-ink-muted">
                  {client.division.name}
                  {client.trn ? ` · TRN ${client.trn}` : ""}
                </p>
              </div>
              {!client.onboardingApproved && (
                <Badge value="requested" label="Awaiting approval" />
              )}
            </li>
          ))}
          {clients.length === 0 && (
            <EmptyState icon={q ? SearchX : Users}>
              {q ? `No client matches “${q}”.` : "No clients yet."}
            </EmptyState>
          )}
        </ul>
      </Card>
    </>
  );
}
