import assert from "node:assert/strict";
import test from "node:test";
import {
  aiNotice, aiQuotesNotice, breadcrumbLd, frenchDate, hemicycleSvg, highlightTail, majorityThreshold,
  iconSprite, notFoundPage, withAuthorGroup, pageHead, resultBar, sourcesSection, voteLabel, voteMark, voteSprite,
} from "../src/fiche-parts.ts";
import { assertSemantic } from "./helpers.ts";

test("the majority threshold is half the votes cast plus one", () => {
  assert.equal(majorityThreshold(203), 102);
  assert.equal(majorityThreshold(204), 103);
  assert.equal(majorityThreshold(0), 1);
});

test("short labels of the official vote titles", () => {
  const tail = " de la proposition de loi visant à reconnaître les victimes (deuxième lecture).";
  assert.equal(voteLabel(`l'amendement n° 4 du Gouvernement à l'article premier${tail}`), "Amendement n° 4 du Gouvernement, article premier");
  assert.equal(voteLabel(`l'amendement n° 4 (rect.) de Mme Reid Arbelot à l'article premier${tail}`), "Amendement n° 4 (rect.) de Mme Reid Arbelot, article premier");
  assert.equal(voteLabel(`l'amendement n° 2 de M. Laisney après l'article 6 bis${tail}`), "Amendement n° 2 de M. Laisney, après l'article 6 bis");
  assert.equal(voteLabel(`l'article 4${tail}`), "Article 4");
  assert.equal(voteLabel(`l'ensemble${tail}`), "Ensemble du texte");
  assert.equal(voteLabel("la motion de censure déposée par M. X."), "La motion de censure déposée par M. X");
  assert.equal(voteLabel(`l’article 4${tail}`), "Article 4");
});

test("dates in French", () => {
  assert.equal(frenchDate("2026-12-01"), "1er décembre 2026");
  assert.equal(frenchDate("2026-12-01", { weekday: true }), "mardi 1er décembre 2026");
  assert.equal(frenchDate("2026-01-29", { short: true }), "29 janv. 2026");
  assert.equal(frenchDate("2026-12-01", { short: true }), "1er déc. 2026");
});

test("the title highlight covers the last two words, escaped", () => {
  assert.equal(highlightTail("Indemniser les victimes des essais <nucléaires>"),
    'Indemniser les victimes des <span class="hl">essais &lt;nucléaires&gt;</span>');
  assert.equal(highlightTail("Budget 2027"), "Budget 2027");
});

test("the AI notice never names a model", () => {
  const html = aiNotice("2026-12-02");
  assert.match(html, /Écrit par une IA à partir des débats, non relu\. Chaque phrase cite sa source\. Généré le 2 décembre 2026\./);
  assert.match(html, /href="\/methode"/);
  assert.doesNotMatch(html, /DeepSeek|Mistral|OpenRouter|modèle/i);
  const quotes = aiQuotesNotice();
  assert.match(quotes, /Citations choisies par une IA dans le compte rendu, non relues\./);
  assert.match(quotes, /Notre méthode/);
});

test("the hemicycle draws one labelled mark per seat, in the order given", () => {
  const seats = [
    { position: "pour", party: "GDR", title: "A, GDR, pour" },
    { position: "contre", party: "RN", title: "B, RN, contre" },
    { position: "nv", party: "RN", title: "C, RN, n'a pas voté" },
  ] as const;
  const svg = hemicycleSvg([...seats], { label: "Résultat du scrutin" });
  assert.equal((svg.match(/<use /g) || []).length, 3);
  assert.match(svg, /role="img" aria-label="Résultat du scrutin"/);
  assert.ok(svg.indexOf("#v-pour") < svg.indexOf("#v-contre"));
  assert.match(svg, /<title>A, GDR, pour<\/title>/);
  assert.match(svg, /viewBox="-1.04 -1.04 2.08 1.08"/);
});

test("the report button carries a subject the report API accepts", () => {
  assert.match(sourcesSection(["x"], "scrutin:10227"), /data-report-subject="scrutin:10227"/);
});

