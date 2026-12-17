import { DatabaseSync } from "node:sqlite";
import { buildAnalyticsFixture } from "./analytics-fixture.ts";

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
