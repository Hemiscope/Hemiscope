import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Analytics } from "../src/analytics.ts";
import { courtCitationsPublished } from "../src/budget-data.ts";
import { ALICES, BOB, BUDGET_SLUGS, PLF_DOSSIER } from "./analytics-fixture.ts";
import { analyticsFixturePath } from "./helpers.ts";

const analytics = new Analytics(analyticsFixturePath(), { courtRecommendationsPublished: true, courtCitationsPublished: true });

// A copy of the fixture the test may change before opening it.
function modified(
  change: (db: DatabaseSync) => void,
  options: { courtRecommendationsPublished?: boolean; courtCitationsPublished?: boolean } = { courtCitationsPublished: true },
): Analytics {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "budget-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  change(db);
  db.close();
  return new Analytics(copy, options);
}

test("budget shares sum to exactly 1000", () => {
  const shares = analytics.budgetShares();
  assert.ok(shares);
  assert.equal(shares.items.reduce((sum, item) => sum + item.per1000, 0), 1000);
  // 571.43, 285.71 and 142.86: the largest remainders (.86 then .71) take the two missing euros.
  assert.deepEqual(shares.items.map((item) => [item.slug, item.per1000]), [
    [BUDGET_SLUGS.ecologie, 571],
    [BUDGET_SLUGS.justice, 286],
    [BUDGET_SLUGS.culture, 143],
  ]);
  assert.equal(shares.items[0].plain, "la transition écologique");
});

test("budget shares use voted credits when they exist", () => {
  const shares = analytics.budgetShares();
  assert.ok(shares);
  assert.equal(shares.year, 2026);
  assert.equal(shares.stage, "lfi");
  assert.equal(shares.totalCp, 35e9);
  assert.equal(shares.sourceUrl, "https://www.budget.gouv.fr/lfi-2026");
  const proposed = modified((db) => db.exec("DELETE FROM mission_credits WHERE stage = 'lfi'")).budgetShares();
  assert.ok(proposed);
  assert.equal(proposed.stage, "plf");
  assert.equal(proposed.totalCp, 35e9);
  assert.equal(proposed.sourceUrl, "https://www.budget.gouv.fr/plf-2026");
  assert.equal(proposed.items.reduce((sum, item) => sum + item.per1000, 0), 1000);
});

test("budget shares leave out annex budgets and special accounts", () => {
  const shares = analytics.budgetShares();
  assert.ok(shares);
  assert.ok(!shares.items.some((item) => item.slug === BUDGET_SLUGS.special));
  assert.equal(shares.items.length, 3);
});

test("a database without the budget tables returns nothing", () => {
  const old = modified((db) => {
    for (const table of ["missions", "mission_charges", "mission_credits", "mission_indicators", "court_notes", "court_recommendations", "court_citations"]) {
      db.exec(`DROP TABLE ${table}`);
    }
    db.exec("DROP INDEX amendments_mission_slug");
    db.exec("ALTER TABLE amendments DROP COLUMN mission_slug");
  });
  assert.equal(old.budgetShares(), null);
  assert.deepEqual(old.missions(), []);
  assert.equal(old.missionPage(BUDGET_SLUGS.ecologie), null);
  assert.deepEqual(old.courtMentionsOfDeputy(BOB), { total: 0, items: [] });
  // Amendments are still read: only their citations are counted, from the summaries themselves.
  assert.deepEqual(old.courtMentionsOfDossier(PLF_DOSSIER), { total: 0, items: [], amendments: 3 });
});

