from pathlib import Path

from analyze_themes import load_lexicon
from classify_hearings import (
    decision_request,
    judge_messages,
    measure,
    parse_verdicts,
    pick_themes,
    theme_questions,
)

LEXICON = load_lexicon(Path("themes/lexicon.json"))
ROW = {
    "meeting_uid": "RUANR5L17S2025IDC1",
    "organ": "Commission d'enquête sur les effets psychologiques de TikTok sur les mineurs",
    "organ_type": "CNPE",
    "lines": ["Audition de Mme Dupont, pédopsychiatre"],
}


def test_one_yes_no_question_per_theme():
    questions = theme_questions(LEXICON)
    assert set(questions) == {theme["id"] for theme in LEXICON.themes}
    sante = questions["sante"]
    assert sante["type"] == "noul"
    assert "Santé et hôpital" in sante["instructions"]
    assert set(sante["criteria"]) == {"true", "false"}


def test_request_sends_only_public_agenda_text():
    body = decision_request(ROW, theme_questions(LEXICON), "typesafe/jev-1.13")
    assert body["model"] == "typesafe/jev-1.13"
    assert body["state"] == {"organe": ROW["organ"], "ordre_du_jour": ROW["lines"]}
    assert body["provider"] == {"data_collection": "deny"}
    assert "meeting_uid" not in str(body["state"])


def test_pick_keeps_the_three_most_likely_above_threshold():
    answers = {
        "sante": {"type": "noul", "noul": 0.9},
        "famille-enfance": {"type": "noul", "noul": 0.95},
        "education": {"type": "noul", "noul": 0.6},
        "sport": {"type": "noul", "noul": 0.55},
        "energie": {"type": "noul", "noul": 0.2},
        "budget": {"type": "refusal"},
    }
    assert pick_themes(answers, 0.5) == ["famille-enfance", "sante", "education"]
    assert pick_themes(answers, 0.92) == ["famille-enfance"]
    assert pick_themes(answers, 0.99) == []


def test_judge_sees_labels_not_ids():
    messages = judge_messages(ROW, ["famille-enfance"], LEXICON)
    assert "Familles et protection de l'enfance" in messages[1]
    assert "TikTok" in messages[1]


def test_parse_verdicts_keeps_only_asked_themes():
    text = '```json\n{"famille-enfance": "correct", "sante": "faux", "budget": "correct"}\n```'
    assert parse_verdicts(text, ["famille-enfance", "sante"]) == {"famille-enfance": True, "sante": False}


def test_measure_compares_classifier_and_rules_on_the_same_verdicts():
    rows = [
        {**ROW, "meeting_uid": "A", "scores": {"famille-enfance": 0.9, "sante": 0.6}, "rules": ["famille-enfance"]},
        {**ROW, "meeting_uid": "B", "scores": {"energie": 0.4}, "rules": []},
    ]
    verdicts = {"A": {"famille-enfance": True, "sante": False}, "B": {"energie": True}}
    report = measure(rows, verdicts, thresholds=[0.3, 0.5, 0.8])
    assert report["rules"] == {"pairs": 1, "correct": 1, "precision": 1.0, "covered": 1, "hearings": 2}
    by = {line["threshold"]: line for line in report["classifier"]}
    assert by[0.3] == {"threshold": 0.3, "pairs": 3, "correct": 2, "precision": 0.667, "covered": 2, "hearings": 2}
    assert by[0.5]["pairs"] == 2 and by[0.5]["covered"] == 1
    assert by[0.8] == {"threshold": 0.8, "pairs": 1, "correct": 1, "precision": 1.0, "covered": 1, "hearings": 2}
