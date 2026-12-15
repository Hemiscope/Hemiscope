from __future__ import annotations

import csv
import json
import sqlite3
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from scripts import export_reports as export


SCHEMA = (Path(__file__).resolve().parents[1] / "analytics_schema.sql").read_text(encoding="utf-8")
COMMON = ["definition_id", "value", "period_start", "period_end", "source_url", "computed_on"]
RANK_WORDS = ("rank", "rang", "top", "score", "note")


def group_counts(**groups) -> str:
    total = {"pour": 0, "contre": 0, "abstention": 0}
    out = {}
    for party, (pour, contre, abstention, members) in groups.items():
        out[party] = {"pour": pour, "contre": contre, "abstention": abstention, "members": members}
        total = {"pour": total["pour"] + pour, "contre": total["contre"] + contre, "abstention": total["abstention"] + abstention}
    return json.dumps({"_total": total, **out})


def build_fixture(path: Path) -> None:
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    db.executemany("INSERT INTO meta VALUES (?, ?)", [("firstDate", '"2024-07-19"'), ("lastDate", '"2026-12-10"')])
    db.executemany(
        "INSERT INTO politicians VALUES (?, ?, ?, ?, ?)",
        [
            (1, "anne-a", "Mme Anne Alpha", "RN", "PA1"),
            (2, "bruno-b", "M. Bruno Beta", "SOC", "PA2"),
            (3, "carla-c", "Mme Carla Gamma", "SOC", "PA3"),
            (4, "denis-d", "M. Denis Delta", "GOUV", "PA4"),  # a minister: never a deputy row
            (5, "plusieurd", "Plusieurd deputes du groupe", "RN", ""),  # a misspelt collective speaker: no acteur
        ],
    )
    speeches = [
        # sid, pid, party, date, session, words
        (1, 1, "RN", "2026-12-01", "S1", 100),
        (2, 1, "RN", "2025-01-10", "S0", 50),
        (3, 2, "SOC", "2026-12-01", "S1", 30),
        (4, 2, "GOUV", "2026-12-02", "S2", 999),  # Bruno spoke as a minister: not counted as a deputy
        (5, 4, "GOUV", "2026-12-01", "S1", 400),
        (6, 5, "RN", "2026-12-01", "S1", 7),
    ]
    db.executemany(
        "INSERT INTO speeches VALUES (?, ?, ?, ?, ?, substr(?, 1, 7), ?, 'Débat', '', '', ?, ?, '')",
        [(sid, f"sp{sid}", pid, party, date, date, session, words, words) for sid, pid, party, date, session, words in speeches],
    )
    db.executemany(
        "INSERT INTO interruptions VALUES (?, ?, ?, ?, ?, 'Débat', 'Très bien !', 'très bien', 2, 1, '')",
        [
            (1, 1, "RN", "2026-12-01", "S1"),
            (2, 1, "RN", "2026-12-03", "S3"),  # a sitting where Anne only interrupted
            (3, 3, "SOC", "2025-03-01", "S9"),
            (4, None, "", "2026-12-01", "S1"),  # unnamed bench: no deputy, no group
        ],
    )
    db.executemany(
        "INSERT INTO reactions VALUES (?, ?, ?, ?, 'S1', 'Débat', ?, 'q', 'q', 'd', ?, ?, '')",
        [
            (1, 1, "RN", "2026-12-01", "applaudissement", "RN,UDR", 0),  # own camp
            (2, 1, "RN", "2026-12-01", "applaudissement", "EPR", 1),  # other camp
            (3, 1, "RN", "2026-12-01", "applaudissement", "", 0),  # no group named: neither
            (4, 2, "SOC", "2026-12-01", "protestation", "RN", 1),
            (5, 2, "SOC", "2026-12-01", "protestation", "SOC", 0),  # own camp protest: not counted
        ],
    )
    # Texts and votes.
    db.execute(
        "INSERT INTO texts VALUES (1, 'DLR1', 'Projet de loi test', 'PJL', '', '', '1', "
        "'https://www.assemblee-nationale.fr/dyn/17/dossiers/DLR1', '2026-11-30', '2026-12-02', 3, 130, 2, 10)"
    )
    db.execute(
        "INSERT INTO texts VALUES (2, 'DLR2', 'Vieux texte', 'PPL', '', '', '2', "
        "'https://www.assemblee-nationale.fr/dyn/17/dossiers/DLR2', '2025-01-01', '2025-01-02', 0, 0, 0, 0)"
    )
    db.executemany("INSERT INTO speech_dossiers VALUES (?, 'DLR1')", [(1,), (3,), (4,), (5,)])
    votes = [
        (10, "V10", 10, "2026-12-02", "l'ensemble du projet de loi test", 1, "SPO", "DLR1",
         group_counts(RN=(1, 1, 0, 2), SOC=(2, 0, 0, 2))),
        (11, "V11", 11, "2026-12-05", "l'amendement n° 3", 0, "SPO", "",
         group_counts(RN=(0, 2, 0, 2), SOC=(1, 1, 0, 2))),  # tie in SOC: no group position
        (12, "V12", 12, "2026-12-06", "la motion de censure", 0, "MOC", "", group_counts(RN=(0, 0, 0, 2), SOC=(2, 0, 0, 2))),
        (13, "V13", 13, "2025-01-02", "vieux scrutin", 1, "SPO", "DLR2", group_counts(RN=(2, 0, 0, 2))),
    ]
    db.executemany(
        "INSERT INTO votes VALUES (?, ?, ?, ?, ?, ?, ?, 0, '', '{}', ?, ?)",
        [(vid, uid, number, date, title, adopted, kind, counts, dossier) for vid, uid, number, date, title, adopted, kind, dossier, counts in votes],
    )
    db.execute("INSERT INTO text_votes VALUES (1, 11)")
    db.executemany(
        "INSERT INTO vote_positions VALUES (?, ?, ?, ?)",
        [
            (10, 1, "RN", "pour"), (10, 5, "RN", "contre"), (10, 2, "SOC", "pour"), (10, 3, "SOC", "pour"),
            (11, 1, "RN", "contre"), (11, 5, "RN", "contre"), (11, 2, "SOC", "pour"), (11, 3, "SOC", "contre"),
        ],
    )
    db.executemany(
        "INSERT INTO amendments (aid, uid, number, dossier_uid, text_ref, author_kind, pid, party, article, status, filed_on, summary, state) "
        "VALUES (?, ?, ?, ?, '', ?, ?, ?, '', '', ?, '', 'DI')",
        [
            (1, "A1", "1", "DLR1", "deputy", 1, "RN", "2026-11-20"),
            (2, "A2", "2", "DLR1", "deputy", 2, "SOC", "2026-11-21"),
            (3, "A3", "3", "DLR1", "deputy", 3, "SOC", "2026-11-21"),
            (4, "A4", "4", "DLR1", "government", None, "", "2026-11-22"),
            (5, "A5", "5", "DLR1", "deputy", 1, "RN", "2026-12-20"),  # after --until: left out
        ],
    )
    # Budget.
    insee = "https://www.insee.fr/fr/statistiques/1"
    db.executemany(
        "INSERT INTO public_spending VALUES (2025, ?, ?, ?, ?, ?)",
        [
            ("all", "total", "Total", 300, insee),
            ("all", "10", "Protection sociale", 200, insee),
            ("all", "10.2", "Vieillesse", 150, insee),
            ("all", "07", "Santé", 100, insee),
            ("central", "10", "Protection sociale", 50, insee),
            ("social_security", "10", "Protection sociale", 150, insee),
        ],
    )
    db.executemany(
        "INSERT INTO public_revenue VALUES (2025, ?, ?, ?)",
        [("taxes", 200, insee), ("contributions", 70, insee), ("borrowing", 30, insee), ("revenue", 270, insee), ("spending", 300, insee)],
    )
    db.execute("INSERT INTO public_taxes VALUES (2025, 0, 'TVA', 90, ?)", (insee,))
    db.executemany(
        "INSERT INTO missions VALUES (?, ?, ?, '', 2026, ?, '')",
        [("MDA", "Défense", "defense", 1), ("MEN", "Enseignement scolaire", "enseignement-scolaire", 1), ("M903", "Compte spécial", "compte", 0)],
    )
    budget = "https://www.budget.gouv.fr/x"
    db.executemany(
        "INSERT INTO mission_credits VALUES (?, 2026, ?, 0, ?, ?)",
        [("MDA", "lfi", 2, budget), ("MEN", "lfi", 1, budget), ("M903", "lfi", 9, budget), ("MDA", "plf", 5, budget)],
    )
    # The Cour des comptes: two mission notes (one older), an orphan note, the latest and an older report.
    cour = "https://www.ccomptes.fr/sites/default/files/"
    db.executemany(
        "INSERT INTO court_notes VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [
            ("neb-2025-defense", "Note d’analyse de l’exécution budgétaire 2025 : Défense", "note_execution", 2025, "2026-04-22",
             "defense", "https://www.ccomptes.fr/fr/publications/budget-2025", cour + "NEB-2026-Defense.pdf"),
            ("neb-2024-defense", "Note d’analyse de l’exécution budgétaire 2024 : Défense", "note_execution", 2024, "2025-04-15",
             "defense", "https://www.ccomptes.fr/fr/publications/budget-2024", cour + "NEB-2025-Defense.pdf"),
            ("neb-2025-orpheline", "Note sans page", "note_execution", 2025, "2026-04-22", "", None, None),
            ("certification-2025", "Certification des comptes de l'État - Exercice 2025", "certification", 2025, "2026-04-22", "",
             "https://www.ccomptes.fr/fr/publications/certification-2025", cour + "certification-2025.pdf"),
            ("certification-2024", "Certification des comptes de l'État - Exercice 2024", "certification", 2024, "2025-04-11", "",
             "https://www.ccomptes.fr/fr/publications/certification-2024", cour + "certification-2024.pdf"),
        ],
    )
    db.executemany(
        "INSERT INTO court_recommendations VALUES (?, ?, ?, ?, ?, ?)",
        [
            ("neb-2025-defense", 2, "Fiabiliser la programmation (recommandation réitérée).", 12, "réitérée", "ministère des armées"),
            ("neb-2025-defense", 1, "Publier le coût complet des opérations extérieures.", 11, None, None),
        ],
    )
    db.commit()
    db.close()


class ExportReportsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.db = root / "analytics.sqlite"
        build_fixture(self.db)
        self.out = root / "out"
        export.main(["--db", str(self.db), "--out", str(self.out), "--since", "2026-11-13", "--until", "2026-12-10", "--vote-days", "0",
                     "--today", "2026-12-11"])

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def read(self, name: str) -> list[dict[str, str]]:
        with open(self.out / name, encoding="utf-8", newline="") as handle:
            return list(csv.DictReader(handle))

    def rows(self, name: str, **where: str) -> list[dict[str, str]]:
        return [row for row in self.read(name) if all(row[key] == value for key, value in where.items())]

    def value(self, name: str, **where: str) -> str:
        found = self.rows(name, **where)
        self.assertEqual(len(found), 1, f"{name} {where}: {found}")
        return found[0]["value"]

    # -- every report ---------------------------------------------------------

    def test_every_report_has_the_common_columns_and_no_rank(self) -> None:
        for name in export.REPORTS:
            with self.subTest(name):
                rows = self.read(name)
                self.assertTrue(rows)
                header = list(rows[0])
                for column in COMMON:
                    self.assertIn(column, header)
                for column in header:
                    self.assertFalse(any(word in column.lower().split("_") for word in RANK_WORDS), column)
                self.assertEqual({row["computed_on"] for row in rows}, {"2026-12-11"})
                self.assertTrue(all(row["source_url"].startswith("https://") for row in rows))

    def test_every_definition_used_is_in_definitions_csv(self) -> None:
        definitions = {row["definition_id"]: row for row in self.read("definitions.csv")}
        for row in definitions.values():
            self.assertTrue(row["definition"].strip())
            self.assertEqual(row["method_version"], export.METHOD_VERSION)
        for name in export.REPORTS:
            for row in self.read(name):
                self.assertIn(row["definition_id"], definitions)

    def test_cohesion_definition_gives_the_formula(self) -> None:
        definitions = {row["definition_id"]: row["definition"] for row in self.read("definitions.csv")}
        self.assertIn("÷", definitions["group_cohesion"])

    # -- reactions and speech -------------------------------------------------

    def test_reactions_every_deputy_has_the_same_rows(self) -> None:
        rows = self.rows("reactions_parole.csv", scope="depute")
        per_deputy = Counter(row["deputy_id"] for row in rows)
        self.assertEqual(set(per_deputy), {"PA1", "PA2", "PA3"})  # the minister is not a deputy
        self.assertEqual(len(set(per_deputy.values())), 1)

    def test_reactions_counts_follow_the_site_definitions(self) -> None:
        name = "reactions_parole.csv"
        week = {"period_start": "2026-11-13", "period_end": "2026-12-10"}
        anne = {"scope": "depute", "deputy_id": "PA1", **week}
        self.assertEqual(self.value(name, definition_id="interruptions", **anne), "2")
        self.assertEqual(self.value(name, definition_id="applause_other_camps", **anne), "1")
        self.assertEqual(self.value(name, definition_id="applause_own_camp", **anne), "1")
        self.assertEqual(self.value(name, definition_id="speeches", **anne), "1")
        self.assertEqual(self.value(name, definition_id="words_spoken", **anne), "100")
        self.assertEqual(self.value(name, definition_id="sittings_present", **anne), "2")
        bruno = {"scope": "depute", "deputy_id": "PA2", **week}
        self.assertEqual(self.value(name, definition_id="protests_other_camps", **bruno), "1")
        self.assertEqual(self.value(name, definition_id="words_spoken", **bruno), "30")  # not his minister speech
        legislature = {"scope": "depute", "deputy_id": "PA1", "period_start": "2024-07-19", "period_end": "2026-12-10"}
        self.assertEqual(self.value(name, definition_id="words_spoken", **legislature), "150")
        carla = {"scope": "depute", "deputy_id": "PA3", **week}
        self.assertEqual(self.value(name, definition_id="interruptions", **carla), "0")

    def test_reactions_by_group(self) -> None:
        week = {"scope": "groupe", "period_start": "2026-11-13", "period_end": "2026-12-10"}
        self.assertEqual(self.value("reactions_parole.csv", definition_id="interruptions", group="RN", **week), "2")
        self.assertEqual(self.value("reactions_parole.csv", definition_id="words_spoken", group="SOC", **week), "30")
        # A speaker with no official id has no deputy row but counts for the group.
        self.assertEqual(self.value("reactions_parole.csv", definition_id="words_spoken", group="RN", **week), "107")
        groups = {row["group"] for row in self.rows("reactions_parole.csv", scope="groupe")}
        self.assertEqual(groups, {"RN", "SOC"})

    def test_reactions_sorted_by_group_then_name(self) -> None:
        rows = self.rows("reactions_parole.csv", scope="depute")
        keys = [(row["group"], row["deputy_name"]) for row in rows]
        self.assertEqual(keys, sorted(keys))
        self.assertEqual(rows[0]["group"], "RN")

    # -- texts ----------------------------------------------------------------

    def test_texts_voted_in_the_window_only(self) -> None:
        self.assertEqual({row["text_uid"] for row in self.read("textes.csv")}, {"DLR1"})

    def test_texts_amendments_by_group_and_interventions(self) -> None:
        name = "textes.csv"
        self.assertEqual(self.value(name, definition_id="amendments_filed", scope="groupe", group="SOC"), "2")
        self.assertEqual(self.value(name, definition_id="amendments_filed", scope="groupe", group="RN"), "1")
        self.assertEqual(self.value(name, definition_id="amendments_filed_government", scope="gouvernement"), "1")
        self.assertEqual(self.value(name, definition_id="text_speeches", scope="depute", deputy_id="PA1"), "1")
        self.assertEqual(self.value(name, definition_id="text_speeches", scope="groupe", group="SOC"), "1")
        self.assertEqual(self.rows(name, definition_id="text_speeches", deputy_id="PA4"), [])

    def test_texts_linked_votes(self) -> None:
        rows = self.read("textes_scrutins.csv")
        self.assertEqual([(row["text_uid"], row["vote_number"]) for row in rows], [("DLR1", "10"), ("DLR1", "11")])
        self.assertEqual(rows[0]["source_url"], "https://www.assemblee-nationale.fr/dyn/17/scrutins/10")

    # -- votes ----------------------------------------------------------------

    def test_votes_of_the_window(self) -> None:
        name = "scrutins.csv"
        self.assertEqual({row["vote_number"] for row in self.read(name)}, {"10", "11", "12"})
        self.assertEqual(self.value(name, vote_number="10", scope="assemblee", definition_id="vote_adopted"), "1")
        self.assertEqual(self.value(name, vote_number="10", scope="assemblee", definition_id="vote_for"), "3")
        self.assertEqual(self.value(name, vote_number="10", scope="assemblee", definition_id="vote_margin"), "2")
        self.assertEqual(self.value(name, vote_number="10", group="RN", definition_id="group_against"), "1")

    def test_votes_cover_the_last_days_of_the_window(self) -> None:
        out = Path(self.tmp.name) / "week"
        export.main(["--db", str(self.db), "--out", str(out), "--since", "2026-11-13", "--until", "2026-12-10",
                     "--vote-days", "7", "--today", "2026-12-11"])
        with open(out / "scrutins.csv", encoding="utf-8", newline="") as handle:
            numbers = {row["vote_number"] for row in csv.DictReader(handle)}
        self.assertEqual(numbers, {"11", "12"})

    def test_cohesion_same_formula_as_the_site(self) -> None:
        name = "scrutins.csv"
        self.assertEqual(self.value(name, vote_number="10", group="SOC", definition_id="group_cohesion"), "1.0000")
        self.assertEqual(self.value(name, vote_number="11", group="RN", definition_id="group_cohesion"), "1.0000")
        # A tie gives no group position, so no cohesion: nothing is filled in.
        self.assertEqual(self.rows(name, vote_number="11", group="SOC", definition_id="group_cohesion"), [])
        self.assertEqual(self.value(name, vote_number="11", group="SOC", definition_id="group_position"), "")
        # A motion of censure is left out of cohesion, as on the site.
        self.assertEqual(self.rows(name, vote_number="12", definition_id="group_cohesion"), [])
        self.assertEqual(self.value(name, vote_number="12", group="SOC", definition_id="group_position"), "pour")

    # -- budget ---------------------------------------------------------------

    def test_budget_one_row_per_item_and_shares_add_up(self) -> None:
        name = "budget.csv"
        functions = self.rows(name, chart="depenses_par_fonction", definition_id="per_1000_eur")
        self.assertEqual({row["code"]: row["value"] for row in functions}, {"10": "667", "07": "333"})
        revenue = self.rows(name, chart="recettes", definition_id="per_1000_eur")
        self.assertEqual(sum(int(row["value"]) for row in revenue), 1000)
        self.assertEqual(self.value(name, chart="depenses_par_fonction_detail", code="10.2", definition_id="amount_eur"), "150")
        self.assertEqual(self.value(name, chart="depenses_par_fonction_secteur", code="10", sector="social_security", definition_id="amount_eur"), "150")
        self.assertEqual(self.value(name, chart="principaux_impots", code="0", definition_id="amount_eur"), "90")
        self.assertTrue(all(row["source_url"].startswith("https://www.insee.fr") for row in self.rows(name, chart="recettes")))

    def test_budget_state_missions_general_budget_voted_credits(self) -> None:
        rows = self.rows("budget.csv", chart="budget_etat_missions", definition_id="per_1000_eur")
        self.assertEqual({row["code"]: row["value"] for row in rows}, {"MDA": "667", "MEN": "333"})

    # -- the Cour des comptes ---------------------------------------------------

    def test_court_one_row_per_document_and_per_recommendation(self) -> None:
        rows = self.read("constats_cour.csv")
        documents = [r["document_id"] for r in rows if r["definition_id"] == "court_document"]
        self.assertEqual(sorted(documents), sorted(["neb-2025-defense", "neb-2024-defense", "neb-2025-orpheline",
                                                    "certification-2025", "certification-2024"]))
        recommendations = self.rows("constats_cour.csv", definition_id="court_recommendation")
        self.assertEqual([r["recommendation_number"] for r in recommendations], ["1", "2"])

    def test_court_recommendation_quotes_the_text_word_for_word_with_its_page(self) -> None:
        row = self.rows("constats_cour.csv", definition_id="court_recommendation", recommendation_number="2")[0]
        self.assertEqual(row["value"], "Fiabiliser la programmation (recommandation réitérée).")
        self.assertEqual(row["source_url"], "https://www.ccomptes.fr/sites/default/files/NEB-2026-Defense.pdf#page=12")
        self.assertEqual((row["pdf_page"], row["status"], row["addressee"]), ("12", "réitérée", "ministère des armées"))
        self.assertEqual((row["mission_slug"], row["mission_label"]), ("defense", "Défense"))
        self.assertEqual((row["document_kind"], row["exercise"], row["published_on"]), ("note_execution", "2025", "2026-04-22"))
        self.assertEqual((row["period_start"], row["period_end"]), ("2025-01-01", "2025-12-31"))
        self.assertEqual(row["figure"], "")

    def test_court_online_column_follows_the_site(self) -> None:
        def online(document_id: str, definition: str = "court_document") -> str:
            return self.rows("constats_cour.csv", definition_id=definition, document_id=document_id)[0]["online"]
        # A mission note is on its mission page, whatever its year; a note without a mission page is not.
        self.assertEqual(online("neb-2025-defense"), "oui")
        self.assertEqual(online("neb-2024-defense"), "oui")
        self.assertEqual(online("neb-2025-orpheline"), "non")
        # /budget shows the latest report of each kind only.
        self.assertEqual(online("certification-2025"), "oui")
        self.assertEqual(online("certification-2024"), "non")
        # Recommendations follow the site's precision gate, off by default.
        self.assertEqual(online("neb-2025-defense", "court_recommendation"), "non")
        out = Path(self.tmp.name) / "gate"
        export.main(["--db", str(self.db), "--out", str(out), "--today", "2026-12-11", "--court-recommendations-published"])
        with open(out / "constats_cour.csv", encoding="utf-8", newline="") as handle:
            gated = [r for r in csv.DictReader(handle) if r["definition_id"] == "court_recommendation"]
        self.assertEqual({r["online"] for r in gated}, {"oui"})

    def test_court_document_row_names_the_document_and_links_it(self) -> None:
        row = self.rows("constats_cour.csv", definition_id="court_document", document_id="certification-2025")[0]
        self.assertEqual(row["value"], "Certification des comptes de l'État - Exercice 2025")
        self.assertEqual(row["source_url"], "https://www.ccomptes.fr/sites/default/files/certification-2025.pdf")
        self.assertEqual(row["page_url"], "https://www.ccomptes.fr/fr/publications/certification-2025")
        self.assertEqual(row["mission_slug"], "")
        # Without any link, the row still points to the Cour's site.
        orphan = self.rows("constats_cour.csv", definition_id="court_document", document_id="neb-2025-orpheline")[0]
        self.assertEqual(orphan["source_url"], "https://www.ccomptes.fr")

    def test_court_rows_sorted_by_document_then_number(self) -> None:
        keys = [(r["document_kind"], r["mission_slug"], r["exercise"], r["document_id"], r["definition_id"], r["recommendation_number"])
                for r in self.read("constats_cour.csv")]
        self.assertEqual(keys[:4], [
            ("certification", "", "2024", "certification-2024", "court_document", ""),
            ("certification", "", "2025", "certification-2025", "court_document", ""),
            ("note_execution", "", "2025", "neb-2025-orpheline", "court_document", ""),
            ("note_execution", "defense", "2024", "neb-2024-defense", "court_document", ""),
        ])


if __name__ == "__main__":
    unittest.main()