test("public money: the latest year with revenue, shares of 1,000 that add up", () => {
  const money = analytics.publicMoney();
  assert.ok(money);
  assert.equal(money.year, 2025);
  assert.equal(money.spending, 1_714_100_000_000);
  assert.equal(money.spendingUrl, "https://www.insee.fr/fr/statistiques/8988847");
  assert.equal(money.revenueUrl, "https://www.insee.fr/fr/statistiques/8988845");
  assert.deepEqual(money.revenue.map((row) => row.kind), ["taxes", "contributions", "sales", "property", "transfers", "borrowing"]);
  assert.equal(money.revenue.reduce((sum, row) => sum + row.per1000, 0), 1000);
  assert.equal(money.revenue.find((row) => row.kind === "borrowing")?.per1000, 89);
  assert.equal(money.revenue.find((row) => row.kind === "taxes")?.per1000, 511);
  assert.equal(money.functions.reduce((sum, row) => sum + row.per1000, 0), 1000);
  // Largest first, never the total.
  assert.deepEqual(money.functions.slice(0, 3).map((row) => row.code), ["10", "07", "01"]);
  const social = money.functions[0];
  assert.equal(social.per1000, 417);
  // Groups in code order (10.10 after 10.2), with who spends the function.
  assert.deepEqual(social.groups.map((group) => group.code), ["10.1", "10.2", "10.10"]);
  assert.deepEqual(social.sectors.map((row) => row.sector), ["central", "local", "social_security"]);
  assert.deepEqual(money.functions.find((row) => row.code === "01")?.groups, [
    { code: "01.7", label: "Opérations concernant la dette publique", amount: 65_100_000_000 },
  ]);
  assert.deepEqual(money.taxes.map((row) => row.label), [
    "Taxe sur la valeur ajoutée (TVA)", "Contribution sociale généralisée (CSG)", "Impôt sur le revenu des personnes physiques (IRPP)",
  ]);
});

test("public money: nothing without the tables or without a year of revenue", () => {
  assert.equal(modified((db) => db.exec("DROP TABLE public_revenue")).publicMoney(), null);
  assert.equal(modified((db) => db.exec("DELETE FROM public_revenue")).publicMoney(), null);
});

test("mission page groups amendments by budget then group", () => {
  const page = analytics.missionPage(BUDGET_SLUGS.ecologie);
  assert.ok(page);
  assert.equal(page.code, "MEC");
  assert.equal(page.label, "Écologie, développement et mobilité durables");
  assert.deepEqual(page.purpose, { text: "Cette mission finance la transition écologique.", year: 2026 });
  assert.equal(page.budgets.length, 1);
  const budget = page.budgets[0];
  assert.equal(budget.dossierUid, PLF_DOSSIER);
  assert.equal(budget.title, "Projet de loi de finances pour 2026");
  assert.equal(budget.year, 2026);
  assert.deepEqual(budget.byGroup, [
    { party: "LFI_NFP", filed: 2, adopted: 1 },
    { party: "RN", filed: 1, adopted: 0 },
  ]);
  assert.deepEqual(page.credits.map((row) => [row.year, row.stage, row.cp]), [
    [2026, "plf", 21e9],
    [2026, "lfi", 20e9],
    [2025, "plf", 18e9],
    [2025, "executed", 17.5e9],
  ]);
  assert.deepEqual(page.charges, [{ year: 2025, amount: 30e9 }, { year: 2024, amount: 28e9 }]);
});

test("identical amendments are shown once with all their authors", () => {
  const page = analytics.missionPage(BUDGET_SLUGS.ecologie);
  assert.ok(page);
  const { amendments } = page.budgets[0];
  assert.equal(amendments.length, 2);
  // The most recent first: 1003 (3 November) before the identical pair (2 November), shown by its first filing.
  assert.deepEqual(amendments.map((amendment) => amendment.number), ["1003", "1001"]);
  const identical = amendments[1];
  assert.equal(identical.url, "https://www.assemblee-nationale.fr/dyn/17/amendements/AMANR5L17PO1N001");
  assert.equal(identical.creditsMoved, 500_000);
  // Payment credits taken (negative) and given (positive), largest first; a programme with no payment credit is left out.
  assert.deepEqual(identical.moves, [
    { label: "Prévention des risques", cp: 500_000 },
    { label: "Paysages, eau et biodiversité", cp: -300_000 },
    { label: "Expertise, information géographique et météorologie", cp: -200_000 },
  ]);
  assert.deepEqual(amendments[0].moves, []);
  assert.deepEqual(identical.authors, [
    { name: "M. Alice 0", party: "LFI_NFP" },
    { name: "M. Alice 1", party: "LFI_NFP" },
    { name: "M. Alice 2", party: "LFI_NFP" },
  ]);
});

