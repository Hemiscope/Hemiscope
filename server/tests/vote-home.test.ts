import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { votePath } from "../src/fiche-parts.ts";
import { analyticsFixturePath, startTestApp } from "./helpers.ts";

// The text is the home, the vote one of its rooms: /texte/<uid>/scrutin/<n>.

test("the path of a vote is under its text when it has one", () => {
  assert.equal(votePath(101, "DLR5L17N1"), "/texte/DLR5L17N1/scrutin/101");
  assert.equal(votePath(102, null), "/scrutin/102");
});

test("the old address of a vote with a text moves there for good", async () => {
  const { request } = await startTestApp();
  const moved = await request("/scrutin/101");
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get("location"), "/texte/DLR5L17N1/scrutin/101");
  const markdown = await request("/scrutin/101.md");
  assert.equal(markdown.status, 301);
  assert.equal(markdown.headers.get("location"), "/texte/DLR5L17N1/scrutin/101.md");
  // No dossier: the vote keeps its address.
  assert.equal((await request("/scrutin/102")).status, 200);
});

test("a wrong text moves to the right one, an unknown vote is not found", async () => {
  const { request } = await startTestApp();
  const wrong = await request("/texte/DLR5L17N2/scrutin/101");
  assert.equal(wrong.status, 301);
  assert.equal(wrong.headers.get("location"), "/texte/DLR5L17N1/scrutin/101");
  const orphan = await request("/texte/DLR5L17N1/scrutin/102");
  assert.equal(orphan.status, 301);
  assert.equal(orphan.headers.get("location"), "/scrutin/102");
  assert.equal((await request("/texte/DLR5L17N1/scrutin/999999")).status, 404);
});

test("a vote whose dossier has no page keeps its address", async () => {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "vote-home-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.exec("UPDATE votes SET dossier_uid = 'DLR5L17N999' WHERE number = 105");
  db.close();
  const { request } = await startTestApp({ analyticsPath: copy });
  assert.equal((await request("/scrutin/105")).status, 200);
});

test("the vote's room carries its text's header, path and canonical", async () => {
  const { request } = await startTestApp();
  const response = await request("/texte/DLR5L17N1/scrutin/101");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "max-age=86400");
  const html = await response.text();
  assert.match(html, /<link rel="canonical" href="[^"]*\/texte\/DLR5L17N1\/scrutin\/101" \/>/);
  assert.match(html, /<nav class="crumb" aria-label="Fil d'Ariane"><a href="\/">Accueil<\/a>[^]*?<a href="\/hemicycle\?onglet=textes">Textes de loi<\/a>[^]*?<a class="crumb__x" href="\/texte\/DLR5L17N1#v-101" title="Fin de vie" data-back>Fin de vie<\/a>[^]*?<span aria-current="page">Scrutin n° 101<\/span><\/nav>/);
  const header = (html.match(/<nav class="tnav"[\s\S]*?<\/nav>/) || [""])[0];
  assert.match(header, /href="\/texte\/DLR5L17N1#h-clear">Le texte/);
  assert.match(header, /href="\/texte\/DLR5L17N1#h-votes">Les votes \(3\)/);
  assert.match(header, /href="\/texte\/DLR5L17N1#h-groups">Ce qu'en disent les groupes/);
  // Links to the other votes of the text go to their rooms.
  assert.match(html, /href="\/texte\/DLR5L17N1\/scrutin\/104"/);
  const markdown = await request("/texte/DLR5L17N1/scrutin/101.md");
  assert.equal(markdown.status, 200);
  assert.match(await markdown.text(), /texte\/DLR5L17N1\/scrutin\/101/);
});

test("the text page and the sitemap point to the rooms", async () => {
  const { request } = await startTestApp();
  const text = await (await request("/texte/DLR5L17N1")).text();
  assert.match(text, /href="\/texte\/DLR5L17N1\/scrutin\/104">Qui a voté quoi/);
  assert.doesNotMatch(text, /href="\/scrutin\/10[1-5]"/);
  const sitemap = await (await request("/sitemap-scrutins.xml")).text();
  assert.match(sitemap, /\/texte\/DLR5L17N1\/scrutin\/105</);
  assert.match(sitemap, /\/scrutin\/102</);
});
