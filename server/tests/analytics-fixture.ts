import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const SCHEMA = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "analytics_schema.sql"),
  "utf8",
);

export const ALICES = Array.from({ length: 12 }, (_, index) => `m-alice-${index}--lfi-nfp`);
export const BOB = "m-bob--rn";
export const CARLA = "mme-carla--gouv";

type SpeechSpec = { pid: number; party: string; date: string; grams: Record<string, number>; filler?: number };

const NGRAMS: Array<{ gid: number; n: number; text: string }> = [
  { gid: 1, n: 2, text: "justice fiscale" },
  { gid: 2, n: 2, text: "projet loi" },
  { gid: 3, n: 1, text: "retraite" },
  { gid: 4, n: 1, text: "sécurité" },
];

const THEMES = [
  { id: "social", label: "Santé, travail et solidarités", type: "domain", parent: null, committee: "Commission des affaires sociales" },
  { id: "lois", label: "Justice, sécurité et institutions", type: "domain", parent: null, committee: "Commission des lois" },
  { id: "fin-de-vie", label: "Fin de vie", type: "theme", parent: "social", committee: "" },
  { id: "securite", label: "Sécurité et police", type: "theme", parent: "lois", committee: "" },
];

const EXCERPT =
  "Nous défendons une aide à mourir strictement encadrée, avec une procédure collégiale, un délai de réflexion et une clause de conscience pour les soignants.";

