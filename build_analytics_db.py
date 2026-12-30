"""Build the SQLite database the server queries for any period.

Everything a visitor can filter by date lives here, aggregated by month:

- ``politicians`` and ``speeches`` (with the group on the day of the speech);
- n-gram counts per politician, per group and for the whole Assembly, so the
  server can rank "their words" and compute Dirichlet log-odds for the chosen
  months (``server/src/lexical.ts``);
- theme attributions with their excerpt (``analyze_themes.py``);
- public votes and positions (``--votes``), stances (``analyze_stances.py``);
- legislative dossiers with their steps and authors, and the dossiers each
  speech and vote belongs to;
- amendments (``--amendments``) and questions (``--questions``), read straight
  from the official zips; a missing zip is skipped. The share of rows each join
  resolves is written to ``meta.joinCoverage``.

N-grams said fewer than ``--min-ngram-count`` times in the whole corpus are
dropped: they can never be distinctive, and they would triple the size.
"""

from __future__ import annotations

import argparse
import gzip
import json
import sqlite3
import sys
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Sequence
from datetime import date
from pathlib import Path

from amendments import Amendment, iter_amendments
from analyze_project_ngrams import surface_content_tokens
from asides import STYLE_FIELDS, find_mentions, mention_index, named_speaker, other_camps, speaker_index, split_name, style_counts
from court_citations import BIGRAM_RE, find_citations
from court_notes import KINDS as COURT_NOTE_KINDS, load_label_codes, resolve_mission_slugs
from dossier_steps import dossier_flags
from lexical_stats import DEFAULT_ALPHA0
from ngram_distribution import ngrams
from questions import Question, iter_questions
from reference_data import DEFAULT_OPEN_DATA_DIR, GOVERNMENT, GROUP_CODES, ReferenceData, fold
from speakers import SpeakerResolver
from state_accounts import aggregate, amendment_slugs, load_aliases, load_plain, mission_code, read_dump
from public_finance import MAIN_TAXES, PublicFinance, load_public_finance, page_of
from petitions import load_masked, load_petitions
from motives import read_motives
from state_credits import BudgetSources, credits, general_budget_labels, load_budget_sources, source_url, unmapped_programmes
from state_performance import indicators, unmatched_labels
from texts import DOSSIER_URL, group_speeches, texts_of_speech


DEFAULT_SPEECHES = Path("extracted_texts/project_full/speeches.jsonl")
DEFAULT_SPEAKER_DIR = Path("extracted_texts/project_full/by_speaker")
DEFAULT_ATTRIBUTIONS = Path("analysis_outputs/themes/attributions.jsonl")
DEFAULT_STANCES = Path("analysis_outputs/stances/stances.jsonl")
DEFAULT_LEXICON = Path("themes/lexicon.json")
# describe_texts.py writes it: the descriptions minus the ones a person refused, with their review status.
DEFAULT_DESCRIPTIONS = Path("analysis_outputs/texts/published.jsonl")
DEFAULT_OUTPUT = Path("analysis_outputs/analytics.sqlite")
# Written by scripts/download_open_data.py.
DEFAULT_AMENDMENTS = DEFAULT_OPEN_DATA_DIR / "amendements.json.zip"
# Written by scripts/collect_state_accounts.py (data.economie.gouv.fr); skipped when missing.
DEFAULT_STATE_ACCOUNTS = Path("data/raw/state/state-accounts.jsonl.gz")
# Written by scripts/collect_court_notes.py (www.ccomptes.fr); skipped when missing.
DEFAULT_COURT_NOTES = Path("data/raw/court/court-notes.jsonl.gz")
# Written by scripts/download_open_data.py (--only petitions, data.gouv.fr); skipped when missing.
DEFAULT_PETITIONS = DEFAULT_OPEN_DATA_DIR / "petitions.csv"
# Written by scripts/download_open_data.py right after the dossiers (motives.py); skipped when missing.
DEFAULT_MOTIVES = DEFAULT_OPEN_DATA_DIR / "motives.jsonl"
DEFAULT_QUESTIONS = tuple(
    DEFAULT_OPEN_DATA_DIR / f"questions_{kind}.json.zip" for kind in ("ecrites", "gouvernement", "orales")
)
NGRAM_SIZES = (1, 2, 3, 4)
MIN_NGRAM_COUNT = 5
LEGISLATURE_START = "2024-07-18"
# The agenda titles a debate on two bills "Bill A – Bill B".
JOINT_DEBATE_SEPARATOR = "\u2013"

SCHEMA = (Path(__file__).resolve().parent / "analytics_schema.sql").read_text(encoding="utf-8")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--speeches", type=Path, default=DEFAULT_SPEECHES)
    parser.add_argument("--speaker-dir", type=Path, default=DEFAULT_SPEAKER_DIR)
    parser.add_argument("--attributions", type=Path, default=DEFAULT_ATTRIBUTIONS)
    parser.add_argument("--stances", type=Path, default=DEFAULT_STANCES)
    parser.add_argument("--descriptions", type=Path, default=DEFAULT_DESCRIPTIONS)
    parser.add_argument("--open-data", type=Path, default=DEFAULT_OPEN_DATA_DIR)
    parser.add_argument("--lexicon", type=Path, default=DEFAULT_LEXICON)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--min-ngram-count", type=int, default=MIN_NGRAM_COUNT)
    parser.add_argument("--amendments", type=Path, default=DEFAULT_AMENDMENTS, help="skipped when missing")
    parser.add_argument(
        "--state-accounts", type=Path, default=DEFAULT_STATE_ACCOUNTS,
        help="accounts, performance indicators and mission texts of the State (collect_state_accounts.py); skipped when missing",
    )
    parser.add_argument(
        "--court-notes", type=Path, default=DEFAULT_COURT_NOTES,
        help="budget notes of the Cour des comptes and their recommendations (collect_court_notes.py); skipped when missing",
    )
    parser.add_argument(
        "--petitions", type=Path, default=DEFAULT_PETITIONS,
        help="petitions of the Assemblée's platform (data.gouv.fr survey, petitions.py); skipped when missing",
    )
    parser.add_argument(
        "--motives", type=Path, default=DEFAULT_MOTIVES,
        help="exposés des motifs of the debated dossiers (motives.py); skipped when missing",
    )
    parser.add_argument(
        "--budget-sources", type=Path, default=None,
        help="folder of the budget.gouv.fr files (results bill ZIP, PLF .xls) for the credits; none by default",
    )
    parser.add_argument(
        "--public-finance", type=Path, default=None,
        help="folder of Insee's tables of public money (public_finance.PUBLIC_FILES); none by default",
    )
    parser.add_argument(
        "--questions", type=Path, nargs="*", default=list(DEFAULT_QUESTIONS), help="skipped when missing"
    )
    return parser.parse_args()


