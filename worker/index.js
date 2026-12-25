/**
 * Page-view counter API, backed by Cloudflare D1.
 *
 * Routes (this script only ever sees /api/* — the assets config routes those
 * here first; every other request is served from ./dist as a static asset):
 *
 *   POST /api/pageview   Atomically increment the total page-view count and
 *                        return the updated total: {"total": 1234}
 *   GET  /api/pageviews  Return the current total without incrementing.
 *
 * Counting semantics: total page views, not unique visitors. Every accepted
 * POST adds exactly one; nothing deduplicates by IP, session, or cookies.
 * Duplicate suppression is the frontend's job (one POST per document load),
 * so a reload or a later return visit genuinely counts again.
 *
 * Storage: a single row in the `pageview_counters` D1 table (see
 * migrations/0001_create_pageview_counter.sql). The increment is one atomic
 * UPSERT statement — SQLite serialises writes, so concurrent requests can
 * never lose an update.
 */

/** The frontend sends `{}`; anything larger is not a real page-view ping. */
const MAX_BODY_BYTES = 64;

const NO_STORE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...NO_STORE_HEADERS, ...extraHeaders },
  });
}

/**
 * Same-origin check for the increment endpoint. Browsers attach an Origin
 * header to every fetch POST; if one is present it must name this Worker's
 * own host. This blocks other websites from quietly minting page views via
 * no-cors requests. Requests without an Origin header (curl, monitoring) are
 * allowed through and still subject to the rate limit.
 */
function isSameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

function clientKey(request) {
  return request.headers.get("cf-connecting-ip") ?? "unknown";
}

async function handleIncrement(request, env) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
  }

  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "cross_origin_forbidden" }, 403);
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return jsonResponse({ error: "unsupported_media_type" }, 415);
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ error: "payload_too_large" }, 413);
  }

  // Abuse protection. The rate limiting binding is configured in
  // wrangler.jsonc; if it is ever missing, degrade to allowing the request
  // rather than failing every page view.
  if (env.PAGEVIEW_RATE_LIMITER) {
    try {
      const { success } = await env.PAGEVIEW_RATE_LIMITER.limit({
        key: clientKey(request),
      });
      if (!success) {
        return jsonResponse({ error: "rate_limited" }, 429);
      }
    } catch {
      // Limiter unavailable — prefer counting the view over failing it.
    }
  }

  // Atomic increment: initializes the row to 1 on the very first view, then
  // adds one per call. RETURNING hands back the post-increment total, so the
  // client never needs a second read (and GET /api/pageviews is never polled).
  const row = await env.DB.prepare(
    `INSERT INTO pageview_counters (id, total) VALUES (1, 1)
     ON CONFLICT (id) DO UPDATE SET total = total + 1
     RETURNING total`,
  )
    .first();

  if (row === null || typeof row.total !== "number" || !Number.isInteger(row.total)) {
    return jsonResponse({ error: "database_error" }, 500);
  }

  return jsonResponse({ total: row.total });
}

async function handleRead(request, env) {
  if (request.method !== "GET") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  }

  const row = await env.DB.prepare(
    "SELECT total FROM pageview_counters WHERE id = 1",
  ).first();

  // No row yet means zero views have ever been recorded — a truthful 0, not a
  // fabricated one. (The migration seeds the row, so this is just a safety net.)
  if (row === null) return jsonResponse({ total: 0 });
  if (typeof row.total !== "number" || !Number.isInteger(row.total) || row.total < 0) {
    return jsonResponse({ error: "database_error" }, 500);
  }

  return jsonResponse({ total: row.total });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    try {
      if (pathname === "/api/pageview") {
        return await handleIncrement(request, env);
      }
      if (pathname === "/api/pageviews") {
        return await handleRead(request, env);
      }
    } catch {
      // Most commonly: the D1 table does not exist yet (migration not applied)
      // or the database is unavailable. Never guess a count client-side.
      return jsonResponse({ error: "database_unavailable" }, 500);
    }

    // Unknown /api path (or a stray non-asset request): serve the SPA shell so
    // routing behaviour stays identical to the current deployment.
    return env.ASSETS.fetch(request);
  },
};
