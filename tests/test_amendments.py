from __future__ import annotations

import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from amendments import amendment_from_json, iter_amendments, plain_paragraphs, programme_moves, summary_paragraph

FIXTURES = Path(__file__).parent / "fixtures" / "opendata"
BUDGET = Path(__file__).parent / "fixtures" / "amendments"


def load(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def load_budget(name: str) -> dict:
    return json.loads((BUDGET / name).read_text(encoding="utf-8"))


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
        # cycleDeVie.dateSort, the day the chamber decided it: ties a public vote to its amendment.
        self.assertEqual(a.decided_on, "2026-02-03")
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
        body["cycleDeVie"]["dateSort"] = nil
        body["cycleDeVie"]["etatDesTraitements"] = nil
        del body["pointeurFragmentTexte"]["division"]
        a = amendment_from_json(raw)
        self.assertEqual(a.author_kind, "committee")
        self.assertEqual(a.author_organ, "PO59047")
        self.assertEqual(a.cosigners, ("PA1",))
        self.assertEqual(a.status, "")
        self.assertEqual(a.state, "")
        self.assertEqual(a.decided_on, "")
        self.assertEqual(a.article, "")

    def test_summary_is_plain_text_first_paragraph(self) -> None:
        html = "<p>Cet amendement vise &agrave; <b>pr&eacute;ciser</b> le texte.</p><p>Second.</p>"
        self.assertEqual(summary_paragraph(html), "Cet amendement vise à préciser le texte.")
        self.assertEqual(summary_paragraph(""), "")
        self.assertEqual(summary_paragraph("<p> </p><p>Seul.</p>"), "Seul.")
        self.assertEqual(summary_paragraph("Sans balise."), "Sans balise.")
        self.assertLessEqual(len(summary_paragraph("<p>" + "mot " * 300 + "</p>", 50)), 50)

    def test_dispositif_is_plain_text_paragraphs(self) -> None:
        html = "<p>Après le mot : « travail », insérer les mots : « <i>notamment</i> ».</p><p> </p><p>Second.</p>"
        self.assertEqual(plain_paragraphs(html), "Après le mot : « travail », insérer les mots : « notamment ».\nSecond.")
        self.assertEqual(plain_paragraphs(""), "")
        self.assertLessEqual(len(plain_paragraphs("<p>" + "mot " * 600 + "</p>")), 1500)

    def test_cut_dispositif_says_it_was_cut(self) -> None:
        cut = plain_paragraphs("<p>" + "mot " * 600 + "</p>")
        self.assertTrue(cut.endswith("…"))
        self.assertLessEqual(len(cut), 1500)
        self.assertFalse(plain_paragraphs("<p>Court.</p>").endswith("…"))

    def test_amendment_keeps_its_dispositif(self) -> None:
        a = amendment_from_json(load("amendement.json"))
        self.assertTrue(a.dispositif.startswith("Après l’alinéa 25, insérer l’alinéa suivant :\n« 7 bis. Invite"))
        self.assertNotIn("<", a.dispositif)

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


class BudgetAmendmentTest(unittest.TestCase):
    def test_reads_mission_label_and_code(self) -> None:
        a = amendment_from_json(load_budget("etat_b.json"))
        self.assertEqual(a.article, "ÉTAT B")
        self.assertEqual(a.mission, "Recherche et enseignement supérieur")
        self.assertEqual(a.mission_code, "RA")
        b = amendment_from_json(load_budget("etat_b_plfr.json"))
        self.assertEqual((b.mission, b.mission_code), ("Outre-mer", "OA"))

    def test_credits_moved_sums_positive_cp_only(self) -> None:
        # +19 691 707 on one programme, -19 691 707 on another: the money moved once.
        a = amendment_from_json(load_budget("etat_b.json"))
        self.assertEqual(a.credits_moved, 19_691_707)
        raw = load_budget("etat_b.json")
        rows = raw["amendement"]["corps"]["contenuAuteur"]["dispositifAmdtCreditPLF"]["listeProgrammes"]["programme"]
        for row in rows:
            row.update(creditPaiement="0", autorisationEngagement="0")
        rows[0].update(creditPaiement="13000000", autorisationEngagement="13000000")
        rows[1].update(creditPaiement="-13000000", autorisationEngagement="-13000000")
        self.assertEqual(amendment_from_json(raw).credits_moved, 13_000_000)

    def test_plfr_uses_supplementary_cp(self) -> None:
        a = amendment_from_json(load_budget("etat_b_plfr.json"))
        self.assertEqual(a.credits_moved, 61_000_000)

    def test_single_programme_object_is_read_like_a_list(self) -> None:
        raw = load_budget("etat_b.json")
        programmes = raw["amendement"]["corps"]["contenuAuteur"]["dispositifAmdtCreditPLF"]["listeProgrammes"]
        programmes["programme"] = programmes["programme"][1]
        self.assertEqual(amendment_from_json(raw).credits_moved, 19_691_707)

    def test_programme_moves_per_programme(self) -> None:
        moves = programme_moves(load_budget("etat_b.json")["amendement"])
        self.assertEqual(len(moves), 8)
        self.assertIn(("Vie étudiante", 19_691_707, 19_691_707), moves)
        self.assertIn(("Recherches scientifiques et technologiques pluridisciplinaires", -19_691_707, -19_691_707), moves)
        plfr = programme_moves(load_budget("etat_b_plfr.json")["amendement"])
        self.assertEqual(plfr, [("Emploi outre-mer", -300_000, 61_000_000), ("Conditions de vie outre-mer", -300_000, 0)])

    def test_amendment_keeps_its_programme_moves(self) -> None:
        a = amendment_from_json(load_budget("etat_b.json"))
        self.assertEqual(len(a.programmes), 8)
        self.assertIn(("Vie étudiante", 19_691_707, 19_691_707), a.programmes)
        self.assertEqual(amendment_from_json(load("amendement.json")).programmes, ())

    def test_amendment_without_mission_visee_keeps_an_empty_mission(self) -> None:
        a = amendment_from_json(load("amendement.json"))
        self.assertEqual((a.mission, a.mission_code, a.credits_moved), ("", "", 0))
        raw = load_budget("etat_b.json")
        raw["amendement"]["pointeurFragmentTexte"]["missionVisee"] = {"@xsi:nil": "true"}
        a = amendment_from_json(raw)
        self.assertEqual((a.mission, a.mission_code), ("", ""))

    def test_missing_programme_list_gives_zero(self) -> None:
        a = amendment_from_json(load_budget("etat_g_dispositif.json"))
        self.assertEqual(a.mission_code, "AB")
        self.assertNotEqual(a.mission, "")
        self.assertEqual(a.credits_moved, 0)
        self.assertEqual(programme_moves(load_budget("etat_g_dispositif.json")["amendement"]), [])
        raw = load_budget("etat_b.json")
        raw["amendement"]["corps"]["contenuAuteur"]["dispositifAmdtCreditPLF"]["listeProgrammes"] = {"@xsi:nil": "true"}
        self.assertEqual(amendment_from_json(raw).credits_moved, 0)


if __name__ == "__main__":
    unittest.main()
