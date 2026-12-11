import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DEBATE_METHOD_VERSION, debateScores, isBudgetText, percentileRanks } from "../src/debate.ts";

test("a percentile rank goes from 0 (the least) to 1 (the most), ties sharing their mean rank", () => {
  assert.deepEqual(percentileRanks([10, 30, 20]), [0, 1, 0.5]);
  // 0 and 0 share ranks 0 and 1/3; 5 and 5 share 2/3 and 1.
  assert.deepEqual(percentileRanks([0, 5, 0, 5]), [1 / 6, 5 / 6, 1 / 6, 5 / 6]);
  assert.deepEqual(percentileRanks([7, 7, 7]), [0.5, 0.5, 0.5]);
  assert.deepEqual(percentileRanks([4]), [0.5]);
  assert.deepEqual(percentileRanks([]), []);
});

test("the debate gauge is the mean of the three percentile ranks, from 0 to 100", () => {
  const scores = debateScores([
    { tid: 1, days: 12, speeches: 9000, votes: 400 }, // the finance bill: the most on all three
    { tid: 2, days: 3, speeches: 300, votes: 20 },
    { tid: 3, days: 1, speeches: 40, votes: 0 }, // no public vote
    { tid: 4, days: 1, speeches: 60, votes: 0 }, // no public vote
    { tid: 5, days: 0, speeches: 0, votes: 0 }, // never debated in the chamber
  ]);
  // Ranks among the four texts debated in the chamber.
  assert.equal(scores.get(1), 100);
  // days 2/3, speeches 2/3, votes 2/3.
  assert.equal(scores.get(2), 67);
  // days 1/6, speeches 0, votes 1/6: (1/6 + 0 + 1/6) / 3 = 11.1.
  assert.equal(scores.get(3), 11);
  // days 1/6, speeches 1/3, votes 1/6: 2/9 = 22.2.
  assert.equal(scores.get(4), 22);
  // No gauge at 0: « Pas encore débattu en séance ».
  assert.equal(scores.get(5), null);
  // The budget does not squash the rest: a text second on everything reads 67, not 3 %.
  assert.ok((scores.get(2) || 0) > 50);
});

test("the budget is the finance and social security financing bills, by procedure or title", () => {
  const budget = (title: string, procedure = "") => isBudgetText({ title, procedure });
  assert.equal(budget("Projet de loi de finances pour 2027"), true);
  assert.equal(budget("PROJET DE LOI DE FINANCES POUR 2027"), true);
  assert.equal(budget("Projet de loi de finances rectificative pour 2026"), true);
  assert.equal(budget("Projet de loi de finances de fin de gestion pour 2025"), true);
  assert.equal(budget("Projet de loi de financement de la sécurité sociale pour 2027"), true);
  assert.equal(budget("Projet de loi relatif aux résultats de la gestion et portant approbation des comptes de l'année 2025"), true);
  assert.equal(budget("Budget de l'État", "Projet de loi de finances de l'année"), true);
  assert.equal(budget("Proposition de loi visant à améliorer le financement des communes"), false);
  assert.equal(budget("Proposition de loi relative au droit à l'aide à mourir", "Proposition de loi ordinaire"), false);
});

test("the Méthode page gives the debate formula, its limits and its version", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const method = readFileSync(path.join(root, "dashboard", "methode.html"), "utf8");
  const start = method.indexOf('id="debattu"');
  assert.ok(start > 0, "methode.html has a #debattu item");
  const section = method.slice(start, method.indexOf("</li>", start));
  assert.match(section, new RegExp(`version ${DEBATE_METHOD_VERSION}\\b`));
  assert.match(section, /rang\s+centile/);
  assert.match(section, /jours\s+de\s+séance/);
  assert.match(section, /scrutins\s+publics/);
  assert.match(section, /Pas encore\s+débattu\s+en\s+séance/);
  assert.match(section, /exclure\s+le\s+budget/i);
  assert.match(section, /importance/);
  assert.match(readFileSync(path.join(root, "dashboard", "app.js"), "utf8"), /(\/methode|\$\{METHOD_URL\})#debattu/);
});
