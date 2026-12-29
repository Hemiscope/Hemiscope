import type { AppConfig } from "./config.ts";

// Cloudflare reads this header and strips it before the browser sees it, so
// browsers keep the no-store default while the edge serves its copy.
export const EDGE_CACHE_HEADER = "Cloudflare-CDN-Cache-Control";

const LANDING_MAX_AGE = 15 * 60;
const DAY = 24 * 60 * 60;

const SHORT_LIVED = new Set(["/", "/agenda"]);
const LONG_LIVED = new Set([
  "/hemicycle",
  "/index.html",
  "/conditions",
  "/methode",
  "/glossaire",
  "/a-propos",
  "/mentions-legales",
  "/app.js",
  "/pages.js",
  "/site-menu.js",
  "/styles.css",
  "/tokens.css",
  "/fiches.css",
  "/budget.css",
  "/budget",
  "/fiches.js",
  "/counted.js",
  "/quota-gate.js",
  "/newsletter.js",
  "/api/votes",
  "/api/texts",
  "/api/communes",
  "/robots.txt",
  "/sitemap.xml",
  "/llms.txt",
]);

// Seconds the edge may keep a response, 0 for never. Only answers that are
// identical for every visitor qualify: metered routes must reach the server
// so the quota counts them, and personal or admin routes hold private data.
// Data only changes when a collection redeploys the server, which purges.
export function edgeMaxAge(pathname: string, query: URLSearchParams): number {
  for (const key of query.keys()) {
    if (key.startsWith("utm_")) {
      return 0;
    }
  }
  if (SHORT_LIVED.has(pathname)) {
    return LANDING_MAX_AGE;
  }
  if (
    LONG_LIVED.has(pathname) ||
    /^\/assets\/[\w.-]+$/.test(pathname) ||
    /^\/signature\/img\/[\w.-]+\.png$/.test(pathname) ||
    /^\/og\/[\w./-]+\.png$/.test(pathname) ||
    /^\/api\/vote\/[0-9]{1,6}$/.test(pathname) ||
    // What a figure of the palmarès counts: public extracts, the same for
    // everyone; the server refuses any other list, deputy shape or query.
    /^\/api\/palmares\/(?:interruptions|applaudissements|applaudissements-camp|protestations)\/[a-z0-9-]{3,80}$/.test(pathname) ||
    /^\/scrutin\/[0-9]{1,6}(?:\.md)?$/.test(pathname) ||
    /^\/texte\/DL[A-Z0-9]{2,30}(?:\.md)?$/.test(pathname) ||
    /^\/texte\/DL[A-Z0-9]{2,30}\/scrutin\/[0-9]{1,6}(?:\.md)?$/.test(pathname) ||
    /^\/depute\/[a-z0-9-]{3,80}(?:\.md)?$/.test(pathname) ||
    /^\/depute\/[a-z0-9-]{3,80}\/theme\/[a-z-]{2,40}(?:\.md)?$/.test(pathname) ||
    /^\/budget\/[a-z0-9-]{2,80}$/.test(pathname) ||
    /^\/sitemap-(?:pages|deputes|textes|scrutins|budget)\.xml$/.test(pathname)
  ) {
    return DAY;
  }
  return 0;
}

export function edgeCacheValue(method: string, pathname: string, query: URLSearchParams, response: Response): string | null {
  if ((method !== "GET" && method !== "HEAD") || response.status !== 200 || response.headers.has("set-cookie")) {
    return null;
  }
  const maxAge = edgeMaxAge(pathname, query);
  return maxAge > 0 ? `max-age=${maxAge}` : null;
}

// Drops every cached copy so the edge serves the data the new deploy loaded.
// Returns false, without throwing, when nothing was purged.
export async function purgeEdgeCache(config: AppConfig, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!config.cloudflareZoneId || !config.cloudflareApiToken) {
    return false;
  }
  try {
    const response = await fetchImpl(`https://api.cloudflare.com/client/v4/zones/${config.cloudflareZoneId}/purge_cache`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.cloudflareApiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ purge_everything: true }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

// Render keeps the old instance serving for a short while after a deploy: a
// purge sent at once could be refilled from it. Waiting lets traffic switch.
export function schedulePurge(config: AppConfig, delayMs = 90_000): void {
  if (!config.cloudflareZoneId || !config.cloudflareApiToken) {
    return;
  }
  const timer = setTimeout(async () => {
    const purged = await purgeEdgeCache(config);
    console.log(purged ? "Cloudflare cache purged." : "Cloudflare cache purge failed: the edge may serve old data until it expires.");
  }, delayMs);
  timer.unref();
}
