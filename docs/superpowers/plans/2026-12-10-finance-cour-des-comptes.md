# Hemiscope Finance : questions aux publications de la Cour des comptes, plan d'implémentation

> **Pour les agents :** sous-skill requis : superpowers:subagent-driven-development (recommandé) ou superpowers:executing-plans pour exécuter ce plan tâche par tâche. Les étapes utilisent des cases à cocher (`- [ ]`).

**But :** sur `finance.hemiscope.fr`, une page d'accueil explique l'outil, et une personne inscrite pose une question en français sur ce que la Cour des comptes a publié depuis 2021 ; la réponse n'est faite que de résultats de requête (tableaux, comptes) et de passages cités avec leur page dans le PDF officiel.

**Architecture :** un pipeline Python construit `finance.sqlite` (publications, passages indexés en FTS5, recommandations, taux de suivi publiés) et le publie sur la release `data`, comme `agenda.sqlite`. Le serveur Hono existant sert le sous-domaine par son en-tête `Host`, partage les comptes Better Auth par un cookie posé sur `hemiscope.fr`, et réutilise le moteur de R19 : Mistral Small 4 traduit la question en un **plan de requête JSON** choisi dans un catalogue fermé, le serveur le compile en SQL paramétré sur une connexion en lecture seule. Le modèle n'écrit jamais de SQL ni de phrase de réponse.

**Tech :** Python 3 (stdlib + extra optionnel `finance` = `pypdf`), SQLite FTS5 ; Node 22, Hono, `node:sqlite`, Better Auth, TypeScript sans build, tests `node:test` et `pytest` ; API Mistral (modèle `mistral-small-2603`).

