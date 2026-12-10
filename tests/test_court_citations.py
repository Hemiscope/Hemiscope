from __future__ import annotations

import unittest

from court_citations import AMENDMENT_SQL_PREFILTER, find_citations, mentions_court


class FindCitationsTests(unittest.TestCase):
    def test_quote_is_the_full_sentence_around_the_mention(self) -> None:
        text = "Merci. Comme le dit la Cour des comptes, ce programme coûte trop cher. Passons au suivant !"
        self.assertEqual(
            find_citations(text), [("Comme le dit la Cour des comptes, ce programme coûte trop cher.", "cour")]
        )

    def test_mention_is_insensitive_to_case_and_spacing(self) -> None:
        for variant in ("cour des Comptes", "COUR DES COMPTES", "Cour  des comptes"):
            with self.subTest(variant=variant):
                self.assertEqual(len(find_citations(f"Selon la {variant} la dette augmente.")), 1)

    def test_abbreviations_do_not_end_the_sentence(self) -> None:
        text = "M. le ministre, selon l'art. 3, la Cour des comptes a alerté."
        self.assertEqual(find_citations(text), [(text, "cour")])

    def test_european_court_of_auditors_is_not_counted(self) -> None:
        for text in (
            "La Cour des comptes européenne a publié un rapport.",
            "La Cour des comptes de l'Union européenne a publié un rapport.",
        ):
            self.assertEqual(find_citations(text), [])
        self.assertEqual(len(find_citations("La Cour des comptes européenne et la Cour des comptes divergent.")), 1)

    def test_regional_chamber_is_marked_crtc(self) -> None:
        for text in (
            "La chambre régionale des comptes d'Occitanie a relevé des irrégularités.",
            "Les chambres régionales et territoriales des comptes ont contrôlé ces communes.",
            "Un rapport de la CRTC a été remis.",
        ):
            with self.subTest(text=text):
                self.assertEqual(find_citations(text), [(text, "crtc")])

    def test_sentence_with_cour_and_crtc_is_marked_cour(self) -> None:
        text = "La chambre régionale des comptes et la Cour des comptes ont toutes deux contrôlé ce port."
        self.assertEqual(find_citations(text), [(text, "cour")])

    def test_two_mentions_in_one_sentence_give_one_citation(self) -> None:
        text = "La Cour des comptes l'a dit, la Cour des comptes le répète."
        self.assertEqual(find_citations(text), [(text, "cour")])
        self.assertEqual(len(find_citations(text + " Et la Cour des comptes aussi.")), 2)

    def test_quote_is_capped_at_400_characters_at_a_word_boundary(self) -> None:
        before = " ".join(["avant"] * 120)
        after = " ".join(["après"] * 120)
        text = f"{before} selon la Cour des comptes {after}."
        ((quote, body),) = find_citations(text)
        self.assertEqual(body, "cour")
        self.assertLessEqual(len(quote), 400)
        self.assertGreater(len(quote), 350)
        self.assertIn("Cour des comptes", quote)
        self.assertTrue(quote.startswith("…") and quote.endswith("…"))
        for word in quote.strip("…").split():
            self.assertIn(word, {"avant", "après", "selon", "la", "Cour", "des", "comptes"})

    def test_short_sentence_is_kept_whole_without_ellipsis(self) -> None:
        ((quote, _),) = find_citations("La Cour des comptes   a  parlé")
        self.assertEqual(quote, "La Cour des comptes a parlé")

    def test_no_mention_gives_nothing(self) -> None:
        self.assertEqual(find_citations(""), [])
        self.assertEqual(find_citations("Une cour de justice et un compte rendu."), [])


class AmendmentExpressionTests(unittest.TestCase):
    def test_python_check_matches_the_citation_rules(self) -> None:
        self.assertTrue(mentions_court("Comme l'a relevé la Cour des comptes."))
        self.assertTrue(mentions_court("la cour des Comptes"))
        self.assertFalse(mentions_court("La Cour des comptes européenne."))
        self.assertTrue(mentions_court("La chambre régionale des comptes."))
        self.assertFalse(mentions_court("Une cour de justice."))

    def test_sql_prefilter_is_a_like_pattern(self) -> None:
        self.assertIn("LIKE", AMENDMENT_SQL_PREFILTER)


if __name__ == "__main__":
    unittest.main()
