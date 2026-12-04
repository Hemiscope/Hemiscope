from __future__ import annotations

import unittest
from pathlib import Path

from analyze_themes import load_lexicon
from hearings import clean_item, hearing_items, hearing_themes, split_items

LEXICON = load_lexicon(Path(__file__).resolve().parents[1] / "themes" / "lexicon.json")


class SplitTests(unittest.TestCase):
    def test_items_glued_with_a_semicolon_or_a_dash_are_split(self) -> None:
        self.assertEqual(
            split_items(["Nomination de rapporteurs ;Audition de M. Serge Papin, ministre", "Examen – Audition de Mme Exemple"]),
            ["Nomination de rapporteurs", "Audition de M. Serge Papin, ministre", "Examen", "Audition de Mme Exemple"],
        )
        self.assertEqual(split_items(["Printemps social\rAuditions de Mme Une\r\n-- Collectif – Mme Deux"]),
                         ["Printemps social", "Auditions de Mme Une", "-- Collectif", "Mme Deux"])

    def test_a_name_glued_to_its_organisation_gets_a_separator(self) -> None:
        self.assertEqual(clean_item("– IfremerM. François Houllier, président"), "Ifremer – M. François Houllier, président")
        self.assertEqual(clean_item("Régions de FranceMme Lydie Bernard"), "Régions de France – Mme Lydie Bernard")
        self.assertEqual(clean_item("- Audition de M. X"), "Audition de M. X")


class DetectionTests(unittest.TestCase):
    def test_a_hearing_or_a_round_table_is_kept_and_procedure_is_dropped(self) -> None:
        items = hearing_items(
            ["- Nomination d'un rapporteur", "- Audition, ouverte à la presse, de M. Exemple, directeur", "Table ronde :", "- Mme Une, présidente"],
            "COMPER",
        )
        self.assertEqual(items, ["Audition, ouverte à la presse, de M. Exemple, directeur", "Table ronde :", "Mme Une, présidente"])

    def test_a_hearing_of_an_inquiry_led_by_a_standing_committee(self) -> None:
        line = ("- Dans le cadre de l’enquête sur la sécurisation des musées (article 5 ter de l’ordonnance n° 58-1100 "
                "du 17 novembre 1958), table ronde réunissant des représentants des syndicats")
        self.assertEqual(hearing_items([line], "COMPER"), [line[2:]])

    def test_a_list_of_people_is_a_hearing_in_an_inquiry_or_a_mission(self) -> None:
        self.assertEqual(hearing_items(["Coordination ruraleMme Véronique le Floc’h, présidente"], "MISINFO"),
                         ["Coordination rurale – Mme Véronique le Floc’h, présidente"])
        self.assertEqual(hearing_items(["Pr Alexis Descatha, médecin"], ""), ["Pr Alexis Descatha, médecin"])

    def test_a_bill_examined_by_a_standing_committee_is_not_a_hearing(self) -> None:
        # The rapporteur's name is not a hearing, and a standing committee needs the word.
        self.assertEqual(hearing_items(["Examen du projet de loi (M. Exemple, rapporteur)"], "COMPER"), [])
        self.assertEqual(hearing_items(["la proposition de loi visant à … (M. Exemple, rapporteur)"], "MISINFO"), [])
        self.assertEqual(hearing_items(["Mme Une, présidente de l'association"], "COMPER"), [])
        self.assertEqual(hearing_items(["nomination du Bureau ;", "désignation du rapporteur ;"], "CNPE"), [])
        self.assertEqual(hearing_items([], "CNPE"), [])


class ThemeTests(unittest.TestCase):
    def test_a_topical_organ_gives_its_themes(self) -> None:
        themes, source = hearing_themes(
            ["Audition de M. Exemple, directeur général d'une plateforme"],
            "Commission d’enquête sur les effets psychologiques de TikTok sur les mineurs",
            "CNPE",
            LEXICON,
        )
        self.assertEqual((themes, source), (["famille-enfance"], "organe"))

    def test_a_standing_committee_reads_the_hearing_line_only(self) -> None:
        themes, source = hearing_themes(
            ["Audition de Mme Exemple, ministre de l'agriculture", "M. Deux, chargé de recherche à l'université"],
            "Commission des affaires économiques",
            "COMPER",
            LEXICON,
        )
        self.assertEqual((themes, source), (["agriculture"], "objet"))

    def test_boilerplate_names_no_theme(self) -> None:
        # « ouverte à la presse » is not about the press, « commune » is not a town,
        # and « les plus élevés » are not pupils.
        self.assertEqual(hearing_themes(["Audition commune, ouverte à la presse, de M. Exemple"], "", "", LEXICON), ([], ""))
        self.assertEqual(
            hearing_themes([], "Mission d’information commune sur les revenus les plus élevés", "MISINFOCOM", LEXICON),
            ([], ""),
        )

    def test_ministry_names_are_not_the_subject(self) -> None:
        # « Souveraineté industrielle, énergétique et numérique » names the minister, not the hearing.
        minister = "Audition de M. Roland Lescure, ministre de l’Économie, des Finances et de la Souveraineté industrielle, énergétique et numérique."
        self.assertEqual(hearing_themes([minister], "", "COMPER", LEXICON), ([], ""))
        budget = "Audition de M. Bruno Le Maire, ministre de l’économie, des finances et de la souveraineté industrielle et numérique, sur la situation budgétaire 2024"
        self.assertEqual(hearing_themes([budget], "", "COMPER", LEXICON), (["budget"], "objet"))


if __name__ == "__main__":
    unittest.main()
