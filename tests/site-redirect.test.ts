import assert from "node:assert/strict";
import { test } from "node:test";

test("redirects use the public portal address, never localhost, in production", async () => {
  const old = { env: process.env.NODE_ENV, site: process.env.NEXT_PUBLIC_SITE_URL };
  Object.assign(process.env, { NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: "http://localhost:3000" });
  const { siteRedirectUrl } = await import("@/lib/site-redirect");
  const url = siteRedirectUrl("/work/sign-in?error=link&next=%2Fwork%2Finvite%2Fabc");
  assert.equal(url.origin, "https://portal.nordavo.nl");
  assert.equal(url.pathname, "/work/sign-in");
  assert.equal(url.searchParams.get("next"), "/work/invite/abc");
  Object.assign(process.env, { NODE_ENV: old.env, NEXT_PUBLIC_SITE_URL: old.site });
});
