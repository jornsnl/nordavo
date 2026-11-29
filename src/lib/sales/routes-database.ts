// Types of public.sales_routes (20261127010000_sales_routes.sql and
// 20261129020000_sales_routes_linked.sql, 20261130000000_routes_merged.sql), the
// companies of a route (sales_route_members, view sales_route_companies), the
// view sales_routes_overview and the functions that end, process and fill a
// route, merged into Database in src/lib/database.types.ts.
// Pure types, safe everywhere.

import type { RouteAfterEnd, RouteFinishResult, RouteOverviewRow, SalesRouteRow } from "@/lib/sales/routes";

type Editable = Pick<
  SalesRouteRow,
  | "name"
  | "route_type"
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
  sales_route_members: {
    Row: RouteMemberRow;
    Insert: never;
    Update: never;
    Relationships: [];
  };
};

/** A company of a route of its own (no link). Written only through sales_add_route_members / sales_remove_route_members. */
export type RouteMemberRow = {
  route_id: string;
  company_id: string;
  added_at: string;
  added_by: string | null;
  added_source: "handmatig" | "claude" | "system";
};

/** The companies of every route: from its link (campaign, sequence, call list) or its own. */
export type RouteCompanyRow = {
  route_id: string;
  company_id: string;
  since: string | null;
  via: "route" | "campaign" | "sequence" | "call_list";
};

export type RoutesViews = {
  sales_routes_overview: { Row: RouteOverviewRow; Relationships: [] };
  sales_route_companies: { Row: RouteCompanyRow; Relationships: [] };
};

/** The daily run: routes that stopped and now wait to be processed. */
export type FinishRoutesResult = {
  stopped: number;
  routes: { id: string; name: string; companies: number; open_replies: number }[];
  errors: { id: string; name: string; error: string }[];
};

export type ProcessRouteResult = { id: string; name: string; after_end: RouteAfterEnd } & RouteFinishResult;

export type AddRouteMembersResult = {
  added: number;
  skipped: { company_id: string; name: string | null; reason: string }[];
};

export type RoutesFunctions = {
  /** The daily run (job sales-routes-finish): stop ended routes, status to_process. Secret key only. */
  sales_finish_routes: { Args: { p_today?: string | null }; Returns: FinishRoutesResult };
  /** Mark a route processed: the companies without a reply get after_end, the route is done. Raises with hint open_replies unless p_force. */
  sales_process_route: {
    Args: { p_route: string; p_force?: boolean; p_source?: "handmatig" | "claude" | "system"; p_actor?: string | null; p_today?: string | null };
    Returns: ProcessRouteResult;
  };
  /** Add companies to a route without a link. Skips with a reason; p_force also adds occupied ones. */
  sales_add_route_members: {
    Args: { p_route: string; p_companies: string[]; p_force?: boolean; p_source?: "handmatig" | "claude" | "system"; p_actor?: string | null };
    Returns: AddRouteMembersResult;
  };
  sales_remove_route_members: {
    Args: { p_route: string; p_companies: string[]; p_source?: "handmatig" | "claude" | "system"; p_actor?: string | null };
    Returns: { removed: number };
  };
};
