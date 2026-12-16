import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { VotePage } from "../src/analytics.ts";
import { openAnalytics } from "../src/analytics.ts";
import { loadDashboardData } from "../src/data.ts";
import { amendmentNumber, amendmentTarget, authorSummary } from "../src/fiche-parts.ts";
import { renderVotePage } from "../src/vote-page.ts";
import { copyFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { AMENDMENT_7_DISPOSITIF, AMENDMENT_7_SUMMARY } from "./analytics-fixture.ts";
import { analyticsFixturePath, assertSemantic, startTestApp } from "./helpers.ts";

// Roadmap R16 « Scrutins en clair »: what a voted amendment proposed, in its
// author's words, with the article it aims at and its outcome.

const BUNDLE = loadDashboardData(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "dashboard-data.json"));
const AMENDMENT_URL = "https://www.assemblee-nationale.fr/dyn/17/amendements/AMANR5L17PO838901B0001P0D1N000007";
const unescape = (html: string) => html.replaceAll("&#39;", "'").replaceAll("&quot;", '"');

test("the number of the voted amendment is read from the official title", () => {
  assert.equal(amendmentNumber("l'amendement n° 4 de M. Tivoli à l'article premier de la proposition de loi visant à (première lecture)."), "4");
  assert.equal(amendmentNumber("l'amendement de suppression n° 828 de M. Tanguy et l'amendement identique suivant à l'article 2 du projet de loi"), "828");
  assert.equal(amendmentNumber("l'amendement n° 646 rectifié du Gouvernement après l'article 19 bis du projet de loi"), "646");
  assert.equal(amendmentNumber("le sous-amendement n° 1203 de M. X à l'amendement n° 12 de Mme Y"), "1203");
  assert.equal(amendmentNumber("l'amendemement n° 31 de M. Z à l'article 3"), "31");
  assert.equal(amendmentNumber("l'article 2 de la proposition de loi relative au droit à l'aide à mourir"), "");
  assert.equal(amendmentNumber("l'ensemble de la proposition de loi"), "");
});

test("the article an amendment aims at is said in plain words", () => {
  assert.equal(amendmentTarget("l'amendement n° 4 de M. Tivoli à l'article premier de la proposition de loi"), "Il porte sur l'article premier.");
  assert.equal(amendmentTarget("l'amendement n° 9 de Mme H après l'article 3 bis du projet de loi"), "Il propose d'ajouter un article après l'article 3 bis.");
  assert.equal(amendmentTarget("l'amendement n° 9 de Mme H avant l'article 1er du projet de loi"), "Il propose d'ajouter un article avant l'article 1er.");
  assert.equal(amendmentTarget("l'amendement n° 818 de Mme B de suppression de l'article 5 du projet de loi"), "Il propose de supprimer l'article 5.");
  assert.equal(amendmentTarget("l'amendement de suppression n° 828 de M. T et l'amendement identique suivant à l'article 2 du projet de loi"), "Il propose de supprimer l'article 2.");
  assert.equal(amendmentTarget("l'amendement n° 3439 de Mme C après l'article 15 (examen prioritaire) du projet de loi de finances"), "Il propose d'ajouter un article après l'article 15.");
  assert.equal(amendmentTarget("l'amendement n° 3 de M. D à l'article liminaire du projet de loi de finances"), "Il porte sur l'article liminaire.");
  assert.equal(amendmentTarget("le sous-amendement n° 1203 de M. X à l'amendement n° 12 de Mme Y"), "");
});

test("an author's summary is cut cleanly and never ends mid-sentence without a mark", () => {
  assert.equal(authorSummary("Une phrase. Une autre phrase.", 500), "Une phrase. Une autre phrase.");
  assert.equal(authorSummary("Une première phrase assez longue. Puis une seconde qui déborde de la limite", 40), "Une première phrase assez longue.");
  assert.equal(authorSummary("Un exposé coupé au milieu d'une phrase sans aucun point", 500), "Un exposé coupé au milieu d'une phrase sans aucun point…");
  assert.equal(authorSummary("Cet amendement vise à :", 500), "Cet amendement vise à…");
  assert.equal(authorSummary("motcourt ".repeat(20).trim(), 30), "motcourt motcourt motcourt…");
  assert.equal(authorSummary("", 500), "");
});

