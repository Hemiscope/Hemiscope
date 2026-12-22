import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Analytics } from "../src/analytics.ts";
import { analyticsFixturePath, assertSemantic, startTestApp } from "./helpers.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// The petitions block is off unless the maintainer sets PETITIONS_PUBLISHED=1.
async function withPetitions<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const before = process.env.PETITIONS_PUBLISHED;
  if (value === undefined) delete process.env.PETITIONS_PUBLISHED;
  else process.env.PETITIONS_PUBLISHED = value;
  try {
    return await run();
  } finally {
    if (before === undefined) delete process.env.PETITIONS_PUBLISHED;
    else process.env.PETITIONS_PUBLISHED = before;
  }
}

function sectionOf(html: string, headingId: string): string {
  const start = html.lastIndexOf("<section", html.indexOf(`id="${headingId}"`));
  assert.ok(start >= 0, headingId);
  return html.slice(start, html.indexOf("</section>", start));
}

test("petitions of a domain come newest first, never by signatures", () => {
  const analytics = new Analytics(analyticsFixturePath());
  const social = analytics.petitionsOfDomain("social", 2);
  assert.ok(social);
  assert.equal(social.total, 3);
  assert.equal(social.committee, "Commission des affaires sociales");
  assert.equal(social.updated, "2026-12-14");
  assert.deepEqual(social.items.map((item) => item.id), [5006, 5002]);
  assert.deepEqual(Object.keys(social.items[0]).sort(), ["filedOn", "id", "signatures", "title", "url"]);
  // A theme is not a committee: no petition is tied to it.
  assert.equal(analytics.petitionsOfDomain("fin-de-vie"), null);
  assert.equal(analytics.petitionsOfDomain("inconnu"), null);
});

test("text page shows no petition while they are not published", () => withPetitions(undefined, async () => {
  const { request } = await startTestApp();
  const html = await (await request("/texte/DLR5L17N1")).text();
  assert.doesNotMatch(html, /id="h-petitions"|Pétitions renvoyées/);
}));

test("text page lists the petitions filed with its committee", () => withPetitions("1", async () => {
  const { request } = await startTestApp();
  const html = await (await request("/texte/DLR5L17N1")).text();
  const block = sectionOf(html, "h-petitions");
  assert.match(block, /<h2[^>]*id="h-petitions"[^>]*>Pétitions renvoyées à la commission des affaires sociales<\/h2>/);
  assert.match(block, /Leur titre est celui de leur auteur\. Hemiscope les relaie toutes, dans l(?:'|&#39;)ordre de dépôt, sans en soutenir aucune\./);
  // Titles in French quotes, escaped, newest first; date, signatures and official link; no status.
  assert.match(block, /« Réformer le congé parental &lt;vite&gt; »/);
  // A masked title is Hemiscope's notice, not the author's words: no quotes.
  assert.match(block, /<p>Titre non reproduit sur Hemiscope\. Voir la page officielle\.<\/p>/);
  assert.doesNotMatch(block, /« Titre non reproduit/);
  // Art. 148 of the Règlement: no step is automatic, 100 000 signatures do not bring an examination.
  assert.match(block, /Chaque pétition est renvoyée à une commission, qui décide de l(?:'|&#39;)examiner ou de la classer\./);
  assert.match(block, /au-delà de 500 000 signatures venant d(?:'|&#39;)au moins 30 départements ou collectivités d(?:'|&#39;)outre-mer, un débat en séance publique est possible sur décision de la Conférence des présidents\. Rien de cela n(?:'|&#39;)est automatique/);
  assert.doesNotMatch(block, /mise en avant|décide librement/);
  assert.ok(block.indexOf("Titre non reproduit") < block.indexOf("Réformer le congé parental"));
  assert.ok(block.indexOf("Réformer le congé parental") < block.indexOf("Pour un meilleur accès"));
  assert.match(block, /Déposée le 2 mars 2026/);
  assert.match(block, /125\s000 signatures/);
  assert.match(block, /<a href="https:\/\/petitions\.assemblee-nationale\.fr\/initiatives\/i-5001" target="_blank" rel="noopener">Voir sur le site de l(?:'|&#39;)Assemblée<\/a>/);
  assert.match(block, /data-report-subject="petition:5001"/);
  assert.doesNotMatch(block, /Signer\b|[Oo]uverte(?! 2\.0)|classée|acceptée|seuil atteint|<progress/);
  assert.match(block, /Source : relevé hebdomadaire de data\.gouv\.fr \(DINUM\) de la plateforme des pétitions de l(?:'|&#39;)Assemblée nationale, Licence Ouverte 2\.0, mis à jour le 14 décembre 2026\./);
  assert.doesNotMatch(block, /Garantir la sécurité des gares/);
  assertSemantic(html);

  const lois = await (await request("/texte/DLR5L17N2")).text();
  assert.match(sectionOf(lois, "h-petitions"), /Garantir la sécurité des gares/);
}));

test("the domain page of the tool carries its petitions only once published", async () => {
  await withPetitions(undefined, async () => {
    const { request } = await startTestApp();
    const payload = await (await request("/api/theme/social")).json();
    assert.equal(payload.petitions, undefined);
  });
  await withPetitions("1", async () => {
    const { request } = await startTestApp();
    const payload = await (await request("/api/theme/social")).json();
    assert.equal(payload.petitions.total, 3);
    assert.equal(payload.petitions.items[0].id, 5006);
    const theme = await (await request("/api/theme/fin-de-vie")).json();
    assert.equal(theme.petitions, undefined);
  });
  const app = readFileSync(path.join(root, "dashboard", "app.js"), "utf8");
  assert.match(app, /Pétitions renvoyées à la/);
  assert.match(app, /Voir sur le site de l'Assemblée/);
  // Same thresholds wording and same masked notice as the server.
  assert.match(app, /Chaque pétition est renvoyée à une commission/);
  assert.doesNotMatch(app, /mise en avant sur le site|décide librement/);
  assert.match(app, /item\.title === MASKED_TITLE/);
});
