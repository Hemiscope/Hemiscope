import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openAnalytics } from "../src/analytics.ts";
import { loadDashboardData } from "../src/data.ts";
import { beforeLead, renderVotePage, SAME_DAY_SHOWN } from "../src/vote-page.ts";
import { resultBar } from "../src/fiche-parts.ts";
import type { VotePage } from "../src/analytics.ts";
import { analyticsFixturePath, assertSemantic, REJECTED, rejectedDossierFixture, startTestApp } from "./helpers.ts";

const BUNDLE = loadDashboardData(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "dashboard-data.json"));

async function page(number: string | number) {
  const { request } = await startTestApp();
  const first = await request(`/scrutin/${number}`);
  // A vote with a text lives under it: follow the permanent move once.
  const response = first.status === 301 ? await request(first.headers.get("location") || "") : first;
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
  assert.match(html, /<meta property="og:image" content="[^"]*\/og\/scrutin\/101\.png" \/>/);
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

// Scrutin 104: no RN member voted, LFI_NFP split 6 for, 6 against.
test("a group with no voter reads « Aucun vote », a tie reads « Partagé »", async () => {
  const { html } = await page(104);
  const rows = html.match(/<div class="grow">[\s\S]*?<\/small>/g) || [];
  const rowOf = (name: RegExp) => rows.find((row) => name.test(row)) || "";
  assert.match(rowOf(/Rassemblement national/), /<span class="grow__pos">Aucun vote<\/span>/);
  assert.match(rowOf(/France insoumise/), /<span class="grow__pos">Partagé<\/span>/);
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

// The site's policy forbids inline styles: the fiche draws bars, group dots and
// vote marks with SVG attributes and fiches.css, never a style attribute.
test("the vote page needs no style attribute and the policy allows none", async () => {
  const { response, html } = await page(101);
  assert.doesNotMatch(html, / style="/);
  const policy = response.headers.get("content-security-policy") || "";
  assert.match(policy, /style-src 'self'(;|$)/);
  assert.doesNotMatch(policy, /style-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(policy, /script-src[^;]*unsafe-inline/);
  const missing = await page(999999);
  assert.doesNotMatch(missing.html, / style="/);
});

test("the result bar is drawn in SVG, with no threshold tick under it", async () => {
  const { html } = await page(101);
  const result = (html.match(/<section class="result"[\s\S]*?<\/section>/) || [""])[0];
  const bar = (result.match(/<div class="rbar"[\s\S]*?<\/div>/) || [""])[0];
  assert.match(bar, /<svg[^>]*>[\s\S]*<rect [^>]*class="p"[^>]*width="[\d.]+%"/);
  assert.doesNotMatch(result, /class="thr"|rbar__thr/);
  // The threshold is still spelled out once, under the gauge.
  assert.equal((result.match(/seuil : 7\b/g) || []).length, 1);
  assert.match(result, /<div class="gauge" aria-hidden="true"><svg[^>]*>[\s\S]*<\/svg><\/div>/);
});

test("fiches.js writes no style attribute", async () => {
  const { request } = await startTestApp();
  const js = await (await request("/fiches.js")).text();
  assert.doesNotMatch(js, /style=/);
  assert.match(js, /class="grp__dot"/);
});

test("a vote that rejects the whole text answers honestly whether it is a law", async () => {
  const { request } = await startTestApp({}, { ANALYTICS_DB_PATH: rejectedDossierFixture() });
  const first = await request(`/scrutin/${REJECTED.number}`);
  const html = await (first.status === 301 ? await request(first.headers.get("location") || "") : first).text();
  assert.match(html, /Est-ce déjà une loi.\?<\/h3><p>Non\. L(?:'|&#39;)Assemblée a rejeté ce texte lors de ce vote\./);
  assert.doesNotMatch(html, /Pas encore/);
});

test("the lead before the vote agrees with the number of other votes shown", async () => {
  const { request } = await startTestApp();
  const one = "Le même jour, l'Assemblée a voté deux fois sur ce texte, ce scrutin compris. Voici l'autre vote.";
  const html = await (await request("/texte/DLR5L17N1/scrutin/101")).text();
  assert.ok(html.includes(one.replaceAll("'", "&#39;")) || html.includes(one), "scrutin 101");
  const markdown = (await (await request("/texte/DLR5L17N1/scrutin/101.md")).text()).replaceAll("\\", "");
  assert.ok(markdown.includes(one), "scrutin 101 in Markdown");
  const withOthers = (count: number) => beforeLead({ sameDay: Array.from({ length: count }, () => ({})) } as unknown as VotePage);
  assert.match(withOthers(3), /Voici les trois autres votes, dans l'ordre de la séance\.$/);
  assert.match(withOthers(SAME_DAY_SHOWN + 2), /Voici les \S+ premiers autres votes, dans l'ordre de la séance\.$/);
  assert.doesNotMatch(withOthers(1) + withOthers(3), /premiers|les un /);
});

test("a count of one takes the singular, in every label built from a count", async () => {
  const analytics = openAnalytics(analyticsFixturePath());
  assert.ok(analytics);
  const vote = structuredClone(analytics.votePage(101, BUNDLE.partyOrder));
  assert.ok(vote);
  vote.counts = { pour: 1, contre: 1, abstention: 1, nonVotants: 1, exprimes: 2 };
  for (const group of vote.groups) Object.assign(group, { pour: 1, contre: 1, abstention: 1, nonVotants: 1 });
  const html = renderVotePage(vote, BUNDLE).replaceAll("&#39;", "'");
  const SINGULAR_ONLY = /\b1 (?:abstentions|votants|député·es|n'ont)|<b>(?:<svg[^]*?<\/svg>)?1<\/b><span>abstentions</;
  assert.doesNotMatch(html, SINGULAR_ONLY);
  assert.match(html, /Hémicycle : 1 député·e pour, 1 contre, 1 abstention, 1 n'a pas pris part au vote/);
  assert.match(html, /aria-label="1 pour, 1 contre, 1 abstention, 1 n'a pas voté"/);
  assert.match(html, /1 sur 4 n'a pas voté/);
  assert.match(resultBar(vote.counts), /aria-label="3 votants : 1 pour, 1 contre, 1 abstention"/);
  assert.match(resultBar({ pour: 1, contre: 0, abstention: 0, nonVotants: 0, exprimes: 1 }), /aria-label="1 votant : 1 pour, 0 contre, 0 abstention"/);
  const { request } = await startTestApp();
  const text = (await (await request("/texte/DLR5L17N1")).text()).replaceAll("&#39;", "'");
  assert.doesNotMatch(text, SINGULAR_ONLY, "the final vote of the text page: 1 abstention");
  assert.match(await (await request("/texte/DLR5L17N1.md")).text(), /3 contre et 1 abstention\./);
});

test("the breadcrumb of a vote spans the hero and shortens the text's title", async () => {
  const { request } = await startTestApp();
  const html = await (await request("/texte/DLR5L17N1/scrutin/104")).text();
  // A direct child of the hero grid, before its first column, so it can take the whole width.
  assert.match(html, /shero__grid">\s*<nav class="crumb"/);
  const crumb = (html.match(/<nav class="crumb"[\s\S]*?<\/nav>/) || [""])[0];
  // The text's title is the part that gives way, with the whole title on hover.
  assert.match(crumb, /<a class="crumb__x" href="\/texte\/DLR5L17N1#v-104" title="[^"]+" data-back>/);
});

test("the breadcrumb ellipsis and the folding arrows are in fiches.css", async () => {
  const { request } = await startTestApp();
  const css = await (await request("/fiches.css")).text();
  assert.match(css, /\.crumb__x \{[^}]*text-overflow: ellipsis/);
  assert.match(css, /\.crumb \{[^}]*flex-wrap: nowrap/);
  // An open reading must not turn the arrows of the votes folded inside it.
  assert.doesNotMatch(css, /\.acc\[open\] summary/);
  assert.match(css, /\.acc\[open\] > summary \.icon/);
});

test("fiches.js sends the breadcrumb back through the history when it came from there", async () => {
  const { request } = await startTestApp();
  const js = await (await request("/fiches.js")).text();
  assert.match(js, /\[data-back\]/);
  assert.match(js, /history\.back\(\)/);
  // A link to a vote of the text opens the folds around it.
  assert.match(js, /function openTarget/);
});
