import assert from "node:assert/strict";
import test from "node:test";
import { NEWSLETTER_CONSENT_TEXT } from "../src/newsletter.ts";
import { newsletterBlock, withNewsletter } from "../src/newsletter-block.ts";
import { startTestApp } from "./helpers.ts";

const ALICE = "m-alice-0--lfi-nfp";

function blocks(html: string): string[] {
  return [...html.matchAll(/data-newsletter="([a-z]+)"/g)].map((match) => match[1]);
}

test("the block shows the consent text and the « M'abonner » button, and nothing about the visitor", () => {
  const html = newsletterBlock("accueil", "");
  assert.ok(html.includes(NEWSLETTER_CONSENT_TEXT));
  assert.match(html, />M’abonner</);
  assert.match(html, /data-feature="lettre"/);
  assert.match(html, /href="\/conditions#lettre"/);
  assert.doesNotMatch(html, /<dialog|checked/, "no window over the page, nothing ticked in advance");
  assert.doesNotMatch(html, /data-turnstile-sitekey/);
  assert.match(newsletterBlock("fiche", "site-key"), /data-turnstile-sitekey="site-key"/);
  assert.match(newsletterBlock("compte", ""), /<h3/, "a heading level that fits the account box");
});

test("slots name their source; an unknown one is left alone", () => {
  const html = withNewsletter("<p>a</p><!-- lettre:fiche --><!-- lettre:depute -->", "");
  assert.deepEqual(blocks(html), ["fiche"]);
  assert.ok(html.includes("<!-- lettre:depute -->"));
});

test("the home page, the fiches, the theme view and « Votre compte » offer the newsletter", async () => {
  const { request } = await startTestApp();
  assert.deepEqual(blocks(await (await request("/")).text()), ["accueil"]);
  assert.deepEqual(blocks(await (await request(`/depute/${ALICE}`)).text()), ["fiche"]);
  assert.deepEqual(blocks(await (await request("/texte/DLR5L17N1")).text()), ["fiche"]);
  const vote = await request("/scrutin/1");
  const votePage = vote.status === 301 ? await request(vote.headers.get("location") || "") : vote;
  assert.deepEqual(blocks(await votePage.text()), ["fiche"]);
  const tool = await (await request("/hemicycle")).text();
  assert.deepEqual(blocks(tool).sort(), ["compte", "theme"]);
  assert.match(tool, /<template id="newsletterTheme">/);
  assert.deepEqual(blocks(await (await request("/conditions")).text()), ["compte"]);
  for (const page of ["/", "/hemicycle", "/conditions", `/depute/${ALICE}`]) {
    assert.match(await (await request(page)).text(), /<script src="\/newsletter\.js\?v=[^"]+" defer><\/script>/, page);
  }
});

test("the terms no longer promise « no newsletter » and explain the newsletter", async () => {
  const { request } = await startTestApp();
  const terms = await (await request("/conditions")).text();
  assert.doesNotMatch(terms, /ni lettre d’information|Aucune lettre d’information/);
  assert.match(terms, /<li><a href="#lettre">La lettre d’Hemiscope<\/a><\/li>/);
  const section = terms.match(/<section class="page-card" id="lettre">[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(section, /<h2>4\. La lettre d’Hemiscope<\/h2>/);
  assert.match(section, /aucun pixel\s+de suivi, aucun lien personnalisé/);
  assert.match(section, /du 21 février au 2 mai 2027/);
  assert.match(terms, /La lettre d’information repose sur votre consentement \(article 6\.1\.a\)/);
  assert.match(terms, /3 ans après le désabonnement, sous forme d’empreinte chiffrée/);
  assert.match(terms, /Mis à jour le <time datetime="\d{4}-\d{2}-\d{2}">/);
});