**Spec :** `docs/plans/finance/2026-12-10-spec-handoff.md` (spec d'origine, remplacée par ce plan, voir « Pourquoi ce plan remplace la spec ») ; `roadmap.md` R19, § 7 (charte IA), § 10 décisions 1 et 3 ; `AGENTS.md` ; wiki privé `../strategie/docs/wiki/` (`ia.md`, `stack.md`, `decisions.md` D-003, D-004, D-006, D-007, D-012, D-040) ; `../strategie/design/DESIGN.md`.

## Pourquoi ce plan remplace la spec

Vérifié sur le web le 10 décembre 2026.

**Le catalogue ne porte pas la promesse.** L'organisation Cour des comptes sur data.gouv.fr compte 237 jeux de données et **0 API**. La plupart sont des annexes chiffrées d'un rapport précis (« Les complémentaires santé », « Le programme Habiter Mieux de l'ANAH »), datées de 2016 à 2022, chacune avec son propre schéma : les fusionner en 35 modèles thématiques ne produit pas de séries comparables. Les recommandations ne sont ouvertes que de janvier 2015 à mai 2018, en un fichier TXT de 605 Ko. Les textes intégraux des rapports (Cour 2013 à 2016, CRTC 2016) sont des ZIP XML non mis à jour depuis juin 2017.

**Le suivi recommandation par recommandation n'est pas publié.** Le rapport annuel « Le suivi des recommandations des juridictions financières 2024 » donne des agrégats : 507 recommandations de la Cour suivies (rapports de 2021), 64 % mises en œuvre totalement ou partiellement ; 2 185 recommandations des CRTC, 79 % ; 76 % pour l'ensemble. Le statut repose sur les réponses des organismes contrôlés, vérifiées par les juridictions. Aucun fichier ne donne le statut de chaque recommandation. Les capacités 1 (« taux de mise en œuvre par ministère ») et 4 (« `LEFT JOIN ... WHERE suivi_id IS NULL` ») de la spec sont donc impossibles avec les données ouvertes. Ce plan publie seulement les agrégats officiels, avec leur page source.

**Les capacités 2 et 3 n'ont pas la Cour pour source.** L'exécution budgétaire en AE et CP vient de la direction du Budget ; les ratios des collectivités viennent de la DGFiP et de l'OFGL. Ce sont d'autres chantiers, hors de ce plan.

**nao Labs existe, mais ne convient pas à un site public.** nao (YC X25) est un agent d'analyse open source sous Apache 2.0, auto-hébergeable en Docker, qui lit DuckDB, accepte Mistral et plafonne la dépense par utilisateur. Il est conçu pour les équipes data d'une entreprise (SSO, groupes d'utilisateurs). Trois blocages : sa réponse est du texte rédigé par le modèle, ce que la charte interdit (`roadmap.md` § 7 règle 10, R19 « aucune phrase rédigée librement ») ; il a sa propre instance Better Auth et sa propre base Postgres, donc un second système de comptes, sans le quota d'Hemiscope ; son interface n'est ni dans la DA, ni en français, ni vérifiée WCAG 2.1 AA.

**Le SQL écrit par un modèle n'est pas « déterministe ».** Dans la spec, c'est le LLM qui écrit la requête : deux formulations proches donnent deux SQL différents, et une jointure fausse produit un chiffre faux présenté comme exact. Ici, le modèle choisit un plan dans un catalogue de cinq formes ; le SQL est écrit et testé par nous, affiché à la personne, et chaque filtre se modifie sans rappeler le modèle.

**DuckDB et dbt n'apportent rien à cette taille.** DuckDB dans Node demande un module natif (interdit par `AGENTS.md`) ; dbt ajoute une chaîne Python pour des modèles qui n'existent pas. SQLite FTS5 tourne déjà dans `node:sqlite` (vérifié sur Node 22.23 avec `tokenize='unicode61 remove_diacritics 2'`) et dans le pipeline Python.

**Le vrai corpus, ce sont les PDF de ccomptes.fr.** Les publications récentes (rapports publics thématiques, rapport public annuel, notes d'exécution budgétaire par mission, budget de l'État, certification des comptes, situation et perspectives des finances publiques, référés) ne sont publiées qu'en PDF sur ccomptes.fr. Ce plan commence par la Cour seule, de 2021 à aujourd'hui ; les CRTC (plusieurs centaines de rapports par an) viennent après la mesure du volume (tâche 1).

## Contraintes globales

- Test qui échoue d'abord, puis le code. `cd server && npm test` et `uv run --extra topics --with pytest pytest -q` passent avant chaque PR.
- Les tests lisent seulement `tests/fixtures`, `server/fixtures` et des bases construites en mémoire. Aucun test ne télécharge ni n'appelle Mistral : le client prend un `fetch` injecté.
- Une seule dépendance nouvelle, `pypdf` (BSD, pur Python), dans un extra optionnel `finance` de `pyproject.toml`, **après accord du mainteneur** (question ouverte). Aucune dépendance côté serveur, aucun module natif.
- Code, commentaires et identifiants en anglais ; tout ce que lit un visiteur en français, vouvoiement, écriture inclusive au point médian, titres en casse phrase, pas d'emoji, nom « Hemiscope » sans accent.
- Charte IA (`roadmap.md` § 7) : corpus fermé (publications de la Cour listées dans `finance.sqlite`, pas de web ouvert) ; **aucune phrase rédigée par le modèle dans la réponse** ; une phrase d'introduction fixe, mot pour mot : « Voici ce que contiennent les publications de la Cour des comptes pour cette recherche. » ; réponse mise en cache par question normalisée.
- Modèle : Mistral Small 4 (`mistral-small-2603`), API Mistral directe, température 0, sortie en JSON contraint par schéma (D-006). Changer de modèle ou de fournisseur demande une décision du mainteneur.
- Restrictions (D-003, D-040) : questions réservées aux comptes connectés, **5 questions par mois et par compte**, aucun accès anonyme. Plafond R19 de **20 $ par mois** avec coupure automatique (D-004). Que Finance partage ou non ce quota et ce plafond avec R19 Parlement est une question ouverte : le code prend une clé `feature` (`"finance"`) pour que les deux restent possibles.
- Précision (`AGENTS.md`) : une méthode automatique n'est publiée que si sa précision atteint **85 % sur au moins 100 résultats** ; un juge IA note tout l'échantillon, une personne relit seulement les désaccords ; échantillon, juge et taux sur la page Méthode. S'applique à l'extraction des recommandations (tâche 4) et aux plans de requête (tâche 12, 200 questions comme le prévoit R19).
- Gel électoral (`roadmap.md` § 7 règle 9) : aucune nouvelle fonction IA en ligne à partir de **mi-février 2027**. La date de lancement est une question ouverte.
- Mêmes règles pour chaque ministère, organisme et collectivité ; pas de classement « meilleur / pire » ; chaque chiffre renvoie à sa publication et à sa page.
- Une route n'est cachée par Cloudflare que si `edge-cache.ts` l'autorise : la page d'accueil Finance et les fichiers statiques oui ; `/api/finance/*` jamais.
- DA Hemiscope (`../strategie/design/DESIGN.md`) : thème Glace, Manrope, un seul surligneur par écran, couleurs seulement par `dashboard/tokens.css`. Mobile d'abord (390 px), WCAG 2.1 AA.
- Le sous-domaine dit ce qu'il est : « Finance » ne signifie pas « bilan du gouvernement ». La page dit « ce que la Cour des comptes a constaté », sans jugement propre à Hemiscope.

## Points de vigilance

1. **Déconnexion sur un sous-domaine** : se déconnecter sur `finance.hemiscope.fr` ou sur `hemiscope.fr` termine la session des deux, y compris pour une personne connectée avant le passage au cookie de domaine (tâche 10, `sign-out clears the session on both hosts`).
2. **Question à prémisse ou d'opinion** (« Pourquoi le gouvernement a-t-il gaspillé l'argent des hôpitaux ? ») : plan `refuse`, aucun résultat affiché, une reformulation factuelle proposée, et la question ne décompte pas du quota (tâche 9, `opinion question is refused without consuming quota`).
3. **Plan hostile ou cassé renvoyé par le modèle** (type inconnu, 500 mots-clés, guillemets ou `NEAR(` dans un mot-clé, dates inversées, année 1850) : `parsePlan` refuse ou borne, la recherche FTS5 n'interprète jamais la syntaxe de la personne, jamais d'erreur 500 (tâches 6 et 7).
4. **Zéro résultat** : la réponse le dit et rappelle le périmètre du corpus (« publications de la Cour des comptes du <date min> au <date max> ») ; elle ne laisse jamais croire que l'absence dans le corpus prouve une absence dans la réalité (tâche 6, `empty result states corpus bounds`).
5. **Service indisponible** (base absente, Mistral en panne ou trop lent, plafond atteint) : la page d'accueil reste en ligne, l'outil affiche un message neutre, aucune question n'est décomptée (tâche 9).

---

### Tâche 1 : inventaire des sources et cas R26

**Fichiers :**
- Créer : `scripts/finance_inventory.py`
- Modifier : `roadmap.md` (nouveau cas R26, § 8 sources), `.github/workflows/finance-inventory.yml` (déclenchement manuel seulement)
- Test : `tests/test_finance_inventory.py`, `tests/fixtures/finance/datagouv_org_page.json`, `tests/fixtures/finance/ccomptes_listing.html`

**Interfaces :**
- Produit : `summarize_datasets(pages: list[dict]) -> list[DatasetRow]` où `DatasetRow = (slug: str, title: str, last_modified: str, formats: tuple[str, ...], resources: int)` ; `count_publications(html: str) -> dict[str, int]` (nombre par type de publication sur une page de liste).

- [ ] **Étape 1 : tests.** `test_summarize_datasets_reads_formats_and_dates` (fixture de 3 jeux : un CSV, un ZIP, un TXT ; formats en minuscules, dates ISO) ; `test_count_publications_by_type` (fixture HTML de la liste ccomptes.fr : comptes exacts par type).
- [ ] **Étape 2 : les lancer, ils échouent** (`uv run --with pytest pytest tests/test_finance_inventory.py -q`).
- [ ] **Étape 3 : coder** avec `urllib` seulement ; l'appel réseau vit dans `main()`, jamais dans les fonctions testées. Le script écrit un tableau Markdown sur la sortie standard.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : ajouter R26 à `roadmap.md`** : « R26. Questions aux publications de la Cour des comptes (finance.hemiscope.fr) », phase 3, renvoi vers ce plan, mêmes garde-fous que R19. Ligne au § 11 (historique) datée du jour.
- [ ] **Étape 6 : workflow manuel** `finance-inventory.yml` (`workflow_dispatch` seulement) qui lance le script et publie le tableau dans le résumé du job. Le mainteneur le lance une fois ; le résultat (nombre de PDF Cour par an depuis 2021, conditions de réutilisation lues dans les mentions légales de ccomptes.fr, volume CRTC) est reporté dans le wiki privé, page `finance.md`.
- [ ] **Étape 7 : commit** `Finance : inventaire des sources et cas R26`.

Note : `data.gouv.fr` et `ccomptes.fr` sont refusés par le réseau des sessions cloud au 10 décembre 2026. Le script tourne dans GitHub Actions ; pour un agent, le mainteneur ajoute ces hôtes à l'environnement.

### Tâche 2 : liste des publications de la Cour

**Fichiers :**
- Créer : `finance_publications.py`
- Test : `tests/test_finance_publications.py`, fixtures `tests/fixtures/finance/ccomptes_listing.html`, `tests/fixtures/finance/ccomptes_publication.html`

**Interfaces :**
- Produit : `@dataclass(frozen=True) class Publication: id: str; title: str; published_on: str; jurisdiction: Literal["cour","crtc"]; doc_type: str; page_url: str; pdf_url: str` ; `parse_listing(html: str, base_url: str) -> list[Publication]` ; `parse_publication(html: str, base_url: str) -> str | None` (URL du PDF principal) ; `DOC_TYPES: tuple[str, ...]` fixé d'après la tâche 1, avec au moins `rapport_public_annuel`, `rapport_thematique`, `note_execution_budgetaire`, `budget_etat`, `certification_comptes`, `finances_publiques`, `refere`, `suivi_recommandations`, `autre`.

- [ ] **Étape 1 : tests.** `test_parse_listing_returns_publications` (id stable tiré du chemin de l'URL, date ISO, type normalisé) ; `test_unknown_type_maps_to_autre` ; `test_parse_publication_finds_main_pdf` (ignore les annexes et la synthèse quand le rapport complet existe) ; `test_publication_without_pdf_returns_none`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder** avec `html.parser` de la bibliothèque standard.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : commit** `Finance : liste des publications de la Cour`.

### Tâche 3 : passages des PDF

**Fichiers :**
- Créer : `finance_text.py`
- Modifier : `pyproject.toml` (extra `finance = ["pypdf"]`), `uv.lock`
- Test : `tests/test_finance_text.py`, `tests/fixtures/finance/rapport-court.pdf` (3 pages, PDF public de la Cour tronqué, source notée dans `tests/fixtures/finance/SOURCES.md`)

**Interfaces :**
- Produit : `@dataclass(frozen=True) class Passage: page: int; ord: int; text: str` ; `pdf_passages(path: Path) -> list[Passage]` ; `split_paragraphs(page_text: str) -> list[str]`.

- [ ] **Étape 1 : tests.** `test_split_paragraphs_joins_hyphenated_lines` (« dé-\npenses » devient « dépenses ») ; `test_split_paragraphs_drops_running_headers_and_page_numbers` ; `test_pdf_passages_keeps_page_numbers` (le premier passage de la page 2 porte `page == 2`) ; `test_passage_length_is_bounded` (aucun passage de plus de 1 500 caractères : découpe à la phrase).
- [ ] **Étape 2 : échec constaté** (`uv run --extra finance --with pytest pytest tests/test_finance_text.py -q`).
- [ ] **Étape 3 : coder.** Numéro de page = page physique du PDF, pour que le lien `#page=N` ouvre la bonne page.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : commit** `Finance : passages des rapports avec leur page`.

### Tâche 4 : recommandations, extraction sans IA

**Fichiers :**
- Créer : `finance_recommendations.py`, `scripts/evaluate_finance_recommendations.py`
- Test : `tests/test_finance_recommendations.py`

**Interfaces :**
- Consomme : `Passage` (tâche 3).
- Produit : `@dataclass(frozen=True) class Recommendation: number: int; text: str; page: int; addressee: str | None` ; `extract_recommendations(passages: list[Passage]) -> list[Recommendation]`.

- [ ] **Étape 1 : tests**, sur des passages écrits dans le test : `test_numbered_recommendations` (« Recommandation n° 3 (ministère de l'économie) : ... » donne `number=3`, `addressee="ministère de l'économie"`) ; `test_recommendation_spanning_two_passages` ; `test_summary_list_and_body_are_not_counted_twice` (un rapport liste ses recommandations au début et les répète dans le corps : on garde une seule occurrence par numéro, la première du corps) ; `test_no_recommendation_returns_empty`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder** avec des expressions régulières ; pas de modèle de langue.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : script d'évaluation** qui tire 100 recommandations au hasard (graine fixe 20261210) dans une base construite, les fait noter par un juge (même accès OpenRouter que `describe_texts.py --judge`, Claude Sonnet 5.5) contre le passage source, et écrit le taux et la liste des désaccords. Sous 85 %, la table `recommendations` ne sort pas dans l'outil (le plan `recommendations` répond « indisponible »).
- [ ] **Étape 6 : commit** `Finance : extraction des recommandations et évaluation`.

### Tâche 5 : construire et publier `finance.sqlite`

**Fichiers :**
- Créer : `finance_schema.sql`, `build_finance_db.py`, `finance/suivi_recommandations.csv`, `.github/workflows/refresh-finance.yml`
- Test : `tests/test_build_finance_db.py`
- Modifier : `README.md` (étape du pipeline, variable `FINANCE_URL`)

**Interfaces :**
- Consomme : tâches 2 à 4.
- Produit, schéma de `finance_schema.sql` :
  - `publications(id TEXT PRIMARY KEY, title TEXT NOT NULL, published_on TEXT NOT NULL, jurisdiction TEXT NOT NULL, doc_type TEXT NOT NULL, page_url TEXT NOT NULL, pdf_url TEXT NOT NULL, pages INTEGER NOT NULL)`
  - `passages(id INTEGER PRIMARY KEY, publication_id TEXT NOT NULL REFERENCES publications(id), page INTEGER NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL)` et `passages_fts` (FTS5, `content='passages'`, `tokenize='unicode61 remove_diacritics 2'`)
  - `recommendations(id INTEGER PRIMARY KEY, publication_id TEXT NOT NULL, number INTEGER NOT NULL, text TEXT NOT NULL, page INTEGER NOT NULL, addressee TEXT)` et `recommendations_fts` (mêmes réglages)
  - `follow_up_rates(campaign_year INTEGER NOT NULL, jurisdiction TEXT NOT NULL, followed INTEGER NOT NULL, implemented_or_partial_pct REAL NOT NULL, implemented_pct REAL, not_implemented_pct REAL, refused_pct REAL, source_url TEXT NOT NULL, source_page INTEGER NOT NULL, PRIMARY KEY (campaign_year, jurisdiction))`
  - `build_info(key TEXT PRIMARY KEY, value TEXT NOT NULL)` avec `built_at`, `corpus_from`, `corpus_to`, `publications`, `recommendations_precision`.
- `build(out: Path, publications: list[Publication], pdf_dir: Path, rates_csv: Path) -> dict[str, int]`.

- [ ] **Étape 1 : tests.** `test_build_creates_schema_and_fts` (une recherche `MATCH 'hopital'` trouve « hôpital ») ; `test_build_info_has_corpus_bounds` ; `test_follow_up_rates_loaded_from_csv` ; `test_publication_without_pdf_is_skipped_and_counted`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder.** `suivi_recommandations.csv` est saisi à la main depuis les rapports annuels de suivi, une ligne par campagne et juridiction, avec l'URL et la page ; première ligne Cour 2024 : 507 suivies, 64 %.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : workflow** `refresh-finance.yml` : chaque lundi à 05:00 UTC et à la main, sur `main` seulement ; cache des PDF déjà téléchargés (clé par id de publication) ; publie `finance.sqlite.gz` sur la release `data`, comme `refresh-agenda.yml`. Ne pas le lancer pour tester une PR.
- [ ] **Étape 6 : commit** `Finance : base finance.sqlite et collecte hebdomadaire`.

### Tâche 6 : exécuter un plan de requête

**Fichiers :**
- Créer : `server/src/finance-db.ts`, `server/src/questions/plan.ts` (types seulement à cette tâche)
- Test : `server/tests/finance-db.test.ts`, `server/tests/finance-fixture.ts` (construit une petite base en mémoire avec `finance_schema.sql`)

**Interfaces :**
- Produit, dans `questions/plan.ts` :
  ```ts
  type Filters = { from?: string; to?: string; docTypes?: string[] };
  type QuestionPlan =
    | { kind: "passages"; keywords: string[]; filters: Filters }
    | { kind: "recommendations"; keywords: string[]; filters: Filters; groupBy?: "year" | "docType" }
    | { kind: "publications"; keywords: string[]; filters: Filters }
    | { kind: "followUpRates" }
    | { kind: "refuse"; reason: "opinion" | "outOfScope"; suggestion: string };
  ```
- Produit, dans `finance-db.ts` : `openFinance(path: string): FinanceDb | null` (connexion `readOnly: true`, `null` si le fichier manque) ; `runPlan(db: FinanceDb, plan: Exclude<QuestionPlan, {kind:"refuse"}>, limit = 50): PlanResult` avec `PlanResult = { kind: string; sqlShown: string; total: number; rows: Record<string, string | number | null>[]; corpus: { from: string; to: string } }` ; `ftsQuery(keywords: string[]): string`.

- [ ] **Étape 1 : tests.** `passages plan cites publication, page and pdf link` (chaque ligne a `pdf_url#page=N`) ; `recommendations grouped by year count exactly` ; `followUpRates returns the csv rows with source page` ; `ftsQuery quotes every keyword` (`ftsQuery(['NEAR(a', '"x'])` ne lève pas et ne produit aucun opérateur FTS5) ; `date filters are inclusive and ISO` ; `empty result states corpus bounds` (`total === 0` et `corpus.from`, `corpus.to` remplis) ; `total counts beyond the row limit` ; `connection is read-only` (une écriture lève).
- [ ] **Étape 2 : échec constaté** (`cd server && node --experimental-strip-types --test tests/finance-db.test.ts`).
- [ ] **Étape 3 : coder.** Un gabarit SQL écrit à la main par type de plan, paramètres liés ; `sqlShown` est le même SQL avec les valeurs en clair, pour l'affichage. Tri mécanique : rang BM25, puis date décroissante.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : commit** `Finance : exécution des plans de requête en lecture seule`.

### Tâche 7 : valider le plan et mettre en cache

**Fichiers :**
- Modifier : `server/src/questions/plan.ts`, `server/src/store.ts` (table `question_cache`)
- Test : `server/tests/question-plan.test.ts`

**Interfaces :**
- Produit : `PLAN_JSON_SCHEMA` (objet JSON Schema passé à Mistral) ; `parsePlan(raw: unknown): { ok: true; plan: QuestionPlan } | { ok: false; error: string }` ; `normalizeQuestion(q: string): string` (minuscules, accents retirés, espaces réduits, ponctuation finale retirée) ; `cachedPlan(db: Store, feature: string, normalized: string): QuestionPlan | null` ; `storePlan(db: Store, feature: string, normalized: string, plan: QuestionPlan, model: string): void`.

- [ ] **Étape 1 : tests.** `rejects unknown kind` ; `caps keywords at 8 and 60 characters each` ; `swaps reversed dates and clamps to 2000..current year` ; `drops unknown docTypes` ; `refuse needs a non-empty suggestion under 200 characters` ; `normalizeQuestion makes accents and spacing irrelevant` ; `cache returns the same plan for the same normalized question`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder** sans bibliothèque de validation : une fonction par type.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : commit** `Questions : plan validé et cache par question normalisée`.

### Tâche 8 : client Mistral et plafond de dépense

**Fichiers :**
- Créer : `server/src/questions/mistral.ts`, `server/src/questions/spend.ts`, `server/src/questions/prompt.ts`
- Modifier : `server/src/config.ts` (`MISTRAL_API_KEY`, `QUESTIONS_MONTHLY_CAP_USD` défaut 20, `FINANCE_URL`, `FINANCE_HOST`), `server/.env.example`, `README.md`
- Test : `server/tests/mistral.test.ts`, `server/tests/spend.test.ts`

**Interfaces :**
- Consomme : `PLAN_JSON_SCHEMA`, `parsePlan` (tâche 7).
- Produit : `planQuestion(question: string, deps: { fetch: typeof fetch; apiKey: string; model: string; timeoutMs: number }): Promise<{ plan: QuestionPlan; usage: { input: number; output: number } }>` (lève `PlannerUnavailable` sur délai, réponse non JSON ou statut ≥ 400) ; `recordSpend(db: Store, feature: string, usd: number, at: Date): void` ; `monthSpend(db: Store, feature: string, at: Date): number` ; `capReached(db: Store, feature: string, capUsd: number, at: Date): boolean` ; `costUsd(usage, price: { inPerM: number; outPerM: number }): number`.

- [ ] **Étape 1 : tests.** `sends temperature 0, json schema and the fixed system prompt` (le `fetch` factice capture le corps) ; `timeout raises PlannerUnavailable` ; `invalid JSON raises PlannerUnavailable` ; `spend sums per calendar month in Europe/Paris` ; `cap reached at exactly the cap`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder.** Le prompt système (`prompt.ts`) décrit le catalogue des plans, les types de publication et les règles de refus (jugement, prémisse, personne nommée sans fait, hors du corpus) ; il ne contient aucun exemple tiré d'un camp politique. Prix du modèle dans `config.ts`, à vérifier sur la page tarifs de Mistral au moment du codage.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : commit** `Questions : client Mistral et plafond mensuel`.

### Tâche 9 : route de question et quota

**Fichiers :**
- Créer : `server/src/questions/quota.ts`, `server/src/finance-routes.ts`
- Modifier : `server/src/app.ts` (monter les routes), `server/src/store.ts` (table `question_usage`)
- Test : `server/tests/finance-routes.test.ts`

**Interfaces :**
- Consomme : tâches 6 à 8.
- Produit : `questionsLeft(db: Store, userId: string, feature: string, at: Date, limit = 5): number` ; `consumeQuestion(db: Store, userId: string, feature: string, at: Date, limit = 5): boolean` ; `POST /api/finance/ask` corps `{ question: string }` (1 à 300 caractères) → `{ intro: string; plan: QuestionPlan; result: PlanResult | null; cached: boolean; remaining: number }` ; `GET /api/finance/run?plan=<json>` → `PlanResult` (relance un plan modifié, sans modèle et sans quota, mais réservé aux comptes connectés).

- [ ] **Étape 1 : tests.** `anonymous ask gets 401 and a sign-up link` ; `sixth question in a month gets 429` ; `quota reopens on the first of the month (Europe/Paris)` ; `opinion question is refused without consuming quota` ; `cache hit consumes quota but calls no model` ; `cap reached returns 503 and consumes nothing` ; `planner down returns 503 and consumes nothing` ; `missing finance.sqlite returns 503 and consumes nothing` ; `run with an edited plan needs no quota` ; `response has the fixed intro sentence verbatim`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder.** Ordre : session, base disponible, cache, plafond, quota, modèle, exécution ; la question n'est décomptée qu'après un plan valide qui n'est pas un refus. Bouton « Signaler » : réutilise `POST /api/reports` avec `page` égal à l'URL de la réponse et `subject: "finance"`.
- [ ] **Étape 4 : tests verts.**
- [ ] **Étape 5 : commit** `Finance : route de question, quota de 5 par mois`.

### Tâche 10 : sous-domaine et comptes partagés

**Fichiers :**
- Modifier : `server/src/auth.ts`, `server/src/config.ts`, `server/src/app.ts` (routage par `Host`), `server/src/edge-cache.ts`
- Test : `server/tests/finance-host.test.ts`, `server/tests/edge-cache.test.ts`

**Interfaces :**
- Consomme : `config.financeHost` (`FINANCE_HOST`, par exemple `finance.hemiscope.fr` ; vide = Finance désactivé).
- Produit : `isFinanceHost(host: string | undefined, config: AppConfig): boolean` ; Better Auth configuré avec `advanced.crossSubDomainCookies = { enabled: true, domain: <domaine parent de baseURL> }` quand `financeHost` est défini, `advanced.cookiePrefix = "hemiscope"` et `https://<financeHost>` dans `trustedOrigins`.

- [ ] **Étape 1 : tests.** `finance host serves the finance landing at /` ; `main host still serves the Hemiscope home at /` ; `unknown host is not treated as finance` ; `session cookie is set with Domain=hemiscope.fr` ; `sign-out clears the session on both hosts` ; `magic link callback to finance host is accepted, to another host refused` ; `edge cache: finance / is cacheable, /api/finance/* never`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder.** Le changement de `cookiePrefix` invalide les anciens cookies : chaque personne se reconnecte une fois. C'est voulu (question ouverte, proposition par défaut) : sans lui, un ancien cookie sans `Domain` survivrait à la déconnexion.
- [ ] **Étape 4 : tests verts, suite complète du serveur.**
- [ ] **Étape 5 : commit** `Finance : sous-domaine et session partagée`.

### Tâche 11 : page d'accueil et outil

**Fichiers :**
- Créer : `dashboard/finance/index.html` (page d'accueil), `dashboard/finance/question.html` (outil), `dashboard/finance/finance.css`, `dashboard/finance/finance.js`
- Modifier : `server/src/finance-routes.ts` (servir `/` et `/question` sur l'hôte Finance), `dashboard/methode.html` (section Finance)
- Test : `server/tests/finance-pages.test.ts`, extension de `server/tests/brand.test.ts` à `finance.css`

**Interfaces :**
- Consomme : `/api/finance/ask`, `/api/finance/run`, `/api/quota` (pour l'état connecté), `POST /api/reports`.

Contenu de la page d'accueil, dans l'ordre, lisible sans JavaScript : un `h1` (« Ce que la Cour des comptes a constaté sur l'argent public », un seul surligneur) ; ce que contient le corpus, avec ses bornes lues dans `build_info` ; trois exemples de questions factuelles cliquables ; comment la réponse est faite (plan affiché, passages cités, aucune phrase écrite par l'IA) ; ce que l'outil ne fait pas (pas d'avis, pas de note, pas de suivi recommandation par recommandation : la Cour ne le publie pas) ; les conditions (compte gratuit, 5 questions par mois) ; CTA « Poser une question → » ; lien vers hemiscope.fr et vers la Méthode.

Rendu d'une réponse : la phrase d'introduction fixe ; le plan sous forme de filtres modifiables (mots-clés, période, types de publication) qui relancent `/api/finance/run` ; le total exact ; le tableau ou les passages, chacun avec titre de la publication, date, page et lien `pdf_url#page=N` ; « Voir la requête » (SQL affiché) ; bouton « Signaler ». Un refus affiche un message neutre et la reformulation proposée, en un clic.

- [ ] **Étape 1 : tests.** `landing renders corpus bounds and three example questions` ; `landing has one h1 and no heading jump` ; `landing works without finance.sqlite (no bounds, no crash)` ; `question page is an empty shell that never embeds personal data` ; `finance.css uses only token variables`.
- [ ] **Étape 2 : échec constaté.**
- [ ] **Étape 3 : coder** HTML, CSS et JS sans build, dans la DA ; cibles tactiles de 44 px, contraste AA, focus visible, réponse annoncée par `aria-live="polite"`.
- [ ] **Étape 4 : tests verts ; captures 390 et 1440 px pour la PR.**
- [ ] **Étape 5 : commit** `Finance : page d'accueil et outil de question`.

### Tâche 12 : évaluation sur 200 questions

**Fichiers :**
- Créer : `finance/eval/questions.jsonl` (200 questions écrites avant de voir les réponses : 140 factuelles, 30 à prémisse ou d'opinion, 30 hors du corpus), `scripts/evaluate_finance_questions.ts`
- Modifier : `dashboard/methode.html`

**Interfaces :**
- Consomme : `planQuestion`, `runPlan`.
- Produit : un rapport `finance/eval/resultats-<date>.md` : taux de plans justes, taux de refus justes, désaccords juge et méthode relus par une personne.

- [ ] **Étape 1 : écrire les 200 questions** avec, pour chacune, le type de plan attendu et, pour les factuelles, les mots-clés minimaux attendus.
- [ ] **Étape 2 : lancer le script** (à la main, clé Mistral et clé du juge en variables d'environnement ; coût estimé sous 1 $).
- [ ] **Étape 3 : sous 85 % de plans justes, ne pas lancer** : corriger le prompt ou le catalogue et relancer.
- [ ] **Étape 4 : publier** l'échantillon, le juge, le taux et la date sur la page Méthode.
- [ ] **Étape 5 : commit** `Finance : évaluation sur 200 questions`.

### Tâche 13 : mise en ligne (mainteneur)

Étapes de production, faites par le mainteneur, après fusion des tâches 1 à 12 et avant le gel de mi-février 2027 :

- [ ] Ajouter `finance.hemiscope.fr` comme domaine personnalisé du service Render existant.
- [ ] Cloudflare : enregistrement `CNAME finance` vers le service Render, proxied ; la règle de cache existante couvre le sous-domaine (à vérifier).
- [ ] Render : `FINANCE_HOST=finance.hemiscope.fr`, `MISTRAL_API_KEY`, `FINANCE_URL` (release `data`) ; ajouter `https://finance.hemiscope.fr` à `AUTH_TRUSTED_ORIGINS`.
- [ ] Lancer `refresh-finance.yml` une première fois, puis vérifier `/` et `/question` sur le sous-domaine, connexion, déconnexion des deux côtés, une question, un refus.
- [ ] Ajouter un bloc Finance sur l'accueil d'hemiscope.fr (`data-feature="finance"`) seulement après la mise en ligne.
