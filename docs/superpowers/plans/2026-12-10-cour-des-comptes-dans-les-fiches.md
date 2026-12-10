# La Cour des comptes dans les fiches Hemiscope : plan d'implémentation

> **Pour les agents :** sous-skill requis : superpowers:subagent-driven-development (recommandé) ou superpowers:executing-plans pour exécuter ce plan tâche par tâche. Les étapes utilisent des cases à cocher (`- [ ]`).

**But :** relier ce que la Cour des comptes constate sur l'argent public à ce que les député·es font des budgets. Trois blocs, sans IA : (1) une page par mission budgétaire, avec les recommandations de la Cour et les amendements déposés sur cette mission ; (2) sur les fiches texte et député·e, les passages des débats et les amendements qui s'appuient sur la Cour ; (3) les dépenses de chaque mission sur dix ans, tirées des comptes de l'État, et les objectifs qu'elle s'est fixés avec leur résultat déclaré ; (4) une porte d'entrée pour tout le monde, la page `/budget` « Où vont 1 000 € de dépenses de l'État », mission par mission, en mots simples (décision du mainteneur du 10 décembre 2026) ; (5) en dernier, et seulement si la mesure le permet, les rapports thématiques de la Cour reliés aux textes du même sujet.

**Architecture :** rien de nouveau dans la pile. Le pipeline Python lit un champ des amendements qu'il ignorait (`missionVisee`), repère les citations de la Cour dans `speeches.jsonl` et charge un petit fichier de notes de la Cour (`court-notes.jsonl`), collecté chaque semaine depuis ccomptes.fr comme les descriptions de textes. Tout entre dans `analytics.sqlite`. Le serveur rend les pages comme les fiches existantes (`text-page.ts`, `deputy-page.ts`), avec le cache Cloudflare d'un jour et la règle d'indexation de D-037.

**Sources :** amendements de l'Assemblée (`missionVisee`), comptes rendus, notes de la Cour des comptes (ccomptes.fr), balances des comptes de l'État et indicateurs de performance (data.economie.gouv.fr, ajoutés le 10 décembre 2026). Écartés : dettedelafrance.fr (site tiers qui mêle séries officielles et estimation maison ; si un bloc dette vient un jour, il lira l'INSEE et l'Agence France Trésor à la source), la page data.gouv « Données comptes publics » (index, surtout des jeux de 2020 à 2022 et des collectivités).

**Tech :** Python 3, bibliothèque standard, plus l'extra optionnel `court = ["pypdf"]` (BSD, pur Python) pour lire les PDF, après accord du mainteneur ; Node 22, Hono, `node:sqlite`, TypeScript sans build, `node:test` et `pytest`.

