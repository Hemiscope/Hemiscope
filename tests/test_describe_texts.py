from __future__ import annotations

import json
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import describe_texts as dt
from speakers import Identity
from texts import TextGroup

PRESENTATION = (
    "Ce projet de loi supprime la taxe sur les emballages et crée un fonds de 120 millions d'euros pour "
    "financer le recyclage dans les communes de moins de 5 000 habitants. Il fixe aussi un délai de six mois."
)
RN_SPEECH = (
    "Ce texte va trop loin, car il fait peser sur les communes rurales une charge qu'elles ne peuvent pas "
    "supporter, et nous demandons qu'il soit retiré avant tout examen sérieux par la représentation nationale."
)
LFI_SPEECH = (
    "Nous voterons ce texte parce qu’il donne enfin aux communes les moyens de recycler, et que "
    "c’est une exigence écologique que nous portons depuis longtemps dans cet hémicycle."
)
FORBIDDEN = dt.expand_forbidden({"scandaleux", "important", "actif"})


class FakeResolver:
    def __init__(self, identities: dict[str, Identity]) -> None:
        self.identities = identities

    def resolve(self, row: dict) -> Identity | None:
        return self.identities.get(row["speaker"])


def raw(speech_id: str, speaker: str, section: str, text: str, day: str = "2026-10-06") -> dict:
    role = "rapporteur de la commission des finances" if speaker == "rapporteur" else ""
    return {"speech_id": speech_id, "speaker": speaker, "section_code": section, "text": text, "date": day, "role": role}


def identity(name: str, party: str) -> Identity:
    return Identity(politician_id=name, name=name, party=party, party_at_speech=party, acteur_id="")


def corpus() -> dt.Corpus:
    group = TextGroup(uid="DLR5L17N1", title="Projet de loi sur le recyclage", bill_numbers={"100"})
    group.speeches = [
        raw("p1", "minister", "PRESENTATION_1_0", PRESENTATION),
        raw("g1", "rn", "DISC_GENERALE_1", RN_SPEECH),
        raw("g2", "lfi", "DISC_GENERALE_1", LFI_SPEECH),
        raw("g3", "minister", "DISC_GENERALE_1", "Le gouvernement répond aux groupes. " * 20),
        raw("g4", "short", "DISC_GENERALE_1", "Trop court."),
        raw("g5", "rapporteur", "DISC_GENERALE_1", "Je rapporte les travaux de la commission. " * 10),
        raw("p2", "president", "PRESENTATION_1_0", "Il faut en finir avec ce texte, dit le président de la commission. " * 3),
    ]
    resolver = FakeResolver({
        "minister": identity("Mme Ministre", "GOUV"),
        "rn": identity("M. Durand", "RN"),
        "lfi": identity("Mme Martin", "LFI_NFP"),
        "short": identity("M. Bref", "SOC"),
        "rapporteur": identity("Mme Rapporteure", "EPR"),
        "president": identity("M. Président", "SOC"),
    })
    with mock.patch.object(dt, "MIN_GROUP_EXCERPT_CHARS", 100):
        return dt.build_corpus(group, resolver)


class CorpusTests(unittest.TestCase):
    def test_presentation_comes_first_and_government_is_not_a_group(self) -> None:
        built = corpus()
        self.assertEqual([(e.id, e.kind, e.party) for e in built.excerpts],
                         [("E1", "presentation", "GOUV"), ("E2", "groupe", "LFI_NFP"), ("E3", "groupe", "RN"),
                          ("E4", "groupe", "SOC")],
                         "a committee chair presenting the text speaks for his group; rapporteurs are not a group")
        self.assertTrue(built.has_presentation())
        self.assertIn('<extrait id="E3" type="groupe"', built.prompt())
        self.assertIn("Titre du texte : Projet de loi sur le recyclage", built.prompt())

    def test_digest_changes_with_the_corpus(self) -> None:
        first = corpus()
        second = corpus()
        self.assertEqual(first.digest(), second.digest())
        second.excerpts[0].text += " Un ajout."
        self.assertNotEqual(first.digest(), second.digest())

    def test_cut_ends_on_a_sentence(self) -> None:
        text = "Première phrase assez longue pour compter. Deuxième phrase qui dépasse la limite fixée."
        self.assertEqual(dt.cut(text, 55), "Première phrase assez longue pour compter.")
        self.assertEqual(dt.cut("court", 55), "court")