def latest_seats(votes, by_acteur: dict[str, int]) -> list[tuple[int, int, str]]:
    """(pid, seat, date): each politician's official seat in the latest vote that lists it.

    The hemicycle places everyone by this seat on every screen, so a deputy
    keeps one place; it only moves when the Assembly gives him or her another.
    """
    latest: dict[int, tuple[str, int, int]] = {}
    for vote in votes:
        for acteur_id, seat in vote.seats.items():
            pid = by_acteur.get(acteur_id)
            if pid is not None and (vote.date, vote.number) >= latest.get(pid, ("", 0, 0))[:2]:
                latest[pid] = (vote.date, vote.number, seat)
    return [(pid, seat, date) for pid, (date, _number, seat) in sorted(latest.items())]


CHAMBER_GROUPS = frozenset(GROUP_CODES.values())


def vote_tally_gaps(db: sqlite3.Connection) -> list[tuple[int, str, str, int, int]]:
    """(vote number, group, position, named voters, official tally) wherever they differ.

    The named detail of a vote must add up to the official tally of each group;
    a voter missing from the directory, or filed outside the groups of the vote,
    shows up here.
    """
    gaps = []
    for vid, number, counts in db.execute("SELECT vid, number, group_counts FROM votes ORDER BY number"):
        official = json.loads(counts)
        named: Counter[tuple[str, str]] = Counter()
        for party, position, count in db.execute(
            "SELECT party, position, COUNT(*) FROM vote_positions WHERE vid = ? GROUP BY party, position", (vid,)
        ):
            named[(party, position)] += count
            named[("_total", position)] += count
        for party in sorted(set(official) | {party for party, _position in named}):
            if party not in official and party in CHAMBER_GROUPS:
                # The official file left this group unnamed (organeRef « PO0 »): no tally
                # of its own to check; the total still counts its voters.
                continue
            for position in ("pour", "contre", "abstention"):
                expected = int((official.get(party) or {}).get(position, 0))
                found = named.get((party, position), 0)
                if found != expected:
                    gaps.append((number, party, position, found, expected))
    return gaps


def government_speech_gaps(db: sqlite3.Connection, reference: ReferenceData) -> list[tuple[str, str, str, int]]:
    """(acteur id, name, day, speeches) filed under the government on a day the
    directory shows no government mandate for that person.

    Either the report still calls a former minister "ministre" (current affairs
    after a government falls), or the directory lacks a mandate: both are worth
    a look. Speakers missing from the directory have nothing to check against.
    """
    gaps = []
    for acteur_id, name, day, count in db.execute(
        "SELECT p.acteur_id, p.name, s.date, COUNT(*) FROM speeches s JOIN politicians p USING (pid)"
        " WHERE s.party = ? AND p.acteur_id != '' GROUP BY p.acteur_id, p.name, s.date ORDER BY p.acteur_id, s.date",
        (GOVERNMENT,),
    ):
        actor = reference.actor(acteur_id)
        if actor is not None and not actor.in_government(day):
            gaps.append((acteur_id, name, day, count))
    return gaps