test("a vote on an amendment finds the amendment decided that day, not another reading's", () => {
  const analytics = openAnalytics(analyticsFixturePath());
  assert.ok(analytics);
  const page = analytics.votePage(104);
  assert.ok(page);
  assert.deepEqual(page.amendment, {
    url: AMENDMENT_URL,
    target: "Il porte sur l'article 2.",
    summary: AMENDMENT_7_SUMMARY,
    status: "Rejeté",
    dispositif: AMENDMENT_7_DISPOSITIF,
    party: "LFI_NFP",
    moves: [],
  });
  // Scrutin 101, on the whole text, lists 104 the same day, with its amendment.
  const whole = analytics.votePage(101);
  assert.ok(whole);
  assert.equal(whole.amendment, null);
  assert.equal(whole.sameDay[0].number, 104);
  assert.equal(whole.sameDay[0].amendment?.summary, AMENDMENT_7_SUMMARY);
  // No dossier: no amendment to find.
  assert.equal(analytics.votePage(103)?.amendment, null);
});

test("a vote on an article is left as it was, even with an amendment of the same number that day", () => {
  const analytics = openAnalytics(analyticsFixturePath());
  assert.ok(analytics);
  assert.equal(
    analytics.amendmentOfVote({ title: "l'article 2 de la proposition de loi relative au droit à l'aide à mourir", dossier_uid: "DLR5L17N1", date: "2025-03-12" }),
    null,
  );
  assert.equal(
    analytics.amendmentOfVote({ title: "l'amendement n° 2 de M. Alice 0 à l'article 1er de la proposition de loi", dossier_uid: "DLR5L17N1", date: "2025-03-12" })?.status,
    "Rejeté",
  );
  // Decided on another day than the vote: another reading, not shown.
  assert.equal(
    analytics.amendmentOfVote({ title: "l'amendement n° 7 de Mme Alice à l'article 2 de la proposition de loi", dossier_uid: "DLR5L17N1", date: "2025-01-20" }),
    null,
  );
});

