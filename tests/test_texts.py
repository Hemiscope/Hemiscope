from __future__ import annotations

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from build_analytics_db import SCHEMA, Builder
from reference_data import ReferenceData
from texts import group_speeches, split_bill_numbers, texts_of_speech


def write_dossier(directory: Path, uid: str, legislature: str, title: str, procedure: str) -> None:
    raw = {
        "uid": uid,
        "legislature": legislature,
        "titreDossier": {"titre": title, "titreChemin": uid.lower()},
        "procedureParlementaire": {"libelle": procedure},
    }
    (directory / f"{uid}.json").write_text(json.dumps({"dossierParlementaire": raw}), encoding="utf-8")


def write_document(directory: Path, uid: str, dossier_uid: str, title: str) -> None:
    raw = {"uid": uid, "dossierRef": dossier_uid, "titres": {"titrePrincipal": title}}
    (directory / f"{uid}.json").write_text(json.dumps({"document": raw}), encoding="utf-8")


def speech(speech_id: str, date: str, bill_number: str = "", point_title: str = "", words: int = 10) -> dict:
    return {
        "speech_id": speech_id,
        "date": date,
        "bill_number": bill_number,
        "point_title": point_title,
        "debate_topic": point_title,
        "normalized_text": " ".join(["mot"] * words),
    }


class TextsTestCase(unittest.TestCase):
    def reference(self) -> ReferenceData:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name) / "dossiers" / "json"
        dossiers = base / "dossierParlementaire"
        documents = base / "document"
        dossiers.mkdir(parents=True)
        documents.mkdir(parents=True)
        write_dossier(dossiers, "DLR5L17N1", "17", "Projet de loi de finances pour 2027", "Projet de loi de finances")
        write_document(documents, "PRJLANR5L17B0100", "DLR5L17N1", "Projet de loi de finances pour 2027")
        write_dossier(dossiers, "DLR5L16N2", "16", "Simplification de la vie économique", "Projet de loi ordinaire")
        write_document(documents, "PRJLANR5L17BTC1191", "DLR5L16N2", "Simplification de la vie économique")
        return ReferenceData(Path(tmp.name))


class GroupingTests(TextsTestCase):
    def test_bill_numbers_ignore_padding_and_repeats(self) -> None:
        self.assertEqual(split_bill_numbers("0100, 100,1191"), ["100", "1191"])
        self.assertEqual(split_bill_numbers(""), [])

    def test_a_joint_discussion_counts_for_each_text(self) -> None:
        keys = [key for key, *_ in texts_of_speech(self.reference(), speech("a", "2026-10-06", "100,1191"))]
        self.assertEqual(sorted(keys), ["DLR5L16N2", "DLR5L17N1"])

    def test_title_is_used_when_the_debate_has_no_number(self) -> None:
        found = texts_of_speech(
            self.reference(), speech("a", "2026-10-06", point_title="Projet de loi de finances pour 2027")
        )
        self.assertEqual([key for key, *_ in found], ["DLR5L17N1"])

    def test_unplaced_number_still_makes_a_text_without_link(self) -> None:
        groups = group_speeches(self.reference(), [speech("a", "2026-10-06", "3059", "Droit à l’aide à mourir")])
        group = groups["N3059"]
        self.assertEqual(group.title, "Droit à l’aide à mourir")
        self.assertEqual(group.url, "")

    def test_sittings_without_a_text_belong_to_none(self) -> None:
        groups = group_speeches(self.reference(), [speech("a", "2026-10-06", point_title="Questions au gouvernement")])
        self.assertEqual(groups, {})

    def test_official_link_comes_from_the_dossier(self) -> None:
        groups = group_speeches(self.reference(), [speech("a", "2026-10-06", "100")])
        self.assertEqual(groups["DLR5L17N1"].url, "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n1")


