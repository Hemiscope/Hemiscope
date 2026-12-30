import json
import re
import tempfile
import unittest
from html import unescape
from pathlib import Path

from motives import (
    collect_motives,
    deposit_document,
    excerpt,
    motive_paragraphs,
    motive_source,
    plain,
    read_motives,
    selected_dossiers,
)


FIXTURES = Path(__file__).parent / "fixtures" / "motives"


def page_text(path: Path) -> str:
    """The visible text of a fixture page, with the same normalisation as the extraction."""
    html = path.read_text(encoding="utf-8")
    html = re.sub(r"<(style|script)\b.*?</\1>", "", html, flags=re.S)
    return plain(unescape(re.sub(r"<[^>]+>", "", html)))


def dossier(*acts: dict) -> dict:
    return {"uid": "DLX", "legislature": "17", "actesLegislatifs": {"acteLegislatif": list(acts)}}


def act(code: str, children: list[dict] | None = None, text: str | None = None) -> dict:
    node: dict = {"codeActe": code}
    if text:
        node["texteAssocie"] = text
    if children:
        node["actesLegislatifs"] = {"acteLegislatif": children}
    return node


class DepositDocumentTest(unittest.TestCase):
    def test_the_first_deposit_of_the_dossier_wins_whatever_the_chamber(self):
        # DLR5L17N54608: filed at the Sénat, then transmitted to the Assemblée.
        raw = dossier(
            act("SN1", [act("SN1-DEPOT", text="PRJLSNR5S479B0801"), act("SN1-DEBATS")]),
            act("AN1", [act("AN1-DEPOT", text="PRJLANR5L17B3058"), act("AN1-DEBATS", [act("AN1-DEBATS-SEANCE")])]),
        )
        self.assertEqual(deposit_document(raw), "PRJLSNR5S479B0801")

    def test_a_dossier_with_no_deposited_text_has_none(self):
        self.assertIsNone(deposit_document(dossier(act("AN20", [act("AN20-RAPPORT")]))))

    def test_only_dossiers_debated_in_the_assembly_are_fetched(self):
        debated = dossier(act("AN1", [act("AN1-DEPOT", text="PIONANR5L17B1950"), act("AN1-DEBATS", [act("AN1-DEBATS-SEANCE")])]))
        filed = dossier(act("AN1", [act("AN1-DEPOT", text="PIONANR5L17B0001")]))
        senate_only = dossier(act("SN1", [act("SN1-DEPOT", text="PIONSNR5S479B0001"), act("SN1-DEBATS", [act("SN1-DEBATS-SEANCE")])]))
        self.assertEqual([item["uid"] for item in selected_dossiers([debated, filed, senate_only])], ["DLX"])


class MotiveSourceTest(unittest.TestCase):
    def test_a_text_filed_at_the_assembly_is_read_in_its_open_data_page(self):
        doc = {"uid": "PIONANR5L17B1950", "cycleDeVie": {"chrono": {"dateDepot": "2025-10-08T00:00:00.000+02:00"}}, "notice": {"numNotice": "1950"}}
        self.assertEqual(motive_source(doc), ("https://www.assemblee-nationale.fr/dyn/opendata/PIONANR5L17B1950.html", "author"))

    def test_a_bill_filed_at_the_senate_is_read_in_the_senate_page_of_its_motives(self):
        doc = {"uid": "PRJLSNR5S479B0801", "cycleDeVie": {"chrono": {"dateDepot": "2026-06-25T00:00:00.000+02:00"}}, "notice": {"numNotice": "801"}}
        self.assertEqual(motive_source(doc), ("https://www.senat.fr/leg/exposes-des-motifs/pjl25-801-expose.html", "government"))

    def test_the_senate_session_starts_on_the_first_of_october_and_numbers_have_three_digits(self):
        doc = {"uid": "PIONSNR5S459B0026", "cycleDeVie": {"chrono": {"dateDepot": "2024-10-10T00:00:00.000+02:00"}}, "notice": {"numNotice": "26"}}
        self.assertEqual(motive_source(doc), ("https://www.senat.fr/leg/exposes-des-motifs/ppl24-026-expose.html", "author"))
        summer = {"uid": "PIONSNR5S419B0782", "cycleDeVie": {"chrono": {"dateDepot": "2024-09-30T00:00:00.000+02:00"}}, "notice": {"numNotice": "782"}}
        self.assertEqual(motive_source(summer)[0], "https://www.senat.fr/leg/exposes-des-motifs/ppl23-782-expose.html")

    def test_other_documents_have_no_source(self):
        self.assertIsNone(motive_source({"uid": "RAPPANR5L17B3188", "notice": {"numNotice": "3188"}}))
        self.assertIsNone(motive_source({"uid": "PRJLSNR5S479B0801", "notice": {"numNotice": "801"}}))


