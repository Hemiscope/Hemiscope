from __future__ import annotations

import contextlib
import io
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

    def test_legal_terms_are_not_appreciations(self) -> None:
        self.assertEqual(dt.forbidden_in("Il distingue les entités essentielles et les entités importantes.", FORBIDDEN), [])
        self.assertEqual(dt.forbidden_in("Une réforme importante pour les entités importantes.", FORBIDDEN), ["importante"])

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


def scripted(provides: list[dict], groups: dict[str, dict], questions: list[dict], verdicts, keep=None):
    """A fake model that answers each step of the map-reduce by its system prompt."""
    calls: list[tuple[str, str, str]] = []

    def ask(system, user, model, api_key, max_tokens=4000):
        calls.append((system, model, api_key))
        if system == dt.PROVIDES_MAP_SYSTEM:
            return json.dumps({"provides": provides})
        if system == dt.PROVIDES_REDUCE_SYSTEM:
            return json.dumps({"keep": keep or []})
        if system == dt.GROUP_MAP_SYSTEM:
            party = next(party for party in groups if f'groupe="{party}"' in user)
            return json.dumps(groups[party])
        if system == dt.DIVERGENCE_SYSTEM:
            return json.dumps({"questions": questions})
        if system == dt.VERIFIER_SYSTEM:
            return json.dumps(verdicts(user) if callable(verdicts) else verdicts)
        raise AssertionError("unexpected system prompt")

    ask.calls = calls
    return ask


def all_ok(user: str) -> list[dict]:
    import re as _re
    return [{"id": found, "verdict": "ok"} for found in _re.findall(r'<element id="(\w+)">', user)]


RN_QUOTE = "il fait peser sur les communes rurales une charge qu'elles ne peuvent pas supporter"
LFI_QUOTE = "il donne enfin aux communes les moyens de recycler"
GROUPS = {
    "RN": {"these": [{"quote": "nous demandons qu'il soit retiré avant tout examen sérieux", "source": "E3"}],
           "arguments": [{"quote": RN_QUOTE, "source": "E3"}], "mesures": []},
    "LFI_NFP": {"these": [{"quote": "Nous voterons ce texte parce qu'il donne enfin aux communes", "source": "E2"}],
                "arguments": [{"quote": "phrase inventée par le modèle qui ne figure nulle part", "source": "E2"}],
                "mesures": [{"quote": LFI_QUOTE, "source": "E3"}]},
    "SOC": {"these": [], "arguments": [], "mesures": []},
}