test("byGroup counts every filing", () => {
  const page = analytics.missionPage(BUDGET_SLUGS.ecologie);
  assert.ok(page);
  const lfi = page.budgets[0].byGroup.find((row) => row.party === "LFI_NFP");
  assert.equal(lfi?.filed, 2, "two filings of the same amendment count twice, though it is shown once");
  assert.equal(page.budgets[0].amendments.length, 2);
});

test("non état B amendment is not on the mission page", () => {
  const page = analytics.missionPage(BUDGET_SLUGS.ecologie);
  assert.ok(page);
  const numbers = page.budgets.flatMap((budget) => budget.amendments.map((amendment) => amendment.number));
  assert.ok(!numbers.includes("1005"));
  assert.ok(numbers.includes("1003"), "ETAT B without accent counts");
  assert.equal(analytics.missions().find((row) => row.slug === BUDGET_SLUGS.ecologie)?.amendments, 3);
});

test("indicators keep the official status, with a missing result left empty", () => {
  const page = analytics.missionPage(BUDGET_SLUGS.ecologie);
  assert.ok(page);
  assert.deepEqual(page.indicators.map((row) => row.year), [2025, 2024]);
  assert.deepEqual(page.indicators[0].counts, { reached: 1, improved: 1, not_improved: 1, missing: 1 });
  const unmeasured = page.indicators[0].items.find((item) => item.indicator === "Logements rénovés");
  assert.deepEqual(
    { actual: unmeasured?.actual, status: unmeasured?.status, subIndicator: unmeasured?.subIndicator, target: unmeasured?.target },
    { actual: null, status: "improved", subIndicator: "dont aidés", target: 200 },
  );
});

test("unknown slug returns null", () => {
  assert.equal(analytics.missionPage("n-existe-pas"), null);
});

test("mission with notes only is indexable, with nothing is not", () => {
  assert.equal(analytics.missionPage(BUDGET_SLUGS.culture)?.indexable, true);
  assert.equal(analytics.missionPage(BUDGET_SLUGS.ecologie)?.indexable, true);
  const empty = analytics.missionPage(BUDGET_SLUGS.special);
  assert.ok(empty);
  assert.equal(empty.indexable, false);
  assert.deepEqual(empty.notes, []);
  assert.deepEqual(empty.budgets, []);
  assert.equal(empty.purpose, null);
});

test("a general-budget mission with no amendment and no note is indexable, a special account with nothing is not", () => {
  const bare = modified((db) => db.exec("DELETE FROM court_notes WHERE mission_slug = 'culture'"));
  const culture = bare.missionPage(BUDGET_SLUGS.culture);
  assert.deepEqual([culture?.notes, culture?.budgets], [[], []]);
  assert.equal(culture?.indexable, true);
  assert.equal(bare.missionPage(BUDGET_SLUGS.special)?.indexable, false);
});

test("an amendment author who never spoke is not shown as the Government", () => {
  const page = modified((db) =>
    db.exec(`INSERT INTO amendments (aid, uid, number, dossier_uid, text_ref, author_kind, pid, party, article, status, filed_on, summary, state,
      mission, mission_code, credits_moved, mission_slug) VALUES (90, 'AMANR5L17PO1N090', '1090', '${PLF_DOSSIER}', '', 'deputy', NULL, '', 'ÉTAT B',
      'Rejeté', '2025-11-06', 'Un député muet.', 'DI', 'Écologie', 'EC', 0, '${BUDGET_SLUGS.ecologie}'),
      (91, 'AMANR5L17PO1N091', '1091', '${PLF_DOSSIER}', '', 'government', NULL, '', 'ÉTAT B',
      'Adopté', '2025-11-06', 'Le Gouvernement.', 'DI', 'Écologie', 'EC', 0, '${BUDGET_SLUGS.ecologie}'),
      (92, 'AMANR5L17PO1N092', '1092', '${PLF_DOSSIER}', '', 'committee', NULL, '', 'ÉTAT B',
      'Adopté', '2025-11-06', 'La commission.', 'DI', 'Écologie', 'EC', 0, '${BUDGET_SLUGS.ecologie}')`),
  ).missionPage(BUDGET_SLUGS.ecologie);
  const authorOf = (summary: string) => page?.budgets[0].amendments.find((a) => a.summary === summary)?.authors[0].name;
  assert.equal(authorOf("Un député muet."), "Député·e");
  assert.equal(authorOf("Le Gouvernement."), "Gouvernement");
  assert.equal(authorOf("La commission."), "Commission");
});