class ParagraphsTest(unittest.TestCase):
    def test_reads_the_motives_of_a_senate_page_word_for_word(self):
        path = FIXTURES / "senat-pjl25-801-expose.html"
        paragraphs = motive_paragraphs(path.read_text(encoding="utf-8"))
        self.assertTrue(paragraphs[0].startswith("Le titre Ier porte sur les mesures d'accélération de la construction."))
        source = page_text(path)
        for paragraph in paragraphs:
            self.assertIn(paragraph, source)
        self.assertTrue(any("ANRU" in paragraph for paragraph in paragraphs))

    def test_reads_the_motives_of_an_assembly_page_without_the_salutation(self):
        path = FIXTURES / "PIONANR5L17B1950.html"
        paragraphs = motive_paragraphs(path.read_text(encoding="utf-8"))
        self.assertTrue(paragraphs)
        self.assertNotIn("Mesdames", paragraphs[0])
        source = page_text(path)
        for paragraph in paragraphs:
            self.assertIn(paragraph, source)
        # The articles of the proposition are not part of its motives.
        self.assertFalse(any(paragraph.startswith("Article 1") for paragraph in paragraphs))

    def test_a_text_without_motives_gives_nothing(self):
        self.assertEqual(motive_paragraphs((FIXTURES / "PRJLANR5L17B3058.html").read_text(encoding="utf-8")), [])
        self.assertEqual(motive_paragraphs("<p>Rien</p>"), [])


class ExcerptTest(unittest.TestCase):
    def test_keeps_whole_paragraphs_then_cuts_at_the_end_of_a_sentence(self):
        paragraphs = ["A" * 300 + ".", "B" * 200 + ". " + "C" * 200 + ". " + "D" * 300 + ".", "E" * 100 + "."]
        result = excerpt(paragraphs)
        self.assertEqual(result, ["A" * 300 + ".", "B" * 200 + ". " + "C" * 200 + "."])

    def test_never_cuts_after_a_title_of_civility_or_a_number(self):
        text = "x" * 595 + " selon M. Dupont et l'article n. 3 du code. Puis " + "y" * 400 + "."
        self.assertEqual(excerpt([text]), ["x" * 595 + " selon M. Dupont et l'article n. 3 du code."])

    def test_a_list_is_not_cut_in_the_middle(self):
        paragraphs = ["A" * 400 + ", marquée par :", "- la fermeture de " + "b" * 200 + ",", "- la suppression de " + "c" * 100 + ".", "D" * 300 + "."]
        self.assertEqual(excerpt(paragraphs), paragraphs[:3])
        never = ["A" * 650 + ".", "- un " + "b" * 300 + ",", "- deux " + "c" * 300 + ","]
        self.assertEqual(excerpt(never), never[:1])

    def test_a_long_first_sentence_is_kept_whole(self):
        long = "z" * 1200 + "."
        self.assertEqual(excerpt([long, "Suite."]), [long])

    def test_the_excerpt_of_the_housing_bill_is_between_600_and_900_signs(self):
        paragraphs = motive_paragraphs((FIXTURES / "senat-pjl25-801-expose.html").read_text(encoding="utf-8"))
        result = excerpt(paragraphs)
        size = len(" ".join(result))
        self.assertTrue(600 <= size <= 900, size)
        self.assertRegex(result[-1], r"[.!?…»)]$")
        self.assertEqual(excerpt([]), [])

    def test_the_excerpt_of_the_steel_proposition_ends_a_sentence(self):
        paragraphs = motive_paragraphs((FIXTURES / "PIONANR5L17B1950.html").read_text(encoding="utf-8"))
        result = excerpt(paragraphs)
        self.assertTrue(result[0].startswith("L’industrie sidérurgique française connaît une nouvelle crise historique."))
        self.assertRegex(result[-1], r"[.!?…»)]$")
        self.assertTrue(result[-1].endswith("ces dernières années."), result[-1])
        self.assertLessEqual(len(" ".join(result)), 1500)


