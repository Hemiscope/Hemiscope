from __future__ import annotations

import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from amendments import amendment_from_json, iter_amendments, summary_paragraph

FIXTURES = Path(__file__).parent / "fixtures" / "opendata"


def load(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


class AmendmentsTest(unittest.TestCase):
    def test_deputy_amendment_fields(self) -> None:
        a = amendment_from_json(load("amendement.json"))
        self.assertEqual(a.author_kind, "deputy")
        self.assertTrue(a.author_acteur.startswith("PA"))
        self.assertEqual(a.author_organ, "PO845439")
        self.assertGreaterEqual(len(a.cosigners), 1)
        self.assertEqual(a.article, "Article unique")
        self.assertEqual(a.status, "Adopté")
        self.assertEqual(a.state, "DI")
        self.assertRegex(a.filed_on, r"^\d{4}-\d{2}-\d{2}$")
        self.assertLessEqual(len(a.summary), 500)
        self.assertNotIn("<", a.summary)

    def test_government_amendment_has_no_deputy(self) -> None:
        a = amendment_from_json(load("amendement_gouvernement.json"))
        self.assertEqual(a.author_kind, "government")
        self.assertEqual(a.author_acteur, "")
        self.assertEqual(a.author_organ, "")
        self.assertEqual(a.cosigners, ())
        self.assertEqual(a.text_ref, "PIONANR5L17BTC1357")

    def test_rapporteur_is_committee_and_nil_values_are_empty(self) -> None:
        raw = load("amendement.json")
        nil = {"@xsi:nil": "true"}
        body = raw["amendement"]
        body["signataires"]["auteur"].update(
            typeAuteur="Rapporteur", groupePolitiqueRef=nil, auteurRapporteurOrganeRef="PO59047"
        )
        body["signataires"]["cosignataires"] = {"acteurRef": "PA1"}
        body["cycleDeVie"]["sort"] = nil
        body["cycleDeVie"]["etatDesTraitements"] = nil
        del body["pointeurFragmentTexte"]["division"]
        a = amendment_from_json(raw)
        self.assertEqual(a.author_kind, "committee")
        self.assertEqual(a.author_organ, "PO59047")
        self.assertEqual(a.cosigners, ("PA1",))
        self.assertEqual(a.status, "")
        self.assertEqual(a.state, "")
        self.assertEqual(a.article, "")

    def test_summary_is_plain_text_first_paragraph(self) -> None:
        html = "<p>Cet amendement vise &agrave; <b>pr&eacute;ciser</b> le texte.</p><p>Second.</p>"
        self.assertEqual(summary_paragraph(html), "Cet amendement vise à préciser le texte.")
        self.assertEqual(summary_paragraph(""), "")
        self.assertEqual(summary_paragraph("<p> </p><p>Seul.</p>"), "Seul.")
        self.assertEqual(summary_paragraph("Sans balise."), "Sans balise.")
        self.assertLessEqual(len(summary_paragraph("<p>" + "mot " * 300 + "</p>", 50)), 50)

    def test_archive_is_read_without_extraction(self) -> None:
        deputy, government = load("amendement.json"), load("amendement_gouvernement.json")
        uid_1, uid_2 = deputy["amendement"]["uid"], government["amendement"]["uid"]
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "amendements.json.zip"
            with zipfile.ZipFile(archive, "w") as zf:
                zf.writestr("json/DLR1/T1/a.json", json.dumps(deputy))
                zf.writestr("json/DLR1/T1/b.json", json.dumps(government))
                zf.writestr("json/DLR2/T2/c.json", json.dumps(deputy))
                zf.writestr("json/DLR2/readme.txt", "ignored")
            self.assertEqual([a.uid for a in iter_amendments(archive)], [uid_1, uid_2, uid_1])
            self.assertEqual(sorted(p.name for p in Path(tmp).iterdir()), ["amendements.json.zip"])


if __name__ == "__main__":
    unittest.main()
