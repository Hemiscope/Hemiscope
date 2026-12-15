#!/usr/bin/env python3
"""Export derived data reports as CSV files (roadmap R13: exports, update date, method version).

Reads `analysis_outputs/analytics.sqlite` (build_analytics_db.py) and writes, into a directory that is
not versioned (default `analysis_outputs/exports/`), one CSV file per report:

- `reactions_parole.csv`: interruptions, applause and protests received, speeches and words spoken,
  per deputy and per group, over the window and over the legislature;
- `textes.csv` and `textes_scrutins.csv`: for each text with a vote in the window, the amendments
  filed by group, the speeches per deputy and per group, and the votes linked to it;
- `scrutins.csv`: each vote of the last --vote-days days of the window (a week by default), its result and each group's votes and cohesion;
- `budget.csv`: the data of each chart of /budget, one row per item;
- `constats_cour.csv`: the Cour des comptes' budget notes and reports, one row per document and one per
  numbered recommendation, the recommendation quoted word for word as stored (court_notes.py), never
  rewritten; its `online` column says whether the site shows the row;
- `definitions.csv`: the text of each definition and the method version.

Every report row holds a raw value, the id of its definition, its period, its official source and the
date it was computed. Counts follow the definitions of the site (asides.py, server/src/analytics.ts,
server/src/budget-data.ts): the same rule for every deputy and every group. No rank, no score: files are
sorted by group, then by name. Standard library only; no network, no model.

    python scripts/export_reports.py [--db analysis_outputs/analytics.sqlite] [--out DIR]
                                     [--since YYYY-MM-DD] [--until YYYY-MM-DD]

The window runs from --since to --until, both included. --until defaults to the latest date of the
database (debates or votes), --since to 27 days before --until (four weeks).
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import sqlite3
import sys
from pathlib import Path

METHOD_VERSION = "1"
DEFAULT_DB = Path("analysis_outputs/analytics.sqlite")
DEFAULT_OUT = Path("analysis_outputs/exports")
WINDOW_DAYS = 28
# scrutins.csv covers the last days of the window only (a week by default); 0 for the whole window.
VOTE_DAYS = 7

REPORT_URL = "https://www.assemblee-nationale.fr/dyn/17/comptes-rendus/seance"
VOTE_URL = "https://www.assemblee-nationale.fr/dyn/17/scrutins/"
AMENDMENTS_URL = "https://www.assemblee-nationale.fr/dyn/17/amendements"
COURT_URL = "https://www.ccomptes.fr"
# The reports /budget shows, the latest of each kind (server/src/budget-data.ts, COURT_REPORT_KINDS).
COURT_REPORT_KINDS = ("budget_etat", "certification", "finances_publiques")

# Rows carry the party at the time: GOUV for a member of the government, UNLABELED when unknown.
# A deputy's counts leave out what they said or did as a minister (server/src/analytics.ts, AS_DEPUTY).
NON_DEPUTY_PARTIES = ("GOUV", "UNLABELED")
AS_DEPUTY = "party NOT IN ('GOUV', 'UNLABELED')"
POSITIONS = ("pour", "contre", "abstention")
REVENUE_ORDER = ("taxes", "contributions", "sales", "property", "transfers", "borrowing")
SECTOR_ORDER = ("central", "local", "social_security")

COMMON = ["definition_id", "value", "period_start", "period_end", "source_url", "computed_on"]

# (id, report, definition, unit, where the site defines it)
DEFINITIONS: list[tuple[str, str, str, str, str]] = [
    ("interruptions", "reactions_parole",
     "Interruptions faites par la personne : paragraphes du compte rendu marqués comme interruption "
     "(code_grammaire INTERRUPTION), toutes longueurs. Exclu : ce qui est dit comme membre du "
     "Gouvernement, et les interruptions sans auteur nommé (« Plusieurs députés du groupe… »), "
     "qui ne comptent pour aucun député ni groupe.",
     "nombre", "extract_speeches.py, table interruptions"),
    ("applause_other_camps", "reactions_parole",
     "Applaudissements reçus venant d'au moins un autre camp que celui de l'orateur : phrase suivie "
     "d'une didascalie « Applaudissements » dont au moins un groupe appartient à une autre alliance de "
     "juin 2024 (NFP : LFI-NFP, SOC, EcoS, GDR ; Ensemble : EPR, Dem, HOR ; RN-UDR : RN, UDR ; DR ; "
     "LIOT ; non-inscrits), ou « sur tous les bancs », ou « sur divers bancs » sans groupe nommé. Une "
     "réaction comptée une fois par phrase. Un député qui applaudit seul n'est attribué à aucun groupe.",
     "nombre", "asides.py (applause, other_camps), table reactions"),
    ("applause_own_camp", "reactions_parole",
     "Applaudissements reçus venant uniquement de groupes nommés du camp de l'orateur (même alliance de "
     "juin 2024). Les applaudissements sans groupe nommé ne comptent ni ici ni dans "
     "applause_other_camps.",
     "nombre", "asides.py, table reactions"),
    ("protests_other_camps", "reactions_parole",
     "Protestations, exclamations et huées reçues venant d'au moins un autre camp que celui de "
     "l'orateur. Exclu : les huées visant d'autres députés que l'orateur, et les réactions du seul "
     "camp de l'orateur.",
     "nombre", "asides.py (protest, other_camps), table reactions"),
    ("speeches", "reactions_parole",
     "Interventions : prises de parole de la personne en séance publique, une intervention allant "
     "jusqu'à ce que la présidence redonne la parole ou qu'un nouveau point de l'ordre du jour commence. "
     "Les interruptions n'en sont pas.",
     "nombre", "extract_speeches.py, table speeches"),
    ("words_spoken", "reactions_parole",
     "Mots prononcés dans ces interventions, d'après le compte rendu intégral. La durée de parole "
     "n'est pas publiée dans les données ouvertes : elle n'est pas donnée.",
     "mots", "extract_speeches.py, table speeches"),
    ("sittings_present", "reactions_parole",
     "Séances où la personne a pris la parole ou interrompu. La présence elle-même n'est pas publiée.",
     "séances", "server/src/analytics.ts (chamber)"),
    ("amendments_filed", "textes",
     "Amendements déposés sur le texte par des députés du groupe (groupe de l'auteur à la date de "
     "dépôt), jusqu'à la fin de la période. Les cosignataires ne sont pas comptés.",
     "nombre", "amendments.py, table amendments"),
    ("amendments_filed_government", "textes",
     "Amendements déposés sur le texte par le Gouvernement, jusqu'à la fin de la période.",
     "nombre", "amendments.py, table amendments"),
    ("amendments_filed_committee", "textes",
     "Amendements déposés sur le texte par une commission, jusqu'à la fin de la période.",
     "nombre", "amendments.py, table amendments"),
    ("text_speeches", "textes",
     "Interventions en séance publique rattachées au texte (discussion commune comprise), jusqu'à la "
     "fin de la période. Exclu : ce qui est dit comme membre du Gouvernement. Seuls les députés et "
     "groupes ayant au moins une intervention ont une ligne.",
     "nombre", "texts.py, table speech_dossiers"),
    ("text_words", "textes",
     "Mots prononcés dans ces interventions.",
     "mots", "texts.py, table speech_dossiers"),
    ("linked_vote_adopted", "textes_scrutins",
     "Scrutin public lié au texte (même dossier, ou rattaché au texte débattu) : 1 si adopté, 0 sinon.",
     "0 ou 1", "texts.py, table text_votes"),
    ("vote_adopted", "scrutins", "Résultat du scrutin : 1 si adopté, 0 sinon.", "0 ou 1", "table votes"),
    ("vote_for", "scrutins", "Suffrages pour, dans toute l'Assemblée.", "voix", "table votes"),
    ("vote_against", "scrutins", "Suffrages contre, dans toute l'Assemblée (0 pour une motion de censure, "
     "où seuls les votes pour sont recueillis).", "voix", "table votes"),
    ("vote_abstention", "scrutins", "Abstentions, dans toute l'Assemblée.", "voix", "table votes"),
    ("vote_margin", "scrutins", "Écart : suffrages pour moins suffrages contre.", "voix", "table votes"),
    ("group_members", "scrutins", "Membres du groupe à la date du scrutin.", "députés", "table votes"),
    ("group_for", "scrutins", "Membres du groupe ayant voté pour.", "voix", "table votes"),
    ("group_against", "scrutins", "Membres du groupe ayant voté contre.", "voix", "table votes"),
    ("group_abstention", "scrutins", "Membres du groupe s'étant abstenus.", "voix", "table votes"),
    ("group_position", "scrutins",
     "Position du groupe, calculée sur ses votes et non sur la « position majoritaire » publiée : la "
     "position qui a le plus de voix parmi pour, contre et abstention ; vide en cas d'égalité ou sans "
     "aucun vote. Pour une motion de censure : « pour » si plus de la moitié des membres l'ont votée, "
     "« contre » sinon.",
     "texte", "server/src/analytics.ts (groupPosition)"),
    ("group_cohesion", "scrutins",
     "Unité de vote du groupe sur ce scrutin, même formule que le site : membres ayant voté comme la "
     "position du groupe ÷ membres ayant voté pour, contre ou abstention (non-votants exclus). Pas de "
     "valeur quand le groupe n'a pas de position, ni pour une motion de censure.",
     "part de 0 à 1", "server/src/analytics.ts (cohesion)"),
    ("group_cohesion_with_group", "scrutins", "Numérateur de group_cohesion : membres ayant voté comme le groupe.",
     "voix", "server/src/analytics.ts (cohesion)"),
    ("group_cohesion_comparable", "scrutins",
     "Dénominateur de group_cohesion : membres ayant voté pour, contre ou abstention.",
     "voix", "server/src/analytics.ts (cohesion)"),
    ("amount_eur", "budget", "Montant publié par la source, en euros.", "euros", "public_finance.py, state_credits.py"),
    ("per_1000_eur", "budget",
     "Part sur 1 000 €, en euros entiers, comme sur /budget : chaque montant × 1 000 ÷ le total du "
     "graphique, arrondi à l'euro inférieur, puis les euros manquants pour atteindre 1 000 donnés aux "
     "plus grands restes (méthode du plus fort reste). Les lignes d'un graphique font donc exactement "
     "1 000. Un montant négatif ou nul compte pour 0.",
     "euros sur 1 000", "server/src/budget-data.ts (per1000Of)"),
    ("state_payment_credits", "budget",
     "Crédits de paiement de la mission au budget général de l'État : votés (loi de finances, colonne "
     "stage = lfi) s'ils existent pour l'année, sinon proposés par le Gouvernement (stage = plf). Les "
     "comptes spéciaux et budgets annexes ne sont pas dans ce graphique.",
     "euros", "state_credits.py, server/src/budget-data.ts (budgetShares)"),
    ("court_document", "constats_cour",
     "Une publication de la Cour des comptes sur le budget : note d'analyse de l'exécution budgétaire d'une "
     "mission (document_kind note_execution), rapport sur le budget de l'État (budget_etat), certification "
     "des comptes de l'État (certification) ou situation des finances publiques (finances_publiques). La "
     "valeur est son titre, tel que publié. published_on est la date de mise en ligne indiquée par la Cour ; "
     "la période est l'exercice examiné. online vaut « oui » si le site la montre : la note sur sa page "
     "mission, le dernier rapport de chaque sorte sur /budget.",
     "texte", "court_notes.py, table court_notes"),
    ("court_recommendation", "constats_cour",
     "Une recommandation numérotée d'une publication de la Cour. La valeur est son texte, mot pour mot tel "
     "qu'imprimé après son numéro (seuls les retours à la ligne et les coupures de mots en fin de ligne sont "
     "recollés, les en-têtes et numéros de page retirés), jamais reformulé. source_url ouvre le PDF à sa page. "
     "status et addressee sont lus dans ce texte. online vaut « oui » seulement quand le site affiche les "
     "recommandations, c'est-à-dire une fois leur extraction mesurée à au moins 85 % de précision sur la page "
     "Méthode. figure reste vide : la collecte n'extrait aucun chiffre des publications.",
     "texte", "court_notes.py, table court_recommendations"),
]

REPORTS = {
    "reactions_parole.csv": ["scope", "group", "deputy_name", "deputy_id", *COMMON],
    "textes.csv": ["text_uid", "text_title", "scope", "group", "deputy_name", "deputy_id", *COMMON],
    "textes_scrutins.csv": ["text_uid", "text_title", "vote_number", "vote_date", "vote_title", *COMMON],
    "scrutins.csv": ["vote_number", "vote_date", "vote_title", "vote_type", "scope", "group", *COMMON],
    "budget.csv": ["chart", "year", "code", "label", "sector", "stage", *COMMON],
    "constats_cour.csv": ["document_kind", "mission_slug", "mission_label", "exercise", "document_id", "document_title",
                          "published_on", "page_url", "recommendation_number", "pdf_page", "status", "addressee", "figure",
                          "online", *COMMON],
}


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--since", type=dt.date.fromisoformat, help="first day of the window (YYYY-MM-DD)")
    parser.add_argument("--until", type=dt.date.fromisoformat, help="last day of the window (YYYY-MM-DD)")
    parser.add_argument("--vote-days", type=int, default=VOTE_DAYS,
                        help=f"days at the end of the window covered by scrutins.csv (default {VOTE_DAYS}; 0: the whole window)")
    parser.add_argument("--court-recommendations-published", action="store_true",
                        default=os.environ.get("COURT_RECOMMENDATIONS_PUBLISHED") == "1",
                        help="the site shows the Cour's recommendations (as COURT_RECOMMENDATIONS_PUBLISHED=1 on the server)")
    parser.add_argument("--today", type=dt.date.fromisoformat, default=dt.date.today(), help=argparse.SUPPRESS)
    return parser.parse_args(argv)


class Exporter:
    def __init__(self, db: sqlite3.Connection, since: str, until: str, today: str, vote_days: int = 0) -> None:
        self.db = db
        self.since = since
        self.until = until
        week = (dt.date.fromisoformat(until) - dt.timedelta(days=vote_days - 1)).isoformat() if vote_days > 0 else since
        self.vote_since = max(since, week)
        self.today = today
        self.first = self.meta("firstDate") or since

    # -- helpers ---------------------------------------------------------------

    def q(self, sql: str, *params) -> list[sqlite3.Row]:
        return self.db.execute(sql, params).fetchall()

    def meta(self, key: str) -> str:
        row = self.db.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return json.loads(row[0]) if row else ""

    def common(self, definition: str, value, start: str, end: str, source: str) -> dict:
        return {
            "definition_id": definition, "value": value, "period_start": start, "period_end": end,
            "source_url": source, "computed_on": self.today,
        }

    def deputies(self) -> list[sqlite3.Row]:
        """Every identified deputy of the database (official acteur id; not a minister only), by group then name.

        A speaker the report names with no id (« Plusieurs députés du groupe », a misspelt name) has no row of
        its own: what it said still counts for its group."""
        rows = self.q(f"SELECT pid, name, party, acteur_id FROM politicians WHERE {AS_DEPUTY} AND acteur_id != ''")
        return sorted(rows, key=lambda row: (row["party"], row["name"], row["acteur_id"]))

    # -- 1. reactions and speech -------------------------------------------------

    def reactions(self) -> list[dict]:
        periods = [(self.since, self.until), (self.first, self.until)]
        definitions = [d[0] for d in DEFINITIONS if d[1] == "reactions_parole"]
        rows: list[dict] = []
        for start, end in periods:
            person = self._person_counts(start, end)
            for deputy in self.deputies():
                for definition in definitions:
                    rows.append({
                        "scope": "depute", "group": deputy["party"], "deputy_name": deputy["name"],
                        "deputy_id": deputy["acteur_id"],
                        **self.common(definition, person[definition].get(deputy["pid"], 0), start, end, REPORT_URL),
                    })
            group = self._group_counts(start, end)
            parties = {d["party"] for d in self.deputies()} | {p for counts in group.values() for p in counts}
            for party in sorted(p for p in parties if p and p not in NON_DEPUTY_PARTIES):
                for definition in definitions:
                    if definition == "sittings_present":
                        continue
                    rows.append({
                        "scope": "groupe", "group": party, "deputy_name": "", "deputy_id": "",
                        **self.common(definition, group[definition].get(party, 0), start, end, REPORT_URL),
                    })
        return sorted(rows, key=lambda r: (r["scope"] != "groupe", r["group"], r["deputy_name"], r["deputy_id"],
                                           r["period_start"], r["definition_id"]))

    def _counts(self, sql: str, *params) -> dict:
        return {row[0]: row[1] for row in self.q(sql, *params)}

    def _reaction_where(self) -> dict[str, str]:
        return {
            "applause_other_camps": "kind = 'applaudissement' AND other_camps >= 1",
            "applause_own_camp": "kind = 'applaudissement' AND other_camps = 0 AND groups != ''",
            "protests_other_camps": "kind = 'protestation' AND other_camps >= 1",
        }

    def _person_counts(self, start: str, end: str) -> dict[str, dict]:
        days = (start, end)
        counts = {
            "interruptions": self._counts(
                f"SELECT pid, COUNT(*) FROM interruptions WHERE pid IS NOT NULL AND {AS_DEPUTY} "
                "AND date BETWEEN ? AND ? GROUP BY pid", *days),
            "speeches": self._counts(
                f"SELECT pid, COUNT(*) FROM speeches WHERE {AS_DEPUTY} AND date BETWEEN ? AND ? GROUP BY pid", *days),
            "words_spoken": self._counts(
                f"SELECT pid, SUM(words) FROM speeches WHERE {AS_DEPUTY} AND date BETWEEN ? AND ? GROUP BY pid", *days),
            "sittings_present": self._counts(
                f"""SELECT pid, COUNT(DISTINCT session_uid) FROM (
                      SELECT pid, session_uid FROM speeches WHERE {AS_DEPUTY} AND date BETWEEN ? AND ?
                      UNION ALL
                      SELECT pid, session_uid FROM interruptions WHERE pid IS NOT NULL AND {AS_DEPUTY} AND date BETWEEN ? AND ?
                    ) GROUP BY pid""", *days, *days),
        }
        for definition, where in self._reaction_where().items():
            counts[definition] = self._counts(
                f"SELECT pid, COUNT(*) FROM reactions WHERE {where} AND {AS_DEPUTY} AND date BETWEEN ? AND ? GROUP BY pid", *days)
        return counts

    def _group_counts(self, start: str, end: str) -> dict[str, dict]:
        days = (start, end)
        counts = {
            "interruptions": self._counts(
                "SELECT party, COUNT(*) FROM interruptions WHERE pid IS NOT NULL AND date BETWEEN ? AND ? GROUP BY party", *days),
            "speeches": self._counts("SELECT party, COUNT(*) FROM speeches WHERE date BETWEEN ? AND ? GROUP BY party", *days),
            "words_spoken": self._counts("SELECT party, SUM(words) FROM speeches WHERE date BETWEEN ? AND ? GROUP BY party", *days),
        }
        for definition, where in self._reaction_where().items():
            counts[definition] = self._counts(
                f"SELECT party, COUNT(*) FROM reactions WHERE {where} AND date BETWEEN ? AND ? GROUP BY party", *days)
        return counts

    # -- 2. texts voted in the window ------------------------------------------------

    def text_votes(self, tid: int, uid: str) -> list[sqlite3.Row]:
        return self.q(
            "SELECT * FROM votes WHERE (dossier_uid = ? OR vid IN (SELECT vid FROM text_votes WHERE tid = ?)) "
            "AND date <= ? ORDER BY date, number", uid, tid, self.until)

    def recent_texts(self) -> list[sqlite3.Row]:
        texts = self.q("SELECT tid, uid, title, url FROM texts ORDER BY title, uid")
        return [t for t in texts if any(self.since <= v["date"] <= self.until for v in self.text_votes(t["tid"], t["uid"]))]

    def texts(self) -> tuple[list[dict], list[dict]]:
        rows: list[dict] = []
        linked: list[dict] = []
        names = {r["pid"]: r for r in self.q("SELECT pid, name, party, acteur_id FROM politicians")}
        for text in self.recent_texts():
            base = {"text_uid": text["uid"], "text_title": text["title"]}
            source = text["url"] or f"https://www.assemblee-nationale.fr/dyn/17/dossiers/{text['uid']}"
            period = (self.first, self.until)
            for party, n in self.q(
                "SELECT party, COUNT(*) FROM amendments WHERE dossier_uid = ? AND author_kind = 'deputy' AND party != '' "
                "AND filed_on <= ? GROUP BY party ORDER BY party", text["uid"], self.until):
                rows.append({**base, "scope": "groupe", "group": party, "deputy_name": "", "deputy_id": "",
                             **self.common("amendments_filed", n, *period, source)})
            for kind, definition, scope in (("government", "amendments_filed_government", "gouvernement"),
                                            ("committee", "amendments_filed_committee", "commission")):
                n = self.q("SELECT COUNT(*) FROM amendments WHERE dossier_uid = ? AND author_kind = ? AND filed_on <= ?",
                           text["uid"], kind, self.until)[0][0]
                rows.append({**base, "scope": scope, "group": "", "deputy_name": "", "deputy_id": "",
                             **self.common(definition, n, *period, source)})
            spoken = (
                f"FROM speeches s JOIN speech_dossiers d ON d.sid = s.sid WHERE d.dossier_uid = ? "
                f"AND s.{AS_DEPUTY} AND s.date <= ?"
            )
            for party, n, words in self.q(f"SELECT s.party, COUNT(*), SUM(s.words) {spoken} GROUP BY s.party ORDER BY s.party",
                                          text["uid"], self.until):
                for definition, value in (("text_speeches", n), ("text_words", words)):
                    rows.append({**base, "scope": "groupe", "group": party, "deputy_name": "", "deputy_id": "",
                                 **self.common(definition, value, *period, source)})
            people = self.q(f"SELECT s.pid, COUNT(*), SUM(s.words) {spoken} GROUP BY s.pid", text["uid"], self.until)
            people = [r for r in people if names[r[0]]["acteur_id"]]
            people = sorted(people, key=lambda r: (names[r[0]]["party"], names[r[0]]["name"], names[r[0]]["acteur_id"]))
            for pid, n, words in people:
                person = names[pid]
                for definition, value in (("text_speeches", n), ("text_words", words)):
                    rows.append({**base, "scope": "depute", "group": person["party"], "deputy_name": person["name"],
                                 "deputy_id": person["acteur_id"], **self.common(definition, value, *period, source)})
            for vote in self.text_votes(text["tid"], text["uid"]):
                linked.append({**base, "vote_number": vote["number"], "vote_date": vote["date"], "vote_title": vote["title"],
                               **self.common("linked_vote_adopted", vote["adopted"], vote["date"], vote["date"],
                                             f"{VOTE_URL}{vote['number']}")})
        return rows, linked

    # -- 3. votes of the window ------------------------------------------------------

    def votes(self) -> list[dict]:
        rows: list[dict] = []
        for vote in self.q("SELECT * FROM votes WHERE date BETWEEN ? AND ? ORDER BY date, number", self.vote_since, self.until):
            base = {"vote_number": vote["number"], "vote_date": vote["date"], "vote_title": vote["title"],
                    "vote_type": vote["vote_type"]}
            source = f"{VOTE_URL}{vote['number']}"
            day = (vote["date"], vote["date"])
            counts = json.loads(vote["group_counts"] or "{}")
            majority = json.loads(vote["group_majority"] or "{}")
            total = counts.get("_total", {})
            chamber = {"scope": "assemblee", "group": ""}
            pour, contre = int(total.get("pour", 0)), int(total.get("contre", 0))
            for definition, value in (("vote_adopted", vote["adopted"]), ("vote_for", pour), ("vote_against", contre),
                                      ("vote_abstention", int(total.get("abstention", 0))), ("vote_margin", pour - contre)):
                rows.append({**base, **chamber, **self.common(definition, value, *day, source)})
            positions: dict[str, dict[str, int]] = {}
            for party, position, n in self.q(
                "SELECT party, position, COUNT(*) FROM vote_positions WHERE vid = ? GROUP BY party, position", vote["vid"]):
                positions.setdefault(party, {})[position] = n
            for party in sorted(set(counts) - {"_total"} | set(majority)):
                group = counts.get(party)
                position = group_position(vote["vote_type"], group, majority.get(party, ""))
                values = []
                if group:
                    values += [("group_members", int(group.get("members", 0))), ("group_for", int(group.get("pour", 0))),
                               ("group_against", int(group.get("contre", 0))), ("group_abstention", int(group.get("abstention", 0)))]
                values.append(("group_position", position))
                if vote["vote_type"] != "MOC" and position in POSITIONS:
                    cast = positions.get(party, {})
                    comparable = sum(cast.get(p, 0) for p in POSITIONS)
                    if comparable:
                        with_group = cast.get(position, 0)
                        values += [("group_cohesion", f"{with_group / comparable:.4f}"),
                                   ("group_cohesion_with_group", with_group), ("group_cohesion_comparable", comparable)]
                for definition, value in values:
                    rows.append({**base, "scope": "groupe", "group": party, **self.common(definition, value, *day, source)})
        return rows

    # -- 4. budget -------------------------------------------------------------------

    def budget(self) -> list[dict]:
        rows: list[dict] = []
        rows += self._public_money()
        rows += self._state_missions()
        return rows

    def _budget_row(self, chart: str, year: int, code: str, label: str, definition: str, value, source: str,
                    sector: str = "", stage: str = "") -> dict:
        return {"chart": chart, "year": year, "code": code, "label": label, "sector": sector, "stage": stage,
                **self.common(definition, value, f"{year}-01-01", f"{year}-12-31", source)}

    def _public_money(self) -> list[dict]:
        if not self._has("public_spending") or not self._has("public_revenue"):
            return []
        latest = self.q(
            "SELECT MAX(year) FROM public_spending WHERE sector = 'all' AND code = 'total' "
            "AND year IN (SELECT year FROM public_revenue WHERE kind = 'borrowing')")[0][0]
        if not latest:
            return []
        spending = self.q("SELECT sector, code, label, amount, source_url FROM public_spending WHERE year = ?", latest)
        revenue = {r["kind"]: r for r in self.q("SELECT kind, amount, source_url FROM public_revenue WHERE year = ?", latest)}
        revenue_url = next((r["source_url"] for r in revenue.values() if r["source_url"]), "")
        rows: list[dict] = []
        # D'où vient l'argent: the five kinds of revenue and the borrowing.
        amounts = [max(0, revenue[k]["amount"]) if k in revenue else 0 for k in REVENUE_ORDER]
        for kind, amount, share in zip(REVENUE_ORDER, amounts, per_1000(amounts)):
            source = revenue[kind]["source_url"] if kind in revenue else revenue_url
            rows.append(self._budget_row("recettes", latest, kind, kind, "amount_eur", revenue.get(kind, {"amount": 0})["amount"], source))
            rows.append(self._budget_row("recettes", latest, kind, kind, "per_1000_eur", share, source))
        for kind in ("revenue", "spending"):
            if kind in revenue:
                rows.append(self._budget_row("recettes_totaux", latest, kind, kind, "amount_eur", revenue[kind]["amount"],
                                             revenue[kind]["source_url"]))
        for position, label, amount, source in self.q(
            "SELECT position, label, amount, source_url FROM public_taxes WHERE year = ? ORDER BY position", latest):
            rows.append(self._budget_row("principaux_impots", latest, str(position), label, "amount_eur", amount, source))
        # Où va l'argent: functions of the COFOG classification, every public body consolidated.
        total = next((r for r in spending if r["sector"] == "all" and r["code"] == "total"), None)
        if total:
            rows.append(self._budget_row("depenses_total", latest, "total", total["label"], "amount_eur", total["amount"],
                                         total["source_url"]))
        level1 = sorted((r for r in spending if r["sector"] == "all" and len(r["code"]) == 2 and r["code"].isdigit()
                         and r["amount"] > 0), key=lambda r: (-r["amount"], r["code"]))
        for row, share in zip(level1, per_1000([r["amount"] for r in level1])):
            rows.append(self._budget_row("depenses_par_fonction", latest, row["code"], row["label"], "amount_eur", row["amount"],
                                         row["source_url"]))
            rows.append(self._budget_row("depenses_par_fonction", latest, row["code"], row["label"], "per_1000_eur", share,
                                         row["source_url"]))
            groups = sorted((g for g in spending if g["sector"] == "all" and g["code"].startswith(f"{row['code']}.")
                             and g["amount"] > 0), key=lambda g: int(g["code"].split(".")[1]))
            for group in groups:
                rows.append(self._budget_row("depenses_par_fonction_detail", latest, group["code"], group["label"],
                                             "amount_eur", group["amount"], group["source_url"]))
            for sector in SECTOR_ORDER:
                found = next((s for s in spending if s["sector"] == sector and s["code"] == row["code"]), None)
                if found and found["amount"] > 0:
                    rows.append(self._budget_row("depenses_par_fonction_secteur", latest, row["code"], row["label"],
                                                 "amount_eur", found["amount"], found["source_url"], sector=sector))
        return rows

    def _state_missions(self) -> list[dict]:
        if not self._has("mission_credits") or not self._has("missions"):
            return []
        latest = self.q(
            "SELECT MAX(c.year) FROM mission_credits c JOIN missions m ON m.code = c.code "
            "WHERE m.general_budget = 1 AND c.stage IN ('plf', 'lfi')")[0][0]
        if not latest:
            return []
        voted = self.q(
            "SELECT COUNT(*) FROM mission_credits c JOIN missions m ON m.code = c.code "
            "WHERE m.general_budget = 1 AND c.year = ? AND c.stage = 'lfi'", latest)[0][0]
        stage = "lfi" if voted else "plf"
        missions = self.q(
            "SELECT m.code, m.label, c.cp, c.source_url FROM mission_credits c JOIN missions m ON m.code = c.code "
            "WHERE m.general_budget = 1 AND c.year = ? AND c.stage = ? AND c.cp > 0 ORDER BY c.cp DESC, m.code",
            latest, stage)
        rows: list[dict] = []
        for mission, share in zip(missions, per_1000([m["cp"] for m in missions])):
            for definition, value in (("state_payment_credits", mission["cp"]), ("per_1000_eur", share)):
                rows.append(self._budget_row("budget_etat_missions", latest, mission["code"], mission["label"], definition,
                                             value, mission["source_url"], stage=stage))
        return rows

    # -- 5. the Cour des comptes ---------------------------------------------------------

    def court(self, recommendations_published: bool = False) -> list[dict]:
        if not self._has("court_notes"):
            return []
        missions = {r["slug"]: r["label"] for r in self.q("SELECT slug, label FROM missions")} if self._has("missions") else {}
        documents = self.q("SELECT * FROM court_notes")
        latest = {}
        for doc in sorted(documents, key=lambda d: (d["exercise"] or 0, d["published_on"] or "", d["id"])):
            if doc["kind"] in COURT_REPORT_KINDS and not doc["mission_slug"]:
                latest[doc["kind"]] = doc["id"]
        recommendations: dict[str, list[sqlite3.Row]] = {}
        if self._has("court_recommendations"):
            for rec in self.q("SELECT * FROM court_recommendations ORDER BY note_id, number"):
                recommendations.setdefault(rec["note_id"], []).append(rec)
        rows: list[dict] = []
        for doc in sorted(documents, key=lambda d: (d["kind"] or "", d["mission_slug"], d["exercise"] or 0, d["id"])):
            slug = doc["mission_slug"] or ""
            shown = slug in missions if slug else latest.get(doc["kind"]) == doc["id"]
            year = doc["exercise"]
            period = (f"{year}-01-01", f"{year}-12-31") if year else ("", "")
            pdf = doc["pdf_url"] or ""
            base = {
                "document_kind": doc["kind"] or "", "mission_slug": slug, "mission_label": missions.get(slug, ""),
                "exercise": year or "", "document_id": doc["id"], "document_title": doc["title"] or "",
                "published_on": doc["published_on"] or "", "page_url": doc["page_url"] or "", "figure": "",
            }
            rows.append({**base, "recommendation_number": "", "pdf_page": "", "status": "", "addressee": "",
                         "online": "oui" if shown else "non",
                         **self.common("court_document", doc["title"] or "", *period, pdf or doc["page_url"] or COURT_URL)})
            for rec in recommendations.get(doc["id"], []):
                rows.append({**base, "recommendation_number": rec["number"], "pdf_page": rec["page"],
                             "status": rec["status"] or "", "addressee": rec["addressee"] or "",
                             "online": "oui" if shown and recommendations_published else "non",
                             **self.common("court_recommendation", rec["text"], *period,
                                           f"{pdf}#page={rec['page']}" if pdf else doc["page_url"] or COURT_URL)})
        return rows

    def _has(self, table: str) -> bool:
        return bool(self.q("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table))


def group_position(vote_type: str, group: dict | None, published: str) -> str:
    """The group's position as the site computes it (server/src/analytics.ts, groupPosition)."""
    if not group:
        return published or ""
    if vote_type == "MOC":
        members = int(group.get("members", 0))
        return ("pour" if int(group.get("pour", 0)) * 2 > members else "contre") if members else ""
    ranked = sorted(((int(group.get(key, 0)), key) for key in POSITIONS), key=lambda item: -item[0])
    if ranked[0][0] == 0 or ranked[0][0] == ranked[1][0]:
        return ""
    return ranked[0][1]


