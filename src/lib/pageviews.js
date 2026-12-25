/**
 * Page-view counter client for this site's own Cloudflare Worker API.
 *
 * Registration: exactly ONE POST to /api/pageview per document load, and the
 * POST response carries the updated total, so the count is read and displayed
 * from the same request that registered the view (no second read, no polling).
 *
 * The memoized module-level promise is what makes this safe to call from a
 * React effect: React StrictMode double-invokes effects in development and
 * components can remount, but the promise is created once per document load,
 * so the underlying POST runs exactly once regardless. A failed or rejected
 * registration is never retried (a retry would double-count a slow-but-
 * successful POST) and resolves to null, which the card renders as "—".
 *
 * Development: `import.meta.env.DEV` is true under `vite dev`, where no Worker
 * API is running — registration is skipped entirely so local development
 * traffic never lands in production statistics. To see the counter end to end,
 * build for production and run `npx wrangler dev` (serves ./dist plus the API
 * with a local D1 database).
 *
 * Failure states return null — never a fabricated count, never a fake zero.
 */

const PAGEVIEW_ENDPOINT = "/api/pageview";

let registration = null;

async function registerPageView() {
  try {
    const res = await fetch(PAGEVIEW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) return null;

    const data = await res.json();
    const total = data?.total;
    if (
      typeof total !== "number" ||
      !Number.isInteger(total) ||
      total < 0 ||
      !Number.isSafeInteger(total)
    ) {
      return null;
    }
    return total;
  } catch {
    return null;
  }
}

/**
 * Register this document load (once) and resolve to the updated total page
 * views, or null when no trustworthy count is available.
 */
export function getPageViewCount() {
  if (import.meta.env.DEV) return Promise.resolve(null);
  if (registration === null) registration = registerPageView();
  return registration;
}
