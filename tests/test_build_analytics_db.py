from __future__ import annotations

import json
import shutil
import sqlite3
import tempfile
import unittest
import zipfile
from xml.etree import ElementTree as ET
from dataclasses import replace
from pathlib import Path

from amendments import amendment_from_json
from analyze_themes import load_jsonl, load_lexicon, run
from build_analytics_db import SCHEMA, Builder, build, sessions
from dossier_steps import parse_steps
from extract_speeches import collect_asides, extract_speeches, process_glob
from questions import question_from_json
from state_accounts import read_dump
from state_credits import load_budget_sources
from reference_data import Actor, Membership, ReferenceData
from speakers import SpeakerResolver


FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures"
LEXICON_PATH = Path(__file__).resolve().parents[1] / "themes" / "lexicon.json"
NO_OPEN_DATA = Path("/nonexistent-open-data")
# Open data for the build: the adopted dossier of tests/fixtures/opendata, plus
# the minimum around it (opendata_build): the dossier of bill 1100 debated in
# the fixture reports, two real deposit documents, one vote, and the real
# document PNREANR5L17BTC1490 with its dossier DLR5L17N51777 (the text the
# amendment fixture amends).
OPEN_DATA_FIXTURE = FIXTURE_DIR / "opendata_build"
ADOPTED = json.loads((FIXTURE_DIR / "opendata" / "dossier_adopte.json").read_text(encoding="utf-8"))["dossierParlementaire"]
ADOPTED_UID = ADOPTED["uid"]


def open_data_tree(root: Path) -> Path:
    base = root / "opendata"
    shutil.copytree(OPEN_DATA_FIXTURE, base)
    shutil.copy(
        FIXTURE_DIR / "opendata" / "dossier_adopte.json",
        base / "dossiers" / "json" / "dossierParlementaire" / f"{ADOPTED_UID}.json",
    )
    return base


OPEN_DATA_AMENDMENTS = FIXTURE_DIR / "opendata"
DEPUTY_AMENDMENT = amendment_from_json(json.loads((OPEN_DATA_AMENDMENTS / "amendement.json").read_text(encoding="utf-8")))
GOVERNMENT_AMENDMENT = amendment_from_json(
    json.loads((OPEN_DATA_AMENDMENTS / "amendement_gouvernement.json").read_text(encoding="utf-8"))
)
AMENDMENT_DOSSIER = "DLR5L17N51777"
KNOWN_COSIGNER = DEPUTY_AMENDMENT.cosigners[0]
QUESTION_FILES = ("question_qe.json", "question_qg.json")
WRITTEN_QUESTION, GOVERNMENT_QUESTION = (
    question_from_json(json.loads((OPEN_DATA_AMENDMENTS / name).read_text(encoding="utf-8"))) for name in QUESTION_FILES
)
COVERAGE_KEYS = {
    "vote_dossier", "speech_dossier", "amendment_dossier", "amendment_author", "amendment_group", "amendment_mission", "question_author",
    "court_citations", "court_notes",
}


def zip_of(path: Path, names: tuple[str, ...]) -> Path:
    """A zip holding the given fixture files of tests/fixtures/opendata, like the official archives."""
    with zipfile.ZipFile(path, "w") as zf:
        for name in names:
            zf.write(OPEN_DATA_AMENDMENTS / name, f"json/{name}")
    return path


class AmendmentTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.reference = ReferenceData(open_data_tree(Path(tmp.name)))
        # Hand-made actors (no actor record in the fixtures): the author moved from
        # "DR" to "EPR" the day before the amendment was filed.
        self.reference.actors[DEPUTY_AMENDMENT.author_acteur] = Actor(
            "", "", "", "",
            groups=[Membership("2024-07-18", "2026-01-29", "DR"), Membership("2026-01-30", "", "EPR")],
        )
        self.reference.actors[KNOWN_COSIGNER] = Actor("", "", "", "", groups=[Membership("2024-07-18", "", "GDR")])
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(SCHEMA)
        self.db.execute("INSERT INTO politicians VALUES (1, 'a', 'Author', 'EPR', ?)", (DEPUTY_AMENDMENT.author_acteur,))
        self.db.execute("INSERT INTO politicians VALUES (2, 'b', 'Cosigner', 'GDR', ?)", (KNOWN_COSIGNER,))
        self.builder = Builder(self.db, 1)

    def test_amendment_points_to_dossier_author_and_group(self) -> None:
        self.assertEqual(self.builder.add_amendments([DEPUTY_AMENDMENT], self.reference), 1)
        row = self.db.execute("SELECT dossier_uid, pid, party, filed_on FROM amendments").fetchone()
        self.assertEqual(row, (AMENDMENT_DOSSIER, 1, "EPR", "2026-01-30"))
        self.assertEqual(self.db.execute("SELECT state, decided_on FROM amendments").fetchone(), ("DI", "2026-02-03"))

    def test_build_stores_dispositif(self) -> None:
        self.builder.add_amendments([DEPUTY_AMENDMENT], self.reference)
        (dispositif,) = self.db.execute("SELECT dispositif FROM amendments").fetchone()
        self.assertEqual(dispositif, DEPUTY_AMENDMENT.dispositif)
        self.assertTrue(dispositif)

    def test_cosigners_get_their_group_and_unknown_ones_are_skipped(self) -> None:
        self.builder.add_amendments([DEPUTY_AMENDMENT], self.reference)
        self.assertEqual(self.db.execute("SELECT pid, party FROM amendment_cosigners").fetchall(), [(2, "GDR")])

    def test_unknown_text_keeps_the_amendment_without_dossier(self) -> None:
        self.builder.add_amendments([replace(DEPUTY_AMENDMENT, uid="X", text_ref="PRJLANR5L16B9999")], self.reference)
        self.assertEqual(self.db.execute("SELECT dossier_uid FROM amendments WHERE uid = 'X'").fetchone()[0], "")

    def test_duplicate_uid_is_stored_once(self) -> None:
        self.assertEqual(self.builder.add_amendments([DEPUTY_AMENDMENT, DEPUTY_AMENDMENT], self.reference), 1)
        self.assertEqual(self.builder.add_amendments([DEPUTY_AMENDMENT], self.reference), 0)

    def test_government_amendment_has_no_pid_and_no_party(self) -> None:
        self.builder.add_amendments([GOVERNMENT_AMENDMENT], self.reference)
        row = self.db.execute("SELECT pid, party FROM amendments WHERE author_kind = 'government'").fetchone()
        self.assertEqual(row, (None, ""))

    def test_committee_amendment_has_no_pid_and_no_party(self) -> None:
        committee = replace(DEPUTY_AMENDMENT, uid="C", author_kind="committee", author_organ="PO1")
        self.builder.add_amendments([committee], self.reference)
        self.assertEqual(self.db.execute("SELECT pid, party FROM amendments").fetchone(), (None, ""))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM amendment_cosigners").fetchone()[0], 1)

    def test_budget_amendment_stores_each_programme_move(self) -> None:
        moves = (("Vie étudiante", 5_000, 4_000), ("Recherche", -5_000, -4_000))
        self.builder.add_amendments([replace(DEPUTY_AMENDMENT, programmes=moves)], self.reference)
        rows = self.db.execute("SELECT position, label, ae, cp FROM amendment_programmes ORDER BY position").fetchall()
        self.assertEqual(rows, [(0, "Vie étudiante", 5_000, 4_000), (1, "Recherche", -5_000, -4_000)])

    def test_coverage_counts_matched_and_total(self) -> None:
        self.builder.add_amendments(
            [DEPUTY_AMENDMENT, replace(DEPUTY_AMENDMENT, uid="X", text_ref="inconnu")], self.reference
        )
        self.assertEqual(self.builder.join_coverage()["amendment_dossier"], {"matched": 1, "total": 2})

    def test_government_amendments_are_out_of_the_author_coverage(self) -> None:
        self.builder.add_amendments([DEPUTY_AMENDMENT, GOVERNMENT_AMENDMENT], self.reference)
        coverage = self.builder.join_coverage()
        self.assertEqual(coverage["amendment_author"], {"matched": 1, "total": 1})
        self.assertEqual(coverage["amendment_group"], {"matched": 1, "total": 1})

    def test_budget_mission_and_credits_are_stored_and_covered(self) -> None:
        budget = amendment_from_json(
            json.loads((Path(__file__).parent / "fixtures" / "amendments" / "etat_b.json").read_text(encoding="utf-8"))
        )
        self.builder.add_amendments(
            [budget, replace(budget, uid="Y", mission="", mission_code=""), replace(budget, uid="Z", article="ETAT B")],
            self.reference,
        )
        row = self.db.execute("SELECT mission, mission_code, credits_moved FROM amendments WHERE uid = ?", (budget.uid,)).fetchone()
        self.assertEqual(row, ("Recherche et enseignement supérieur", "RA", 19_691_707))
        # No mission page yet (no state accounts): none of the three état B amendments is linked to one.
        self.assertEqual(self.builder.join_coverage()["amendment_mission"], {"matched": 0, "total": 3})

    def test_court_citations_are_stored_per_speech_and_covered(self) -> None:
        raw = [
            {
                "speech_id": "S1", "date": "2025-10-20", "text": "Bonjour. La Cour des comptes a alerté ; la Cour des comptes européenne aussi.\nFin.",
                "speaker": "Jean Dupont",
            },
            {"speech_id": "S2", "date": "2025-10-21", "text": "Rien ici.", "speaker": "Jean Dupont"},
        ]
        self.builder.sids = {"S1": 1, "S2": 2}
        self.builder.add_court_citations(raw)
        self.assertEqual(
            self.db.execute("SELECT sid, ord, body, quote FROM court_citations").fetchall(),
            [(1, 0, "cour", "La Cour des comptes a alerté")],
        )
        self.assertEqual(self.builder.join_coverage()["court_citations"], {"matched": 1, "total": 2})

    def test_coverage_has_every_join_even_on_an_empty_database(self) -> None:
        coverage = self.builder.join_coverage()
        self.assertEqual(set(coverage), COVERAGE_KEYS)
        self.assertEqual(coverage["question_author"], {"matched": 0, "total": 0})


