import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { EDGE_CACHE_HEADER, edgeMaxAge, purgeEdgeCache } from "../src/edge-cache.ts";
import { POLITICIANS, startTestApp, testConfig } from "./helpers.ts";

const DAY = 24 * 60 * 60;
const ZONE = "0123456789abcdef0123456789abcdef";

function query(search = ""): URLSearchParams {
  return new URLSearchParams(search);
}

test("public pages, assets and open-data API reads may be cached at the edge", () => {
  assert.equal(edgeMaxAge("/", query()), 15 * 60);
  assert.equal(edgeMaxAge("/agenda", query()), 15 * 60);
  for (const page of ["/hemicycle", "/index.html", "/conditions", "/methode", "/a-propos"]) {
    assert.equal(edgeMaxAge(page, query()), DAY, page);
  }
  for (const asset of ["/app.js", "/pages.js", "/styles.css", "/quota-gate.js", "/newsletter.js", "/assets/palais.png"]) {
    assert.equal(edgeMaxAge(asset, query()), DAY, asset);
  }
  for (const api of ["/api/votes", "/api/texts", "/api/communes", "/api/vote/1234"]) {
    assert.equal(edgeMaxAge(api, query("theme=fin-de-vie")), DAY, api);
  }
  for (const card of ["/og/accueil.png", "/og/texte/DLR5L17N54445.png", "/og/scrutin/101.png", "/og/budget.png"]) {
    assert.equal(edgeMaxAge(card, query()), DAY, card);
  }
});

test("budget routes are cached one day", async () => {
  for (const pathname of ["/budget", "/budget/justice", "/budget/ecologie-developpement-et-mobilite-durables", "/budget.css", "/sitemap-budget.xml"]) {
    assert.equal(edgeMaxAge(pathname, query()), DAY, pathname);
  }
  for (const pathname of ["/budget/Justice", "/budget/a", "/budget/justice/plus", "/budget/"]) {
    assert.equal(edgeMaxAge(pathname, query()), 0, pathname);
  }
  const app = await startTestApp();
  for (const url of ["/budget", "/budget/justice"]) {
    const response = await app.request(url);
    assert.equal(response.status, 200, url);
    assert.equal(response.headers.get(EDGE_CACHE_HEADER), `max-age=${DAY}`, url);
    assert.equal(response.headers.get("cache-control"), "no-store", url);
  }
  // A 404 is never kept.
  assert.equal((await app.request("/budget/inconnue")).headers.get(EDGE_CACHE_HEADER), null);
});

test("metered, personal and campaign requests never reach the edge cache", () => {
  for (const pathname of [
    "/api/politician/PA1",
    "/api/party/PO1",
    "/api/theme/sante",
    "/api/assembly",
    "/api/bootstrap",
    "/api/quota",
    "/api/follows",
    "/api/register",
    "/api/auth/session",
    "/admin",
    "/admin.js",
    "/api/vote/abc",
    "/inconnu",
  ]) {
    assert.equal(edgeMaxAge(pathname, query()), 0, pathname);
  }
  // A campaign visit is counted by the server: a cached page would hide it.
  assert.equal(edgeMaxAge("/", query("utm_source=newsletter")), 0);
  assert.equal(edgeMaxAge("/api/votes", query("utm_campaign=x")), 0);
});

test("the server marks cacheable answers for the edge only, browsers still get no-store", async () => {
  const app = await startTestApp();
  const votes = await app.request("/api/votes");
  assert.equal(votes.status, 200);
  assert.equal(votes.headers.get(EDGE_CACHE_HEADER), `max-age=${DAY}`);
  assert.equal(votes.headers.get("cache-control"), "no-store");

  const landing = await app.request("/");
  assert.equal(landing.headers.get(EDGE_CACHE_HEADER), `max-age=${15 * 60}`);

  for (const pathname of [`/api/politician/${POLITICIANS[0]}`, "/?utm_source=x", "/api/bootstrap", "/admin"]) {
    const response = await app.request(pathname);
    assert.equal(response.headers.get(EDGE_CACHE_HEADER), null, pathname);
  }

  // An error is never cached.
  const bad = await app.request("/api/votes?theme=inconnu");
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get(EDGE_CACHE_HEADER), null);
});

test("purging asks Cloudflare to drop the whole zone", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }) as typeof fetch;
  const config = testConfig({ cloudflareZoneId: ZONE, cloudflareApiToken: "token" });

  assert.equal(await purgeEdgeCache(config, fakeFetch), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.cloudflare.com/client/v4/zones/${ZONE}/purge_cache`);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(new Headers(calls[0].init.headers).get("authorization"), "Bearer token");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { purge_everything: true });
});

test("purging does nothing without Cloudflare settings and reports a refusal", async () => {
  let called = false;
  const noFetch = (async () => {
    called = true;
    return new Response("{}");
  }) as typeof fetch;
  assert.equal(await purgeEdgeCache(testConfig(), noFetch), false);
  assert.equal(called, false);

  const refused = (async () => new Response("{}", { status: 403 })) as typeof fetch;
  const config = testConfig({ cloudflareZoneId: ZONE, cloudflareApiToken: "token" });
  assert.equal(await purgeEdgeCache(config, refused), false);

  const offline = (async () => {
    throw new Error("network down");
  }) as typeof fetch;
  assert.equal(await purgeEdgeCache(config, offline), false);
});

test("Cloudflare settings come from the environment and both are required", () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "hemiscope-cf-"));
  const base = { NODE_ENV: "test", DATA_DIR: dataDir };
  const config = loadConfig({ ...base, CLOUDFLARE_ZONE_ID: ZONE, CLOUDFLARE_API_TOKEN: "token" });
  assert.equal(config.cloudflareZoneId, ZONE);
  assert.equal(config.cloudflareApiToken, "token");

  const none = loadConfig(base);
  assert.equal(none.cloudflareZoneId, "");
  assert.equal(none.cloudflareApiToken, "");

  assert.throws(() => loadConfig({ ...base, CLOUDFLARE_ZONE_ID: ZONE }), /CLOUDFLARE_API_TOKEN/);
  assert.throws(() => loadConfig({ ...base, CLOUDFLARE_ZONE_ID: "nope", CLOUDFLARE_API_TOKEN: "t" }), /CLOUDFLARE_ZONE_ID/);
});
