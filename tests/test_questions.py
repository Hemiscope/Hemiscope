from __future__ import annotations

import copy
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from questions import question_from_json, iter_questions

FIXTURES = Path(__file__).parent / "fixtures" / "opendata"
DATE = r"^\d{4}-\d{2}-\d{2}$"
NIL = {"@xmlns:xsi": "http://www.w3.org/2001/XMLSchema-instance", "@xsi:nil": "true"}


def load(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def drop_answer(raw: dict) -> None:
    raw["question"]["textesReponse"] = None
    raw["question"]["cloture"] = None


class QuestionsTest(unittest.TestCase):
    def test_written_question_with_answer(self) -> None:
        q = question_from_json(load("question_qe.json"))
        self.assertEqual((q.uid, q.kind, q.number), ("QANR5L17QE5268", "QE", "5268"))
        self.assertEqual(q.author_acteur, "PA721764")
        self.assertRegex(q.asked_on, DATE)
        self.assertRegex(q.answered_on, DATE)
        self.assertLessEqual(q.asked_on, q.answered_on)
        self.assertTrue(q.ministry.startswith("Ministère de l’économie"))
        self.assertEqual(
            q.subject, "commerce et artisanat : Révision de la terminologie des diamants synthétiques"
        )
        self.assertEqual(q.status, "REP_PUB")

    def test_open_question_has_no_answer_date(self) -> None:
        raw = load("question_qe.json")
        drop_answer(raw)
        q = question_from_json(raw)
        self.assertEqual((q.answered_on, q.status), ("", ""))
        self.assertRegex(q.asked_on, DATE)

    def test_published_answer_without_text_date_uses_closure_date(self) -> None:
        raw = load("question_qe.json")
        closure_date = raw["question"]["cloture"]["dateCloture"]
        raw["question"]["textesReponse"] = None
        q = question_from_json(raw)
        self.assertEqual((q.status, q.answered_on), ("REP_PUB", closure_date))
        raw["question"]["cloture"]["codeCloture"] = "AU"
        self.assertEqual(question_from_json(raw).answered_on, "")

    def test_government_question(self) -> None:
        q = question_from_json(load("question_qg.json"))
        self.assertEqual(q.kind, "QG")
        self.assertEqual(q.asked_on, "2025-02-12")
        self.assertEqual(q.ministry, "Ministère des outre-mer")

    def test_lists_and_nil_values(self) -> None:
        raw = load("question_qe.json")
        body = raw["question"]
        body["textesQuestion"]["texteQuestion"] = [
            body["textesQuestion"]["texteQuestion"],
            {"infoJO": {"dateJO": "2030-01-01"}},
        ]
        body["minAttribs"]["minAttrib"] = [
            {"denomination": {"developpe": "Ancien ministère"}},
            body["minAttribs"]["minAttrib"],
        ]
        body["indexationAN"]["analyses"] = NIL
        q = question_from_json(raw)
        self.assertRegex(q.asked_on, DATE)
        self.assertNotEqual(q.asked_on, "2030-01-01")
        self.assertTrue(q.ministry.startswith("Ministère de l’économie"))
        self.assertEqual(q.subject, "commerce et artisanat")
        body["minAttribs"] = NIL
        body["minInt"] = NIL
        self.assertEqual(question_from_json(copy.deepcopy(raw)).ministry, "")

    def test_ministry_falls_back_to_addressee(self) -> None:
        raw = load("question_qe.json")
        raw["question"]["minAttribs"] = None
        self.assertTrue(question_from_json(raw).ministry.startswith("Ministère de l’économie"))

    def test_iter_questions_reads_zip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "q.json.zip"
            with zipfile.ZipFile(path, "w") as zf:
                zf.writestr("json/a.json", json.dumps(load("question_qe.json")))
                zf.writestr("json/b.json", json.dumps(load("question_qg.json")))
            self.assertEqual([q.kind for q in iter_questions(path)], ["QE", "QG"])


if __name__ == "__main__":
    unittest.main()