test("missions are listed alphabetically, accents folded", () => {
  const renamed = modified((db) => {
    db.exec("UPDATE missions SET label = 'Défense' WHERE code = 'MJU'");
    db.exec("UPDATE missions SET label = 'Enseignement scolaire' WHERE code = 'MCU'");
  });
  assert.deepEqual(renamed.missions().map((row) => row.label), ["Défense", "Écologie, développement et mobilité durables", "Enseignement scolaire"]);
});

test("equal credits share 1000 as 334, 333, 333 in code order, and a zero credit is left out", () => {
  const equal = modified((db) => db.exec("UPDATE mission_credits SET cp = 3000000000 WHERE stage = 'lfi' AND year = 2026 AND code IN ('MEC', 'MJU', 'MCU')"));
  assert.deepEqual(equal.budgetShares()?.items.map((item) => [item.slug, item.per1000]), [
    [BUDGET_SLUGS.culture, 334],
    [BUDGET_SLUGS.ecologie, 333],
    [BUDGET_SLUGS.justice, 333],
  ]);
  const zero = modified((db) => db.exec("UPDATE mission_credits SET cp = 0 WHERE stage = 'lfi' AND year = 2026 AND code = 'MCU'")).budgetShares();
  assert.deepEqual(zero?.items.map((item) => item.slug), [BUDGET_SLUGS.ecologie, BUDGET_SLUGS.justice]);
  assert.equal(zero?.items.reduce((sum, item) => sum + item.per1000, 0), 1000);
});

test("notes come newest first with their recommendations word for word", () => {
  const page = analytics.missionPage(BUDGET_SLUGS.ecologie);
  assert.ok(page);
  assert.deepEqual(page.notes.map((note) => [note.exercise, note.publishedOn]), [[2024, "2025-04-15"], [2023, "2024-04-12"]]);
  assert.equal(page.notes[0].pdfUrl, "https://www.ccomptes.fr/sites/default/files/mec-2024.pdf");
  assert.deepEqual(page.notes[0].recommendations, [
    {
      number: 1,
      text: "Réduire le nombre de dispositifs d'aide (ministère de la transition écologique, réitérée).",
      page: 12,
      status: "réitérée",
      addressee: "ministère de la transition écologique",
    },
    { number: 2, text: "Publier chaque année le coût des dépenses fiscales rattachées à la mission.", page: 14, status: null, addressee: null },
  ]);
  assert.deepEqual(page.notes[1].recommendations, []);
});

test("recommendations stay hidden until the method page publishes its precision", () => {
  const hidden = new Analytics(analyticsFixturePath(), { courtRecommendationsPublished: false }).missionPage(BUDGET_SLUGS.ecologie);
  assert.ok(hidden);
  assert.equal(hidden.notes.length, 2, "the notes themselves stay");
  assert.ok(hidden.notes.every((note) => note.recommendations.length === 0));
  assert.equal(hidden.notes[0].title, "Analyse de l'exécution budgétaire 2024. Écologie");
  assert.equal(analytics.missionPage(BUDGET_SLUGS.ecologie)?.notes[0].recommendations.length, 2);
});

