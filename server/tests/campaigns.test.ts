import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { campaignOf, recordCampaignVisit } from "../src/campaigns.ts";
import { EDGE_CACHE_HEADER } from "../src/edge-cache.ts";
import { openStore, purgeStale } from "../src/store.ts";
import { BOB } from "./analytics-fixture.ts";
import { startTestApp } from "./helpers.ts";

const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

let lastOctet = 120;
function visitor(agent = BROWSER) {
  lastOctet += 1;
  return { "x-forwarded-for": `203.0.113.${lastOctet}`, "user-agent": agent };
}

test("campaign tags are cleaned and optional", () => {
  assert.deepEqual(campaignOf(new URLSearchParams("utm_source=Député &utm_medium=e-mail&utm_campaign=PQR 33")), {
    source: "depute",
    medium: "e-mail",
    campaign: "pqr-33",
  });
  assert.equal(campaignOf(new URLSearchParams("depute=x&utm_medium=email")), null, "a medium alone says nothing");
  assert.equal(campaignOf(new URLSearchParams(`utm_source=${"a".repeat(500)}`))?.source.length, 60);
});

test("tagged visits are counted per day without anything about the visitor", async () => {
  const started = await startTestApp({}, { ADMIN_EMAILS: "boss@example.org" });
  // The emailed link moves to the deputy's page, its tags with it: the visit is counted there.
  const tags = "utm_source=depute&utm_medium=email&utm_campaign=lancement-deputes";
  const sent = await started.client(visitor()).request(`/?depute=${BOB}&${tags}`, { redirect: "manual" });
  assert.equal(sent.headers.get("location"), `/depute/${BOB}?${tags}`);
  const link = `/depute/${BOB}?${tags}`;
  for (let index = 0; index < 3; index += 1) {
    assert.equal((await started.client(visitor()).request(link)).status, 200);
  }
  await started.client(visitor("WhatsApp/2.24.1 A")).request(link);
  await started.client(visitor()).request(link, { headers: { "sec-purpose": "prefetch" } });
  await started.client(visitor()).request(`/?depute=${BOB}`);

  const rows = started.db.prepare("SELECT * FROM campaign_visits").all() as Array<Record<string, unknown>>;
  assert.equal(rows.length, 1, "link previews, prefetches and untagged visits are not counted");
  assert.deepEqual(Object.keys(rows[0]).sort(), ["campaign", "day", "medium", "page", "source", "visits"]);
  assert.equal(rows[0].visits, 3);
  assert.equal(rows[0].page, `/depute/${BOB}`, "the page, without its query");

  const repeat = started.client(visitor());
  for (let index = 0; index < 15; index += 1) {
    await repeat.request(link);
  }
  const visits = (started.db.prepare("SELECT SUM(visits) AS n FROM campaign_visits").get() as { n: number }).n;
  assert.equal(visits, 13, "one address replaying the link counts 10 times a minute at most");

  const boss = started.client(visitor());
  await boss.signIn("boss@example.org");
  const report = await (await boss.request("/api/admin/campaigns")).json();
  assert.equal(report.total, 13);
  assert.deepEqual(report.sources, [{ source: "depute", visits: 13 }]);
  assert.equal(report.campaigns[0].campaign, "lancement-deputes");
  assert.equal(report.campaigns[0].last7, 13);
  assert.equal((await started.client(visitor()).request("/api/admin/campaigns")).status, 404);

  started.db.prepare("UPDATE campaign_visits SET day = '2020-01-01'").run();
  purgeStale(started.db);
  assert.equal(started.db.prepare("SELECT COUNT(*) AS n FROM campaign_visits").get()?.n, 0, "kept two years");
});

