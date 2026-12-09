import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openAnalytics } from "../src/analytics.ts";
import { loadDashboardData } from "../src/data.ts";
import { renderVotePage } from "../src/vote-page.ts";
import { analyticsFixturePath, assertSemantic, startTestApp } from "./helpers.ts";

const BUNDLE = loadDashboardData(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "dashboard-data.json"));

async function page(number: string | number) {
  const { request } = await startTestApp();
  const response = await request(`/scrutin/${number}`);
  return { response, html: await response.text() };
}

test("serves the vote page with its counts, threshold and hemicycle", async () => {
  const { response, html } = await page(101);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "max-age=86400");
  assert.match(html, /<h1[\s>]/);
  assert.match(html, /seuil : 7/);
  assert.match(html, /Il fallait 7 voix pour l'adopter\./);
  const hemi = (html.match(/<figure class="hemi"[\s\S]*?<\/figure>/) || [""])[0];
  const seats = (hemi.match(/<svg viewBox[\s\S]*?<\/svg>/) || [""])[0];
  assert.equal((seats.match(/<use /g) || []).length, 577);
  assert.match(html, /<title>Qui a voté quoi au scrutin n° 101 · Hemiscope<\/title>/);
  assert.match(html, /<link rel="canonical" href="[^"]*\/scrutin\/101" \/>/);
  assert.match(html, /<meta property="og:image" content="[^"]*\/og\/accueil\.png" \/>/);
  assert.match(html, /"@type":"BreadcrumbList"/);
  assert.match(html, /"@type":"Legislation"/);
  assert.match(html, /href="\/texte\/DLR5L17N1"/);
  assert.match(html, /Voir la fiche du texte/);
  assert.match(html, /Ce vote, et après/);
  assert.match(html, /Est-ce déjà une loi/);
  assert.doesNotMatch(html, /Pourquoi une deuxième lecture/);
  assert.match(html, /data-report-subject="scrutin:101"/);
  assert.match(html, /<script src="\/fiches\.js\?v=[\w-]+" defer><\/script>/);
  assert.match(html, /aria-current="page" data-nav="votes"/);
  // No quota-gate.js here: the header links to the sign-in dialog.
  assert.doesNotMatch(html, /id="signInButton"/);
  assert.match(html, /href="\/hemicycle\?connexion=1"/);
  assert.match(html, /href="\/hemicycle\?onglet=votes&amp;scrutin=101"/);
});

test("renders a vote that belongs to no dossier", async () => {
  const { response, html } = await page(102);
  assert.equal(response.status, 200);
  assert.doesNotMatch(html, /Voir la fiche du texte/);
  assert.doesNotMatch(html, /Ce vote, et après/);
  assert.doesNotMatch(html, /Ce qui s'est joué avant/);
  assert.doesNotMatch(html, /"@type":"Legislation"/);
});

test("answers 404 for an unknown or malformed number", async () => {
  const { request } = await startTestApp();
  for (const url of ["/scrutin/0", "/scrutin/9999999", "/scrutin/abc", "/scrutin/999999"]) {
    const response = await request(url);
    assert.equal(response.status, 404, url);
    const html = await response.text();
    assert.match(html, /Cette fiche n'existe pas/, url);
    assert.match(html, /<meta name="robots" content="noindex/, url);
    assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), null, url);
  }
});

test("one highlight per page", async () => {
  for (const number of [101, 102, 103]) {
    const { html } = await page(number);
    assert.equal((html.match(/class="hl"/g) || []).length, 1, String(number));
    assert.match(html, /<h1[^>]*>[^]*?<span class="hl">[^]*?<\/h1>/, String(number));
  }
});

test("the result names no winner in colour", async () => {
  const { html } = await page(101);
  assert.match(html, /<span class="issue outcome">[^]*?Adopté<\/span>/);
  const highlighted = (html.match(/<span class="hl">([^<]*)<\/span>/) || ["", ""])[1];
  assert.doesNotMatch(highlighted, /Adopté|Rejeté|pour|contre/i);
  const rejected = await page(103);
  assert.match(rejected.html, /<span class="issue outcome">[^]*?Rejeté<\/span>/);
});

test("the vote positions are embedded for the lookup and escaped", () => {
  const analytics = openAnalytics(analyticsFixturePath());
  assert.ok(analytics);
  const vote = structuredClone(analytics.votePage(101, BUNDLE.partyOrder));
  assert.ok(vote);
  const seat = vote.seats.find((entry) => entry.id);
  assert.ok(seat);
  seat.name = "M. <script>Eve</script>";
  const html = renderVotePage(vote, BUNDLE);
  const json = (html.match(/<script type="application\/json" id="vote-positions">([^]*?)<\/script>/) || ["", ""])[1];
  assert.ok(json, "embedded positions");
  assert.match(json, /M\. \\u003cscript>Eve\\u003c\/script>/);
  assert.doesNotMatch(json, /<script>/);
  const positions = JSON.parse(json) as Array<{ id: string; name: string; party: string; place: string; position: string }>;
  assert.equal(positions.length, vote.seats.filter((entry) => entry.id).length);
  assert.ok(positions.every((entry) => entry.id && entry.name && ["pour", "contre", "abstention", "nv"].includes(entry.position)));
  assert.doesNotMatch(html.replace(/<script[^]*?<\/script>/g, ""), /<script>Eve/);
});

test("the vote page passes assertSemantic", async () => {
  for (const number of [101, 102, 103]) {
    const { html } = await page(number);
    assertSemantic(html);
  }
});

test("only final, motion and key votes are indexable", async () => {
  assert.match((await page(101)).html, /<meta name="robots" content="index, follow" \/>/);
  assert.match((await page(102)).html, /<meta name="robots" content="index, follow" \/>/);
  assert.match((await page(103)).html, /<meta name="robots" content="noindex, follow" \/>/);
});

test("fiches.js is served and cached at the edge", async () => {
  const { request } = await startTestApp();
  const response = await request("/fiches.js");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /javascript/);
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "max-age=86400");
  const js = await response.text();
  assert.match(js, /function initDeputyLookup/);
  assert.match(js, /function initReport/);
});

// The fiches carry data in style attributes (bar widths, group dots, the vote
// sprite's colours). The policy allows those attributes only: <style> elements
// and style sheets from elsewhere stay blocked.
test("the security policy lets the fiches use style attributes and nothing more", async () => {
  const { response } = await page(101);
  const policy = response.headers.get("content-security-policy") || "";
  assert.match(policy, /style-src 'self'(;|$)/);
  assert.match(policy, /style-src-attr 'unsafe-inline'/);
  assert.doesNotMatch(policy, /style-src 'self' 'unsafe-inline'/);
  assert.doesNotMatch(policy, /script-src[^;]*unsafe-inline/);
});
