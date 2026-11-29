"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

// Routes, Campaigns and Sequences are one place in the menu (Routes, 30
// november 2026): this tab row sits on top of the three pages. Only on the
// pages themselves, not on the page of one campaign or sequence.

const tabs = [
  { label: "Routes", href: "/dashboard/routes" },
  { label: "Campaigns", href: "/dashboard/sequences/campaigns" },
  { label: "Sequences", href: "/dashboard/sequences" },
] as const;

export function RoutesTabs() {
  return (
    <Suspense fallback={null}>
      <ActiveRoutesTabs />
    </Suspense>
  );
}

function ActiveRoutesTabs() {
  const pathname = usePathname();
  const active = tabs.find((t) => t.href === pathname);
  if (!active) return null;
  return (
    <nav aria-label="Routes, campaigns and sequences" className="mb-4 border-b border-border">
      <ul className="relative -mb-px flex gap-1 overflow-x-auto">
        {tabs.map((tab) => {
          const current = tab.href === active.href;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={current ? "page" : undefined}
                className={`inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-brand-500 ${
                  current ? "border-accent-500 text-brand-900" : "border-transparent text-muted hover:border-brand-200 hover:text-brand-700"
                }`}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