def load_jsonl(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def sessions(first_day: str, last_day: str) -> list[dict[str, str]]:
    """Parliamentary years (1 October to 30 September) covered by the corpus."""

    def year_of(day: str) -> int:
        return int(day[:4]) - (1 if day[5:7] < "10" else 0)

    # The summer 2024 sittings opened the legislature: count them in 2024-2025.
    first_year = max(year_of(first_day), int(LEGISLATURE_START[:4]))
    last_year = max(year_of(last_day), first_year)
    rows = []
    for year in range(first_year, last_year + 1):
        start = min(f"{year}-10-01", max(first_day, LEGISLATURE_START)) if year == first_year else f"{year}-10-01"
        rows.append({"id": f"session-{year}", "label": f"Session {year}-{year + 1}", "from": start, "to": f"{year + 1}-09-30"})
    return rows


class Builder:
    def __init__(self, db: sqlite3.Connection, min_ngram_count: int = MIN_NGRAM_COUNT) -> None:
        self.db = db
        self.min_ngram_count = min_ngram_count
        # Set by add_budget: what the budget data could not be tied to (kept in meta.budgetCoverage).
        self.budget_report: dict | None = None
        # Set by add_court_notes (kept in meta.courtNotes).
        self.court_report: dict | None = None
        # Set by add_petitions: the date of the data.gouv.fr survey (kept in meta.petitionsUpdated).
        self.petitions_updated: str | None = None
        self.pids: dict[str, int] = {}
        self.sids: dict[str, int] = {}
        # Every spelling of "cour des comptes" met in the kept speeches (the coverage total).
        self.court_bigrams = 0
        # (pid, party, month, sitting, content tokens)
        self.speech_rows: list[tuple[int, str, str, str, list[str]]] = []
        self.speech_pid: dict[str, int] = {}
        # vid -> (dossier uid, is the vote on the whole text)
        self.vote_texts: dict[int, tuple[str, bool]] = {}
        self.person_style: dict[tuple[int, str], Counter[str]] = defaultdict(Counter)
        self.party_style: dict[tuple[str, str], Counter[str]] = defaultdict(Counter)
        self.global_style: dict[str, Counter[str]] = defaultdict(Counter)

    def add_speeches(self, raw_speeches: list[dict], resolver: SpeakerResolver) -> None:
        politicians: list[tuple] = []
        speeches: list[tuple] = []
        speech_dossiers: list[tuple[int, str]] = []
        for raw in raw_speeches:
            identity = resolver.resolve(raw)
            if identity is None or not raw.get("date"):
                continue
            pid = self.pids.get(identity.politician_id)
            if pid is None:
                pid = self.pids[identity.politician_id] = len(self.pids) + 1
                politicians.append((pid, identity.politician_id, identity.name, identity.party, identity.acteur_id))
            sid = self.sids[raw["speech_id"]] = len(self.sids) + 1
            self.speech_pid[raw["speech_id"]] = pid
            tokens = surface_content_tokens(raw.get("normalized_text") or "")
            month = raw["date"][:7]
            speeches.append((
                sid, raw["speech_id"], pid, identity.party_at_speech, raw["date"], month,
                raw.get("session_uid", ""), raw.get("debate_topic") or raw.get("point_title", ""),
                raw.get("section_code", ""), raw.get("bill_number", ""),
                len((raw.get("normalized_text") or "").split()), len(tokens), raw.get("anchor") or "",
            ))
            self.speech_rows.append((pid, identity.party_at_speech, month, raw.get("session_uid") or raw["date"], tokens))
            self._add_style(pid, identity.party_at_speech, month, raw.get("text") or "")
            if resolver.reference is not None:
                speech_dossiers.extend(
                    (sid, dossier.uid) for _key, _title, dossier, _number in texts_of_speech(resolver.reference, raw) if dossier
                )
        self.db.executemany("INSERT INTO politicians VALUES (?, ?, ?, ?, ?)", politicians)
        self.db.executemany("INSERT INTO speeches VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", speeches)
        self.db.executemany("INSERT OR IGNORE INTO speech_dossiers VALUES (?, ?)", speech_dossiers)
        self._flush_style()

    def _add_style(self, pid: int, party: str, month: str, text: str) -> None:
        counts = style_counts(text)
        if counts["words"] <= 0:
            return
        for bucket, key in (
            (self.person_style, (pid, month)),
            (self.party_style, (party, month)),
            (self.global_style, month),
        ):
            current = bucket[key]
            for field in STYLE_FIELDS:
                current[field] += counts[field]

    def _flush_style(self) -> None:
        def values(counts: Counter[str]) -> tuple[int, ...]:
            return tuple(int(counts[field]) for field in STYLE_FIELDS)

        self.db.executemany(
            "INSERT INTO person_style_month VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ((*key, *values(counts)) for key, counts in self.person_style.items()),
        )
        self.db.executemany(
            "INSERT INTO party_style_month VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ((*key, *values(counts)) for key, counts in self.party_style.items()),
        )
        self.db.executemany(
            "INSERT INTO global_style_month VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            ((month, *values(counts)) for month, counts in self.global_style.items()),
        )

    def _ensure_politician(self, identity) -> int:
        pid = self.pids.get(identity.politician_id)
        if pid is not None:
            return pid
        pid = self.pids[identity.politician_id] = len(self.pids) + 1
        self.db.execute(
            "INSERT INTO politicians VALUES (?, ?, ?, ?, ?)",
            (pid, identity.politician_id, identity.name, identity.party, identity.acteur_id),
        )
        return pid

    def add_asides(self, rows: list[dict], resolver: SpeakerResolver) -> None:
        interruptions: list[tuple] = []
        reactions: list[tuple] = []
        # With the AMO reference, an aside is counted for the deputy of its
        # official actor id; without one, only for the one deputy its label
        # names, civility included (the rule of « Qui il nomme »).
        reference = resolver.reference if resolver.reference and resolver.reference.actors else None
        index = speaker_index([
            (uid, actor.civility, actor.first_name, actor.last_name) for uid, actor in reference.actors.items()
        ]) if reference else {}
        for row in rows:
            if not row.get("date"):
                continue
            identity = resolver.resolve(row)
            if reference and reference.actor(row.get("acteur_id", "")) is None:
                acteur_id = named_speaker(row.get("speaker", ""), index)
                identity = resolver.resolve({**row, "acteur_id": acteur_id}) if acteur_id else None
            pid = self._ensure_politician(identity) if identity is not None else None
            party = identity.party_at_speech if identity is not None else ""
            if row.get("record") == "interruption":
                interruptions.append((
                    len(interruptions) + 1, pid, party, row["date"], row.get("session_uid") or "",
                    row.get("debate_topic") or "", row.get("quote") or "", row.get("norm") or "",
                    int(row.get("words") or 0), int(row.get("keep") or 0), row.get("anchor") or "",
                ))
            elif row.get("record") == "reaction" and pid is not None:
                groups = list(row.get("groups") or [])
                camps = other_camps(groups, bool(row.get("every_bench")), bool(row.get("unnamed_benches")), party)
                reactions.append((
                    len(reactions) + 1, pid, party, row["date"], row.get("session_uid") or "",
                    row.get("debate_topic") or "", row.get("kind") or "", row.get("quote") or "",
                    row.get("norm") or "", row.get("detail") or "", ",".join(groups), camps, row.get("anchor") or "",
                ))
        self.db.executemany("INSERT INTO interruptions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", interruptions)
        self.db.executemany("INSERT INTO reactions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", reactions)

    def add_mentions(self, raw_speeches: list[dict], resolver: SpeakerResolver) -> None:
        # With the AMO reference, only actual people can be named, once each: a
        # speaker the report left without an id (« M Michel Barnier », « Les
        # députés du groupe ») would make the real name ambiguous.
        with_reference = bool(resolver.reference and resolver.reference.actors)
        people = []
        seen_actors: set[str] = set()
        for pid, name, acteur_id in self.db.execute("SELECT pid, name, acteur_id FROM politicians ORDER BY pid"):
            actor = resolver.reference.actor(acteur_id) if with_reference and acteur_id else None
            if actor is not None and actor.last_name and acteur_id not in seen_actors:
                seen_actors.add(acteur_id)
                people.append((pid, actor.civility, actor.first_name, actor.last_name))
            elif not with_reference:
                people.append((pid, *split_name(name)))
        index = mention_index(people)
        if not index.by_civility and not index.by_full_name:
            return
        rows = []
        for raw in raw_speeches:
            identity = resolver.resolve(raw)
            if identity is None or not raw.get("date"):
                continue
            pid = self.pids.get(identity.politician_id)
            if pid is None:
                continue
            for target, quote in find_mentions(raw.get("text") or "", index, pid):
                rows.append((pid, target, raw["date"], raw.get("session_uid") or "", quote, raw.get("anchor") or ""))
        self.db.executemany("INSERT INTO mentions VALUES (?, ?, ?, ?, ?, ?)", rows)

    def add_court_citations(self, raw_speeches: list[dict]) -> int:
        """One row per sentence naming the Cour des comptes or a regional chamber, read in the kept speeches."""
        rows = []
        for raw in raw_speeches:
            sid = self.sids.get(raw.get("speech_id"))
            if sid is None:
                continue
            text = raw.get("text") or ""
            self.court_bigrams += len(BIGRAM_RE.findall(text))
            rows.extend((sid, order, body, quote) for order, (quote, body) in enumerate(find_citations(text)))
        self.db.executemany("INSERT INTO court_citations VALUES (?, ?, ?, ?)", rows)
        return len(rows)

    def add_ngrams(self) -> dict[int, int]:
        """One pass per n-gram size keeps memory bounded on the full corpus."""
        next_gid = 1
        corpus_totals: dict[int, int] = {}
        for size in NGRAM_SIZES:
            counts: Counter[str] = Counter()
            for _pid, _party, _month, _sitting, tokens in self.speech_rows:
                counts.update(ngrams(tokens, size))
            corpus_totals[size] = sum(counts.values())
            kept: dict[str, int] = {}
            rows = []
            for text, total in counts.items():
                if total >= self.min_ngram_count:
                    kept[text] = next_gid
                    rows.append((next_gid, size, text, total))
                    next_gid += 1
            del counts
            self.db.executemany("INSERT INTO ngrams VALUES (?, ?, ?, ?)", rows)

            person: Counter[tuple[int, str, int]] = Counter()
            party: Counter[tuple[str, str, int]] = Counter()
            person_sittings: Counter[tuple[int, str, int]] = Counter()
            party_sittings: Counter[tuple[str, str, int]] = Counter()
            everyone: Counter[tuple[int, str]] = Counter()
            person_totals: Counter[tuple[int, str]] = Counter()
            party_totals: Counter[tuple[str, str]] = Counter()
            global_totals: Counter[str] = Counter()
            # Sitting by sitting, so "said in this sitting" needs a small set only.
            current_sitting = None
            seen_person: set[tuple[int, int]] = set()
            seen_party: set[tuple[str, int]] = set()
            for pid, party_code, month, sitting, tokens in sorted(self.speech_rows, key=lambda row: row[3]):
                if sitting != current_sitting:
                    current_sitting = sitting
                    seen_person.clear()
                    seen_party.clear()
                grams = ngrams(tokens, size)
                person_totals[(pid, month)] += len(grams)
                party_totals[(party_code, month)] += len(grams)
                global_totals[month] += len(grams)
                for gram in grams:
                    gid = kept.get(gram)
                    if gid is not None:
                        person[(pid, month, gid)] += 1
                        party[(party_code, month, gid)] += 1
                        everyone[(gid, month)] += 1
                        if (pid, gid) not in seen_person:
                            seen_person.add((pid, gid))
                            person_sittings[(pid, month, gid)] += 1
                        if (party_code, gid) not in seen_party:
                            seen_party.add((party_code, gid))
                            party_sittings[(party_code, month, gid)] += 1
            self.db.executemany(
                "INSERT INTO person_ngram_month VALUES (?, ?, ?, ?, ?, ?)",
                ((pid, size, month, gid, count, person_sittings[(pid, month, gid)]) for (pid, month, gid), count in person.items()),
            )
            self.db.executemany(
                "INSERT INTO party_ngram_month VALUES (?, ?, ?, ?, ?, ?)",
                ((code, size, month, gid, count, party_sittings[(code, month, gid)]) for (code, month, gid), count in party.items()),
            )
            self.db.executemany(
                "INSERT INTO global_ngram_month VALUES (?, ?, ?)",
                ((gid, month, count) for (gid, month), count in everyone.items()),
            )
            self.db.executemany(
                "INSERT INTO person_totals VALUES (?, ?, ?, ?)",
                ((pid, size, month, total) for (pid, month), total in person_totals.items()),
            )
            self.db.executemany(
                "INSERT INTO party_totals VALUES (?, ?, ?, ?)",
                ((code, size, month, total) for (code, month), total in party_totals.items()),
            )
            self.db.executemany(
                "INSERT INTO global_totals VALUES (?, ?, ?)",
                ((size, month, total) for month, total in global_totals.items()),
            )
        return corpus_totals

    def add_themes(self, attributions: list[dict]) -> None:
        rows = []
        for item in attributions:
            sid = self.sids.get(item["speech_id"])
            if sid is None:
                continue
            rows.append((
                sid, item["theme_id"], item.get("domain_id") or "", item["method"], item.get("relevance"),
                json.dumps(item.get("terms") or [], ensure_ascii=False), item.get("excerpt") or "",
                item.get("dossier_title") or "",
            ))
        self.db.executemany("INSERT OR IGNORE INTO theme_attributions VALUES (?, ?, ?, ?, ?, ?, ?, ?)", rows)

    def add_votes(self, reference: ReferenceData, vote_themes) -> int:
        from analyze_votes import dossier_for_vote, is_key_vote

        by_acteur = {
            acteur_id: pid
            for acteur_id, pid in self.db.execute("SELECT acteur_id, pid FROM politicians WHERE acteur_id != ''")
        }
        votes = reference.votes()
        resolver = SpeakerResolver(reference)
        vote_rows, position_rows, theme_rows = [], [], []
        for vid, vote in enumerate(votes, start=1):
            dossier = dossier_for_vote(reference, vote)
            if dossier is not None:
                self.vote_texts[vid] = (dossier.uid, fold(vote.title).startswith("l ensemble"))
            vote_rows.append((
                vid, vote.uid, vote.number, vote.date, vote.title, int(vote.adopted), vote.vote_type,
                int(is_key_vote(vote)), dossier.title if dossier else "", json.dumps(vote.group_majority),
                json.dumps(vote.group_counts), dossier.uid if dossier else "",
            ))
            for acteur_id, position in vote.positions.items():
                actor = reference.actor(acteur_id)
                if actor is None:
                    # Not in the directory: no name to show. The vote pages keep it
                    # as an anonymous mark of its group; vote_tally_gaps reports it.
                    continue
                pid = by_acteur.get(acteur_id)
                if pid is None:
                    # A deputy who votes but never spoke, under the speakers' rule.
                    pid = by_acteur[acteur_id] = self._ensure_politician(resolver.resolve(
                        {"acteur_id": acteur_id, "speaker": "", "date": vote.date}
                    ))
                party = vote.groups.get(acteur_id) or actor.party_on(vote.date)
                position_rows.append((vid, pid, party, position))
            for theme in vote_themes(vote, dossier):
                theme_rows.append((vid, theme))
        self.db.executemany("INSERT INTO votes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", vote_rows)
        self.db.executemany("INSERT OR IGNORE INTO vote_positions VALUES (?, ?, ?, ?)", position_rows)
        self.db.executemany("INSERT OR IGNORE INTO vote_themes VALUES (?, ?)", theme_rows)
        self.db.executemany("INSERT INTO politician_seats VALUES (?, ?, ?)", latest_seats(votes, by_acteur))
        return len(vote_rows)

    def add_dossiers(self, reference: ReferenceData) -> int:
        """One row per dossier, with its dated steps and its authors and cosigners."""
        by_acteur = {
            acteur_id: pid
            for acteur_id, pid in self.db.execute("SELECT acteur_id, pid FROM politicians WHERE acteur_id != ''")
        }
        dossier_rows, step_rows, author_rows = [], [], []
        for dossier in reference.dossiers.values():
            flags = dossier_flags(dossier.steps)
            dossier_rows.append((
                dossier.uid, dossier.title, dossier.kind, dossier.procedure, dossier.committee,
                DOSSIER_URL.format(path=dossier.path or dossier.uid), int(flags.accelerated), int(flags.cmp),
                flags.cc_referral, flags.cc_decision, flags.cc_decision_label, flags.promulgated,
            ))
            step_rows.extend(
                (dossier.uid, position, step.code, step.chamber, step.date, step.label, step.organ)
                for position, step in enumerate(dossier.steps, start=1)
            )
            author_rows.extend((dossier.uid, acteur_id, by_acteur.get(acteur_id), "author") for acteur_id in dossier.authors)
            author_rows.extend((dossier.uid, acteur_id, by_acteur.get(acteur_id), "cosigner") for acteur_id in dossier.cosigners)
        self.db.executemany("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", dossier_rows)
        self.db.executemany("INSERT INTO dossier_steps VALUES (?, ?, ?, ?, ?, ?, ?)", step_rows)
        # An author listed twice keeps the first role: author before cosigner.
        self.db.executemany("INSERT OR IGNORE INTO dossier_authors VALUES (?, ?, ?, ?)", author_rows)
        return len(dossier_rows)

    def add_amendments(self, amendments: Iterable[Amendment], reference: ReferenceData) -> int:
        """Store amendments; returns the number of rows inserted (a known uid is ignored).

        The group is the one on the filing day, for a deputy author and for every
        cosigner. Government and committee amendments have no pid and no group.
        """
        by_acteur = {
            acteur_id: pid
            for acteur_id, pid in self.db.execute("SELECT acteur_id, pid FROM politicians WHERE acteur_id != ''")
        }

        def party_of(acteur_id: str, day: str) -> str:
            actor = reference.actor(acteur_id)
            return actor.party_on(day) if actor and day else ""

        inserted = 0
        for amendment in amendments:
            deputy = amendment.author_kind == "deputy"
            cursor = self.db.execute(
                "INSERT OR IGNORE INTO amendments (uid, number, dossier_uid, text_ref, author_kind, pid, party,"
                " article, status, filed_on, summary, state, mission, mission_code, credits_moved, decided_on, dispositif)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    amendment.uid, amendment.number, reference.document_to_dossier.get(amendment.text_ref, ""),
                    amendment.text_ref, amendment.author_kind,
                    by_acteur.get(amendment.author_acteur) if deputy else None,
                    party_of(amendment.author_acteur, amendment.filed_on) if deputy else "",
                    amendment.article, amendment.status, amendment.filed_on, amendment.summary, amendment.state,
                    amendment.mission, amendment.mission_code, amendment.credits_moved, amendment.decided_on,
                    amendment.dispositif,
                ),
            )
            if cursor.rowcount != 1:
                continue
            inserted += 1
            aid = cursor.lastrowid
            self.db.executemany(
                "INSERT INTO amendment_programmes VALUES (?, ?, ?, ?, ?)",
                ((aid, position, label, ae, cp) for position, (label, ae, cp) in enumerate(amendment.programmes)),
            )
            self.db.executemany(
                "INSERT OR IGNORE INTO amendment_cosigners VALUES (?, ?, ?)",
                (
                    (aid, by_acteur[acteur_id], party_of(acteur_id, amendment.filed_on))
                    for acteur_id in amendment.cosigners
                    if acteur_id in by_acteur
                ),
            )
        return inserted

    def add_questions(self, questions: Iterable[Question], reference: ReferenceData) -> int:
        """Store questions; returns the number of rows inserted (a known uid is ignored).

        pid and party are looked up the same way for every author: party is the
        group on the day the question was asked.
        """
        by_acteur = {
            acteur_id: pid
            for acteur_id, pid in self.db.execute("SELECT acteur_id, pid FROM politicians WHERE acteur_id != ''")
        }
        inserted = 0
        for question in questions:
            actor = reference.actor(question.author_acteur) if question.author_acteur else None
            cursor = self.db.execute(
                "INSERT OR IGNORE INTO questions (uid, kind, number, pid, party, ministry, subject, asked_on,"
                " answered_on, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    question.uid, question.kind, question.number, by_acteur.get(question.author_acteur),
                    actor.party_on(question.asked_on) if actor and question.asked_on else "",
                    question.ministry, question.subject, question.asked_on, question.answered_on, question.status,
                ),
            )
            inserted += cursor.rowcount == 1
        return inserted

    def add_budget(self, dump: dict[str, list[dict]], sources: BudgetSources | None = None) -> dict:
        """Missions, accounting charges, credits and performance indicators of the State, and the missions of the amendments.

        `dump` is what scripts/collect_state_accounts.py wrote (see state_accounts.read_dump), `sources` the
        budget.gouv.fr files the maintainer downloaded. Either may be empty: the matching tables stay empty.
        Whatever could not be tied to a mission is left out and listed in the returned report, which add_meta
        keeps under `budgetCoverage`.
        """
        aliases = load_aliases()
        exec_rows = sources.exec_rows if sources else []
        plf_rows = sources.plf_rows if sources else []
        plain = load_plain()
        missions, charges = aggregate(
            dump.get("balances", []) + dump.get("purposes", []), aliases, general_budget_labels(plf_rows), plain
        )
        self.db.executemany("INSERT INTO missions VALUES (?, ?, ?, ?, ?, ?, ?)", missions)
        self.db.executemany("INSERT INTO mission_charges VALUES (?, ?, ?)", charges)
        performance = dump.get("performance", [])
        found = indicators(performance, missions, aliases)
        self.db.executemany("INSERT INTO mission_indicators VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", found)
        credit_rows = credits(exec_rows, plf_rows, aliases)
        self.db.executemany(
            "INSERT INTO mission_credits VALUES (?, ?, ?, ?, ?, ?)",
            [(*row, source_url(row.year, row.stage)) for row in credit_rows],
        )
        slugs, unknown = amendment_slugs(
            (code for (code,) in self.db.execute("SELECT DISTINCT mission_code FROM amendments")), missions, aliases
        )
        self.db.executemany(
            "UPDATE amendments SET mission_slug = ? WHERE mission_code = ?", [(slug, code) for code, slug in slugs.items()]
        )
        known = {mission.code for mission in missions}
        latest_plf = max((row["year"] for row in plf_rows), default=0)
        codes = {str(row["Code Mission"]) for row in plf_rows if row["year"] == latest_plf}
        self.budget_report = {
            "missions": len(missions), "charges": len(charges), "credits": len(credit_rows), "indicators": len(found),
            "unmappedProgrammes": [list(row) for row in unmapped_programmes(exec_rows, plf_rows)],
            "unmatchedIndicatorLabels": unmatched_labels(performance, missions, aliases),
            "amendmentCodesWithoutMission": unknown,
            "missionsWithoutPlainPhrase": sorted(codes - set(plain)),
            "plainWithoutMission": sorted(code for code in plain if aliases.get(mission_code(code), mission_code(code)) not in known),
            "creditCodesWithoutMission": sorted({row.code for row in credit_rows} - known),
        }
        return self.budget_report

    def add_public_finance(self, finance: PublicFinance) -> dict:
        """Insee's tables of public money (public_finance.py): spending by function, revenue, main taxes."""
        spending_url, revenue_url = page_of("spending"), page_of("revenue")
        self.db.executemany(
            "INSERT OR IGNORE INTO public_spending VALUES (?, ?, ?, ?, ?, ?)",
            ((*row, spending_url) for row in finance.spending),
        )
        self.db.executemany("INSERT OR IGNORE INTO public_revenue VALUES (?, ?, ?, ?)", ((*row, revenue_url) for row in finance.revenue))
        def position(label: str) -> int:
            return next(index for index, prefix in enumerate(MAIN_TAXES) if label.startswith(prefix))

        self.db.executemany(
            "INSERT OR IGNORE INTO public_taxes VALUES (?, ?, ?, ?, ?)",
            ((row.year, position(row.label), row.label, row.amount, revenue_url) for row in finance.taxes),
        )
        return {"spending": len(finance.spending), "revenue": len(finance.revenue), "taxes": len(finance.taxes), "files": finance.read}

    def add_motives(self, rows: list[tuple[str, str, str, str, str]]) -> int:
        """The exposé des motifs of each dossier (motives.read_motives); a dossier unknown here is skipped."""
        known = {uid for (uid,) in self.db.execute("SELECT uid FROM dossiers")}
        kept = [row for row in rows if row[0] in known]
        self.db.executemany("INSERT OR IGNORE INTO dossier_motives VALUES (?, ?, ?, ?, ?)", kept)
        return len(kept)

    def add_petitions(self, rows: list[dict], updated: str | None) -> int:
        """The petitions petitions.load_petitions kept; updated is the date of the survey (None: no file)."""
        self.db.executemany(
            "INSERT OR IGNORE INTO petitions VALUES (?, ?, ?, ?, ?, ?, ?)",
            ((row["id"], row["title"], row["filed_on"], row["signatures"], row["committee"], row["domain"], row["url"]) for row in rows),
        )
        self.petitions_updated = updated if rows else None
        return len(rows)

    def add_court_notes(self, notes: list[dict]) -> dict:
        """The Cour des comptes' notes (scripts/collect_court_notes.py) and their recommendations.

        The collector writes each mission as the Cour prints it; the slug comes from the missions table, so
        this runs after add_budget. A label that matches no mission leaves the note without a slug and is
        listed in the returned report (meta.courtNotes). A line with an unknown kind or without its fields is
        left out and counted; a recommendation number is kept once per note, the first one.
        """
        kept: dict[str, dict] = {}
        for item in notes:
            try:
                int(item["exercise"])
                fields = (item["id"], item["title"], item["published_on"], item["page_url"], item["pdf_url"])
            except (KeyError, TypeError, ValueError):
                continue
            if item.get("kind") in COURT_NOTE_KINDS and all(isinstance(field, str) for field in fields):
                kept.setdefault(item["id"], item)
        missions = self.db.execute("SELECT label, slug, code FROM missions").fetchall()
        labels = [item.get("mission_label", "") for item in kept.values() if item["kind"] == "note_execution"]
        slugs, non_missions, unmatched = resolve_mission_slugs(
            (label for label in labels if label), missions, load_label_codes(), load_aliases()
        )
        note_rows, recommendation_rows = [], []
        for item in kept.values():
            slug = slugs.get(item.get("mission_label", ""), "") if item["kind"] == "note_execution" else ""
            note_rows.append(
                (item["id"], item["title"], item["kind"], int(item["exercise"]), item["published_on"], slug, item["page_url"], item["pdf_url"])
            )
            recommendation_rows += [
                (item["id"], int(found["number"]), found["text"], int(found["page"]), found.get("status"), found.get("addressee"))
                for found in item.get("recommendations", [])
            ]
        self.db.executemany("INSERT INTO court_notes VALUES (?, ?, ?, ?, ?, ?, ?, ?)", note_rows)
        self.db.executemany("INSERT OR IGNORE INTO court_recommendations VALUES (?, ?, ?, ?, ?, ?)", recommendation_rows)
        stored = self.db.execute("SELECT COUNT(*) FROM court_recommendations").fetchone()[0]
        self.court_report = {
            "notes": len(note_rows), "recommendations": stored, "skipped": len(notes) - len(kept),
            "unmatchedMissionLabels": unmatched, "nonMissionLabels": non_missions,
            "nonMissionNotes": sum(item.get("mission_label", "") in non_missions for item in kept.values() if item["kind"] == "note_execution"),
        }
        return self.court_report

    def join_coverage(self) -> dict[str, dict[str, int]]:
        """For each join to a dossier, an author or a group: rows matched and rows that could be."""
        queries = {
            "vote_dossier": "SELECT COUNT(*) FILTER (WHERE dossier_uid != ''), COUNT(*) FROM votes",
            "speech_dossier": (
                "SELECT COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM speech_dossiers d WHERE d.sid = s.sid)),"
                " COUNT(*) FROM speeches s WHERE s.bill_number != ''"
            ),
            "amendment_dossier": "SELECT COUNT(*) FILTER (WHERE dossier_uid != ''), COUNT(*) FROM amendments",
            # Government and committee amendments have no deputy author to find.
            "amendment_author": (
                "SELECT COUNT(*) FILTER (WHERE pid IS NOT NULL), COUNT(*) FROM amendments WHERE author_kind = 'deputy'"
            ),
            "amendment_group": (
                "SELECT COUNT(*) FILTER (WHERE party != ''), COUNT(*) FROM amendments WHERE author_kind = 'deputy'"
            ),
            # The budget amendments (état B, written "ÉTAT B" or "ETAT B", sometimes followed by a title)
            # linked to a mission page: their declared mission (missionVisee) found among the missions.
            # Amendments outside état B are on no mission page, so they are not part of the total.
            "amendment_mission": (
                "SELECT COUNT(*) FILTER (WHERE mission_slug != ''), COUNT(*) FROM amendments"
                " WHERE article LIKE 'ÉTAT B%' OR article LIKE 'ETAT B%'"
            ),
            "question_author": "SELECT COUNT(*) FILTER (WHERE pid IS NOT NULL), COUNT(*) FROM questions",
        }
        coverage = {}
        for key, query in queries.items():
            matched, total = self.db.execute(query).fetchone()
            coverage[key] = {"matched": matched, "total": total}
        # Sentences citing the French Cour (one per sentence) next to every "cour des comptes" bigram met
        # (the European court and repeats in a sentence included). Two units: not a precision, and the
        # method page shows no rate for this row.
        cour = self.db.execute("SELECT COUNT(*) FROM court_citations WHERE body = 'cour'").fetchone()[0]
        coverage["court_citations"] = {"matched": cour, "total": self.court_bigrams}
        # The notes of the missions out of those the Cour wrote, tied to a mission page by their label.
        matched, total = self.db.execute(
            "SELECT COUNT(*) FILTER (WHERE mission_slug != ''), COUNT(*) FROM court_notes WHERE kind = 'note_execution'"
        ).fetchone()
        # Revenue and levies (meta.courtNotes.nonMissionLabels) are no mission: they are not part of what could match.
        non_missions = self.court_report["nonMissionNotes"] if self.court_report else 0
        coverage["court_notes"] = {"matched": matched, "total": total - non_missions}
        return coverage

    def add_texts(
        self, reference: ReferenceData, raw_speeches: list[dict], title_themes: Callable[[str], list[str]] | None = None
    ) -> int:
        """One row per text debated, with its days, its votes, its final vote and the themes its title names."""
        kept = [raw for raw in raw_speeches if raw.get("speech_id") in self.sids and raw.get("date")]
        groups = group_speeches(reference, kept)
        votes_by_dossier: dict[str, list[int]] = defaultdict(list)
        for vid, (dossier_uid, _whole) in self.vote_texts.items():
            votes_by_dossier[dossier_uid].append(vid)
        vote_order = {
            vid: (date, number)
            for vid, date, number in self.db.execute("SELECT vid, date, number FROM votes")
        }
        text_rows, day_rows, vote_rows, theme_rows = [], [], [], []
        ordered = sorted(groups.values(), key=lambda group: (min(r["date"] for r in group.speeches), group.uid))
        for tid, group in enumerate(ordered, start=1):
            days: dict[str, list[int]] = defaultdict(lambda: [0, 0])
            speakers: set[int] = set()
            for raw in group.speeches:
                day = days[raw["date"]]
                day[0] += 1
                day[1] += len((raw.get("normalized_text") or "").split())
                speakers.add(self.speech_pid[raw["speech_id"]])
            vids = sorted(votes_by_dossier.get(group.uid, []), key=lambda vid: vote_order.get(vid, ("", 0)))
            whole = [vid for vid in vids if self.vote_texts[vid][1]]
            dossier = group.dossier
            text_rows.append((
                tid, group.uid, group.title, group.procedure,
                dossier.committee if dossier else "", dossier.domain if dossier else "",
                ",".join(sorted(group.bill_numbers, key=lambda number: (len(number), number))), group.url,
                min(days), max(days), len(group.speeches), sum(words for _, words in days.values()), len(speakers),
                whole[-1] if whole else 0,
            ))
            day_rows.extend((tid, day, count, words) for day, (count, words) in sorted(days.items()))
            vote_rows.extend((tid, vid) for vid in vids)
            theme_rows.extend((tid, theme) for theme in (title_themes(group.title) if title_themes else []))
        self.db.executemany("INSERT INTO texts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", text_rows)
        self.db.executemany("INSERT INTO text_days VALUES (?, ?, ?, ?)", day_rows)
        self.db.executemany("INSERT INTO text_votes VALUES (?, ?)", vote_rows)
        self.db.executemany("INSERT OR IGNORE INTO text_themes VALUES (?, ?)", theme_rows)
        return len(text_rows)

    def add_descriptions(self, descriptions: list[dict]) -> int:
        """Descriptions written by describe_texts.py, keyed by the text's uid."""
        tids = {uid: tid for tid, uid in self.db.execute("SELECT tid, uid FROM texts")}
        rows = []
        for item in descriptions:
            tid = tids.get(item.get("uid"))
            if tid is None:
                continue
            rows.append((
                tid, json.dumps(item.get("provides") or [], ensure_ascii=False),
                json.dumps(item.get("questions") or [], ensure_ascii=False),
                item.get("model") or "", item.get("prompt_version") or "", item.get("source_hash") or "",
                item.get("generated_on") or "", item.get("review") or "pending",
                json.dumps(item.get("groups") or [], ensure_ascii=False),
            ))
        self.db.executemany("INSERT INTO text_descriptions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", rows)
        return len(rows)

    def add_stances(self, stances: list[dict]) -> None:
        rows = []
        for item in stances:
            sid = self.sids.get(item["speech_id"])
            if sid is not None:
                rows.append((sid, item["theme_id"], item["stance"], item["confidence"], item["method"], item.get("quote", "")))
        self.db.executemany("INSERT OR IGNORE INTO stances VALUES (?, ?, ?, ?, ?, ?)", rows)

    def stance_vote_agreement(self) -> dict[str, int]:
        """Announced stances checked against the speaker's next key vote on the same bill.

        Joint debates ("Soins palliatifs – Aide à mourir") cover two bills while the
        speech is attributed to one, so "je voterai contre ce texte" may be about the
        other: they are left out rather than compared with the wrong vote.
        """
        rows = self.db.execute(
            """
            WITH announced AS (
              SELECT DISTINCT s.sid, s.pid, s.date, st.stance,
                     (SELECT ta.dossier_title FROM theme_attributions ta
                      WHERE ta.sid = s.sid AND ta.dossier_title != '' LIMIT 1) AS dossier
              FROM stances st JOIN speeches s ON s.sid = st.sid
              WHERE instr(s.debate_title, ?) = 0
            )
            SELECT a.stance, (
              SELECT vp.position FROM votes v JOIN vote_positions vp ON vp.vid = v.vid AND vp.pid = a.pid
              WHERE v.dossier_title = a.dossier AND v.is_key = 1 AND v.vote_type != 'MOC' AND v.date >= a.date
              ORDER BY v.date, v.number LIMIT 1
            ) AS position
            FROM announced a WHERE a.dossier IS NOT NULL
            """,
            (JOINT_DEBATE_SEPARATOR,),
        ).fetchall()
        expected = {"favorable": "pour", "defavorable": "contre", "abstention": "abstention"}
        compared = [(stance, position) for stance, position in rows if position in ("pour", "contre", "abstention")]
        return {
            "compared": len(compared),
            "agreeing": sum(1 for stance, position in compared if expected.get(stance) == position),
        }

    def add_meta(
        self, corpus_totals: dict[int, int], catalog: list[dict] | None = None, stance_check: dict | None = None
    ) -> None:
        first_day, last_day = self.db.execute("SELECT MIN(date), MAX(date) FROM speeches").fetchone()
        months = [row[0] for row in self.db.execute("SELECT DISTINCT month FROM speeches ORDER BY month")]
        meta = {
            "firstDate": first_day or "",
            "lastDate": last_day or "",
            "months": months,
            "sessions": sessions(first_day, last_day) if first_day else [],
            "alpha0": DEFAULT_ALPHA0,
            "corpusTotals": {str(size): total for size, total in corpus_totals.items()},
            "builtOn": date.today().isoformat(),
            "themes": catalog or [],
            "stanceVoteAgreement": stance_check or {"compared": 0, "agreeing": 0},
            "joinCoverage": self.join_coverage(),
        }
        if self.budget_report is not None:
            meta["budgetCoverage"] = self.budget_report
        if self.court_report is not None:
            meta["courtNotes"] = self.court_report
        if self.petitions_updated is not None:
            meta["petitionsUpdated"] = self.petitions_updated
        self.db.executemany("INSERT INTO meta VALUES (?, ?)", [(key, json.dumps(value)) for key, value in meta.items()])