test("the vote page says what the amendment proposed, according to its author, with its source", async () => {
  const { request } = await startTestApp();
  const raw = await (await request("/texte/DLR5L17N1/scrutin/104")).text();
  assertSemantic(raw);
  const html = unescape(raw);
  const section = (html.match(/<section class="fsec" aria-labelledby="h-amdt">[\s\S]*?<\/section>/) || [""])[0];
  assert.ok(section, "amendment section");
  assert.match(section, /<h2 class="h2" id="h-amdt">Ce que proposait l'amendement<\/h2>/);
  assert.match(section, /Il porte sur l'article 2\./);
  assert.ok(section.includes(`Selon son auteur :</p><blockquote>${AMENDMENT_7_SUMMARY}</blockquote>`), "summary attributed to its author");
  assert.match(section, /Sort de l'amendement : rejeté\./);
  assert.ok(section.includes(`href="${AMENDMENT_URL}"`), "link to the amendment");
  // No opinion of the committee or the Government in the source: nothing is said about them.
  assert.doesNotMatch(section, /avis|non connu|inconnu/i);
  assert.ok(html.includes(`<a href="${AMENDMENT_URL}" target="_blank" rel="noopener">amendement</a>`), "listed in the sources");
  const markdown = (await (await request("/texte/DLR5L17N1/scrutin/104.md")).text()).replaceAll("\\", "");
  assert.match(markdown, /## Ce que proposait l'amendement/);
  assert.ok(markdown.includes(`Selon son auteur : « ${AMENDMENT_7_SUMMARY} »`), "Markdown");
});

test("the list of the day's other votes gives each amendment's summary, shortened", async () => {
  const { request } = await startTestApp();
  const html = unescape(await (await request("/texte/DLR5L17N1/scrutin/101")).text());
  assert.doesNotMatch(html, /id="h-amdt"/);
  const row = (html.match(/<li class="vrow">[\s\S]*?<\/li>/) || [""])[0];
  assert.match(row, /href="\/texte\/DLR5L17N1\/scrutin\/104"/);
  assert.match(row, /<p class="vrow__x">Selon son auteur : « Cet amendement prévoit un délai de réflexion de quinze jours entre la demande et sa confirmation\. »<\/p>/);
});

test("an amendment with no summary shows its article and link, and no author's words", () => {
  const analytics = openAnalytics(analyticsFixturePath());
  assert.ok(analytics);
  const page = structuredClone(analytics.votePage(104)) as VotePage;
  assert.ok(page.amendment);
  page.amendment.summary = "";
  page.amendment.status = "";
  const html = unescape(renderVotePage(page, BUNDLE));
  assert.match(html, /id="h-amdt"/);
  assert.match(html, /Il porte sur l'article 2\./);
  assert.doesNotMatch(html, /Selon son auteur/);
  assert.doesNotMatch(html, /Sort de l'amendement/);
  assert.ok(html.includes(`href="${AMENDMENT_URL}"`));
});

test("the vote API gives the amendment to the Votes tab card", async () => {
  const { request } = await startTestApp();
  const vote = await (await request("/api/vote/104")).json();
  assert.equal(vote.amendment.summary, AMENDMENT_7_SUMMARY);
  assert.equal(vote.amendment.url, AMENDMENT_URL);
  assert.equal((await (await request("/api/vote/101")).json()).amendment, null);
});

function fixtureCopy(edit: (db: DatabaseSync) => void): string {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "amdt-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  edit(db);
  db.close();
  return copy;
}

test("the author's group is the one of the day of the vote, else the one of the filing day", () => {
  const atVote = openAnalytics(fixtureCopy((db) => {
    db.exec("UPDATE amendments SET party = 'GROUPE_DEPOT' WHERE aid = 8");
    db.exec("UPDATE vote_positions SET party = 'RN' WHERE vid = (SELECT vid FROM votes WHERE number = 104) AND pid = 1");
  }));
  assert.equal(atVote?.votePage(104)?.amendment?.party, "RN");
  const filed = openAnalytics(fixtureCopy((db) => {
    db.exec("UPDATE amendments SET party = 'GROUPE_DEPOT' WHERE aid = 8");
    db.exec("DELETE FROM vote_positions WHERE vid = (SELECT vid FROM votes WHERE number = 104) AND pid = 1");
  }));
  assert.equal(filed?.votePage(104)?.amendment?.party, "GROUPE_DEPOT");
  const government = openAnalytics(fixtureCopy((db) => {
    db.exec("UPDATE amendments SET author_kind = 'government', pid = NULL, party = '' WHERE aid = 8");
  }));
  assert.equal(government?.votePage(104)?.amendment?.party, "");
});

test("a database built before the dispositif column reads without it", () => {
  const old = openAnalytics(fixtureCopy((db) => db.exec("ALTER TABLE amendments DROP COLUMN dispositif")));
  const amendment = old?.votePage(104)?.amendment;
  assert.ok(amendment);
  assert.equal(amendment.dispositif, "");
  assert.equal(amendment.summary, AMENDMENT_7_SUMMARY);
});

test("a budget amendment gives its credit moves instead of its dispositif", () => {
  const analytics = openAnalytics(fixtureCopy((db) => db.exec("UPDATE amendments SET dispositif = 'tableau' WHERE aid = 1")));
  assert.ok(analytics);
  const amendment = analytics.amendmentOfVote({
    vid: 0, title: "l'amendement n° 1001 de M. Alice 0 à l'article 49 du projet de loi de finances", dossier_uid: "DLR5L17N10", date: "2025-11-10",
  });
  if (amendment) {
    assert.equal(amendment.dispositif, "");
    assert.deepEqual(amendment.moves, [
      { programme: "Paysages, eau et biodiversité", cp: -300_000 },
      { programme: "Prévention des risques", cp: 500_000 },
      { programme: "Expertise, information géographique et météorologie", cp: -200_000 },
    ]);
  } else {
    assert.fail("amendment 1001 not found");
  }
});

test("each vote of a text page carries its amendment and each group's position", () => {
  const analytics = openAnalytics(analyticsFixturePath());
  assert.ok(analytics);
  const page = analytics.dossier("DLR5L17N1", { showUnreviewed: true });
  assert.ok(page);
  const votes = page.readings.flatMap((reading) => reading.votes);
  const amended = votes.find((vote) => vote.number === 104);
  assert.equal(amended?.amendment?.dispositif, AMENDMENT_7_DISPOSITIF);
  assert.ok(amended?.groups.length);
  assert.ok(amended?.groups.every((group) => ["pour", "contre", "abstention", "aucun", ""].includes(group.position)));
  const whole = votes.find((vote) => vote.number === 101);
  assert.equal(whole?.amendment, null);
  assert.ok(whole?.groups.some((group) => group.party === "RN" && group.position === "contre"));
});

test("the author's group is named after the author, on both pages and in Markdown", async () => {
  const { request } = await startTestApp();
  const abbr = '(<abbr title="La France insoumise - Nouveau Front populaire">LFI-NFP</abbr>)';
  const vote = unescape(await (await request("/texte/DLR5L17N1/scrutin/101")).text());
  const row = (vote.match(/<li class="vrow">[\s\S]*?<\/li>/) || [""])[0];
  assert.ok(row.includes(abbr), "same-day list");
  const amendment = unescape(await (await request("/texte/DLR5L17N1/scrutin/104")).text());
  const section = (amendment.match(/<section class="fsec" aria-labelledby="h-amdt">[\s\S]*?<\/section>/) || [""])[0];
  assert.ok(section.includes(abbr), "amendment section");
  const text = unescape(await (await request("/texte/DLR5L17N1")).text());
  assert.ok(text.includes(abbr), "text page");
  const markdown = (await (await request("/texte/DLR5L17N1/scrutin/101.md")).text()).replaceAll("\\", "");
  assert.match(markdown, /\(LFI-NFP\)/);
});
