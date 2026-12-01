"""Compare the text descriptions written by several models on the same texts (roadmap R5).

Each directory is the output of one ``describe_texts.py --dir DIR --model MODEL`` run
started from an empty cache, so every model got the same texts. The report counts,
on the texts every model went through:

- what the deterministic checks dropped (numbers, forbidden words, quotes that are
  not verbatim, unknown sources): this part does not depend on any model's opinion;
- what the judge refused (sentence not supported by its passage, question not neutral);
- tokens and cost, from the provider's own figures.

Then it puts the descriptions side by side so that a person can read them.

Usage: python compare_text_models.py DIR [DIR ...] --out comparison.md
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

JUDGE_PREFIXES = ("non appuyée", "non neutre")


def load_jsonl(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def by_judge(item: dict) -> bool:
    return any(problem.startswith(JUDGE_PREFIXES) for problem in item.get("problems", []))


class Run:
    def __init__(self, directory: Path) -> None:
        self.dir = directory
        self.evaluation = json.loads((directory / "evaluation.json").read_text(encoding="utf-8")) \
            if (directory / "evaluation.json").is_file() else {}
        self.model = self.evaluation.get("model", directory.name)
        self.judge = self.evaluation.get("judge", self.model)
        self.checks = {row["uid"]: row for row in load_jsonl(directory / "checks.jsonl")}
        self.descriptions = {row["uid"]: row for row in load_jsonl(directory / "descriptions.jsonl")}

    def answered(self) -> set[str]:
        return {uid for uid, row in self.checks.items() if "error" not in row}

    def summary(self, uids: set[str]) -> dict:
        rows = [self.checks[uid] for uid in uids]
        dropped = [item for row in rows for item in row["dropped"]]
        usage = self.evaluation.get("usage", {})
        writer = usage.get(self.model, {})
        judge = usage.get(self.judge, {}) if self.judge != self.model else {}
        return {
            "texts": len(rows),
            "described": sum(1 for uid in uids if uid in self.descriptions),
            "written": sum(row["written"] for row in rows),
            "kept": sum(row["kept"] for row in rows),
            "deterministic": sum(1 for item in dropped if not by_judge(item)),
            "judge": sum(1 for item in dropped if by_judge(item)),
            "quotes": sum(1 for item in dropped if item["kind"] == "citation"),
            "errors": len(self.checks) - len(self.answered()),
            "writer_tokens": (int(writer.get("input_tokens", 0)), int(writer.get("output_tokens", 0))),
            "writer_cost": float(writer.get("cost_usd", 0.0)),
            "judge_cost": float(judge.get("cost_usd", 0.0)),
        }


def percent(part: int, whole: int) -> str:
    return f"{part / whole:.0%}" if whole else "n/a"


def report(runs: list[Run]) -> str:
    common = set.intersection(*(run.answered() for run in runs)) if runs else set()
    lines = [
        "# Comparaison des modèles pour les fiches texte",
        "",
        f"Textes traités par tous les modèles : **{len(common)}**. Les chiffres ci-dessous ne portent que sur eux.",
        "",
        "| | " + " | ".join(f"`{run.model}`" for run in runs) + " |",
        "|---|" + "---|" * len(runs),
    ]
    stats = [run.summary(common) for run in runs]

    def row(label: str, values: list[str]) -> None:
        lines.append(f"| {label} | " + " | ".join(values) + " |")

    row("Juge (2e appel)", [f"`{run.judge}`" for run in runs])
    row("Fiches publiables (au moins 2 phrases)", [f"{s['described']} / {s['texts']}" for s in stats])
    row("Éléments rédigés", [str(s["written"]) for s in stats])
    row("Éléments gardés", [f"{s['kept']} ({percent(s['kept'], s['written'])})" for s in stats])
    row("Rejetés par les contrôles automatiques", [f"{s['deterministic']} ({percent(s['deterministic'], s['written'])})" for s in stats])
    row("dont citations inexactes", [str(s["quotes"]) for s in stats])
    row("Rejetés par le juge", [f"{s['judge']} ({percent(s['judge'], s['written'])})" for s in stats])
    row("Erreurs d'API (textes perdus)", [str(s["errors"]) for s in stats])
    row("Tokens rédacteur (entrée / sortie)", [f"{s['writer_tokens'][0]:,} / {s['writer_tokens'][1]:,}".replace(",", " ") for s in stats])
    row("Coût rédacteur", [f"{s['writer_cost']:.2f} $" for s in stats])
    row("Coût par texte", [f"{s['writer_cost'] / s['texts']:.3f} $" if s["texts"] else "n/a" for s in stats])
    lines += [
        "",
        "Les rejets automatiques ne dépendent d'aucun modèle : chiffre absent de l'extrait, mot interdit, citation",
        "qui n'est pas mot pour mot dans l'intervention, source inconnue. Ce sont les plus parlants. Les rejets du juge",
        "dépendent du modèle qui juge : il vaut mieux que ce soit le même pour tous.",
        "",
        "## Fiches côte à côte",
        "",
    ]
    for uid in sorted(common):
        title = next((run.descriptions[uid]["title"] for run in runs if uid in run.descriptions), uid)
        lines += [f"### {title}", f"`{uid}`", ""]
        for run in runs:
            lines.append(f"**{run.model}**")
            record = run.descriptions.get(uid)
            if record is None:
                lines += ["", "_Pas de fiche : moins de deux phrases ont passé les contrôles._", ""]
            else:
                lines += [""] + [f"- {item['text']}" for item in record["provides"]]
                for question in record["questions"]:
                    lines.append(f"- _{question['question']}_")
                    lines += [f"  - {pos['group']} : « {pos['quote']} »" for pos in question["positions"]]
                lines.append("")
            dropped = run.checks[uid]["dropped"]
            if dropped:
                lines.append(f"<details><summary>{len(dropped)} élément(s) rejeté(s)</summary>")
                lines.append("")
                lines += [f"- {item['kind']} : {item['text'][:160]} ({' ; '.join(item['problems'])})" for item in dropped]
                lines += ["", "</details>", ""]
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("dirs", nargs="+", type=Path)
    parser.add_argument("--out", type=Path, default=Path("analysis_outputs/compare/comparison.md"))
    args = parser.parse_args()
    runs = [Run(directory) for directory in args.dirs]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(report(runs), encoding="utf-8")
    print(f"Comparison written to {args.out}")


if __name__ == "__main__":
    main()
