import { env } from "@/lib/env";

/**
 * An absolute URL on the portal for a redirect from a route handler.
 *
 * Never build these from request.url: on Render the app runs behind a proxy
 * and request.url says https://localhost:3000, so a sign-in link (or sign out)
 * sent people to "localhost" and they got "can't reach this page".
 * env.siteUrl() is the public address (https://portal.nordavo.nl in production).
 */
export function siteRedirectUrl(path: string): URL {
  return new URL(path, env.siteUrl());
}
