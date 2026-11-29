import { Suspense } from "react";
import { ModuleGate } from "@/components/dashboard/module-gate";
import { RoutesTabs } from "@/components/sales/routes-tabs";

/** Only team members with the sales module (Settings, Users). The tabs Routes, Campaigns, Sequences on top. */
export default function Layout({ children }: LayoutProps<"/dashboard/sequences">) {
  return (
    <>
      <Suspense fallback={null}>
        <ModuleGate module="sales" />
      </Suspense>
      <RoutesTabs />
      {children}
    </>
  );
}
