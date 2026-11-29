// Types of public.sales_routes (20261127010000_sales_routes.sql and
// 20261129020000_sales_routes_linked.sql), the view sales_routes_overview and
// sales_finish_routes(), merged into Database in src/lib/database.types.ts.
// Pure types, safe everywhere.

import type { RouteAfterEnd, RouteFinishResult, RouteOverviewRow, SalesRouteRow } from "@/lib/sales/routes";

type Editable = Pick<
  SalesRouteRow,
  | "name"
  | "channel"
  | "status"
  | "started_on"
  | "ends_on"
  | "company_count"
  | "owner_text"
  | "status_note"
  | "next_action"
  | "next_action_on"
  | "campaign_id"
  | "sequence_id"
  | "view_id"
  | "after_end"
  | "next_route_id"
  | "updated_by"
  | "updated_source"
>;

export type RoutesTables = {
  sales_routes: {
    Row: SalesRouteRow;
    Insert: Partial<SalesRouteRow> & Pick<SalesRouteRow, "name">;
    Update: Partial<Editable>;
    Relationships: [];
  };
};

export type RoutesViews = {
  sales_routes_overview: { Row: RouteOverviewRow; Relationships: [] };
};

export type FinishRoutesResult = {
  finished: number;
  routes: ({ id: string; name: string; after_end: RouteAfterEnd } & RouteFinishResult)[];
  errors: { id: string; name: string; error: string }[];
};

export type RoutesFunctions = {
  /** The daily end of linked routes (job sales-routes-finish). Secret key only. */
  sales_finish_routes: { Args: { p_today?: string | null }; Returns: FinishRoutesResult };
};