test("the page head carries canonical, robots and escaped JSON-LD", () => {
  const head = pageHead({ title: "T", description: "D", canonical: "https://hemiscope.fr/texte/DL1", index: false,
    jsonLd: [{ "@type": "Thing", name: "</script><x>" }] });
  assert.match(head, /<link rel="canonical" href="https:\/\/hemiscope\.fr\/texte\/DL1" \/>/);
  assert.match(head, /<meta name="robots" content="noindex, follow" \/>/);
  assert.doesNotMatch(head, /<\/script><x>/);
  const indexed = pageHead({ title: "T", description: "D", canonical: "https://hemiscope.fr/a", index: true, jsonLd: [], markdown: "https://hemiscope.fr/a.md" });
  assert.match(indexed, /content="index, follow"/);
  assert.match(indexed, /<link rel="alternate" type="text\/markdown" href="https:\/\/hemiscope\.fr\/a\.md" \/>/);
});

test("the result bar sizes the segments by votes, in SVG, without style or threshold", () => {
  const html = resultBar({ pour: 203, contre: 0, abstention: 99, nonVotants: 272, exprimes: 203 });
  assert.doesNotMatch(html, /seuil/);
  assert.doesNotMatch(html, /class="thr"/);
  assert.doesNotMatch(html, /style=/);
  assert.doesNotMatch(html, /#[0-9a-f]{3,6}\b/i);
  assert.match(html, /<rect class="p" x="0%" width="67\.2%"/);
  assert.match(html, /<rect class="a" x="67\.2%" width="32\.8%"[^>]*fill="url\(#hatch\)"/);
  // A segment with no vote is not drawn.
  assert.doesNotMatch(html, /class="c"/);
});

test("sprites carry no style attribute: colours come from fiches.css", () => {
  assert.doesNotMatch(voteSprite(), /style=/);
  assert.doesNotMatch(iconSprite(["chev", "x"]), /style=/);
});

test("marks, sprite, breadcrumb and not-found page", () => {
  assert.match(voteMark("nv"), /aria-label="N'a pas voté"/);
  assert.match(voteMark("pour"), /<use href="#v-pour"\/>/);
  for (const id of ["v-pour", "v-contre", "v-abstention", "v-nv", "v-vac", "v-seat", "hatch", "i-sparkle"]) {
    assert.match(voteSprite(), new RegExp(`id="${id}"`));
  }
  const ld = breadcrumbLd([["Accueil", "/"], ["Votes", "/hemicycle"]]) as { itemListElement: Array<{ position: number }> };
  assert.equal(ld.itemListElement.length, 2);
  assert.match(notFoundPage(), /Cette fiche n'existe pas/);
});

test("assertSemantic accepts a well-formed page and rejects a broken one", () => {
  const body = "Contenu ".repeat(80);
  const good = `<nav aria-label="Fil d'Ariane">x</nav><main><h1>T</h1><h2>S</h2><h3>U</h3><time datetime="2026-12-01">1er</time><p>${body}</p></main>`;
  assertSemantic(good);
  assert.throws(() => assertSemantic(good.replace("<h2>S</h2>", "")), /heading level/);
  assert.throws(() => assertSemantic(good.replace("<h1>", "<h1>a</h1><h1>")), /exactly one/);
});

test("the author's group follows the author's name in a vote label", () => {
  assert.equal(withAuthorGroup("Amendement n° 4 de M. Tivoli, article premier", "RN"), "Amendement n° 4 de M. Tivoli (RN), article premier");
  assert.equal(withAuthorGroup("Amendement n° 12 (rect.) de Mme X, après l'article 3", "LFI-NFP"), "Amendement n° 12 (rect.) de Mme X (LFI-NFP), après l'article 3");
  assert.equal(withAuthorGroup("Amendement n° 4 de M. Tivoli, article premier", ""), "Amendement n° 4 de M. Tivoli, article premier");
  assert.equal(withAuthorGroup("Article 2", "RN"), "Article 2");
  assert.equal(withAuthorGroup("Ensemble du texte", "RN"), "Ensemble du texte");
});
