import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { buildAnalyticsFixture } from "./analytics-fixture.ts";

export const MOTIVES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "tests", "fixtures", "motives");

// The excerpts the pipeline stores for two real texts (tests/test_motives.py keeps them in sync):
// the housing bill, filed by the Government at the Sénat, and a proposition of an opposition group.
export type MotiveRow = { dossier: string; document: string; author: string; url: string; page: string; excerpt: string[] };
export const MOTIVES: MotiveRow[] = JSON.parse(readFileSync(path.join(MOTIVES_DIR, "dossier_motives.json"), "utf8"));

export const HOUSING = "DLR5L17N54608";
export const STEEL = "DLR5L17N52977";

export function withMotivesFixture(): string {
  const file = buildAnalyticsFixture();
  const db = new DatabaseSync(file);
  const dossier = db.prepare("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const step = db.prepare("INSERT INTO dossier_steps VALUES (?, ?, ?, ?, ?, ?, ?)");
  dossier.run(HOUSING, "La relance et la décentralisation du logement", "projet", "Projet de loi ordinaire", "CION_ECO",
    "https://www.assemblee-nationale.fr/dyn/17/dossiers/PJL_relance_decentralisation_logement_2", 1, 1, "", "", "", "");
  step.run(HOUSING, 1, "SN1-DEPOT", "SN", "2026-06-25", "Dépôt", "");
  step.run(HOUSING, 2, "AN1-DEBATS-SEANCE", "AN", "2026-11-16", "Discussion en séance publique", "");
  dossier.run(STEEL, "Nationaliser les actifs d'ArcelorMittal situés sur le territoire français", "proposition", "Proposition de loi ordinaire", "CION_ECO",
    "https://www.assemblee-nationale.fr/dyn/17/dossiers/DLR5L17N52977", 0, 0, "", "", "", "");
  step.run(STEEL, 1, "AN1-DEPOT", "AN", "2025-10-08", "Dépôt", "");
  // Alice 0 sits with LFI-NFP, a group of the opposition.
  db.prepare("INSERT INTO dossier_authors VALUES (?, ?, ?, ?)").run(STEEL, "PA1", 1, "author");
  db.prepare("INSERT INTO texts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    54608, HOUSING, "La relance et la décentralisation du logement", "Projet de loi ordinaire", "CION_ECO", "", "3058",
    "", "2026-11-16", "2026-12-18", 0, 0, 0, 0,
  );
  const origin = { speech_id: "S13", author: "Mme Annaïg Le Meur", role: "rapporteure", party: "EPR", date: "2026-11-16" };
  db.prepare("INSERT INTO text_descriptions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    54608, JSON.stringify([{ text: "Le texte recentre le programme Anru 3 sur les centres-villes et les quartiers.", ...origin }]), "[]",
    "deepseek/deepseek-v4.1-flash-1017", "v2", "abc", "2026-12-17", "approved", "[]",
  );
  const motive = db.prepare("INSERT INTO dossier_motives VALUES (?, ?, ?, ?, ?)");
  for (const row of MOTIVES) motive.run(row.dossier, row.document, row.author, row.url, JSON.stringify(row.excerpt));
  db.close();
  return file;
}
