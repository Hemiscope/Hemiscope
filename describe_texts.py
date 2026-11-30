"""Write the neutral description of each text debated (roadmap R5, charter § 7).

For a text, the description holds:

- ``provides``: three to six sentences on what the text changes, each tied to
  one passage of the presentation made in the chamber (minister or rapporteur);
- ``questions``: the points of disagreement, each phrased as a neutral question
  and answered by *verbatim quotes* of deputies from different groups. The
  model never writes a group's position: it only picks the question and the
  quote, and the quote is checked word for word against the speech.

The corpus is closed: the dossier's title and the speeches of the text
(presentation, general discussion, rejection motions). Nothing else is sent.

Every sentence goes through deterministic checks (forbidden words, numbers
that must appear in the cited passage, length, verbatim quotes) and a second
model call that judges whether the cited passage supports it. What fails is
dropped and logged in ``rejected.jsonl``. A text whose description does not
survive gets none: the site then shows its title and figures only.

Generation happens once per text and prompt version, then stays frozen
(charter § 10): the cache is ``descriptions.jsonl``. ``review.json`` records
what a person has read; the server shows unreviewed descriptions only when it
is told to.

Needs ``ANTHROPIC_API_KEY``; without it the cache is simply left as it is.

Usage: python describe_texts.py [--limit 40] [--regenerate UID,UID] [--sample 30]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import re
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

from build_analytics_db import DEFAULT_SPEAKER_DIR, DEFAULT_SPEECHES, load_jsonl
from reference_data import DEFAULT_OPEN_DATA_DIR, ReferenceData
from speakers import SpeakerResolver
from texts import TextGroup, group_speeches


PROMPT_VERSION = "v1"
DEFAULT_MODEL = "claude-sonnet-5-5"
API_URL = "https://api.anthropic.com/v1/messages"
API_VERSION = "2023-06-01"
DEFAULT_DIR = Path("analysis_outputs/texts")
FORBIDDEN_WORDS_FILE = Path(__file__).resolve().parent / "themes" / "forbidden_words.txt"
DEFAULT_REVIEW = Path(__file__).resolve().parent / "themes" / "texts_review.json"

MIN_SPEECHES = 10
PRESENTATION_EXCERPTS = 3
PRESENTATION_CHARS = 4000
GROUP_EXCERPTS_PER_PARTY = 2
GROUP_EXCERPT_CHARS = 1800
MIN_GROUP_EXCERPT_CHARS = 400
MAX_PARTIES = 12
MAX_SENTENCE_WORDS = 35
MAX_QUESTION_WORDS = 30
MAX_QUOTE_WORDS = 40
MIN_PROVIDES = 2
MAX_PROVIDES = 6
MAX_QUESTIONS = 4

PRESENTATION_PREFIXES = ("PRESENTATION",)
GROUP_PREFIXES = ("DISC_GENERALE", "MOTION_RP", "EXPL_VOTE")

WRITER_SYSTEM = """Tu rédiges la fiche d'un texte de loi pour un site civique non partisan, en français.
Tu n'utilises QUE les extraits fournis et le titre du texte. Aucune connaissance extérieure, aucune supposition.

Réponds par un objet JSON et rien d'autre :
{"provides": [{"text": "...", "source": "E1"}],
 "questions": [{"question": "...", "positions": [{"group": "RN", "quote": "...", "source": "E7"}]}]}

provides : de 3 à 6 phrases sur ce que le texte prévoit de changer, d'après les extraits de type « presentation ».
- Une phrase = un fait, au présent, 30 mots au plus ("Le texte prévoit…", "Il crée…", "Il supprime…").
- Chaque phrase s'appuie sur UN seul extrait, dont tu donnes l'identifiant dans "source".
- Aucun jugement, aucun adjectif ou adverbe évaluatif, aucun chiffre qui ne figure pas dans l'extrait cité.
- Ne reprends pas les arguments de celui qui présente le texte : décris seulement ce que le texte change.

