import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Analytics } from "../src/analytics.ts";
import { GLOSSARY, termButton, termOf } from "../src/glossary.ts";
import { buildAnalyticsFixture } from "./analytics-fixture.ts";

test("every glossary term has a short definition and an official source", () => {
  const ids = GLOSSARY.map((term) => term.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ["49-3", "motion-de-censure", "majorite-absolue", "suffrages-exprimes", "navette", "cmp", "nouvelle-lecture", "lecture-definitive", "procedure-acceleree", "conseil-constitutionnel", "promulgation", "amendement"]) {
    assert.ok(ids.includes(id), id);
  }
  for (const term of GLOSSARY) {
    assert.match(term.id, /^[a-z0-9-]+$/);
    assert.ok(term.label);
    const sentences = term.definition.split(/(?<=\.)\s+/).filter(Boolean);
    assert.ok(sentences.length >= 1 && sentences.length <= 3, `${term.id}: ${sentences.length} sentences`);
    assert.match(term.source, /^https:\/\/www\.assemblee-nationale\.fr\//);
  }
  assert.throws(() => termOf("nope"));
});

test("a term is a button that opens its card", () => {
  const html = termButton("cmp", "CMP", "x");
  assert.match(html, /^<button type="button" class="term" popovertarget="g-cmp-x">CMP<\/button>/);
  assert.match(html, /<span popover id="g-cmp-x" class="gcard" role="note">/);
  assert.match(html, /Commission mixte paritaire \(CMP\)/);
  assert.match(html, /sept députés et sept sénateurs/);
  assert.match(html, /href="https:\/\/www\.assemblee-nationale\.fr\/[^"]+" target="_blank" rel="noopener">Fiche de l(?:'|&#39;)Assemblée nationale<\/a>/);
  assert.match(html, /href="\/glossaire#cmp"/);
  assert.doesNotMatch(html, /Sur ce texte/);
});

test("a term card lists the facts of the text when there are some", () => {
  const html = termButton("49-3", "49.3", "t", ["Engagé 2 fois."]);
  assert.match(html, /Sur ce texte<\/span><span class="gcard__facts"><span class="gcard__fact">Engagé 2 fois\.<\/span>/);
});

test("the visible text of a term is escaped", () => {
  assert.match(termButton("amendement", "<b>", "e"), /class="term" popovertarget="g-amendement-e">&lt;b&gt;<\/button>/);
});

// A finance bill and a social security bill, with the open data's shape for a
// 49.3: one « Engagement … » dossier per use, censure motions without a dossier.
export function withProcedureFixture(): string {
  const file = buildAnalyticsFixture();
  const db = new DatabaseSync(file);
  const dossier = db.prepare("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const step = db.prepare("INSERT INTO dossier_steps VALUES (?, ?, ?, ?, ?, ?, ?)");
  const vote = db.prepare("INSERT INTO votes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  dossier.run("DLR5L17N900", "Projet de loi de finances pour 2027", "projet", "Projet de loi de finances de l'année", "CION_FIN", "", 1, 1, "", "", "", "");
  dossier.run("DLR5L17N901", "Projet de loi de financement de la sécurité sociale pour 2027", "projet", "Projet de loi de financement de la sécurité sociale", "CION_SOC", "", 0, 0, "", "", "", "");
  dossier.run("DLR5L17N902", "Projet de loi de finances rectificative pour 2027", "projet", "Projet de loi de finances rectificative", "CION_FIN", "", 0, 0, "", "", "", "");
  [
    ["AN1-DEPOT", "AN", "2026-10-01"], ["AN1-PROCACC", "AN", "2026-10-01"], ["AN1-DEBATS-SEANCE", "AN", "2026-10-20"],
    ["SN1-DEPOT", "SN", "2026-11-20"], ["SN1-DEBATS-SEANCE", "SN", "2026-11-25"],
    ["CMP-SAISIE", "CMP", "2026-12-09"], ["CMP-DEC", "CMP", "2026-12-09"],
    ["ANNLEC-DEBATS-SEANCE", "AN", "2026-12-11"], ["SNNLEC-DEBATS-SEANCE", "SN", "2026-12-16"],
    ["ANLDEF-DEBATS-SEANCE", "AN", "2026-12-17"], ["AN1", "AN", ""],
  ].forEach(([code, chamber, date], index) => step.run("DLR5L17N900", index + 1, code, chamber, date, "", ""));
  const engagement = (uid: string, title: string, filed: string, voted: string) => {
    dossier.run(uid, title, "projet", "Engagement de la responsabilité du Gouvernement", "", "", 0, 0, "", "", "", "");
    step.run(uid, 1, "AN21-DGVT", "AN", filed, "", "");
    step.run(uid, 2, "AN21-MOTION-VOTE", "AN", voted, "", "");
  };
  engagement("DLR5L17N910", "Engagement de la responsabilité du Gouvernement sur la première partie du projet de loi de finances pour 2027", "2026-12-11", "2026-12-14");
  engagement("DLR5L17N911", "Engagement de la responsabilité du Gouvernement sur le projet de loi de finances pour 2027, en lecture définitive", "2026-12-16", "2026-12-18");
  engagement("DLR5L17N912", "Engagement de la responsabilité du Gouvernement sur le projet de loi de financement de la sécurité sociale pour 2027", "2026-12-15", "2026-12-18");
  engagement("DLR5L17N913", "Engagement de la responsabilité du Gouvernement sur le projet de loi de finances rectificative pour 2027", "2026-12-01", "2026-12-03");
  const censure = (vid: number, number: number, date: string, alinea: number, pour: number) =>
    vote.run(vid, `VTANR5L17V${number}`, number, date, `la motion de censure déposée en application de l'article 49, alinéa ${alinea}, de la Constitution`, 0, "MOC", 0, "", "{}", JSON.stringify({ _total: { pour, contre: 0, abstention: 0 } }), "");
  censure(900, 9001, "2026-12-14", 3, 263);
  censure(901, 9002, "2026-12-14", 3, 140);
  censure(902, 9003, "2026-12-18", 3, 270);
  censure(903, 9004, "2026-12-14", 2, 100);
  db.close();
  return file;
}

test("procedure facts tie each 49.3 and its censure motions to the text", () => {
  const analytics = new Analytics(withProcedureFixture());
  const facts = analytics.procedureFacts("DLR5L17N900");
  assert.deepEqual(facts.engagements, [
    { date: "2026-12-11", motions: [{ number: 9001, date: "2026-12-14", pour: 263 }, { number: 9002, date: "2026-12-14", pour: 140 }] },
    // Motions voted the day engagements on two texts were: tied to neither.
    { date: "2026-12-16", motions: [] },
  ]);
  assert.deepEqual(facts.cmp, { date: "2026-12-09", agreed: false });
  assert.deepEqual(facts.readings, { an: 3, sn: 2 });
  assert.equal(facts.lastWord, "2026-12-17");
  assert.equal(facts.accelerated, "2026-10-01");
  // The amending bill only gets its own engagement.
  assert.deepEqual(analytics.procedureFacts("DLR5L17N902").engagements.map((item) => item.date), ["2026-12-01"]);
});

test("a text with no 49.3 and no joint committee has no such facts", () => {
  const facts = new Analytics(withProcedureFixture()).procedureFacts("DLR5L17N1");
  assert.deepEqual(facts.engagements, []);
  assert.equal(facts.cmp, null);
  assert.equal(facts.lastWord, "");
  assert.deepEqual(facts.readings, { an: 2, sn: 1 });
});
