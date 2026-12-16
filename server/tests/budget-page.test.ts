import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { budgetSitemapPaths } from "../src/crawl.ts";
import { Analytics } from "../src/analytics.ts";
import type { BudgetShares } from "../src/budget-data.ts";
import { renderMissionPage, renderMissionsIndex, shareBar } from "../src/budget-page.ts";
import { BUDGET_SLUGS } from "./analytics-fixture.ts";
import { analyticsFixturePath, assertSemantic, ORIGIN, startTestApp } from "./helpers.ts";

const ECOLOGIE = BUDGET_SLUGS.ecologie;

async function page(url: string) {
  const { request } = await startTestApp();
  const response = await request(url);
  return { response, html: await response.text() };
}

// The visible text, entities decoded and every kind of space as one plain space.
function text(html: string): string {
  const main = (html.match(/<main[\s\S]*?<\/main>/) || [html])[0];
  return main
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/[  ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sectionOf(html: string, headingId: string): string {
  const start = html.lastIndexOf("<section", html.indexOf(`id="${headingId}"`));
  assert.ok(start >= 0, headingId);
  return html.slice(start, html.indexOf("</section>", start));
}

test("budget index shows amounts per 1000 euros, largest first", async () => {
  const { response, html } = await page("/budget");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  const plain = text(html);
  assert.match(html, /<h1[^>]*>Où vont 1[\s\u00a0\u202f]000[\s\u00a0\u202f]€ <span class="hl">d(?:'|&#39;)argent public<\/span><\/h1>/);
  assert.match(plain, /ont dépensé ensemble 1 714,1 Md€/);
  // The State budget is the last section, after public money as a whole.
  const state = sectionOf(html, "h-etat");
  assert.match(text(state), /Ce que le Parlement vote : le budget de l'État/);
  assert.match(text(state), /crédits votés par le Parlement dans la loi de finances pour 2026/);
  assert.ok(html.indexOf('id="h-depenses"') < html.indexOf('id="h-etat"'));
  const list = state.slice(state.indexOf('<ol class="bshares"'), state.indexOf("</ol>", state.indexOf('<ol class="bshares"')));
  const slugs = [...list.matchAll(/href="\/budget\/([a-z0-9-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(slugs, [ECOLOGIE, BUDGET_SLUGS.justice, BUDGET_SLUGS.culture]);
  const amounts = [...text(list).matchAll(/(\d+) €/g)].map((match) => Number(match[1]));
  assert.deepEqual(amounts, [571, 286, 143]);
  // The plain phrase, then the official label in small.
  assert.match(text(list), /571 € la transition écologique Écologie, développement et mobilité durables/);
  // Culture has no plain phrase: its label stands alone.
  assert.match(text(list), /143 € Culture/);
  // A proportional bar drawn by attributes (the security policy forbids style attributes).
  assert.match(list, /<svg class="bshare__bar" aria-hidden="true"[^>]*><rect width="57\.1%"/);
  assert.match(list, /<rect width="57\.1%"/);
  assert.match(list, /<rect width="28\.6%"/);
  assert.match(list, /<rect width="14\.3%"/);
  assert.doesNotMatch(html, / style="/);
  assert.doesNotMatch(plain, /vos impôts|calculez/i);
});

test("budget index: where public money comes from, where it goes, what taxes pay", async () => {
  const { html } = await page("/budget");
  const nb = "[\\s\\u00a0\\u202f]";
  const revenue = text(sectionOf(html, "h-recettes"));
  assert.match(revenue, new RegExp(`Sur 1${nb}000 € dépensés en 2025, 511 € viennent des impôts, 291 € des cotisations sociales, et 89 € ont été empruntés\\s*\\.`));
  assert.match(revenue, /Impôts et taxes/);
  assert.match(revenue, /Emprunt/);
  assert.match(revenue, new RegExp(`les recettes \\(\\s*1${nb}562,5${nb}Md€\\s*\\) n'ont pas couvert les dépenses`));
  assert.match(revenue, new RegExp(`L'écart, 151,6${nb}Md€\\s*, est le déficit public`));
  assert.match(revenue, /Les principaux impôts en 2025/);
  assert.match(revenue, new RegExp(`Taxe sur la valeur ajoutée \\(TVA\\)${nb}*208,8${nb}Md€`));
  assert.match(sectionOf(html, "h-recettes"), /href="https:\/\/www\.insee\.fr\/fr\/statistiques\/8988845"/);

  const spending = sectionOf(html, "h-depenses");
  const where = text(spending);
  // Largest first, the plain title then what it pays for; a function opens on its detail and who spends it.
  assert.ok(where.indexOf("Protection sociale") < where.indexOf("Santé"));
  assert.match(where, /417 € Protection sociale retraites, famille, chômage/);
  assert.match(spending, /<details class="bfn">/);
  assert.match(where, /Qui dépense : l'État et ses agences 19 %/);
  assert.match(where, /la Sécurité sociale 73 %/);
  assert.match(where, new RegExp(`Vieillesse \\(retraites\\)${nb}*405,9${nb}Md€`));
  assert.match(where, new RegExp(`Les intérêts de la dette ont coûté 65,1${nb}Md€ en 2025`));
  assert.match(spending, /href="https:\/\/www\.insee\.fr\/fr\/statistiques\/8988847"/);

  const tax = text(sectionOf(html, "h-impot"));
  assert.match(tax, /L'impôt n'est pas affecté/);
  assert.match(tax, /répartis à proportion de la dépense en 2025/);
  assert.match(tax, /417 € protection sociale/);
  assert.doesNotMatch(html, / style="/);
});

test("budget index without the State's credits still shows public money", async () => {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "budget-public-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.exec("DELETE FROM mission_credits");
  db.close();
  const response = await (await startTestApp({ analyticsPath: copy })).request("/budget");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /id="h-recettes"/);
  assert.doesNotMatch(html, /id="h-etat"/);
});

test("budget index lists the Cour des comptes' reports on the State budget, each with its date and links", async () => {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "budget-court-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.exec(`INSERT INTO court_notes VALUES ('certification-2024', 'Certification des comptes de l''État - Exercice 2024', 'certification', 2024,
    '2025-04-11', '', 'https://www.ccomptes.fr/fr/publications/certification-2024', 'https://www.ccomptes.fr/sites/default/files/certification-2024.pdf')`);
  db.close();
  const html = await (await startTestApp({ analyticsPath: copy })).request("/budget").then((response) => response.text());
  const court = sectionOf(html, "h-cour");
  const plain = text(court);
  assert.match(plain, /Ce que la Cour des comptes a constaté/);
  assert.match(plain, /Chaque page mission renvoie aussi à la note de la Cour sur cette mission/);
  assert.match(plain, /« Certification des comptes de l'État - Exercice 2024 », Cour des comptes, mis en ligne le 11 avril 2025 ?\. Exercice 2024\./);
  assert.match(court, /<time datetime="2025-04-11">/);
  assert.match(court, /<a class="more" href="https:\/\/www\.ccomptes\.fr\/sites\/default\/files\/certification-2024\.pdf" target="_blank" rel="noopener">Lire le rapport \(PDF\)/);
  assert.match(court, /href="https:\/\/www\.ccomptes\.fr\/fr\/publications\/certification-2024" target="_blank" rel="noopener">Sa page sur ccomptes\.fr/);
  // A report without links is still named, with its date.
  assert.match(plain, /« Le budget de l'État en 2024 », Cour des comptes, mis en ligne le 10 avril 2025 ?\./);
  // The newest first; the section comes after the State budget, and the jump list leads to it.
  assert.ok(plain.indexOf("Certification") < plain.indexOf("Le budget de l'État en 2024"));
  assert.ok(html.indexOf('id="h-etat"') < html.indexOf('id="h-cour"'));
  assert.match(html, /<a href="#h-cour">Ce que la Cour a constaté<\/a>/);
  // Only titles, dates and links: no recommendation text on this page.
  assert.doesNotMatch(court, /<blockquote/);
});

test("budget index without any report of the Cour has no Cour section", async () => {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "budget-nocourt-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.exec("DELETE FROM court_notes WHERE mission_slug = ''");
  db.close();
  const html = await (await startTestApp({ analyticsPath: copy })).request("/budget").then((response) => response.text());
  assert.doesNotMatch(html, /id="h-cour"/);
  assert.doesNotMatch(html, /href="#h-cour"/);
});

test("budget index explains refunds and debt interest", () => {
  const shares: BudgetShares = {
    year: 2026,
    stage: "plf",
    totalCp: 500e9,
    sourceUrl: "https://www.budget.gouv.fr/plf-2026.csv",
    items: [
      { slug: "remboursements-et-degrevements", label: "Remboursements et dégrèvements", plain: "", cp: 150e9, per1000: 300 },
      { slug: "engagements-financiers-de-l-etat", label: "Engagements financiers de l'État", plain: "", cp: 60e9, per1000: 120 },
      { slug: "justice", label: "Justice", plain: "les tribunaux et les prisons", cp: 290e9, per1000: 580 },
    ],
  };
  const plain = text(renderMissionsIndex(shares));
  assert.match(plain, /Remboursements et dégrèvements » : des impôts rendus ou annulés/);
  assert.match(plain, /Engagements financiers de l'État » : surtout les intérêts de la dette/);
  assert.match(plain, /l'impôt d'une personne ne finance pas une mission en particulier/);
  // Without either mission, no note about them.
  const without = text(renderMissionsIndex({ ...shares, items: shares.items.slice(2) }));
  assert.doesNotMatch(without, /impôts rendus|intérêts de la dette/);
});

test("budget index names its source file and year", async () => {
  const { html } = await page("/budget");
  const plain = text(html);
  assert.match(html, /<a href="https:\/\/www\.budget\.gouv\.fr\/lfi-2026" target="_blank" rel="noopener">/);
  assert.match(plain, /Total : 35 Md€ de crédits de paiement/);
  assert.match(plain, /loi de finances initiale pour 2026/);
  assert.match(plain, /Budget général seulement, hors budgets annexes et comptes spéciaux\./);
  // The stage is said: voted here, proposed when only the bill exists.
  const proposed = text(renderMissionsIndex({ year: 2027, stage: "plf", totalCp: 1e9, sourceUrl: "https://www.budget.gouv.fr/plf-2027", items: [] }));
  assert.match(proposed, /crédits proposés par le Gouvernement dans le projet de loi de finances pour 2027, déposé en octobre 2026/);
  assert.doesNotMatch(proposed, /pas encore vot/);
  assert.match(plain, /crédits votés par le Parlement dans la loi de finances pour 2026/);
  assert.doesNotMatch(plain, /pas encore vot/);
});

test("budget index explains the list before showing it", async () => {
  const { html } = await page("/budget");
  const note = html.indexOf("ne finance pas une mission en particulier");
  assert.ok(note > 0, "note");
  assert.ok(note < html.indexOf('<ol class="bshares"'), "the note comes before the list");
});

test("mission page renders notes then amendments", async () => {
  const { response, html } = await page(`/budget/${ECOLOGIE}`);
  assert.equal(response.status, 200);
  const titles = [
    "À quoi sert cette mission", "Ce que le Parlement a voté", "Ce que les comptes de l'État enregistrent", "Les objectifs que l'État s'est fixés",
    "Ce que la Cour des comptes a constaté", "Ce que les député·es ont proposé", "Sources",
  ];
  const plain = text(html);
  const positions = titles.map((title) => plain.indexOf(title));
  positions.forEach((position, index) => assert.ok(position > 0, titles[index]));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  assert.match(html, /<h1[^>]*>Écologie, développement et mobilité durables<\/h1>/);
  assert.match(plain, /Sur 1 000 € de dépenses de l'État, le budget voté par le Parlement prévoit d'en consacrer 571 € à la transition écologique, en 2026\./);
  assert.match(html, /<link rel="canonical" href="[^"]*\/budget\/ecologie-developpement-et-mobilite-durables" \/>/);
  assert.match(html, /<meta name="robots" content="index, follow" \/>/);
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([^]*?)<\/script>/g)].map((match) => JSON.parse(match[1]));
  const dataset = blocks.find((block) => block["@type"] === "Dataset");
  assert.ok(dataset, "Dataset block");
  assert.equal(dataset.name, "Budget de la mission Écologie, développement et mobilité durables");
  assert.ok(dataset.description.length >= 50);
  assert.ok(blocks.some((block) => block["@type"] === "BreadcrumbList"));
  assert.match(html, /data-report-subject="budget:ecologie-developpement-et-mobilite-durables"/);
  assert.doesNotMatch(html, / style="/);
});

test("credits show proposed, voted and spent, each linked to its file, never a gap", async () => {
  const { html } = await page(`/budget/${ECOLOGIE}`);
  const voted = sectionOf(html, "h-vote");
  const plain = text(voted);
  assert.match(plain, /Proposé par le Gouvernement/);
  assert.match(plain, /Voté par le Parlement/);
  assert.match(plain, /Payé/);
  assert.doesNotMatch(plain, /Dépensé|dépensé/);
  for (const url of ["plf-2026", "lfi-2026", "plf-2025", "execution-2025"]) {
    assert.match(voted, new RegExp(`href="https://www\\.budget\\.gouv\\.fr/${url}"`), url);
  }
  assert.match(plain, /21 Md€/);
  assert.match(plain, /17,5 Md€/);
  assert.doesNotMatch(plain, /écart|dérap|sous-consomm|faute/i);
});

test("accounts are charges certified by the Cour, never next to amendment euros", async () => {
  const { html } = await page(`/budget/${ECOLOGIE}`);
  const spent = sectionOf(html, "h-comptes");
  const plain = text(spent);
  assert.match(text(html), /Ce que les comptes de l'État enregistrent/);
  assert.match(plain, /Comptes de l'État, certifiés par la Cour des comptes/);
  assert.match(spent, /href="https:\/\/data\.economie\.gouv\.fr\/explore\/dataset\/balances_des_comptes_etat\/"/);
  assert.match(plain, /2024 28 Md€ 2025 30 Md€/);
  assert.match(spent, /<table/);
  assert.match(spent, /href="\/methode"/);
  assert.doesNotMatch(plain, /amendement/i);
});

test("indicators count every status and leave an unfigured result said as such", async () => {
  const { html } = await page(`/budget/${ECOLOGIE}`);
  const goals = sectionOf(html, "h-objectifs");
  const plain = text(goals);
  assert.match(plain, /Ce sont les indicateurs choisis par l'administration dans ses projets annuels de performance, et les résultats qu'elle déclare\./);
  assert.match(plain, /Résultats 2025/);
  assert.match(plain, /1 cible atteinte/);
  assert.match(plain, /1 en amélioration/);
  assert.match(plain, /1 sans amélioration/);
  assert.match(plain, /1 non renseigné/);
  assert.match(plain, /Logements rénovés, dont aidés/);
  assert.match(plain, /résultat non chiffré/);
  assert.match(goals, /<details/);
  assert.match(goals, /href="https:\/\/data\.economie\.gouv\.fr\/explore\/dataset\/performance-de-la-depense-rap-2025\/"/);
  assert.match(goals, /href="https:\/\/data\.economie\.gouv\.fr\/explore\/dataset\/performance-execution-et-atteinte-de-la-cible-du-budget-de-l-etat-jusqu-au-niveau-sous-indicateur\/"/);
  assert.doesNotMatch(plain, /taux de réussite|%\s+des objectifs/i);
});

test("note is dated by exercise so it is not read as about this budget", async () => {
  const { html } = await page(`/budget/${ECOLOGIE}`);
  const court = sectionOf(html, "h-cour");
  const plain = text(court);
  assert.match(plain, /Note sur l'exécution 2024/);
  assert.match(plain, /mise en ligne le 15 avril 2025/);
  assert.match(plain, /Elle porte sur le budget de 2024 tel qu'il a été exécuté/);
  assert.ok(plain.indexOf("Note sur l'exécution 2024") < plain.indexOf("Note sur l'exécution 2023"), "newest first");
  assert.doesNotMatch(plain, /publiée le/i);
  assert.match(court, /href="https:\/\/www\.ccomptes\.fr\/sites\/default\/files\/mec-2024\.pdf"/);
  assert.doesNotMatch(plain, /sévère|accablant|critiqu/i);
});

test("recommendations hidden leave the note link without an empty heading", async () => {
  const { html } = await page(`/budget/${ECOLOGIE}`);
  const court = sectionOf(html, "h-cour");
  assert.doesNotMatch(court, /recommandation/i);
  assert.match(court, /Lire la note complète/);
});

test("recommendations are quoted word for word with a link to their page", () => {
  const analytics = new Analytics(analyticsFixturePath(), { courtRecommendationsPublished: true });
  const mission = analytics.missionPage(ECOLOGIE);
  assert.ok(mission);
  const html = renderMissionPage(mission);
  const court = sectionOf(html, "h-cour");
  assert.match(court, /<h4[^>]*>Ses recommandations<\/h4>/);
  assert.match(court, /<blockquote cite="https:\/\/www\.ccomptes\.fr\/sites\/default\/files\/mec-2024\.pdf#page=12">Réduire le nombre de dispositifs d(?:'|&#39;)aide \(ministère de la transition écologique, réitérée\)\.<\/blockquote>/);
  assert.match(court, /href="https:\/\/www\.ccomptes\.fr\/sites\/default\/files\/mec-2024\.pdf#page=14"/);
  assert.match(text(court), /Recommandation n° 1, page 12/);
  assert.match(court, /<span class="tag tag--line">réitérée<\/span>/);
  assert.match(court, /<span class="tag tag--line">ministère de la transition écologique<\/span>/);
  assertSemantic(`<main>${html.replace("<section", '<nav aria-label="Fil d\'Ariane"></nav><section')}</main>`);
});

test("amendments carry their scale: the mission's credits in the bill", async () => {
  const { html } = await page(`/budget/${ECOLOGIE}`);
  const filed = sectionOf(html, "h-amendements");
  const plain = text(filed);
  assert.match(plain, /Projet de loi de finances pour 2026/);
  assert.match(filed, /href="\/texte\/DLR5L17N10"/);
  // By group, in the order of the group codes, never by count.
  assert.ok(plain.indexOf("LFI") < plain.indexOf("RN"));
  assert.match(plain, /Cet amendement propose de déplacer 500 000 € sur les 21 Md€ de crédits de la mission dans le projet\./);
  assert.doesNotMatch(plain, /Cet amendement déplace/);
  // Which programmes lose credits and which gain them.
  assert.match(plain, /Pris à\s*Paysages, eau et biodiversité\s*−300[\s\u00a0\u202f]000 €\s*Expertise, information géographique et météorologie\s*−200[\s\u00a0\u202f]000 €/);
  assert.match(plain, /Donné à\s*Prévention des risques\s*\+500[\s\u00a0\u202f]000 €/);
  assert.doesNotMatch(plain, /Affaires maritimes/);
  // Counts by group, never a sum of euros.
  assert.doesNotMatch(plain, /Euros déplacés|€ déplacés/);
  assert.match(filed, /href="https:\/\/www\.assemblee-nationale\.fr\/dyn\/17\/amendements\/AMANR5L17PO1N001"/);
  assert.match(plain, /Alice 0/);
  assert.match(plain, /Alice 2/);
  // Shown once although filed twice.
  assert.equal((plain.match(/Abonder le programme 113/g) || []).length, 1);
  // The group table becomes a list on mobile: both exist, CSS shows one.
  assert.match(filed, /<table class="bgroups/);
  assert.match(filed, /<ul class="bgroups-list/);
});

test("mission without notes has no empty section", async () => {
  const justice = await page("/budget/justice");
  assert.equal(justice.response.status, 200);
  const plain = text(justice.html);
  assert.doesNotMatch(plain, /Ce que la Cour des comptes a constaté/);
  assert.doesNotMatch(plain, /Les objectifs que l'État s'est fixés/);
  assert.doesNotMatch(plain, /Ce que les comptes de l'État enregistrent/);
  assert.match(plain, /Ce que les député·es ont proposé/);
  const culture = text((await page("/budget/culture")).html);
  assert.match(culture, /Ce que la Cour des comptes a constaté/);
  assert.doesNotMatch(culture, /Ce que les député·es ont proposé/);
  for (const html of [justice.html, (await page("/budget/culture")).html]) {
    for (const match of html.matchAll(/<section[\s\S]*?<\/section>/g)) {
      const section = match[0];
      const heading = section.match(/<h2[^>]*>([\s\S]*?)<\/h2>/);
      if (!heading) continue;
      assert.ok(text(section.replace(heading[0], "")).length > 20, `${heading[1]} has content`);
    }
  }
});

test("a mission with nothing but its name is noindex", async () => {
  const { response, html } = await page(`/budget/${BUDGET_SLUGS.special}`);
  assert.equal(response.status, 200);
  assert.match(html, /<meta name="robots" content="noindex, follow" \/>/);
});

test("unknown slug is a 404 with the site page", async () => {
  const { response, html } = await page("/budget/mission-inconnue");
  assert.equal(response.status, 404);
  assert.match(html, /Cette fiche n'existe pas/);
  assert.match(html, /<meta name="robots" content="noindex/);
  assert.match(html, /class="site-top/);
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), null);
});

test("slug with markup is a 404, never echoed", async () => {
  const { request } = await startTestApp();
  for (const url of ["/budget/%3Cscript%3Ealert(1)%3C%2Fscript%3E", "/budget/Justice", "/budget/a", "/budget/justice/plus"]) {
    const response = await request(url);
    assert.equal(response.status, 404, url);
    const html = await response.text();
    assert.match(html, /Cette fiche n'existe pas/, url);
    assert.doesNotMatch(html, /alert\(1\)|<script>alert|Justice<\/h1>/, url);
  }
});

test("a limit query is ignored: the page is the same for every query", async () => {
  const { request } = await startTestApp();
  for (const url of ["/budget", `/budget/${ECOLOGIE}`]) {
    const plain = await (await request(url)).text();
    for (const query of ["?limit=-1", "?limit=abc", "?limit=100000"]) {
      const response = await request(`${url}${query}`);
      assert.equal(response.status, 200, `${url}${query}`);
      assert.equal(await response.text(), plain, `${url}${query}`);
    }
  }
});

test("one h1, no heading jump", async () => {
  for (const url of ["/budget", `/budget/${ECOLOGIE}`, "/budget/justice", "/budget/culture"]) {
    const { html } = await page(url);
    assertSemantic(html);
    assert.ok((html.match(/class="hl"/g) || []).length <= 1, url);
  }
});

test("the sitemap lists the budget pages", async () => {
  const { request } = await startTestApp();
  const index = await (await request("/sitemap.xml")).text();
  assert.match(index, new RegExp(`<loc>${ORIGIN}/sitemap-budget\\.xml</loc>`));
  const response = await request("/sitemap-budget.xml");
  assert.equal(response.status, 200);
  const xml = await response.text();
  const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]);
  assert.deepEqual(locs, [
    `${ORIGIN}/budget`,
    `${ORIGIN}/budget/culture`,
    `${ORIGIN}/budget/${ECOLOGIE}`,
    `${ORIGIN}/budget/justice`,
  ]);
});

test("an error report can name a budget page", async () => {
  const { request } = await startTestApp();
  const response = await request("/api/reports", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ subject: "budget:justice", message: "Un montant semble faux." }),
  });
  assert.notEqual((await response.json()).error, "invalid_subject");
});

test("bars are scaled to 1 000 euros with a minimum visible width", () => {
  assert.match(shareBar(350), /<rect width="35%"/);
  assert.match(shareBar(9), /<rect width="0\.9%"/);
  assert.match(shareBar(1), /<rect width="0\.5%"/);
  assert.match(shareBar(0), /<rect width="0\.5%"/);
});

test("mission hero uses the stage wording of the index", () => {
  const analytics = new Analytics(analyticsFixturePath(), { courtRecommendationsPublished: true });
  const mission = analytics.missionPage(ECOLOGIE);
  assert.ok(mission);
  const share = (stage: "plf" | "lfi") => ({ per1000: 571, plain: "la transition écologique", year: 2026, stage });
  assert.match(text(renderMissionPage(mission, { share: share("plf") })), /le projet du Gouvernement prévoit d'en consacrer 571 €/);
  assert.match(text(renderMissionPage(mission, { share: share("lfi") })), /le budget voté par le Parlement prévoit d'en consacrer 571 €/);
});

test("the sitemap lists /budget only when the shares exist", () => {
  assert.deepEqual(budgetSitemapPaths(["justice"], true), ["/budget", "/budget/justice"]);
  assert.deepEqual(budgetSitemapPaths(["justice"], false), ["/budget/justice"]);
  assert.deepEqual(budgetSitemapPaths(null, true), []);
});

test("a note that is not an execution note does not claim to be about executed accounts", () => {
  const analytics = new Analytics(analyticsFixturePath(), { courtRecommendationsPublished: true });
  const mission = analytics.missionPage(ECOLOGIE);
  assert.ok(mission);
  const other = { ...mission, notes: mission.notes.map((note) => ({ ...note, kind: "autre" })) };
  const plain = text(sectionOf(renderMissionPage(other), "h-cour"));
  assert.match(plain, /Elle porte sur l'exercice 2024\./);
  assert.doesNotMatch(plain, /tel qu'il a été exécuté/);
});

test("links to a note PDF or an amendment keep only http(s) addresses", () => {
  const analytics = new Analytics(analyticsFixturePath(), { courtRecommendationsPublished: true });
  const mission = analytics.missionPage(ECOLOGIE);
  assert.ok(mission);
  const bad = {
    ...mission,
    notes: mission.notes.map((note) => ({ ...note, pdfUrl: "javascript:alert(1)", recommendations: [] })),
    budgets: mission.budgets.map((budget) => ({ ...budget, amendments: budget.amendments.map((amendment) => ({ ...amendment, url: "javascript:alert(1)" })) })),
  };
  const html = renderMissionPage(bad as never);
  assert.doesNotMatch(html, /href="javascript:/);
});

test("a rectifying finance bill has no scale: the bill's credits are not those of the initial law", () => {
  const analytics = new Analytics(analyticsFixturePath());
  const mission = analytics.missionPage(ECOLOGIE);
  assert.ok(mission);
  const rectifying = {
    ...mission,
    budgets: mission.budgets.map((budget) => ({ ...budget, title: "Projet de loi de finances de fin de gestion pour 2026" })),
  };
  const plain = text(sectionOf(renderMissionPage(rectifying), "h-amendements"));
  assert.match(plain, /Cet amendement propose de déplacer 500 000 €\./);
  assert.doesNotMatch(plain, /sur les 21 Md€/);
});

test("a budget with more amendments than shown says how many are left and where to read them", () => {
  const analytics = new Analytics(analyticsFixturePath());
  const mission = analytics.missionPage(ECOLOGIE);
  assert.ok(mission);
  const capped = { ...mission, budgets: mission.budgets.map((budget) => ({ ...budget, hidden: 12 })) };
  const filed = sectionOf(renderMissionPage(capped), "h-amendements");
  assert.match(text(filed), /12 autres amendements sur cette mission/);
  assert.match(filed, /href="https:\/\/www\.assemblee-nationale\.fr\/dyn\/17\/dossiers\/dlr5l17n10"/);
  assert.match(text(filed), /Les 2 amendements les plus récents/);
  const one = { ...mission, budgets: mission.budgets.map((budget) => ({ ...budget, hidden: 1 })) };
  assert.match(text(sectionOf(renderMissionPage(one), "h-amendements")), /1 autre amendement sur cette mission/);
  assert.doesNotMatch(text(sectionOf(renderMissionPage(mission), "h-amendements")), /autres? amendements? sur cette mission/);
});

test("every figure links to its source, and the credits line only when there are credits", () => {
  const analytics = new Analytics(analyticsFixturePath());
  const mission = analytics.missionPage(ECOLOGIE);
  assert.ok(mission);
  const sources = sectionOf(renderMissionPage(mission), "h-src");
  assert.match(sources, /Crédits :/);
  assert.match(sources, /href="https:\/\/data\.economie\.gouv\.fr\/explore\/dataset\/balances_des_comptes_etat\/"/);
  assert.match(sources, /href="https:\/\/data\.economie\.gouv\.fr\/explore\/dataset\/performance-de-la-depense-rap-2025\/"/);
  const without = sectionOf(renderMissionPage({ ...mission, credits: [] }), "h-src");
  assert.doesNotMatch(without, /Crédits :/);
});

// ---------- Retours du 11 décembre 2026 ----------

function ecologie() {
  const mission = new Analytics(analyticsFixturePath()).missionPage(ECOLOGIE);
  assert.ok(mission);
  return mission;
}

test("an indicator whose sub-indicator repeats its name is written once", () => {
  const mission = ecologie();
  const latest = mission.indicators[0];
  const name = "Taux de réclamations traitées en 30 jours";
  const repeated = { ...mission, indicators: [{ ...latest, items: [{ ...latest.items[0], indicator: name, subIndicator: `${name} ` }] }] };
  const plain = text(sectionOf(renderMissionPage(repeated), "h-objectifs"));
  assert.equal(plain.split(name).length - 1, 1);
});

test("each official status has its own colour class, with its words", async () => {
  const { html } = await page(`/budget/${ECOLOGIE}`);
  const goals = sectionOf(html, "h-objectifs");
  assert.match(goals, /<span class="tag bstat bstat--reached">cible atteinte<\/span>/);
  assert.match(goals, /<span class="tag bstat bstat--improved">en amélioration<\/span>/);
  assert.match(goals, /<span class="tag bstat bstat--not_improved">sans amélioration<\/span>/);
  assert.match(goals, /<li class="bcount bcount--reached">/);
});

test("section titles and leads use the width of the page", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../../dashboard/budget.css", import.meta.url), "utf8");
  assert.match(css, /\.bsec \.fsec__head \{[^}]*max-width: none/);
  assert.match(css, /\.bsec \.fsec__head \.lead \{[^}]*max-width: 100ch/);
  assert.match(css, /\.bsec \.h2 \{[^}]*max-width: none/);
});

test("the charges are explained in plain words, with a chart that has both axes", async () => {
  const { html } = await page(`/budget/${ECOLOGIE}`);
  const spent = sectionOf(html, "h-comptes");
  const plain = text(spent);
  assert.match(plain, /ce que l'État a consommé pendant l'année, même s'il paie plus tard/);
  assert.match(plain, /ne se comparent pas aux crédits payés du tableau précédent/);
  assert.match(spent, /<div class="bchart" aria-hidden="true">/);
  // Years on the horizontal axis, euros on the vertical one, each bar labelled.
  assert.match(spent, /<span class="bchart__x">2024<\/span>/);
  assert.match(spent, /<span class="bchart__x">2025<\/span>/);
  assert.match(spent, /<div class="bchart__y">/);
  assert.match(spent, /<span class="bchart__v">30[\s\u00a0\u202f]Md€<\/span>/);
  assert.doesNotMatch(spent, / style="/);
});

test("each budget says what kind of law it is, and moving credits is explained", async () => {
  const { html } = await page(`/budget/${ECOLOGIE}`);
  const plain = text(sectionOf(html, "h-amendements"));
  assert.match(plain, /Le budget de l'année 2026, proposé par le Gouvernement à l'automne 2025 et débattu par le Parlement\./);
  assert.match(plain, /ne peut pas augmenter les crédits d'une mission/);
  assert.match(plain, /retire de l'argent à un ou plusieurs programmes de la mission pour le donner à d'autres/);
  const mission = ecologie();
  const end = { ...mission, budgets: mission.budgets.map((budget) => ({ ...budget, title: "Projet de loi de finances de fin de gestion pour 2025", year: 2025 })) };
  assert.match(text(sectionOf(renderMissionPage(end), "h-amendements")), /ajuster en fin d'année 2025 les crédits de l'année en cours/);
});

test("the group table shows the adoption rate, never sorted by it", async () => {
  const mission = ecologie();
  const budget = { ...mission.budgets[0], byGroup: [{ party: "LFI", filed: 8, adopted: 2 }, { party: "RN", filed: 3, adopted: 0 }] };
  const filed = sectionOf(renderMissionPage({ ...mission, budgets: [budget] }), "h-amendements");
  assert.match(filed, /<th scope="col">Taux d'adoption<\/th>|<th scope="col">Taux d&#39;adoption<\/th>/);
  assert.match(text(filed), /8 2 25 %/);
  assert.match(text(filed), /3 0 0 %/);
  assert.match(text(filed), /8 déposés, 2 adoptés \(25 %\)/);
});

test("many authors are summed up by group, the Government first, names on demand", () => {
  const mission = ecologie();
  const authors = [
    ...Array.from({ length: 12 }, (_, index) => ({ name: `Député ${index}`, party: "LFI" })),
    { name: "Gouvernement", party: "" },
    { name: "Une ministre", party: "GOUV" },
    { name: "Zoé", party: "RN" },
  ];
  const budget = { ...mission.budgets[0], amendments: [{ ...mission.budgets[0].amendments[0], authors }] };
  const filed = sectionOf(renderMissionPage({ ...mission, budgets: [budget] }), "h-amendements");
  const plain = text(filed);
  assert.match(plain, /Déposé par le Gouvernement, LFI \(12 député·es\) et RN \(1 député·e\)/);
  assert.match(filed, /<details class="bam__names">/);
  assert.match(plain, /Voir les 15 noms/);
  // Few authors: the names, as before.
  assert.match(text(sectionOf(renderMissionPage(mission), "h-amendements")), /Alice 0/);
});

test("every amendment says whether it was adopted, or that its fate is not known yet", () => {
  const mission = ecologie();
  const base = mission.budgets[0].amendments[0];
  const budget = { ...mission.budgets[0], amendments: [{ ...base, status: "Adopté" }, { ...base, uid: "x", status: "" }] };
  const filed = sectionOf(renderMissionPage({ ...mission, budgets: [budget] }), "h-amendements");
  assert.match(filed, /<span class="issue issue--sm bam__st bam__st--adopted">Adopté<\/span>/);
  assert.match(text(filed), /Sort pas encore connu/);
});

test("the budget index says why pensions barely appear", () => {
  const shares: BudgetShares = {
    year: 2026, stage: "lfi", totalCp: 100e9, sourceUrl: "https://www.budget.gouv.fr/lfi.xls",
    items: [{ slug: "justice", label: "Justice", plain: "les tribunaux", cp: 100e9, per1000: 1000 }],
  };
  const plain = text(renderMissionsIndex(shares));
  assert.match(plain, /Les retraites n'y figurent presque pas/);
  assert.match(plain, /loi de financement de la sécurité sociale/);
  assert.match(plain, /compte d'affectation spéciale « Pensions »/);
});

test("identical amendments share one fate: adopted when one of them was", async () => {
  const { html } = await page(`/budget/${ECOLOGIE}`);
  const filed = sectionOf(html, "h-amendements");
  const start = filed.indexOf("1001</a>");
  assert.ok(start > 0);
  const row = filed.slice(start, filed.indexOf("</li>", start));
  assert.match(row, /bam__st--adopted">Adopté</);
});
