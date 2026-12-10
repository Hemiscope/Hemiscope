from __future__ import annotations

import json
import tempfile
import unittest
import unittest.mock
import urllib.parse
from pathlib import Path

from scripts import collect_state_accounts as collector
from state_accounts import aggregate, read_dump


COURT = Path(__file__).resolve().parent / "fixtures" / "court"
BALANCES = json.loads((COURT / "balances_sample.json").read_text(encoding="utf-8"))
PERFORMANCE = json.loads((COURT / "performance_sample.json").read_text(encoding="utf-8"))
RAP = json.loads((COURT / "performance_rap_sample.json").read_text(encoding="utf-8"))


def fake_fetch(calls: list[str]):
    def fetch(url: str) -> list[dict]:
        calls.append(url)
        if "balances_des_comptes_etat" in url and "texte_1+is+not+null" in url:
            return [row for row in BALANCES if "texte_1" in row]
        if "balances_des_comptes_etat" in url:
            return [
                {**{k: v for k, v in row.items() if k != "sum(balance_sortie)"}, "balance_sortie": row["sum(balance_sortie)"]}
                for row in BALANCES if row.get("categorie") == "Charges"
            ]
        if "rap-2025" in url:
            return RAP
        return PERFORMANCE
    return fetch


class CollectTests(unittest.TestCase):
    def test_one_export_request_per_source_asks_the_api_to_sum(self) -> None:
        calls: list[str] = []
        rows = collector.collect(fake_fetch(calls))
        self.assertEqual(len(calls), 4)
        self.assertTrue(all("/exports/json?" in url for url in calls))
        query = urllib.parse.parse_qs(urllib.parse.urlparse(calls[0]).query)
        self.assertEqual(query["group_by"], ["annee,mission,libellemission,categorie"])
        self.assertEqual(query["where"], ["categorie='Charges'"])
        self.assertIn("sum(balance_sortie)", query["select"][0])
        self.assertEqual(len(rows["performance"]), len(PERFORMANCE) + len(RAP))

    def test_rap_rows_are_given_the_shape_of_the_historic_dataset(self) -> None:
        rows = collector.collect(fake_fetch([]))
        rap = rows["performance"][len(PERFORMANCE):]
        self.assertEqual({row["annee"] for row in rap}, {2025})
        self.assertEqual({row["code_mission"] for row in rap}, {"DA", "TB"})

    def test_what_is_written_is_what_the_builder_reads(self) -> None:
        rows = collector.collect(fake_fetch([]))
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "state" / "state-accounts.jsonl.gz"
            with unittest.mock.patch.dict(collector.MINIMUM_ROWS, {"balances": 1, "purposes": 1, "performance": 1}):
                lines = collector.write(rows, out)
            dump = read_dump(out)
            self.assertFalse(out.with_name(out.name + ".part").exists())
        self.assertEqual(lines, sum(len(items) for items in rows.values()))
        self.assertEqual(dump, rows)
        missions, charges = aggregate(dump["balances"] + dump["purposes"])
        self.assertEqual(sorted({m.code for m in missions}), ["903", "MDA", "MEC", "MTA"])
        self.assertIn(("MDA", 2025, 67489918591), charges)

    def test_a_source_with_too_few_rows_leaves_the_old_file_alone(self) -> None:
        rows = collector.collect(fake_fetch([]))
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "state-accounts.jsonl.gz"
            out.write_bytes(b"old")
            with self.assertRaises(SystemExit):
                collector.write(rows, out)
            self.assertEqual(out.read_bytes(), b"old")


if __name__ == "__main__":
    import unittest.mock  # noqa: F401

    unittest.main()