class DescribeTests(unittest.TestCase):
    provides = [
        {"text": "Le texte supprime la taxe sur les emballages.", "source": "E1"},
        {"text": "Il crée un fonds de 120 millions d'euros pour le recyclage.", "source": "E1"},
        {"text": "Il crée un fonds de 300 millions d'euros.", "source": "E1"},
        {"text": "Cette réforme importante change tout.", "source": "E1"},
    ]

    def test_only_checked_material_survives(self) -> None:
        questions = [
            {"question": "Faut-il faire porter le recyclage par les communes ?", "quotes": ["Q1", "Q2", "Q3"]},
            {"question": "Le texte va-t-il passer ?", "quotes": ["Q1", "Q99"]},
        ]

        def verdicts(user: str) -> list[dict]:
            return [{"id": i, "verdict": "non" if i == "p1" else "ok", "reason": "plus fort que l'extrait"}
                    for i in __import__("re").findall(r'<element id="(\w+)">', user)]

        ask = scripted(self.provides, GROUPS, questions, verdicts)
        outcome = dt.describe(corpus(), "model", "key", FORBIDDEN, ask=ask)
        self.assertEqual([p["text"] for p in outcome["provides"]], ["Le texte supprime la taxe sur les emballages."])
        by_group = {g["group"]: g for g in outcome["groups"]}
        self.assertEqual(sorted(by_group), ["LFI_NFP", "RN"], "a group with nothing to cite is left out")
        self.assertEqual(by_group["LFI_NFP"]["arguments"], [], "an invented quote never survives")
        self.assertEqual(by_group["LFI_NFP"]["mesures"], [], "a quote from another group's speech is refused")
        self.assertEqual(by_group["RN"]["arguments"][0]["quote"], RN_QUOTE)
        self.assertEqual([q["question"] for q in outcome["questions"]], ["Faut-il faire porter le recyclage par les communes ?"])
        self.assertEqual([p["group"] for p in outcome["questions"][0]["positions"]], ["LFI_NFP", "RN"], "one quote per group")
        reasons = " | ".join(" ; ".join(item["problems"]) for item in outcome["dropped"])
        for expected in ("chiffres absents", "mots interdits", "citation absente", "le groupe ne correspond pas",
                         "moins de deux groupes", "non appuyée"):
            self.assertIn(expected, reasons)
        systems = [system for system, _, _ in ask.calls]
        self.assertEqual(systems.count(dt.GROUP_MAP_SYSTEM), 3, "one call per group: the map")
        self.assertEqual(systems.count(dt.DIVERGENCE_SYSTEM), 1)
        self.assertEqual(systems[-1], dt.VERIFIER_SYSTEM, "the judge reads last")
        self.assertFalse(dt.usable(outcome), "a single sentence is not a description")

    def test_every_group_gets_the_same_frame_in_the_record(self) -> None:
        provides = self.provides[:1] + [{"text": "Il fixe un délai de six mois.", "source": "E1"}]
        outcome = dt.describe(corpus(), "model", "key", FORBIDDEN, ask=scripted(provides, GROUPS, [], all_ok))
        self.assertTrue(dt.usable(outcome))
        record = dt.finish("DLR5L17N1", corpus(), outcome, "model")
        self.assertEqual(record["review"], "pending")
        self.assertEqual(record["provides"][0]["author"], "Mme Ministre")
        for group in record["groups"]:
            self.assertEqual(set(group) - {"group"}, {"these", "arguments", "mesures"})
        rn = next(g for g in record["groups"] if g["group"] == "RN")
        self.assertEqual((rn["these"][0]["author"], rn["these"][0]["speech_id"]), ("M. Durand", "g1"))

    def test_the_reduce_only_chooses(self) -> None:
        many = [{"text": text, "source": "E1"} for text in ("Il crée un fonds.", "Il fixe un délai.", "Il supprime la taxe.")]
        with mock.patch.object(dt, "MAX_PROVIDES", 2):
            outcome = dt.describe(corpus(), "model", "key", FORBIDDEN,
                                  ask=scripted(many, GROUPS, [], all_ok, keep=[2, 0, 7]))
        self.assertEqual([p["text"] for p in outcome["provides"]], ["Il supprime la taxe.", "Il crée un fonds."])

    def test_missing_verdict_means_dropped(self) -> None:
        outcome = dt.describe(corpus(), "model", "key", FORBIDDEN, ask=scripted(self.provides[:1], GROUPS, [], []))
        self.assertEqual(outcome["provides"], [])
        self.assertEqual(outcome["groups"], [])

    def test_malformed_items_are_dropped_not_fatal(self) -> None:
        # Seen on 3 December 2026: the model returned a bare string where a {quote, source}
        # object was expected, and the AttributeError ended the whole batch of 100 texts.
        provides = ["Le texte supprime la taxe.", *self.provides[:1], {"text": "Il fixe un délai de six mois.", "source": "E1"}]
        groups = {**GROUPS, "RN": {**GROUPS["RN"], "arguments": ["une phrase sans source", *GROUPS["RN"]["arguments"]]}}
        questions = ["Faut-il une question sans citations ?",
                     {"question": "Faut-il faire porter le recyclage par les communes ?", "quotes": ["Q1", 7, "Q3"]}]
        outcome = dt.describe(corpus(), "model", "key", FORBIDDEN, ask=scripted(provides, groups, questions, all_ok))
        self.assertEqual([p["text"] for p in outcome["provides"]],
                         ["Le texte supprime la taxe sur les emballages.", "Il fixe un délai de six mois."])
        rn = next(g for g in outcome["groups"] if g["group"] == "RN")
        self.assertEqual([item["quote"] for item in rn["arguments"]], [RN_QUOTE])
        self.assertIn("élément illisible", " | ".join(" ; ".join(item["problems"]) for item in outcome["dropped"]))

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
                if status != 200:
                    payload = json.dumps({"error": "x"})
                elif self.path.endswith("/chat/completions"):
                    payload = json.dumps({"choices": [{"message": {"role": "assistant", "content": "bonjour"}}],
                                          "usage": {"prompt_tokens": 1200, "completion_tokens": 300, "cost": 0.0004}})
                else:
                    payload = json.dumps({"content": [{"type": "text", "text": "bonjour"}]})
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
        self.base = f"http://127.0.0.1:{server.server_port}"
        return f"{self.base}/v1/messages", seen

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

    def test_a_cut_answer_is_retried(self) -> None:
        # Seen on 3 December 2026: the connection dropped mid-answer (IncompleteRead) and ended a batch of 100.
        import http.client
        body = io.BytesIO(json.dumps({"content": [{"type": "text", "text": "bonjour"}]}).encode())
        answer = mock.MagicMock()
        answer.__enter__.return_value = body
        with mock.patch.object(dt.urllib.request, "urlopen",
                               side_effect=[http.client.IncompleteRead(b"{", 10), answer]) as urlopen, \
                mock.patch.object(dt.time, "sleep"):
            self.assertEqual(dt.call_model("système", "utilisateur", "claude-sonnet-5-5", "secret"), "bonjour")
        self.assertEqual(urlopen.call_count, 2)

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

    def test_a_slash_in_the_model_goes_through_openrouter(self) -> None:
        _, seen = self.serve([200])
        usage = dt.Usage()
        with mock.patch.object(dt, "OPENROUTER_URL", f"{self.base}/api/v1/chat/completions"), \
                mock.patch.object(dt, "USAGE", usage), mock.patch.dict(dt.os.environ, {"TEXTS_REASONING_EFFORT": "low"}):
            answer = dt.call_model("système", "utilisateur", "deepseek/deepseek-v4.1-flash-1017", "or-key")
        self.assertEqual(answer, "bonjour")
        request = seen[-1]
        self.assertEqual(request["headers"]["authorization"], "Bearer or-key")
        self.assertTrue(request["headers"]["user-agent"].startswith("Hemiscope/"), "not urllib's default agent")
        self.assertEqual(request["body"]["messages"][0], {"role": "system", "content": "système"})
        self.assertEqual(request["body"]["temperature"], 0)
        self.assertGreaterEqual(request["body"]["max_tokens"], dt.OPENROUTER_MIN_TOKENS)
        self.assertEqual(request["body"]["reasoning"], {"effort": "low", "exclude": True})
        spent = usage.by_model["deepseek/deepseek-v4.1-flash-1017"]
        self.assertEqual((spent["calls"], spent["input_tokens"], spent["output_tokens"]), (1, 1200, 300))
        self.assertAlmostEqual(spent["cost_usd"], 0.0004)

    def test_no_provider_may_keep_the_prompts(self) -> None:
        body = json.loads(dt.build_request("s", "u", "deepseek/x", "k", 100).data)
        self.assertEqual(body["provider"], {"data_collection": "deny", "zdr": True})

    def test_each_model_reads_its_own_key(self) -> None:
        with mock.patch.dict(dt.os.environ, {"OPENROUTER_API_KEY": "o", "ANTHROPIC_API_KEY": "a"}):
            self.assertEqual(dt.key_for("mistralai/mistral-large-4-0"), ("OPENROUTER_API_KEY", "o"))
            self.assertEqual(dt.key_for("claude-sonnet-5-5"), ("ANTHROPIC_API_KEY", "a"))


