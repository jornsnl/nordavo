import { defineJob } from "@/lib/gtm/jobs";
import type { Json } from "@/lib/database.types";

/**
 * Running routes, daily (docs/sales.md, Lopende routes): every route linked
 * to a campaign, sequence or call list whose end date passed, or whose
 * campaign finished, ends once. Its leads without a reply get the choice of
 * the route (cooled down, free, or on to the next route); leads with a reply
 * stay where they are. Everything happens in sales_finish_routes()
 * (20261129020000_sales_routes_linked.sql); a second run the same day does
 * nothing.
 *
 *   npm run job -- sales-routes-finish
 *
 * Daily at 06:30 Amsterdam (.github/workflows/sales-jobs.yml).
 */
export const salesRoutesFinish = defineJob({
  name: "sales-routes-finish",
  description: "Running routes: end linked routes whose end date passed or whose campaign finished, and move their leads without a reply",
  run: async (ctx) => {
    const { data, error } = await ctx.db.rpc("sales_finish_routes", {});
    if (error) throw new Error(`Ending the routes failed: ${error.message}`);
    const result = data ?? { finished: 0, routes: [], errors: [] };
    ctx.countIn(result.finished + result.errors.length);
    let moved = 0;
    for (const route of result.routes) {
      const leads = route.moved + route.cooled_down + route.freed;
      moved += leads;
      ctx.log(
        `${route.name}: ${route.moved} on to the next route, ${route.cooled_down} cooled down, ${route.freed} free, ${route.skipped.length} left as they were` +
          (route.fallbacks.length ? `, ${route.fallbacks.length} cooled down because the next route was not possible` : "") +
          ".",
      );
    }
    for (const failure of result.errors) ctx.log(`${failure.name}: not ended (${failure.error}); tried again tomorrow.`);
    ctx.countOut(moved);
    ctx.meta.finished = result.finished;
    ctx.meta.routes = result.routes as unknown as Json;
    ctx.meta.errors = result.errors as unknown as Json;
    if (result.finished === 0 && result.errors.length === 0) ctx.log("No linked route ended.");
    if (result.errors.length > 0) throw new Error(`${result.errors.length} route(s) could not be ended.`);
  },
});