COURT_FIXTURES = FIXTURE_DIR / "court"


def state_dump() -> dict[str, list[dict]]:
    """What scripts/collect_state_accounts.py writes, made of the fixtures of tests/fixtures/court."""
    balances = json.loads((COURT_FIXTURES / "balances_sample.json").read_text(encoding="utf-8"))
    return {
        "balances": [row for row in balances if "texte_1" not in row],
        "purposes": [row for row in balances if "texte_1" in row],
        "performance": json.loads((COURT_FIXTURES / "performance_sample.json").read_text(encoding="utf-8")),
    }


class BudgetTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(SCHEMA)
        self.builder = Builder(self.db, 1)
        self.reference = ReferenceData(open_data_tree(Path(self.tmp.name)))
        budget = amendment_from_json(
            json.loads((Path(__file__).parent / "fixtures" / "amendments" / "etat_b.json").read_text(encoding="utf-8"))
        )
        self.amendments = [
            replace(budget, uid="A1", mission_code="DA", mission="Défense"),
            replace(budget, uid="A2", mission_code="EC", mission="Enseignement scolaire"),
            replace(budget, uid="A3", mission_code="", mission=""),
            replace(budget, uid="A4", mission_code="ZZ", mission="Mission d'un autre budget"),
        ]
        self.sources = tempfile.mkdtemp(dir=self.tmp.name)
        for name, fixture in (
            ("plf-2026-depenses-destination-nature.csv", "credits_plf_sample.csv"),
            ("Annexe1-Etat_CP-2025.csv", "credits_exec_sample.csv"),
            ("Annexe1-Etat_AE-2025.csv", "credits_exec_ae_sample.csv"),
        ):
            shutil.copy(COURT_FIXTURES / fixture, Path(self.sources) / name)

    def add(self, with_sources: bool = True) -> dict:
        self.builder.add_amendments(self.amendments, self.reference)
        return self.builder.add_budget(state_dump(), load_budget_sources(Path(self.sources)) if with_sources else None)

    def test_missions_charges_credits_and_indicators_are_stored(self) -> None:
        self.add()
        self.assertEqual(
            self.db.execute("SELECT code, label, slug, purpose_year FROM missions ORDER BY code").fetchall(),
            [
                ("903", "Gestion de la dette et de la trésorerie de l'État", "gestion-de-la-dette-et-de-la-tresorerie-de-l-etat", 2025),
                ("MDA", "Défense", "defense", 2025),
                ("MEC", "Enseignement scolaire", "enseignement-scolaire", 2025),
                ("MTA", "Écologie, développement et mobilité durables", "ecologie-developpement-et-mobilite-durables", 2025),
            ],
        )
        self.assertEqual(
            self.db.execute("SELECT charges FROM mission_charges WHERE code = 'MDA' AND year = 2025").fetchone(),
            (67489918591,),
        )
        self.assertEqual(
            self.db.execute("SELECT stage, source_url FROM mission_credits WHERE code = 'MEC' ORDER BY year, stage").fetchall(),
            [
                ("executed", "https://www.budget.gouv.fr/documentation/documents-budgetaires/exercice-2025/projet-loi-relatif-aux-resultats"),
                ("lfi", "https://www.budget.gouv.fr/documentation/documents-budgetaires/exercice-2025/projet-loi-relatif-aux-resultats"),
                ("plf", "https://www.budget.gouv.fr/documentation/documents-budgetaires-lois/exercice-2026/projet-loi-finances-les/plf-2026-donnees-chiffrees"),
            ],
        )
        statuses = dict(self.db.execute("SELECT status, COUNT(*) FROM mission_indicators GROUP BY status").fetchall())
        # 18 sample rows, 7 of them about "Travail et emploi", a mission this sample of accounts does not hold.
        self.assertEqual(sum(statuses.values()), 11)
        self.assertGreater(statuses["missing"], 0)

    def test_missions_carry_the_general_budget_flag_and_the_plain_phrase(self) -> None:
        self.add()
        rows = {
            code: (flag, plain)
            for code, flag, plain in self.db.execute("SELECT code, general_budget, plain FROM missions")
        }
        self.assertEqual(rows["903"], (0, ""))
        self.assertEqual(rows["MEC"][0], 1)
        self.assertEqual(rows["MEC"][1], "payer l'école, de la maternelle au lycée")

    def test_plain_codes_without_mission_and_credit_codes_without_mission_are_reported(self) -> None:
        report = self.add()
        self.assertIn("AA", report["plainWithoutMission"])
        self.assertNotIn("EC", report["plainWithoutMission"])

    def test_a_credit_code_with_no_mission_is_reported(self) -> None:
        dump = state_dump()
        dump["balances"] = [row for row in dump["balances"] if row.get("mission") != "MDA"]
        dump["purposes"] = [row for row in dump["purposes"] if row.get("mission") != "MDA"]
        self.builder.add_amendments(self.amendments, self.reference)
        report = self.builder.add_budget(dump, load_budget_sources(Path(self.sources)))
        self.assertEqual(report["creditCodesWithoutMission"], ["MDA"])

    def test_amendment_gets_the_slug_of_its_mission(self) -> None:
        self.add()
        slugs = dict(self.db.execute("SELECT uid, mission_slug FROM amendments").fetchall())
        self.assertEqual(slugs, {"A1": "defense", "A2": "enseignement-scolaire", "A3": "", "A4": ""})

    def test_mission_coverage_counts_the_amendments_linked_to_a_mission_page(self) -> None:
        self.add()
        # A1 and A2 reach a mission page; A3 declares no mission, A4 one of another budget (no page).
        self.assertEqual(self.builder.join_coverage()["amendment_mission"], {"matched": 2, "total": 4})

    def test_amendment_with_an_unknown_code_is_reported_and_one_without_code_is_not(self) -> None:
        report = self.add()
        self.assertEqual(report["amendmentCodesWithoutMission"], ["ZZ"])
        self.assertEqual(report["unmappedProgrammes"], [["363", "Compétitivité", "Plan de relance"]])
        self.assertEqual(report["unmatchedIndicatorLabels"], ["Travail et emploi"])

    def test_without_budget_files_there_are_no_credits_and_slugs_still_come_from_the_accounts(self) -> None:
        self.add(with_sources=False)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM mission_credits").fetchone()[0], 0)
        self.assertEqual(
            self.db.execute("SELECT mission_slug FROM amendments WHERE uid = 'A1'").fetchone()[0], "defense"
        )

    def test_without_state_accounts_nothing_is_stored_and_the_build_still_works(self) -> None:
        self.builder.add_amendments(self.amendments, self.reference)
        report = self.builder.add_budget({}, None)
        self.assertEqual(report["missions"], 0)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM missions").fetchone()[0], 0)
        self.assertEqual(self.db.execute("SELECT COUNT(DISTINCT mission_slug) FROM amendments").fetchone()[0], 1)

    def test_the_report_is_kept_in_meta(self) -> None:
        self.add()
        self.builder.add_meta({1: 0})
        meta = json.loads(self.db.execute("SELECT value FROM meta WHERE key = 'budgetCoverage'").fetchone()[0])
        self.assertEqual(meta["amendmentCodesWithoutMission"], ["ZZ"])
        self.assertEqual(meta["missions"], 4)

    def test_a_dump_file_is_read_back_the_same(self) -> None:
        import gzip

        path = Path(self.tmp.name) / "state-accounts.jsonl.gz"
        dump = state_dump()
        with gzip.open(path, "wt", encoding="utf-8") as handle:
            for source, rows in dump.items():
                for row in rows:
                    handle.write(json.dumps({"source": source, **row}, ensure_ascii=False) + "\n")
        self.assertEqual(read_dump(path), dump)


class QuestionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.reference = ReferenceData(NO_OPEN_DATA)
        # The written question's author moved to "EPR" on the day it was asked.
        self.reference.actors[WRITTEN_QUESTION.author_acteur] = Actor(
            "", "", "", "",
            groups=[Membership("2024-07-18", "2025-03-24", "DR"), Membership("2025-03-25", "", "EPR")],
        )
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(SCHEMA)
        self.db.execute("INSERT INTO politicians VALUES (1, 'a', 'Author', 'EPR', ?)", (WRITTEN_QUESTION.author_acteur,))
        self.builder = Builder(self.db, 1)

    def test_question_points_to_its_author_and_group_on_the_day_asked(self) -> None:
        self.assertEqual(self.builder.add_questions([WRITTEN_QUESTION], self.reference), 1)
        row = self.db.execute(
            "SELECT uid, kind, number, pid, party, asked_on, answered_on, status FROM questions"
        ).fetchone()
        self.assertEqual(row, ("QANR5L17QE5268", "QE", "5268", 1, "EPR", "2025-03-25", "2025-06-03", "REP_PUB"))

    def test_unknown_author_keeps_the_question_without_pid_or_group(self) -> None:
        self.builder.add_questions([GOVERNMENT_QUESTION], self.reference)
        self.assertEqual(self.db.execute("SELECT pid, party FROM questions").fetchone(), (None, ""))

    def test_duplicate_uid_is_stored_once(self) -> None:
        self.assertEqual(self.builder.add_questions([WRITTEN_QUESTION, WRITTEN_QUESTION], self.reference), 1)

    def test_question_author_coverage(self) -> None:
        self.builder.add_questions([WRITTEN_QUESTION, GOVERNMENT_QUESTION], self.reference)
        self.assertEqual(self.builder.join_coverage()["question_author"], {"matched": 1, "total": 2})


REAL_REPORT = FIXTURE_DIR / "real_reports" / "CRSANR5L17S2025E1N001_extract.xml"
SPEAKER, INTERRUPTER = "PA793912", "PA330909"


