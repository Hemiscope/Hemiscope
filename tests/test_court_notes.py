from __future__ import annotations

import gzip
import importlib.util
import json
import sqlite3
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

from build_analytics_db import SCHEMA, Builder
from court_notes import (
    Recommendation,
    extract_recommendations,
    join_lines,
    legal_terms,
    load_label_codes,
    mission_key,
    parse_listing,
    read_pdf_pages,
    resolve_mission_slugs,
    seed_urls,
)

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "court"
BASE = "https://www.ccomptes.fr/fr/publications/le-budget-de-letat-en-2025-resultats-et-gestion"

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "collect_court_notes.py"
spec = importlib.util.spec_from_file_location("collect_court_notes", SCRIPT)
collect_court_notes = importlib.util.module_from_spec(spec)
sys.modules["collect_court_notes"] = collect_court_notes
spec.loader.exec_module(collect_court_notes)


def fixture_pages() -> list[str]:
    """Pages 8, 41 and 54 of the note on the Justice mission (2025): see SOURCES.md."""
    return json.loads((FIXTURES / "neb-court-pages.json").read_text(encoding="utf-8"))


class ListingTests(unittest.TestCase):
    def test_listing_gives_notes_with_exercise_and_mission(self) -> None:
        refs = parse_listing((FIXTURES / "listing.html").read_text(encoding="utf-8"), BASE)
        by_id = {ref.id: ref for ref in refs}
        defense = by_id["neb-2025-defense"]
        self.assertEqual(
            (defense.kind, defense.exercise, defense.published_on, defense.mission_label),
            ("note_execution", 2025, "2026-04-22", "Défense"),
        )
        # The PDF link is absolute, and the page is the one the Cour prints as canonical.
        self.assertEqual(defense.pdf_url, "https://www.ccomptes.fr/sites/default/files/2026-07/NEB-2026-Defense.pdf")
        self.assertEqual(defense.page_url, BASE)
        # The label stays as the Cour prints it, typographic apostrophe included.
        self.assertIn("Avances à l’audiovisuel public", {ref.mission_label for ref in refs})
        report = by_id["budget_etat-2025"]
        self.assertEqual((report.kind, report.mission_label), ("budget_etat", ""))
        self.assertEqual(report.pdf_url, "https://www.ccomptes.fr/sites/default/files/2026-04/20260422-RBDE-2025_0.pdf")
        # The summary is a digest of the report, not a note of its own.
        self.assertEqual(len(refs), 8)
        self.assertEqual(sum(ref.kind == "note_execution" for ref in refs), 7)

    def test_older_layout_links_documents_by_number(self) -> None:
        refs = parse_listing((FIXTURES / "listing-2023.html").read_text(encoding="utf-8"), BASE)
        by_id = {ref.id: ref for ref in refs}
        self.assertEqual(
            {ref.exercise for ref in refs}, {2023}
        )
        self.assertEqual(by_id["neb-2023-travail-et-emploi"].mission_label, "Travail et emploi")
        self.assertEqual(by_id["neb-2023-travail-et-emploi"].published_on, "2024-04-17")
        self.assertTrue(by_id["neb-2023-action-exterieure-de-l-etat"].pdf_url.startswith("https://www.ccomptes.fr/fr/documents/"))

    def test_documents_listed_after_the_notes_are_not_notes(self) -> None:
        def block(href: str, label: str) -> str:
            return f'<div class="links-with-buttons"><a href="{href}" class="btn" data-document="{label}">Lire</a></div>'

        html = (
            "<html><head><title>Le budget de l’État en 2024 - Résultats et gestion | Cour des comptes</title></head><body>"
            '<p><time class="date section" datetime="2025-04-16">x</time></p>'
            '<h2 class="field__item paragraph-titre title_chapter"> Notes d’analyse de l’exécution budgétaire </h2>'
            + block("/sites/default/files/2025-04/NEB-2024-Justice.pdf", "Justice")
            + block("/fr/documents/70001", "Culture")
            + block("/sites/default/files/2025-04/20250416-communique-RBDE-2024.pdf", "Le budget de l’État en 2024 - Résultats et gestion, communiqué")
            + block("/sites/default/files/2025-04/Open%20data_RBDE.zip", "Données Le budget de l’État en 2024 - Résultats et gestion")
            + block("/sites/default/files/2025-04/20250416-conf-presse.pdf", "Présentation à la presse du rapport")
            + "</body></html>"
        )
        refs = parse_listing(html, BASE)
        self.assertEqual([ref.mission_label for ref in refs], ["Justice", "Culture"])

    def test_other_pages_of_the_site_are_not_notes(self) -> None:
        html = "<html><head><title>Commune de Rezé | Cour des comptes</title></head><body></body></html>"
        self.assertEqual(parse_listing(html, "https://www.ccomptes.fr/fr/publications/commune-de-reze"), [])
        # The European court and the National Assembly's accounts share words with the notes.
        for title in (
            "Certification des comptes de l&#039;Assemblée nationale - Exercice 2025",
            "Le budget de l’Union européenne en 2025",
        ):
            html = f"<html><head><title>{title} | Cour des comptes</title></head><body></body></html>"
            self.assertEqual(parse_listing(html, BASE), [])

    def test_certification_and_public_finances_pages_give_their_report(self) -> None:
        def page(title: str, day: str) -> str:
            return (
                f"<html><head><title>{title} | Cour des comptes</title></head><body><p><time class=\"date section\" "
                f"datetime=\"{day}\">x</time></p><div class=\"links-with-buttons\"><a href=\"/sites/default/files/r.pdf\" "
                "class=\"btn\" data-document=\"Rapport\">Lire</a></div></body></html>"
            )

        certification = parse_listing(page("Certification des comptes de l&#039;État - Exercice 2025", "2026-04-22"), BASE)
        self.assertEqual([(r.kind, r.exercise, r.id) for r in certification], [("certification", 2025, "certification-2025")])
        # The 2023 certification has its year before "de l’État" in its title.
        older = parse_listing(page("Certification des comptes 2023 de l&#039;État", "2024-04-17"), BASE)
        self.assertEqual([(r.kind, r.exercise) for r in older], [("certification", 2023)])
        # The report on public finances is published in June or July: its exercise is that of its year.
        finances = parse_listing(page("La situation et les perspectives des finances publiques", "2026-06-25"), BASE)
        self.assertEqual([(r.kind, r.exercise) for r in finances], [("finances_publiques", 2026)])

    def test_sitemap_gives_the_pages_of_the_notes_from_2023(self) -> None:
        sitemap = "\n".join(
            f"<url><loc>https://www.ccomptes.fr/fr/publications/{slug}</loc><lastmod>{day}</lastmod></url>"
            for slug, day in (
                ("le-budget-de-letat-en-2025-resultats-et-gestion", "2026-04-22T10:00:00+02:00"),
                ("le-budget-de-letat-en-2022-resultats-et-gestion", "2023-04-13T10:00:00+02:00"),
                ("certification-des-comptes-de-letat-exercice-2024", "2025-04-16T10:00:00+02:00"),
                ("certification-des-comptes-2023-de-letat", "2025-09-30T15:33:34+02:00"),
                ("certification-des-comptes-2022-de-letat", "2025-09-10T16:39:01+02:00"),
                ("certification-des-comptes-de-lassemblee-nationale-exercice-2025", "2026-04-22T10:00:00+02:00"),
                ("la-situation-et-les-perspectives-des-finances-publiques-17", "2026-06-25T10:00:00+02:00"),
                ("la-situation-et-les-perspectives-des-finances-publiques-9", "2022-07-01T10:00:00+02:00"),
                ("commune-de-reze-loire-atlantique", "2026-12-09T10:00:00+02:00"),
            )
        )
        self.assertEqual(
            seed_urls(sitemap, 2023),
            [
                "https://www.ccomptes.fr/fr/publications/la-situation-et-les-perspectives-des-finances-publiques-17",
                "https://www.ccomptes.fr/fr/publications/le-budget-de-letat-en-2025-resultats-et-gestion",
                "https://www.ccomptes.fr/fr/publications/certification-des-comptes-2023-de-letat",
                "https://www.ccomptes.fr/fr/publications/certification-des-comptes-de-letat-exercice-2024",
            ],
        )

    def test_legal_terms_are_read_from_the_legal_notice(self) -> None:
        html = (
            "<main><h2>Cookies</h2><p>Des cookies.</p><h2>Crédits et reproduction des contenus</h2>"
            "<p>La reproduction des contenus de ce site est autorisée, sous réserve du respect de la mention explicite "
            "du site www.ccomptes.fr.</p><p>Sauf mention contraire, les logos sont la propriété de la Cour.</p></main>"
        )
        terms = legal_terms(html)
        self.assertIn("reproduction des contenus de ce site est autorisée", terms)
        self.assertNotIn("Cookies", terms)


