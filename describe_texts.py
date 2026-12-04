"""Write the neutral description of each text debated (roadmap R5, charter § 7).

For a text, the description holds:

- ``provides``: three to six sentences on what the text changes, each tied to
  one passage of the presentation made in the chamber (minister or rapporteur);
- ``groups``: the same three headings for every group (thesis defended, factual
  arguments, measures proposed), each filled with *verbatim quotes* or left empty
  when the group said nothing of the kind: a symmetric frame, no summary;
- ``questions``: the points of divergence, each phrased as a neutral question
  and answered by quotes of different groups taken from ``groups``. The model
  never writes a group's position: it only picks the question and the quote,
  and the quote is checked word for word against the speech.

Map-reduce: each passage of the presentation and each group are read in a call
of their own (map); the sentences are then chosen and the divergences drawn from
checked material only (reduce). Temperature 0, and every prompt asks to use the
passages only and to leave a heading empty rather than fill a gap.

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

A model id with a slash (``mistralai/mistral-large-4-0``) goes through OpenRouter's
EU endpoint and needs ``OPENROUTER_API_KEY``; any other id goes to Anthropic and
needs ``ANTHROPIC_API_KEY``. Without the key the cache is simply left as it is.
``--judge`` picks another model for the second call; by default the writer judges.

Usage: python describe_texts.py [--limit 40] [--regenerate UID,UID] [--sample 30] [--judge MODEL]
"""

from __future__ import annotations

import argparse
import hashlib
import http.client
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
from datetime import date, datetime, timezone
from pathlib import Path

from build_analytics_db import DEFAULT_SPEAKER_DIR, DEFAULT_SPEECHES, load_jsonl
from reference_data import DEFAULT_OPEN_DATA_DIR, ReferenceData
from speakers import SpeakerResolver
from text_utils import cut  # noqa: F401  (re-exported: describe_texts.cut stays importable)
from texts import TextGroup, group_speeches


PROMPT_VERSION = "v2"
# Chosen on 1 December 2026 after the comparison on 27 texts (compare_text_models.py).
DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash-1017"
API_URL = "https://api.anthropic.com/v1/messages"
API_VERSION = "2023-06-01"
# Standard endpoint (roadmap § 10: European routing needs a Business plan, not taken); only public debates are sent.
# OPENROUTER_BASE_URL=https://eu.openrouter.ai/api/v1 keeps everything in the EU once that plan exists.
OPENROUTER_URL = os.environ.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/") + "/chat/completions"
# Reasoning models spend output tokens before answering: a low ceiling would cut the JSON short.
OPENROUTER_MIN_TOKENS = 16000
DEFAULT_DIR = Path("analysis_outputs/texts")
FORBIDDEN_WORDS_FILE = Path(__file__).resolve().parent / "themes" / "forbidden_words.txt"
ALLOWED_EXPRESSIONS_FILE = Path(__file__).resolve().parent / "themes" / "allowed_expressions.txt"
DEFAULT_REVIEW = Path(__file__).resolve().parent / "themes" / "texts_review.json"

MIN_SPEECHES = 10
PRESENTATION_EXCERPTS = 3
# Map-reduce: each passage is read on its own, so the model never has to find a fact in the middle of a long prompt.
PRESENTATION_CHARS = 4000
PRESENTATION_CHUNKS = 3
GROUP_EXCERPTS_PER_PARTY = 3
GROUP_EXCERPT_CHARS = 3000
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

GROUNDING = """Utilise uniquement le texte fourni : les extraits et le titre. Aucune connaissance extérieure, aucune
supposition. Si une information est absente des extraits, indique-le en renvoyant une liste vide, sans combler le vide."""

