// Shell for every signed-in route: header, nav, sign-out, page container.
// Routes under (app) are all behind the auth check in the proxy.
//
// The wordmark is a brand, not a nav item: it gets the logo mark and the only
// bold slate-900 text up here, while the nav links carry the highlight for
// whichever page is actually open. Before, the wordmark was permanently bold
// and no link was ever highlighted, which read as a fifth, always-selected tab.
import Link from "next/link";
import { canManage, getCurrentUser } from "@/lib/current-user";
import { NavLinks, type NavItem } from "@/components/NavLinks";
import { Avatar } from "@/components/ui";
import { signOut } from "./actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();

  const navItems: NavItem[] = [
    { href: "/dashboard", label: "My assignments" },
    { href: "/clients", label: "Clients" },
  ];

  // Employees have no division-wide view and cannot delete or restore, so
  // neither link is theirs to see.
  if (canManage(user)) {
    navItems.push({ href: "/management", label: "Division overview" });
    navItems.push({ href: "/trash", label: "Trash" });
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-4">
            <Link href="/dashboard" className="flex shrink-0 items-center gap-2.5">
              <span
                aria-hidden
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-[13px] font-bold text-white"
              >
                CW
              </span>
              <span className="hidden text-sm font-semibold tracking-tight text-slate-900 sm:inline">
                Client Workflow
              </span>
            </Link>

            <span aria-hidden className="hidden h-5 w-px bg-slate-200 sm:block" />

            <div className="hidden min-w-0 md:block">
              <NavLinks items={navItems} />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="flex items-center gap-2.5">
              <Avatar name={user.name} />
              <div className="hidden leading-tight sm:block">
                <p className="text-sm font-medium text-slate-900">{user.name}</p>
                <p className="text-xs text-slate-500 capitalize">{user.role}</p>
              </div>
            </div>
            <form action={signOut}>
              <button
                type="submit"
                className="rounded-md px-2.5 py-1.5 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
              >
                Sign out
              </button>
            </form>
          </div>
        </div>

        {/* On narrow screens the nav gets its own row rather than competing
            with the brand and the user block for horizontal space. */}
        <div className="border-t border-slate-100 px-4 py-2 md:hidden">
          <NavLinks items={navItems} />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