class RecommendationTests(unittest.TestCase):
    def test_recommendation_numbered_with_addressee(self) -> None:
        pages = [
            "Recommandations \n1. (Reformulée) Finaliser le schéma de stratégie immobilière  (SG du \nministère de la justice, direction du budget). \n"
        ]
        # The text is what is printed after the number: label, addressee and full stop included.
        self.assertEqual(
            extract_recommendations(pages),
            [
                Recommendation(
                    1,
                    "(Reformulée) Finaliser le schéma de stratégie immobilière (SG du ministère de la justice, direction du budget).",
                    1, "reformulée", "SG du ministère de la justice, direction du budget",
                )
            ],
        )
        # The longer form of the older reports: the number, then the addressee, then the text.
        body = ["Texte.\nRecommandation n° 2 (ministère de la culture) : Mettre en place les outils\nde pilotage des emplois.\n\nSuite du texte.\n"]
        self.assertEqual(
            extract_recommendations(body),
            [Recommendation(2, "(ministère de la culture) : Mettre en place les outils de pilotage des emplois.", 1, None, "ministère de la culture")],
        )

    def test_summary_list_and_body_are_not_counted_twice(self) -> None:
        found = extract_recommendations(fixture_pages())
        self.assertEqual([item.number for item in found], [1, 2, 3])
        # The body version wins: 1 starts on page 2 (the summary is on page 1), 2 and 3 on page 3.
        self.assertEqual([item.page for item in found], [2, 3, 3])
        self.assertEqual(
            found[0].text,
            "(Reformulée) (SG du ministère de la justice, direction du budget) : Finaliser l’adoption du schéma pluriannuel "
            "de stratégie immobilière (SPSI) ministériel et l’articuler avec une trajectoire de financement arbitrée dans un "
            "cadre interministériel, en priorisant les projets d’ici la fin du premier semestre 2026.",
        )
        self.assertEqual((found[0].status, found[0].addressee), ("reformulée", "SG du ministère de la justice, direction du budget"))
        # The body writes the second one in lower case and ends it with a semicolon: both stay as printed.
        self.assertTrue(found[1].text.startswith("dresser d’ici fin 2026 un bilan"))
        self.assertTrue(found[1].text.endswith("(direction des services judiciaires) ;"))
        self.assertEqual((found[1].status, found[1].addressee), (None, "direction des services judiciaires"))
        self.assertEqual(found[2].addressee, "SGMJ, DACG, DGAP, DB")

    def test_text_is_verbatim_and_labels_go_to_status(self) -> None:
        # Seen in the notes of 2025: with its parentheses, with one missing, and followed by a colon without any.
        pages = [
            "La Cour formule les recommandations suivantes :\n"
            "1. Recommandation réitérée) : ne pas recourir aux décrets de transfert (direction du budget) ;\n"
            "2. (Recommandation réitérée) : revoir les modalités de financement (RPROG 122, direction du budget) \n"
            "3. Recommandation nouvelle : en respectant la justification au premier euro (direction du budget).\n"
            "4. (Recommandation reformulée et maintenue) Adopter un indicateur (DGAP).\n"
            "5. établir un inventaire chiffré des économies, rappelant les totaux,\n"
            "(recommandation nouvelle) ;\n"
        ]
        found = extract_recommendations(pages)
        self.assertEqual(
            [item.text for item in found],
            [
                "Recommandation réitérée) : ne pas recourir aux décrets de transfert (direction du budget) ;",
                "(Recommandation réitérée) : revoir les modalités de financement (RPROG 122, direction du budget)",
                "Recommandation nouvelle : en respectant la justification au premier euro (direction du budget).",
                "(Recommandation reformulée et maintenue) Adopter un indicateur (DGAP).",
                "établir un inventaire chiffré des économies, rappelant les totaux, (recommandation nouvelle) ;",
            ],
        )
        self.assertEqual(
            [(item.status, item.addressee) for item in found],
            [
                ("réitérée", "direction du budget"),
                ("réitérée", "RPROG 122, direction du budget"),
                ("nouvelle", "direction du budget"),
                ("reformulée et maintenue", "DGAP"),
                ("nouvelle", None),
            ],
        )

    def test_headings_of_the_body_in_the_older_reports(self) -> None:
        # The introduction under "Récapitulatif des recommandations" may take a few lines; the body's heading
        # may follow a clause and may be cut over two lines.
        pages = [
            "Récapitulatif  des recommandations  \nIndépendamment des recommandations qu’elle sera amenée à \n"
            "présenter dans le cadre des revues de dépense, la Cour formule sept \nrecommandations destinées à améliorer la \n"
            "gestion budgétaire de l’État dès 2024. \n1. Limiter strictement les reports de crédits (recommandation réitérée). \n",
            "Texte. Comme en 2022, la Cour réitère la \nrecommandation suivante :  \n"
            "4. présenter les éléments justifiant les estimations (recommandation réitérée) ; \n"
            "S’agissant de la TVA, la Cour formule une nouvelle recommandation : \n"
            "5. chiffrer de nouveau les dépenses fiscales (recommandation nouvelle). \n"
            "La recommandation n° 1 est relative au respect du principe d’annualité.\n",
        ]
        self.assertEqual(
            extract_recommendations(pages),
            [
                Recommendation(1, "Limiter strictement les reports de crédits (recommandation réitérée).", 1, "réitérée", None),
                Recommendation(4, "présenter les éléments justifiant les estimations (recommandation réitérée) ;", 2, "réitérée", None),
                Recommendation(5, "chiffrer de nouveau les dépenses fiscales (recommandation nouvelle).", 2, "nouvelle", None),
            ],
        )

    def test_summary_alone_is_kept_with_its_page(self) -> None:
        pages = ["Sommaire", "Récapitulatif  des recommandations \n1. Supprimer la provision. (recommandation nouvelle). \n2. Revoir le périmètre (recommandation réitérée). \n"]
        self.assertEqual(
            extract_recommendations(pages),
            [
                Recommendation(1, "Supprimer la provision. (recommandation nouvelle).", 2, "nouvelle", None),
                Recommendation(2, "Revoir le périmètre (recommandation réitérée).", 2, "réitérée", None),
            ],
        )

    def test_line_breaks_and_hyphenated_line_ends_are_joined_and_nothing_else(self) -> None:
        pages = ["Recommandations \n1. Renforcer la surveillance des frais de jus-\ntice et des dépenses de l’État\n",
                 "COUR DES COMPTES \n12 \n(direction du budget) ; la suite. \n"]
        found = extract_recommendations(pages)
        self.assertEqual(found[0].text, "Renforcer la surveillance des frais de justice et des dépenses de l’État (direction du budget) ; la suite.")

    def test_recommendation_spanning_two_pages_keeps_the_first_page(self) -> None:
        pages = [
            "Introduction\n",
            "La Cour formule la recommandation suivante :\n1. Établir un plan pluriannuel exhaustif des projets d’investissement et\n",
            " \nCOUR DES COMPTES \n \n55  \nmettre en place les mécanismes pour fixer les priorités (ministère de la culture). \nAutre paragraphe sans rapport.\n",
        ]
        found = extract_recommendations(pages)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0].page, 2)
        self.assertEqual(
            found[0].text,
            "Établir un plan pluriannuel exhaustif des projets d’investissement et mettre en place les mécanismes pour fixer "
            "les priorités (ministère de la culture).",
        )
        self.assertEqual(found[0].addressee, "ministère de la culture")

    def test_note_without_recommendation_has_an_empty_list(self) -> None:
        pages = [
            "Sommaire\nRECOMMANDATIONS ............ 7\n",
            "Le suivi des recommandations de la Cour est détaillé en annexe. Voir la recommandation n°1 de 2023.\n",
        ]
        self.assertEqual(extract_recommendations(pages), [])
        self.assertEqual(extract_recommendations([]), [])

    def test_follow_up_of_last_year_in_the_annex_is_not_counted(self) -> None:
        pages = [
            "Recommandations \n1. Mettre en place en 2026 les outils de pilotage (ministère de la culture). \n",
            "Annexe n° 2 : suivi des recommandations formulées \nau titre de l’exécution budgétaire \n1 \n(Recommandation maintenue) : mettre en place en 2025 les outils \n",
            "La Cour formule la recommandation suivante :\n1. Texte qui ne doit pas compter.\n",
        ]
        self.assertEqual(extract_recommendations(pages), [Recommendation(1, "Mettre en place en 2026 les outils de pilotage (ministère de la culture).", 1, None, "ministère de la culture")])

    @unittest.skipUnless(importlib.util.find_spec("pypdf"), "needs the court extra (uv sync --extra court)")
    def test_pdf_pages_give_the_same_recommendations(self) -> None:
        pages = read_pdf_pages((FIXTURES / "neb-court.pdf").read_bytes())
        self.assertEqual(len(pages), 3)
        self.assertEqual(extract_recommendations(pages), extract_recommendations(fixture_pages()))


