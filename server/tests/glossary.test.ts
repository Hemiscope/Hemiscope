import assert from "node:assert/strict";
import { test } from "node:test";
import { Analytics } from "../src/analytics.ts";
import { factHtml, factLines, GLOSSARY, SIGLES, siglesIn, termButton, termOf, textTerms, withSigles } from "../src/glossary.ts";
import { withProcedureFixture } from "./procedure-fixture.ts";
import { startTestApp } from "./helpers.ts";

test("every glossary term has a short definition and an official source", () => {
  const ids = GLOSSARY.map((term) => term.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ["49-3", "motion-de-censure", "majorite-absolue", "suffrages-exprimes", "navette", "cmp", "nouvelle-lecture", "lecture-definitive", "procedure-acceleree", "conseil-constitutionnel", "promulgation", "amendement"]) {
    assert.ok(ids.includes(id), id);
  }
  for (const term of GLOSSARY) {
    assert.match(term.id, /^[a-z0-9-]+$/);
    assert.ok(term.label);
    const sentences = term.definition.split(/(?<=\.)\s+/).filter(Boolean);
    assert.ok(sentences.length >= 1 && sentences.length <= 3, `${term.id}: ${sentences.length} sentences`);
    assert.match(term.source, /^https:\/\/www\.assemblee-nationale\.fr\//);
  }
  assert.throws(() => termOf("nope"));
});

// Official sources only: the body's own site, a ministry's, the Insee, Service-public.fr or the CNIL.
const OFFICIAL = /^https:\/\/www\.(anru\.fr|insee\.fr|onf\.fr|cnil\.fr|ars\.sante\.fr|service-public\.fr|legifrance\.gouv\.fr|vie-publique\.fr|[a-z-]+\.gouv\.fr)\//;

test("every acronym is spelled out in one sentence of definition, with its official source", () => {
  const ids = [...GLOSSARY, ...SIGLES].map((term) => term.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ["anru", "npnru", "pnru"]) assert.ok(ids.includes(id), id);
  for (const term of SIGLES) {
    assert.match(term.id, /^[a-z0-9-]+$/);
    assert.ok(term.sigle?.spellings.includes(term.label), term.id);
    const sentences = term.definition.split(/(?<=\.)\s+/).filter(Boolean);
    // The acronym spelled out, then one sentence.
    assert.equal(sentences.length, 2, term.id);
    assert.match(sentences[0], /^[A-ZÉ][^.]+\.$/, term.id);
    assert.match(term.source, OFFICIAL, term.id);
    assert.ok(term.sourceLabel, term.id);
  }
  assert.match(termOf("anru").definition, /^Agence nationale pour la rénovation urbaine\./);
});

test("an acronym becomes clickable once per section, never inside another word", () => {
  const seen = new Set<string>();
  const html = withSigles("L'Anru et l'ANRU financent le NPNRU, pas le PNRU3 & co.", "bref", seen);
  assert.equal((html.match(/class="term"/g) || []).length, 2);
  assert.match(html, /^L&#39;<button type="button" class="term" popovertarget="g-anru-bref">Anru<\/button>/);
  assert.match(html, /l&#39;ANRU financent le <button type="button" class="term" popovertarget="g-npnru-bref">NPNRU<\/button>/);
  assert.match(html, /PNRU3 &amp; co\.$/);
  assert.match(html, /Collectivités locales \(collectivites-locales\.gouv\.fr\)<\/a>/);
  assert.equal(withSigles("Le NPNRU encore.", "bref", seen), "Le NPNRU encore.");
  assert.deepEqual(siglesIn(["Le RSA et l'AAH", "puis le RSA", "ARSENAL, Arsène"]).map((term) => term.id), ["rsa", "aah"]);
});

test("a term is a button that opens its card", () => {
  const html = termButton("cmp", "CMP", "x");
  assert.match(html, /^<button type="button" class="term" popovertarget="g-cmp-x">CMP<\/button>/);
  assert.match(html, /<span popover id="g-cmp-x" class="gcard" role="note">/);
  assert.match(html, /Commission mixte paritaire \(CMP\)/);
  assert.match(html, /sept députés et sept sénateurs/);
  assert.match(html, /href="https:\/\/www\.assemblee-nationale\.fr\/[^"]+" target="_blank" rel="noopener">Fiche de l(?:'|&#39;)Assemblée nationale<\/a>/);
  assert.match(html, /href="\/glossaire#cmp"/);
  assert.doesNotMatch(html, /Sur ce texte/);
});

test("a term card lists the facts of the text when there are some", () => {
  const html = termButton("49-3", "49.3", "t", ["Engagé 2 fois."]);
  assert.match(html, /Sur ce texte<\/span><span class="gcard__facts"><span class="gcard__fact">Engagé 2 fois\.<\/span>/);
});

test("the visible text of a term is escaped", () => {
  assert.match(termButton("amendement", "<b>", "e"), /class="term" popovertarget="g-amendement-e">&lt;b&gt;<\/button>/);
});

test("procedure facts tie each 49.3 and its censure motions to the text", () => {
  const analytics = new Analytics(withProcedureFixture());
  const facts = analytics.procedureFacts("DLR5L17N900");
  assert.deepEqual(facts.engagements, [
    { date: "2026-12-11", motions: [{ number: 9001, date: "2026-12-14", pour: 263 }, { number: 9002, date: "2026-12-14", pour: 140 }] },
    // Motions voted the day engagements on two texts were: tied to neither.
    { date: "2026-12-16", motions: [] },
  ]);
  assert.deepEqual(facts.cmp, { date: "2026-12-09", agreed: false });
  assert.deepEqual(facts.readings, { an: 3, sn: 2 });
  assert.equal(facts.lastWord, "2026-12-17");
  assert.equal(facts.accelerated, "2026-10-01");
  // The amending bill only gets its own engagement.
  assert.deepEqual(analytics.procedureFacts("DLR5L17N902").engagements.map((item) => item.date), ["2026-12-01"]);
});

test("a text with no 49.3 and no joint committee has no such facts", () => {
  const facts = new Analytics(withProcedureFixture()).procedureFacts("DLR5L17N1");
  assert.deepEqual(facts.engagements, []);
  assert.equal(facts.cmp, null);
  assert.equal(facts.lastWord, "");
  assert.deepEqual(facts.readings, { an: 2, sn: 1 });
});

test("fact sentences are fixed and only written when the data exists", () => {
  const facts = new Analytics(withProcedureFixture()).procedureFacts("DLR5L17N900");
  assert.deepEqual(factLines("49-3", facts), [{ text: "Engagé 2 fois : le 11 décembre 2026 et le 16 décembre 2026." }]);
  assert.deepEqual(factLines("motion-de-censure", facts), [
    { text: "Motion de censure du 14 décembre 2026 : 263 voix pour, il en fallait 289.", link: { label: "Le vote", href: "/scrutin/9001" } },
    { text: "Motion de censure du 14 décembre 2026 : 140 voix pour, il en fallait 289.", link: { label: "Le vote", href: "/scrutin/9002" } },
  ]);
  assert.deepEqual(factLines("cmp", facts), [{ text: "Réunie le 9 décembre 2026 : pas d'accord entre les deux chambres." }]);
  assert.deepEqual(factLines("navette", facts), [{ text: "3 lectures à l'Assemblée, 2 lectures au Sénat." }]);
  assert.deepEqual(factLines("lecture-definitive", facts), [{ text: "L'Assemblée a eu le dernier mot, en lecture définitive, le 17 décembre 2026." }]);
  assert.deepEqual(textTerms(facts).map((item) => item.term.id), ["navette", "procedure-acceleree", "cmp", "nouvelle-lecture", "lecture-definitive", "49-3", "motion-de-censure"]);
  const plain = new Analytics(withProcedureFixture()).procedureFacts("DLR5L17N1");
  assert.deepEqual(textTerms(plain).map((item) => item.term.id), ["navette"]);
  assert.equal(factHtml({ text: "a < b", link: { label: "Le vote", href: "/scrutin/1" } }), 'a &lt; b <a href="/scrutin/1">Le vote</a>');
});

test("the text page lists the words of its procedure with their facts", async () => {
  const { request } = await startTestApp({}, { ANALYTICS_DB_PATH: withProcedureFixture() });
  const html = await (await request("/texte/DLR5L17N900")).text();
  assert.match(html, /<h2 class="h3" id="h-mots">Les mots de la procédure<\/h2>/);
  assert.ok(html.indexOf("id=\"h-mots\"") > html.indexOf("id=\"h-parcours\""));
  assert.match(html, /popovertarget="g-49-3-texte">49\.3<\/button>/);
  assert.match(html, /Motion de censure du 14 décembre 2026 : 263 voix pour, il en fallait 289\. <a href="\/scrutin\/9001">Le vote<\/a>/);
  const ids = [...html.matchAll(/popover id="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  const md = await (await request("/texte/DLR5L17N900.md")).text();
  assert.match(md, /## Les mots de la procédure/);
  assert.match(md, /\*\*49\\\.3\*\* : .* Sur ce texte : Engagé 2 fois : le 11/);
});

test("a censure motion's page explains the 289 votes it needed", async () => {
  const { request } = await startTestApp({}, { ANALYTICS_DB_PATH: withProcedureFixture() });
  const html = await (await request("/scrutin/9001")).text();
  assert.match(html, /<b>Il fallait 289 voix pour l(?:'|&#39;)adopter\.<\/b>/);
  assert.match(html, /popovertarget="g-majorite-absolue-seuil">majorité absolue<\/button>/);
  const md = await (await request("/scrutin/9001.md")).text();
  assert.match(md, /Il fallait 289 voix/);
  const ordinary = await (await request("/texte/DLR5L17N1/scrutin/101")).text();
  assert.match(ordinary, /popovertarget="g-suffrages-exprimes-seuil">suffrages exprimés<\/button>/);
});

test("the glossary page lists every term with its source, cached a day", async () => {
  const { request } = await startTestApp();
  const response = await request("/glossaire");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "max-age=86400");
  const html = await response.text();
  for (const term of [...GLOSSARY, ...SIGLES]) assert.match(html, new RegExp(`<section class="page-card" id="${term.id}">`));
  assert.match(html, /Agence nationale pour la rénovation urbaine\./);
  assert.match(html, /<a href="https:\/\/www\.insee\.fr\/fr\/metadonnees\/definition\/c1365" target="_blank" rel="noopener">Insee<\/a>/);
  assert.match(html, /<link rel="canonical" href="[^"]*\/glossaire" \/>/);
  assert.match(html, /<a href="\/glossaire">Glossaire<\/a>/);
  const sitemap = await (await request("/sitemap-pages.xml")).text();
  assert.match(sitemap, /\/glossaire</);
});
