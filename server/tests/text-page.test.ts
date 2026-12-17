import assert from "node:assert/strict";
import { test } from "node:test";
import { assertSemantic, PLANNED, plannedDossierFixture, REJECTED, rejectedDossierFixture, startTestApp } from "./helpers.ts";
import type { AppConfig } from "../src/config.ts";
import type { DossierPage, VoteKind } from "../src/analytics.ts";
import { courtLead, isFinanceBill, votesLead } from "../src/text-page.ts";

async function page(uid: string, overrides: Partial<AppConfig> = {}) {
  const { request } = await startTestApp(overrides);
  const response = await request(`/texte/${uid}`);
  return { response, html: await response.text() };
}

function sectionOf(html: string, headingId: string): string {
  const start = html.lastIndexOf("<section", html.indexOf(`id="${headingId}"`));
  assert.ok(start >= 0, headingId);
  return html.slice(start, html.indexOf("</section>", start));
}

function panels(html: string): string[] {
  return [...html.matchAll(/<article class="gpanel"[\s\S]*?<\/article>/g)].map((match) => match[0]);
}

test("serves the text page in the validated order", async () => {
  const { response, html } = await page("DLR5L17N1");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "max-age=86400");
  const titles = ["Qui l'a déposé", "Son parcours", "Ce que prévoit le texte", "Les votes sur ce texte", "Ce que chaque groupe en a dit", "Sources"];
  const positions = titles.map((title) => html.indexOf(title));
  positions.forEach((position, index) => assert.ok(position > 0, titles[index]));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  assert.match(html, /<title>Fin de vie · Hemiscope<\/title>/);
  assert.match(html, /<link rel="canonical" href="[^"]*\/texte\/DLR5L17N1" \/>/);
  assert.match(html, /<meta property="og:image" content="[^"]*\/og\/texte\/DLR5L17N1\.png" \/>/);
  assert.match(html, /<nav class="crumb" aria-label="Fil d'Ariane"><a href="\/">Accueil<\/a>[^]*?Textes de loi[^]*?<span class="crumb__x" aria-current="page" title="Fin de vie">Fin de vie<\/span><\/nav>/);
  // Lede: the first sentence of what the text provides.
  assert.match(html, /<p class="fhero__lede">Le texte crée un droit à l(?:'|&#39;)aide à mourir\.<\/p>/);
  assert.match(html, /Où en est-il/);
  // The author, with the constituency from the bundle; the final vote links to its page.
  assert.match(html, /href="\/depute\/m-alice-0--lfi-nfp"/);
  assert.match(html, /Gironde, 1re circonscription/);
  assert.match(html, /href="\/texte\/DLR5L17N1\/scrutin\/105"/);
  assert.match(html, /<details class="acc"/);
  assert.match(html, /data-report-subject="texte:DLR5L17N1"/);
  assert.match(html, /<script src="\/fiches\.js\?v=[\w-]+" defer><\/script>/);
  assert.equal((html.match(/class="hl"/g) || []).length, 1);
});

test("renders a dossier with no debate, no vote and no description", async () => {
  const { response, html } = await page("DLR5L17N3");
  assert.equal(response.status, 200);
  assert.doesNotMatch(html, /Ce que prévoit/);
  assert.doesNotMatch(html, /Les votes sur ce texte/);
  assert.doesNotMatch(html, /Ce que chaque groupe/);
  assert.doesNotMatch(html, /partagé l'hémicycle/);
  assert.match(html, /Son parcours/);
  for (const match of html.matchAll(/<section[\s\S]*?<\/section>/g)) {
    const section = match[0];
    if (!/<h2[\s>]/.test(section)) continue;
    const rest = section.replace(/<h2[\s\S]*?<\/h2>/, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    assert.ok(rest.length > 0, `empty section after its h2: ${section.slice(0, 120)}`);
  }
});

test("each AI-written section carries its notice and none names a model", async () => {
  const { html } = await page("DLR5L17N1");
  assert.match(sectionOf(html, "h-clear"), /Écrit par une IA à partir des débats, non relu\. Chaque phrase cite sa source\. Généré le 1er avril 2025\. <a href="\/methode">Notre méthode<\/a>/);
  assert.match(sectionOf(html, "h-groups"), /Citations choisies par une IA dans le compte rendu, non relues\./);
  assert.match(sectionOf(html, "h-debate"), /Citations choisies par une IA dans le compte rendu, non relues\./);
  assert.doesNotMatch(html, /deepseek|mistral|openrouter|gpt|llama|claude|typesafe/i);
});

test("the same template for every group", async () => {
  const { html } = await page("DLR5L17N1");
  const all = panels(html);
  assert.ok(all.length >= 2, "one panel per group");
  const rubrics = ["Sa position", "Ses arguments", "Ce qu'il demande"];
  for (const panel of all) {
    assert.match(panel, /data-theme="glace"/);
    assert.match(panel, /<div class="gpanel__head"><h3/);
    const found = rubrics.filter((rubric) => panel.includes(rubric));
    const order = found.map((rubric) => panel.indexOf(rubric));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    // An empty rubric is left out, never printed with nothing under it.
    for (const rubric of found) {
      const after = panel.slice(panel.indexOf(rubric));
      assert.match(after, /<figure class="g(pos|arg)/, rubric);
    }
  }
  const rn = all.find((panel) => /data-party="RN"/.test(panel)) || "";
  assert.match(rn, /Sa position/);
  assert.doesNotMatch(rn, /Ses arguments|Ce qu'il demande/);
  // A group that said nothing in the debate still gets its panel, with the same head.
  const lfi = all.find((panel) => /data-party="LFI_NFP"/.test(panel)) || "";
  assert.match(lfi, /class="gnone"/);
  // Group colours are SVG attributes, like the vote page.
  assert.match(html, /<svg class="grp__dot" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill="#c43b58"\/><\/svg>/);
  // The picker: one button per group, a hemicycle drawn by group sectors.
  assert.match(html, /<button type="button" class="gtab" aria-pressed="false" data-party="RN"/);
  assert.match(sectionOf(html, "h-groups"), /<use href="#v-seat"[^>]*data-party="LFI_NFP"/);
});

test("answers 404 for an unknown or malformed uid", async () => {
  const { request } = await startTestApp();
  for (const url of ["/texte/DLINCONNU", "/texte/%3Cscript%3E", "/texte/", "/texte", "/texte/dlr5l17n1"]) {
    const response = await request(url);
    assert.equal(response.status, 404, url);
    const html = await response.text();
    assert.match(html, /Cette fiche n'existe pas/, url);
    assert.match(html, /<meta name="robots" content="noindex/, url);
    assert.doesNotMatch(html, /<script>|DLINCONNU/, url);
    assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), null, url);
  }
});

test("hides the description when TEXTS_SHOW_UNREVIEWED=0", async () => {
  const shown = await page("DLR5L17N2", { showUnreviewedTexts: true });
  assert.match(shown.html, /Ce que prévoit le texte/);
  const hidden = await page("DLR5L17N2", { showUnreviewedTexts: false });
  assert.equal(hidden.response.status, 200);
  assert.doesNotMatch(hidden.html, /Ce que prévoit le texte|Ce que chaque groupe|Écrit par une IA|Citations choisies/);
  assert.doesNotMatch(hidden.html, /Le texte crée un droit/);
});

test("the text page passes assertSemantic", async () => {
  for (const uid of ["DLR5L17N1", "DLR5L17N2"]) {
    const { html } = await page(uid);
    assertSemantic(html);
  }
});

test("a dossier with no debate and no vote is noindex", async () => {
  const { html } = await page("DLR5L17N3");
  assert.match(html, /<meta name="robots" content="noindex, follow" \/>/);
});

test("a dossier with a texts row is indexable", async () => {
  const { html } = await page("DLR5L17N2");
  assert.match(html, /<meta name="robots" content="index, follow" \/>/);
});

test("the Legislation JSON-LD names the official dossier", async () => {
  const { html } = await page("DLR5L17N1");
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([^]*?)<\/script>/g)].map((match) => JSON.parse(match[1]));
  assert.ok(blocks.some((block) => block["@type"] === "BreadcrumbList"));
  const law = blocks.find((block) => block["@type"] === "Legislation");
  assert.ok(law, "Legislation block");
  assert.equal(law.name, "Fin de vie");
  assert.equal(law.legislationIdentifier, "DLR5L17N1");
  assert.equal(law.legislationDate, "2025-02-03");
  assert.equal(law.legislationType, "Proposition de loi");
  assert.equal(law.sameAs, "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n1");
  assert.match(law.url, /\/texte\/DLR5L17N1$/);
  assert.deepEqual(law.legislationPassedBy, { "@type": "Organization", name: "Assemblée nationale" });
});

test("the text page needs no style attribute", async () => {
  for (const uid of ["DLR5L17N1", "DLR5L17N2", "DLR5L17N3", "DLINCONNU"]) {
    const { html } = await page(uid);
    assert.doesNotMatch(html, / style="/, uid);
  }
});

test("fiches.js drives the group picker and the shuttle path without style attributes", async () => {
  const { request } = await startTestApp();
  const js = await (await request("/fiches.js")).text();
  assert.match(js, /function initGroupPicker/);
  assert.match(js, /initGroupPicker: initGroupPicker/);
  assert.match(js, /ArrowRight/);
  assert.doesNotMatch(js, /style=|\.style\b/);
});

test("a minister who filed the text is named without a link to a missing deputy page", async () => {
  const { request } = await startTestApp();
  const html = await (await request("/texte/DLR5L17N2")).text();
  assert.match(html, /<b>Carla<\/b>/);
  assert.doesNotMatch(html, /mme-carla--gouv/);
  const markdown = await (await request("/texte/DLR5L17N2.md")).text();
  assert.match(markdown, /Carla/);
  assert.doesNotMatch(markdown, /mme-carla--gouv/);
  for (const uid of ["DLR5L17N1", "DLR5L17N2", "DLR5L17N3", "DLR5L17N4", "DLR5L17N5"]) {
    const page = await (await request(`/texte/${uid}`)).text();
    for (const match of page.matchAll(/href="(\/depute\/[^"]+)"/g)) {
      assert.equal((await request(match[1])).status, 200, `${uid} links ${match[1]}`);
    }
  }
});

function withVotes(kinds: VoteKind[]): DossierPage {
  const votes = kinds.map((kind, index) => ({ number: index + 1, label: "", kind, adopted: true, pour: 1, contre: 0, abstention: 0 }));
  return { readings: [{ label: "Première lecture", date: "2025-03-12", final: null, votes }] } as unknown as DossierPage;
}

test("the votes lead names only the kinds of vote held", () => {
  assert.equal(votesLead(withVotes(["motion"])), "1 vote public en une lecture : sur une motion.");
  assert.equal(
    votesLead(withVotes(["article", "article", "ensemble"])),
    "3 votes publics en une lecture : sur les articles, puis sur l'ensemble du texte.",
  );
  assert.equal(
    votesLead(withVotes(["motion", "motion", "article", "article", "amendement", "amendement", "ensemble"])),
    "7 votes publics en une lecture : sur les articles, les amendements et des motions, puis sur l'ensemble du texte.",
  );
  assert.equal(votesLead(withVotes(["article", "ensemble", "autre"])), "3 votes publics en une lecture.", "no list when a vote fits none");
});

test("the votes lead of the fixture follows its votes, in HTML and Markdown", async () => {
  const { request } = await startTestApp();
  const lead = "3 votes publics en deux lectures : sur un amendement, puis sur l(?:'|&#39;)ensemble du texte\\.";
  assert.match(await (await request("/texte/DLR5L17N1")).text(), new RegExp(lead));
  assert.match(await (await request("/texte/DLR5L17N1.md")).text(), /3 votes publics en deux lectures : sur un amendement, puis sur l\\?'ensemble du texte\\?\./);
});

test("a text rejected on its latest vote promises no adoption", async () => {
  const { request } = await startTestApp({}, { ANALYTICS_DB_PATH: rejectedDossierFixture() });
  const html = await (await request(`/texte/${REJECTED.uid}`)).text();
  assert.match(html, /Rejeté par l(?:'|&#39;)Assemblée en première lecture/);
  assert.match(html, /Ce n(?:'|&#39;)est pas une loi : le texte a été rejeté lors de son dernier vote sur l(?:'|&#39;)ensemble\./);
  assert.doesNotMatch(html, /doivent l(?:'|&#39;)adopter|pas encore une loi/);
  assert.doesNotMatch(html, /À venir|promulgation|Retour au Sénat/i);
  const markdown = await (await request(`/texte/${REJECTED.uid}.md`)).text();
  assert.doesNotMatch(markdown, /doivent l\\?'adopter|pas encore une loi|à venir|promulgation/i);
});

test("a sitting on the agenda of a later day is told as planned, on the fiche and on its path", async () => {
  const { request } = await startTestApp({}, { ANALYTICS_DB_PATH: plannedDossierFixture() });
  const html = await (await request(`/texte/${PLANNED.uid}`)).text();
  const status = html.slice(html.indexOf('class="status"'), html.indexOf("</div>", html.indexOf('class="status"')));
  assert.match(status, /Examen prévu à l(?:'|&#39;)Assemblée sur les conclusions de la CMP, le <time[^>]*>14 juillet 2025<\/time>\./);
  assert.doesNotMatch(html, /Examiné par/);
  const path = sectionOf(html, "h-parcours");
  const steps = [...path.matchAll(/<div class="stp [^"]*">[\s\S]*?<\/div>/g)].map((match) => match[0]);
  const sitting = steps.find((step) => step.includes("Conclusions de la CMP en séance"));
  assert.ok(sitting);
  assert.match(sitting, /stp--planned/);
  assert.match(sitting, /stp__when">[^<]*<time[^>]*>[^<]*<\/time>, à venir</);
  assert.doesNotMatch(sitting, /vous êtes ici|stp--now/);
  const joint = steps.find((step) => step.includes("Commission mixte paritaire"));
  assert.match(joint || "", /vous êtes ici/);
  // A step already held keeps its plain date.
  const first = steps.find((step) => step.includes("Première lecture en séance"));
  assert.doesNotMatch(first || "", /à venir|stp--planned/);

  const markdown = await (await request(`/texte/${PLANNED.uid}.md`)).text();
  assert.match(markdown, /\*\*Où en est-il\*\* : Examen prévu à l\\?'Assemblée sur les conclusions de la CMP, le 14 juillet 2025\./);
  assert.match(markdown, /- \*\*Assemblée\*\*, le 14 juillet 2025, à venir : Conclusions de la CMP en séance/);
  assert.match(markdown, /- \*\*Assemblée et Sénat\*\*, le 25 juin 2025, vous êtes ici : Commission mixte paritaire/);
  assert.doesNotMatch(markdown, /Examiné par/);
});

// The citations of the Cour are a measured method (ruling R16): shown only once COURT_CITATIONS_PUBLISHED=1.
async function withCitations<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const before = process.env.COURT_CITATIONS_PUBLISHED;
  if (value === undefined) delete process.env.COURT_CITATIONS_PUBLISHED;
  else process.env.COURT_CITATIONS_PUBLISHED = value;
  try {
    return await run();
  } finally {
    if (before === undefined) delete process.env.COURT_CITATIONS_PUBLISHED;
    else process.env.COURT_CITATIONS_PUBLISHED = before;
  }
}

test("text page shows no Cour block while the citations are not published", async () => {
  await withCitations(undefined, async () => {
    const { html } = await page("DLR5L17N10");
    assert.doesNotMatch(html, /La Cour des comptes dans ce débat|id="h-cour"/);
    const { request } = await startTestApp();
    const markdown = await (await request("/texte/DLR5L17N10.md")).text();
    assert.doesNotMatch(markdown, /La Cour des comptes dans ce débat/);
    // The missions of the finance bill (the Assemblée's own field) stay.
    assert.match(html, /Les missions de ce budget/);
  });
  await withCitations("1", async () => {
    const { request } = await startTestApp();
    const markdown = await (await request("/texte/DLR5L17N10.md")).text();
    assert.match(markdown, /## La Cour des comptes dans ce débat/);
  });
});

test("text page shows court mentions only when there are some", () => withCitations("1", async () => {
  const { html } = await page("DLR5L17N10");
  const court = sectionOf(html, "h-cour");
  assert.match(court, /<h2[^>]*>La Cour des comptes dans ce débat<\/h2>/);
  assert.match(court, /La Cour des comptes l(?:'|&#39;)a écrit : ces crédits ne sont pas tenus\./);
  assert.match(court, /<span class="tag tag--line">Juridiction financière régionale ou territoriale<\/span>/);
  assert.match(court, /href="https:\/\/www\.assemblee-nationale\.fr\/dyn\/17\/comptes-rendus\/seance\/CRSANR5L17S2025O1N117#9017"/);
  // Newest first, a mechanical order.
  assert.ok(court.indexOf("Les chambres régionales") < court.indexOf("La Cour des comptes l"));
  assert.match(court, /3 amendements/);
  assert.match(court, /href="\/methode"/);
  assertSemantic(html);
  const none = await page("DLR5L17N1");
  assert.doesNotMatch(none.html, /La Cour des comptes dans ce débat|id="h-cour"/);
}));

test("finance bill page lists its missions with links", async () => {
  const { html } = await page("DLR5L17N10");
  const missions = sectionOf(html, "h-missions");
  assert.match(missions, /<h2[^>]*>Les missions de ce budget<\/h2>/);
  const links = [...missions.matchAll(/href="\/budget\/([a-z0-9-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(links, ["culture", "ecologie-developpement-et-mobilite-durables", "justice"]);
  assert.match(missions, /href="\/budget"/);
  const other = await page("DLR5L17N1");
  assert.doesNotMatch(other.html, /Les missions de ce budget/);
});

test("the court lead is a full sentence in every case", () => {
  assert.equal(courtLead({ total: 0, items: [], amendments: 2 }), "Aucune phrase des débats en séance ne cite la Cour des comptes, mais l'exposé de 2 amendements la cite.");
  assert.equal(courtLead({ total: 0, items: [], amendments: 1 }), "Aucune phrase des débats en séance ne cite la Cour des comptes, mais l'exposé d'un amendement la cite.");
  assert.equal(courtLead({ total: 1, items: [1], amendments: 0 }), "1 phrase des débats en séance cite la Cour des comptes ou une chambre régionale des comptes.");
  assert.match(courtLead({ total: 2, items: [1, 2], amendments: 1 }), /, comme l'exposé d'un amendement\.$/);
});

test("the missions block is for initial finance bills only", () => {
  const bill = (title: string) => isFinanceBill({ procedure: "Projet de loi de finances", title } as never);
  assert.equal(bill("Projet de loi de finances pour 2027"), true);
  assert.equal(bill("PROJET DE LOI DE FINANCES POUR 2027"), true);
  assert.equal(bill("Projet de loi de finances rectificative pour 2026"), false);
  assert.equal(bill("Projet de loi de finances de fin de gestion pour 2026"), false);
  assert.equal(bill("Projet de loi portant approbation des comptes de l'année 2025"), false);
  assert.equal(bill("Projet de loi de financement de la sécurité sociale pour 2027"), false);
  assert.equal(bill("Proposition de loi de finances pour 2027"), false);
});

// ---------- Each vote unfolds: what it was about, on the text page (R16) ----------

import { copyFileSync as copyFile, mkdtempSync as tempDir } from "node:fs";
import nodeOs from "node:os";
import nodePath from "node:path";
import { DatabaseSync as Sqlite } from "node:sqlite";
import { amendmentBody } from "../src/amendment-parts.ts";
import { AMENDMENT_7_DISPOSITIF, AMENDMENT_7_SUMMARY } from "./analytics-fixture.ts";
import { analyticsFixturePath } from "./helpers.ts";

const plain = (html: string) => html.replaceAll("&#39;", "'").replaceAll("&quot;", '"');
const rowOf = (html: string, number: number) =>
  (html.match(new RegExp(`<li class="vrow vrow--d" id="v-${number}"><details class="vdet"[^>]*>(?:(?!</details>)[\\s\\S])*?scrutin n° ${number}\\b[\\s\\S]*?</details></li>`)) || [""])[0];

test("each vote of the text page unfolds into what it was about", async () => {
  const { html: raw } = await page("DLR5L17N1");
  const html = plain(raw);
  const votes = sectionOf(html, "h-votes");
  assert.ok((votes.match(/<details class="vdet"/g) || []).length >= 3);
  assert.doesNotMatch(votes, /<details class="vdet" open/);
  const amended = rowOf(votes, 104);
  assert.ok(amended, "row of scrutin 104");
  // Shortened in the list, whole on the vote page.
  assert.ok(amended.includes(`<b>Selon son auteur :</b> « ${AMENDMENT_7_SUMMARY.split(". ")[0]}. »`));
  assert.match(amended, /<b>Modification proposée :<\/b> « À l'alinéa 2/);
  assert.match(amended, /Position des groupes/);
  assert.match(amended, /Qui a voté quoi/);
  const whole = rowOf(votes, 101);
  assert.ok(whole, "row of scrutin 101");
  assert.doesNotMatch(whole, /Selon son auteur|Modification proposée/);
  assert.match(whole, /Position des groupes/);
});

test("the vote page shows the proposed change under the author's summary", async () => {
  const { request } = await startTestApp();
  const html = plain(await (await request("/texte/DLR5L17N1/scrutin/104")).text());
  const section = (html.match(/<section class="fsec" aria-labelledby="h-amdt">[\s\S]*?<\/section>/) || [""])[0];
  assert.ok(section.indexOf("Selon son auteur") < section.indexOf("Modification proposée :"));
  assert.ok(section.includes(`<blockquote>${AMENDMENT_7_DISPOSITIF.split("\n")[0]}<br />${AMENDMENT_7_DISPOSITIF.split("\n")[1]}</blockquote>`));
});

test("a budget amendment shows the credits it moves, not its dispositif", () => {
  const html = plain(amendmentBody({
    url: "https://www.assemblee-nationale.fr/dyn/17/amendements/X", target: "", summary: "", status: "",
    dispositif: "", party: "", moves: [{ programme: "Paysages, eau et biodiversité", cp: -300_000 }, { programme: "Prévention des risques", cp: 500_000 }],
  }));
  assert.doesNotMatch(html, /Modification proposée/);
  assert.match(html, /Crédits déplacés/);
  assert.match(html, /Pris à <b>Paysages, eau et biodiversité<\/b> : 300 000 €/);
  assert.match(html, /Donné à <b>Prévention des risques<\/b> : 500 000 €/);
});

test("a proposed change stored cut says the rest is at the source", () => {
  const amendment = {
    url: "https://www.assemblee-nationale.fr/dyn/17/amendements/X", target: "", summary: "", status: "",
    party: "", moves: [],
  };
  const cut = plain(amendmentBody({ ...amendment, dispositif: "Rédiger ainsi l'article :\n« Le début de l'article…" }));
  assert.match(cut, /La suite est sur le site de l'Assemblée/);
  const whole = plain(amendmentBody({ ...amendment, dispositif: "Supprimer cet article." }));
  assert.doesNotMatch(whole, /La suite est sur le site/);
});

test("a text with hundreds of votes stays light", async () => {
  const copy = nodePath.join(tempDir(nodePath.join(nodeOs.tmpdir(), "heavy-")), "analytics.sqlite");
  copyFile(analyticsFixturePath(), copy);
  const db = new Sqlite(copy);
  const vote = db.prepare("INSERT INTO votes VALUES (?, ?, ?, '2025-03-12', ?, 0, 'SPO', 0, 'Fin de vie', ?, ?, 'DLR5L17N1')");
  const amendment = db.prepare(
    `INSERT INTO amendments (aid, uid, number, dossier_uid, text_ref, author_kind, pid, party, article, status, filed_on, summary, state, decided_on, dispositif)
       VALUES (?, ?, ?, 'DLR5L17N1', '', 'deputy', 1, 'LFI_NFP', 'Article 3', 'Rejeté', '2025-03-10', ?, 'DI', '2025-03-12', ?)`,
  );
  const counts = JSON.stringify({ _total: { pour: 10, contre: 40, abstention: 2 }, LFI_NFP: { pour: 10, contre: 1, abstention: 1, members: 12 }, RN: { pour: 0, contre: 39, abstention: 1, members: 40 } });
  for (let index = 0; index < 300; index++) {
    const number = 5000 + index;
    vote.run(1000 + index, `VTH${index}`, number, `l'amendement n° ${number} de M. Alice 0 à l'article 3 de la proposition de loi relative au droit à l'aide à mourir`, JSON.stringify({ LFI_NFP: "contre", RN: "contre" }), counts);
    amendment.run(2000 + index, `AMH${index}`, String(number), "Exposé. ".repeat(80), "Après le mot : « x », insérer les mots : « y ». ".repeat(40));
  }
  db.close();
  const { request } = await startTestApp({ analyticsPath: copy });
  const html = await (await request("/texte/DLR5L17N1")).text();
  assert.ok(html.length < 500_000, `${html.length} characters`);
  // A reading of more than 150 votes keeps each author's summary and leaves the proposed change to the vote page.
  assert.match(html, /<b>Selon son auteur :<\/b>/);
  assert.doesNotMatch(html, /<b>Modification proposée :<\/b>/);
});

test("each vote of the text page can be linked to", async () => {
  const { html } = await page("DLR5L17N1");
  assert.match(html, /<li class="vrow vrow--d" id="v-104">/);
});
