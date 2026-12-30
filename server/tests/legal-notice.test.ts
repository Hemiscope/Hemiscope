import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { edgeMaxAge } from "../src/edge-cache.ts";
import { startTestApp } from "./helpers.ts";

// The legal notice (LCEN art. 1-1): its own page, linked from the footer of
// every page, naming the person who publishes the site.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DASHBOARD = path.join(ROOT, "dashboard");

const FOOTER_PAGES = ["/", "/hemicycle", "/hemicycle?onglet=votes", "/agenda", "/budget", "/methode", "/a-propos", "/conditions", "/mentions-legales"];

function footerOf(html: string): string {
  const footer = html.match(/<footer class="site-foot[\s\S]*?<\/footer>/)?.[0];
  assert.ok(footer, "the page has the site footer");
  return footer;
}

test("the legal notice has its own page", async () => {
  const { request } = await startTestApp();
  const response = await request("/mentions-legales");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  const html = await response.text();
  assert.match(html, /<title>Mentions légales · Hemiscope<\/title>/);
  assert.match(html, /<h1[^>]*>[\s\S]*Mentions[\s\S]*légales[\s\S]*<\/h1>/);
  assert.match(html, /édité par Paul Merz, particulier/);
  // Lawyer's text (HEM-133): "edited", not "carried", so it reads well next to who pays for hosting.
  const publisher = (html.match(/<section[^>]*id="editeur"[\s\S]*?<\/section>/)?.[0] || "").replace(/\s+/g, " ");
  assert.ok(publisher.includes("Il n’est édité par aucune association ni aucune société. Son financement est décrit sur la page <a href=\"/a-propos#independance\">Qui sommes-nous</a>."));
  assert.doesNotMatch(publisher, /porté par/);
  assert.match(html, /Rue Notre Dame de Lorette, 75009 Paris/);
  assert.match(html, /06 52 27 41 87/);
  assert.match(html, /Directeur de la publication/);
  assert.match(html, /Render Services, Inc\., 525 Brannan Street, Suite 300, San Francisco, CA 94107/);
  assert.match(html, /Cloudflare, Inc\., 101 Townsend Street, San Francisco, CA 94107/);
  // No placeholder left for a visitor to read.
  assert.doesNotMatch(html, /\[[^\]<]*\]|à vérifier/);
  assert.match(html, /href="mailto:info@hemiscope\.fr"/);
  assert.match(html, /Droit de réponse/);
  assert.match(html, /href="\/conditions"/);
  assert.match(html, /href="\/methode"/);
  assert.match(html, /AGPL-3\.0/);
  assert.match(html, /CC BY-SA 4\.0/);
  assert.match(html, /Licence Ouverte/);
  // The footer shows the photo credits only on the home page, so the notice carries them.
  assert.match(html, /ZeusUpsistos/);
  assert.doesNotMatch(html, /MAJ Holding/);
});

test("every page links to the legal notice from its footer", async () => {
  const { request } = await startTestApp();
  for (const url of FOOTER_PAGES) {
    const response = await request(url);
    assert.equal(response.status, 200, url);
    assert.match(footerOf(await response.text()), /<a href="\/mentions-legales"[^>]*>Mentions légales<\/a>/, url);
  }
  const notice = footerOf(await (await request("/mentions-legales")).text());
  assert.match(notice, /<a href="\/mentions-legales" aria-current="page">/);
});

test("the legal notice is cached at the edge like the other static pages", () => {
  assert.equal(edgeMaxAge("/mentions-legales", new URLSearchParams()), 24 * 60 * 60);
});

test("the about page and the terms send to the legal notice", async () => {
  const { request } = await startTestApp();
  const about = await (await request("/a-propos")).text();
  const section = about.match(/<section[^>]*id="mentions-legales"[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(section, /href="\/mentions-legales"/);
  assert.doesNotMatch(section, /MAJ|Rue de Lausanne/);
  assert.match(about, /href="mailto:info@hemiscope\.fr"/);
  assert.match(about, /id="independance"/);
  assert.ok(about.replace(/\s+/g, " ").includes(
    "Son hébergement est payé par MAJ Holding Sàrl, société de Paul Merz, dont l’activité est le conseil en création et en hébergement d’applications web spécialisées et en intelligence artificielle. Cette société n’a aucun lien avec un parti, un élu ou un représentant d’intérêts, et aucun droit de regard sur les contenus, la méthode ou les choix de publication.",
  ));

  const terms = await (await request("/conditions")).text();
  assert.match(terms, /<a href="\/mentions-legales">mentions légales<\/a>/);
  assert.doesNotMatch(terms, /a-propos#mentions-legales/);
});

test("no page nor the licensing note gives the old contact or MAJ Holding as publisher", () => {
  const files = [
    ...readdirSync(DASHBOARD).filter((name) => name.endsWith(".html")).map((name) => path.join(DASHBOARD, name)),
    path.join(ROOT, "LICENSING.md"),
  ];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /maj\.digital/i, file);
    assert.doesNotMatch(text, /Éditeur[^<\n]*MAJ/, file);
  }
  assert.match(readFileSync(path.join(ROOT, "LICENSING.md"), "utf8"), /info@hemiscope\.fr/);
});

test("the terms name the email provider and the transfer outside the EU (GDPR art. 13.1.e-f)", async () => {
  const { request } = await startTestApp();
  const terms = await (await request("/conditions")).text();
  const section = terms.match(/<section[^>]*id="base-legale"[\s\S]*?<\/section>/)?.[0] || "";
  const text = section.replace(/\s+/g, " ");
  assert.match(text, /Seuls y accèdent l’éditeur, son hébergeur \(Render, États-Unis\), son service de diffusion et de protection du site \(Cloudflare, États-Unis\) et son prestataire d’envoi d’e-mails \(Resend, États-Unis\)/);
  assert.match(text, /son prestataire d’envoi d’e-mails \(Resend, États-Unis\), qui envoie les liens de confirmation, les alertes et la lettre/);
  assert.match(text, /Ces transferts hors de l’Union européenne sont encadrés par les garanties prévues par le RGPD \(chapitre V\) : clauses contractuelles types de la Commission européenne et cadre de protection des données UE–États-Unis\./);
});
