import { votePath } from "../src/fiche-parts.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Analytics } from "../src/analytics.ts";
import { analyticsFixturePath, ORIGIN, phantomDeputiesFixture, startTestApp } from "./helpers.ts";

const ALICE = "m-alice-0--lfi-nfp";
const DAY = "max-age=86400";

function locs(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]);
}

test("robots.txt points to the sitemap and keeps the API out", async () => {
  const { request } = await startTestApp();
  const response = await request("/robots.txt");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /^text\/plain; charset=utf-8/);
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), DAY);
  const body = await response.text();
  assert.equal(
    body,
    ["User-agent: *", "Content-Signal: search=yes, ai-input=yes, ai-train=yes", "Allow: /", "Disallow: /api/", "Disallow: /admin", "Disallow: /desabonnement", "Disallow: /lettre/", "", `Sitemap: ${ORIGIN}/sitemap.xml`, ""].join("\n"),
  );
  // No rule of its own for an AI crawler: the site wants to be read, quoted and
  // learnt from (maintainer's decision, 9 December 2026: ai-train=yes).
  assert.doesNotMatch(body, /GPTBot|ClaudeBot|CCBot|Google-Extended/i);
});

test("the sitemap lists only indexable fiches", async () => {
  const { request } = await startTestApp();
  const index = await request("/sitemap.xml");
  assert.equal(index.status, 200);
  assert.match(index.headers.get("content-type") || "", /^application\/xml; charset=utf-8/);
  assert.equal(index.headers.get("Cloudflare-CDN-Cache-Control"), DAY);
  const indexXml = await index.text();
  assert.match(indexXml, /<sitemapindex xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.deepEqual(locs(indexXml), ["pages", "deputes", "textes", "scrutins", "budget"].map((kind) => `${ORIGIN}/sitemap-${kind}.xml`));
  assert.match(indexXml, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);

  const part = async (kind: string) => {
    const response = await request(`/sitemap-${kind}.xml`);
    assert.equal(response.status, 200, kind);
    assert.match(response.headers.get("content-type") || "", /^application\/xml; charset=utf-8/);
    assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), DAY);
    const xml = await response.text();
    assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
    return locs(xml);
  };
  assert.deepEqual(await part("pages"), ["/", "/agenda", "/methode", "/glossaire", "/a-propos"].map((page) => `${ORIGIN}${page}`));
  const scrutins = await part("scrutins");
  assert.ok(scrutins.includes(`${ORIGIN}/texte/DLR5L17N1/scrutin/105`), "vote on the whole text, under its text");
  assert.ok(scrutins.includes(`${ORIGIN}/scrutin/102`), "censure motion");
  assert.ok(!scrutins.some((url) => url.endsWith("/scrutin/104")), "an amendment vote stays out");
  assert.ok(!scrutins.includes(`${ORIGIN}/scrutin/103`), "an amendment vote stays out");
  const textes = await part("textes");
  assert.ok(textes.includes(`${ORIGIN}/texte/DLR5L17N1`));
  assert.ok(textes.includes(`${ORIGIN}/texte/DLR5L17N2`), "debated in the sitting: indexable (rulings R8, R9, R12)");
  assert.ok(!textes.includes(`${ORIGIN}/texte/DLR5L17N3`), "no debate, no vote, no description");
  const deputes = await part("deputes");
  assert.ok(deputes.includes(`${ORIGIN}/depute/${ALICE}`));
  assert.ok(!deputes.some((url) => url.endsWith("--gouv")), "no page for a member of the Government");
  assert.equal((await request("/sitemap-autres.xml")).status, 404);

  // The sitemap reads the same rule as the pages' `indexable` flag, over the whole fixture,
  // plus three rows that must never get a fiche (silent, acteur id PA0, empty acteur id).
  const compare = (file: string) => {
    const analytics = new Analytics(file);
    const fiches = analytics.indexableFiches();
    assert.strictEqual(analytics.indexableFiches(), fiches, "cached like the other fiche views");
    const db = new DatabaseSync(file, { readOnly: true });
    const ids = (sql: string) => (db.prepare(sql).all() as Array<{ key: string | number }>).map((row) => row.key);
    const everyDeputy = ids("SELECT id AS key FROM politicians ORDER BY id") as string[];
    const dossiers = ids("SELECT uid AS key FROM dossiers ORDER BY uid") as string[];
    const votes = ids("SELECT number AS key FROM votes ORDER BY number") as number[];
    db.close();
    assert.deepEqual(
      [...fiches.deputes].sort(),
      everyDeputy.filter((id) => analytics.deputyPage(id)?.indexable === true),
    );
    assert.deepEqual(
      [...fiches.textes].sort(),
      dossiers.filter((uid) => analytics.dossier(uid, { showUnreviewed: false })?.indexable === true),
    );
    assert.deepEqual(
      fiches.scrutins.map((vote) => vote.number).sort((a, b) => a - b),
      votes.filter((number) => analytics.votePage(number)?.indexable === true),
    );
    return { analytics, fiches };
  };
  const { fiches } = compare(analyticsFixturePath());
  const phantoms = phantomDeputiesFixture();
  const withPhantoms = compare(phantoms.path);
  for (const id of Object.values(phantoms.ids)) {
    assert.ok(!withPhantoms.fiches.deputes.includes(id), `${id} stays out of the sitemap`);
    assert.equal(withPhantoms.analytics.deputyPage(id), null, `${id} has no fiche`);
  }
  assert.deepEqual(withPhantoms.fiches.deputes, fiches.deputes, "the phantom rows change nothing");
  assert.deepEqual(deputes, fiches.deputes.map((id) => `${ORIGIN}/depute/${id}`));
  assert.deepEqual(textes, fiches.textes.map((uid) => `${ORIGIN}/texte/${uid}`));
  assert.deepEqual(scrutins, fiches.scrutins.map((vote) => `${ORIGIN}${votePath(vote.number, vote.home)}`));
});