class JoinLinesTests(unittest.TestCase):
    def test_hyphen_kept_before_a_compound_prefix(self) -> None:
        self.assertEqual(join_lines(["des sous-", "indicateur"]), "des sous-indicateur")

    def test_hyphen_kept_before_an_uppercase_word(self) -> None:
        self.assertEqual(join_lines(["en Île-de-", "France"]), "en Île-de-France")

    def test_soft_hyphen_closed_up(self) -> None:
        self.assertEqual(join_lines(["frais de jus-", "tice"]), "frais de justice")

    def test_hyphen_kept_before_a_digit(self) -> None:
        self.assertEqual(join_lines(["l'année 2024-", "2025"]), "l'année 2024-2025")


class MissionTests(unittest.TestCase):
    def test_labels_match_without_case_accent_punctuation_or_mission_prefix(self) -> None:
        self.assertEqual(mission_key("Écologie, développement et mobilité durables"), mission_key("ECOLOGIE  developpement et mobilite durables"))
        self.assertEqual(mission_key("Mission « Défense »"), mission_key("Défense"))
        self.assertEqual(mission_key("Avances à l’audiovisuel public"), mission_key("Avances a l'audiovisuel public"))

    def test_resolve_mission_slugs_reports_what_it_could_not_match(self) -> None:
        missions = [("Défense", "defense", "MDA"), ("Avances a l'audiovisuel public", "avances-a-l-audiovisuel-public", "MZD")]
        slugs, non_missions, unmatched = resolve_mission_slugs(
            ["Défense", "Avances à l’audiovisuel public", "Travail et emploi", "Travail et emploi", "Recettes fiscales"], missions
        )
        self.assertEqual(slugs, {"Défense": "defense", "Avances à l’audiovisuel public": "avances-a-l-audiovisuel-public"})
        self.assertEqual(unmatched, ["Travail et emploi"])
        self.assertEqual(non_missions, ["Recettes fiscales"])

    def test_renamed_mission_resolves_through_the_label_file_then_the_code_aliases(self) -> None:
        missions = [("Travail, emploi et administration des ministères sociaux", "travail-emploi", "MTB"), ("Défense", "defense", "MDA")]
        label_codes = {mission_key("Travail et emploi"): "MTB", mission_key("Ancienne mission"): "MXX"}
        slugs, non_missions, unmatched = resolve_mission_slugs(
            ["Travail et emploi", "Ancienne mission", "Défense", "Inconnue"], missions, label_codes, {"MXX": "MDA"}
        )
        self.assertEqual(slugs, {"Travail et emploi": "travail-emploi", "Ancienne mission": "defense", "Défense": "defense"})
        self.assertEqual((non_missions, unmatched), ([], ["Inconnue"]))
        # The normalised label of the missions table wins over the file.
        slugs, _, _ = resolve_mission_slugs(["Défense"], missions, {mission_key("Défense"): "MTB"})
        self.assertEqual(slugs, {"Défense": "defense"})

    def test_non_missions_are_not_missions_without_a_page(self) -> None:
        labels = [
            "Recettes fiscales", "Dépenses fiscales", "Recettes non fiscales, fonds de concours et attributions de produits",
            "Prélèvements sur recettes au profit de l’Union européenne", "Recettes fiscales de l’État et remboursements et dégrèvements",
        ]
        _, non_missions, unmatched = resolve_mission_slugs(labels, [("Défense", "defense", "MDA")])
        self.assertEqual(sorted(non_missions), sorted(labels))
        self.assertEqual(unmatched, [])

    def test_the_label_file_lists_the_renamed_missions_by_accounts_code(self) -> None:
        labels = load_label_codes()
        self.assertEqual(labels[mission_key("Travail et emploi")], "MTB")
        self.assertEqual(labels[mission_key("Développement rural et agricole")], "MYF")
        self.assertTrue(all(code.startswith("M") or code.isdigit() for code in labels.values()))
        # Codes may be written with the two letters of the amendments, as court/missions_plain.csv does.
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "labels.csv"
            path.write_text("mission_label,code\nTravail et emploi,TB\nPrêts,MZB\nCompte,901\n,MXX\n", encoding="utf-8")
            self.assertEqual(
                load_label_codes(path), {mission_key("Travail et emploi"): "MTB", mission_key("Prêts"): "MZB", mission_key("Compte"): "901"}
            )
        self.assertEqual(load_label_codes(Path("/nonexistent/labels.csv")), {})


