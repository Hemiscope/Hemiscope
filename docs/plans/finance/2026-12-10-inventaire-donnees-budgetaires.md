# Inventaire des données budgétaires de l'État (10 décembre 2026)

Relevé fait le 10 décembre 2026 pour le plan
`docs/superpowers/plans/2026-12-10-cour-des-comptes-dans-les-fiches.md`.
But : savoir ce qu'une page mission d'Hemiscope peut afficher, depuis quelle
source officielle, et à quelle fréquence. Seules comptent les sources
publiques de l'État ; chaque chiffre affiché renverra à sa source.

## Ce qui sert dès maintenant (API ouverte, téléchargeable par le pipeline)

data.economie.gouv.fr (Opendatasoft, API v2.1, Licence Ouverte 2.0).
Catalogue complet lu par l'API : 637 jeux, dont 290 de la Direction du
budget et 149 de la DGFiP.

| Jeu | Contenu | Période | Usage prévu |
|---|---|---|---|
| `balances_des_comptes_etat` | Balance comptable par mission, programme et compte (517 489 lignes) ; texte officiel décrivant chaque mission | 2016 à 2025 | « Ce que l'État a dépensé » par mission (charges), description de la mission |
| `performance-de-la-depense-rap-2025` | Objectifs et indicateurs des RAP, réalisé 2023 et 2024, cible 2025 (2 140 lignes) | RAP 2025 | « Les objectifs que l'État s'est fixés » |
| `performance-de-la-depense` | Même chose, RAP 2024 (2 177 lignes) | RAP 2024 | Historique des indicateurs |
| `performance-execution-et-atteinte-de-la-cible-...-sous-indicateur` | Cible, réalisé et statut d'atteinte par sous-indicateur (6 338 lignes) | publié 2025-07 | Compte des cibles atteintes, non atteintes, non renseignées |
| `plf-2025-performance` | Indicateurs du PAP 2025 | PLF 2025 | Cibles votées |
| `plf-2027-*` opérateurs (17 jeux) | Subventions par opérateur, emplois, budgets initiaux, 10 plus hautes rémunérations | PLF 2027 | Plus tard (page opérateur) |
| `plf-2026-budget-vert` | Cotation environnementale des crédits | PLF 2026 | Plus tard |
| `situation-mensuelle-de-l-etat`, `situations-mensuelles-budgetaires-series-longues` | Solde budgétaire mensuel | 2013 à nov. 2026 | Plus tard (contexte d'une loi de finances) |

## Ce qui manque dans l'API : les crédits votés et exécutés par programme

Les crédits AE et CP par mission et programme existent en données
ouvertes sur data.economie.gouv.fr jusqu'au PLF 2025 seulement (octobre
2024). L'exécution (lois de règlement) n'y est que pour 2010 à 2014 et
2018 à 2020.

Les années récentes sont sur budget.gouv.fr, en fichiers :

- PLF 2026, « Données chiffrées sous standard ouvert et exploitable »
  (10 fichiers XLS du 24/10/2025 : dépenses selon destination, destination
  et nature, pluriannuelles par titre, recettes).
- Loi relative aux résultats 2025 (PLRG 2025) : ZIP « Données chiffrées sous
  standard ouvert et exploitable V2 », annexe 3 en ZIP, « Synthèse chiffrée
  des RAP 2025 » en XLS ; 234 RAP par programme en PDF (22/04/2026).
- PAP 2027 par mission en PDF ; fichiers de données PLF 2027 non trouvés à
  ce jour.

budget.gouv.fr est protégé contre les robots (Imperva) : un téléchargement
automatique reçoit une page de défi, pas le fichier. Le pipeline ne peut
donc pas aller les chercher seul. Ces fichiers ne changent que deux fois par
an (octobre pour le PLF, avril pour la loi de résultats).

## Ce qui a été déposé à la main le 10 décembre 2026

Le mainteneur a téléchargé trois fichiers depuis son navigateur :
le ZIP de la loi de résultats 2025 (56 fichiers CSV, dont les crédits AE et
CP par programme : voté en LFI et dépensé, 33 missions, 582,4 Md€ votés,
578,0 Md€ dépensés en CP ; et la balance des comptes de 2012 à 2025) et les
deux fichiers du PLF 2026 (crédits par mission, programme, action et titre,
avec le même code de mission sur deux lettres que les amendements de
l'Assemblée). Pour le PLF 2027, budget.gouv.fr ne publie pas encore de page
de données chiffrées (vérifié le 10 décembre 2026) : seulement des PDF.

## Ce qui est écarté

- dettedelafrance.fr : site tiers (CC BY 4.0) qui mêle INSEE, AFT, Eurostat
  et sa propre estimation. Si la dette entre un jour, la prendre à l'INSEE ou
  à l'AFT directement.
- Page data.gouv.fr « Données des comptes publics » : index ancien qui renvoie
  vers les jeux ci-dessus.
- Bulletins mensuels de l'AFT (dette négociable) : PDF seulement, hors sujet
  pour les pages mission.
- Comptes 2025 en PDF sur budget.gouv.fr (compte général, rapport de
  présentation, certification) : à citer en lien, pas à extraire.

## Cour des comptes

Rappel de l'analyse du même jour : 237 jeux sur data.gouv.fr, aucune API,
surtout 2016 à 2022 ; recommandations ouvertes de 2015 à mai 2018 seulement ;
aucun suivi publié recommandation par recommandation. Les notes d'exécution
budgétaire par mission restent des PDF sur ccomptes.fr.
