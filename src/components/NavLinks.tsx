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

export interface NavItem {
  href: string;
  label: string;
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
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`shrink-0 rounded-md px-3 py-1.5 text-sm transition-colors ${
              // The current page is the only nav item drawn in the primary
              // colour; the soft background just groups it. Everything else is
              // muted until hovered.
              active
                ? "bg-primary-soft font-semibold text-primary"
                : "font-medium text-ink-muted hover:bg-surface-muted hover:text-ink"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
