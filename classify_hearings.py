"""Theme of each committee hearing, chosen by a classifier (TypeSafe Jev).

The lexicon rules (hearings.py) give a theme to 59 % of hearings: many
convocations never use a keyword of the lexicon. Jev is a classification model:
it does not write text, it answers yes/no questions with a probability. Each
lexicon theme becomes one question (« Cette audition porte-t-elle sur ... ? »)
and a hearing keeps the themes above a threshold, three at most, like the rules.

Only the public agenda is sent (organ name and convocation lines), through
OpenRouter's Decisions API, with ``data_collection: deny``.

This first version measures, it publishes nothing. ``--sample`` reads the 100
hearings drawn at random for the detection measure
(themes/gold/hearing_detection_sample.jsonl), asks Jev, then asks one AI judge
whether each proposed theme (Jev's or the rules') is right. The report gives,
for each threshold, the precision and the share of hearings with a theme, next
to the rules on the same verdicts (charter: 85 % on at least 100 results).

    OPENROUTER_API_KEY=... uv run python classify_hearings.py --out report.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from analyze_themes import MAX_TITLE_THEMES, Lexicon, load_lexicon
from describe_texts import USAGE, call_model, key_for, parse_object
from hearings import hearing_themes

DEFAULT_MODEL = "typesafe/jev-1.13"
DEFAULT_JUDGE = "anthropic/claude-sonnet-5.5"
DEFAULT_SAMPLE = Path("themes/gold/hearing_detection_sample.jsonl")
DEFAULT_LEXICON = Path("themes/lexicon.json")
DECISIONS_URL = os.environ.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/").removesuffix("/v1") \
    + "/alpha/decisions"
THRESHOLDS = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]
EXAMPLES = 8


class ClassifyError(RuntimeError):
    pass


def theme_questions(lexicon: Lexicon) -> dict[str, dict]:
    """One yes/no question per theme, with a few lexicon words as examples."""
    questions = {}
    for theme in lexicon.themes:
        words = [alias["alias"] if isinstance(alias, dict) else alias for alias in theme.get("aliases", [])]
        examples = ", ".join(words[:EXAMPLES])
        questions[theme["id"]] = {
            "type": "noul",
            "instructions": f"Cette audition parlementaire porte-t-elle sur le thème « {theme['label']} » ?",
            "criteria": {
                "true": f"Le sujet de l'audition relève de « {theme['label']} » (par exemple : {examples}).",
                "false": "Le thème n'est pas le sujet de l'audition, même si un mot y fait penser "
                         "(titre d'une personne, nom d'un organisme sans rapport).",
            },
        }
    return questions


def decision_request(row: dict, questions: dict[str, dict], model: str) -> dict:
    return {
        "model": model,
        "state": {"organe": row.get("organ") or "", "ordre_du_jour": list(row.get("lines") or [])},
        "questions": questions,
        # No provider that keeps the requests (roadmap § 10).
        "provider": {"data_collection": "deny"},
    }


def pick_themes(answers: dict[str, dict], threshold: float, limit: int = MAX_TITLE_THEMES) -> list[str]:
    scored = [(answer["noul"], theme) for theme, answer in answers.items()
              if answer.get("type") == "noul" and answer.get("noul", 0) >= threshold]
    return [theme for _, theme in sorted(scored, key=lambda item: (-item[0], item[1]))[:limit]]


def ask_jev(body: dict, api_key: str, attempts: int = 6) -> dict:
    data = json.dumps(body).encode("utf-8")
    last = ""
    for attempt in range(1, attempts + 1):
        request = urllib.request.Request(DECISIONS_URL, data=data, method="POST", headers={
            "content-type": "application/json", "authorization": f"Bearer {api_key}",
            "user-agent": "Hemiscope/1.0 (+https://github.com/Hemiscope/Hemiscope)",
            "http-referer": "https://github.com/Hemiscope/Hemiscope", "x-title": "Hemiscope",
        })
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.load(response)
            usage = payload.get("usage") or {}
            USAGE.add(body["model"], int(usage.get("input_tokens") or 0), 0, usage.get("cost"))
            return payload.get("answers") or {}
        except urllib.error.HTTPError as error:
            text = error.read()[:300].decode("utf-8", "replace")
            last = f"HTTP {error.code}: {text}"
            retry = error.code in (408, 429, 500, 502, 503, 504, 524, 529) or (
                error.code == 402 and "in_flight" in text)
            if not retry:
                raise ClassifyError(last) from error
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            last = str(error)
        time.sleep(min(60, 2 * 2 ** attempt))
    raise ClassifyError(f"Decisions API unreachable after {attempts} attempts: {last}")


def judge_messages(row: dict, themes: list[str], lexicon: Lexicon) -> tuple[str, str]:
    labels = {theme["id"]: theme["label"] for theme in lexicon.themes}
    system = (
        "Tu vérifies le classement thématique des auditions de l'Assemblée nationale. "
        "Pour chaque thème proposé, réponds « correct » si le sujet de l'audition relève de ce thème, "
        "« faux » sinon. Un mot dans le titre d'une personne ou le nom d'un organisme ne suffit pas : "
        "seul compte le sujet de l'audition. Réponds uniquement par un objet JSON {identifiant: verdict}."
    )
    proposed = "\n".join(f"- {theme} : {labels.get(theme, theme)}" for theme in themes)
    lines = "\n".join(row.get("lines") or [])
    user = f"Organe : {row.get('organ') or '(nom non publié)'}\nOrdre du jour :\n{lines}\n\nThèmes proposés :\n{proposed}"
    return system, user


def parse_verdicts(text: str, themes: list[str]) -> dict[str, bool]:
    found = parse_object(text)
    return {theme: str(found[theme]).strip().lower() == "correct" for theme in themes if theme in found}


def measure(rows: list[dict], verdicts: dict[str, dict[str, bool]], thresholds: list[float] = THRESHOLDS) -> dict:
    """Precision and coverage of the classifier per threshold, and of the rules, on the judge's verdicts."""

    def score(picks: dict[str, list[str]]) -> dict:
        pairs = correct = covered = 0
        for row in rows:
            chosen = picks[row["meeting_uid"]]
            judged = verdicts.get(row["meeting_uid"], {})
            covered += bool(chosen)
            for theme in chosen:
                if theme in judged:
                    pairs += 1
                    correct += judged[theme]
        precision = round(correct / pairs, 3) if pairs else 0.0
        return {"pairs": pairs, "correct": correct, "precision": precision, "covered": covered, "hearings": len(rows)}

    lines = []
    for threshold in thresholds:
        answers = {uid: {theme: {"type": "noul", "noul": value} for theme, value in scores.items()}
                   for uid, scores in ((row["meeting_uid"], row["scores"]) for row in rows)}
        line = score({uid: pick_themes(answer, threshold) for uid, answer in answers.items()})
        lines.append({"threshold": threshold, **line})
    return {"rules": score({row["meeting_uid"]: row["rules"] for row in rows}), "classifier": lines}