questions : de 2 à 4 points de désaccord apparus dans le débat, d'après les extraits de type « groupe ».
- Chaque question est ouverte et neutre, 30 mots au plus, sans présupposé ni position cachée, et se termine par « ? ».
- Chaque question est illustrée par 2 à 4 positions de groupes DIFFÉRENTS. Pour chacune, "group" recopie le groupe de
  l'extrait et "quote" est une citation EXACTE de l'extrait, copiée mot pour mot, 40 mots au plus, choisie parce
  qu'elle répond directement à la question.
- Ne reformule jamais la position d'un groupe et n'en fais aucun résumé : seule la citation exprime la position.
- Donne la parole à tous les groupes qui s'expriment sur la question, sans en privilégier aucun.

Si les extraits ne permettent pas de répondre, renvoie des listes vides."""

VERIFIER_SYSTEM = """Tu contrôles des phrases rédigées pour un site civique non partisan. Pour chaque élément, on te donne
un extrait de débat et soit une phrase censée décrire ce que le texte prévoit, soit une question censée résumer un point
de désaccord.

Réponds par un tableau JSON et rien d'autre : [{"id": "p1", "verdict": "ok" ou "non", "reason": "..."}]

Pour une phrase (id commençant par p) : "ok" seulement si l'extrait établit explicitement TOUT ce que la phrase affirme.
Sinon "non" (affirmation absente, plus forte que l'extrait, ou présentée comme un fait alors que l'extrait n'en
donne que l'intention).
Pour une question (id commençant par q) : "ok" seulement si elle est neutre, c'est-à-dire qu'elle n'oriente pas la
réponse, n'est pas ironique et que les positions citées en sont bien des réponses. Sinon "non"."""


class DescribeError(RuntimeError):
    pass


class AuthError(DescribeError):
    """The key is refused: every other call would fail the same way."""


# ----------------------------------------------------------------------------- corpus


@dataclass
class Excerpt:
    id: str
    kind: str  # "presentation" or "groupe"
    speech_id: str
    author: str
    role: str
    party: str
    date: str
    text: str

    def prompt_block(self) -> str:
        attributes = f'id="{self.id}" type="{self.kind}" date="{self.date}" auteur="{self.author}"'
        if self.kind == "groupe":
            attributes += f' groupe="{self.party}"'
        elif self.role:
            attributes += f' fonction="{self.role}"'
        return f"<extrait {attributes}>\n{self.text}\n</extrait>"


@dataclass
class Corpus:
    group: TextGroup
    excerpts: list[Excerpt] = field(default_factory=list)

    def by_id(self) -> dict[str, Excerpt]:
        return {excerpt.id: excerpt for excerpt in self.excerpts}

    def has_presentation(self) -> bool:
        return any(excerpt.kind == "presentation" for excerpt in self.excerpts)

    def prompt(self) -> str:
        group = self.group
        head = [f"Titre du texte : {group.title}"]
        if group.procedure:
            head.append(f"Procédure : {group.procedure}")
        if group.bill_numbers:
            head.append("Numéros : " + ", ".join(sorted(group.bill_numbers)))
        return "\n".join(head) + "\n\n" + "\n\n".join(excerpt.prompt_block() for excerpt in self.excerpts)

    def digest(self) -> str:
        payload = json.dumps(
            [(e.id, e.speech_id, e.text) for e in self.excerpts] + [self.group.title], ensure_ascii=False
        )
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def cut(text: str, limit: int) -> str:
    """The text up to ``limit`` characters, ended on a sentence boundary when possible."""
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    head = text[:limit]
    boundary = max(head.rfind(". "), head.rfind("? "), head.rfind("! "))
    return head[: boundary + 1] if boundary > limit // 2 else head


def build_corpus(group: TextGroup, resolver: SpeakerResolver) -> Corpus:
    corpus = Corpus(group)
    presentations, by_party = [], {}
    for raw in sorted(group.speeches, key=lambda row: (row["date"], row.get("speech_id", ""))):
        code = raw.get("section_code") or ""
        text = raw.get("text") or ""
        identity = resolver.resolve(raw)
        if identity is None:
            continue
        # The text is presented by the Government and the rapporteurs; the others speak for their group.
        presents = identity.as_government or "rapporteur" in squash(raw.get("role") or "")
        if code.startswith(PRESENTATION_PREFIXES) and presents:
            presentations.append((raw, identity))
        elif (
            code.startswith(PRESENTATION_PREFIXES + GROUP_PREFIXES)
            and not presents
            and len(text) >= MIN_GROUP_EXCERPT_CHARS
        ):
            by_party.setdefault(identity.party_at_speech, []).append((raw, identity))

    def excerpt(kind: str, raw: dict, identity, limit: int) -> Excerpt:
        return Excerpt(
            id="", kind=kind, speech_id=raw["speech_id"], author=identity.name,
            role=(raw.get("role") or "").strip(), party=identity.party_at_speech, date=raw["date"],
            text=cut(raw.get("text") or "", limit),
        )

    longest_first = sorted(presentations, key=lambda item: -len(item[0].get("text") or ""))[:PRESENTATION_EXCERPTS]
    corpus.excerpts = [excerpt("presentation", raw, identity, PRESENTATION_CHARS)
                       for raw, identity in sorted(longest_first, key=lambda item: item[0]["date"])]
    parties = sorted(by_party, key=lambda party: -sum(len(r["text"]) for r, _ in by_party[party]))[:MAX_PARTIES]
    for party in sorted(parties):
        longest = sorted(by_party[party], key=lambda item: -len(item[0].get("text") or ""))[:GROUP_EXCERPTS_PER_PARTY]
        corpus.excerpts += [excerpt("groupe", raw, identity, GROUP_EXCERPT_CHARS) for raw, identity in longest]
    for number, item in enumerate(corpus.excerpts, start=1):
        item.id = f"E{number}"
    return corpus


# ----------------------------------------------------------------------------- checks


def expand_forbidden(words: set[str]) -> set[str]:
    """Each listed word with its feminine, plural and adverb forms (the list holds the masculine singular)."""
    forms: set[str] = set()
    for word in words:
        forms |= {word, word + "s", word + "e", word + "es", word + "ement", word + "ment"}
        if word.endswith("if"):
            stem = word[:-2]
            forms |= {stem + "ive", stem + "ives", stem + "ivement"}
        if word.endswith("eux"):
            stem = word[:-3]
            forms |= {stem + "euse", stem + "euses", stem + "eusement"}
        if word.endswith("al"):
            forms |= {word[:-2] + "aux", word + "ement"}
        if word.endswith("e"):
            forms |= {word + "ment"}
    return forms


def load_forbidden(path: Path = FORBIDDEN_WORDS_FILE) -> set[str]:
    if not path.is_file():
        return set()
    return expand_forbidden({
        line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip() and not line.startswith("#")
    })


def squash(text: str) -> str:
    """Lowercase, accent-free, typographic quotes and spacing flattened: for comparing wordings."""
    text = unicodedata.normalize("NFKD", text.replace("’", "'").replace(" ", " ").replace(" ", " "))
    text = "".join(ch for ch in text if not unicodedata.combining(ch)).lower()
    return re.sub(r"[^a-z0-9']+", " ", text).strip()


def word_count(text: str) -> int:
    return len(text.split())


def forbidden_in(text: str, forbidden: set[str]) -> list[str]:
    words = set(squash(text).replace("'", " ").split())
    return sorted(words & forbidden)


def numbers_in(text: str) -> set[str]:
    return {re.sub(r"[\s.,]", "", match) for match in re.findall(r"\d[\d\s.,]*\d|\d", text)}


def sentence_problems(text: str, excerpt: Excerpt | None, forbidden: set[str]) -> list[str]:
    problems = []
    if excerpt is None:
        return ["source inconnue"]
    if excerpt.kind != "presentation":
        problems.append("source qui n'est pas une présentation")
    if word_count(text) > MAX_SENTENCE_WORDS:
        problems.append("phrase trop longue")
    if found := forbidden_in(text, forbidden):
        problems.append("mots interdits : " + ", ".join(found))
    missing = numbers_in(text) - numbers_in(excerpt.text)
    if missing:
        problems.append("chiffres absents de l'extrait : " + ", ".join(sorted(missing)))
    return problems


def question_problems(text: str, forbidden: set[str]) -> list[str]:
    problems = []
    if not text.strip().endswith("?"):
        problems.append("ce n'est pas une question")
    if word_count(text) > MAX_QUESTION_WORDS:
        problems.append("question trop longue")
    if found := forbidden_in(text, forbidden):
        problems.append("mots interdits : " + ", ".join(found))
    return problems


def quote_problems(quote: str, group: str, excerpt: Excerpt | None) -> list[str]:
    if excerpt is None:
        return ["source inconnue"]
    problems = []
    if excerpt.kind != "groupe" or excerpt.party != group:
        problems.append("le groupe ne correspond pas à l'extrait")
    if word_count(quote) > MAX_QUOTE_WORDS or word_count(quote) < 4:
        problems.append("citation trop longue ou trop courte")
    if squash(quote) not in squash(excerpt.text):
        problems.append("citation absente de l'extrait")
    return problems


# ----------------------------------------------------------------------------- model


def call_model(system: str, user: str, model: str, api_key: str, max_tokens: int = 4000, attempts: int = 5) -> str:
    body = json.dumps({
        "model": model, "max_tokens": max_tokens, "temperature": 0, "system": system,
        "messages": [{"role": "user", "content": user}],
    }).encode("utf-8")
    request = urllib.request.Request(API_URL, data=body, method="POST", headers={
        "content-type": "application/json", "x-api-key": api_key, "anthropic-version": API_VERSION,
    })
    last = ""
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(request, timeout=180) as response:
                payload = json.load(response)
            return "".join(block.get("text", "") for block in payload.get("content", []) if block.get("type") == "text")
        except urllib.error.HTTPError as error:
            last = f"HTTP {error.code}: {error.read()[:300]!r}"
            if error.code in (401, 403):
                raise AuthError(last) from error
            if error.code not in (408, 429, 500, 502, 503, 504, 529):
                raise DescribeError(last) from error
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            last = str(error)
        time.sleep(min(60, 3 * 2 ** attempt))
    raise DescribeError(f"API unreachable after {attempts} attempts: {last}")


def parse_json(text: str):
    text = text.strip()
    start = min((i for i in (text.find("{"), text.find("[")) if i >= 0), default=-1)
    if start < 0:
        raise DescribeError("no JSON in the answer")
    decoder = json.JSONDecoder()
    try:
        return decoder.raw_decode(text[start:])[0]
    except json.JSONDecodeError as error:
        raise DescribeError(f"unreadable JSON: {error}") from error


# ----------------------------------------------------------------------------- one text


def verification_request(provides: list[dict], questions: list[dict], by_id: dict[str, Excerpt]) -> str:
    items = []
    for index, item in enumerate(provides):
        excerpt = by_id[item["source"]]
        items.append(f'<element id="p{index}">\n<extrait>\n{excerpt.text}\n</extrait>\n<phrase>{item["text"]}</phrase>\n</element>')
    for index, item in enumerate(questions):
        quotes = "\n".join(f'- {pos["group"]} : « {pos["quote"]} »' for pos in item["positions"])
        items.append(f'<element id="q{index}">\n<question>{item["question"]}</question>\n<positions>\n{quotes}\n</positions>\n</element>')
    return "\n\n".join(items)


def describe(corpus: Corpus, model: str, api_key: str, forbidden: set[str], ask=None) -> dict:
    """The description of one text, with what was dropped and why."""
    ask = ask or call_model
    by_id = corpus.by_id()
    draft = parse_json(ask(WRITER_SYSTEM, corpus.prompt(), model, api_key))
    dropped: list[dict] = []
    provides = []
    for item in (draft.get("provides") or [])[:MAX_PROVIDES + 2]:
        text, source = str(item.get("text", "")).strip(), str(item.get("source", ""))
        problems = sentence_problems(text, by_id.get(source), forbidden)
        if problems:
            dropped.append({"kind": "phrase", "text": text, "problems": problems})
        else:
            provides.append({"text": text, "source": source})
    questions = []
    for item in (draft.get("questions") or [])[:MAX_QUESTIONS + 2]:
        text = str(item.get("question", "")).strip()
        problems = question_problems(text, forbidden)
        positions, seen = [], set()
        for position in item.get("positions") or []:
            group, quote, source = (str(position.get(key, "")).strip() for key in ("group", "quote", "source"))
            issues = quote_problems(quote, group, by_id.get(source))
            if issues:
                dropped.append({"kind": "citation", "text": quote, "problems": issues})
            elif group not in seen:
                seen.add(group)
                positions.append({"group": group, "quote": quote, "source": source})
        if len(positions) < 2:
            problems.append("moins de deux groupes cités")
        if problems:
            dropped.append({"kind": "question", "text": text, "problems": problems})
        else:
            questions.append({"question": text, "positions": positions})
    if provides or questions:
        verdicts = parse_json(ask(VERIFIER_SYSTEM, verification_request(provides, questions, by_id), model, api_key, 2000))
        judged = {str(v.get("id")): v for v in verdicts if isinstance(v, dict)}
        kept_provides = []
        for index, item in enumerate(provides):
            verdict = judged.get(f"p{index}", {})
            if verdict.get("verdict") == "ok":
                kept_provides.append(item)
            else:
                dropped.append({"kind": "phrase", "text": item["text"], "problems": ["non appuyée : " + str(verdict.get("reason", "pas de verdict"))]})
        kept_questions = []
        for index, item in enumerate(questions):
            verdict = judged.get(f"q{index}", {})
            if verdict.get("verdict") == "ok":
                kept_questions.append(item)
            else:
                dropped.append({"kind": "question", "text": item["question"], "problems": ["non neutre : " + str(verdict.get("reason", "pas de verdict"))]})
        provides, questions = kept_provides, kept_questions
    written = len(draft.get("provides") or []) + len(draft.get("questions") or [])
    return {"provides": provides, "questions": questions[:MAX_QUESTIONS], "dropped": dropped, "written": written}


def finish(uid: str, corpus: Corpus, outcome: dict, model: str) -> dict:
    """The record to store: pending review, sources resolved to the speeches."""
    by_id = corpus.by_id()

    def origin(source: str) -> dict:
        excerpt = by_id[source]
        return {"speech_id": excerpt.speech_id, "author": excerpt.author, "role": excerpt.role,
                "party": excerpt.party, "date": excerpt.date}

    return {
        "uid": uid,
        "title": corpus.group.title,
        "provides": [{"text": item["text"], **origin(item["source"])} for item in outcome["provides"]],
        "questions": [
            {"question": item["question"],
             "positions": [{"group": pos["group"], "quote": pos["quote"], **origin(pos["source"])} for pos in item["positions"]]}
            for item in outcome["questions"]
        ],
        "model": model,
        "prompt_version": PROMPT_VERSION,
        "source_hash": corpus.digest(),
        "generated_on": date.today().isoformat(),
        "review": "pending",
    }


def usable(outcome: dict) -> bool:
    return len(outcome["provides"]) >= MIN_PROVIDES


# ----------------------------------------------------------------------------- review


def apply_review(records: list[dict], review_path: Path) -> list[dict]:
    """Mark what a person has read; drop what they refused."""
    review = json.loads(review_path.read_text(encoding="utf-8")) if review_path.is_file() else {}
    approved = set(review.get("approved") or [])
    refused = set(review.get("rejected") or [])
    approve_all_for = review.get("approve_all_prompt_version")
    result = []
    for record in records:
        if record["uid"] in refused:
            continue
        if record["uid"] in approved or approve_all_for == record["prompt_version"]:
            record = {**record, "review": "approved"}
        result.append(record)
    return result


def review_sample(records: list[dict], size: int, path: Path, seed: str) -> None:
    """A page a person can read to check descriptions against their sources."""
    chosen = random.Random(seed).sample(records, min(size, len(records)))
    lines = [f"# Relecture : {len(chosen)} descriptions tirées au sort ({date.today().isoformat()})", "",
             "Pour chaque texte, vérifier que chaque phrase est appuyée par sa source, que les questions sont neutres",
             "et que les groupes cités pèsent à peu près autant. Reporter l'uid dans `themes/texts_review.json`",
             "(`approved` ou `rejected`).", ""]
    for record in chosen:
        lines += [f"## {record['title']}", f"`{record['uid']}`", "", "**Ce que prévoit le texte**"]
        lines += [f"- {item['text']}  \n  _{item['author']}, {item['role'] or 'député'}, {item['date']} ({item['speech_id']})_"
                  for item in record["provides"]]
        lines += ["", "**Questions en débat**"]
        for question in record["questions"]:
            lines.append(f"- {question['question']}")
            lines += [f"  - {pos['group']} : « {pos['quote']} » ({pos['author']}, {pos['date']})" for pos in question["positions"]]
        lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


# ----------------------------------------------------------------------------- run


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--speeches", type=Path, default=DEFAULT_SPEECHES)
    parser.add_argument("--speaker-dir", type=Path, default=DEFAULT_SPEAKER_DIR)
    parser.add_argument("--open-data", type=Path, default=DEFAULT_OPEN_DATA_DIR)
    parser.add_argument("--dir", type=Path, default=DEFAULT_DIR, help="cache and logs")
    parser.add_argument("--review", type=Path, default=DEFAULT_REVIEW)
    parser.add_argument("--model", default=os.environ.get("TEXTS_MODEL", DEFAULT_MODEL))
    parser.add_argument("--limit", type=int, default=int(os.environ.get("TEXTS_MAX_PER_RUN", "40")),
                        help="new descriptions per run (0 = none)")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--regenerate", default="", help="comma-separated uids to write again")
    parser.add_argument("--sample", type=int, default=30, help="descriptions to put in the review page")
    parser.add_argument("--dry-run", action="store_true", help="build the corpora and print their size, call nothing")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    args.dir.mkdir(parents=True, exist_ok=True)
    cache_path = args.dir / "descriptions.jsonl"
    regenerate = {uid for uid in args.regenerate.split(",") if uid}
    # Later lines win; a description of an older prompt version stays published until it is replaced.
    cache = {record["uid"]: record for record in load_jsonl(cache_path)}
    current = {uid for uid, record in cache.items() if record.get("prompt_version") == PROMPT_VERSION}
    refused = {r["uid"] for r in load_jsonl(args.dir / "rejected.jsonl") if r.get("prompt_version") == PROMPT_VERSION}
    done = (current | refused) - regenerate
    api_key = os.environ.get("ANTHROPIC_API_KEY", "")
    new_records: list[dict] = []
    if args.limit > 0 and not api_key and not args.dry_run:
        print("ANTHROPIC_API_KEY is not set: nothing new is written.")
    elif args.limit > 0:
        reference = ReferenceData(args.open_data)
        resolver = SpeakerResolver(reference, args.speaker_dir)
        groups = group_speeches(reference, load_jsonl(args.speeches))
        todo = [
            group for group in groups.values()
            if group.uid not in done and len(group.speeches) >= MIN_SPEECHES
        ]
        todo.sort(key=lambda group: (max(r["date"] for r in group.speeches), len(group.speeches)), reverse=True)
        forbidden = load_forbidden()
        jobs = []
        for group in todo:
            corpus = build_corpus(group, resolver)
            if corpus.has_presentation():
                jobs.append(corpus)
            if len(jobs) >= args.limit:
                break
        print(f"{len(todo)} texts without description, {len(jobs)} to write now with {args.model}")
        if args.dry_run:
            sizes = sorted(len(job.prompt()) for job in jobs)
            if sizes:
                print(f"prompt size in characters: min {sizes[0]}, median {sizes[len(sizes) // 2]}, max {sizes[-1]}")
                (args.dir / "dry-run-prompt.txt").write_text(jobs[0].prompt(), encoding="utf-8")
                print(f"first prompt written to {args.dir / 'dry-run-prompt.txt'}")
            return
        stats = {"written": 0, "kept": 0, "texts": 0, "described": 0}

        refused = threading.Event()

        def work(corpus: Corpus) -> tuple[Corpus, dict | None, str]:
            if refused.is_set():
                return corpus, None, "skipped: the API key was refused"
            try:
                return corpus, describe(corpus, args.model, api_key, forbidden), ""
            except AuthError as error:
                refused.set()
                return corpus, None, str(error)
            except DescribeError as error:
                return corpus, None, str(error)

        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool, \
                cache_path.open("a", encoding="utf-8") as out, \
                (args.dir / "rejected.jsonl").open("a", encoding="utf-8") as rejected:
            for corpus, outcome, error in pool.map(work, jobs):
                uid = corpus.group.uid
                if outcome is None:
                    print(f"[skip] {uid}: {error}", file=sys.stderr)
                    continue
                stats["texts"] += 1
                stats["written"] += outcome["written"]
                stats["kept"] += len(outcome["provides"]) + len(outcome["questions"])
                if usable(outcome):
                    record = finish(uid, corpus, outcome, args.model)
                    out.write(json.dumps(record, ensure_ascii=False) + "\n")
                    out.flush()
                    cache[uid] = record
                    new_records.append(record)
                    stats["described"] += 1
                else:
                    rejected.write(json.dumps({"uid": uid, "title": corpus.group.title, "prompt_version": PROMPT_VERSION,
                                               "dropped": outcome["dropped"]}, ensure_ascii=False) + "\n")
        if refused.is_set():
            # In GitHub Actions this shows on the run; the data refresh itself goes on without new descriptions.
            print("::warning title=Descriptions des textes::La clé ANTHROPIC_API_KEY est refusée par l'API : aucune description écrite.")
        rate = stats["kept"] / stats["written"] if stats["written"] else 0
        print(f"{stats['described']}/{stats['texts']} texts described; {stats['kept']}/{stats['written']} "
              f"sentences and questions kept ({rate:.0%})")
        (args.dir / "evaluation.json").write_text(json.dumps({**stats, "run": date.today().isoformat(),
                                                              "model": args.model, "prompt_version": PROMPT_VERSION}), encoding="utf-8")
    final = apply_review(list(cache.values()), args.review)
    if cache:
        with cache_path.open("w", encoding="utf-8") as handle:
            for record in cache.values():
                handle.write(json.dumps(record, ensure_ascii=False) + "\n")
    with (args.dir / "published.jsonl").open("w", encoding="utf-8") as handle:
        for record in final:
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")
    pool_for_sample = new_records or final
    if pool_for_sample and args.sample > 0:
        review_sample(pool_for_sample, args.sample, args.dir / "review-sample.md", date.today().isoformat())
    print(f"{len(final)} descriptions in {args.dir / 'published.jsonl'} "
          f"({sum(1 for r in final if r['review'] == 'approved')} reviewed)")


if __name__ == "__main__":
    main()