test("court mentions of a dossier come from its speeches and its amendments", () => {
  const mentions = analytics.courtMentionsOfDossier(PLF_DOSSIER);
  assert.equal(mentions.total, 2);
  assert.equal(mentions.amendments, 3, "two filings of the identical amendment and one naming a regional chamber; the European court is not counted");
  assert.deepEqual(
    mentions.items.map((item) => [item.date, item.author, item.party, item.body]),
    [
      ["2025-02-05", "Mme Carla", "GOUV", "crtc"],
      ["2025-02-04", "M. Bob", "RN", "cour"],
    ],
  );
  assert.equal(mentions.items[1].quote, "La Cour des comptes l'a écrit : ces crédits ne sont pas tenus.");
  assert.equal(mentions.items[1].url, "https://www.assemblee-nationale.fr/dyn/17/comptes-rendus/seance/CRSANR5L17S2025O1N117#9017");
  assert.equal(analytics.courtMentionsOfDossier(PLF_DOSSIER, 1).items.length, 1);
  assert.equal(analytics.courtMentionsOfDossier(PLF_DOSSIER, 1).total, 2);
  assert.deepEqual(analytics.courtMentionsOfDossier("DLR5L17N1"), { total: 0, items: [], amendments: 0 });
});

test("court mentions of a deputy are their own sentences, newest first", () => {
  const mentions = analytics.courtMentionsOfDeputy(BOB);
  assert.equal(mentions.total, 3);
  assert.deepEqual(mentions.items.map((item) => item.date), ["2025-06-02", "2025-06-02", "2025-02-04"]);
  assert.deepEqual(mentions.items.map((item) => item.quote.slice(0, 12)), ["Je cite la C", "Et encore la", "La Cour des "]);
  assert.deepEqual(analytics.courtMentionsOfDeputy(ALICES[0]), { total: 0, items: [] });
  assert.deepEqual(analytics.courtMentionsOfDeputy("inconnu"), { total: 0, items: [] });
});

test("missions list is in official order, not by count", () => {
  const list = analytics.missions();
  assert.deepEqual(list.map((row) => row.slug), [BUDGET_SLUGS.culture, BUDGET_SLUGS.ecologie, BUDGET_SLUGS.justice]);
  assert.deepEqual(list.map((row) => [row.amendments, row.notes]), [[0, 1], [3, 2], [1, 0]]);
  assert.ok(list[1].amendments > list[0].amendments, "the most amended mission is not first");
});

test("court citations stay hidden until the method page publishes their precision", () => {
  assert.equal(courtCitationsPublished({}), false);
  assert.equal(courtCitationsPublished({ COURT_CITATIONS_PUBLISHED: "0" }), false);
  assert.equal(courtCitationsPublished({ COURT_CITATIONS_PUBLISHED: "true" }), false);
  assert.equal(courtCitationsPublished({ COURT_CITATIONS_PUBLISHED: "1" }), true);
  const hidden = new Analytics(analyticsFixturePath(), { courtCitationsPublished: false });
  assert.deepEqual(hidden.courtMentionsOfDossier(PLF_DOSSIER), { total: 0, items: [], amendments: 0 });
  assert.deepEqual(hidden.courtMentionsOfDeputy(BOB), { total: 0, items: [] });
  // The mission of an amendment is the Assemblée's own field: it stays shown.
  assert.equal(hidden.missionPage(BUDGET_SLUGS.ecologie)?.budgets[0].amendments.length, 2);
  // Shown when the switch is on.
  assert.equal(analytics.courtMentionsOfDossier(PLF_DOSSIER).total, 2);
  assert.equal(analytics.courtMentionsOfDeputy(BOB).total, 3);
});

test("two amendments with the same exposé but different amounts are both shown", () => {
  const page = modified((db) => db.exec("UPDATE amendments SET credits_moved = 300000 WHERE aid = 2")).missionPage(BUDGET_SLUGS.ecologie);
  // A database built before programme moves were stored still shows the amendments, without moves.
  const older = modified((db) => db.exec("DROP TABLE amendment_programmes")).missionPage(BUDGET_SLUGS.ecologie);
  assert.ok(older?.budgets[0].amendments.every((amendment) => amendment.moves.length === 0));
  assert.ok(page);
  const numbers = page.budgets[0].amendments.map((amendment) => amendment.number).sort();
  assert.deepEqual(numbers, ["1001", "1002", "1003"]);
  assert.equal(page.budgets[0].amendments.find((amendment) => amendment.number === "1002")?.creditsMoved, 300_000);
});

