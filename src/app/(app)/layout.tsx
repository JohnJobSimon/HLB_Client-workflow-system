// Shell for every signed-in route: header, nav, sign-out, page container.
// Routes under (app) are all behind the auth check in middleware.
import Link from "next/link";
import { getCurrentUser } from "@/lib/current-user";
import { signOut } from "./actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-6">
            <span className="text-sm font-semibold text-slate-900">Client Workflow</span>
            <nav className="flex gap-4 text-sm text-slate-600">
              <Link href="/dashboard" className="hover:text-slate-900">
                My assignments
              </Link>
              <Link href="/clients" className="hover:text-slate-900">
                Clients
              </Link>
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-slate-500">
              {user.name} · <span className="capitalize">{user.role}</span>
            </span>
            <form action={signOut}>
              <button type="submit" className="text-slate-500 underline hover:text-slate-900">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-4xl px-6 py-8">{children}</div>
    </div>
  );
}