def note(**fields) -> dict:
    base = {
        "id": "neb-2025-defense", "title": "Note d’analyse de l’exécution budgétaire 2025 : Défense", "kind": "note_execution",
        "exercise": 2025, "published_on": "2026-04-22", "mission_label": "Défense", "page_url": BASE,
        "pdf_url": "https://www.ccomptes.fr/sites/default/files/2026-07/NEB-2026-Defense.pdf",
        "recommendations": [{"number": 1, "text": "Faire.", "page": 9}, {"number": 1, "text": "Doublon.", "page": 40}],
    }
    return {**base, **fields}


class BuildTests(unittest.TestCase):
    def setUp(self) -> None:
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(SCHEMA)
        self.builder = Builder(self.db, 1)
        self.db.executemany(
            "INSERT INTO missions VALUES (?, ?, ?, '', 2025, ?, '')",
            [("MDA", "Défense", "defense", 1), ("903", "Avances a l'audiovisuel public", "avances-a-l-audiovisuel-public", 0)],
        )

    def test_notes_and_recommendations_are_stored_with_the_mission_slug(self) -> None:
        notes = [
            note(),
            note(id="neb-2025-travail-et-emploi", mission_label="Travail et emploi", recommendations=[]),
            note(id="budget_etat-2025", kind="budget_etat", mission_label="", recommendations=[{"number": 1, "text": "Rapport.", "page": 21}]),
            note(id="neb-2025-avances", mission_label="Avances à l’audiovisuel public", recommendations=[]),
        ]
        report = self.builder.add_court_notes(notes)
        rows = {
            row[0]: row[1:]
            for row in self.db.execute("SELECT id, kind, exercise, published_on, mission_slug, page_url, pdf_url FROM court_notes")
        }
        self.assertEqual(rows["neb-2025-defense"][:4], ("note_execution", 2025, "2026-04-22", "defense"))
        self.assertEqual(rows["neb-2025-defense"][5], "https://www.ccomptes.fr/sites/default/files/2026-07/NEB-2026-Defense.pdf")
        self.assertEqual(rows["neb-2025-avances"][3], "avances-a-l-audiovisuel-public")
        self.assertEqual(rows["neb-2025-travail-et-emploi"][3], "")
        self.assertEqual(rows["budget_etat-2025"][3], "")
        # A number is kept once per note: the first one wins.
        self.assertEqual(
            self.db.execute("SELECT number, text, page FROM court_recommendations WHERE note_id = 'neb-2025-defense'").fetchall(),
            [(1, "Faire.", 9)],
        )
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM court_recommendations").fetchone(), (2,))
        # The renamed mission is in the label file but its code has no mission here: still unmatched.
        self.assertEqual(report["unmatchedMissionLabels"], ["Travail et emploi"])
        self.assertEqual(report["nonMissionLabels"], [])
        self.assertEqual((report["notes"], report["recommendations"]), (4, 2))
        self.assertEqual(self.builder.join_coverage()["court_notes"], {"matched": 2, "total": 3})

    def test_renamed_missions_and_non_missions(self) -> None:
        self.db.execute("INSERT INTO missions VALUES ('MTB', 'Travail, emploi et administration des ministères sociaux', 'travail-emploi', '', 2025, 1, '')")
        notes = [
            note(id="neb-2025-travail-et-emploi", mission_label="Travail et emploi", recommendations=[]),
            note(id="neb-2025-recettes-fiscales", mission_label="Recettes fiscales", recommendations=[]),
            note(id="neb-2025-inconnue", mission_label="Mission inconnue", recommendations=[]),
        ]
        report = self.builder.add_court_notes(notes)
        slug = dict(self.db.execute("SELECT id, mission_slug FROM court_notes"))
        self.assertEqual(slug["neb-2025-travail-et-emploi"], "travail-emploi")
        self.assertEqual(slug["neb-2025-recettes-fiscales"], "")
        self.assertEqual(report["nonMissionLabels"], ["Recettes fiscales"])
        self.assertEqual(report["unmatchedMissionLabels"], ["Mission inconnue"])
        # A tax line is not a mission: it does not count against the join.
        self.assertEqual(self.builder.join_coverage()["court_notes"], {"matched": 1, "total": 2})

    def test_status_and_addressee_are_stored_next_to_the_verbatim_text(self) -> None:
        item = note(recommendations=[
            {"number": 1, "text": "(Reformulée) (direction du budget) : Faire.", "page": 9, "status": "reformulée", "addressee": "direction du budget"},
            {"number": 2, "text": "Autre.", "page": 9},
        ])
        self.builder.add_court_notes([item])
        self.assertEqual(
            self.db.execute("SELECT number, text, status, addressee FROM court_recommendations ORDER BY number").fetchall(),
            [(1, "(Reformulée) (direction du budget) : Faire.", "reformulée", "direction du budget"), (2, "Autre.", None, None)],
        )

    def test_unknown_kind_or_missing_field_is_left_out_and_counted(self) -> None:
        report = self.builder.add_court_notes([note(kind="rapport_public"), {"id": "x"}, note()])
        self.assertEqual(report["notes"], 1)
        self.assertEqual(report["skipped"], 2)

    def test_no_notes_leaves_the_tables_empty(self) -> None:
        report = self.builder.add_court_notes([])
        self.assertEqual(report["notes"], 0)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM court_notes").fetchone(), (0,))
        self.assertEqual(self.builder.join_coverage()["court_notes"], {"matched": 0, "total": 0})