**Spec :** décision du mainteneur du 10 décembre 2026 (bloc Cour dans les fiches plutôt qu'un chat sur un sous-domaine, D-040 du wiki privé) ; spec d'origine et sa critique : `docs/plans/finance/2026-12-10-spec-handoff.md` ; `roadmap.md` § 2.1, § 7, § 8 ; plan des fiches `docs/superpowers/plans/2026-12-08-fiches-scrutin-texte-depute.md` (conventions de rendu, cache, indexation) ; `../strategie/design/DESIGN.md`.

## Ce qui a été mesuré le 10 décembre 2026

Sur `analytics.sqlite` de la release `data` du 8 décembre 2026 :

- **23 633 amendements sur l'état B** (répartition des crédits par mission) des trois budgets de la législature : 7 404 pour 2025, 9 404 pour 2026, 6 825 pour 2027 ; plus 389 sur les lois de fin de gestion. Notre colonne `article` dit seulement « ETAT B » ; la mission ne se lit dans l'exposé que pour 2 % d'entre eux. Mais chaque amendement brut de l'Assemblée porte `pointeurFragmentTexte.missionVisee` (`libelleMission`, `codeMissionMinefi`, `missionRef`) et, dans son dispositif, `listeProgrammes` avec les montants en AE et CP par programme (vérifié sur `AMANR5L17PO59048B2247P0D1N001304` : mission « Écologie, développement et mobilité durables », code `TA`, 13 000 000 € déplacés d'un programme à l'autre). `amendments.py` ne lit pas encore ces champs.
- **1 357 occurrences du bigramme « cour comptes »** dans les interventions en séance, par 358 député·es de tous les groupes : 126 en 2024 (depuis juin), 648 en 2025, 583 en 2026. Ce sont des comptes de n-grammes, pas encore des passages.
- **538 amendements** dont l'exposé sommaire cite « Cour des comptes », de 115 député·es et 13 groupes ou catégories ; 68 sur le budget 2025, 57 sur 2026, 32 sur 2027, 31 sur les lois d'approbation des comptes. 186 viennent d'une seule proposition de loi, sans doute des amendements identiques : on les compte une fois.
- **Côté Cour**, rien n'a pu être mesuré : `ccomptes.fr` et `data.gouv.fr` sont refusés par le réseau des sessions cloud. La tâche 4 mesure dans GitHub Actions.

## Contraintes globales

- Test qui échoue d'abord, puis le code. `cd server && npm test` et `uv run --extra topics --with pytest pytest -q` passent avant chaque PR. Les tests lisent seulement `tests/fixtures`, `server/fixtures` et la base de `server/tests/analytics-fixture.ts`.
- **Aucune IA** dans ce plan : tout est extraction déterministe, comptage et citation. Pas de modèle, pas de plafond, pas de gel électoral concerné.
- Précision (`AGENTS.md`) : toute méthode automatique ne sort que si sa précision atteint **85 % sur au moins 100 résultats**, évaluée par un juge IA sur l'échantillon et relue par une personne sur les désaccords, publiée sur la page Méthode. S'applique à deux méthodes : repérage des citations de la Cour (tâche 2), extraction des recommandations (tâche 4). Le rattachement d'un amendement à sa mission (tâche 1) lit le champ déclaré par l'Assemblée (`missionVisee`) : ce n'est pas une méthode automatique (décision R16 de la relecture finale). Les citations sont cachées derrière `COURT_CITATIONS_PUBLISHED`, les recommandations derrière `COURT_RECOMMENDATIONS_PUBLISHED`, tant que leur taux n'est pas publié.
- Mêmes règles pour chaque groupe, député·e et mission ; **pas de classement** (pas de « député·e qui cite le plus la Cour », pas de « mission la plus critiquée ») ; tri mécanique (date, puis ordre officiel des missions).
- Chaque chiffre renvoie à sa source : amendement (page de l'Assemblée), intervention (compte rendu), recommandation (PDF de la Cour avec `#page=N`).
- La Cour constate, Hemiscope relie. Aucun texte d'Hemiscope ne qualifie un constat (« sévère », « accablant »). Les recommandations sont citées mot pour mot.
- Code, commentaires et identifiants en anglais ; ce que lit un visiteur en français, vouvoiement, écriture inclusive au point médian, titres en casse phrase, pas d'emoji, « Hemiscope » sans accent.
- DA : thème Glace, un seul surligneur par écran, couleurs seulement par `dashboard/tokens.css` (le test de `brand.test.ts` s'étend aux nouveaux CSS). Mobile d'abord (390 px), WCAG 2.1 AA.
- Cache et indexation : nouvelles routes ajoutées à `edgeMaxAge` (un jour) ; une page mission est indexée si elle a au moins un amendement ou une recommandation (elle porte des agrégats d'Hemiscope, D-037), sinon `noindex, follow`.
- L'accueil ne montre un bloc « Budget » (`data-feature="budget"`) qu'une fois les pages mission en ligne.
- `refresh-data.yml`, `refresh-agenda.yml` et le nouveau `collect-court-notes.yml` tournent sur `main` seulement : ne jamais les lancer pour tester une PR.

## Points de vigilance

1. **Mission renommée ou redécoupée d'un budget à l'autre** (« Travail et emploi » devient « Travail, emploi et administration des ministères sociaux ») : une même page par code de mission (le code des comptes de l'État, stable quand le libellé change), et la petite table `court/missions_alias.csv` pour les codes qui changent ; jamais deux pages pour une mission, jamais une note de la Cour rattachée à la mauvaise (tâche 3, `renamed mission keeps one page`).
2. **Amendement sans `missionVisee`** (état B mal renseigné, amendement de crédits hors état B, état D) : il reste sans mission, il n'est pas compté dans une page mission, et le nombre d'amendements non rattachés apparaît sur la page Méthode (tâche 1, `amendment without missionVisee keeps an empty mission`).
3. **« Cour des comptes » qui n'est pas la Cour française** (« Cour des comptes européenne », « la cour des comptes de la Polynésie », citation d'un rapport de CRTC) : la Cour européenne n'est pas comptée ; une chambre régionale l'est, marquée comme telle (tâche 2, `european court of auditors is not counted`).
4. **Amendements identiques** déposés par plusieurs député·es : un seul exposé affiché, avec la liste des député·es et groupes qui l'ont déposé ; les comptes par groupe comptent chaque dépôt (tâche 5, `identical amendments are shown once with all their authors`).
5. **Mission sans note de la Cour, ou note sans amendement** : la page s'affiche avec ce qu'elle a, sans section vide ni titre orphelin ; la note de la Cour la plus récente est datée, pour qu'on ne la croie pas écrite sur ce budget (tâche 6).

---

### Tâche 1 : lire la mission et les crédits des amendements

**Fichiers :**
- Modifier : `amendments.py`, `analytics_schema.sql` (colonnes `mission TEXT NOT NULL DEFAULT ''`, `mission_code TEXT NOT NULL DEFAULT ''`, `credits_moved INTEGER NOT NULL DEFAULT 0`), `build_analytics_db.py` (`add_amendments`, rapport de couverture)
- Test : `tests/test_amendments.py`, fixture `tests/fixtures/amendments/etat_b.json` (structure de l'amendement `AMANR5L17PO59048B2247P0D1N001304`, valeurs réduites)

**Interfaces :**
- Produit : `Amendment.mission: str`, `Amendment.mission_code: str`, `Amendment.credits_moved: int` (somme des montants positifs en CP, en euros) ; `programme_moves(body: dict) -> list[tuple[str, int, int]]` (libellé, AE, CP).

- [ ] **Étape 1 : tests.** `reads missionVisee label and code` ; `credits_moved sums positive CP only` (une ligne +13 000 000, une −13 000 000 : `credits_moved == 13_000_000`) ; `amendment without missionVisee keeps an empty mission` ; `programme list absent gives zero`.
- [ ] **Étape 2 : échec constaté** (`uv run --with pytest pytest tests/test_amendments.py -q`).
- [ ] **Étape 3 : coder** avec `child()` et `text_of()` existants. Les montants arrivent en chaîne : entier, signe compris.
- [ ] **Étape 4 : tests verts.** Le rapport de couverture de `build_analytics_db.py` ajoute `amendment_mission` : amendements d'état B avec mission, sur le total d'état B.
- [ ] **Étape 5 : commit** `Amendements : mission et crédits déplacés`.

La précision se vérifie après le premier `refresh-data` : 100 amendements d'état B tirés au hasard (graine 20261210), mission comparée par le juge à l'exposé et au dispositif ; résultat sur la page Méthode (tâche 7).

### Tâche 2 : citations de la Cour dans les débats et les amendements

**Fichiers :**
- Créer : `court_citations.py`
- Modifier : `analytics_schema.sql` (table `court_citations`), `build_analytics_db.py`
- Test : `tests/test_court_citations.py`

**Interfaces :**
- Produit : `find_citations(text: str) -> list[Citation]` avec `Citation = (quote: str, body: Literal["cour", "crtc"])` ; table `court_citations(sid INTEGER NOT NULL, ord INTEGER NOT NULL, body TEXT NOT NULL, quote TEXT NOT NULL, PRIMARY KEY (sid, ord))` ; vue SQL des amendements qui citent la Cour : `amendments.summary` correspond à la même expression (pas de table de plus).

- [ ] **Étape 1 : tests.** `quote is the full sentence around the mention` ; `european court of auditors is not counted` ; `regional chamber is marked crtc` (« la chambre régionale des comptes d'Occitanie ») ; `two mentions in one sentence give one citation` ; `quote is capped at 400 characters at a word boundary`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder** avec une expression régulière insensible à la casse et aux accents ; la phrase est découpée sur la ponctuation forte.
- [ ] **Étape 4 : tests verts.** `build_analytics_db.py` remplit la table depuis `speeches.jsonl` (le texte complet y est déjà) ; couverture : citations trouvées, à comparer aux 1 357 occurrences du bigramme.
- [ ] **Étape 5 : commit** `Débats : citations de la Cour des comptes`.

### Tâche 3 : missions, comptes et objectifs de l'État

Source ajoutée par le mainteneur le 10 décembre 2026 : jeu « Données de comptabilité générale de l'État sur dix ans » (DGFiP, Licence Ouverte 2.0), API `https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/balances_des_comptes_etat/records`. Mesuré ce jour : 517 489 lignes, 2016 à 2025, champs `annee`, `mission` (code « M » + code des amendements : `MTA` pour `TA`, `MOA` pour `OA`), `libellemission`, `programme`, `compte`, `categorie` (« Charges », « Produits »…), `postes`, `balance_sortie` (euros), `texte_1` (texte officiel de présentation de la mission). Les codes à trois chiffres (`903`, `915`…) sont des comptes spéciaux et budgets annexes, hors état B.

Deuxième source, trouvée le même jour sur le même portail (direction du Budget, Licence Ouverte 2.0) : « Performance : exécution et atteinte de la cible du Budget de l'État jusqu'au niveau sous-indicateur » (`performance-execution-et-atteinte-de-la-cible-du-budget-de-l-etat-jusqu-au-niveau-sous-indicateur`, 6 338 lignes, mise à jour le 2 juillet 2025 ; champs `annee`, `mission` (libellé), `code_programme`, `libelle_objectif`, `libelle_indicateur`, `libelle_sous_indicateur`, `unite`, `cible`, `execution`, `atteinte_de_la_cible` ∈ « cible atteinte » 2 336, « amélioration » 812, « absence amélioration » 1 657, « donnée non renseignée » 1 251, « donnée non retenue » 243, vide 39) et « Performance de la dépense (RAP) 2025 » (`performance-de-la-depense-rap-2025`, 2 140 lignes, `code_mission` sur deux lettres comme les amendements, `exec_2023`, `exec_2024`, `2025_cible`). Ce sont les objectifs que l'État se fixe dans ses projets annuels de performance et ce qu'il déclare avoir atteint dans ses rapports annuels.

Troisième source, déposée à la main par le mainteneur (budget.gouv.fr bloque les robots ; ces fichiers changent deux fois par an, en octobre pour le PLF et en avril pour la loi de résultats). Copie du 10 décembre 2026 : `/mnt/project-files/hemiscope/budget-sources/2026-12-10/`.
- Loi de résultats 2025, ZIP « Données chiffrées sous standard ouvert et exploitable V2 » (56 fichiers CSV UTF-8, séparateur `;`, virgule décimale, notice PDF par fichier). `Annexe1-Etat_CP-2025.csv` et `Annexe1-Etat_AE-2025.csv` : 177 lignes, une par programme et par titre, colonnes `Mission` (libellé), `Programme` (« libellé - numéro »), `Titre`, `LFI`, `LFR`, reports, `Total_CP_Ouverts`, `Depenses_constatees`. Mesuré : 33 missions, 582,4 Md€ de CP votés en LFI, 578,0 Md€ dépensés. Le ZIP contient aussi la balance des comptes de 2012 à 2025.
- PLF 2026, « Dépenses 2026 du BG et des BA selon nomenclatures destination et nature » (XLS, 2 351 lignes) : `Type Mission` (BG, BA, CAS, CCF), `Code Mission` **sur deux lettres comme les amendements**, `Programme`, action, titre, `AE PLF`, `CP PLF`. Mesuré : 32 missions du budget général, 588,3 Md€ de CP.
- Rattachement de l'exécution 2025 au code : numéro de programme pris en fin de libellé, puis code de mission du PLF. Seuls 5 lignes restent sans code (programmes fermés : 363, 364, 367, 370) ; elles gardent leur libellé et sont signalées.
- Lecture des `.xls` : ajouter `xlrd` à l'extra `court` (avec `pypdf`), jamais au cœur du pipeline.

**Fichiers :**
- Créer : `state_accounts.py`, `state_performance.py`, `state_credits.py`, `scripts/collect_state_accounts.py`, `court/missions_plain.csv` (écrit à la main et relu par le mainteneur : `code`, `plain` = une phrase courte qui dit à quoi sert l'argent, au présent, sans jugement, par exemple `EC` « payer l'école, de la maternelle au lycée » ; une ligne par mission du budget général), `court/missions_alias.csv` (seulement les cas où un code change d'un budget à l'autre : `code_ancien`, `code_nouveau`)
- Modifier : `analytics_schema.sql` (tables `missions`, `mission_charges`, `mission_credits` et `mission_indicators`, colonne `amendments.mission_slug`), `build_analytics_db.py` (`--state-accounts`, `--budget-sources DIR`), `.github/workflows/collect-court-notes.yml` (tâche 4 : la même collecte hebdomadaire publie aussi `state-accounts.jsonl.gz`)
- Test : `tests/test_state_accounts.py`, `tests/test_state_performance.py`, fixtures `tests/fixtures/court/balances_sample.json` `tests/fixtures/court/credits_exec_sample.csv`, `tests/fixtures/court/credits_plf_sample.csv` et `tests/fixtures/court/performance_sample.json` (une vingtaine de lignes réelles de chaque API, trois missions, deux années)

**Interfaces :**
- Produit : `mission_code(amendment_code: str) -> str` (`"TA"` donne `"MTA"`) ; `mission_slug(label: str) -> str` (ASCII, minuscules, tirets) ; `aggregate(rows: Iterable[dict]) -> tuple[list[Mission], list[MissionCharge]]` avec `Mission = (code, label, slug, purpose)` et `MissionCharge = (code, year, charges)` (somme de `balance_sortie` où `categorie == "Charges"`) ; tables `missions(code TEXT PRIMARY KEY, label TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, purpose TEXT NOT NULL, purpose_year INTEGER NOT NULL)` et `mission_charges(code TEXT NOT NULL, year INTEGER NOT NULL, charges INTEGER NOT NULL, PRIMARY KEY (code, year))`. Libellé et texte : ceux de l'année la plus récente. `build_analytics_db.py` remplit `amendments.mission_slug` par le code. Crédits : `credits(exec_rows, plf_rows) -> list[MissionCredit]` avec `MissionCredit = (code, year, stage, ae, cp)` où `stage` ∈ `plf` (projet déposé), `lfi` (voté), `executed` (dépensé) ; table `mission_credits(code TEXT NOT NULL, year INTEGER NOT NULL, stage TEXT NOT NULL, ae INTEGER NOT NULL, cp INTEGER NOT NULL, source_url TEXT NOT NULL, PRIMARY KEY (code, year, stage))`. Indicateurs : `indicators(rows: Iterable[dict], missions: list[Mission]) -> list[Indicator]` avec `Indicator = (mission_code, year, programme, objective, indicator, sub_indicator, unit, target, actual, status)` où `status` ∈ `reached`, `improved`, `not_improved`, `missing` (« donnée non renseignée », « donnée non retenue » ou vide) ; table `mission_indicators` avec ces colonnes ; rattachement au code par le libellé de mission (le jeu historique n'a pas de code), libellé inconnu signalé.

- [ ] **Étape 1 : tests.** `indicator status maps the five official labels` ; `official status is kept when no result is published` ; `indicator attaches to its mission by label` ;  `amendment code maps to accounts code` ; `charges sum only the Charges category` ; `label and purpose come from the latest year` ; `renamed mission keeps one page` (alias de code) ; `slug is ascii, lowercase, hyphenated` ; `three-digit codes are kept but flagged outside the general budget` ; `amendment whose code has no mission keeps an empty slug and is reported` ; `executed credits attach to the mission code through the programme number` ; `closed programme keeps its label and is reported` ; `credits sum every title of a programme` ; `decimal comma is read as a decimal` ; `every general budget mission has a plain phrase` (test qui lit `court/missions_plain.csv` et la liste des codes du PLF le plus récent).
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder.** La collecte demande l'agrégat à l'API (`group_by=annee,mission,libellemission`, `where categorie='Charges'`) plutôt que les 517 489 lignes, plus une requête pour `texte_1` par mission ; `urllib` seulement.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : commit** `Budget : missions et comptes de l'État`.

Règle d'affichage des indicateurs : titre « Les objectifs que l'État s'est fixés », sous-titre « Ce sont les indicateurs choisis par l'administration dans ses projets annuels de performance, et les résultats qu'elle déclare. » Pour chaque mission et chaque année : le nombre d'indicateurs par statut, **y compris les données non renseignées**, puis la liste (objectif, indicateur, cible, résultat, unité). Jamais de taux de réussite d'une mission comparé à une autre, jamais de tri des missions par ce critère.

Règle d'affichage des crédits : titre « Ce que le Parlement a voté », trois montants par année quand ils existent (proposé par le Gouvernement, voté, dépensé), chacun relié à son fichier source sur budget.gouv.fr. C'est la seule échelle qu'on met en regard d'un amendement : « cet amendement déplace X € sur les Y € de crédits de la mission dans le projet ». Jamais d'écart voté-dépensé présenté comme une faute, jamais de classement des missions par écart.

Règle d'affichage des comptes : ces montants sont des **charges en comptabilité générale** (ce que l'État a consommé dans l'année), pas des crédits votés ni des crédits de paiement. La page les présente sous le titre « Ce que les comptes de l'État enregistrent », avec une phrase d'explication (« Les charges comptables de l'année, à ne pas confondre avec les crédits payés. »), une note « Comptes de l'État, certifiés par la Cour des comptes » qui renvoie au jeu de données `balances_des_comptes_etat` de data.economie.gouv.fr et un lien vers la méthode ; jamais à côté des euros d'un amendement dans le même tableau. Dans la section des crédits, la colonne de l'exécution s'appelle « Payé », pour ne pas montrer deux chiffres « dépensés ».

### Tâche 4 : notes de la Cour, collecte hebdomadaire

**Fichiers :**
- Créer : `court_notes.py`, `scripts/collect_court_notes.py`, `.github/workflows/collect-court-notes.yml`
- Modifier : `pyproject.toml` (extra `court = ["pypdf"]`), `uv.lock`, `build_analytics_db.py` (`--court-notes`, tables `court_notes` et `court_recommendations`), `analytics_schema.sql`, `README.md`
- Test : `tests/test_court_notes.py`, fixtures `tests/fixtures/court/listing.html`, `tests/fixtures/court/neb-court.pdf` (3 pages d'une note publique, source dans `tests/fixtures/court/SOURCES.md`)

**Interfaces :**
- Consomme : `mission_slug` (tâche 3).
- Produit : une ligne JSON par note, `{"id", "title", "kind", "exercise", "published_on", "mission_slug", "page_url", "pdf_url", "recommendations": [{"number", "text", "page"}]}` ; `kind` ∈ `note_execution`, `budget_etat`, `certification`, `finances_publiques`. Tables :
  - `court_notes(id TEXT PRIMARY KEY, title TEXT, kind TEXT, exercise INTEGER, published_on TEXT, mission_slug TEXT NOT NULL DEFAULT '', page_url TEXT, pdf_url TEXT)`
  - `court_recommendations(note_id TEXT NOT NULL, number INTEGER NOT NULL, text TEXT NOT NULL, page INTEGER NOT NULL, PRIMARY KEY (note_id, number))`
- `parse_listing(html: str, base_url: str) -> list[NoteRef]` ; `extract_recommendations(pages: list[str]) -> list[Recommendation]`.

- [ ] **Étape 1 : tests.** `listing gives notes with exercise and mission` ; `recommendation numbered with addressee` ; `summary list and body are not counted twice` ; `recommendation spanning two pages keeps the first page` ; `note without recommendation has an empty list`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder** : `html.parser` pour la liste, `pypdf` pour le texte, expressions régulières pour les recommandations.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : workflow** `collect-court-notes.yml` : chaque lundi à 05:00 UTC et à la main, sur `main` seulement ; périmètre : notes d'exécution budgétaire par mission, budget de l'État, certification des comptes, situation et perspectives des finances publiques, exercices 2023 et suivants ; publie `court-notes.jsonl.gz` sur la release `data` ; `refresh-data.yml` le télécharge comme `text-descriptions.jsonl.gz`. Le premier passage écrit dans le résumé du job le nombre de notes par exercice, les missions sans note, et les conditions de réutilisation lues dans les mentions légales de ccomptes.fr.
- [ ] **Étape 6 : évaluation** des recommandations extraites, 100 tirées au hasard, juge contre la page source ; sous 85 %, `court_recommendations` reste vide en production et la page mission n'affiche que le lien vers la note.
- [ ] **Étape 7 : commit** `Cour des comptes : notes budgétaires et recommandations`.

### Tâche 5 : vues de données

**Fichiers :**
- Modifier : `server/src/analytics.ts`, `server/tests/analytics-fixture.ts`
- Test : `server/tests/budget.test.ts`

**Interfaces :**
- Consomme : tables des tâches 1, 2 et 4.
- Produit :
  ```ts
  type MissionPage = {
    slug: string; code: string; label: string; indexable: boolean;
    purpose: { text: string; year: number } | null;
    charges: Array<{ year: number; amount: number }>;
    credits: Array<{ year: number; stage: "plf" | "lfi" | "executed"; ae: number; cp: number; sourceUrl: string }>;
    indicators: Array<{ year: number; counts: Record<"reached" | "improved" | "not_improved" | "missing", number>;
                        items: Array<{ programme: string; objective: string; indicator: string; subIndicator: string; unit: string; target: number | null; actual: number | null; status: string }> }>;
    notes: Array<{ title: string; kind: string; exercise: number; publishedOn: string; pdfUrl: string;
                   recommendations: Array<{ number: number; text: string; page: number }> }>;
    budgets: Array<{ dossierUid: string; title: string; year: number;
                     byGroup: Array<{ party: string; filed: number; adopted: number; creditsMoved: number }>;
                     amendments: Array<{ uid: string; number: string; authors: Array<{ name: string; party: string }>;
                                         summary: string; status: string; creditsMoved: number; url: string }> }>;
  };
  type CourtMention = { date: string; author: string; party: string; quote: string; body: "cour" | "crtc"; url: string };
  ```
  `Analytics.budgetShares(): { year: number; stage: "plf" | "lfi"; totalCp: number; sourceUrl: string; items: Array<{ slug: string; label: string; plain: string; cp: number; per1000: number }> } | null` (budget général seulement, année la plus récente, `lfi` si elle existe sinon `plf` ; `per1000` arrondi à l'euro par la méthode du plus fort reste pour que la somme fasse exactement 1 000) ;
  `Analytics.missionPage(slug: string): MissionPage | null` ; `Analytics.missions(): Array<{ slug: string; label: string; amendments: number; notes: number }>` ; `Analytics.courtMentionsOfDossier(uid: string, limit = 20): { total: number; items: CourtMention[]; amendments: number }` ; `Analytics.courtMentionsOfDeputy(id: string, limit = 20): { total: number; items: CourtMention[] }`. Toutes passent par `this.cached()`.

- [ ] **Étape 1 : tests.** `budget shares sum to exactly 1000` ; `budget shares use voted credits when they exist` ; `budget shares leave out annex budgets and special accounts` ; `mission page groups amendments by budget then group` ; `identical amendments are shown once with all their authors` (même dossier et même exposé) ; `byGroup counts every filing` ; `unknown slug returns null` ; `mission with notes only is indexable, with nothing is not` ; `court mentions of a dossier come from its speeches and its amendments` ; `missions list is in official order, not by count`.
- [ ] **Étape 2 : échec constaté** (`cd server && node --experimental-strip-types --test tests/budget.test.ts`).
- [ ] **Étape 3 : coder.** Une base sans les nouvelles tables ou colonnes (release plus ancienne) renvoie des listes vides, comme `hasDescriptions`.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : commit** `Budget : vues mission et citations de la Cour`.

### Tâche 6 : pages et blocs

**Fichiers :**
- Créer : `server/src/budget-page.ts`, `dashboard/budget.html` (gabarit avec `<!-- fiche -->`), `dashboard/budget.css`
- Modifier : `server/src/text-page.ts` (bloc « La Cour des comptes dans ce débat » ; sur un projet de loi de finances, bloc « Les missions de ce budget »), `server/src/deputy-page.ts` (bloc « Ses références à la Cour des comptes »), `server/src/app.ts` (`/budget`, `/budget/:slug`), `server/src/edge-cache.ts`, sitemap (`sitemap-budget.xml`)
- Test : `server/tests/budget-page.test.ts`, `server/tests/text-page.test.ts`, `server/tests/deputy-page.test.ts`, `server/tests/edge-cache.test.ts`, `server/tests/brand.test.ts`

**Interfaces :**
- Consomme : vues de la tâche 5.
- Produit : `renderMissionPage(page: MissionPage): string` ; `renderMissionsIndex(list): string` ; routes `GET /budget` et `GET /budget/:slug{[a-z0-9-]{2,80}}`.

Page `/budget`, la porte d'entrée : `h1` « Où vont 1 000 € de dépenses de l'État », chapeau « Sur 1 000 € que l'État prévoit de dépenser en 2026, voici où ils vont. » (année et stade depuis `budgetShares`), puis une ligne par mission du budget général, **du plus gros montant au plus petit** : montant pour 1 000 € en gros, la phrase simple, le libellé officiel en petit, une barre proportionnelle, lien vers la page mission. Une note explique en une phrase les deux missions qui ne sont pas des dépenses de service (« Remboursements et dégrèvements » : impôts rendus ou annulés ; « Engagements financiers de l'État » : surtout les intérêts de la dette). Pied : total en milliards, source (fichier budget.gouv.fr, date), « Budget général seulement, hors budgets annexes et comptes spéciaux. » Pas de calculateur personnel (« vos impôts ») : l'impôt d'une personne ne finance pas une mission en particulier.

Page mission, dans l'ordre : `h1` = libellé de la mission ; la phrase simple et « X € sur 1 000 € » ; « À quoi sert cette mission » (`purpose`, cité, source : compte général de l'État) ; « Ce que le Parlement a voté » (proposé, voté, dépensé) ; « Ce que l'État a dépensé » (charges 2016 à 2025, tableau accessible et petit graphique en barres, note de méthode) ; « Les objectifs que l'État s'est fixés » (comptes par statut de l'année la plus récente, liste dépliable) ; « Ce que la Cour des comptes a constaté » (note la plus récente d'abord, exercice et date en clair, recommandations citées mot pour mot avec lien vers la page du PDF, lien vers la note complète) ; « Ce que les député·es ont proposé » (par budget, le plus récent d'abord : tableau par groupe, déposés, adoptés, euros déplacés ; puis les amendements, exposé court, auteur·rices, sort, lien) ; sources. Sur mobile, le tableau par groupe devient une liste.

- [ ] **Étape 1 : tests.** `budget index shows amounts per 1000 euros, largest first` ; `budget index explains refunds and debt interest` ; `budget index names its source file and year` ; `mission page renders notes then amendments` ; `note is dated by exercise so it is not read as about this budget` ; `mission without notes has no empty section` ; `unknown slug is a 404 with the site page` ; `slug with markup is a 404, never echoed` ; `text page shows court mentions only when there are some` ; `finance bill page lists its missions with links` ; `deputy page shows mentions without any rank` ; `budget routes are cached one day` ; `budget.css uses only token variables` ; `one h1, no heading jump`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder** sur le modèle de `text-page.ts` et `fiche-parts.ts` ; JSON-LD `Dataset` sur la page mission ; `canonical`, `meta description`, `meta robots` selon `indexable`.
- [ ] **Étape 4 : tests verts, suite complète ; captures 390 et 1440 px dans la PR.**
- [ ] **Étape 5 : commit** `Budget : pages mission et blocs Cour des comptes`.

### Tâche 7 : méthode, feuille de route, mise en ligne

**Fichiers :**
- Modifier : `dashboard/methode.html` (section « Budget et Cour des comptes » : sources, deux méthodes, échantillons, juge, taux, amendements sans mission), `roadmap.md` (cas R26, § 8 sources, § 11 historique), `README.md`
- Test : `server/tests/site-chrome.test.ts` (lien « Budget » dans le menu seulement quand `budgetShares()` n'est pas nul)

- [ ] **Étape 1 : test du menu**, puis le code.
- [ ] **Étape 2 : R26 dans `roadmap.md`** : « R26. Budget : ce que la Cour constate, ce que les député·es proposent », phase 2, renvoi vers ce plan.
- [ ] **Étape 3 : après fusion et premier `collect-court-notes` puis `refresh-data` (mainteneur)**, lancer les trois évaluations, publier les taux sur la page Méthode ; sous 85 %, la partie concernée reste cachée.
- [ ] **Étape 4 : bloc d'accueil** `data-feature="budget"` dans une PR à part, une fois les pages en ligne.
- [ ] **Étape 5 : commit** `Budget : méthode et cas R26`.

### Tâche 8, à décider après la tâche 4 : rapports thématiques

Seulement si la collecte de la tâche 4 montre qu'on peut rattacher sans IA un rapport thématique de la Cour aux textes du même sujet (par thème d'Hemiscope et par date) avec 85 % de précision sur 100 rattachements. Un plan séparé le détaillera. Ni le chat ni le sous-domaine `finance.hemiscope.fr` ne figurent dans ce plan. Les publications de la Cour pourront devenir un corpus de R19 quand son moteur existera pour le Parlement.
