import assert from "node:assert/strict";
import { test } from "node:test";
import { startTestApp } from "./helpers.ts";

// What Hemiscope tells the professionals it writes to about the Pro offer
// (GDPR art. 14): a section of the terms, linked from the legal notice. The
// address hemiscope.fr/conditions#prospection goes in the footer of each e-mail.

function sectionOf(html: string, id: string): string {
  const section = html.match(new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`))?.[0] || "";
  return section.replace(/\s+/g, " ");
}

test("the terms have a section on the Pro offer prospecting", async () => {
  const { request } = await startTestApp();
  const response = await request("/conditions");
  assert.equal(response.status, 200);
  const terms = await response.text();

  const toc = terms.match(/<nav aria-label="Sommaire">[\s\S]*?<\/nav>/)?.[0] || "";
  const entries = toc.match(/<li>[\s\S]*?<\/li>/g) || [];
  assert.equal(entries.at(-1), '<li><a href="#prospection">Prospection de l’offre Pro</a></li>', "last entry of the contents");

  const section = sectionOf(terms, "prospection");
  assert.ok(section, "the section exists");
  assert.match(section, /<h2>10\. Prospection de l’offre Pro<\/h2>/);
  assert.ok(terms.indexOf('id="donnees-deputes"') < terms.indexOf('id="prospection"'), "after section 9");

  // It names its sources: the HATVP register, then Apollo.
  assert.match(section, /Haute Autorité pour la transparence de la vie publique \(HATVP\)/);
  assert.match(section, /href="https:\/\/www\.data\.gouv\.fr\/datasets\/repertoire-des-representants-dinterets"/);
  assert.match(section, /Apollo\.io, base de contacts professionnels éditée par ZenLeads, Inc\. \(États-Unis\)/);
  assert.match(section, /href="https:\/\/www\.apollo\.io\/company\/privacy-center"/);
  assert.match(section, /privacy@apollo\.io/);

  assert.equal((section.match(/<table class="terms-table">/g) || []).length, 3, "data, processors, retention");
  assert.match(section, /RGPD, article 6\.1\.f/);
  assert.match(section, /article L34-5/);
  assert.match(section, /RGPD, articles 15 à 18 et 21/);
  assert.match(section, /au plus tard le 30 juin 2027/);
  assert.match(section, /sous 72 heures/);
  assert.match(section, /href="mailto:info@hemiscope\.fr"/);
  assert.match(section, /href="https:\/\/www\.cnil\.fr"/);
  // Who carries the prospecting: the publisher, personally (no structure exists).
  assert.match(
    section,
    /Hemiscope n’est édité par aucune association ni aucune société : l’éditeur mène et paie cette prospection à titre personnel\./,
  );
  assert.doesNotMatch(section, /porté par aucune/);
  // No blank left for a visitor to read, nothing from the lawyer's notes.
  assert.doesNotMatch(section, /\[[^\]<]*\]|à compléter|à vérifier|Juriste|HEM-/i);

  assert.match(terms, /Mis à jour le <time datetime="\d{4}-\d{2}-\d{2}">[^<]+<\/time> : [^<]*ajout de la prospection de l’offre Pro\.<\/p>/);
});

test("the legal notice tells how to stop the Pro offer e-mails", async () => {
  const { request } = await startTestApp();
  const notice = await (await request("/mentions-legales")).text();
  assert.match(sectionOf(notice, "editeur"), /Elle n’est pas encore en vente : l’éditeur ne vend rien et n’encaisse aucun paiement\./);
  const write = sectionOf(notice, "nous-ecrire");
  assert.match(write, /<strong>Prospection de l’offre Pro :<\/strong>/);
  assert.match(write, /<a href="\/conditions#prospection">Prospection de l’offre Pro<\/a>/);
  assert.match(sectionOf(notice, "licences"), /Le répertoire des représentants d’intérêts de la HATVP \(Licence Ouverte 2\.0\) sert seulement à préparer la prospection de l’offre Pro\. Il n’est pas publié sur Hemiscope\./);
  assert.match(notice, /<p>Dernière mise à jour : janvier 2027\.<\/p>/);
});