test("every sitemap URL answers 200", async () => {
  const { request } = await startTestApp();
  const parts = locs(await (await request("/sitemap.xml")).text());
  let count = 0;
  for (const part of parts) {
    for (const url of locs(await (await request(new URL(part).pathname)).text())) {
      assert.ok(url.startsWith(`${ORIGIN}/`), url);
      const response = await request(new URL(url).pathname);
      assert.equal(response.status, 200, url);
      const html = await response.text();
      if (/\/(?:depute|texte|scrutin|budget)\//.test(url)) {
        assert.match(html, /<meta name="robots" content="index, follow" \/>/, url);
        assert.ok(html.includes(`<link rel="canonical" href="${url}" />`), url);
      }
      count += 1;
    }
  }
  assert.ok(count > 10, `${count} URLs`);
});

test("a shared /hemicycle link names the fiche as canonical", async () => {
  const { request } = await startTestApp();
  const canonical = async (path: string) => {
    const html = await (await request(path)).text();
    return (/<link rel="canonical" href="([^"]*)" \/>/.exec(html) || ["", ""])[1];
  };
  // A deputy link moves to the fiche (deputy-analysis.test.ts); during a follow, the canonical names it.
  assert.equal(await canonical(`/hemicycle?depute=${ALICE}&suivre=${ALICE}`), `${ORIGIN}/depute/${ALICE}`);
  assert.equal(await canonical(`/?depute=${ALICE}&suivre=${ALICE}`), `${ORIGIN}/depute/${ALICE}`);
  assert.equal(await canonical("/hemicycle?scrutin=105"), `${ORIGIN}/scrutin/105`);
  // No fiche: the current canonical stays.
  assert.equal(await canonical("/hemicycle?scrutin=999999"), `${ORIGIN}/`);
  assert.equal(await canonical("/hemicycle?depute=mme-carla--gouv"), `${ORIGIN}/?depute=mme-carla--gouv`);
  assert.equal(await canonical("/hemicycle?groupe=RN"), `${ORIGIN}/?groupe=RN`);
  // Without JavaScript, the tool still leads to the fiches and the agenda.
  const noscript = async (path: string) => (/<noscript>([\s\S]*?)<\/noscript>/.exec(await (await request(path)).text()) || ["", ""])[1];
  const plain = await noscript("/hemicycle");
  assert.match(plain, /href="\/agenda"/);
  assert.match(plain, /href="\/sitemap\.xml"/);
  assert.match(await noscript(`/hemicycle?depute=${ALICE}&suivre=${ALICE}`), new RegExp(`href="/depute/${ALICE}"`));
  assert.match(await noscript("/hemicycle?scrutin=105"), /href="\/scrutin\/105"/);
});

test("llms.txt names no model and links the method", async () => {
  const { request } = await startTestApp();
  const response = await request("/llms.txt");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /^text\/plain; charset=utf-8/);
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), DAY);
  const body = await response.text();
  assert.match(body, /^# Hemiscope\n/);
  assert.ok(body.includes(`${ORIGIN}/methode`));
  for (const template of ["/texte/<identifiant>/scrutin/<numéro>", "/texte/<identifiant>", "/depute/<identifiant>"]) {
    assert.ok(body.includes(`${ORIGIN}${template}`), template);
    assert.ok(body.includes(`${ORIGIN}${template}.md`), `${template}.md`);
  }
  assert.ok(body.includes(`${ORIGIN}/budget`), "the budget index is listed");
  assert.ok(body.includes(`${ORIGIN}/budget/<mission>`), "the mission pages are listed");
  assert.match(body, /CC BY-SA 4\.0/);
  assert.match(body, /Licence Ouverte 2\.0/);
  assert.doesNotMatch(body, /deepseek|mistral|openrouter|typesafe|jev|gpt|openai|claude|anthropic|gemini|llama/i);
});
