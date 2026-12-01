from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from dossier_steps import DossierStep
from reference_data import ReferenceData

NIL = {"@xmlns:xsi": "http://www.w3.org/2001/XMLSchema-instance", "@xsi:nil": "true"}


def write_dossier(directory: Path, uid: str, legislature: str, title: str, **extra: object) -> None:
    raw = {
        "uid": uid,
        "legislature": legislature,
        "titreDossier": {"titre": title},
        "procedureParlementaire": {"libelle": "Projet de loi ordinaire"},
        **extra,
    }
    (directory / f"{uid}.json").write_text(json.dumps({"dossierParlementaire": raw}), encoding="utf-8")


def write_document(directory: Path, uid: str, dossier_uid: str, title: str, **extra: object) -> None:
    raw = {"uid": uid, "dossierRef": dossier_uid, "titres": {"titrePrincipal": title}, **extra}
    (directory / f"{uid}.json").write_text(json.dumps({"document": raw}), encoding="utf-8")


def deposited(day: str) -> dict:
    return {"chrono": {"dateDepot": f"{day}T00:00:00.000+01:00"}}


def authors(*refs: tuple[str, str]) -> dict:
    return {"auteur": [{"acteur": {"acteurRef": ref, "qualite": quality}} for ref, quality in refs]}


def cosigners(*refs: tuple[str, object]) -> dict:
    return {"coSignataire": [{"acteur": {"acteurRef": ref}, "dateRetraitCosignature": withdrawn} for ref, withdrawn in refs]}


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

    def test_documents_point_to_their_dossier(self) -> None:
        reference = self.reference()
        self.assertEqual(reference.document_to_dossier["PRJLANR5L17BTC1191"], "DLR5L16N2")
        self.assertEqual(reference.document_to_dossier["PRJLANR5L16B1000"], "DLR5L16N2")
        self.assertEqual(reference.document_to_dossier["PRJLANR5L17B0100"], "DLR5L17N1")
        self.assertNotIn("PRJLANR5L16B2000", reference.document_to_dossier)  # dossier jamais repris

    def test_resumed_dossier_is_found_by_title_too(self) -> None:
        dossier = self.reference().dossier_for_title("Projet de loi relatif à la Simplification de la vie économique")
        self.assertEqual(dossier.uid, "DLR5L16N2")


class DossierFieldsTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.dossiers = self.base / "dossiers" / "json" / "dossierParlementaire"
        self.documents = self.base / "dossiers" / "json" / "document"
        self.dossiers.mkdir(parents=True)
        self.documents.mkdir(parents=True)

    def procedure(self, libelle: str) -> dict:
        return {"procedureParlementaire": {"libelle": libelle}}

    def test_kind_comes_from_the_procedure(self) -> None:
        cases = {
            "DLR5L17N1": ("Projet de loi ordinaire", "projet"),
            "DLR5L17N2": ("Proposition de loi ordinaire", "proposition"),
            "DLR5L17N3": ("Résolution", "resolution"),
            "DLR5L17N4": ("Résolution Article 34-1", "resolution"),
            "DLR5L17N5": ("Proposition de résolution européenne", "resolution"),
            "DLR5L17N6": ("Commission d'enquête", ""),
        }
        for uid, (libelle, _kind) in cases.items():
            write_dossier(self.dossiers, uid, "17", f"Titre {uid}", **self.procedure(libelle))
        reference = ReferenceData(self.base)
        self.assertEqual({uid: reference.dossiers[uid].kind for uid in cases}, {uid: kind for uid, (_, kind) in cases.items()})

    def test_projet_ou_proposition_is_told_by_its_deposited_text(self) -> None:
        libelle = "Projet ou proposition de loi constitutionnelle"
        write_dossier(self.dossiers, "DLR5L17N1", "17", "Une proposition constitutionnelle", **self.procedure(libelle))
        write_document(self.documents, "PIONANR5L17B0001", "DLR5L17N1", "proposition", cycleDeVie=deposited("2025-01-01"))
        write_dossier(self.dossiers, "DLR5L17N2", "17", "Un projet constitutionnel", **self.procedure(libelle))
        write_document(self.documents, "AVCEANR5L17B0002", "DLR5L17N2", "avis", cycleDeVie=deposited("2025-01-01"))
        write_document(self.documents, "PRJLANR5L17B0002", "DLR5L17N2", "projet", cycleDeVie=deposited("2025-01-01"))
        write_dossier(self.dossiers, "DLR5L17N3", "17", "Sans texte déposé", **self.procedure(libelle))
        reference = ReferenceData(self.base)
        self.assertEqual(reference.dossiers["DLR5L17N1"].kind, "proposition")
        self.assertEqual(reference.dossiers["DLR5L17N2"].kind, "projet")
        self.assertEqual(reference.dossiers["DLR5L17N3"].kind, "")

    def test_authors_and_cosigners_come_from_the_first_deposited_document(self) -> None:
        write_dossier(
            self.dossiers, "DLR5L17N1", "17", "Une proposition",
            initiateur={"acteurs": {"acteur": {"acteurRef": "PA1", "mandatRef": "PM1"}}},
        )
        write_document(
            self.documents, "PIONANR5L17B0001", "DLR5L17N1", "proposition",
            cycleDeVie=deposited("2025-01-01"),
            auteurs={"auteur": {"acteur": {"acteurRef": "PA1", "qualite": "auteur"}}},
            coSignataires=cosigners(("PA2", None), ("PA3", NIL), ("PA4", "2025-02-01+01:00"), ("PA1", None)),
        )
        # A later report of the same dossier: its rapporteurs are not authors.
        write_document(
            self.documents, "RAPPANR5L17B0002", "DLR5L17N1", "rapport",
            cycleDeVie=deposited("2025-03-01"), auteurs=authors(("PA9", "rapporteur")),
        )
        dossier = ReferenceData(self.base).dossiers["DLR5L17N1"]
        self.assertEqual(dossier.authors, ["PA1"])
        self.assertEqual(dossier.cosigners, ["PA2", "PA3"])

    def test_authors_fall_back_on_the_initiator(self) -> None:
        write_dossier(
            self.dossiers, "DLR5L17N1", "17", "Un rapport",
            initiateur={"acteurs": {"acteur": [{"acteurRef": "PA1"}, {"acteurRef": "PA2"}]}},
        )
        write_document(
            self.documents, "RINFANR5L17B0001", "DLR5L17N1", "rapport",
            cycleDeVie=deposited("2025-01-01"), auteurs=authors(("PA9", "rapporteur")),
        )
        write_dossier(self.dossiers, "DLR5L17N2", "17", "Sans initiateur", initiateur=None)
        write_dossier(self.dossiers, "DLR5L17N3", "17", "Initiateur vide", initiateur=NIL)
        reference = ReferenceData(self.base)
        self.assertEqual(reference.dossiers["DLR5L17N1"].authors, ["PA1", "PA2"])
        self.assertEqual(reference.dossiers["DLR5L17N1"].cosigners, [])
        self.assertEqual(reference.dossiers["DLR5L17N2"].authors, [])
        self.assertEqual(reference.dossiers["DLR5L17N3"].authors, [])

    def test_steps_are_read_from_the_acts(self) -> None:
        acts = {
            "acteLegislatif": {
                "codeActe": "AN1",
                "dateActe": NIL,
                "actesLegislatifs": {
                    "acteLegislatif": {
                        "codeActe": "AN1-DEPOT",
                        "dateActe": "2025-03-11T00:00:00.000+01:00",
                        "libelleActe": {"nomCanonique": "1er dépôt d'une initiative."},
                        "organeRef": "PO838901",
                    }
                },
            }
        }
        write_dossier(self.dossiers, "DLR5L17N1", "17", "Une proposition", actesLegislatifs=acts)
        steps = ReferenceData(self.base).dossiers["DLR5L17N1"].steps
        self.assertEqual(
            steps,
            [
                DossierStep("AN1-DEPOT", "AN", "2025-03-11", "1er dépôt d'une initiative.", "PO838901"),
                DossierStep("AN1", "AN", "", "", ""),
            ],
        )


if __name__ == "__main__":
    unittest.main()
