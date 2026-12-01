from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import compare_text_models as ctm


def write_run(root: Path, name: str, model: str, checks: list[dict], descriptions: list[dict], cost: float) -> Path:
    directory = root / name
    directory.mkdir()
    (directory / "evaluation.json").write_text(json.dumps({
        "model": model, "judge": "judge/model",
        "usage": {model: {"calls": 2, "input_tokens": 20000, "output_tokens": 3000, "cost_usd": cost}},
    }))
    (directory / "checks.jsonl").write_text("".join(json.dumps(row) + "\n" for row in checks))
    (directory / "descriptions.jsonl").write_text("".join(json.dumps(row) + "\n" for row in descriptions))
    return directory


class CompareTests(unittest.TestCase):
    def test_counts_only_texts_every_model_answered_and_splits_the_drops(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fiche = {"uid": "T1", "title": "Loi sur le recyclage", "provides": [{"text": "Il crée un fonds."}],
                     "questions": [{"question": "Faut-il ?", "positions": [{"group": "RN", "quote": "non merci"}]}]}
            a = write_run(root, "a", "mistralai/mistral-large-4-0", [
                {"uid": "T1", "written": 4, "kept": 3, "dropped": [
                    {"kind": "citation", "text": "x", "problems": ["citation absente de l'extrait"]}]},
                {"uid": "T2", "written": 4, "kept": 4, "dropped": []},
            ], [fiche], 0.05)
            b = write_run(root, "b", "deepseek/deepseek-v4.1-flash-1017", [
                {"uid": "T1", "written": 5, "kept": 3, "dropped": [
                    {"kind": "phrase", "text": "y", "problems": ["non appuyée : trop fort"]},
                    {"kind": "phrase", "text": "z", "problems": ["chiffres absents de l'extrait : 300"]}]},
                {"uid": "T2", "model": "deepseek/deepseek-v4.1-flash-1017", "error": "HTTP 500"},
            ], [], 0.01)
            runs = [ctm.Run(a), ctm.Run(b)]
            first, second = (run.summary({"T1"}) for run in runs)
            self.assertEqual((first["deterministic"], first["judge"], first["quotes"]), (1, 0, 1))
            self.assertEqual((second["deterministic"], second["judge"], second["errors"]), (1, 1, 1))
            text = ctm.report(runs)
            self.assertIn("Textes traités par tous les modèles : **1**", text)
            self.assertIn("Loi sur le recyclage", text)
            self.assertIn("Pas de fiche", text)
            self.assertIn("0.050 $", text)


if __name__ == "__main__":
    unittest.main()