class JudgeTests(unittest.TestCase):
    def test_another_model_can_judge(self) -> None:
        ask = scripted(DescribeTests.provides[:1], GROUPS, [], all_ok)
        dt.describe(corpus(), "writer/model", "wk", FORBIDDEN, ask=ask, judge="judge/model", judge_key="jk")
        used = {(system == dt.VERIFIER_SYSTEM, model, key) for system, model, key in ask.calls}
        self.assertEqual(used, {(False, "writer/model", "wk"), (True, "judge/model", "jk")})


class SpendCapTests(unittest.TestCase):
    def test_ledger_sums_the_current_month_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "spend.json"
            path.write_text(json.dumps({"2026-11": 49.0, "2026-12": 3.5}))
            ledger = dt.SpendLedger.load(path, "2026-12")
            ledger.add(1.25)
            self.assertAlmostEqual(ledger.spent(), 4.75)
            ledger.save()
            saved = json.loads(path.read_text())
            self.assertEqual(saved["2026-11"], 49.0)
            self.assertAlmostEqual(saved["2026-12"], 4.75)

    def test_missing_file_starts_at_zero(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(dt.SpendLedger.load(Path(tmp) / "absent.json", "2026-12").spent(), 0.0)

    def test_openrouter_cost_goes_into_the_ledger(self) -> None:
        ledger = dt.SpendLedger({}, "2026-12", None)
        payload = {"choices": [{"message": {"content": "x"}}], "usage": {"cost": 0.02}}
        with mock.patch.object(dt, "LEDGER", ledger), mock.patch.object(dt, "USAGE", dt.Usage()):
            dt.answer_text("a/b", payload)
            dt.answer_text("a/b", {"choices": [{"message": {"content": "x"}}]})
        self.assertAlmostEqual(ledger.spent(), 0.02)

    def test_run_stops_submitting_at_the_cap(self) -> None:
        def refuse(*args, **kwargs):
            raise AssertionError("the model must not be called")

        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            month = dt.current_month()
            (directory / "spend.json").write_text(json.dumps({month: 50.0}))
            groups = {"G1": TextGroup(uid="G1", title="t", bill_numbers=set()),
                      "G2": TextGroup(uid="G2", title="t", bill_numbers=set())}
            for group in groups.values():
                group.speeches = [{"date": "2026-11-01"}] * dt.MIN_SPEECHES
            argv = ["describe_texts.py", "--dir", tmp, "--workers", "2", "--sample", "0", "--limit", "5"]
            built = corpus()
            out = io.StringIO()
            # main() reassigns the global ledger: patching it restores the original afterwards.
            with mock.patch.object(dt.sys, "argv", argv), mock.patch.object(dt, "LEDGER", dt.LEDGER), \
                    mock.patch.dict(dt.os.environ, {"OPENROUTER_API_KEY": "k"}), \
                    mock.patch.object(dt, "ReferenceData"), mock.patch.object(dt, "SpeakerResolver"), \
                    mock.patch.object(dt, "load_jsonl", return_value=[]), \
                    mock.patch.object(dt, "group_speeches", return_value=groups), \
                    mock.patch.object(dt, "build_corpus", side_effect=lambda group, resolver: built), \
                    mock.patch.object(dt, "describe", side_effect=refuse), \
                    contextlib.redirect_stdout(out):
                dt.main()
            self.assertIn("Monthly cap of $50 reached: 2 texts left for next month.", out.getvalue())
            self.assertEqual(json.loads((directory / "spend.json").read_text())[month], 50.0)

    def test_a_crash_on_one_text_skips_it_and_saves_the_ledger(self) -> None:
        def crash(*args, **kwargs):
            dt.LEDGER.add(0.5)
            raise RuntimeError("boom")

        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            groups = {"G1": TextGroup(uid="G1", title="t", bill_numbers=set())}
            groups["G1"].speeches = [{"date": "2026-11-01"}] * dt.MIN_SPEECHES
            built = corpus()
            argv = ["describe_texts.py", "--dir", tmp, "--workers", "1", "--sample", "0", "--limit", "5"]
            with mock.patch.object(dt.sys, "argv", argv), mock.patch.object(dt, "LEDGER", dt.LEDGER), \
                    mock.patch.dict(dt.os.environ, {"OPENROUTER_API_KEY": "k"}), \
                    mock.patch.object(dt, "ReferenceData"), mock.patch.object(dt, "SpeakerResolver"), \
                    mock.patch.object(dt, "load_jsonl", return_value=[]), \
                    mock.patch.object(dt, "group_speeches", return_value=groups), \
                    mock.patch.object(dt, "build_corpus", side_effect=lambda group, resolver: built), \
                    mock.patch.object(dt, "describe", side_effect=crash), \
                    contextlib.redirect_stdout(io.StringIO()):
                dt.main()
            # An unexpected error on one text skips that text: it no longer ends the batch.
            checks = (directory / "checks.jsonl").read_text()
            self.assertIn("RuntimeError: boom", checks)
            saved = json.loads((directory / "spend.json").read_text())
            self.assertAlmostEqual(saved[dt.current_month()], 0.5)

    def test_the_cap_comes_from_the_environment(self) -> None:
        with mock.patch.dict(dt.os.environ, {"TEXTS_MONTHLY_CAP_USD": "12.5"}), \
                mock.patch.object(dt.sys, "argv", ["describe_texts.py"]):
            self.assertEqual(dt.parse_args().monthly_cap_usd, 12.5)


if __name__ == "__main__":
    unittest.main()