def per_1000(amounts: list[int]) -> list[int]:
    """Whole euros out of 1,000 by the largest remainder method (server/src/budget-data.ts, per1000Of)."""
    total = sum(amounts)
    if total <= 0:
        return [0 for _ in amounts]
    shares = [amount * 1000 // total for amount in amounts]
    missing = 1000 - sum(shares)
    by_remainder = sorted(range(len(amounts)), key=lambda i: (-((amounts[i] * 1000) % total), i))
    for index in by_remainder[:missing]:
        shares[index] += 1
    return shares


def write_csv(path: Path, columns: list[str], rows: list[dict]) -> None:
    with open(path, "w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if not args.db.exists():
        print(f"No database at {args.db}: run build_analytics_db.py first.", file=sys.stderr)
        return 1
    db = sqlite3.connect(f"file:{args.db}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    if args.until:
        until = args.until.isoformat()
    else:
        latest = db.execute("SELECT MAX(date) FROM votes").fetchone()[0] or ""
        last = db.execute("SELECT value FROM meta WHERE key = 'lastDate'").fetchone()
        until = max(latest, json.loads(last[0]) if last else "")
    since = args.since.isoformat() if args.since else (dt.date.fromisoformat(until) - dt.timedelta(days=WINDOW_DAYS - 1)).isoformat()
    exporter = Exporter(db, since, until, args.today.isoformat(), args.vote_days)
    args.out.mkdir(parents=True, exist_ok=True)
    texts, linked = exporter.texts()
    outputs = {
        "reactions_parole.csv": exporter.reactions(),
        "textes.csv": texts,
        "textes_scrutins.csv": linked,
        "scrutins.csv": exporter.votes(),
        "budget.csv": exporter.budget(),
        "constats_cour.csv": exporter.court(args.court_recommendations_published),
    }
    for name, rows in outputs.items():
        write_csv(args.out / name, REPORTS[name], rows)
    write_csv(
        args.out / "definitions.csv",
        ["definition_id", "report", "definition", "unit", "method_version", "defined_in"],
        [{"definition_id": d[0], "report": d[1], "definition": d[2], "unit": d[3], "method_version": METHOD_VERSION,
          "defined_in": d[4]} for d in DEFINITIONS],
    )
    print(f"Window {since} to {until} (votes from {exporter.vote_since}), legislature from {exporter.first}; data built on {exporter.meta('builtOn')}.")
    for name, rows in outputs.items():
        print(f"{name}: {len(rows)} rows")
    db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
