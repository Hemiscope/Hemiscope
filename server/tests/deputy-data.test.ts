import assert from "node:assert/strict";
import { test } from "node:test";
import { RANK_MIN_SITTINGS } from "../src/flavor.ts";
import { startTestApp } from "./helpers.ts";

// What Hemiscope does with the deputies' personal data (GDPR art. 14): a
// section of the terms, linked from their table of contents and from the
// method page.

function sectionOf(html: string, id: string): string {
  return html.match(new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`))?.[0] || "";
}

test("the terms explain what is done with the deputies' data", async () => {
  const { request } = await startTestApp();
  const terms = await (await request("/conditions")).text();
  assert.match(terms, /les données que nous traitons \(les vôtres et celles des député·es\) et vos droits\./);

  const toc = terms.match(/<nav aria-label="Sommaire">[\s\S]*?<\/nav>/)?.[0] || "";
  const entries = toc.match(/<li>[\s\S]*?<\/li>/g) || [];
  assert.ok(entries.includes('<li><a href="#donnees-deputes">Données des député·es</a></li>'), "entry of the contents");

  const section = sectionOf(terms, "donnees-deputes");
  assert.ok(section, "the section exists");
  assert.match(section, /<h2>9\. Données des député·es<\/h2>/);
  assert.ok(terms.indexOf('id="contenus"') < terms.indexOf('id="donnees-deputes"'), "after section 8");
  assert.match(section, /<table class="terms-table">/);
  assert.match(section, /<a href="\/mentions-legales">mentions légales<\/a>/);
  assert.match(section, /href="\/methode"/);
  assert.match(section, /RGPD, article 6\.1\.f/);
  assert.match(section, /RGPD, article 9\.2\.e/);
  assert.match(section, /RGPD, articles 17\.3\.a et 21/);
  assert.match(section, /RGPD, article 12\.3/);
  assert.match(section, /sous 48 heures/);
  assert.match(section, /<strong>aucune photo<\/strong>/);
  assert.match(section, /OpenRouter et Anthropic/);
  assert.match(section, /href="https:\/\/www\.cnil\.fr\/fr\/plaintes"/);
  assert.match(section, /href="mailto:info@hemiscope\.fr"/);
  // The private parts of the lawyer's draft stay private.
  assert.doesNotMatch(section, /registre des traitements|Juriste|à vérifier/i);
  assert.doesNotMatch(terms, /a-propos#mentions-legales/);
});

test("the terms describe the Assemblée tab's sorting instead of denying any ranking", async () => {
  const { request } = await startTestApp();
  const terms = await (await request("/conditions")).text();
  const section = sectionOf(terms, "donnees-deputes");
  assert.doesNotMatch(terms, /ni classement/);
  assert.match(section, /Nous ne publions ni note, ni étiquette\./);
  // The threshold the page states is the one the palmarès applies.
  assert.equal(RANK_MIN_SITTINGS, 10);
  const text = section.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  assert.ok(
    text.includes(
      "Nous ne publions ni note, ni étiquette. L’onglet Assemblée trie les député·es présent·es dans au moins 10 séances selon des faits notés au compte rendu (interruptions lancées, applaudissements reçus, protestations reçues), pour montrer comment se déroulent les débats. Ces listes disent ce qui s’est passé en séance, pas la qualité du travail d’un·e élu·e ; la page Méthode explique comment chaque chiffre est compté.",
    ),
  );
  // The page it names explains how each figure is counted.
  assert.match(section, /<a href="\/methode#qui-est-compte">page Méthode<\/a>/);
});

test("the about page describes the Assemblée tab's sorted lists instead of denying any ranking", async () => {
  const { request } = await startTestApp();
  const about = (await (await request("/a-propos")).text()).replace(/\s+/g, " ");
  assert.doesNotMatch(about, /Pas de classement/);
  assert.ok(
    about.includes(
      "<strong>Ni note, ni score, ni classement des « meilleurs » ou des « pires » députés.</strong> Les seules listes triées, dans l’onglet Assemblée, suivent un fait noté au compte rendu (interruptions, applaudissements, protestations) : elles disent ce qui s’est passé en séance, pas qui travaille bien.",
    ),
  );
});

test("the method page sends to the deputies' data section", async () => {
  const { request } = await startTestApp();
  const method = await (await request("/methode")).text();
  assert.match(
    method,
    /Les données des député·es sont des données personnelles : ce que nous en faisons et leurs droits sont expliqués\s+dans nos <a href="\/conditions#donnees-deputes">conditions<\/a>\./,
  );
});

test("the deputies' data table and retention match the lawyer's corrections", async () => {
  const { request } = await startTestApp();
  const terms = await (await request("/conditions")).text();
  const section = sectionOf(terms, "donnees-deputes");
  const rows = (section.match(/<tr>[\s\S]*?<\/tr>/g) || []).map((row) =>
    (row.match(/<td>[\s\S]*?<\/td>/g) || []).map((cell) => cell.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()),
  );
  const row = (label: string) => rows.find((cells) => cells[0] === label)?.[1];
  // A. The address is used to inform each deputy, never shown.
  assert.equal(
    row("Coordonnées professionnelles"),
    "adresse électronique publiée par l’Assemblée nationale dans ses données ouvertes, utilisée pour informer chaque député·e de sa page sur Hemiscope et de ses droits ; elle n’est jamais affichée sur le site",
  );
  // B. Amendments and questions, right after the votes.
  const labels = rows.map((cells) => cells[0]);
  assert.equal(labels[labels.indexOf("Votes") + 1], "Amendements et questions");
  assert.equal(
    row("Amendements et questions"),
    "amendements et questions (écrites, orales, au gouvernement) déposés, avec leur objet, reliés à leur auteur et à son groupe",
  );
  // C. The reactions include the protests the Assemblée tab counts.
  assert.equal(
    row("Réactions notées au compte rendu"),
    "interruptions et applaudissements attribués nommément ; applaudissements, protestations et exclamations qui suivent une intervention",
  );
  // E. How long the mailing list is kept, at the end of "Combien de temps".
  const retention = section.match(/<p>\s*<strong>Combien de temps\.<\/strong>[\s\S]*?<\/p>/)?.[0] || "";
  assert.match(
    retention.replace(/\s+/g, " "),
    /La liste qui a servi à envoyer ce message d’information \(nom et adresse électronique\) est gardée jusqu’à la fin de la législature pour prouver que chaque député·e a été informé·e\. <\/p>$/,
  );
});
