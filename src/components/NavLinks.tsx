"use client";

// The nav's active state. This is a client island purely because knowing which
// link is current requires usePathname() — the layout around it stays a Server
// Component.
//
// Previously nothing was highlighted and the wordmark next to the links was
// permanently bold, so the app always looked like it was sitting on a page
// called "Client Workflow". The wordmark is now visibly a brand (see the
// layout) and the real current page is the one that gets highlighted.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Contact, LayoutDashboard, Trash2, Users, type LucideIcon } from "lucide-react";

// Items are built in the layout, which is a Server Component, so the icon
// crosses the boundary as a *name*: props handed to a client component have to
// be serializable, and a React component is not. The map below is the only
// place that turns the name back into something renderable.
const NAV_ICONS = {
  dashboard: LayoutDashboard,
  clients: Users,
  management: BarChart3,
  // Deliberately not Users again: "Clients" already owns that shape, and two
  // nav items with the same icon is worse than either having none.
  employees: Contact,
  trash: Trash2,
} satisfies Record<string, LucideIcon>;

export interface NavItem {
  href: string;
  label: string;
  icon: keyof typeof NAV_ICONS;
}

// A detail page counts as its section: /clients/abc keeps "Clients" lit.
function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function NavLinks({ items }: { items: NavItem[] }) {
  const pathname = usePathname();

  return (
    <nav className="-mx-1 flex items-center gap-1 overflow-x-auto">
      {items.map((item) => {
        const active = isActive(pathname, item.href);
        const Icon = NAV_ICONS[item.icon];
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors ${
              // The current page is the only nav item drawn in the primary
              // colour; the soft background just groups it. Everything else is
              // muted until hovered.
              active
                ? "bg-primary-soft font-semibold text-primary"
                : "font-medium text-ink-muted hover:bg-surface-muted hover:text-ink"
            }`}
          >
            <Icon aria-hidden className="size-4 shrink-0" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
