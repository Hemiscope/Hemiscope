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


import json
import sqlite3
import tempfile

from classify_hearings import apply_to_agenda, cache_key

SCHEMA = Path("agenda_schema.sql").read_text(encoding="utf-8")


def agenda_with(hearings: list[tuple[str, str, str, list[str], str]]) -> Path:
    """hearings: (uid, state, organ_name, items, rule theme or '')."""
    path = Path(tempfile.mkdtemp()) / "agenda.sqlite"
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    db.execute("INSERT INTO meta VALUES ('counts', '{}')")
    for uid, state, organ, items, rule in hearings:
        db.execute(
            "INSERT INTO meetings VALUES (?, 'commission', ?, '2026-01-01', '', '', 'PO1', ?, '', 'COMPER', '', '', '', 0, 0, '[]')",
            (uid, state, organ),
        )
        themes = [{"id": rule, "label": rule}] if rule else []
        db.execute("INSERT INTO hearings VALUES (?, ?, ?, ?)",
                   (uid, json.dumps(items), json.dumps(themes), "objet" if rule else ""))
        if rule:
            db.execute("INSERT INTO hearing_themes VALUES (?, ?)", (rule, uid))
    db.commit()
    db.close()
    return path


def fake_jev(scores_by_text):
    calls = []

    def ask(body):
        calls.append(body)
        text = " ".join(body["state"]["ordre_du_jour"])
        scores = scores_by_text.get(text, {})
        return {theme: {"type": "noul", "noul": scores.get(theme, 0.01)} for theme in body["questions"]}, 0.0004

    return ask, calls


def test_classifier_replaces_rule_themes_and_indexes_them():
    agenda = agenda_with([
        ("M1", "confirme", "Commission des lois", ["Audition sur la cybersécurité des hôpitaux"], "securite"),
        ("M2", "confirme", "Commission des affaires sociales", ["Audition de M. Exemple"], ""),
    ])
    ask, _ = fake_jev({"Audition sur la cybersécurité des hôpitaux": {"sante": 0.9}})
    cache = agenda.parent / "cache.jsonl"
    summary = apply_to_agenda(agenda, cache, LEXICON, "typesafe/jev-1.13", ask, threshold=0.5)
    db = sqlite3.connect(agenda)
    rows = dict(db.execute("SELECT meeting_uid, themes || '|' || theme_source FROM hearings"))
    assert rows["M1"] == '[{"id": "sante", "label": "Santé et hôpital"}]|classifieur'
    assert rows["M2"] == "[]|"
    assert db.execute("SELECT theme, meeting_uid FROM hearing_themes").fetchall() == [("sante", "M1")]
    meta = json.loads(db.execute("SELECT value FROM meta WHERE key = 'hearing_classifier'").fetchone()[0])
    assert meta["model"] == "typesafe/jev-1.13" and meta["threshold"] == 0.5
    assert summary["asked"] == 2 and summary["cached"] == 0


def test_cache_avoids_asking_twice_and_follows_the_text():
    agenda = agenda_with([("M1", "confirme", "Commission des lois", ["Audition sur la police"], "")])
    cache = agenda.parent / "cache.jsonl"
    ask, calls = fake_jev({"Audition sur la police": {"securite": 0.8}})
    apply_to_agenda(agenda, cache, LEXICON, "typesafe/jev-1.13", ask, threshold=0.5)
    summary = apply_to_agenda(agenda, cache, LEXICON, "typesafe/jev-1.13", ask, threshold=0.5)
    assert len(calls) == 1 and summary["cached"] == 1
    row = {"organ": "Commission des lois", "lines": ["Audition sur la police"]}
    assert cache_key(row, "typesafe/jev-1.13", theme_questions(LEXICON)) != cache_key(
        {**row, "lines": ["Audition sur la justice"]}, "typesafe/jev-1.13", theme_questions(LEXICON))


def test_cancelled_meetings_are_not_sent_and_budget_keeps_the_rules():
    agenda = agenda_with([
        ("M1", "annule", "Commission des lois", ["Audition annulée"], ""),
        ("M2", "confirme", "Commission des lois", ["Audition sur la police"], "securite"),
        ("M3", "confirme", "Commission des lois", ["Audition sur les prisons"], "justice"),
    ])
    ask, calls = fake_jev({"Audition sur la police": {"securite": 0.9}})
    summary = apply_to_agenda(agenda, agenda.parent / "c.jsonl", LEXICON, "typesafe/jev-1.13", ask,
                              threshold=0.5, budget_usd=0.0004)
    assert len(calls) == 1 and summary["kept_rules"] == 1
    db = sqlite3.connect(agenda)
    sources = dict(db.execute("SELECT meeting_uid, theme_source FROM hearings"))
    assert sources["M1"] == ""
    assert sorted(sources.values()) == ["", "classifieur", "objet"]
