import assert from "node:assert/strict";
import { test } from "node:test";
import { openAnalytics } from "../src/analytics.ts";
import { sitemapPaths } from "../src/crawl.ts";
import { edgeMaxAge } from "../src/edge-cache.ts";
import { analyticsFixturePath, assertSemantic, ORIGIN, POLITICIANS, startTestApp } from "./helpers.ts";

// The deputy page is the home of the deputy (piste A, 2026-12-17): the tool's
// analyses move onto it, metered in the browser, readable in full by crawlers.
const ALICE = "m-alice-0--lfi-nfp";
const BOB = "m-bob--rn";

function jsonLd(html: string): Array<Record<string, unknown>> {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((match) => JSON.parse(match[1]));
}

function analysisSections(html: string): string[] {
  return [...html.matchAll(/<section class="fsec fsec--analyse"[^>]*aria-labelledby="([^"]+)"/g)].map((match) => match[1]);
}

async function meter(request: (path: string, init?: RequestInit) => Promise<Response>, id: string, theme = "") {
  return request(`/api/meter?depute=${encodeURIComponent(id)}${theme ? `&theme=${encodeURIComponent(theme)}` : ""}`, {
    method: "POST",
    headers: { origin: ORIGIN },
  });
}

test("the deputy page carries the tool's analyses, in the HTML itself", async () => {
  const { request } = await startTestApp();
  const html = await (await request(`/depute/${ALICE}`)).text();
  assert.deepEqual(analysisSections(html), ["h-stances", "h-excerpts", "h-session", "h-words"]);
  // Vote announcement with its quote, the key votes missed and their caveat.
  assert.match(html, /Nous voterons pour ce texte\./);
  assert.match(html, /Une absence n(?:'|&#39;)est pas forcément un manque d(?:'|&#39;)assiduité/);
  // Whole paragraphs of the record, each with its sitting.
  assert.match(html, /Nous défendons une aide à mourir strictement encadrée/);
  // In the chamber: interruptions and a favourite retort.
  assert.match(html, /interruptions? par séance/);
  assert.match(html, /C(?:'|&#39;)est une blague !/);
  // Words: the distinctive expression.
  assert.match(html, /justice fiscale/);
  assertSemantic(html);
});

test("the analyses come after the votes and before the latest speeches", async () => {
  const { request } = await startTestApp();
  const html = await (await request(`/depute/${ALICE}`)).text();
  const order = ['id="h-votes"', 'id="h-stances"', 'id="h-words"', 'id="h-talks"'].map((needle) => html.indexOf(needle));
  order.forEach((position, index) => assert.ok(position > 0, `section ${index}`));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test("the metered sections are declared to search engines, never hidden from them", async () => {
  const { request } = await startTestApp();
  const html = await (await request(`/depute/${ALICE}`)).text();
  const page = jsonLd(html).find((item) => item["@type"] === "WebPage");
  assert.ok(page, "a WebPage JSON-LD");
  assert.equal(page.isAccessibleForFree, false);
  assert.deepEqual(page.hasPart, { "@type": "WebPageElement", isAccessibleForFree: false, cssSelector: ".fsec--analyse" });
  // Nothing of the analyses is hidden in the served HTML.
  for (const id of analysisSections(html)) {
    const start = html.indexOf(`aria-labelledby="${id}"`);
    assert.doesNotMatch(html.slice(start - 120, start), /hidden/);
  }
  assert.match(html, /<aside class="lock" data-meter-lock hidden data-depute="m-alice-0--lfi-nfp" data-theme="">/);
});

test("each topic leads to the deputy's page on that theme", async () => {
  const { request } = await startTestApp();
  const html = await (await request(`/depute/${ALICE}`)).text();
  assert.match(html, /<a href="\/depute\/m-alice-0--lfi-nfp\/theme\/fin-de-vie">Fin de vie<\/a>/);
});

test("the theme page filters the analyses and names the theme", async () => {
  const { request } = await startTestApp();
  const response = await request(`/depute/${BOB}/theme/securite`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "max-age=86400");
  const html = await response.text();
  assert.match(html, /<title>Ce que dit Bob sur « Sécurité et police » à l(?:'|&#39;)Assemblée nationale · Hemiscope<\/title>/);
  assert.match(html, /<link rel="canonical" href="[^"]*\/depute\/m-bob--rn\/theme\/securite" \/>/);
  assert.match(html, /<span class="crumb__x" aria-current="page">Sécurité et police<\/span>/);
  assert.match(html, /2 interventions sur ce thème, soit 67 % de sa parole/);
  assert.match(html, /la sécurité dans les transports publics/);
  assert.match(html, /<a class="more" href="\/depute\/m-bob--rn">Toute sa fiche/);
  assertSemantic(html);
});

test("a theme page is indexed only from 5 speeches on the theme", async () => {
  const { request } = await startTestApp();
  const html = await (await request(`/depute/${BOB}/theme/securite`)).text();
  assert.match(html, /<meta name="robots" content="noindex/);
});

test("an unknown or malformed theme answers 404", async () => {
  const { request } = await startTestApp();
  for (const path of [`/depute/${BOB}/theme/inconnu`, `/depute/${BOB}/theme/<x>`, `/depute/inconnu-x/theme/securite`]) {
    const response = await request(path);
    assert.equal(response.status, 404, path);
  }
});

test("theme pages are cached a day at the edge", () => {
  assert.equal(edgeMaxAge(`/depute/${BOB}/theme/securite`, new URLSearchParams()), 86400);
  assert.equal(edgeMaxAge("/api/meter", new URLSearchParams()), 0);
});

test("opening a deputy page counts one analysis, once per page", async () => {
  const { request } = await startTestApp();
  const first = await meter(request, ALICE);
  assert.equal(first.status, 200);
  assert.equal((await first.json()).quota.remaining, 9);
  const again = await meter(request, ALICE);
  assert.equal((await again.json()).quota.remaining, 9, "reopening the same page is free");
  const theme = await meter(request, ALICE, "fin-de-vie");
  assert.equal((await theme.json()).quota.remaining, 8, "a theme page is another analysis");
});

test("the page and the tool share one count", async () => {
  const { request } = await startTestApp();
  await request(`/api/politician/${ALICE}`);
  const response = await meter(request, ALICE);
  assert.equal((await response.json()).quota.remaining, 9);
});

test("past the free analyses, the page says so; signed in, it never does", async () => {
  const anonymous = await startTestApp();
  for (let index = 0; index < 10; index += 1) {
    assert.equal((await meter(anonymous.request, POLITICIANS[index])).status, 200);
  }
  const blocked = await meter(anonymous.request, POLITICIANS[10]);
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).error, "quota_exceeded");

  const member = await startTestApp();
  await member.signIn("lectrice@example.org");
  for (let index = 0; index < 11; index += 1) {
    const response = await meter(member.request, POLITICIANS[index]);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).quota.unlimited, true);
  }
});

test("the meter refuses another origin, an unknown deputy or theme", async () => {
  const { request } = await startTestApp();
  const foreign = await request(`/api/meter?depute=${ALICE}`, { method: "POST", headers: { origin: "https://ailleurs.example" } });
  assert.equal(foreign.status, 403);
  assert.equal((await meter(request, "inconnu-x")).status, 404);
  assert.equal((await meter(request, ALICE, "inconnu")).status, 404);
});

test("a link to the tool's deputy view moves for good to the page", async () => {
  const { request } = await startTestApp();
  const plain = await request(`/hemicycle?onglet=depute&depute=${ALICE}`, { redirect: "manual" });
  assert.equal(plain.status, 301);
  assert.equal(plain.headers.get("location"), `/depute/${ALICE}`);
  const themed = await request(`/hemicycle?onglet=depute&depute=${BOB}&theme=securite&periode=2025`, { redirect: "manual" });
  assert.equal(themed.headers.get("location"), `/depute/${BOB}/theme/securite`);
  const home = await request(`/?depute=${ALICE}`, { redirect: "manual" });
  assert.equal(home.headers.get("location"), `/depute/${ALICE}`);
});

test("the sign-in and follow journeys stay in the tool", async () => {
  const { request } = await startTestApp();
  for (const query of [`depute=${ALICE}&suivre=${ALICE}`, `depute=${ALICE}&verifie=1`, `depute=${ALICE}&connexion=1`, "depute=inconnu-x", "onglet=depute"]) {
    const response = await request(`/hemicycle?${query}`, { redirect: "manual" });
    assert.equal(response.status, 200, query);
  }
});

test("the markdown variant carries the analyses too", async () => {
  const { request } = await startTestApp();
  const md = await (await request(`/depute/${ALICE}.md`)).text();
  assert.match(md, /## Ce qu'il a annoncé en séance/);
  assert.match(md, /Nous voterons pour ce texte\./);
  assert.match(md, /## Ses interventions/);
  assert.match(md, /## En séance/);
  assert.match(md, /## Ses mots/);
});

test("the sitemap lists theme pages from 5 speeches on the theme", async () => {
  const { request } = await startTestApp();
  const xml = await (await request("/sitemap-deputes.xml")).text();
  assert.doesNotMatch(xml, /\/theme\//, "no deputy of the fixture speaks 5 times on one theme");
  const analytics = openAnalytics(analyticsFixturePath());
  assert.ok(analytics);
  const pages = analytics.deputyThemePages(2);
  assert.ok(pages.some((row) => row.id === BOB && row.theme === "securite"));
  assert.ok(pages.every((row) => analytics.hasDeputyPage(row.id)));
  const paths = sitemapPaths("deputes", { deputes: [BOB], textes: [], scrutins: [], deputyThemes: [{ id: BOB, theme: "securite" }] });
  assert.deepEqual(paths, [`/depute/${BOB}`, `/depute/${BOB}/theme/securite`]);
});