class AsideAttributionTests(unittest.TestCase):
    """Who an interruption or a reaction is counted for (« Ceux qui interrompent le plus », « Les plus chahutés »)."""

    def setUp(self) -> None:
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(SCHEMA)
        self.builder = Builder(self.db, 1)
        self.reference = ReferenceData(NO_OPEN_DATA)

    def actor(self, uid: str, civility: str, first: str, last: str, party: str) -> None:
        self.reference.actors[uid] = Actor(uid, civility, first, last, groups=[Membership("2024-07-18", "", party)])

    def counted(self, table: str, where: str = "1") -> list[tuple]:
        return self.db.execute(
            f"SELECT p.name, t.party, t.quote FROM {table} t LEFT JOIN politicians p ON p.pid = t.pid WHERE {where} ORDER BY t.rowid"
        ).fetchall()

    def test_real_report_counts_the_interrupter_and_the_speaker_protested_at(self) -> None:
        # M. Sylvain Carrière (LFI-NFP) has the floor; M. Vincent Descoeur (DR)
        # interrupts him from the benches; EPR deputies protest at Carrière.
        self.actor(SPEAKER, "M.", "Sylvain", "Carrière", "LFI_NFP")
        self.actor(INTERRUPTER, "M.", "Vincent", "Descoeur", "DR")
        _segments, meta = extract_speeches(str(REAL_REPORT))
        rows = collect_asides(ET.parse(REAL_REPORT).getroot(), meta)
        self.builder.add_asides(rows, SpeakerResolver(self.reference))
        self.assertEqual(
            self.counted("interruptions"),
            [("M. Vincent Descoeur", "DR", "Vous êtes prêts à faire beaucoup de choses\u00a0!")],
        )
        protests = self.db.execute(
            """SELECT p.name, r.party, r.groups, r.other_camps, r.anchor FROM reactions r JOIN politicians p ON p.pid = r.pid
               WHERE r.kind = 'protestation' ORDER BY r.rowid"""
        ).fetchall()
        self.assertTrue(protests)
        self.assertEqual({row[0] for row in protests}, {"M. Sylvain Carrière"})
        self.assertIn(("M. Sylvain Carrière", "LFI_NFP", "EPR", 1, "3826263"), protests)

    def aside(self, speaker: str, quote: str, record: str = "interruption", acteur_id: str = "") -> dict:
        row = {
            "speaker": speaker, "speaker_slug": speaker.replace(" ", "_"), "role": "", "acteur_id": acteur_id,
            "date": "2025-07-01", "session_uid": "CRTEST", "anchor": "1", "debate_topic": "", "record": record,
            "quote": quote, "norm": quote.lower(),
        }
        if record == "reaction":
            row.update(kind="protestation", detail="Protestations sur les bancs du groupe EPR.", groups=["EPR"])
        return row

    def test_a_shared_surname_needs_the_civility_and_the_first_name(self) -> None:
        # Two deputies named Martin (a homonym), one named Panot. Without the
        # official actor id, the label must name exactly one of them.
        self.actor("PA1", "M.", "Jean", "Martin", "DR")
        self.actor("PA2", "Mme", "Pascale", "Martin", "RN")
        self.actor("PA3", "M.", "Paul", "Martin", "EPR")
        self.actor("PA4", "Mme", "Mathilde", "Panot", "LFI_NFP")
        rows = [
            self.aside("M. Martin", "ambiguous surname"),
            self.aside("M. Jean Martin", "first name given"),
            self.aside("Mme Martin", "one woman named Martin"),
            self.aside("Mme Panot (LFI-NFP)", "unique surname"),
            self.aside("M. Panot", "wrong civility"),
            self.aside("Mathilde Panot", "no civility"),
            self.aside("M. Pierre Martin", "no such deputy"),
            self.aside("Un député du groupe RN", "collective"),
            self.aside("M. Martin", "ambiguous reaction", record="reaction"),
            self.aside("M. Paul Martin,", "reaction with first name", record="reaction"),
            self.aside("M. Martin", "the official id wins", acteur_id="PA3"),
        ]
        self.builder.add_asides(rows, SpeakerResolver(self.reference))
        self.assertEqual(
            self.counted("interruptions", "t.pid IS NOT NULL"),
            [
                ("M. Jean Martin", "DR", "first name given"),
                ("Mme Pascale Martin", "RN", "one woman named Martin"),
                ("Mme Mathilde Panot", "LFI_NFP", "unique surname"),
                ("M. Paul Martin", "EPR", "the official id wins"),
            ],
        )
        self.assertEqual(self.counted("reactions"), [("M. Paul Martin", "EPR", "reaction with first name")])
        # Not counted for anyone: no politician row made up from a label.
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM politicians").fetchone()[0], 4)


class SessionTests(unittest.TestCase):
    def test_summer_2024_opens_the_first_session(self) -> None:
        rows = sessions("2024-07-19", "2026-07-21")
        self.assertEqual([row["label"] for row in rows], ["Session 2024-2025", "Session 2025-2026"])
        self.assertEqual(rows[0]["from"], "2024-07-19")
        self.assertEqual(rows[1]["from"], "2025-10-01")


class BuildTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        out_dir = Path(tmp.name)
        process_glob(str(FIXTURE_DIR / "*.xml"), str(out_dir))
        speeches = load_jsonl(out_dir / "speeches.jsonl")
        _bundle, attributions = run(
            speeches, load_lexicon(LEXICON_PATH), out_dir / "by_speaker", NO_OPEN_DATA, use_relevance=False
        )
        reference = ReferenceData(open_data_tree(out_dir))
        db_path = out_dir / "analytics.sqlite"
        cls.counts = build(
            db_path,
            speeches,
            attributions,
            reference,
            SpeakerResolver(reference, out_dir / "by_speaker"),
            min_ngram_count=1,
            lexicon=LEXICON_PATH,
            asides=load_jsonl(out_dir / "asides.jsonl"),
            amendments_archive=zip_of(out_dir / "amendements.json.zip", ("amendement.json", "amendement_gouvernement.json")),
            question_archives=[
                zip_of(out_dir / "questions_ecrites.json.zip", ("question_qe.json",)),
                zip_of(out_dir / "questions_gouvernement.json.zip", ("question_qg.json",)),
                out_dir / "missing.json.zip",
            ],
        )
        cls.db = sqlite3.connect(db_path)
        cls.addClassCleanup(cls.db.close)

    def test_monthly_aggregates_add_up(self) -> None:
        db, counts = self.db, self.counts
        self.assertGreater(counts["speeches"], 0)
        self.assertEqual(db.execute("SELECT COUNT(*) FROM speeches").fetchone()[0], counts["speeches"])
        self.assertEqual(db.execute("SELECT COUNT(*) FROM speeches WHERE words < tokens").fetchone()[0], 0)
        for n in (1, 2):
            people = db.execute("SELECT SUM(total) FROM person_totals WHERE n = ?", (n,)).fetchone()[0]
            everyone = db.execute("SELECT SUM(total) FROM global_totals WHERE n = ?", (n,)).fetchone()[0]
            self.assertEqual(people, everyone)
            kept = db.execute(
                "SELECT SUM(count) FROM global_ngram_month g JOIN ngrams ng ON ng.gid = g.gid WHERE ng.n = ?", (n,)
            ).fetchone()[0]
            self.assertEqual(kept, everyone, "min count 1 keeps every n-gram")
        for table, key in (("person_ngram_month", "pid"), ("party_ngram_month", "party")):
            bad = db.execute(f"SELECT COUNT(*) FROM {table} WHERE sittings < 1 OR sittings > count").fetchone()[0]
            self.assertEqual(bad, 0, f"{table}: a phrase is said at least once per sitting it is counted in")
        # No phrase can be said by someone in more sittings than they spoke in.
        overflow = db.execute(
            """SELECT COUNT(*) FROM (
                 SELECT m.pid, m.n, m.gid, SUM(m.sittings) AS sittings,
                        (SELECT COUNT(DISTINCT session_uid) FROM speeches s WHERE s.pid = m.pid) AS spoke
                 FROM person_ngram_month m GROUP BY m.pid, m.n, m.gid
               ) WHERE sittings > spoke"""
        ).fetchone()[0]
        self.assertEqual(overflow, 0)
        multi = db.execute("SELECT MAX(sittings) FROM person_ngram_month").fetchone()[0]
        self.assertGreaterEqual(multi, 1)
        meta = {key: json.loads(value) for key, value in db.execute("SELECT key, value FROM meta")}
        self.assertEqual(meta["months"], sorted(meta["months"]))
        self.assertEqual(meta["stanceVoteAgreement"], {"compared": 0, "agreeing": 0})
        themes = {row["id"]: row for row in meta["themes"]}
        self.assertEqual(themes["fin-de-vie"]["parent"], "social")
        self.assertEqual(themes["social"]["type"], "domain")
        attributed = db.execute("SELECT COUNT(DISTINCT theme) FROM theme_attributions").fetchone()[0]
        self.assertGreater(attributed, 0)
        self.assertGreaterEqual(db.execute("SELECT COUNT(*) FROM interruptions WHERE keep = 1").fetchone()[0], 1)
        self.assertEqual(db.execute("SELECT COUNT(*) FROM interruptions WHERE quote LIKE '%conclure%'").fetchone()[0], 0)
        self.assertEqual(
            db.execute("SELECT keep FROM interruptions WHERE quote LIKE '%demande la parole%'").fetchone()[0],
            0,
        )
        self.assertEqual(
            db.execute("SELECT groups, other_camps FROM reactions WHERE quote LIKE 'Monsieur Wauquiez%'").fetchone(),
            ("DR,LFI_NFP", 1),
        )
        self.assertEqual(db.execute("SELECT other_camps FROM reactions WHERE quote LIKE 'Nous défendons%'").fetchone()[0], 0)
        self.assertGreater(db.execute("SELECT COALESCE(SUM(words), 0) FROM global_style_month").fetchone()[0], 0)
        self.assertGreaterEqual(db.execute("SELECT COUNT(*) FROM mentions").fetchone()[0], 1)

    def test_links_keep_the_paragraph_anchor_of_the_report(self) -> None:
        db = self.db
        self.assertEqual(
            db.execute("SELECT anchor FROM speeches WHERE speech_id LIKE '%Olivier_Falorni%'").fetchone()[0], "210"
        )
        self.assertEqual(db.execute("SELECT anchor FROM interruptions WHERE quote = 'C''est une blague !'").fetchone()[0], "502")
        self.assertEqual(db.execute("SELECT anchor FROM reactions WHERE quote LIKE 'Monsieur Wauquiez%'").fetchone()[0], "501")
        self.assertEqual(db.execute("SELECT anchor FROM mentions WHERE quote LIKE '%Wauquiez%'").fetchone()[0], "501")

    def test_the_adopted_dossier_has_its_steps_and_flags(self) -> None:
        db = self.db
        steps = db.execute("SELECT COUNT(*) FROM dossier_steps WHERE dossier_uid = ?", (ADOPTED_UID,)).fetchone()[0]
        self.assertEqual(steps, len(parse_steps(ADOPTED["actesLegislatifs"])))
        self.assertNotEqual(db.execute("SELECT promulgated FROM dossiers WHERE uid = ?", (ADOPTED_UID,)).fetchone()[0], "")
        row = db.execute("SELECT kind, url, accelerated, cmp FROM dossiers WHERE uid = ?", (ADOPTED_UID,)).fetchone()
        self.assertEqual(row, ("proposition", f"https://www.assemblee-nationale.fr/dyn/17/dossiers/{ADOPTED_UID}", 1, 1))
        # Authors come from the first deposited document (the Senate bill).
        self.assertEqual(
            db.execute("SELECT acteur_id, role FROM dossier_authors WHERE dossier_uid = ? ORDER BY acteur_id", (ADOPTED_UID,)).fetchall(),
            [("PA775226", "author"), ("PA775250", "author")],
        )

    def test_a_vote_points_to_its_dossier_uid(self) -> None:
        # VTANR5L17V9001 is a minimal vote written for this test: its title
        # names the adopted dossier, which dossier_for_vote matches by title.
        db = self.db
        uid, title = db.execute("SELECT dossier_uid, dossier_title FROM votes WHERE dossier_title != '' LIMIT 1").fetchone()
        self.assertEqual(db.execute("SELECT title FROM dossiers WHERE uid = ?", (uid,)).fetchone()[0], title)

    def test_a_speech_with_a_bill_number_points_to_its_dossier(self) -> None:
        db = self.db
        self.assertGreater(db.execute("SELECT COUNT(*) FROM speech_dossiers").fetchone()[0], 0)
        self.assertEqual(
            {row[0] for row in db.execute("SELECT dossier_uid FROM speech_dossiers")}, {"DLR5L17N51670"}
        )


    def test_a_vote_whose_detail_misses_the_official_tally_is_counted(self) -> None:
        # VTANR5L17V9001 gives an official « pour » and no nominative list.
        self.assertEqual(self.counts["vote_tally_gaps"], 1)

    def test_amendments_and_questions_are_counted(self) -> None:
        self.assertEqual((self.counts["amendments"], self.counts["questions"]), (2, 2))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM questions").fetchone()[0], 2)

    def test_coverage_is_written_to_meta(self) -> None:
        raw = self.db.execute("SELECT value FROM meta WHERE key = 'joinCoverage'").fetchone()[0]
        meta = json.loads(raw)
        self.assertEqual(set(meta), COVERAGE_KEYS)
        self.assertEqual(meta["amendment_dossier"], {"matched": 1, "total": 2})
        self.assertEqual(meta["question_author"]["total"], 2)
        votes = self.db.execute("SELECT COUNT(*) FROM votes").fetchone()[0]
        self.assertEqual(meta["vote_dossier"]["total"], votes)
        self.assertGreaterEqual(meta["vote_dossier"]["matched"], 1)
        self.assertGreaterEqual(meta["speech_dossier"]["matched"], 1)

    def test_build_without_the_new_archives_still_works(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            reference = ReferenceData(open_data_tree(root))
            counts = build(root / "analytics.sqlite", [], [], reference, SpeakerResolver(reference, root / "by_speaker"))
        self.assertEqual((counts["amendments"], counts["questions"]), (0, 0))


class PublicFinanceTests(unittest.TestCase):
    def test_insee_tables_are_stored_with_their_source(self) -> None:
        from tests.test_public_finance import T3201, T3217, T3307, xlsx

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name, rows in (("T_3307_fr.xlsx", T3307), ("t_3201_fr.xlsx", T3201), ("t_3217_fr.xlsx", T3217)):
                (root / name).write_bytes(xlsx(rows))
            reference = ReferenceData(open_data_tree(root))
            out = root / "analytics.sqlite"
            counts = build(out, [], [], reference, SpeakerResolver(reference, root / "by_speaker"), public_finance=root)
            db = sqlite3.connect(out)
            self.addCleanup(db.close)
            self.assertGreater(counts["public_spending"], 0)
            self.assertEqual(
                db.execute("SELECT amount, source_url FROM public_spending WHERE year = 2025 AND sector = 'all' AND code = '10.2'").fetchone(),
                (405_893_000_000, "https://www.insee.fr/fr/statistiques/8988847"),
            )
            self.assertEqual(
                db.execute("SELECT amount FROM public_revenue WHERE year = 2025 AND kind = 'borrowing'").fetchone()[0], 151_600_000_000
            )
            self.assertEqual(
                db.execute("SELECT position, label FROM public_taxes WHERE year = 2025 ORDER BY position LIMIT 2").fetchall(),
                [(0, "Taxe sur la valeur ajoutée (TVA)"), (1, "Contribution sociale généralisée (CSG)")],
            )


class MotivesBuildTests(unittest.TestCase):
    def test_the_excerpt_of_each_exposé_is_stored_with_its_page(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / "motives.jsonl"
            row = {"dossier": "DLR5L17N54608", "document": "PRJLSNR5S479B0801", "author": "government",
                   "url": "https://www.senat.fr/leg/exposes-des-motifs/pjl25-801-expose.html",
                   "paragraphs": ["Le titre Ier porte sur les mesures d'accélération de la construction."]}
            known = {**row, "dossier": "DLR5L17N51670", "document": "PIONANR5L17B1100", "author": "author",
                     "url": "https://www.assemblee-nationale.fr/dyn/opendata/PIONANR5L17B1100.html"}
            # DLR5L17N54608 is not a dossier of this tree: its row is skipped.
            path.write_text(json.dumps(row, ensure_ascii=False) + "\n" + json.dumps(known, ensure_ascii=False) + "\n", encoding="utf-8")
            reference = ReferenceData(open_data_tree(root))
            out = root / "analytics.sqlite"
            counts = build(out, [], [], reference, SpeakerResolver(reference, root / "by_speaker"), motives=path)
            db = sqlite3.connect(out)
            self.addCleanup(db.close)
            self.assertEqual(counts["motives"], 1)
            stored = db.execute("SELECT dossier_uid, document_uid, author_kind, url, excerpt FROM dossier_motives").fetchall()
            self.assertEqual(stored, [("DLR5L17N51670", "PIONANR5L17B1100", "author", known["url"], json.dumps(row["paragraphs"], ensure_ascii=False))])

    def test_no_motives_file_means_no_exposé(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            reference = ReferenceData(open_data_tree(root))
            out = root / "analytics.sqlite"
            counts = build(out, [], [], reference, SpeakerResolver(reference, root / "by_speaker"), motives=root / "none.jsonl")
            db = sqlite3.connect(out)
            self.addCleanup(db.close)
            self.assertEqual(counts["motives"], 0)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM dossier_motives").fetchone(), (0,))


class PetitionsBuildTests(unittest.TestCase):
    def test_petitions_are_stored_with_the_survey_date(self) -> None:
        import os
        from datetime import datetime

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            csv_path = root / "petitions.csv"
            shutil.copy(FIXTURE_DIR / "petitions" / "petitions.csv", csv_path)
            stamp = datetime(2026, 12, 14, 3, 0).timestamp()
            os.utime(csv_path, (stamp, stamp))
            reference = ReferenceData(open_data_tree(root))
            out = root / "analytics.sqlite"
            counts = build(out, [], [], reference, SpeakerResolver(reference, root / "by_speaker"), petitions=csv_path)
            db = sqlite3.connect(out)
            self.addCleanup(db.close)
            self.assertEqual(counts["petitions"], 4)
            meta = dict(db.execute("SELECT key, value FROM meta").fetchall())
            self.assertEqual(json.loads(meta["petitionsUpdated"]), "2026-12-14")

    def test_no_petition_file_means_no_petition(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            reference = ReferenceData(open_data_tree(root))
            out = root / "analytics.sqlite"
            counts = build(out, [], [], reference, SpeakerResolver(reference, root / "by_speaker"), petitions=root / "none.csv")
            db = sqlite3.connect(out)
            self.addCleanup(db.close)
            self.assertEqual(counts["petitions"], 0)
            self.assertIsNone(db.execute("SELECT value FROM meta WHERE key = 'petitionsUpdated'").fetchone())


class StanceVoteAgreementTests(unittest.TestCase):
    def test_joint_debates_are_not_compared_with_one_bill(self) -> None:
        db = sqlite3.connect(":memory:")
        db.executescript(SCHEMA)
        speech = "INSERT INTO speeches VALUES (?, ?, 1, 'HOR', '2026-02-25', '2026-02', 'S1', ?, '', '', 100, 100, '')"
        db.execute(speech, (1, "a", "Soins palliatifs"))
        db.execute(speech, (2, "b", "Accompagnement et soins palliatifs \u2013 Droit à l’aide à mourir"))
        for sid in (1, 2):
            db.execute(
                "INSERT INTO theme_attributions VALUES (?, 'fin-de-vie', 'social', 'debate', NULL, '', '', 'Soins palliatifs')",
                (sid,),
            )
            db.execute("INSERT INTO stances VALUES (?, 'fin-de-vie', 'defavorable', 1, 'rule', 'je voterai contre ce texte')", (sid,))
        db.execute(
            "INSERT INTO votes VALUES (1, 'V1', 1, '2026-02-25', 'ensemble', 1, 'SPS', 1, 'Soins palliatifs', '{}', '{}', '')"
        )
        db.execute("INSERT INTO vote_positions VALUES (1, 1, 'HOR', 'pour')")
        self.assertEqual(Builder(db, 1).stance_vote_agreement(), {"compared": 1, "agreeing": 0})


if __name__ == "__main__":
    unittest.main()