PROVIDES_MAP_SYSTEM = """Tu décris ce que prévoit un texte de loi pour un site civique non partisan, en français.
""" + GROUNDING + """

On te donne UN passage de la présentation du texte en séance (Gouvernement ou rapporteur).
Réponds par un objet JSON et rien d'autre : {"provides": [{"text": "...", "source": "E1"}]}

- De 0 à 4 phrases sur ce que le texte change, d'après ce seul passage.
- Une phrase = un fait, au présent, 30 mots au plus ("Le texte prévoit…", "Il crée…", "Il supprime…").
- "source" est l'identifiant du passage.
- Aucun jugement, aucun adjectif ou adverbe évaluatif, aucun chiffre qui ne figure pas dans le passage.
- Ne reprends pas les arguments de celui qui présente : décris seulement ce que le texte change."""

PROVIDES_REDUCE_SYSTEM = """Tu assembles la fiche d'un texte de loi pour un site civique non partisan. On te donne des
phrases numérotées, déjà vérifiées, tirées de plusieurs passages de la présentation du texte.
Réponds par un objet JSON et rien d'autre : {"keep": [0, 3, 5]}

Garde de 3 à 6 phrases, sans doublon, qui couvrent ensemble les principaux changements prévus, dans l'ordre où un
lecteur les comprend le mieux. Tu ne réécris rien : tu choisis seulement des numéros."""

GROUP_MAP_SYSTEM = """Tu prépares, pour un site civique non partisan, la position d'UN groupe parlementaire dans le débat
sur un texte de loi. Le même cadre est appliqué à tous les groupes, sans exception.
""" + GROUNDING + """

Réponds par un objet JSON et rien d'autre :
{"these": [{"quote": "...", "source": "E2"}],
 "arguments": [{"quote": "...", "source": "E2"}],
 "mesures": [{"quote": "...", "source": "E3"}]}

- these : 1 citation qui dit le mieux la thèse défendue par le groupe sur le texte (pour, contre, à quelles conditions).
- arguments : de 0 à 2 citations qui avancent un fait vérifiable (chiffre, situation, effet attendu) à l'appui de la thèse.
- mesures : de 0 à 2 citations qui proposent un amendement, une mesure ou une modification précise.
- Chaque citation est EXACTE, copiée mot pour mot d'un extrait, de 4 à 40 mots ; "source" est l'identifiant de cet extrait.
- Tu ne reformules rien et ne résumes rien : seule la citation exprime la position.
- Si les extraits ne contiennent rien pour une rubrique, renvoie une liste vide pour cette rubrique."""

DIVERGENCE_SYSTEM = """Tu fais ressortir, pour un site civique non partisan, les points de divergence d'un débat
parlementaire. On te donne des citations numérotées (Q1, Q2…), déjà vérifiées, chacune avec son groupe.
""" + GROUNDING + """

Réponds par un objet JSON et rien d'autre : {"questions": [{"question": "...", "quotes": ["Q1", "Q4"]}]}

- De 2 à 4 questions sur lesquelles les groupes divergent.
- Chaque question est ouverte et neutre, 30 mots au plus, sans présupposé ni position cachée, et se termine par « ? ».
- Chaque question est illustrée par 2 à 4 citations de groupes DIFFÉRENTS qui y répondent directement.
- Donne la parole à tous les groupes qui s'expriment sur la question, sans en privilégier aucun.
- Si les citations ne font apparaître aucune divergence, renvoie une liste vide."""

VERIFIER_SYSTEM = """Tu contrôles des éléments rédigés pour un site civique non partisan.

Réponds par un tableau JSON et rien d'autre : [{"id": "p1", "verdict": "ok" ou "non", "reason": "..."}]

Pour une phrase (id commençant par p) : "ok" seulement si l'extrait établit explicitement TOUT ce que la phrase affirme.
Sinon "non" (affirmation absente, plus forte que l'extrait, ou présentée comme un fait alors que l'extrait n'en
donne que l'intention).
Pour une question (id commençant par q) : "ok" seulement si elle est neutre, c'est-à-dire qu'elle n'oriente pas la
réponse, n'est pas ironique et que les positions citées en sont bien des réponses. Sinon "non".
Pour une citation classée (id commençant par g) : "ok" seulement si elle relève bien de sa rubrique : « thèse » si
elle dit la position du groupe sur le texte, « argument factuel » si elle avance un fait vérifiable, « mesure » si elle
propose un amendement ou une modification précise. Sinon "non"."""

