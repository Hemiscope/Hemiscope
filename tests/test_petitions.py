from __future__ import annotations

import sqlite3
import tempfile
import unittest
from pathlib import Path

from build_analytics_db import SCHEMA, Builder
from petitions import MASKED_TITLE, load_masked, load_petitions

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "petitions" / "petitions.csv"
DOMAINS = [
    {"id": "lois", "committee": "Commission des lois"},
    {"id": "social", "committee": "Commission des affaires sociales"},
]


class LoadPetitionsTests(unittest.TestCase):
    def test_keeps_the_current_legislature_filed_with_a_committee(self) -> None:
        rows = load_petitions(FIXTURE, DOMAINS)
        self.assertEqual([row["id"] for row in rows], [5001, 5002, 5003, 5006])
        first = rows[0]
        self.assertEqual(first["title"], "Pour un meilleur accès aux soins en zone rurale")
        self.assertEqual(first["filed_on"], "2026-03-02")
        self.assertEqual(first["signatures"], 125000)
        self.assertEqual(first["committee"], "Commission des affaires sociales")
        self.assertEqual(first["domain"], "social")
        self.assertEqual(first["url"], "https://petitions.assemblee-nationale.fr/initiatives/i-5001")
        # The long official name of the Commission des lois maps to its domain.
        self.assertEqual(rows[2]["domain"], "lois")

    def test_never_keeps_the_description_nor_the_status(self) -> None:
        for row in load_petitions(FIXTURE, DOMAINS):
            self.assertEqual(set(row), {"id", "title", "filed_on", "signatures", "committee", "domain", "url"})

    def test_a_masked_title_is_replaced_and_the_rest_kept(self) -> None:
        rows = {row["id"]: row for row in load_petitions(FIXTURE, DOMAINS, masked={5006})}
        self.assertEqual(rows[5006]["title"], MASKED_TITLE)
        self.assertEqual(rows[5006]["signatures"], 40)
        self.assertEqual(rows[5006]["url"], "https://petitions.assemblee-nationale.fr/initiatives/i-5006")
        self.assertNotEqual(rows[5001]["title"], MASKED_TITLE)

    def test_the_shipped_list_masks_the_titles_of_the_entry_review(self) -> None:
        # HEM-85: titles that impute an offence, judge or name a private person, or identify a minor.
        reviewed = {8396, 5462, 3872, 2896, 3244, 3605, 4316, 3603, 7458, 8057, 2674, 6171, 6242}
        self.assertLessEqual(reviewed, load_masked())

    def test_masked_list_reads_ids_and_skips_comments(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "masked.txt"
            path.write_text("# a comment\n5006  # reason, date\n\n12\n", encoding="utf-8")
            self.assertEqual(load_masked(path), {5006, 12})
            self.assertEqual(load_masked(Path(tmp) / "missing.txt"), set())


class BuilderPetitionsTests(unittest.TestCase):
    def test_rows_and_update_date_are_stored(self) -> None:
        db = sqlite3.connect(":memory:")
        db.executescript(SCHEMA)
        builder = Builder(db, 5)
        count = builder.add_petitions(load_petitions(FIXTURE, DOMAINS), "2026-12-14")
        self.assertEqual(count, 4)
        self.assertEqual(
            db.execute("SELECT id, domain, signatures FROM petitions ORDER BY filed_on DESC, id DESC").fetchall()[0],
            (5006, "social", 40),
        )
        self.assertEqual(builder.petitions_updated, "2026-12-14")

    def test_no_file_means_no_rows_and_no_date(self) -> None:
        db = sqlite3.connect(":memory:")
        db.executescript(SCHEMA)
        builder = Builder(db, 5)
        self.assertEqual(builder.add_petitions([], None), 0)
        self.assertIsNone(builder.petitions_updated)


if __name__ == "__main__":
    unittest.main()
