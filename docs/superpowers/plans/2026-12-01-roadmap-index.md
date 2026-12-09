# Plans d'implémentation de la feuille de route : index et ordre

> **Pour les agents :** ce fichier ordonne les plans. Seuls les plans marqués « détaillé » s'exécutent tels quels, avec superpowers:subagent-driven-development ou superpowers:executing-plans. Un plan marqué « à détailler » s'écrit avec superpowers:writing-plans quand le plan dont il dépend est fusionné, parce que ses tâches citent des tables et des fonctions qui n'existent pas encore.

**But :** livrer la feuille de route (`roadmap.md`) dans l'ordre de ses dépendances, en mettant en ligne tout le factuel avant le gel électoral de la mi-février 2027.

**Spec :** `roadmap.md` (§ 6 phases, § 7 charte IA, § 10 décisions) et `AGENTS.md` (commandes, conventions, règles éditoriales).

## Contraintes globales

Elles valent pour chaque plan ci-dessous, sans être répétées.

- Test qui échoue d'abord, puis le code. `uv run --extra topics --with pytest pytest -q` et `cd server && npm test` passent avant chaque PR ; la CI (`tests.yml`) les relance.
- Les tests lisent seulement `tests/fixtures` et `server/fixtures` : jamais de téléchargement ni d'API payante dans un test.
- Aucune nouvelle dépendance Python d'exécution, aucun module natif côté serveur, sans accord du mainteneur.
- Code, commentaires et identifiants en anglais ; pages, emails et `roadmap.md` en français. Petites PR, un sujet chacune, titre en français.
- `roadmap.md` est mis à jour quand un cas change d'état ; le README quand une commande ou une variable change.
- Sources officielles seulement, chaque chiffre renvoie à sa source ; mêmes règles pour chaque député et chaque groupe ; pas de classement « meilleur / pire ».
- Méthode automatique publiée seulement si sa précision atteint 85 % sur un échantillon d'au moins 100 résultats, jugé par un modèle d'IA ; une personne relit seulement les désaccords entre le juge et la méthode.
- Modèles et plafonds fixés : fiches R5 avec DeepSeek V4.1 Flash par OpenRouter standard (`data_collection: "deny"`, `zdr: true`), température 0, lot chaque soir, plafond 50 $ par mois ; R19 avec Mistral Small 4 appelé chez Mistral, recherche SQLite FTS5 sans vecteurs, plafond 20 $ par mois, 5 questions par mois et par compte inscrit. Coupure automatique à chaque plafond.
- Gel électoral : aucune nouvelle fonction rédigée par IA ni aucun éclairage mis en ligne à partir de la mi-février 2027 et jusqu'à la fin de la présidentielle. Le développement continue ; seule la mise en ligne attend.
- Ne pas toucher à la PR 11 (masquage de `/admin`), examinée ailleurs.

## Ordre des plans

| # | Plan | Cas | État du plan | Dépend de | Mise en ligne |
| --- | --- | --- | --- | --- | --- |
| P1 | Socle de données : dossiers, amendements, questions | 0.4, 0.1, 0.3, 0.7 | **détaillé** : `2026-12-01-phase0-socle-donnees.md` | rien | décembre 2026 |
| P2 | Plafond de 50 $ des fiches R5 | R5 | **détaillé** dans P1, tâche 8 | rien | décembre 2026 |
| P3 | Fiche texte `/texte/<uid>` | R1, R14 (frise) | **détaillé** : `2026-12-08-fiches-scrutin-texte-depute.md` | P1 | janvier 2027 |
| P4 | Suivre un texte ou un thème, et « Mon fil » | R4 | à détailler | P1 pour les dossiers ; une v1 sur les données actuelles peut partir avant | janvier 2027 |
| P5 | Activité du député, contrôle du gouvernement, attention par période | R6, R11, R18 | à détailler | P1 | février 2027 |
| P6 | Participation, scrutins en clair, indicateurs de procédure, déontologie | R8, R16, R10, R15 | à détailler | P1, P3 | février à mars 2027 |
| P7 | Sénat : scrutins et navette sur la fiche texte | cas 20 | à détailler | P3 | mars 2027 |
| P8 | Questions en langage naturel | R19 | à détailler | P1 (corpus et dossiers) | après la présidentielle |
| P9 | Éclairages sourcés | R17 | **spec d'abord** (superpowers:brainstorming), puis plan | P3 | après la présidentielle |

R13 (confiance), R9 (circonscription), R2 (application des lois) et R12, R7 (phase 3) suivent dans cet ordre une fois P1 à P7 livrés ; ils ne sont pas planifiés ici.

## Esquisses des plans à détailler

Chaque esquisse fixe ce qu'un plan détaillé ne pourra pas décider seul : où vit le code, les interfaces qui relient les plans, et le critère « fait quand » de la feuille de route.

### P3. Fiche texte (R1)

