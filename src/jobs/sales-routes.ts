import { defineJob } from "@/lib/gtm/jobs";
import type { Json } from "@/lib/database.types";

/**
 * Routes, daily (docs/sales.md, Routes): every route that is not stopped or
 * done, whose end date passed or whose campaign finished, stops once. The
 * outreach stops for its companies without a reply (campaign members and
 * sequence enrollments finish) and the route goes to status To process with
 * the next action "Process the route". Nothing else moves: the companies get
 * the choice of after_end only when a person (or Claude when asked) marks the
 * route processed (sales_process_route). Everything happens in
 * sales_finish_routes() (20261130000000_routes_merged.sql); a second run the
 * same day does nothing.
 *
 *   npm run job -- sales-routes-finish
 *
 * Daily at 06:30 Amsterdam (.github/workflows/sales-jobs.yml).
 */
export const salesRoutesFinish = defineJob({
  name: "sales-routes-finish",
  description: "Routes: stop routes whose end date passed or whose campaign finished, and put them on To process (nothing moves until processed)",
  run: async (ctx) => {
    const { data, error } = await ctx.db.rpc("sales_finish_routes", {});
    if (error) throw new Error(`Stopping the routes failed: ${error.message}`);
    const result = data ?? { stopped: 0, routes: [], errors: [] };
    ctx.countIn(result.routes.length + result.errors.length);
    for (const route of result.routes) {
      const companies = `${route.companies} ${route.companies === 1 ? "company" : "companies"}`;
      const replies = `${route.open_replies} open ${route.open_replies === 1 ? "reply" : "replies"}`;
      ctx.log(`${route.name}: stopped, ${companies}, ${replies}, waits to be processed.`);
    }
    for (const failure of result.errors) ctx.log(`${failure.name}: not stopped (${failure.error}); tried again tomorrow.`);
    ctx.countOut(result.stopped);
    ctx.meta.stopped = result.stopped;
    ctx.meta.routes = result.routes as unknown as Json;
    ctx.meta.errors = result.errors as unknown as Json;
    if (result.stopped === 0 && result.errors.length === 0) ctx.log("No route ended.");
    if (result.errors.length > 0) throw new Error(`${result.errors.length} route(s) could not be stopped.`);
  },
});