test("tagged visits are counted on every public page, never cached at the edge", async () => {
  const started = await startTestApp();
  const tags = "utm_source=bluesky&utm_medium=social&utm_campaign=hem-31";
  const pages = [
    "/",
    "/hemicycle",
    "/texte/DLR5L17N1",
    "/texte/DLR5L17N1/scrutin/101",
    "/depute/m-alice-0--lfi-nfp",
    "/budget",
    "/budget/justice",
    "/agenda",
    "/methode",
  ];
  for (const page of pages) {
    const response = await started.client(visitor()).request(`${page}?${tags}`);
    assert.equal(response.status, 200, page);
    assert.equal(response.headers.get(EDGE_CACHE_HEADER), null, `${page}: a tagged link must reach the server`);
  }
  // Not pages a visitor lands on: unknown fiches, Markdown copies, data, scripts, admin.
  for (const other of ["/texte/DLR5L17N999", "/texte/DLR5L17N1.md", "/api/votes", "/styles.css", "/admin", "/nulle-part"]) {
    await started.client(visitor()).request(`${other}?${tags}`);
  }
  const rows = started.db.prepare("SELECT page, source, medium, campaign, visits FROM campaign_visits ORDER BY page").all() as Array<Record<string, unknown>>;
  assert.deepEqual(rows.map((row) => row.page), [...pages].sort());
  for (const row of rows) {
    assert.deepEqual({ ...row, page: undefined }, { page: undefined, source: "bluesky", medium: "social", campaign: "hem-31", visits: 1 });
  }
});

test("a read-only view totals the visits per week, network and page", async () => {
  const started = await startTestApp({}, { ADMIN_EMAILS: "boss@example.org" });
  const bluesky = { source: "bluesky", medium: "social", campaign: "budget" };
  const linkedin = { source: "linkedin", medium: "social", campaign: "budget" };
  const at = (day: string) => Date.parse(`${day}T12:00:00Z`);
  recordCampaignVisit(started.db, bluesky, "/budget", at("2026-12-14")); // Monday
  recordCampaignVisit(started.db, bluesky, "/budget", at("2026-12-20")); // Sunday, same week
  recordCampaignVisit(started.db, bluesky, "/budget", at("2026-12-21")); // next Monday
  recordCampaignVisit(started.db, bluesky, "/texte/DLR5L17N1/scrutin/101", at("2026-12-15"));
  recordCampaignVisit(started.db, linkedin, "/budget", at("2026-12-16"));

  const weeks = started.db
    .prepare("SELECT week, source, page, visits FROM campaign_weeks ORDER BY week, source, page")
    .all()
    .map((row) => ({ ...row }));
  assert.deepEqual(weeks, [
    { week: "2026-12-14", source: "bluesky", page: "/budget", visits: 2 },
    { week: "2026-12-14", source: "bluesky", page: "/texte/DLR5L17N1/scrutin/101", visits: 1 },
    { week: "2026-12-14", source: "linkedin", page: "/budget", visits: 1 },
    { week: "2026-12-21", source: "bluesky", page: "/budget", visits: 1 },
  ]);
  assert.throws(() => started.db.prepare("DELETE FROM campaign_weeks").run(), /view/i);

  const boss = started.client(visitor());
  await boss.signIn("boss@example.org");
  const report = await (await boss.request("/api/admin/campaigns")).json();
  assert.ok(Array.isArray(report.weeks), "the admin report carries the weekly totals");
});

test("visits counted before pages were recorded are kept, with no page", () => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "campaigns-")), "app.sqlite");
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE campaign_visits (day TEXT NOT NULL, source TEXT NOT NULL, medium TEXT NOT NULL,
    campaign TEXT NOT NULL, visits INTEGER NOT NULL, PRIMARY KEY (day, source, medium, campaign)) WITHOUT ROWID;
    INSERT INTO campaign_visits VALUES ('2026-12-01', 'depute', 'email', 'lancement-deputes', 7);`);
  old.close();
  const db = openStore(file);
  assert.deepEqual({ ...(db.prepare("SELECT * FROM campaign_visits").get() as object) }, {
    day: "2026-12-01", source: "depute", medium: "email", campaign: "lancement-deputes", page: "", visits: 7,
  });
  recordCampaignVisit(db, { source: "depute", medium: "email", campaign: "lancement-deputes" }, "/", Date.parse("2026-12-01T12:00:00Z"));
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM campaign_visits").get() as { n: number }).n, 2);
  db.close();
  assert.doesNotThrow(() => openStore(file).close(), "opening again changes nothing");
});
