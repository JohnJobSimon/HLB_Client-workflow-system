// Shell for every signed-in route: header, nav, sign-out, page container.
// Routes under (app) are all behind the auth check in the proxy.
//
// The wordmark is a brand, not a nav item: it gets the logo mark and the only
// full-strength bold text up here, while the nav links carry the highlight for
// whichever page is actually open. Before, the wordmark was permanently bold
// and no link was ever highlighted, which read as a fifth, always-selected tab.
import Link from "next/link";
import { LogOut } from "lucide-react";
import { canManage, getCurrentUser } from "@/lib/current-user";
import { NavLinks, type NavItem } from "@/components/NavLinks";
import { Avatar } from "@/components/ui";
import { signOut } from "./actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();

  const navItems: NavItem[] = [
    { href: "/dashboard", label: "My assignments", icon: "dashboard" },
    { href: "/clients", label: "Clients", icon: "clients" },
  ];

  // Employees have no division-wide view and cannot delete or restore, so
  // neither link is theirs to see.
  if (canManage(user)) {
    navItems.push({ href: "/management", label: "Division overview", icon: "management" });
    navItems.push({ href: "/trash", label: "Trash", icon: "trash" });
  }

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-10 border-b border-border bg-surface/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-4">
            <Link href="/dashboard" className="flex shrink-0 items-center gap-2.5">
              <span
                aria-hidden
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-[13px] font-bold text-primary-foreground"
              >
                CW
              </span>
              <span className="hidden text-sm font-semibold tracking-tight text-ink sm:inline">
                Client Workflow
              </span>
            </Link>

            <span aria-hidden className="hidden h-5 w-px bg-border sm:block" />

            {/* `lg`, not `md`: with icons the four links need ~500px, and at
                768px the header only has ~300px left after the brand and the
                user block — the first links silently scrolled out of view.
                Below this width the nav gets its own row instead. */}
            <div className="hidden min-w-0 lg:block">
              <NavLinks items={navItems} />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="flex items-center gap-2.5">
              <Avatar name={user.name} />
              <div className="hidden leading-tight sm:block">
                <p className="text-sm font-medium text-ink">{user.name}</p>
                <p className="text-xs text-ink-muted capitalize">{user.role}</p>
              </div>
            </div>
            <form action={signOut}>
              <button
                type="submit"
                className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
              >
                <LogOut aria-hidden className="size-4 shrink-0" />
                {/* On narrow screens the icon carries it alone, so the label
                    stays available to screen readers rather than disappearing. */}
                <span className="sr-only sm:not-sr-only">Sign out</span>
              </button>
            </form>
          </div>
        </div>

        {/* On narrow screens the nav gets its own row rather than competing
            with the brand and the user block for horizontal space. */}
        <div className="border-t border-border-subtle px-4 py-2 lg:hidden">
          <NavLinks items={navItems} />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