def read_petitions(path: Path | None, lexicon: Path) -> tuple[list[dict], str | None]:
    """The kept petitions and the date of the survey (the file's date), or nothing without the file."""
    if path is None or not path.is_file() or not lexicon.is_file():
        return [], None
    domains = json.loads(lexicon.read_text(encoding="utf-8")).get("domains", [])
    updated = date.fromtimestamp(path.stat().st_mtime).isoformat()
    return load_petitions(path, domains, load_masked()), updated


def theme_catalog(lexicon: Path) -> list[dict]:
    """Domains (the permanent committees) and their themes, in lexicon order."""
    if not lexicon.is_file():
        return []
    payload = json.loads(lexicon.read_text(encoding="utf-8"))
    rows = [
        {"id": item["id"], "label": item["label"], "type": "domain", "parent": None, "committee": item.get("committee", "")}
        for item in payload.get("domains", [])
    ]
    rows += [
        {"id": item["id"], "label": item["label"], "type": "theme", "parent": item.get("parent"), "committee": ""}
        for item in payload.get("themes", [])
    ]
    return rows


def build(
    out: Path,
    raw_speeches: list[dict],
    attributions: list[dict],
    reference: ReferenceData,
    resolver: SpeakerResolver,
    stances: list[dict] | None = None,
    min_ngram_count: int = MIN_NGRAM_COUNT,
    lexicon: Path = DEFAULT_LEXICON,
    asides: list[dict] | None = None,
    descriptions: list[dict] | None = None,
    amendments_archive: Path | None = None,
    question_archives: Sequence[Path] = (),
    state_accounts: Path | None = None,
    budget_sources: Path | None = None,
    court_notes: Path | None = None,
    public_finance: Path | None = None,
    petitions: Path | None = None,
    motives: Path | None = None,
) -> dict[str, int]:
    from analyze_votes import title_theme_matcher, vote_theme_matcher

    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.executescript("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;" + SCHEMA)
    builder = Builder(db, min_ngram_count)
    builder.add_speeches(raw_speeches, resolver)
    builder.add_asides(asides or [], resolver)
    builder.add_mentions(raw_speeches, resolver)
    builder.add_court_citations(raw_speeches)
    corpus_totals = builder.add_ngrams()
    builder.add_themes(attributions)
    vote_count = builder.add_votes(reference, vote_theme_matcher())
    tally_gaps = vote_tally_gaps(db)
    minister_gaps = government_speech_gaps(db, reference)
    for acteur_id, name, day, count in minister_gaps:
        print(f"  not a minister on {day}: {name} ({acteur_id}), {count} speeches filed under GOUV", file=sys.stderr)
    builder.add_dossiers(reference)
    motive_count = builder.add_motives(read_motives(motives))
    amendment_count = (
        builder.add_amendments(iter_amendments(amendments_archive), reference)
        if amendments_archive is not None and amendments_archive.is_file()
        else 0
    )
    budget = builder.add_budget(
        read_dump(state_accounts) if state_accounts is not None else {},
        load_budget_sources(budget_sources) if budget_sources is not None else None,
    )
    court = builder.add_court_notes(load_jsonl(court_notes) if court_notes is not None else [])
    public = builder.add_public_finance(
        load_public_finance(public_finance) if public_finance is not None else PublicFinance([], [], [], [])
    )
    question_count = sum(
        builder.add_questions(iter_questions(archive), reference) for archive in question_archives if archive.is_file()
    )
    text_count = builder.add_texts(reference, raw_speeches, title_theme_matcher(lexicon))
    petition_count = builder.add_petitions(*read_petitions(petitions, lexicon))
    builder.add_descriptions(descriptions or [])
    builder.add_stances(stances or [])
    builder.add_meta(corpus_totals, theme_catalog(lexicon), builder.stance_vote_agreement())
    db.commit()
    db.execute("ANALYZE")
    db.close()
    tmp.replace(out)
    return {
        "politicians": len(builder.pids), "speeches": len(builder.sids), "votes": vote_count, "texts": text_count,
        "amendments": amendment_count, "questions": question_count, "missions": budget["missions"],
        "credits": budget["credits"], "indicators": budget["indicators"],
        "court_notes": court["notes"], "court_recommendations": court["recommendations"],
        "public_spending": public["spending"], "petitions": petition_count, "motives": motive_count,
        "vote_tally_gaps": len({number for number, *_rest in tally_gaps}),
        "government_speech_gaps": sum(count for *_rest, count in minister_gaps),
    }


