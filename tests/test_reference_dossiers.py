from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from reference_data import ReferenceData


def write_dossier(directory: Path, uid: str, legislature: str, title: str) -> None:
    raw = {
        "uid": uid,
        "legislature": legislature,
        "titreDossier": {"titre": title},
        "procedureParlementaire": {"libelle": "Projet de loi ordinaire"},
    }
    (directory / f"{uid}.json").write_text(json.dumps({"dossierParlementaire": raw}), encoding="utf-8")


def write_document(directory: Path, uid: str, dossier_uid: str, title: str) -> None:
    raw = {"uid": uid, "dossierRef": dossier_uid, "titres": {"titrePrincipal": title}}
    (directory / f"{uid}.json").write_text(json.dumps({"document": raw}), encoding="utf-8")


class CarriedOverDossierTests(unittest.TestCase):
    def reference(self) -> ReferenceData:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name) / "dossiers" / "json"
        dossiers = base / "dossierParlementaire"
        documents = base / "document"
        dossiers.mkdir(parents=True)
        documents.mkdir(parents=True)
        write_dossier(dossiers, "DLR5L17N1", "17", "Projet de loi de finances pour 2027")
        write_document(documents, "PRJLANR5L17B0100", "DLR5L17N1", "Projet de loi de finances pour 2027")
        # Opened in the 16th, taken up again in the 17th: counts.
        write_dossier(dossiers, "DLR5L16N2", "16", "Simplification de la vie économique")
        write_document(documents, "PRJLANR5L16B1000", "DLR5L16N2", "Simplification de la vie économique")
        write_document(documents, "PRJLANR5L17BTC1191", "DLR5L16N2", "Simplification de la vie économique")
        # Opened in the 16th and never resumed: stays out.
        write_dossier(dossiers, "DLR5L16N3", "16", "Un ancien projet resté sans suite")
        write_document(documents, "PRJLANR5L16B2000", "DLR5L16N3", "Un ancien projet resté sans suite")
        return ReferenceData(Path(tmp.name))

    def test_resumed_dossier_is_found_by_its_17th_legislature_number(self) -> None:
        dossier = self.reference().dossier_for_bill("1191")
        self.assertIsNotNone(dossier)
        self.assertEqual(dossier.uid, "DLR5L16N2")
        self.assertEqual(dossier.title, "Simplification de la vie économique")

    def test_dossier_of_the_17th_legislature_is_unchanged(self) -> None:
        dossier = self.reference().dossier_for_bill("100")
        self.assertEqual(dossier.uid, "DLR5L17N1")

    def test_old_dossier_without_a_17th_document_stays_out(self) -> None:
        reference = self.reference()
        self.assertNotIn("DLR5L16N3", reference.dossiers)
        self.assertIsNone(reference.dossier_for_bill("2000"))

    def test_resumed_dossier_is_found_by_title_too(self) -> None:
        dossier = self.reference().dossier_for_title("Projet de loi relatif à la Simplification de la vie économique")
        self.assertEqual(dossier.uid, "DLR5L16N2")


if __name__ == "__main__":
    unittest.main()