class BuilderTests(TextsTestCase):
    def builder(self) -> Builder:
        db = sqlite3.connect(":memory:")
        db.executescript(SCHEMA)
        return Builder(db)

    def test_texts_days_votes_and_final_vote(self) -> None:
        builder = self.builder()
        rows = [
            speech("s1", "2026-10-06", "100", words=10),
            speech("s2", "2026-10-06", "100", words=5),
            speech("s3", "2026-10-07", "100", words=7),
            speech("s4", "2026-10-07", point_title="Questions au gouvernement"),
        ]
        for sid, (row, pid) in enumerate(zip(rows, (1, 2, 1, 3)), start=1):
            builder.sids[row["speech_id"]] = sid
            builder.speech_pid[row["speech_id"]] = pid
        for vid, (date, number, title) in enumerate(
            [("2026-10-20", 5, "l'article 3"), ("2026-11-04", 9, "l'ensemble du projet de loi"),
             ("2026-11-02", 8, "l'ensemble de la première partie")],
            start=1,
        ):
            builder.db.execute(
                "INSERT INTO votes VALUES (?, ?, ?, ?, ?, 1, 'SPS', 0, '', '{}', '{}', 'DLR5L17N1')",
                (vid, f"V{vid}", number, date, title),
            )
            builder.vote_texts[vid] = ("DLR5L17N1", title.startswith("l'ensemble"))
        builder.db.execute(
            "INSERT INTO votes VALUES (4, 'V4', 1, '2026-10-01', 'autre', 1, 'SPS', 0, '', '{}', '{}', '')"
        )
        count = builder.add_texts(self.reference(), rows)
        self.assertEqual(count, 1)
        text = builder.db.execute(
            "SELECT uid, procedure, first_date, last_date, speeches, words, speakers, final_vid FROM texts"
        ).fetchone()
        self.assertEqual(text, ("DLR5L17N1", "Projet de loi de finances", "2026-10-06", "2026-10-07", 3, 22, 2, 2))
        days = builder.db.execute("SELECT date, speeches, words FROM text_days ORDER BY date").fetchall()
        self.assertEqual(days, [("2026-10-06", 2, 15), ("2026-10-07", 1, 7)])
        votes = [row[0] for row in builder.db.execute("SELECT vid FROM text_votes ORDER BY vid")]
        self.assertEqual(votes, [1, 2, 3], "the vote of another text is not attached")

    def test_themes_the_title_names_are_kept(self) -> None:
        builder = self.builder()
        builder.sids["s1"] = 1
        builder.speech_pid["s1"] = 1
        titles = []

        def title_themes(title: str) -> list[str]:
            titles.append(title)
            return ["budget-etat", "finances"]

        builder.add_texts(self.reference(), [speech("s1", "2026-10-06", "100")], title_themes)
        self.assertEqual(titles, ["Projet de loi de finances pour 2027"])
        rows = builder.db.execute("SELECT tid, theme FROM text_themes ORDER BY theme").fetchall()
        self.assertEqual(rows, [(1, "budget-etat"), (1, "finances")])

    def test_speeches_the_database_dropped_are_not_counted(self) -> None:
        builder = self.builder()
        rows = [speech("s1", "2026-10-06", "100"), speech("lost", "2026-10-06", "100")]
        builder.sids["s1"] = 1
        builder.speech_pid["s1"] = 1
        builder.add_texts(self.reference(), rows)
        self.assertEqual(builder.db.execute("SELECT speeches FROM texts").fetchone()[0], 1)

    def test_descriptions_are_attached_by_uid(self) -> None:
        builder = self.builder()
        builder.sids["s1"] = 1
        builder.speech_pid["s1"] = 1
        builder.add_texts(self.reference(), [speech("s1", "2026-10-06", "100")])
        added = builder.add_descriptions([
            {"uid": "DLR5L17N1", "provides": ["Fixe les recettes."], "questions": [], "model": "m",
             "prompt_version": "v1", "source_hash": "h", "generated_on": "2026-11-16", "review": "approved"},
            {"uid": "unknown", "provides": ["x"]},
        ])
        self.assertEqual(added, 1)
        row = builder.db.execute("SELECT provides, review FROM text_descriptions").fetchone()
        self.assertEqual((json.loads(row[0]), row[1]), (["Fixe les recettes."], "approved"))


if __name__ == "__main__":
    unittest.main()