- Page rendue par le serveur, comme `server/src/agenda-page.ts` : nouveau `server/src/text-page.ts`, route `GET /texte/:uid` dans `app.ts`, gratuite (décision 1 : hors quota).
- Lit les tables de P1 (`dossiers`, `dossier_steps`, `dossier_authors`, `amendments`) et l'existant (`texts`, `text_votes`, `votes`, `text_descriptions`). Interface : `Analytics.dossier(uid: string): DossierPage | null` dans `analytics.ts`.
- Contenu dans l'ordre de R1 : titre et auteurs, type, frise du parcours (R14), procédure accélérée, 49.3, CMP, issue ; vote sur l'ensemble par groupe ; scrutins clés ; ce que chaque groupe en a dit ; amendements par groupe et par sort ; Conseil constitutionnel et promulgation ; fiche R5 si elle existe, avec sa mention IA.
- L'agenda (`agenda-page.ts`) et l'onglet Textes pointent vers la fiche. Carte OG par `share.ts`.
- *Fait quand* : tous les textes adoptés de la législature ont une fiche ; chaque élément renvoie à sa source ; la règle de sélection des prises de parole est sur la page Méthode.

### P4. Mon fil (R4)

- Migration de `follows` dans `server/src/store.ts` : clé `(user_id, kind, target_id)` avec `kind` parmi `depute`, `dossier`, `theme`. Les lignes existantes deviennent `kind = 'depute'`. `MAX_FOLLOWS` passe à un plafond par compte tous types confondus (valeur à fixer avec le mainteneur ; 10 aujourd'hui).
- Nouveau `server/src/feed.ts` : `buildFeed(analytics, agenda, follows, options: { before?: string; limit: number }): FeedEvent[]`, avec `FeedEvent = { kind: "speech" | "vote" | "agenda" | "amendment" | "question" | "step"; date: string; targetKind; targetId; title; sourceUrl }`. Ordre chronologique inverse, aucun tri par popularité.
- `alerts.ts` construit l'email à partir de `buildFeed`, pour que le fil et les alertes reposent sur les mêmes événements (critère de R4).
- Page `/fil` réservée aux inscrits ; bouton « Suivre » sur la fiche député, la fiche thème et la fiche texte (P3).
- Désabonnement en un clic : `unsubscribeToken` signe `kind` et `target_id`.

### P5 et P6. Phase 2 factuelle

Un plan par cas, chacun sur les tables de P1 : R6 (bloc « Ses initiatives » : `dossier_authors`, `amendments`, `questions`), R11 (délai médian de réponse par ministère depuis `questions`), R18 (angles « déposé » et « débattu » d'abord, puis « inscrit » et « demandé »), R8, R16, R10, R15. Chaque plan reprend les garde-fous du § 5.3 de `roadmap.md` et ajoute ses chiffres à la page Méthode.

### P7. Sénat

Nouveau `scripts/download_senat_data.py` et `senat_data.py` (data.senat.fr : scrutins et étapes de la navette). Tables `senate_votes` et étapes ajoutées à `dossier_steps` avec `chamber = 'SN'`. Affichage sur la fiche texte de P3. Les débats du Sénat restent hors périmètre.

### P8. Questions en langage naturel (R19)

- Index : `build_analytics_db.py` écrit une table virtuelle FTS5 `speech_paragraphs_fts(sid, paragraph)` sur les interventions découpées en paragraphes. FTS5 est disponible dans le SQLite de Node 22 (vérifié le 1er décembre 2026 avec `node:sqlite`).
- Serveur : `server/src/ask.ts`. Le modèle ne rédige pas : il choisit un gabarit de requête dans une liste blanche et ses paramètres (termes FTS, député, groupe, thème, période). Le serveur exécute la requête en lecture seule et renvoie résultats et extraits cités, jamais une phrase générée (charte, règle 10). Cache par question normalisée.
- Garde-fous dans `server/src/store.ts` : table `ask_usage (user_id, month, questions)` pour le quota de 5, table `ai_spend (feature, month, usd)` pour la coupure à 20 $. Clé `MISTRAL_API_KEY` dans `config.ts`.
- *Fait quand* : le jeu de 200 questions de test et le taux de réponses exactes sont publiés sur la page Méthode ; chaque réponse affiche sa requête et ses sources. Bêta fermée d'abord ; ouverture après la présidentielle.

### P9. Éclairages sourcés (R17)

Décisions acquises : sélection des affirmations contestées en séance et de celles déjà traitées par un média signataire IFCN ou EFCSN ; panel de médias certifiés JTI plus presse d'information politique et générale ; règle d'exhaustivité (tout ce qui sort du panel est affiché) ; publication sans relecture humaine ; faits sur chaque média liés. Restent ouverts et à trancher dans une spec avant tout plan : la façon de collecter les articles du panel (flux, API, droits de reproduction limités aux liens et citations courtes), la règle d'appariement entre une affirmation et un article, et le compteur par groupe publié sur la page Méthode.