LISTING = (FIXTURES / "listing.html").read_text(encoding="utf-8")


class CollectorTests(unittest.TestCase):
    """The collector with stubbed requests: no network, no pause."""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.out = Path(self.tmp.name) / "court-notes.jsonl.gz"
        self.requests: list[str] = []
        self.pdfs: list[str] = []

    def get(self, url: str) -> bytes:
        self.requests.append(url)
        if url == BASE:
            return LISTING.encode()
        raise AssertionError(f"unexpected page {url}")

    def get_pdf(self, url: str) -> tuple[str, list[str]]:
        self.pdfs.append(url)
        return url, fixture_pages()

    def run_collect(self, previous: list[dict] | None = None, limit: int | None = None) -> list[dict]:
        return collect_court_notes.collect(
            [BASE], self.get, self.get_pdf, previous or [], limit=limit, min_exercise=2023
        )

    def test_every_note_is_downloaded_once_and_carries_its_recommendations(self) -> None:
        notes = self.run_collect()
        self.assertEqual(len(notes), 8)
        self.assertEqual(len(self.pdfs), 8)
        defense = next(item for item in notes if item["id"] == "neb-2025-defense")
        self.assertEqual(defense["mission_label"], "Défense")
        self.assertEqual([item["number"] for item in defense["recommendations"]], [1, 2, 3])
        self.assertNotIn("mission_slug", defense)

    def test_a_note_already_collected_is_not_downloaded_again(self) -> None:
        first = self.run_collect()
        self.pdfs.clear()
        again = self.run_collect(previous=first)
        self.assertEqual(self.pdfs, [])
        self.assertEqual(again, first)

    def test_a_note_whose_pdf_changed_is_downloaded_again(self) -> None:
        first = self.run_collect()
        changed = [{**item, "pdf_url": item["pdf_url"] + "?v=old"} if item["id"] == "neb-2025-defense" else item for item in first]
        self.pdfs.clear()
        self.run_collect(previous=changed)
        self.assertEqual(len(self.pdfs), 1)

    def test_a_pdf_that_fails_keeps_the_previous_line(self) -> None:
        first = self.run_collect()
        broken = [{**item, "pdf_url": "https://www.ccomptes.fr/old.pdf"} if item["id"] == "neb-2025-defense" else item for item in first]

        def failing(url: str) -> tuple[str, list[str]]:
            raise OSError("down")

        notes = collect_court_notes.collect([BASE], self.get, failing, broken, min_exercise=2023)
        self.assertEqual({item["id"]: item for item in notes}["neb-2025-defense"]["pdf_url"], "https://www.ccomptes.fr/old.pdf")

    def test_limit_stops_the_downloads(self) -> None:
        notes = self.run_collect(limit=3)
        self.assertEqual(len(notes), 3)
        self.assertEqual(len(self.pdfs), 3)

    def test_the_file_is_written_sorted_and_checked(self) -> None:
        notes = self.run_collect()
        lines = collect_court_notes.write(notes, self.out)
        self.assertEqual(lines, 8)
        with gzip.open(self.out, "rt", encoding="utf-8") as handle:
            back = [json.loads(line) for line in handle]
        self.assertEqual(back, collect_court_notes.sort_notes(notes))
        self.assertEqual(collect_court_notes.read_previous(self.out), back)

    def test_an_empty_collection_leaves_the_old_file_alone(self) -> None:
        collect_court_notes.write(self.run_collect(), self.out)
        before = self.out.read_bytes()
        with self.assertRaises(SystemExit):
            collect_court_notes.write([], self.out)
        self.assertEqual(self.out.read_bytes(), before)

    def test_the_summary_counts_notes_per_exercise_and_lists_missions_without_note(self) -> None:
        notes = [
            note(), note(id="neb-2024-defense", exercise=2024),
            note(id="neb-2024-justice", exercise=2024, mission_label="Justice"),
            note(id="budget_etat-2025", kind="budget_etat", mission_label=""),
        ]
        text = collect_court_notes.summary(notes, "Reproduction autorisée.")
        self.assertIn("| 2025 | 1 | 1 | 4 |", text)
        self.assertIn("| 2024 | 2 | 0 | 4 |", text)
        self.assertIn("Justice", text.split("without a note")[1])
        self.assertIn("Reproduction autorisée.", text)

    def test_a_redirect_to_an_address_with_a_query_string_is_refused(self) -> None:
        class Response:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def geturl(self) -> str:
                return "https://www.ccomptes.fr/fr/recherche?search=x"

            def read(self) -> bytes:
                return b"page"

        with mock.patch.object(collect_court_notes.urllib.request, "urlopen", return_value=Response()) as opened:
            with self.assertRaises(ValueError):
                collect_court_notes.polite_get("https://www.ccomptes.fr/fr/publications/x", pause=0)
        self.assertEqual(opened.call_count, 1)

    def test_a_document_page_with_several_pdf_links_prefers_the_site_files(self) -> None:
        pdf = b"%PDF-1.7 fake"
        pages = {
            "https://www.ccomptes.fr/fr/documents/1": (
                b'<a href="https://example.org/other.pdf">x</a><a href="/sites/default/files/2024-04/NEB-2023-Culture.pdf">pdf</a>'
                b'<a href="/sites/default/files/2024-04/NEB-2023-Culture.pdf">again</a>'
            ),
            "https://www.ccomptes.fr/sites/default/files/2024-04/NEB-2023-Culture.pdf": pdf,
        }
        requested: list[str] = []

        def get(url: str) -> bytes:
            requested.append(url)
            return pages[url]

        with mock.patch.object(collect_court_notes, "read_pdf_pages", return_value=["page"]):
            url, texts = collect_court_notes.fetch_pdf("https://www.ccomptes.fr/fr/documents/1", get)
        self.assertEqual(url, "https://www.ccomptes.fr/sites/default/files/2024-04/NEB-2023-Culture.pdf")
        self.assertEqual(texts, ["page"])

    def test_a_document_page_with_ambiguous_pdf_links_fails(self) -> None:
        html = b'<a href="/sites/default/files/a.pdf">a</a><a href="/sites/default/files/b.pdf">b</a>'
        with self.assertRaises(ValueError):
            collect_court_notes.fetch_pdf("https://www.ccomptes.fr/fr/documents/2", lambda url: html)
        # Without a link under the site's files, a single other link is not trusted either way: no guess among several.
        html = b'<a href="/fr/x/a.pdf">a</a><a href="/fr/x/b.pdf">b</a>'
        with self.assertRaises(ValueError):
            collect_court_notes.fetch_pdf("https://www.ccomptes.fr/fr/documents/3", lambda url: html)

    def test_requests_with_a_query_string_are_refused(self) -> None:
        # robots.txt of ccomptes.fr: "Disallow: /*?".
        with self.assertRaises(ValueError):
            collect_court_notes.polite_get("https://www.ccomptes.fr/fr/publications?search=x", pause=0)


if __name__ == "__main__":
    unittest.main()
