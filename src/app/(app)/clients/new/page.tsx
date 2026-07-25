import Link from "next/link";
import { withAuth } from "@/lib/current-user";
import { createClient } from "../actions";
import { Button, Card, CardHeader, Field, inputClass } from "@/components/ui";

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
    <>
      <Link href="/clients" className="text-sm text-slate-500 hover:text-slate-900">
        ← Clients
      </Link>
      <h1 className="mt-2 mb-5 text-lg font-semibold text-slate-900">Add client</h1>

      {error && (
        <p className="mb-5 rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      <Card>
        <CardHeader title="Client details" />
        <form action={createClient} className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Name">
            <input name="name" required className={inputClass} />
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
            <input name="trn" className={inputClass} />
          </Field>
          <Field label="Contact name">
            <input name="contactName" className={inputClass} />
          </Field>
          <Field label="Contact email">
            <input name="contactEmail" type="email" className={inputClass} />
          </Field>
          <Field label="Contact phone">
            <input name="contactPhone" className={inputClass} />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit">Create client</Button>
          </div>
        </form>
      </Card>
    </>
  );
}