class CheckTests(unittest.TestCase):
    def test_quotes_match_through_typography(self) -> None:
        excerpt = corpus().by_id()["E2"]
        quote = "parce qu'il donne enfin aux communes les moyens de recycler"
        self.assertEqual(dt.quote_problems(quote, "LFI_NFP", excerpt), [])

    def test_quote_must_be_verbatim_from_that_group(self) -> None:
        by_id = corpus().by_id()
        self.assertIn("citation absente de l'extrait",
                      dt.quote_problems("ce texte est un excellent texte pour les communes", "LFI_NFP", by_id["E2"]))
        self.assertIn("le groupe ne correspond pas à l'extrait",
                      dt.quote_problems("parce qu'il donne enfin aux communes les moyens", "RN", by_id["E2"]))
        self.assertIn("citation trop longue ou trop courte", dt.quote_problems("Ce texte", "RN", by_id["E3"]))

    def test_sentence_numbers_must_come_from_the_passage(self) -> None:
        excerpt = corpus().by_id()["E1"]
        self.assertEqual(dt.sentence_problems("Il crée un fonds de 120 millions d'euros.", excerpt, FORBIDDEN), [])
        self.assertTrue(dt.sentence_problems("Il crée un fonds de 200 millions d'euros.", excerpt, FORBIDDEN))
        self.assertEqual(dt.numbers_in("5 000 habitants et 12,5 %"), {"5000", "125"})

    def test_forbidden_words_ignore_accents_and_case(self) -> None:
        self.assertEqual(dt.forbidden_in("Un texte Important et SCANDALEUX.", FORBIDDEN), ["important", "scandaleux"])
        self.assertEqual(dt.forbidden_in("Un texte sur l'importation.", FORBIDDEN), [])

    def test_forbidden_words_cover_feminine_plural_and_adverb(self) -> None:
        self.assertEqual(dt.forbidden_in("Une réforme importante", FORBIDDEN), ["importante"])
        self.assertEqual(dt.forbidden_in("Des mesures actives et scandaleuses", FORBIDDEN), ["actives", "scandaleuses"])
        self.assertEqual(dt.forbidden_in("Il agit activement", FORBIDDEN), ["activement"])

    def test_the_public_list_loads(self) -> None:
        words = dt.load_forbidden()
        self.assertIn("scandaleux", words)
        self.assertIn("engagee", words)

    def test_questions_end_with_a_mark_and_stay_short(self) -> None:
        self.assertEqual(dt.question_problems("Faut-il alléger la charge des communes ?", FORBIDDEN), [])
        self.assertTrue(dt.question_problems("Les communes paient trop.", FORBIDDEN))


def canned(writer: dict, verdicts: list[dict]):
    answers = [json.dumps(writer), json.dumps(verdicts)]
    calls = []

    def ask(system, user, model, api_key, max_tokens=4000):
        calls.append(system)
        return answers[len(calls) - 1]

    ask.calls = calls
    return ask


class DescribeTests(unittest.TestCase):
    def writer(self) -> dict:
        return {
            "provides": [
                {"text": "Le texte supprime la taxe sur les emballages.", "source": "E1"},
                {"text": "Il crée un fonds de 120 millions d'euros pour le recyclage.", "source": "E1"},
                {"text": "Il crée un fonds de 300 millions d'euros.", "source": "E1"},
                {"text": "Cette réforme importante change tout.", "source": "E1"},
                {"text": "Il fixe un délai de six mois.", "source": "E9"},
            ],
            "questions": [
                {"question": "Faut-il faire porter le recyclage par les communes ?", "positions": [
                    {"group": "RN", "quote": "il fait peser sur les communes rurales une charge qu'elles ne peuvent pas supporter",
                     "source": "E3"},
                    {"group": "LFI_NFP", "quote": "il donne enfin aux communes les moyens de recycler", "source": "E2"},
                    {"group": "LFI_NFP", "quote": "c'est une exigence écologique que nous portons", "source": "E2"},
                ]},
                {"question": "Le texte va-t-il passer ?", "positions": [
                    {"group": "RN", "quote": "Ce texte va trop loin, car il fait peser sur les communes rurales", "source": "E3"},
                    {"group": "LFI_NFP", "quote": "phrase inventée par le modèle qui ne figure nulle part", "source": "E2"},
                ]},
            ],
        }

    def test_only_checked_material_survives(self) -> None:
        ask = canned(self.writer(), [
            {"id": "p0", "verdict": "ok"}, {"id": "p1", "verdict": "non", "reason": "plus fort que l'extrait"},
            {"id": "q0", "verdict": "ok"},
        ])
        outcome = dt.describe(corpus(), "model", "key", FORBIDDEN, ask=ask)
        self.assertEqual([p["text"] for p in outcome["provides"]], ["Le texte supprime la taxe sur les emballages."])
        self.assertEqual([q["question"] for q in outcome["questions"]], ["Faut-il faire porter le recyclage par les communes ?"])
        self.assertEqual([p["group"] for p in outcome["questions"][0]["positions"]], ["RN", "LFI_NFP"],
                         "one quote per group")
        reasons = " | ".join(" ; ".join(item["problems"]) for item in outcome["dropped"])
        for expected in ("chiffres absents", "mots interdits", "source inconnue", "citation absente",
                         "moins de deux groupes", "non appuyée"):
            self.assertIn(expected, reasons)
        self.assertEqual(len(ask.calls), 2, "one call to write, one to verify")
        self.assertFalse(dt.usable(outcome), "a single sentence is not a description")

    def test_a_description_needs_two_supported_sentences(self) -> None:
        writer = {"provides": [
            {"text": "Le texte supprime la taxe sur les emballages.", "source": "E1"},
            {"text": "Il fixe un délai de six mois.", "source": "E1"},
        ], "questions": []}
        outcome = dt.describe(corpus(), "model", "key", FORBIDDEN,
                              ask=canned(writer, [{"id": "p0", "verdict": "ok"}, {"id": "p1", "verdict": "ok"}]))
        self.assertTrue(dt.usable(outcome))
        record = dt.finish("DLR5L17N1", corpus(), outcome, "model")
        self.assertEqual(record["review"], "pending")
        self.assertEqual(record["provides"][0]["author"], "Mme Ministre")
        self.assertEqual(record["provides"][0]["speech_id"], "p1")

    def test_missing_verdict_means_dropped(self) -> None:
        writer = {"provides": [{"text": "Le texte supprime la taxe sur les emballages.", "source": "E1"}], "questions": []}
        outcome = dt.describe(corpus(), "model", "key", FORBIDDEN, ask=canned(writer, []))
        self.assertEqual(outcome["provides"], [])

    def test_unreadable_answer_is_an_error(self) -> None:
        with self.assertRaises(dt.DescribeError):
            dt.describe(corpus(), "model", "key", FORBIDDEN, ask=lambda *a, **k: "Désolé, je ne peux pas.")

    def test_json_may_come_wrapped_in_text(self) -> None:
        self.assertEqual(dt.parse_json('Voici :\n```json\n{"provides": []}\n```'), {"provides": []})