test("a mission page shows the 50 most recent amendments of a budget, its counts stay complete", () => {
  const page = modified((db) => {
    const insert = db.prepare(
      `INSERT INTO amendments (aid, uid, number, dossier_uid, text_ref, author_kind, pid, party, article, status, filed_on, summary, state,
         mission, mission_code, credits_moved, mission_slug) VALUES (?, ?, ?, ?, '', 'deputy', 13, 'RN', 'ÉTAT B', 'Rejeté', ?, ?, 'DI', 'Écologie', 'EC', 1000, ?)`,
    );
    for (let index = 0; index < 60; index += 1) {
      const aid = 100 + index;
      // Two per day from 10 to 9 December... then back in time: filing date then number decide.
      const day = String(30 - Math.floor(index / 2)).padStart(2, "0");
      insert.run(aid, `AMANR5L17PO1N${aid}`, String(2000 + index), PLF_DOSSIER, `2025-10-${day}`, `Exposé distinct ${index}.`, BUDGET_SLUGS.ecologie);
    }
  }).missionPage(BUDGET_SLUGS.ecologie);
  assert.ok(page);
  const budget = page.budgets[0];
  assert.equal(budget.amendments.length, 50);
  assert.equal(budget.hidden, 12, "62 distinct amendments, 50 shown");
  assert.deepEqual(budget.amendments.slice(0, 4).map((amendment) => amendment.number), ["1003", "1001", "2001", "2000"]);
  assert.equal(budget.dossierUrl, "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n10");
  // Per-group counts count every filing, shown or not.
  assert.deepEqual(budget.byGroup, [
    { party: "LFI_NFP", filed: 2, adopted: 1 },
    { party: "RN", filed: 61, adopted: 0 },
  ]);
  assert.equal(analytics.missionPage(BUDGET_SLUGS.ecologie)?.budgets[0].hidden, 0);
});

test("court reports: the latest of each report on the State budget, newest first, mission notes left out", () => {
  const withReports = modified((db) =>
    db.exec(`INSERT INTO court_notes VALUES
      ('certification-2024', 'Certification des comptes de l''État - Exercice 2024', 'certification', 2024, '2025-04-11', '',
        'https://www.ccomptes.fr/fr/publications/certification-2024', 'https://www.ccomptes.fr/sites/default/files/certification-2024.pdf'),
      ('report-etat-2023', 'Le budget de l''État en 2023', 'budget_etat', 2023, '2024-04-10', '', NULL, NULL),
      ('finances_publiques-2025', 'La situation et les perspectives des finances publiques', 'finances_publiques', 2025, '2025-07-02', '',
        'https://www.ccomptes.fr/fr/publications/spfp-2025', 'https://www.ccomptes.fr/sites/default/files/spfp-2025.pdf'),
      ('neb-orphan', 'Note sans mission', 'note_execution', 2024, '2025-04-15', '', NULL, NULL)`),
  );
  assert.deepEqual(withReports.courtReports(), [
    {
      title: "La situation et les perspectives des finances publiques", kind: "finances_publiques", exercise: 2025, publishedOn: "2025-07-02",
      pageUrl: "https://www.ccomptes.fr/fr/publications/spfp-2025", pdfUrl: "https://www.ccomptes.fr/sites/default/files/spfp-2025.pdf",
    },
    {
      title: "Certification des comptes de l'État - Exercice 2024", kind: "certification", exercise: 2024, publishedOn: "2025-04-11",
      pageUrl: "https://www.ccomptes.fr/fr/publications/certification-2024", pdfUrl: "https://www.ccomptes.fr/sites/default/files/certification-2024.pdf",
    },
    { title: "Le budget de l'État en 2024", kind: "budget_etat", exercise: 2024, publishedOn: "2025-04-10", pageUrl: "", pdfUrl: "" },
  ]);
  assert.deepEqual(modified((db) => db.exec("DROP TABLE court_recommendations; DROP TABLE court_notes")).courtReports(), []);
});