def main() -> None:
    args = parse_args()
    if not args.speeches.is_file():
        raise SystemExit(f"Speech index not found: {args.speeches}")
    reference = ReferenceData(args.open_data)
    counts = build(
        args.out,
        load_jsonl(args.speeches),
        load_jsonl(args.attributions),
        reference,
        SpeakerResolver(reference, args.speaker_dir),
        load_jsonl(args.stances),
        args.min_ngram_count,
        args.lexicon,
        load_jsonl(args.speeches.with_name("asides.jsonl")),
        load_jsonl(args.descriptions),
        args.amendments,
        args.questions,
        args.state_accounts,
        args.budget_sources,
        args.court_notes,
        args.public_finance,
        args.petitions,
        args.motives,
    )
    print(
        f"Wrote {args.out}: {counts['politicians']} politicians, {counts['speeches']} speeches, "
        f"{counts['votes']} votes, {counts['texts']} texts, {counts['amendments']} amendments, "
        f"{counts['questions']} questions, {counts['missions']} missions, {counts['credits']} credit rows, "
        f"{counts['indicators']} indicators, {counts['court_notes']} Cour des comptes notes, "
        f"{counts['court_recommendations']} recommendations, {counts['public_spending']} public spending rows, "
        f"{counts['petitions']} petitions, {counts['motives']} exposés des motifs"
    )
    if counts["vote_tally_gaps"]:
        print(
            f"Warning: {counts['vote_tally_gaps']} votes whose named detail does not add up to the official tally "
            "(a voter missing from the AMO directory, or filed outside the groups of the vote)",
            file=sys.stderr,
        )
    if counts["government_speech_gaps"]:
        print(
            f"Warning: {counts['government_speech_gaps']} speeches filed under the government on a day the "
            "AMO directory shows no government mandate for their speaker (listed above)",
            file=sys.stderr,
        )


if __name__ == "__main__":
    main()