class ReviewTests(unittest.TestCase):
    def records(self) -> list[dict]:
        return [{"uid": uid, "prompt_version": "v1", "review": "pending", "title": uid} for uid in ("a", "b", "c")]

    def test_review_file_marks_and_removes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "review.json"
            path.write_text(json.dumps({"approved": ["a"], "rejected": ["b"]}), encoding="utf-8")
            result = dt.apply_review(self.records(), path)
        self.assertEqual([(r["uid"], r["review"]) for r in result], [("a", "approved"), ("c", "pending")])

    def test_approving_a_prompt_version_covers_its_texts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "review.json"
            path.write_text(json.dumps({"approve_all_prompt_version": "v1"}), encoding="utf-8")
            result = dt.apply_review(self.records() + [{"uid": "d", "prompt_version": "v2", "review": "pending"}], path)
        self.assertEqual([r["review"] for r in result], ["approved", "approved", "approved", "pending"])

    def test_missing_review_file_leaves_everything_pending(self) -> None:
        result = dt.apply_review(self.records(), Path("/nonexistent/review.json"))
        self.assertEqual({r["review"] for r in result}, {"pending"})


class ApiTests(unittest.TestCase):
    def serve(self, statuses: list[int]) -> tuple[str, list[dict]]:
        seen: list[dict] = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers["Content-Length"])
                seen.append({"headers": {k.lower(): v for k, v in self.headers.items()}, "body": json.loads(self.rfile.read(length))})
                status = statuses[min(len(seen) - 1, len(statuses) - 1)]
                payload = json.dumps({"content": [{"type": "text", "text": "bonjour"}]} if status == 200 else {"error": "x"})
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(payload.encode())

            def log_message(self, *args) -> None:
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_port}/v1/messages", seen

    def test_request_shape_and_retry_on_overload(self) -> None:
        url, seen = self.serve([529, 200])
        with mock.patch.object(dt, "API_URL", url), mock.patch.object(dt.time, "sleep"):
            answer = dt.call_model("système", "utilisateur", "claude-sonnet-5-5", "secret")
        self.assertEqual(answer, "bonjour")
        self.assertEqual(len(seen), 2)
        request = seen[-1]
        self.assertEqual(request["headers"]["x-api-key"], "secret")
        self.assertEqual(request["headers"]["anthropic-version"], "2023-06-01")
        self.assertEqual(request["body"]["model"], "claude-sonnet-5-5")
        self.assertEqual(request["body"]["system"], "système")
        self.assertEqual(request["body"]["temperature"], 0)

    def test_client_error_is_not_retried(self) -> None:
        url, seen = self.serve([400])
        with mock.patch.object(dt, "API_URL", url), mock.patch.object(dt.time, "sleep"):
            with self.assertRaises(dt.DescribeError):
                dt.call_model("s", "u", "m", "bad")
        self.assertEqual(len(seen), 1)

    def test_a_refused_key_is_its_own_error(self) -> None:
        url, seen = self.serve([401])
        with mock.patch.object(dt, "API_URL", url), mock.patch.object(dt.time, "sleep"):
            with self.assertRaises(dt.AuthError):
                dt.call_model("s", "u", "m", "bad")
        self.assertEqual(len(seen), 1)


if __name__ == "__main__":
    unittest.main()
