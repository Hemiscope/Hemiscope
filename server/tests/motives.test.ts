import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { startTestApp } from "./helpers.ts";
import { HOUSING, MOTIVES, MOTIVES_DIR, STEEL, withMotivesFixture } from "./motives-fixture.ts";

// The named entities of the fixture pages (senat.fr writes accents as entities).
const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', nbsp: "\u00a0", deg: "°",
  agrave: "à", Agrave: "À", acirc: "â", eacute: "é", Eacute: "É", egrave: "è", ecirc: "ê", ucirc: "û",
};

function decode(html: string): string {
  return html
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (entity, name: string) => {
      if (ENTITIES[name] !== undefined) return ENTITIES[name];
      if (name.startsWith("#x")) return String.fromCodePoint(parseInt(name.slice(2), 16));
      if (name.startsWith("#")) return String.fromCodePoint(Number(name.slice(1)));
      return entity;
    });
}

function withoutCards(html: string): string {
  return html.replace(/<span popover[^>]*>[\s\S]*?<span class="gcard__src">[\s\S]*?<\/span><\/span>/g, "");
}

// The visible words of an HTML fragment: glossary cards (popovers) and tags removed.
function words(html: string): string {
  return decode(withoutCards(html).replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
}

// The visible text of the official page, normalised as motives.py does.
function sourceText(page: string): string {
  const html = readFileSync(path.join(MOTIVES_DIR, page), "utf8").replace(/<(style|script)\b[\s\S]*?<\/\1>/g, "");
  return decode(html.replace(/<[^>]+>/g, "")).replace(/‑/g, "-").replace(/[\s   ]+/g, " ");
}

function brief(html: string): string {
  const start = html.indexOf('<div class="brief"');
  assert.ok(start >= 0, "no « Le texte en bref » block");
  return html.slice(start, html.indexOf("</blockquote>", start) + "</blockquote>".length + 200);
}

async function app() {
  return startTestApp({}, { ANALYTICS_DB_PATH: withMotivesFixture() });
}

test("the housing bill opens with its exposé des motifs, quoted word for word", async () => {
  const { request } = await app();
  const html = await (await request(`/texte/${HOUSING}`)).text();
  const block = brief(html);
  // Under the title, before « Où en est-il ».
  assert.ok(html.indexOf('<div class="brief"') > html.indexOf('id="h-texte"'));
  assert.ok(html.indexOf('<div class="brief"') < html.indexOf("Où en est-il"));
  assert.match(block, /Le texte en bref/);
  assert.match(block, /Selon le Gouvernement \(exposé des motifs\)/);
  const row = MOTIVES.find((item) => item.dossier === HOUSING)!;
  const source = sourceText(row.page);
  const quoted = [...block.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) => words(match[1]));
  assert.deepEqual(quoted, row.excerpt);
  for (const paragraph of quoted) assert.ok(source.includes(paragraph), paragraph);
  assert.match(block, new RegExp(`<a href="${row.url.replace(/[.?]/g, "\\$&")}" target="_blank" rel="noopener">Lire l(?:'|&#39;)exposé des motifs en entier</a>`));
  assert.equal(row.url, "https://www.senat.fr/leg/exposes-des-motifs/pjl25-801-expose.html");
});

test("an opposition group's proposition gets the same block, attributed to its author", async () => {
  const { request } = await app();
  const housing = brief(await (await request(`/texte/${HOUSING}`)).text());
  const steel = brief(await (await request(`/texte/${STEEL}`)).text());
  assert.match(steel, /Selon l(?:'|&#39;)auteur du texte \(exposé des motifs\)/);
  const row = MOTIVES.find((item) => item.dossier === STEEL)!;
  const source = sourceText(row.page);
  const quoted = [...steel.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) => words(match[1]));
  assert.deepEqual(quoted, row.excerpt);
  for (const paragraph of quoted) assert.ok(source.includes(paragraph), paragraph);
  assert.match(steel, /href="https:\/\/www\.assemblee-nationale\.fr\/dyn\/opendata\/PIONANR5L17B1950\.html"/);
  // The same form: the same tags in the same order, only the words differ.
  const skeleton = (block: string) => [...withoutCards(block).matchAll(/<(\w+)(?: class="([^"]*)")?/g)].filter((match) => !["button", "span"].includes(match[1])).map((match) => `${match[1]}.${match[2] || ""}`);
  const form = (block: string) => [...new Set(skeleton(block))];
  assert.deepEqual(form(steel), form(housing));
});

test("a text with no exposé des motifs has no block, and nothing in its place", async () => {
  const { request } = await app();
  const html = await (await request("/texte/DLR5L17N3")).text();
  assert.doesNotMatch(html, /Le texte en bref/);
  assert.doesNotMatch(html, /class="brief"/);
  const md = await (await request("/texte/DLR5L17N3.md")).text();
  assert.doesNotMatch(md, /Le texte en bref/);
});

test("the Markdown fiche quotes the same exposé", async () => {
  const { request } = await app();
  const md = await (await request(`/texte/${HOUSING}.md`)).text();
  const row = MOTIVES.find((item) => item.dossier === HOUSING)!;
  assert.match(md, /## Le texte en bref/);
  assert.match(md, /Selon le Gouvernement \(exposé des motifs\)/);
  assert.match(md, /\[Lire l'exposé des motifs en entier\]\(https:\/\/www\.senat\.fr\/leg\/exposes-des-motifs\/pjl25-801-expose\.html\)/);
  assert.ok(md.indexOf("## Le texte en bref") < md.indexOf("**Où en est-il**"));
  const quoted = md.slice(md.indexOf("## Le texte en bref")).split("\n").filter((line) => line.startsWith("> ")).map((line) => line.slice(2).replace(/\\(.)/g, "$1"));
  assert.deepEqual(quoted.slice(0, row.excerpt.length), row.excerpt);
});

test("« Anru » is spelled out and sourced on the housing bill's fiche", async () => {
  const { request } = await app();
  const html = await (await request(`/texte/${HOUSING}`)).text();
  const lede = html.slice(html.indexOf('<p class="fhero__lede">'), html.indexOf("</p>", html.indexOf('<p class="fhero__lede">')));
  assert.match(lede, /<button type="button" class="term" popovertarget="g-anru-lede">Anru<\/button>/);
  const card = html.slice(html.indexOf('popover id="g-anru-lede"'));
  assert.match(card, /^popover id="g-anru-lede" class="gcard" role="note"><span class="gcard__t">Anru<\/span><span class="gcard__d">Agence nationale pour la rénovation urbaine\./);
  assert.match(card.slice(0, 1200), /<a href="https:\/\/www\.collectivites-locales\.gouv\.fr\/cohesion-territoriale\/anru" target="_blank" rel="noopener">/);
  const md = await (await request(`/texte/${HOUSING}.md`)).text();
  assert.match(md, /## Les sigles du texte/);
  assert.match(md, /\*\*Anru\*\* : Agence nationale pour la rénovation urbaine\./);
  const glossary = await (await request("/glossaire")).text();
  assert.match(glossary, /<section class="page-card" id="anru">/);
});
