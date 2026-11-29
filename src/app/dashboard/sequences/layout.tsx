import { Suspense } from "react";
import { ModuleGate } from "@/components/dashboard/module-gate";

/** Only team members with the sales module (Settings, Users). Campaigns and sequences are on Routes; these pages stay for their detail pages. */
export default function Layout({ children }: LayoutProps<"/dashboard/sequences">) {
  return (
    <>
      <Suspense fallback={null}>
        <ModuleGate module="sales" />
      </Suspense>
      {children}
    </>
  );
}