GROUP_FIELDS = {"these": "thèse", "arguments": "argument factuel", "mesures": "mesure"}
GROUP_FIELD_LIMITS = {"these": 1, "arguments": 2, "mesures": 2}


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

    def prompt_for(self, excerpts: list[Excerpt]) -> str:
        """The title and only these passages: one step of the map."""
        return f"Titre du texte : {self.group.title}\n\n" + "\n\n".join(excerpt.prompt_block() for excerpt in excerpts)

    def presentation(self) -> list[Excerpt]:
        return [excerpt for excerpt in self.excerpts if excerpt.kind == "presentation"]

    def parties(self) -> dict[str, list[Excerpt]]:
        found: dict[str, list[Excerpt]] = {}
        for excerpt in self.excerpts:
            if excerpt.kind == "groupe":
                found.setdefault(excerpt.party, []).append(excerpt)
        return found

    def digest(self) -> str:
        payload = json.dumps(
            [(e.id, e.speech_id, e.text) for e in self.excerpts] + [self.group.title], ensure_ascii=False
        )
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def chunks(text: str, limit: int, count: int) -> list[str]:
    """At most ``count`` pieces of about ``limit`` characters, each ended on a sentence when possible."""
    pieces, rest = [], re.sub(r"\s+", " ", text).strip()
    while rest and len(pieces) < count:
        piece = cut(rest, limit)
        pieces.append(piece)
        rest = rest[len(piece):].strip()
    return pieces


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

    def excerpt(kind: str, raw: dict, identity, limit: int, text: str | None = None) -> Excerpt:
        return Excerpt(
            id="", kind=kind, speech_id=raw["speech_id"], author=identity.name,
            role=(raw.get("role") or "").strip(), party=identity.party_at_speech, date=raw["date"],
            text=text if text is not None else cut(raw.get("text") or "", limit),
        )

    longest_first = sorted(presentations, key=lambda item: -len(item[0].get("text") or ""))[:PRESENTATION_EXCERPTS]
    corpus.excerpts = [excerpt("presentation", raw, identity, PRESENTATION_CHARS, piece)
                       for raw, identity in sorted(longest_first, key=lambda item: item[0]["date"])
                       for piece in chunks(raw.get("text") or "", PRESENTATION_CHARS, PRESENTATION_CHUNKS)]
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


def load_allowed(path: Path = ALLOWED_EXPRESSIONS_FILE) -> list[str]:
    if not path.is_file():
        return []
    return [line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip() and not line.startswith("#")]


ALLOWED_EXPRESSIONS = load_allowed()


def forbidden_in(text: str, forbidden: set[str], allowed: list[str] | None = None) -> list[str]:
    """Words of appreciation in the text, once legal terms such as « entités importantes » (NIS 2) are set aside."""
    flat = " " + squash(text).replace("'", " ") + " "
    for expression in sorted(ALLOWED_EXPRESSIONS if allowed is None else allowed, key=len, reverse=True):
        flat = flat.replace(f" {expression} ", " ")
    return sorted(set(flat.split()) & forbidden)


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


def via_openrouter(model: str) -> bool:
    """OpenRouter ids name their lab (``deepseek/...``); Anthropic ids do not."""
    return "/" in model


def key_for(model: str) -> tuple[str, str]:
    """The environment variable that holds the key for this model, and its value."""
    name = "OPENROUTER_API_KEY" if via_openrouter(model) else "ANTHROPIC_API_KEY"
    return name, os.environ.get(name, "")


