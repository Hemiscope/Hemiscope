#!/usr/bin/env python3
"""Download the Assemblee nationale reference datasets used next to the debates.

- AMO30: every actor, mandate and organ (political groups, government, committees)
- Scrutins: every public vote with the nominative breakdown
- Dossiers legislatifs: bills, their documents and the committee in charge
- Agenda: public sittings and committee meetings, their order of business and
  committee attendance. Kept as a ZIP: build_agenda_db.py reads it directly, so
  a meeting the Assembly removes does not linger as a stale extracted file.
- Amendments (about 380 MB zipped) and the written, government and oral
  questions: also kept as ZIPs, read directly by the parsers.
- Exposés des motifs: right after the dossiers, the motives of each dossier
  debated in the Assemblée, one page per text from the Assemblée or the Sénat
  (motives.py), written to motives.jsonl. No archive of the documents exists.
- Petitions: the weekly survey data.gouv.fr (DINUM) makes of the Assemblée's
  official petition platform, a CSV under the Licence Ouverte 2.0 (petitions.py).
"""

from __future__ import annotations

import argparse
import sys
import zipfile
from pathlib import Path

try:
    from scripts._fetch import download_csv, download_zip  # python -m scripts.download_open_data
except ModuleNotFoundError:
    from _fetch import download_csv, download_zip  # python scripts/download_open_data.py

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from motives import PAUSE, collect_motives  # noqa: E402


BASE_URL = "https://data.assemblee-nationale.fr/static/openData/repository/17"
DATASETS = {
    "amo": f"{BASE_URL}/amo/tous_acteurs_mandats_organes_xi_legislature/"
    "AMO30_tous_acteurs_tous_mandats_tous_organes_historique.json.zip",
    "scrutins": f"{BASE_URL}/loi/scrutins/Scrutins.json.zip",
    "dossiers": f"{BASE_URL}/loi/dossiers_legislatifs/Dossiers_Legislatifs.json.zip",
    "agenda": f"{BASE_URL}/vp/reunions/Agenda.json.zip",
    "amendements": f"{BASE_URL}/loi/amendements_div_legis/Amendements.json.zip",
    "questions_ecrites": f"{BASE_URL}/questions/questions_ecrites/Questions_ecrites.json.zip",
    "questions_gouvernement": f"{BASE_URL}/questions/questions_gouvernement/Questions_gouvernement.json.zip",
    "questions_orales": f"{BASE_URL}/questions/questions_orales_sans_debat/Questions_orales_sans_debat.json.zip",
}
# Plain CSV files: (url, header the file must start with). Written as <name>.csv.
CSV_FILES = {
    "petitions": (
        "https://data-pipeline-open.s3.sbg.io.cloud.ovh.net/an_petitions/petitions.csv",
        "titre;description;date_publication;nb_votes;statut;date_limite_vote;commission;legislature",
    ),
}
ARCHIVE_ONLY = {"agenda", "amendements", "questions_ecrites", "questions_gouvernement", "questions_orales"}
DEFAULT_OUT_DIR = Path("data/raw/opendata")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--only", choices=sorted([*DATASETS, *CSV_FILES]), nargs="*")
    parser.add_argument("--force", action="store_true")
    return parser.parse_args()


def download(url: str, archive: Path, force: bool) -> None:
    if archive.exists() and not force:
        print(f"[skip] {archive}")
        return
    # Checks the size, resumes a cut transfer and validates the ZIP before writing.
    download_zip(url, archive)


def extract(archive: Path, target: Path, force: bool) -> None:
    if target.is_dir() and any(target.rglob("*.json")) and not force:
        print(f"[skip] {target}")
        return
    root = target.resolve()
    with zipfile.ZipFile(archive) as zf:
        for member in zf.infolist():
            destination = (target / member.filename).resolve()
            if not destination.is_relative_to(root):
                raise SystemExit(f"Unsafe ZIP member path: {member.filename}")
            zf.extract(member, target)
    print(f"[ok] {target}")


def main() -> int:
    args = parse_args()
    for name in args.only or sorted([*DATASETS, *CSV_FILES]):
        if name in CSV_FILES:
            url, header = CSV_FILES[name]
            target = args.out_dir / f"{name}.csv"
            if target.exists() and not args.force:
                print(f"[skip] {target}")
            else:
                download_csv(url, target, header=header)
            continue
        archive = args.out_dir / f"{name}.json.zip"
        download(DATASETS[name], archive, args.force)
        if name not in ARCHIVE_ONLY:
            extract(archive, args.out_dir / name, args.force)
        if name == "dossiers":
            motives = args.out_dir / "motives.jsonl"
            if motives.exists() and not args.force:
                print(f"[skip] {motives}")
            else:
                count = collect_motives(args.out_dir / name, motives, pause=PAUSE)
                print(f"[ok] {motives} ({count} exposés des motifs)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