// A tiny corpus with known answers: Alice 0 says "justice fiscale" a lot,
// Alice 11 votes against her group on the key vote, Bob is the only RN member.
export function buildAnalyticsFixture(
  options: { withoutJoinCoverage?: boolean; withoutTextThemes?: boolean; textThemes?: Array<[number, string]> } = {},
): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hemiscope-analytics-"));
  const file = path.join(dir, "analytics.sqlite");
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);

  const politicians = [
    ...ALICES.map((id, index) => ({ pid: index + 1, id, name: `M. Alice ${index}`, party: "LFI_NFP", acteur: `PA${index + 1}` })),
    { pid: 13, id: BOB, name: "M. Bob", party: "RN", acteur: "PA13" },
    { pid: 14, id: CARLA, name: "Mme Carla", party: "GOUV", acteur: "PA14" },
  ];
  const insertPolitician = db.prepare("INSERT INTO politicians VALUES (?, ?, ?, ?, ?)");
  for (const person of politicians) {
    insertPolitician.run(person.pid, person.id, person.name, person.party, person.acteur);
  }

  const speeches: SpeechSpec[] = [];
  ALICES.forEach((_id, index) => {
    speeches.push({ pid: index + 1, party: "LFI_NFP", date: "2025-01-15", grams: { "projet loi": 5, retraite: 2 } });
  });
  for (const day of ["2025-03-10", "2025-03-11", "2025-03-12"]) {
    speeches.push({ pid: 1, party: "LFI_NFP", date: day, grams: { "justice fiscale": 4, "projet loi": 2, retraite: 3 } });
  }
  speeches.push({ pid: 13, party: "RN", date: "2025-02-03", grams: { "projet loi": 6, sécurité: 4 } });
  speeches.push({ pid: 13, party: "RN", date: "2025-02-04", grams: { "projet loi": 4, sécurité: 5, "justice fiscale": 1 } });
  speeches.push({ pid: 13, party: "RN", date: "2025-06-02", grams: { "projet loi": 5, sécurité: 3 } });
  speeches.push({ pid: 14, party: "GOUV", date: "2025-02-05", grams: { "projet loi": 8, retraite: 1 } });

  const gidOf = new Map(NGRAMS.map((row) => [row.text, row]));
  const insertSpeech = db.prepare("INSERT INTO speeches VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const person = new Map<string, number>();
  const party = new Map<string, number>();
  const personSittings = new Map<string, number>();
  const partySittings = new Map<string, number>();
  const everyone = new Map<string, number>();
  const personTotals = new Map<string, number>();
  const partyTotals = new Map<string, number>();
  const globalTotals = new Map<string, number>();
  const corpus = new Map<number, number>();
  const bump = (map: Map<string, number>, key: string, value: number) => map.set(key, (map.get(key) || 0) + value);

  speeches.forEach((speech, index) => {
    const sid = index + 1;
    const month = speech.date.slice(0, 7);
    const filler = speech.filler ?? 40;
    insertSpeech.run(
      sid,
      `S${sid}`,
      speech.pid,
      speech.party,
      speech.date,
      month,
      `CRSANR5L17S2025O1N${String(100 + sid)}`,
      speech.pid === 13 ? "Sûreté dans les transports" : "Droit à l'aide à mourir",
      "DISC_ARTICLES_3_1",
      "",
      filler * 3,
      filler * 2,
      // The id_syceron of the speech's first paragraph in the report.
      String(9000 + sid),
    );
    for (const n of [1, 2]) {
      bump(personTotals, `${speech.pid}|${n}|${month}`, filler);
      bump(partyTotals, `${speech.party}|${n}|${month}`, filler);
      bump(globalTotals, `${n}|${month}`, filler);
    }
    for (const [text, count] of Object.entries(speech.grams)) {
      const gram = gidOf.get(text);
      if (!gram) {
        continue;
      }
      bump(person, `${speech.pid}|${gram.n}|${month}|${gram.gid}`, count);
      bump(party, `${speech.party}|${gram.n}|${month}|${gram.gid}`, count);
      // Every fixture speech has its own sitting.
      bump(personSittings, `${speech.pid}|${gram.n}|${month}|${gram.gid}`, 1);
      bump(partySittings, `${speech.party}|${gram.n}|${month}|${gram.gid}`, 1);
      bump(everyone, `${gram.gid}|${month}`, count);
      corpus.set(gram.gid, (corpus.get(gram.gid) || 0) + count);
    }
  });

  const insertNgram = db.prepare("INSERT INTO ngrams VALUES (?, ?, ?, ?)");
  for (const gram of NGRAMS) {
    insertNgram.run(gram.gid, gram.n, gram.text, corpus.get(gram.gid) || 0);
  }
  const insertPerson = db.prepare("INSERT INTO person_ngram_month VALUES (?, ?, ?, ?, ?, ?)");
  for (const [key, count] of person) {
    const [pid, n, month, gid] = key.split("|");
    insertPerson.run(Number(pid), Number(n), month, Number(gid), count, personSittings.get(key) || 0);
  }
  const insertParty = db.prepare("INSERT INTO party_ngram_month VALUES (?, ?, ?, ?, ?, ?)");
  for (const [key, count] of party) {
    const [code, n, month, gid] = key.split("|");
    insertParty.run(code, Number(n), month, Number(gid), count, partySittings.get(key) || 0);
  }
  const insertGlobal = db.prepare("INSERT INTO global_ngram_month VALUES (?, ?, ?)");
  for (const [key, count] of everyone) {
    const [gid, month] = key.split("|");
    insertGlobal.run(Number(gid), month, count);
  }
  const insertPersonTotal = db.prepare("INSERT INTO person_totals VALUES (?, ?, ?, ?)");
  for (const [key, total] of personTotals) {
    const [pid, n, month] = key.split("|");
    insertPersonTotal.run(Number(pid), Number(n), month, total);
  }
  const insertPartyTotal = db.prepare("INSERT INTO party_totals VALUES (?, ?, ?, ?)");
  for (const [key, total] of partyTotals) {
    const [code, n, month] = key.split("|");
    insertPartyTotal.run(code, Number(n), month, total);
  }
  const insertGlobalTotal = db.prepare("INSERT INTO global_totals VALUES (?, ?, ?)");
  const corpusTotals: Record<string, number> = {};
  for (const [key, total] of globalTotals) {
    const [n, month] = key.split("|");
    insertGlobalTotal.run(Number(n), month, total);
    corpusTotals[n] = (corpusTotals[n] || 0) + total;
  }

  const insertTheme = db.prepare("INSERT INTO theme_attributions VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  for (const sid of [13, 14, 15]) {
    insertTheme.run(sid, "fin-de-vie", "social", "debate", null, "[]", EXCERPT, "Fin de vie");
    insertTheme.run(sid, "social", "social", "domain", null, "[]", "", "Fin de vie");
  }
  for (const sid of [16, 17]) {
    insertTheme.run(sid, "securite", "lois", "debate", null, "[]", `${EXCERPT} Et la sécurité dans les transports publics.`, "");
    insertTheme.run(sid, "lois", "lois", "domain", null, "[]", "", "");
  }

  const insertVote = db.prepare("INSERT INTO votes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  // Declared positions contradict the tallies on purpose.
  insertVote.run(
    1,
    "VTANR5L17V1",
    101,
    "2025-03-12",
    "l'ensemble de la proposition de loi relative au droit à l'aide à mourir",
    1,
    "SPS",
    1,
    "Fin de vie",
    JSON.stringify({ LFI_NFP: "contre", RN: "pour" }),
    JSON.stringify({
      _total: { pour: 11, contre: 2, abstention: 0 },
      LFI_NFP: { pour: 11, contre: 1, abstention: 0, members: 12 },
      RN: { pour: 0, contre: 1, abstention: 0, members: 1 },
    }),
    "DLR5L17N1",
  );
  insertVote.run(
    2,
    "VTANR5L17V2",
    102,
    "2025-02-01",
    "la motion de censure déposée en application de l'article 49, alinéa 2",
    0,
    "MOC",
    1,
    "",
    JSON.stringify({ LFI_NFP: "pour", RN: "pour" }),
    JSON.stringify({
      _total: { pour: 7, contre: 0, abstention: 0 },
      LFI_NFP: { pour: 7, contre: 0, abstention: 0, members: 12 },
      RN: { pour: 0, contre: 0, abstention: 0, members: 1 },
    }),
    "",
  );
  insertVote.run(
    3,
    "VTANR5L17V3",
    103,
    "2025-06-02",
    "l'amendement n° 12 de M. Bob à l'article 3 du projet de loi relatif à la sûreté dans les transports",
    0,
    "SPO",
    0,
    "",
    JSON.stringify({ LFI_NFP: "pour", RN: "pour" }),
    JSON.stringify({
      _total: { pour: 12, contre: 0, abstention: 1 },
      LFI_NFP: { pour: 11, contre: 0, abstention: 1, members: 12 },
      RN: { pour: 1, contre: 0, abstention: 0, members: 1 },
    }),
    "",
  );
  // Another vote of the same dossier on the same day (an amendment) where LFI_NFP is split 6 to 6.
  insertVote.run(
    4,
    "VTANR5L17V4",
    104,
    "2025-03-12",
    "l'amendement n° 7 de Mme Alice à l'article 2 de la proposition de loi relative au droit à l'aide à mourir",
    0,
    "SPO",
    0,
    "Fin de vie",
    JSON.stringify({ LFI_NFP: "pour", RN: "contre" }),
    JSON.stringify({
      _total: { pour: 6, contre: 6, abstention: 0 },
      LFI_NFP: { pour: 6, contre: 6, abstention: 0, members: 12 },
      RN: { pour: 0, contre: 0, abstention: 0, members: 1 },
    }),
    "DLR5L17N1",
  );
  // The vote on the whole text at its second reading, four months after the first one.
  insertVote.run(
    5,
    "VTANR5L17V5",
    105,
    "2025-06-10",
    "l'ensemble de la proposition de loi relative au droit à l'aide à mourir (deuxième lecture)",
    1,
    "SPS",
    0,
    "Fin de vie",
    JSON.stringify({ LFI_NFP: "pour", RN: "contre" }),
    JSON.stringify({
      _total: { pour: 9, contre: 3, abstention: 1 },
      LFI_NFP: { pour: 9, contre: 2, abstention: 1, members: 12 },
      RN: { pour: 0, contre: 1, abstention: 0, members: 1 },
    }),
    "DLR5L17N1",
  );
  const insertPosition = db.prepare("INSERT INTO vote_positions VALUES (?, ?, ?, ?)");
  ALICES.forEach((_id, index) => {
    insertPosition.run(1, index + 1, "LFI_NFP", index === 11 ? "contre" : "pour");
    if (index < 7) {
      insertPosition.run(2, index + 1, "LFI_NFP", "pour");
    }
    insertPosition.run(3, index + 1, "LFI_NFP", index === 0 ? "abstention" : "pour");
  });
  ALICES.forEach((_id, index) => {
    insertPosition.run(4, index + 1, "LFI_NFP", index < 6 ? "pour" : "contre");
  });
  insertPosition.run(1, 13, "RN", "contre");
  insertPosition.run(3, 13, "RN", "pour");
  const insertVoteTheme = db.prepare("INSERT INTO vote_themes VALUES (?, ?)");
  insertVoteTheme.run(1, "fin-de-vie");
  insertVoteTheme.run(1, "social");
  insertVoteTheme.run(3, "securite");
  insertVoteTheme.run(3, "lois");

  // Two texts: « Fin de vie » (read description, final vote 1) and the transport bill
  // (description nobody has read, one amendment vote).
  const insertText = db.prepare("INSERT INTO texts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  insertText.run(
    1, "DLR5L17N1", "Fin de vie", "Proposition de loi ordinaire", "CION_SOC", "social", "100,1364",
    "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n1", "2025-03-10", "2025-03-12", 3, 360, 1, 1,
  );
  insertText.run(
    2, "DLR5L17N2", "Sûreté dans les transports", "Projet de loi ordinaire", "CION_LOIS", "lois", "200",
    "", "2025-02-03", "2025-06-02", 3, 360, 1, 0,
  );
  const insertTextDay = db.prepare("INSERT INTO text_days VALUES (?, ?, ?, ?)");
  for (const day of ["2025-03-10", "2025-03-11", "2025-03-12"]) {
    insertTextDay.run(1, day, 1, 120);
  }
  for (const day of ["2025-02-03", "2025-02-04", "2025-06-02"]) {
    insertTextDay.run(2, day, 1, 120);
  }
  const insertTextVote = db.prepare("INSERT INTO text_votes VALUES (?, ?)");
  insertTextVote.run(1, 1);
  insertTextVote.run(2, 3);
  insertTextVote.run(1, 4);
  // The first dossier: its steps, its author and two cosigners, and official seats (Bob sits furthest right).
  db.prepare("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    "DLR5L17N1", "Fin de vie", "proposition", "Proposition de loi ordinaire", "CION_SOC",
    "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n1", 0, 0, "", "", "", "",
  );
  const insertStep = db.prepare("INSERT INTO dossier_steps VALUES (?, ?, ?, ?, ?, ?, ?)");
  insertStep.run("DLR5L17N1", 1, "AN1-DEBATS-SEANCE", "AN", "2025-03-12", "Discussion en séance publique", "PO838901");
  insertStep.run("DLR5L17N1", 2, "SN1-DEBATS-SEANCE", "SN", "2025-05-20", "Discussion en séance publique", "PO78718");
  insertStep.run("DLR5L17N1", 3, "AN2-DEBATS-SEANCE", "AN", "2025-06-10", "Discussion en séance publique", "PO838901");
  insertStep.run("DLR5L17N1", 4, "AN1-DEPOT", "AN", "2025-02-03", "1er dépôt d'une initiative.", "PO838901");
  insertStep.run("DLR5L17N1", 5, "AN1-COM-FOND-REUNION", "AN", "2025-02-20", "Réunion de commission", "PO419865");
  insertStep.run("DLR5L17N1", 6, "AN1-COM-FOND-REUNION", "AN", "2025-02-27", "Réunion de commission", "PO419865");
  insertStep.run("DLR5L17N1", 7, "AN1-COM-FOND-RAPPORT", "AN", "2025-03-05", "Dépôt de rapport", "PO419865");
  insertStep.run("DLR5L17N1", 8, "AN1", "AN", "", "1ère lecture (1ère assemblée saisie)", "PO838901");
  // The transport bill is a dossier too (no steps beyond its filing), and a dossier nobody debated has no texts row.
  db.prepare("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    "DLR5L17N2", "Sûreté dans les transports", "projet", "Projet de loi ordinaire", "CION_LOIS", "", 0, 0, "", "", "", "",
  );
  db.prepare("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    "DLR5L17N3", "Simplification de la vie économique", "projet", "Projet de loi ordinaire", "CION_ECO",
    "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n3", 0, 0, "", "", "", "",
  );
  insertStep.run("DLR5L17N3", 1, "AN1-DEPOT", "AN", "2025-04-01", "1er dépôt d'une initiative.", "PO838901");
  // A dossier whose last step is the reading of the conclusions of a joint committee (CMP).
  db.prepare("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    "DLR5L17N4", "Conclusions de commission mixte", "projet", "Projet de loi ordinaire", "CION_ECO", "", 0, 0, "", "", "", "",
  );
  insertStep.run("DLR5L17N4", 1, "CMP-DEBATS-AN-SEANCE", "AN", "2025-07-01", "Discussion en séance publique", "PO838901");
  // Alice 0 filed an older resolution before « Fin de vie »: her deputy page shows the latest one.
  db.prepare("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    "DLR5L17N5", "Commission d'enquête sur les soins palliatifs", "resolution", "Résolution", "CION_SOC", "", 0, 0, "", "", "", "",
  );
  insertStep.run("DLR5L17N5", 1, "AN1-DEPOT", "AN", "2024-11-05", "1er dépôt d'une initiative.", "PO838901");
  const insertAuthor = db.prepare("INSERT INTO dossier_authors VALUES (?, ?, ?, ?)");
  insertAuthor.run("DLR5L17N5", "PA1", 1, "author");
  insertAuthor.run("DLR5L17N1", "PA1", 1, "author");
  insertAuthor.run("DLR5L17N1", "PA2", 2, "cosigner");
  insertAuthor.run("DLR5L17N1", "PA13", 13, "cosigner");
  // The transport bill was filed by a member of the Government, who has no deputy page.
  insertAuthor.run("DLR5L17N2", "PA14", 14, "author");
  const insertSeat = db.prepare("INSERT INTO politician_seats VALUES (?, ?, ?)");
  ALICES.forEach((_id, index) => {
    if (index < 11) {
      insertSeat.run(index + 1, 100 + index, "2025-03-12"); // Alice 11 has no seat
    }
  });
  insertSeat.run(13, 5, "2025-03-12");
  const insertTextTheme = db.prepare("INSERT INTO text_themes VALUES (?, ?)");
  for (const [tid, theme] of options.textThemes || []) {
    insertTextTheme.run(tid, theme);
  }
  if (options.withoutTextThemes) {
    db.exec("DROP TABLE text_themes");
  }
  const origin = { speech_id: "S13", author: "Mme Ministre", role: "ministre", party: "GOUV", date: "2025-03-10" };
  const description = (review: string) => [
    JSON.stringify([{ text: "Le texte crée un droit à l'aide à mourir.", ...origin }]),
    JSON.stringify([
      {
        question: "Faut-il encadrer l'aide à mourir par une procédure collégiale ?",
        positions: [
          { group: "LFI_NFP", quote: "une procédure collégiale, un délai de réflexion", ...origin, speech_id: "S14" },
          { group: "RN", quote: "une clause de conscience pour les soignants", ...origin, speech_id: "S16" },
        ],
      },
    ]),
    "deepseek/deepseek-v4.1-flash-1017", "v2", "abc", "2025-04-01", review,
    JSON.stringify([
      {
        group: "RN",
        these: [{ quote: "une clause de conscience pour les soignants", ...origin, speech_id: "S16" }],
        arguments: [],
        mesures: [],
      },
    ]),
  ];
  const insertDescription = db.prepare("INSERT INTO text_descriptions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  insertDescription.run(1, ...(description("approved") as [string, string, string, string, string, string, string, string]));
  insertDescription.run(2, ...(description("pending") as [string, string, string, string, string, string, string, string]));

  db.prepare("INSERT INTO stances VALUES (?, ?, ?, ?, ?, ?)").run(
    13,
    "fin-de-vie",
    "favorable",
    0.95,
    "rule",
    "Nous voterons pour ce texte.",
  );

  const insertInterruption = db.prepare("INSERT INTO interruptions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  ["2025-01-15", "2025-03-10", "2025-03-11", "2025-03-12"].forEach((date, index) => {
    insertInterruption.run(index + 1, 1, "LFI_NFP", date, `SES-A${index}`, "Budget", "C'est une blague !", "c est une blague", 4, 1, String(6000 + index));
  });
  insertInterruption.run(5, 13, "RN", "2025-02-03", "SES-B0", "Budget", "C'est une blague", "c est une blague", 4, 1, "");
  for (let index = 0; index < 9; index += 1) {
    insertInterruption.run(
      6 + index,
      13,
      "RN",
      "2025-02-04",
      `SES-C${index}`,
      "Budget",
      "Ce n'est pas sérieux.",
      "ce n est pas serieux",
      5,
      1,
      "",
    );
  }
  // Alice 0 interrupts in six more sittings (not favorites), so that she and
  // Bob are both present in enough sittings to be ranked.
  for (let index = 4; index < 10; index += 1) {
    insertInterruption.run(15 + index, 1, "LFI_NFP", "2025-02-10", `SES-A${index}`, "Budget", `Réplique ${index}`, `replique ${index}`, 2, 0, "");
  }
  const insertReaction = db.prepare("INSERT INTO reactions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const applause = (rid: number, date: string, session: string, quote: string, norm: string, detail: string, groups: string, camps: number) =>
    insertReaction.run(rid, 1, "LFI_NFP", date, session, "Budget", "applaudissement", quote, norm, detail, groups, camps, String(8000 + rid));
  applause(1, "2025-03-10", "SES-A1", "Nous refusons ce texte injuste et brutal.", "nous refusons ce texte injuste et brutal", "Applaudissements sur les bancs des groupes LFI-NFP et DR.", "DR,LFI_NFP", 1);
  applause(2, "2025-03-11", "SES-A2", "Nous tiendrons bon jusqu'au bout.", "nous tiendrons bon jusqu au bout", "Applaudissements sur tous les bancs.", "", 5);
  applause(3, "2025-03-12", "SES-A3", "Bravo !", "bravo", "Applaudissements sur les bancs du groupe EPR.", "EPR", 1);
  applause(4, "2025-03-12", "SES-A3", "Merci à nos amis socialistes.", "merci à nos amis socialistes", "Applaudissements sur les bancs du groupe SOC.", "SOC", 0);
  // Bob: applauded by his own camp, protested at by the left, and a few rows
  // from a spell in the government that no deputy ranking counts.
  const reaction = (rid: number, party: string, kind: string, session: string, detail: string, groups: string, camps: number) =>
    insertReaction.run(rid, 13, party, "2025-02-04", session, "Budget", kind, "La sécurité d'abord.", "la securite d abord", detail, groups, camps, "");
  reaction(5, "RN", "applaudissement", "SES-C0", "Applaudissements sur les bancs du groupe RN.", "RN", 0);
  reaction(6, "RN", "applaudissement", "SES-C1", "Applaudissements sur les bancs du groupe RN.", "RN", 0);
  reaction(7, "RN", "protestation", "SES-C0", "Protestations sur les bancs du groupe LFI-NFP.", "LFI_NFP", 1);
  reaction(8, "RN", "protestation", "SES-C1", "Exclamations sur les bancs du groupe LFI-NFP.", "LFI_NFP", 1);
  reaction(9, "RN", "protestation", "SES-C2", "Exclamations sur les bancs du groupe RN.", "RN", 0);
  reaction(10, "GOUV", "applaudissement", "SES-G0", "Applaudissements sur les bancs du groupe EPR.", "EPR", 0);
  insertReaction.run(11, 1, "LFI_NFP", "2025-03-10", "SES-A1", "Budget", "protestation", "Nous refusons ce texte injuste et brutal.", "nous refusons ce texte injuste et brutal", "Protestations sur les bancs du groupe RN.", "RN", 1, "");
  insertInterruption.run(25, 13, "GOUV", "2025-02-05", "SES-G0", "Budget", "Le gouvernement répond.", "le gouvernement repond", 3, 0, "");
  db.prepare("INSERT INTO person_style_month VALUES (1, '2025-03', 3000, 30, 40, 4, 10, 40, 8)").run();
  db.prepare("INSERT INTO party_style_month VALUES ('LFI_NFP', '2025-03', 3000, 30, 40, 4, 10, 40, 8)").run();
  db.prepare("INSERT INTO global_style_month VALUES ('2025-03', 23000, 200, 60, 80, 100, 80, 40)").run();
  const insertMention = db.prepare("INSERT INTO mentions VALUES (?, ?, ?, ?, ?, ?)");
  ["2025-01-15", "2025-03-10", "2025-03-12"].forEach((date, index) => {
    insertMention.run(1, 13, date, `SES-M${index}`, "Monsieur Bob, ce n'est pas sérieux.", String(7000 + index));
  });
  db.prepare("INSERT INTO ngrams VALUES (5, 2, 'pouvoir achat', 44)").run();
  db.prepare("INSERT INTO global_ngram_month VALUES (5, '2025-02', 4)").run();
  db.prepare("INSERT INTO global_ngram_month VALUES (5, '2025-03', 40)").run();
  const bumpTotal = db.prepare("UPDATE global_totals SET total = total + ? WHERE n = 2 AND month = ?");
  bumpTotal.run(4, "2025-02");
  bumpTotal.run(40, "2025-03");

  addBudgetRows(db);

  const meta = {
    firstDate: "2025-01-15",
    lastDate: "2025-06-02",
    months: ["2025-01", "2025-02", "2025-03", "2025-06"],
    sessions: [{ id: "session-2024", label: "Session 2024-2025", from: "2025-01-15", to: "2025-09-30" }],
    alpha0: 1000,
    corpusTotals,
    builtOn: "2025-07-01",
    themes: THEMES,
    joinCoverage: {
      vote_dossier: { matched: 8, total: 10 },
      speech_dossier: { matched: 7, total: 10 },
      amendment_dossier: { matched: 9, total: 10 },
      amendment_author: { matched: 6, total: 10 },
      amendment_group: { matched: 5, total: 10 },
      question_author: { matched: 4, total: 10 },
    },
  };
  // Petitions of the Assemblée's platform (petitions.py): three filed with the social affairs committee,
  // one with the Commission des lois. Titles are invented.
  const insertPetition = db.prepare("INSERT INTO petitions VALUES (?, ?, ?, ?, ?, ?, ?)");
  const SOCIAL = "Commission des affaires sociales";
  const LOIS = "Commission des lois constitutionnelles, de la législation et de l’administration générale de la République";
  for (const [id, title, filedOn, signatures, committee, domain] of [
    [5001, "Pour un meilleur accès aux soins en zone rurale", "2026-03-02", 125000, SOCIAL, "social"],
    [5002, "Réformer le congé parental <vite>", "2026-05-10", 812, SOCIAL, "social"],
    [5006, "Titre non reproduit sur Hemiscope. Voir la page officielle.", "2026-06-01", 40, SOCIAL, "social"],
    [5003, "Garantir la sécurité des gares", "2026-01-20", 4300, LOIS, "lois"],
  ] as const) {
    insertPetition.run(id, title, filedOn, signatures, committee, domain, `https://petitions.assemblee-nationale.fr/initiatives/i-${id}`);
  }
  (meta as Record<string, unknown>).petitionsUpdated = "2026-12-14";
  const insertMeta = db.prepare("INSERT INTO meta VALUES (?, ?)");
  for (const [key, value] of Object.entries(meta)) {
    if (key === "joinCoverage" && options.withoutJoinCoverage) {
      continue;
    }
    insertMeta.run(key, JSON.stringify(value));
  }
  db.close();
  return file;
}

const MEC_SLUG = "ecologie-developpement-et-mobilite-durables";
export const BUDGET_SLUGS = { ecologie: MEC_SLUG, justice: "justice", culture: "culture", special: "pret-aux-etats-etrangers" };
export const PLF_DOSSIER = "DLR5L17N10";
// The change amendment 7 proposes, as amendments.py stores it: plain paragraphs, one per line.
export const AMENDMENT_7_DISPOSITIF = "À l'alinéa 2, après le mot : « demande », insérer les mots : « et un délai de réflexion de quinze jours ».\nEn conséquence, compléter l'alinéa 3.";

// The exposé sommaire of amendment 7 (scrutin 104), first paragraph as amendments.py stores it.
export const AMENDMENT_7_SUMMARY =
  "Cet amendement prévoit un délai de réflexion de quinze jours entre la demande et sa confirmation. Il reprend une recommandation de la commission des affaires sociales, qui a entendu soignants et familles pendant trois mois avant de rendre son rapport.";

// Budget rows: three missions of the general budget (the codes sort MCU, MEC, MJU, which is neither
// the order of their amendment counts nor of their labels) and a special account, two years of credits,
// a Cour note with recommendations, amendments (état B or not, identical ones, ones citing the Cour)
// and speeches citing the Cour or a regional chamber.
function addBudgetRows(db: DatabaseSync): void {
  const insertMission = db.prepare("INSERT INTO missions VALUES (?, ?, ?, ?, ?, ?, ?)");
  insertMission.run("MEC", "Écologie, développement et mobilité durables", MEC_SLUG, "Cette mission finance la transition écologique.", 2026, 1, "la transition écologique");
  insertMission.run("MJU", "Justice", "justice", "Cette mission finance la justice.", 2026, 1, "les tribunaux et les prisons");
  insertMission.run("MCU", "Culture", "culture", "Cette mission finance la culture.", 2026, 1, "");
  insertMission.run("903", "Prêts à des États étrangers", BUDGET_SLUGS.special, "", 2026, 0, "");
  const insertCharges = db.prepare("INSERT INTO mission_charges VALUES (?, ?, ?)");
  insertCharges.run("MEC", 2025, 30_000_000_000);
  insertCharges.run("MEC", 2024, 28_000_000_000);
  const insertCredit = db.prepare("INSERT INTO mission_credits VALUES (?, ?, ?, ?, ?, ?)");
  const PLF_2026 = "https://www.budget.gouv.fr/plf-2026";
  const LFI_2026 = "https://www.budget.gouv.fr/lfi-2026";
  // 2026: voted credits exist, and differ from the proposed ones. 20, 10 and 5 billion: 571.43, 285.71, 142.86 per 1,000.
  for (const [code, plf, lfi] of [["MEC", 21e9, 20e9], ["MJU", 9e9, 10e9], ["MCU", 5e9, 5e9], ["903", 70e9, 99e9]] as const) {
    insertCredit.run(code, 2026, "plf", plf + 1, plf, PLF_2026);
    insertCredit.run(code, 2026, "lfi", lfi + 1, lfi, LFI_2026);
  }
  insertCredit.run("MEC", 2025, "plf", 19e9, 18e9, "https://www.budget.gouv.fr/plf-2025");
  insertCredit.run("MEC", 2025, "executed", 19e9, 17.5e9, "https://www.budget.gouv.fr/execution-2025");
  const insertIndicator = db.prepare("INSERT INTO mission_indicators VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  insertIndicator.run("MEC", 2025, "113", "Protéger la biodiversité", "Surface des aires protégées", "", "%", 30, 31, "reached");
  insertIndicator.run("MEC", 2025, "113", "Protéger la biodiversité", "Espèces suivies", "", "nombre", 100, 90, "not_improved");
  insertIndicator.run("MEC", 2025, "174", "Rénover les logements", "Logements rénovés", "dont aidés", "nombre", 200, null, "improved");
  insertIndicator.run("MEC", 2025, "", "Mission", "Indicateur sans donnée", "", "", null, null, "missing");
  insertIndicator.run("MEC", 2024, "113", "Protéger la biodiversité", "Surface des aires protégées", "", "%", 29, 29, "reached");

  const insertNote = db.prepare("INSERT INTO court_notes VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  insertNote.run("note-mec-2024", "Analyse de l'exécution budgétaire 2024. Écologie", "note_execution", 2024, "2025-04-15", MEC_SLUG,
    "https://www.ccomptes.fr/fr/publications/mec-2024", "https://www.ccomptes.fr/sites/default/files/mec-2024.pdf");
  insertNote.run("note-mec-2023", "Analyse de l'exécution budgétaire 2023. Écologie", "note_execution", 2023, "2024-04-12", MEC_SLUG,
    "https://www.ccomptes.fr/fr/publications/mec-2023", "https://www.ccomptes.fr/sites/default/files/mec-2023.pdf");
  insertNote.run("note-mcu-2024", "Analyse de l'exécution budgétaire 2024. Culture", "note_execution", 2024, "2025-04-16", "culture",
    "https://www.ccomptes.fr/fr/publications/mcu-2024", "https://www.ccomptes.fr/sites/default/files/mcu-2024.pdf");
  insertNote.run("report-etat-2024", "Le budget de l'État en 2024", "budget_etat", 2024, "2025-04-10", "", null, null);
  const insertRecommendation = db.prepare("INSERT INTO court_recommendations VALUES (?, ?, ?, ?, ?, ?)");
  insertRecommendation.run("note-mec-2024", 1, "Réduire le nombre de dispositifs d'aide (ministère de la transition écologique, réitérée).", 12, "réitérée", "ministère de la transition écologique");
  insertRecommendation.run("note-mec-2024", 2, "Publier chaque année le coût des dépenses fiscales rattachées à la mission.", 14, null, null);
  insertRecommendation.run("note-mcu-2024", 1, "Évaluer les opérateurs de la mission.", 9, "nouvelle", "direction du budget");

  // The finance bill 2026, and speeches that cite the Cour or a regional chamber.
  db.prepare("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    PLF_DOSSIER, "Projet de loi de finances pour 2026", "projet", "Projet de loi de finances", "CION_FIN",
    "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n10", 0, 0, "", "", "", "",
  );
  const insertSpeechDossier = db.prepare("INSERT INTO speech_dossiers VALUES (?, ?)");
  insertSpeechDossier.run(17, PLF_DOSSIER); // Bob, 2025-02-04
  insertSpeechDossier.run(19, PLF_DOSSIER); // Carla (Government), 2025-02-05
  insertSpeechDossier.run(13, "DLR5L17N1"); // Alice 0, no citation
  const insertCitation = db.prepare("INSERT INTO court_citations VALUES (?, ?, ?, ?)");
  insertCitation.run(17, 0, "cour", "La Cour des comptes l'a écrit : ces crédits ne sont pas tenus.");
  insertCitation.run(19, 0, "crtc", "Les chambres régionales des comptes ont fait le même constat.");
  insertCitation.run(18, 0, "cour", "Je cite la Cour des comptes une seconde fois, sur un autre texte.");
  insertCitation.run(18, 1, "cour", "Et encore la Cour des comptes dans la même intervention.");

  const insertAmendment = db.prepare(
    `INSERT INTO amendments (aid, uid, number, dossier_uid, text_ref, author_kind, pid, party, article, status, filed_on, summary, state,
       mission, mission_code, credits_moved, mission_slug) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, 'DI', ?, ?, ?, ?)`,
  );
  const IDENTICAL = "Abonder le programme 113 : la Cour des comptes a relevé son sous-financement.";
  insertAmendment.run(1, "AMANR5L17PO1N001", "1001", PLF_DOSSIER, "deputy", 1, "LFI_NFP", "ÉTAT B", "", "2025-11-02", IDENTICAL, "Écologie", "EC", 500_000, MEC_SLUG);
  insertAmendment.run(2, "AMANR5L17PO1N002", "1002", PLF_DOSSIER, "deputy", 2, "LFI_NFP", "ÉTAT B", "Adopté", "2025-11-02", IDENTICAL, "Écologie", "EC", 500_000, MEC_SLUG);
  insertAmendment.run(3, "AMANR5L17PO1N003", "1003", PLF_DOSSIER, "deputy", 13, "RN", "ETAT B", "Rejeté", "2025-11-03", "Réduire les crédits de la mission.", "Écologie", "EC", 200_000, MEC_SLUG);
  insertAmendment.run(4, "AMANR5L17PO1N004", "1004", PLF_DOSSIER, "deputy", 13, "RN", "ÉTAT B", "Rejeté", "2025-11-03", "Créer des postes de magistrats.", "Justice", "JU", 100_000, "justice");
  // État G: about a mission, but not on its page.
  insertAmendment.run(5, "AMANR5L17PO1N005", "1005", PLF_DOSSIER, "deputy", 13, "RN", "ÉTAT G", "Rejeté", "2025-11-04", "Objectifs de performance de la mission.", "Écologie", "EC", 0, MEC_SLUG);
  // No mission; the European court is not the Cour; a regional chamber is counted.
  insertAmendment.run(6, "AMANR5L17PO1N006", "1006", PLF_DOSSIER, "deputy", 1, "LFI_NFP", "Article 12", "Rejeté", "2025-11-05", "Demande de rapport, selon la Cour des comptes européenne.", "", "", 0, "");
  insertAmendment.run(7, "AMANR5L17PO1N007", "1007", PLF_DOSSIER, "deputy", 1, "LFI_NFP", "Article 13", "Rejeté", "2025-11-05", "Demande de rapport de la chambre régionale des comptes.", "", "", 0, "");
  // Scrutin 104 votes amendment 7 of DLR5L17N1 on 2025-03-12 (R16): the one decided that day is
  // the one shown; number 7 of an earlier reading, decided another day, is not. Number 2 of the same
  // dossier and day must not be taken for « l'article 2 ».
  const insertVoted = db.prepare(
    `INSERT INTO amendments (aid, uid, number, dossier_uid, text_ref, author_kind, pid, party, article, status, filed_on, summary, state, decided_on)
       VALUES (?, ?, ?, 'DLR5L17N1', '', 'deputy', 1, 'LFI_NFP', ?, ?, ?, ?, 'DI', ?)`,
  );
  insertVoted.run(8, "AMANR5L17PO838901B0001P0D1N000007", "7", "Article 2", "Rejeté", "2025-03-10", AMENDMENT_7_SUMMARY, "2025-03-12");
  insertVoted.run(9, "AMANR5L17PO838901B0000P0D1N000007", "7", "Article 2", "Adopté", "2025-01-08", "Exposé d'une lecture antérieure.", "2025-01-15");
  insertVoted.run(10, "AMANR5L17PO838901B0001P0D1N000002", "2", "Article 1er", "Rejeté", "2025-03-10", "Un autre amendement, sans rapport avec l'article 2.", "2025-03-12");
  db.prepare("UPDATE amendments SET dispositif = ? WHERE aid = 8").run(AMENDMENT_7_DISPOSITIF);
  db.prepare("INSERT INTO amendment_cosigners VALUES (?, ?, ?)").run(1, 3, "LFI_NFP");
  // Public money (Insee), 2025, in billions of euros; 2026 has spending but no revenue yet, so 2025 is shown.
  const B = 1_000_000_000;
  const SPENDING_URL = "https://www.insee.fr/fr/statistiques/8988847";
  const REVENUE_URL = "https://www.insee.fr/fr/statistiques/8988845";
  const insertSpending = db.prepare("INSERT INTO public_spending VALUES (?, ?, ?, ?, ?, ?)");
  const spending: Array<[string, string, string, number]> = [
    ["all", "total", "Total", 1714.1], ["all", "01", "Services généraux des administrations publiques", 188.0],
    ["all", "01.7", "Opérations concernant la dette publique", 65.1], ["all", "02", "Défense", 56.7],
    ["all", "03", "Ordre et sécurité publics", 53.1], ["all", "04", "Affaires économiques", 168.8],
    ["all", "05", "Protection de l'environnement", 29.4], ["all", "06", "Logement et équipements collectifs", 42.4],
    ["all", "07", "Santé", 267.6], ["all", "08", "Loisirs, culture et culte", 43.6], ["all", "09", "Enseignement", 149.6],
    ["all", "10", "Protection sociale", 715.0], ["all", "10.1", "Maladie et invalidité", 90.7],
    ["all", "10.2", "Vieillesse", 405.9], ["all", "10.10", "Recherche et développement dans le domaine de la protection sociale", 0.1],
    ["central", "10", "Protection sociale", 135.9], ["local", "10", "Protection sociale", 60.6],
    ["social_security", "10", "Protection sociale", 518.5], ["central", "02", "Défense", 56.7],
  ];
  for (const [sector, code, label, amount] of spending) insertSpending.run(2025, sector, code, label, Math.round(amount * B), SPENDING_URL);
  insertSpending.run(2026, "all", "total", "Total", 1750 * B, SPENDING_URL);
  const insertRevenue = db.prepare("INSERT INTO public_revenue VALUES (?, ?, ?, ?)");
  const revenue: Array<[string, number]> = [
    ["taxes", 875.3], ["contributions", 498.7], ["sales", 130.9], ["property", 23.0], ["transfers", 34.5],
    ["borrowing", 151.6], ["spending", 1714.1], ["revenue", 1562.5],
  ];
  for (const [kind, amount] of revenue) insertRevenue.run(2025, kind, Math.round(amount * B), REVENUE_URL);
  const insertTax = db.prepare("INSERT INTO public_taxes VALUES (?, ?, ?, ?, ?)");
  insertTax.run(2025, 0, "Taxe sur la valeur ajoutée (TVA)", 208.8 * B, REVENUE_URL);
  insertTax.run(2025, 1, "Contribution sociale généralisée (CSG)", 156.6 * B, REVENUE_URL);
  insertTax.run(2025, 2, "Impôt sur le revenu des personnes physiques (IRPP)", 103.6 * B, REVENUE_URL);

  // Programme moves of 1001, in the order published; a row with no payment credit is not shown.
  const insertMove = db.prepare("INSERT INTO amendment_programmes VALUES (?, ?, ?, ?, ?)");
  insertMove.run(1, 0, "Paysages, eau et biodiversité", -300_000, -300_000);
  insertMove.run(1, 1, "Prévention des risques", 500_000, 500_000);
  insertMove.run(1, 2, "Expertise, information géographique et météorologie", -200_000, -200_000);
  insertMove.run(1, 3, "Affaires maritimes", 50_000, 0);
}
