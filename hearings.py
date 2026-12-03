"""Committee hearings (auditions and round tables) read from the agenda topics.

The Agenda dataset gives each committee meeting a convocation: a few lines of
free text written by the committee's secretariat. A meeting is a hearing when

- one line starts with « Audition » or « Table ronde » (any organ), or
- the organ is a committee of inquiry, an information mission, a delegation or
  an organ missing from AMO (which publish the list of people they hear, often
  without the word) and one line names a person (M., Mme, Pr, Dr...).

Lines about procedure (examen, nomination, désignation...) are dropped from what
is shown. Standing committees need the word: their lines also name the
rapporteurs of the bills they examine.

Themes use the curated lexicon's title rules (analyze_themes.title_themes),
like a bill title:

- the organ's name, for an organ created for one subject (inquiry, mission,
  delegation, special committee): « Commission d'enquête sur les effets
  psychologiques de TikTok sur les mineurs » is about children;
- otherwise the « Audition... » / « Table ronde... » lines (all lines when there
  are none): the job titles of the people heard name too many unrelated words.

Measured on the 2024-2026 agenda by an AI judge: detection 100/100 meetings,
themes 100/113 (88 %). Samples and verdicts: themes/gold/hearing_*_sample.jsonl;
rates on the Méthode page.
"""

from __future__ import annotations

import re

from analyze_themes import MAX_TITLE_THEMES, Lexicon, find_matches, fold

# Organs whose name is one subject. Standing committees (COMPER), joint
# committees (CMP) and the science office (OFFPAR) cover many.
TOPICAL_ORGANS = {"CNPE", "CNPS", "MISINFO", "MISINFOCOM", "MISINFOPRE", "DELEG", "COMNL"}
# Organs where a line naming people is a hearing even without the word.
PEOPLE_ORGANS = {"CNPE", "MISINFO", "MISINFOCOM", "MISINFOPRE", "DELEG", "OFFPAR", ""}

BULLETS = re.compile(r"^[\s\-–—•·*]+")
GLUED = re.compile(r"[\r\n]+|;\s*(?=[A-ZÉÀ–-])|\s[–-]\s(?=[A-ZÉÀ])")
# « IfremerM. François Houllier » -> « Ifremer – M. François Houllier ».
NAME_GLUED = re.compile(r"(?<=[a-zà-ÿ)»])(?=(?:M\.|Mme|Mmes|MM\.)\s)")
HEADING = re.compile(
    r"^(dans le cadre .{0,300}?\s)?(suite (de l|des) )?"
    r"(audition|auditions|audtion|table ronde|table-ronde|tables rondes)\b"
)
PROCEDURE = re.compile(
    r"^(suite de l examen|examen|nomination|designation|election|echanges? de vues|reunion constitutive|constitution"
    r"|adoption|presentation|communication|demande|vote|eventuellement|questions diverses|deplacement|dejeuner|diner"
    r"|petit-dejeuner|visite|seance|reunion|ordre du jour|amendements|rapport|discussion|point|conference|colloque"
    r"|debat|programme|organisation|proposition|projet|la proposition|le projet|avis)\b"
)
PERSON = re.compile(r"(^|[\s(,;:–-])(m|mme|mmes|mm|pr|dr|me|general|generale|amiral|colonel|professeur|docteur)\b")
RAPPORTEUR = re.compile(r"\([^)]*rapporteu[^)]*\)")
# Words of the convocation that name no subject.
BOILERPLATE = re.compile(
    r"(non )?ouverte?s? (a la presse|au public)|a huis clos|conjointe? avec (la|les) (commission|delegation)s?[^,|]*"
    r"|audition commune|tables? rondes? commune|relations? avec le parlement|charge(e)? du parlement"
    r"|charge(e)?s? de recherche|directeur de recherche|directrice de recherche|affaires publiques"
    r"|\bplus eleve(e|s|es)?\b|\bmissions? (d information |flash )?commune\b"
    # Ministry and authority names list several fields: the hearing is about none in particular.
    r"|souverainete industrielle( energetique)?( et numerique)?|redressement productif et du numerique"
    r"|communication audiovisuelle et numerique|affaires europeennes et institutionnelles"
    r"|relations institutionnelles et europeennes"
)


def norm(text: str) -> str:
    """Folded text without bullets, apostrophes as spaces: matches the lexicon."""
    return fold(BULLETS.sub("", text).replace("’", " ").replace("'", " "))


def split_items(items: list[str]) -> list[str]:
    """One line per convocation item: some arrive glued with a line break, ';' or ' – '."""
    parts = [part.strip() for item in items for part in GLUED.split(item)]
    return [part for part in parts if part and BULLETS.sub("", part)]


def clean_item(item: str) -> str:
    """The line as shown: no leading bullet, a separator before a glued name."""
    return NAME_GLUED.sub(" – ", BULLETS.sub("", item).strip())


def is_heading(line: str) -> bool:
    return bool(HEADING.match(norm(line)))


def is_procedure(line: str) -> bool:
    return bool(PROCEDURE.match(norm(line)))


def names_a_person(line: str) -> bool:
    text = RAPPORTEUR.sub(" ", norm(clean_item(line))).replace(".", " ")
    return bool(PERSON.search(f" {text} "))


def hearing_items(topics: list[str], organ_type: str) -> list[str]:
    """The lines of a hearing as shown, or [] when the meeting is not one."""
    lines = split_items(topics)
    heard = [line for line in lines if not is_procedure(line)]
    if any(is_heading(line) for line in lines) or (
        organ_type in PEOPLE_ORGANS and any(names_a_person(line) for line in heard)
    ):
        return [clean_item(line) for line in heard]
    return []


def _themes(text: str, lexicon: Lexicon) -> list[str]:
    found: list[str] = []
    for _start, _end, rule in find_matches(BOILERPLATE.sub(" ", text).split(), lexicon.title_index):
        if rule.theme not in found:
            found.append(rule.theme)
    return found if len(found) <= MAX_TITLE_THEMES else []


def hearing_themes(items: list[str], organ_name: str, organ_type: str, lexicon: Lexicon) -> tuple[list[str], str]:
    """Theme ids and where they come from: 'organe', 'objet' or ''."""
    if organ_name and organ_type in TOPICAL_ORGANS:
        themes = _themes(norm(organ_name), lexicon)
        return (themes, "organe") if themes else ([], "")
    # A bare « Audition » or « Table ronde : » says nothing: the lines below it do.
    headings = [line for line in items if is_heading(line) and len(norm(line).split()) > 3] or items
    themes = _themes(" | ".join(norm(line) for line in headings), lexicon)
    return (themes, "objet") if themes else ([], "")