class Usage:
    """Tokens and cost per model, summed across threads (for the comparison of models)."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.by_model: dict[str, dict[str, float]] = {}

    def add(self, model: str, input_tokens: int, output_tokens: int, cost: float | None) -> None:
        with self.lock:
            entry = self.by_model.setdefault(model, {"calls": 0, "input_tokens": 0, "output_tokens": 0, "cost_usd": 0.0})
            entry["calls"] += 1
            entry["input_tokens"] += input_tokens
            entry["output_tokens"] += output_tokens
            entry["cost_usd"] += cost or 0.0


USAGE = Usage()


def current_month() -> str:
    """The UTC month, "YYYY-MM": the key of the spending ledger."""
    return datetime.now(timezone.utc).strftime("%Y-%m")


class SpendLedger:
    """Dollars spent per month ({"YYYY-MM": usd} in a JSON file), summed across threads.

    The monthly cap of the nightly batch (roadmap, section 10) is checked against it.
    """

    def __init__(self, months: dict[str, float], month: str, path: Path | None) -> None:
        self.lock = threading.Lock()
        self.months = months
        self.month = month
        self.path = path

    @classmethod
    def load(cls, path: Path, month: str) -> "SpendLedger":
        months: dict[str, float] = {}
        if path.exists():
            months = {key: float(value) for key, value in json.loads(path.read_text(encoding="utf-8")).items()}
        return cls(months, month, path)

    def add(self, usd: float) -> None:
        with self.lock:
            self.months[self.month] = self.months.get(self.month, 0.0) + usd

    def spent(self) -> float:
        with self.lock:
            return self.months.get(self.month, 0.0)

    def save(self) -> None:
        if self.path is None:
            return
        with self.lock:
            text = json.dumps(self.months, indent=2, sort_keys=True)
        temporary = self.path.with_suffix(self.path.suffix + ".tmp")
        temporary.write_text(text, encoding="utf-8")
        temporary.replace(self.path)


# Replaced by main() with the ledger of the data directory; empty (and never saved) otherwise.
LEDGER = SpendLedger({}, "", None)


def build_request(system: str, user: str, model: str, api_key: str, max_tokens: int) -> urllib.request.Request:
    if via_openrouter(model):
        body = {
            "model": model, "max_tokens": max(max_tokens, OPENROUTER_MIN_TOKENS), "temperature": 0,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "usage": {"include": True},
            # No provider that keeps or trains on the prompts (roadmap § 10).
            "provider": {"data_collection": "deny", "zdr": True},
        }
        effort = os.environ.get("TEXTS_REASONING_EFFORT", "")
        if effort:
            body["reasoning"] = {"effort": effort, "exclude": True}
        return urllib.request.Request(OPENROUTER_URL, data=json.dumps(body).encode("utf-8"), method="POST", headers={
            "content-type": "application/json", "authorization": f"Bearer {api_key}",
            # OpenRouter's edge refuses urllib's default agent (Cloudflare "error code: 1010"): say who calls.
            "user-agent": "Hemiscope/1.0 (+https://github.com/Hemiscope/Hemiscope)",
            "http-referer": "https://github.com/Hemiscope/Hemiscope", "x-title": "Hemiscope",
        })
    body = {
        "model": model, "max_tokens": max_tokens, "temperature": 0, "system": system,
        "messages": [{"role": "user", "content": user}],
    }
    return urllib.request.Request(API_URL, data=json.dumps(body).encode("utf-8"), method="POST", headers={
        "content-type": "application/json", "x-api-key": api_key, "anthropic-version": API_VERSION,
    })


def answer_text(model: str, payload: dict) -> str:
    """The text of the answer, after recording what it cost."""
    usage = payload.get("usage") or {}
    if via_openrouter(model):
        USAGE.add(model, int(usage.get("prompt_tokens") or 0), int(usage.get("completion_tokens") or 0), usage.get("cost"))
        LEDGER.add(float(usage.get("cost") or 0.0))
        choices = payload.get("choices") or [{}]
        return str((choices[0].get("message") or {}).get("content") or "")
    USAGE.add(model, int(usage.get("input_tokens") or 0), int(usage.get("output_tokens") or 0), None)
    return "".join(block.get("text", "") for block in payload.get("content", []) if block.get("type") == "text")


def call_model(system: str, user: str, model: str, api_key: str, max_tokens: int = 4000, attempts: int = 5) -> str:
    request = build_request(system, user, model, api_key, max_tokens)
    last = ""
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(request, timeout=300) as response:
                payload = json.load(response)
            return answer_text(model, payload)
        except urllib.error.HTTPError as error:
            last = f"HTTP {error.code}: {error.read()[:300]!r}"
            if error.code in (401, 403):
                raise AuthError(last) from error
            if error.code not in (408, 429, 500, 502, 503, 504, 529):
                raise DescribeError(last) from error
        except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException, json.JSONDecodeError) as error:
            # Also an answer cut mid-way (IncompleteRead) or left unreadable: the same request is sent again.
            last = f"{type(error).__name__}: {error}"
        time.sleep(min(60, 3 * 2 ** attempt))
    raise DescribeError(f"API unreachable after {attempts} attempts: {last}")


def parse_object(text: str) -> dict:
    """A JSON object from the answer; anything else counts as an empty answer."""
    found = parse_json(text)
    return found if isinstance(found, dict) else {}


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


def verification_request(provides: list[dict], questions: list[dict], by_id: dict[str, Excerpt],
                         classified: list[dict] | None = None) -> str:
    items = []
    for index, item in enumerate(provides):
        excerpt = by_id[item["source"]]
        items.append(f'<element id="p{index}">\n<extrait>\n{excerpt.text}\n</extrait>\n<phrase>{item["text"]}</phrase>\n</element>')
    for index, item in enumerate(questions):
        quotes = "\n".join(f'- {pos["group"]} : « {pos["quote"]} »' for pos in item["positions"])
        items.append(f'<element id="q{index}">\n<question>{item["question"]}</question>\n<positions>\n{quotes}\n</positions>\n</element>')
    for index, item in enumerate(classified or []):
        items.append(f'<element id="g{index}">\n<groupe>{item["group"]}</groupe>\n<rubrique>{GROUP_FIELDS[item["field"]]}</rubrique>\n'
                     f'<citation>{item["quote"]}</citation>\n</element>')
    return "\n\n".join(items)


def unreadable(kind: str, item: object) -> dict:
    """An element the model did not shape as asked (a bare string instead of an object): dropped, never fatal."""
    return {"kind": kind, "text": str(item)[:300], "problems": ["élément illisible"]}


def describe(corpus: Corpus, model: str, api_key: str, forbidden: set[str], ask=None,
             judge: str | None = None, judge_key: str | None = None) -> dict:
    """The description of one text, with what was dropped and why.

    Map-reduce: each presentation passage and each group are read on their own (map), then the
    sentences are chosen and the divergences drawn from checked material only (reduce). A last call,
    by ``judge`` (the writer by default), checks every sentence, question and classified quote.
    """
    ask = ask or call_model
    judge, judge_key = judge or model, judge_key if judge_key is not None else api_key
    by_id = corpus.by_id()
    dropped: list[dict] = []
    written = 0

    # Map 1: what the text provides, passage by passage.
    candidates: list[dict] = []
    for passage in corpus.presentation():
        draft = parse_object(ask(PROVIDES_MAP_SYSTEM, corpus.prompt_for([passage]), model, api_key))
        for item in (draft.get("provides") or [])[:4]:
            written += 1
            if not isinstance(item, dict):
                dropped.append(unreadable("phrase", item))
                continue
            text, source = str(item.get("text", "")).strip(), str(item.get("source", ""))
            problems = sentence_problems(text, by_id.get(source), forbidden)
            if source != passage.id and not problems:
                problems = ["source d'un autre passage"]
            if problems:
                dropped.append({"kind": "phrase", "text": text, "problems": problems})
            else:
                candidates.append({"text": text, "source": source})
    # Reduce 1: choose, never rewrite.
    provides = candidates
    if len(candidates) > MAX_PROVIDES:
        listing = "\n".join(f"{index}. {item['text']}" for index, item in enumerate(candidates))
        keep = parse_object(ask(PROVIDES_REDUCE_SYSTEM, listing, model, api_key, 1000)).get("keep") or []
        chosen = [int(i) for i in keep if str(i).isdigit() and int(i) < len(candidates)]
        provides = [candidates[i] for i in dict.fromkeys(chosen)][:MAX_PROVIDES] or candidates[:MAX_PROVIDES]

    # Map 2: the same frame for every group, quotes only.
    groups: list[dict] = []
    for party, excerpts in sorted(corpus.parties().items()):
        draft = parse_object(ask(GROUP_MAP_SYSTEM, corpus.prompt_for(excerpts), model, api_key))
        entry = {"group": party, **{field: [] for field in GROUP_FIELDS}}
        for field, limit in GROUP_FIELD_LIMITS.items():
            for item in (draft.get(field) or [])[:limit]:
                written += 1
                if not isinstance(item, dict):
                    dropped.append(unreadable("citation", item))
                    continue
                quote, source = str(item.get("quote", "")).strip(), str(item.get("source", ""))
                issues = quote_problems(quote, party, by_id.get(source))
                if issues:
                    dropped.append({"kind": "citation", "text": quote, "problems": issues})
                elif not any(squash(quote) == squash(other["quote"]) for other in entry[field]):
                    entry[field].append({"quote": quote, "source": source})
        groups.append(entry)

    # Reduce 2: divergences, drawn from the checked quotes.
    catalogue = [{"id": f"Q{n}", "group": g["group"], **item}
                 for n, (g, item) in enumerate(((g, item) for g in groups for field in GROUP_FIELDS for item in g[field]), start=1)]
    questions = []
    if len({item["group"] for item in catalogue}) >= 2:
        listing = "\n".join(f'{item["id"]} [{item["group"]}] « {item["quote"]} »' for item in catalogue)
        draft = parse_object(ask(DIVERGENCE_SYSTEM, f"Titre du texte : {corpus.group.title}\n\n{listing}", model, api_key))
        known = {item["id"]: item for item in catalogue}
        for item in (draft.get("questions") or [])[:MAX_QUESTIONS + 2]:
            written += 1
            if not isinstance(item, dict):
                dropped.append(unreadable("question", item))
                continue
            text = str(item.get("question", "")).strip()
            problems = question_problems(text, forbidden)
            positions, seen = [], set()
            for ref in item.get("quotes") or []:
                quote = known.get(str(ref))
                if quote and quote["group"] not in seen:
                    seen.add(quote["group"])
                    positions.append({"group": quote["group"], "quote": quote["quote"], "source": quote["source"]})
            if len(positions) < 2:
                problems.append("moins de deux groupes cités")
            if problems:
                dropped.append({"kind": "question", "text": text, "problems": problems})
            else:
                questions.append({"question": text, "positions": positions})

    # The judge reads everything that is left.
    classified = [{"group": g["group"], "field": field, **item} for g in groups for field in GROUP_FIELDS for item in g[field]]
    if provides or questions or classified:
        verdicts = parse_json(ask(VERIFIER_SYSTEM, verification_request(provides, questions, by_id, classified),
                                  judge, judge_key, 4000))
        judged = {str(v.get("id")): v for v in verdicts if isinstance(v, dict)}

        def passes(key: str, kind: str, text: str, label: str) -> bool:
            verdict = judged.get(key, {})
            if verdict.get("verdict") == "ok":
                return True
            dropped.append({"kind": kind, "text": text, "problems": [f"{label} : " + str(verdict.get("reason", "pas de verdict"))]})
            return False

        provides = [item for i, item in enumerate(provides) if passes(f"p{i}", "phrase", item["text"], "non appuyée")]
        questions = [item for i, item in enumerate(questions) if passes(f"q{i}", "question", item["question"], "non neutre")]
        survivors = [item for i, item in enumerate(classified) if passes(f"g{i}", "citation", item["quote"], "hors rubrique")]
        for g in groups:
            for field in GROUP_FIELDS:
                g[field] = [{"quote": c["quote"], "source": c["source"]} for c in survivors
                            if c["group"] == g["group"] and c["field"] == field]
    groups = [g for g in groups if any(g[field] for field in GROUP_FIELDS)]
    return {"provides": provides, "questions": questions[:MAX_QUESTIONS], "groups": groups,
            "dropped": dropped, "written": written}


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
        # The same three headings for every group; an empty one means the debate gave nothing for it.
        "groups": [
            {"group": g["group"], **{field: [{"quote": item["quote"], **origin(item["source"])} for item in g[field]]
                                     for field in GROUP_FIELDS}}
            for g in outcome.get("groups", [])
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
        if record.get("groups"):
            lines += ["", "**Positions des groupes** (citations exactes, même grille pour tous)"]
            for g in record["groups"]:
                lines.append(f"- {g['group']}")
                for field, label in (("these", "Thèse défendue"), ("arguments", "Arguments factuels"), ("mesures", "Mesures proposées")):
                    quotes = g.get(field) or []
                    lines += [f"  - {label} : « {q['quote']} »" for q in quotes] or [f"  - {label} : non abordé dans les extraits"]
        lines += ["", "**Points de divergence**"]
        for question in record["questions"]:
            lines.append(f"- {question['question']}")
            lines += [f"  - {pos['group']} : « {pos['quote']} » ({pos['author']}, {pos['date']})" for pos in question["positions"]]
        lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


# ----------------------------------------------------------------------------- run


CAP_REACHED = "skipped: the monthly cap is reached"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--speeches", type=Path, default=DEFAULT_SPEECHES)
    parser.add_argument("--speaker-dir", type=Path, default=DEFAULT_SPEAKER_DIR)
    parser.add_argument("--open-data", type=Path, default=DEFAULT_OPEN_DATA_DIR)
    parser.add_argument("--dir", type=Path, default=DEFAULT_DIR, help="cache and logs")
    parser.add_argument("--review", type=Path, default=DEFAULT_REVIEW)
    parser.add_argument("--model", default=os.environ.get("TEXTS_MODEL", DEFAULT_MODEL))
    parser.add_argument("--judge", default=os.environ.get("TEXTS_JUDGE", ""),
                        help="model of the verification call (default: the writer)")
    parser.add_argument("--limit", type=int, default=int(os.environ.get("TEXTS_MAX_PER_RUN", "40")),
                        help="new descriptions per run (0 = none)")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--monthly-cap-usd", type=float, default=float(os.environ.get("TEXTS_MONTHLY_CAP_USD", "50")),
                        help="stop writing once this much is spent in the UTC month (OpenRouter costs)")
    parser.add_argument("--regenerate", default="", help="comma-separated uids to write again")
    parser.add_argument("--sample", type=int, default=30, help="descriptions to put in the review page")
    parser.add_argument("--dry-run", action="store_true", help="build the corpora and print their size, call nothing")
    return parser.parse_args()


def main() -> None:
    global LEDGER
    args = parse_args()
    args.dir.mkdir(parents=True, exist_ok=True)
    LEDGER = SpendLedger.load(args.dir / "spend.json", current_month())
    cache_path = args.dir / "descriptions.jsonl"
    regenerate = {uid for uid in args.regenerate.split(",") if uid}
    # Later lines win; a description of an older prompt version stays published until it is replaced.
    cache = {record["uid"]: record for record in load_jsonl(cache_path)}
    current = {uid for uid, record in cache.items() if record.get("prompt_version") == PROMPT_VERSION}
    refused = {r["uid"] for r in load_jsonl(args.dir / "rejected.jsonl") if r.get("prompt_version") == PROMPT_VERSION}
    done = (current | refused) - regenerate
    key_name, api_key = key_for(args.model)
    judge = args.judge or args.model
    judge_key_name, judge_key = key_for(judge)
    new_records: list[dict] = []
    if args.limit > 0 and not (api_key and judge_key) and not args.dry_run:
        print(f"{key_name if not api_key else judge_key_name} is not set: nothing new is written.")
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
        refusal: list[str] = []
        capped: list[str] = []

        def work(corpus: Corpus) -> tuple[Corpus, dict | None, str]:
            # Checked before each text starts: at most `workers` texts already running may pass the cap.
            if LEDGER.spent() >= args.monthly_cap_usd:
                capped.append(corpus.group.uid)
                return corpus, None, CAP_REACHED
            if refused.is_set():
                return corpus, None, "skipped: the API key was refused"
            try:
                return corpus, describe(corpus, args.model, api_key, forbidden, judge=judge, judge_key=judge_key), ""
            except AuthError as error:
                refused.set()
                refusal.append(str(error))
                return corpus, None, str(error)
            except DescribeError as error:
                return corpus, None, str(error)
            except Exception as error:  # noqa: BLE001 - one text must never end the batch of the night
                return corpus, None, f"unexpected {type(error).__name__}: {error}"

        try:
            with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool, \
                    cache_path.open("a", encoding="utf-8") as out, \
                    (args.dir / "rejected.jsonl").open("a", encoding="utf-8") as rejected, \
                    (args.dir / "checks.jsonl").open("a", encoding="utf-8") as checks:
                for corpus, outcome, error in pool.map(work, jobs):
                    uid = corpus.group.uid
                    if error == CAP_REACHED:
                        continue
                    if outcome is None:
                        print(f"[skip] {uid}: {error}", file=sys.stderr)
                        checks.write(json.dumps({"uid": uid, "model": args.model, "error": error}, ensure_ascii=False) + "\n")
                        continue
                    # Every check that failed, kept or not, so that models can be compared on the same texts.
                    checks.write(json.dumps({"uid": uid, "model": args.model, "judge": judge, "written": outcome["written"],
                                             "kept": len(outcome["provides"]) + len(outcome["questions"]) + sum(
                                                 len(g[field]) for g in outcome.get("groups", []) for field in GROUP_FIELDS),
                                             "dropped": outcome["dropped"]}, ensure_ascii=False) + "\n")
                    stats["texts"] += 1
                    stats["written"] += outcome["written"]
                    stats["kept"] += len(outcome["provides"]) + len(outcome["questions"]) + sum(
                        len(g[field]) for g in outcome.get("groups", []) for field in GROUP_FIELDS)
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
        finally:
            # Spending already incurred must survive a crash.
            LEDGER.save()
        if capped:
            print(f"Monthly cap of ${args.monthly_cap_usd:g} reached: {len(capped)} texts left for next month.")
        if refused.is_set():
            # In GitHub Actions this shows on the run; the data refresh itself goes on without new descriptions.
            # The API's own words (status and the start of its answer) say whether the key, the plan or the model is at fault.
            detail = " ".join(refusal[0].split())[:300] if refusal else ""
            print(f"::warning title=Descriptions des textes::La clé {key_name} est refusée par l'API : aucune description écrite. {detail}")
        rate = stats["kept"] / stats["written"] if stats["written"] else 0
        print(f"{stats['described']}/{stats['texts']} texts described; {stats['kept']}/{stats['written']} "
              f"sentences and questions kept ({rate:.0%})")
        (args.dir / "evaluation.json").write_text(json.dumps({**stats, "run": date.today().isoformat(),
                                                              "model": args.model, "judge": judge,
                                                              "prompt_version": PROMPT_VERSION,
                                                              "jobs": [job.group.uid for job in jobs],
                                                              "usage": USAGE.by_model}), encoding="utf-8")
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
