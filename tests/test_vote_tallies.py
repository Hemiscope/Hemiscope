"""The per-deputy detail of a vote adds up to the official tally.

tests/fixtures/opendata_votes holds three real public votes, unchanged
(VTANR5L17V10382, 10271 and 10417, December 2026), and the real records of the
groups they list. The open data gives no actor record here: each voter is made
by hand, in the group the vote lists him or her under, as a deputy who never
spoke (the build had dropped them). PA794038 keeps the open-ended government
mandate the official directory still gives him in December 2026: he voted
« pour » on 10271 and 10382 as a member of his group.
"""

from __future__ import annotations

import json
import sqlite3
import unittest
from collections import Counter
from pathlib import Path

from build_analytics_db import SCHEMA, Builder, vote_tally_gaps
from reference_data import GROUP_CODES, Actor, Membership, ReferenceData, as_list


OPEN_DATA = Path(__file__).resolve().parent / "fixtures" / "opendata_votes"
NUMBERS = (10271, 10382, 10417)
FORMER_MINISTER = "PA794038"


def listed_voters(reference: ReferenceData) -> dict[str, str]:
    """acteurRef -> group, as the official votes list them."""
    voters: dict[str, str] = {}
    for path in sorted((OPEN_DATA / "scrutins" / "json").glob("*.json")):
        raw = json.loads(path.read_text(encoding="utf-8"))["scrutin"]
        for group in as_list(raw["ventilationVotes"]["organe"]["groupes"]["groupe"]):
            party = reference.organ_abbrev[group["organeRef"]]
            nominative = (group.get("vote") or {}).get("decompteNominatif") or {}
            for listing in nominative.values():
                for voter in as_list((listing or {}).get("votant")):
                    voters[voter["acteurRef"]] = party
    return voters


def reference_with_voters(skip: frozenset[str] = frozenset()) -> ReferenceData:
    reference = ReferenceData(OPEN_DATA)
    for acteur_id, abbrev in listed_voters(reference).items():
        if acteur_id in skip:
            continue
        actor = Actor(acteur_id, "", "Député", acteur_id, groups=[Membership("2024-07-18", "", GROUP_CODES[abbrev])])
        if acteur_id == FORMER_MINISTER:
            actor.government.append(("2024-12-24", ""))
        reference.actors[acteur_id] = actor
    return reference


def build(reference: ReferenceData) -> sqlite3.Connection:
    db = sqlite3.connect(":memory:")
    db.executescript(SCHEMA)
    Builder(db, 1).add_votes(reference, lambda vote, dossier: [])
    return db


def named_tallies(db: sqlite3.Connection, vid: int) -> dict[str, Counter[str]]:
    tallies: dict[str, Counter[str]] = {}
    for party, position, count in db.execute(
        "SELECT party, position, COUNT(*) FROM vote_positions WHERE vid = ? GROUP BY party, position", (vid,)
    ):
        tallies.setdefault(party, Counter())[position] = count
    return tallies


class VoteTallyTests(unittest.TestCase):
    def test_the_named_detail_of_each_vote_adds_up_to_the_official_tally(self) -> None:
        db = build(reference_with_voters())
        rows = db.execute("SELECT vid, number, group_counts FROM votes ORDER BY number").fetchall()
        self.assertEqual([number for _vid, number, _counts in rows], list(NUMBERS))
        for vid, number, counts in rows:
            official = json.loads(counts)
            named = named_tallies(db, vid)
            with self.subTest(vote=number):
                self.assertLessEqual(set(named), set(official) - {"_total"}, "a voter is filed outside the groups of the vote")
                for position in ("pour", "contre", "abstention"):
                    self.assertEqual(
                        sum(tally[position] for tally in named.values()), official["_total"][position], position
                    )
                    for party, tally in official.items():
                        if party != "_total":
                            self.assertEqual(named.get(party, Counter())[position], tally[position], (party, position))
        self.assertEqual(vote_tally_gaps(db), [])

    def test_the_three_reported_votes_match_their_headline(self) -> None:
        db = build(reference_with_voters())
        found = {
            number: (pour, contre, abstention)
            for number, pour, contre, abstention in db.execute(
                """SELECT v.number, COUNT(*) FILTER (WHERE vp.position = 'pour'),
                          COUNT(*) FILTER (WHERE vp.position = 'contre'), COUNT(*) FILTER (WHERE vp.position = 'abstention')
                   FROM votes v JOIN vote_positions vp ON vp.vid = v.vid GROUP BY v.number"""
            )
        }
        self.assertEqual(found, {10271: (114, 29, 5), 10382: (321, 5, 138), 10417: (62, 0, 20)})

    def test_a_voter_who_never_spoke_gets_a_politician_row(self) -> None:
        db = build(reference_with_voters())
        listed = len(listed_voters(ReferenceData(OPEN_DATA)))
        self.assertEqual(db.execute("SELECT COUNT(*) FROM politicians").fetchone()[0], listed)
        self.assertEqual(
            db.execute("SELECT name, party FROM politicians WHERE acteur_id = ?", (FORMER_MINISTER,)).fetchone(),
            (f"Député {FORMER_MINISTER}", "DR"),
        )

    def test_a_former_minister_votes_in_the_group_the_vote_lists(self) -> None:
        db = build(reference_with_voters())
        self.assertEqual(
            db.execute(
                """SELECT v.number, vp.party, vp.position FROM vote_positions vp
                   JOIN votes v ON v.vid = vp.vid JOIN politicians p ON p.pid = vp.pid
                   WHERE p.acteur_id = ? ORDER BY v.number""",
                (FORMER_MINISTER,),
            ).fetchall(),
            [(10271, "DR", "pour"), (10382, "DR", "pour")],
        )

    def test_a_voter_unknown_to_the_directory_is_reported_not_invented(self) -> None:
        unknown = FORMER_MINISTER
        db = build(reference_with_voters(skip=frozenset({unknown})))
        self.assertEqual(db.execute("SELECT COUNT(*) FROM politicians WHERE acteur_id = ?", (unknown,)).fetchone()[0], 0)
        self.assertEqual(
            vote_tally_gaps(db),
            # (vote, group or "_total", position, named voters, official tally)
            [
                (10271, "DR", "pour", 11, 12), (10271, "_total", "pour", 113, 114),
                (10382, "DR", "pour", 40, 41), (10382, "_total", "pour", 320, 321),
            ],
        )

    def test_a_voter_filed_outside_the_groups_of_the_chamber_is_reported(self) -> None:
        db = build(reference_with_voters())
        vid = db.execute("SELECT vid FROM votes WHERE number = 10417").fetchone()[0]
        db.execute("UPDATE vote_positions SET party = 'GOUV' WHERE vid = ? AND party = 'DR'", (vid,))
        self.assertEqual(vote_tally_gaps(db), [(10417, "DR", "pour", 0, 2), (10417, "GOUV", "pour", 2, 0)])

    def test_a_group_the_official_file_leaves_unnamed_is_not_a_gap(self) -> None:
        # Some official votes list a group as « PO0 » (VTANR5L17V489, 1302, 6256): it has
        # no tally of its own, the vote page rebuilds it from its named voters.
        db = build(reference_with_voters())
        vid, counts = db.execute("SELECT vid, group_counts FROM votes WHERE number = 10417").fetchone()
        counts = json.loads(counts)
        del counts["DR"]
        db.execute("UPDATE votes SET group_counts = ? WHERE vid = ?", (json.dumps(counts), vid))
        self.assertEqual(vote_tally_gaps(db), [])


if __name__ == "__main__":
    unittest.main()
