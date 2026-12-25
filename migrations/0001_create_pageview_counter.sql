-- Page-view counter, Cloudflare D1 schema.
--
-- One singleton row holds the global total page-view count. Re-running this
-- migration is a no-op: IF NOT EXISTS / ON CONFLICT DO NOTHING can never
-- reset or overwrite an existing count.
--
-- Apply locally:   npx wrangler d1 migrations apply portfolio-stats --local
-- Apply remotely:  npx wrangler d1 migrations apply portfolio-stats --remote

CREATE TABLE IF NOT EXISTS pageview_counters (
  -- Singleton row; the CHECK pins the table to exactly id = 1.
  id INTEGER PRIMARY KEY CHECK (id = 1),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0)
);

INSERT INTO pageview_counters (id, total) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;