class ReadMotivesTest(unittest.TestCase):
    def test_a_missing_file_gives_no_rows(self):
        self.assertEqual(read_motives(Path("/nonexistent/motives.jsonl")), [])

    def test_rows_hold_the_excerpt_and_the_official_page(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "motives.jsonl"
            row = {"dossier": "DLR5L17N54608", "document": "PRJLSNR5S479B0801", "author": "government",
                   "url": "https://www.senat.fr/leg/exposes-des-motifs/pjl25-801-expose.html", "paragraphs": ["Une phrase."]}
            empty = {**row, "dossier": "DLR5L17N1", "paragraphs": []}
            path.write_text(json.dumps(row) + "\n" + json.dumps(empty) + "\n", encoding="utf-8")
            rows = read_motives(path)
        self.assertEqual(rows, [("DLR5L17N54608", "PRJLSNR5S479B0801", "government", row["url"], json.dumps(["Une phrase."], ensure_ascii=False))])


class ServerFixtureTest(unittest.TestCase):
    def test_the_server_fixture_holds_the_excerpts_this_module_makes(self):
        # server/tests/motives-fixture.ts reads this file: it must stay what the pipeline stores.
        rows = json.loads((FIXTURES / "dossier_motives.json").read_text(encoding="utf-8"))
        self.assertEqual({row["author"] for row in rows}, {"government", "author"})
        for row in rows:
            page = (FIXTURES / row["page"]).read_text(encoding="utf-8")
            self.assertEqual(row["excerpt"], excerpt(motive_paragraphs(page)), row["dossier"])


class CollectMotivesTest(unittest.TestCase):
    def write(self, root: Path, kind: str, name: str, payload: dict) -> None:
        folder = root / "json" / kind
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{name}.json").write_text(json.dumps(payload), encoding="utf-8")

    def test_fetches_the_motives_of_each_debated_dossier_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "dossiers"
            debated = act("AN1-DEBATS", [act("AN1-DEBATS-SEANCE")])
            self.write(root, "dossierParlementaire", "DLR5L17N54608", {"dossierParlementaire": {
                "uid": "DLR5L17N54608", "actesLegislatifs": {"acteLegislatif": [
                    act("SN1", [act("SN1-DEPOT", text="PRJLSNR5S479B0801")]), act("AN1", [act("AN1-DEPOT", text="PRJLANR5L17B3058"), debated])]}}})
            self.write(root, "dossierParlementaire", "DLR5L17N52977", {"dossierParlementaire": {
                "uid": "DLR5L17N52977", "actesLegislatifs": {"acteLegislatif": [act("AN1", [act("AN1-DEPOT", text="PIONANR5L17B1950"), debated])]}}})
            self.write(root, "dossierParlementaire", "DLR5L17N1", {"dossierParlementaire": {
                "uid": "DLR5L17N1", "actesLegislatifs": {"acteLegislatif": [act("AN1", [act("AN1-DEPOT", text="PIONANR5L17B0001")])]}}})
            self.write(root, "document", "PRJLSNR5S479B0801", {"document": {
                "uid": "PRJLSNR5S479B0801", "cycleDeVie": {"chrono": {"dateDepot": "2026-06-25T00:00:00.000+02:00"}}, "notice": {"numNotice": "801"}}})
            self.write(root, "document", "PIONANR5L17B1950", {"document": {"uid": "PIONANR5L17B1950", "notice": {"numNotice": "1950"}}})
            pages = {
                "https://www.senat.fr/leg/exposes-des-motifs/pjl25-801-expose.html": (FIXTURES / "senat-pjl25-801-expose.html").read_text(encoding="utf-8"),
                "https://www.assemblee-nationale.fr/dyn/opendata/PIONANR5L17B1950.html": None,  # not found
            }
            asked: list[str] = []

            def fetch(url: str) -> str | None:
                asked.append(url)
                return pages[url]

            out = Path(tmp) / "motives.jsonl"
            self.assertEqual(collect_motives(root, out, fetch), 1)
            self.assertEqual(sorted(asked), sorted(pages))
            rows = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
        self.assertEqual([(row["dossier"], row["document"], row["author"], row["url"]) for row in rows], [
            ("DLR5L17N54608", "PRJLSNR5S479B0801", "government", "https://www.senat.fr/leg/exposes-des-motifs/pjl25-801-expose.html"),
        ])
        self.assertTrue(rows[0]["paragraphs"][0].startswith("Le titre Ier porte"))


if __name__ == "__main__":
    unittest.main()
