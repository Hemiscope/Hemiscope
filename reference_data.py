"""Load the Assemblee nationale reference datasets (actors, groups, bills, votes).

The debates only give an actor id (``PA795120``) and a bill number
(``n° 2233``). These helpers turn them into:

- the political group an actor sat in on a given date (or the government);
- the legislative file (dossier) a bill number belongs to, with its title and
  the committee in charge of it;
- the public votes, with every deputy's position.

All loaders accept the directory produced by ``scripts/download_open_data.py``
and degrade to empty results when a dataset is missing, so the pipeline keeps
running on a partial download.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

from dossier_steps import DossierStep, parse_steps


DEFAULT_OPEN_DATA_DIR = Path("data/raw/opendata")
GOVERNMENT = "GOUV"
NON_INSCRITS = "NI"

# Group abbreviations in AMO -> party codes used across the dashboard.
GROUP_CODES = {
    "GDR": "GDR",
    "HOR": "HOR",
    "EcoS": "EcoS",
    "ECOS": "EcoS",
    "EPR": "EPR",
    "DR": "DR",
    "RN": "RN",
    "LFI-NFP": "LFI_NFP",
    "LIOT": "LIOT",
    "Dem": "Dem",
    "DEM": "Dem",
    "SOC": "SOC",
    "UDR": "UDR",
    "UDDPLR": "UDR",
    "AD": "UDR",
    "NI": NON_INSCRITS,
}

# Standing committees -> citizen-facing policy domains.
COMMITTEE_DOMAINS = {
    "CION_LOIS": "lois",
    "CION-ECO": "economie",
    "CION_DEF": "defense",
    "CION-DVP": "territoires",
    "CION-SOC": "social",
    "CION_AFETR": "international",
    "CION-CEDU": "culture-education",
    "CION_FIN": "finances",
}

DOCUMENT_NUMBER_RE = re.compile(r"ANR5L17B(?:TC)?(\d+)$")


def normalize_bill_number(number: str) -> str:
    """Bill number without padding: documents are filed as "0535", debates say "535"."""
    digits = (number or "").strip()
    return digits.lstrip("0") or digits
GOVERNMENT_ROLE_RE = re.compile(r"^(premi[eè]re? )?ministre|^secr[ée]taire d.[ée]tat|^garde des sceaux|^haut-commissaire", re.I)


def fold(text: str) -> str:
    """Lowercase, strip accents and punctuation: a key for fuzzy title matching."""
    simple = unicodedata.normalize("NFKD", text or "")
    simple = "".join(char for char in simple if not unicodedata.combining(char)).lower()
    simple = simple.replace("’", " ").replace("'", " ")
    simple = re.sub(r"[^a-z0-9]+", " ", simple)
    return re.sub(r"\s+", " ", simple).strip()


def is_nil(value: object) -> bool:
    """The open data writes an empty element as {"@xsi:nil": "true"}."""
    return isinstance(value, dict) and value.get("@xsi:nil") == "true"


def as_list(value: object) -> list:
    if value is None or is_nil(value):
        return []
    if isinstance(value, list):
        return value
    return [value]


def _text(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


def dossier_kind(procedure: str, document_uids: list[str] | tuple[str, ...] = ()) -> str:
    """projet, proposition or resolution, from the procedure label ("" otherwise).

    "Projet ou proposition de loi constitutionnelle/organique" says neither: the
    text deposited tells (PRJL is a government bill, PION a member's bill).
    """
    label = procedure.lower()
    if "résolution" in label or "resolution" in label:
        return "resolution"
    if "projet ou proposition" in label:
        if any(uid.startswith("PRJL") for uid in document_uids):
            return "projet"
        if any(uid.startswith("PION") for uid in document_uids):
            return "proposition"
        return ""
    if "projet" in label:
        return "projet"
    if "proposition" in label:
        return "proposition"
    return ""


def _document_signatories(raw: dict) -> tuple[list[str], list[str]]:
    """(authors, cosigners) of a document: auteurs by quality, then coSignataires
    that have not withdrawn their signature."""
    authors: list[str] = []
    cosigners: list[str] = []
    block = raw.get("auteurs")
    for item in as_list(block.get("auteur") if isinstance(block, dict) else None):
        acteur = item.get("acteur") if isinstance(item, dict) else None
        if not isinstance(acteur, dict) or not _text(acteur.get("acteurRef")):
            continue
        quality = _text(acteur.get("qualite")).lower()
        if quality == "auteur":
            authors.append(acteur["acteurRef"].strip())
        elif quality == "cosignataire":
            cosigners.append(acteur["acteurRef"].strip())
    block = raw.get("coSignataires")
    for item in as_list(block.get("coSignataire") if isinstance(block, dict) else None):
        acteur = item.get("acteur") if isinstance(item, dict) else None
        if isinstance(acteur, dict) and _text(acteur.get("acteurRef")) and not _text(item.get("dateRetraitCosignature")):
            cosigners.append(acteur["acteurRef"].strip())
    authors = list(dict.fromkeys(authors))
    return authors, [uid for uid in dict.fromkeys(cosigners) if uid not in authors]


def _initiators(raw: dict) -> list[str]:
    initiateur = raw.get("initiateur")
    if not isinstance(initiateur, dict) or is_nil(initiateur):
        return []
    acteurs = initiateur.get("acteurs")
    refs = [
        _text(item.get("acteurRef"))
        for item in as_list(acteurs.get("acteur") if isinstance(acteurs, dict) else None)
        if isinstance(item, dict)
    ]
    return list(dict.fromkeys(ref for ref in refs if ref))


def _load(path: Path, root_key: str) -> dict:
    return json.loads(path.read_text(encoding="utf-8")).get(root_key, {})


@dataclass
class Membership:
    start: str
    end: str
    party: str


@dataclass
class Seat:
    """A deputy mandate of the 17th legislature and the constituency it represents."""

    start: str
    end: str
    department: str
    department_name: str
    number: int


@dataclass
class Actor:
    uid: str
    civility: str
    first_name: str
    last_name: str
    groups: list[Membership] = field(default_factory=list)
    government: list[tuple[str, str]] = field(default_factory=list)
    seats: list[Seat] = field(default_factory=list)
    emails: list[str] = field(default_factory=list)

    @property
    def name(self) -> str:
        return " ".join(part for part in (self.civility, self.first_name, self.last_name) if part)

    def current_seat(self) -> Seat | None:
        """The open mandate, else the latest one (a resigned or appointed deputy)."""
        if not self.seats:
            return None
        open_seats = [seat for seat in self.seats if not seat.end]
        return max(open_seats or self.seats, key=lambda seat: seat.start)

    def official_email(self) -> str:
        for email in self.emails:
            if email.lower().endswith("@assemblee-nationale.fr"):
                return email
        return self.emails[0] if self.emails else ""

    def party_on(self, day: str, role: str = "") -> str:
        """Group on ``day`` (YYYY-MM-DD); government membership wins.

        ``role`` is the speaker's quality in the report: resigning ministers
        still speak as "ministre" after their mandate has ended.
        """
        if GOVERNMENT_ROLE_RE.search(role or "") or self.in_government(day):
            return GOVERNMENT
        for membership in self.groups:
            if membership.start <= day <= (membership.end or "9999"):
                return membership.party
        return ""

    def in_government(self, day: str) -> bool:
        """Whether a government mandate covers ``day`` (YYYY-MM-DD)."""
        return any(start <= day <= (end or "9999") for start, end in self.government)

    def latest_party(self) -> str:
        if not self.groups:
            return ""
        return max(self.groups, key=lambda item: item.start).party


@dataclass
class Dossier:
    uid: str
    title: str
    procedure: str
    committee: str
    domain: str
    document_titles: list[str] = field(default_factory=list)
    # Last segment of the dossier page on assemblee-nationale.fr.
    path: str = ""
    # projet, proposition, resolution or "" (procedureParlementaire.libelle); for the generic
    # "Projet ou proposition" procedure, the prefix of the document uid (PRJL, PION) decides.
    kind: str = ""
    # Acteur uids: the authors and cosigners of the first deposited document,
    # else every initiateur of the dossier as an author.
    authors: list[str] = field(default_factory=list)
    cosigners: list[str] = field(default_factory=list)
    steps: list[DossierStep] = field(default_factory=list)


@dataclass
class Vote:
    uid: str
    number: int
    date: str
    title: str
    adopted: bool
    vote_type: str
    positions: dict[str, str]
    group_majority: dict[str, str]
    dossier_uid: str = ""
    # {"pour", "contre", "abstention", "members"} per group, plus "_total".
    group_counts: dict[str, dict[str, int]] = field(default_factory=dict)
    # Official seat number (numPlace, 1 to 650) of each listed voter.
    seats: dict[str, int] = field(default_factory=dict)
    # Group each voter is listed under in the vote itself: authoritative, where
    # the directory may still hold an open government mandate on that day.
    groups: dict[str, str] = field(default_factory=dict)


class ReferenceData:
    def __init__(self, base_dir: Path = DEFAULT_OPEN_DATA_DIR) -> None:
        self.base_dir = base_dir
        self.organ_abbrev: dict[str, str] = {}
        self.organ_types: dict[str, str] = {}
        self.organ_ends: dict[str, str] = {}
        self.actors: dict[str, Actor] = {}
        self.dossiers: dict[str, Dossier] = {}
        self.bill_to_dossier: dict[str, str] = {}
        self.document_to_dossier: dict[str, str] = {}
        self._title_needles: list[tuple[str, Dossier]] | None = None
        self._load_organs()
        self._load_actors()
        self._load_dossiers()

    # -- actors and groups -------------------------------------------------

    def _load_organs(self) -> None:
        directory = self.base_dir / "amo" / "json" / "organe"
        if not directory.is_dir():
            return
        for path in directory.glob("*.json"):
            organ = _load(path, "organe")
            uid = organ.get("uid", "")
            self.organ_types[uid] = organ.get("codeType", "")
            self.organ_abbrev[uid] = organ.get("libelleAbrev") or organ.get("libelleAbrege") or ""
            self.organ_ends[uid] = ((organ.get("viMoDe") or {}).get("dateFin") or "")[:10]

    def _load_actors(self) -> None:
        directory = self.base_dir / "amo" / "json" / "acteur"
        if not directory.is_dir():
            return
        for path in directory.glob("*.json"):
            raw = _load(path, "acteur")
            uid = raw.get("uid", {})
            uid = uid.get("#text", "") if isinstance(uid, dict) else str(uid)
            ident = raw.get("etatCivil", {}).get("ident", {})
            actor = Actor(
                uid=uid,
                civility=ident.get("civ") or "",
                first_name=ident.get("prenom") or "",
                last_name=ident.get("nom") or "",
            )
            for mandate in as_list((raw.get("mandats") or {}).get("mandat")):
                organ_type = mandate.get("typeOrgane")
                start = (mandate.get("dateDebut") or "")[:10]
                end = (mandate.get("dateFin") or "")[:10]
                refs = as_list((mandate.get("organes") or {}).get("organeRef"))
                if organ_type == "GP" and str(mandate.get("legislature")) == "17":
                    for ref in refs:
                        party = GROUP_CODES.get(self.organ_abbrev.get(ref, ""), "")
                        if party:
                            actor.groups.append(Membership(start, end, party))
                elif organ_type in ("GOUVERNEMENT", "MINISTERE") and start >= "2024-01-01":
                    quality = ((mandate.get("infosQualite") or {}).get("codeQualite") or "").lower()
                    # Deputies "en mission" for a minister stay deputies.
                    if quality != "en mission":
                        # The directory keeps some mandates open after their government
                        # ended (a duplicate with no end date): none outlasts its organ.
                        ends = [day for day in (end, *(self.organ_ends.get(ref, "") for ref in refs)) if day]
                        actor.government.append((start, min(ends, default="")))
                elif organ_type == "ASSEMBLEE" and str(mandate.get("legislature")) == "17":
                    place = (mandate.get("election") or {}).get("lieu") or {}
                    number = str(place.get("numCirco") or "")
                    if place.get("numDepartement") and number.isdigit():
                        actor.seats.append(
                            Seat(start, end, str(place["numDepartement"]), place.get("departement") or "", int(number))
                        )
            for address in as_list((raw.get("adresses") or {}).get("adresse")):
                if str(address.get("type")) == "15" and address.get("valElec"):
                    actor.emails.append(str(address["valElec"]).strip())
            actor.groups.sort(key=lambda item: item.start)
            self.actors[uid] = actor

    def actor(self, uid: str) -> Actor | None:
        return self.actors.get(uid)

    # -- bills --------------------------------------------------------------

    def _load_dossiers(self) -> None:
        dossier_dir = self.base_dir / "dossiers" / "json" / "dossierParlementaire"
        if not dossier_dir.is_dir():
            return
        # A dossier opened under an earlier legislature and taken up again in the 17th
        # keeps its old legislature number (e.g. "Simplification de la vie économique",
        # opened in the 16th, debated as bill n° 1191). It only counts once one of its
        # documents carries a 17th-legislature number.
        carried: dict[str, Dossier] = {}
        initiators: dict[str, list[str]] = {}
        for path in dossier_dir.glob("*.json"):
            raw = _load(path, "dossierParlementaire")
            committee = self._committee_in_charge(raw.get("actesLegislatifs"))
            abbrev = self.organ_abbrev.get(committee, "")
            dossier = Dossier(
                uid=raw["uid"],
                title=(raw.get("titreDossier") or {}).get("titre") or "",
                procedure=_text((raw.get("procedureParlementaire") or {}).get("libelle")),
                committee=abbrev,
                domain=COMMITTEE_DOMAINS.get(abbrev, ""),
                path=(raw.get("titreDossier") or {}).get("titreChemin") or raw["uid"],
                steps=parse_steps(raw.get("actesLegislatifs")),
            )
            initiators[dossier.uid] = _initiators(raw)
            if str(raw.get("legislature")) == "17":
                self.dossiers[raw["uid"]] = dossier
            else:
                carried[raw["uid"]] = dossier
        documents: dict[str, list[str]] = {}
        # Earliest document of each dossier: ((no date, deposit date, uid), authors, cosigners).
        first_document: dict[str, tuple[tuple[bool, str, str], list[str], list[str]]] = {}
        document_dir = self.base_dir / "dossiers" / "json" / "document"
        carried_documents: dict[str, list[tuple[str, str | None]]] = {}
        for path in document_dir.glob("*.json") if document_dir.is_dir() else ():
            raw = _load(path, "document")
            dossier_uid = _text(raw.get("dossierRef"))
            uid = raw.get("uid", "")
            title = ((raw.get("titres") or {}).get("titrePrincipal")) or ""
            match = DOCUMENT_NUMBER_RE.search(uid)
            number = normalize_bill_number(match.group(1)) if match else None
            if dossier_uid in self.dossiers:
                if title:
                    self.dossiers[dossier_uid].document_titles.append(title)
                if number:
                    self.bill_to_dossier.setdefault(number, dossier_uid)
            elif dossier_uid in carried:
                carried_documents.setdefault(dossier_uid, []).append((title, number))
            else:
                continue
            documents.setdefault(dossier_uid, []).append(uid)
            deposit = _text(((raw.get("cycleDeVie") or {}).get("chrono") or {}).get("dateDepot"))[:10]
            key = (not deposit, deposit, uid)
            if dossier_uid not in first_document or key < first_document[dossier_uid][0]:
                first_document[dossier_uid] = (key, *_document_signatories(raw))
        for dossier_uid, items in carried_documents.items():
            if not any(number for _, number in items):
                continue
            dossier = carried[dossier_uid]
            self.dossiers[dossier_uid] = dossier
            dossier.document_titles.extend(title for title, _ in items if title)
            for _, number in items:
                if number:
                    self.bill_to_dossier.setdefault(number, dossier_uid)
        for dossier in self.dossiers.values():
            uids = documents.get(dossier.uid, [])
            self.document_to_dossier.update((uid, dossier.uid) for uid in uids)
            dossier.kind = dossier_kind(dossier.procedure, uids)
            _key, authors, cosigners = first_document.get(dossier.uid, (None, [], []))
            dossier.authors = authors or initiators.get(dossier.uid, [])
            dossier.cosigners = [uid for uid in cosigners if uid not in dossier.authors]

    @staticmethod
    def _committee_in_charge(acts: object) -> str:
        found: list[str] = []

        def walk(node: object) -> None:
            if isinstance(node, list):
                for item in node:
                    walk(item)
            elif isinstance(node, dict):
                code = str(node.get("codeActe") or "")
                if code.endswith("COM-FOND") and node.get("organeRef"):
                    found.append(str(node["organeRef"]))
                for value in node.values():
                    if isinstance(value, (dict, list)):
                        walk(value)

        walk(acts)
        return found[0] if found else ""

    def dossier_for_bill(self, bill_numbers: str) -> Dossier | None:
        for number in (bill_numbers or "").split(","):
            uid = self.bill_to_dossier.get(normalize_bill_number(number))
            if uid:
                return self.dossiers[uid]
        return None

    def dossier_for_title(self, text: str) -> Dossier | None:
        """Dossier whose document title appears in ``text`` (longest match wins)."""
        haystack = fold(text)
        if not haystack:
            return None
        if self._title_needles is None:
            needles = {}
            for dossier in self.dossiers.values():
                for title in [dossier.title, *dossier.document_titles]:
                    needle = fold(re.sub(r"^(projet|proposition) de loi( organique| constitutionnelle)?\s*", "", title, flags=re.I))
                    if len(needle) >= 20:
                        needles.setdefault(needle, dossier)
            self._title_needles = sorted(needles.items(), key=lambda item: -len(item[0]))
        for needle, dossier in self._title_needles:
            if needle in haystack:
                return dossier
        return None

    # -- votes --------------------------------------------------------------

    def votes(self) -> list[Vote]:
        directory = self.base_dir / "scrutins" / "json"
        if not directory.is_dir():
            return []
        votes: list[Vote] = []
        for path in sorted(directory.glob("*.json")):
            raw = _load(path, "scrutin")
            positions: dict[str, str] = {}
            seats: dict[str, int] = {}
            majority: dict[str, str] = {}
            counts: dict[str, dict[str, int]] = {}
            listed: dict[str, str] = {}
            total = ((raw.get("syntheseVote") or {}).get("decompte")) or {}
            counts["_total"] = _vote_counts(total)
            groups = as_list(((raw.get("ventilationVotes") or {}).get("organe") or {}).get("groupes", {}).get("groupe"))
            for group in groups:
                party = GROUP_CODES.get(self.organ_abbrev.get(group.get("organeRef", ""), ""), "")
                vote = group.get("vote") or {}
                if party:
                    counts[party] = {
                        **_vote_counts(vote.get("decompteVoix") or {}),
                        "members": _int(group.get("nombreMembresGroupe")),
                    }
                    # "positionMajoritaire" in the open data often contradicts the
                    # group's own tally (e.g. "pour" with 106 of 118 votes against).
                    majority[party] = majority_position(counts[party])
                nominative = vote.get("decompteNominatif") or {}
                for key, label in (("pours", "pour"), ("contres", "contre"), ("abstentions", "abstention"), ("nonVotants", "non-votant")):
                    for voter in as_list((nominative.get(key) or {}).get("votant")):
                        if voter.get("acteurRef"):
                            positions[voter["acteurRef"]] = label
                            if party:
                                listed[voter["acteurRef"]] = party
                            if _int(voter.get("numPlace")):
                                seats[voter["acteurRef"]] = _int(voter.get("numPlace"))
            title = raw.get("titre") or ((raw.get("objet") or {}).get("libelle")) or ""
            votes.append(
                Vote(
                    uid=raw.get("uid", ""),
                    number=int(raw.get("numero") or 0),
                    date=(raw.get("dateScrutin") or "")[:10],
                    title=title,
                    adopted=str((raw.get("sort") or {}).get("code") or "").startswith("adopt"),
                    vote_type=((raw.get("typeVote") or {}).get("codeTypeVote")) or "",
                    positions=positions,
                    group_majority=majority,
                    group_counts=counts,
                    seats=seats,
                    groups=listed,
                )
            )
        return votes


def _int(value: object) -> int:
    try:
        return int(str(value or 0))
    except ValueError:
        return 0


def majority_position(counts: dict[str, int]) -> str:
    """Most common vote in a group; "" when nobody voted or on a tie."""
    ranked = sorted(((counts.get(key, 0), key) for key in ("pour", "contre", "abstention")), reverse=True)
    if ranked[0][0] == 0 or ranked[0][0] == ranked[1][0]:
        return ""
    return ranked[0][1]


def _vote_counts(decompte: dict) -> dict[str, int]:
    return {
        "pour": _int(decompte.get("pour")),
        "contre": _int(decompte.get("contre")),
        "abstention": _int(decompte.get("abstentions")),
    }
