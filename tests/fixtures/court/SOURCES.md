# Fixtures of the Cour des comptes' notes

All of them come from www.ccomptes.fr and were fetched on 2026-12-10 with the collector's User-Agent
(`Hemiscope (+https://hemiscope.fr)`), one request at a time.

| File | What it is | Source |
| --- | --- | --- |
| `listing.html` | The publication page "Le budget de l'État en 2025 - Résultats et gestion" (published 2026-04-22), cut down to its title, canonical link, date, the report and summary links, the heading "Notes d'analyse de l'exécution budgétaire" and 7 of the 60 note links (one of them, Défense, is in the `2026-07` folder: it was added after the others). The markup of each block is kept as the site serves it. | https://www.ccomptes.fr/fr/publications/le-budget-de-letat-en-2025-resultats-et-gestion |
| `listing-2023.html` | The same page for the exercise 2023 (published 2024-04-17), cut down the same way. Its links are document pages (`/fr/documents/N`), not files. | https://www.ccomptes.fr/fr/publications/le-budget-de-letat-en-2023-resultats-et-gestion |
| `neb-court.pdf` | Pages 8, 41 and 54 (of 66), unaltered, of the note d'analyse de l'exécution budgétaire 2025 of the mission Justice: the list of the 3 recommendations, the box of the first one, the box of the other two. | https://www.ccomptes.fr/sites/default/files/2026-04/NEB-2026-Justice.pdf |
| `neb-court-pages.json` | The text of those 3 pages as `pypdf` reads it (6.17 and 7.3 give the same text) (`court_notes.read_pdf_pages`), kept so the tests of `extract_recommendations` do not need the optional `court` extra. | derived from `neb-court.pdf` |

The other files of this folder (`balances_sample.json`, `credits_*.csv`, `performance_*.json`) are the budget
samples of the State accounts and credits, not Cour des comptes documents.

## Reuse

Legal notice, https://www.ccomptes.fr/fr/mentions-legales, section "Crédits et reproduction des contenus"
(read on 2026-12-10):

> À l'exception de l'iconographie (photos tmaubert - Cour des comptes), sauf mention spécifiée (droits réservés),
> la reproduction des contenus de ce site est autorisée, sous réserve du respect : de la mention explicite du site
> www.ccomptes.fr comme source des éléments reproduits et des mentions permettant de déterminer la nature et
> l'origine des documents reproduits (date, intitulé, formation juridictionnelle...) ; de l'intégrité des données
> qui suppose que la teneur et la portée des textes et informations reproduits ne soient pas altérées, notamment
> par des retraitements (modifications des contenus, insertion de commentaires sans que ceux-ci puissent être
> clairement distingués du texte authentique, coupes altérant le sens du document) de nature à induire le lecteur
> en erreur.

So the three pages are kept whole and the recommendations are quoted, not reworded, with the note's title, date
and PDF page. The first run of the weekly collection writes the full section in its job summary.

`robots.txt` of the site forbids every address with a query string (`Disallow: /*?`), which rules out its search
and filtered listings: the collector reads the publication pages named in the publications sitemap
(`/sitemap_publication/sitemap.xml`), whose addresses are clean.