def classify(row: dict, questions: dict, model: str, api_key: str, lexicon: Lexicon) -> dict:
    answers = ask_jev(decision_request(row, questions, model), api_key)
    scores = {theme: round(float(answer["noul"]), 4) for theme, answer in answers.items()
              if answer.get("type") == "noul"}
    rules, _ = hearing_themes(row.get("lines") or [], row.get("organ") or "", row.get("organ_type") or "", lexicon)
    return {**row, "scores": scores, "rules": rules}


def judge(row: dict, lowest: float, judge_model: str, judge_key: str, lexicon: Lexicon) -> dict[str, bool]:
    candidates = sorted(set(row["rules"]) | set(pick_themes(
        {theme: {"type": "noul", "noul": value} for theme, value in row["scores"].items()}, lowest)))
    if not candidates:
        return {}
    system, user = judge_messages(row, candidates, lexicon)
    return parse_verdicts(call_model(system, user, judge_model, judge_key, max_tokens=500), candidates)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--sample", type=Path, default=DEFAULT_SAMPLE)
    parser.add_argument("--lexicon", type=Path, default=DEFAULT_LEXICON)
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--judge", default=DEFAULT_JUDGE)
    parser.add_argument("--limit", type=int, default=0, help="first N hearings only (smoke test)")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--out", type=Path, default=Path("hearing_classifier_report.json"))
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    _, api_key = key_for(args.model)
    _, judge_key = key_for(args.judge)
    if not api_key or not judge_key:
        sys.exit("OPENROUTER_API_KEY is missing")
    lexicon = load_lexicon(args.lexicon)
    rows = [json.loads(line) for line in args.sample.read_text(encoding="utf-8").splitlines() if line.strip()]
    if args.limit:
        rows = rows[:args.limit]
    questions = theme_questions(lexicon)
    with ThreadPoolExecutor(args.workers) as pool:
        rows = list(pool.map(lambda row: classify(row, questions, args.model, api_key, lexicon), rows))
        lowest = min(THRESHOLDS)
        judged = list(pool.map(lambda row: judge(row, lowest, args.judge, judge_key, lexicon), rows))
    verdicts = {row["meeting_uid"]: verdict for row, verdict in zip(rows, judged)}
    report = {
        "model": args.model, "judge": args.judge, "sample": str(args.sample),
        **measure(rows, verdicts),
        "usage": USAGE.by_model,
        "hearings": [{**row, "verdicts": verdicts[row["meeting_uid"]]} for row in rows],
    }
    args.out.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({key: report[key] for key in ("rules", "classifier", "usage")}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
