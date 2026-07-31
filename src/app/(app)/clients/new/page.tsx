// New client form. Only managers/supervisors reach a useful outcome here —
// the clients_write_managers policy refuses the insert otherwise.
import { withAuth } from "@/lib/current-user";
import { createClient } from "../actions";
import { Plus } from "lucide-react";
import {
  Alert,
  BackLink,
  Button,
  Card,
  CardHeader,
  Field,
  PageHeader,
  inputClass,
} from "@/components/ui";

export default async function NewClientPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  const { divisions, user } = await withAuth(async (tx, user) => ({
    user,
    divisions: await tx.division.findMany({ orderBy: { name: "asc" } }),
  }));

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-3">
        <BackLink href="/clients">Clients</BackLink>
      </div>

      <PageHeader
        title="Add client"
        description="New clients start unapproved — a manager signs off before work begins."
      />

      {error && <Alert>{error}</Alert>}

      <Card>
        <CardHeader title="Client details" subtitle="Only the name and division are required" />
        <form action={createClient} className="grid gap-5 p-6 sm:grid-cols-2">
          <Field label="Name">
            <input name="name" required autoFocus className={inputClass} />
          </Field>
          <Field label="Division">
            <select name="divisionId" required defaultValue={user.divisionId} className={inputClass}>
              {divisions.map((division) => (
                <option key={division.id} value={division.id}>
                  {division.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="TRN">
            <input name="trn" placeholder="Optional" className={inputClass} />
          </Field>
          <Field label="Contact name">
            <input name="contactName" placeholder="Optional" className={inputClass} />
          </Field>
          <Field label="Contact email">
            <input name="contactEmail" type="email" placeholder="Optional" className={inputClass} />
          </Field>
          <Field label="Contact phone">
            <input name="contactPhone" placeholder="Optional" className={inputClass} />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit">
              <Plus />
              Create client
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
