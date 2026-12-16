# Texte et scrutin, un seul sujet : plan de codage

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Faire du texte la maison et du scrutin une pièce : chaque vote dit sur quoi il porte (objet, article, modification, sigle de l'auteur) sur les deux fiches, le scrutin vit à /texte/<uid>/scrutin/<n>, l'accueil mène aussi au texte.

**Architecture:** Le pipeline Python stocke le dispositif des amendements ; `Analytics` l'expose avec le sigle de l'auteur et les mouvements de crédits ; un bloc d'amendement commun (fiche-parts) sert les deux fiches ; une fonction `votePath` donne l'adresse d'un scrutin partout ; les anciennes adresses redirigent en 301.

**Tech Stack:** Python 3 (stdlib), Node 22 + Hono, SQLite intégré, `node --test`, pytest.

**Spec:** `docs/superpowers/specs/2026-12-16-texte-et-scrutin-un-seul-sujet-design.md`

## Global Constraints

- Sources officielles, chaque chiffre lié à sa source ; même règle pour tous les groupes ; aucun classement.
- Pas de dépendance nouvelle, pas de build ; aucun attribut `style`, aucune couleur en dur (`brand.test.ts`).
- Textes visibles en français, vouvoiement, casse phrase, pas de tiret cadratin.
- Une base construite avant la colonne `dispositif` se lit sans erreur (motif `hasDecidedOn`).
- Toute route nouvelle passe par `server/src/edge-cache.ts`.
- Les deux suites passent : `uv run --extra topics --with pytest pytest -q` et `cd server && npm test`.

## Review Focus

- Vote sur un dossier sans fiche texte rendable : /scrutin/<n> reste servi, jamais de 301 vers une 404 (test tâche 5).
- /texte/<uid>/scrutin/<n> avec un uid qui n'est pas celui du vote : 301 vers la bonne adresse ; scrutin inconnu : 404 (test tâche 5).
- Amendement du gouvernement ou d'une commission : aucun sigle, libellé inchangé (test tâche 3).
- Base sans colonne `dispositif` : fiches rendues sans section « Modification proposée » (test tâche 2).
- Dossier à plusieurs centaines de votes : la fiche texte reste sous 500 Ko non compressés (test tâche 4 sur un dossier de fixture gonflé à 300 votes).

---

### Task 1: Stocker la modification proposée (dispositif)

**Files:**
- Modify: `amendments.py`, `build_analytics_db.py`, `analytics_schema.sql`
- Test: `tests/test_amendments.py`, `tests/test_build_analytics_db.py`

**Interfaces:**
- Produces: colonne `amendments.dispositif TEXT NOT NULL DEFAULT ''` : texte brut, paragraphes séparés par `\n`, coupé à 1 500 caractères par `cut`.

- [ ] **Step 1:** Test `test_dispositif_is_plain_text_paragraphs` : un amendement JSON dont `corps.contenuAuteur.dispositif` vaut `"<p>Après le mot : « travail », insérer les mots : « notamment ».</p><p>Second.</p>"` donne `dispositif == "Après le mot : « travail », insérer les mots : « notamment ».\nSecond."` ; nil donne `""`.
- [ ] **Step 2:** Lancer `uv run --extra topics --with pytest pytest -q tests/test_amendments.py`. Attendu : échec (`dispositif` inconnu).
- [ ] **Step 3:** Champ `dispositif: str = ""` dans `Amendment` ; fonction `plain_paragraphs(html: str, limit: int = 1500) -> str` dans `amendments.py` (même `ParagraphParser`, paragraphes non vides joints par `\n`, `cut` sur l'ensemble).
- [ ] **Step 4:** Test `test_build_stores_dispositif` dans `tests/test_build_analytics_db.py`, puis colonne dans `analytics_schema.sql` et `add_amendments`.
- [ ] **Step 5:** Les deux fichiers de test passent. Commit « Amendements : stocker la modification proposée ».

### Task 2: Exposer dispositif, sigle et crédits côté serveur

**Files:**
- Modify: `server/src/analytics.ts`, `server/tests/analytics-fixture.ts` (si la fixture crée la table)
- Test: `server/tests/vote-amendment.test.ts`

**Interfaces:**
- Produces: `VoteAmendment = { url; target; summary; status; dispositif: string; party: string; moves: Array<{ programme: string; cp: number }> }`.
  - `party` : groupe de l'auteur (pid de l'amendement) dans `vote_positions` du même scrutin, sinon `amendments.party` ; `""` pour gouvernement et commission.
  - `moves` : lignes de `amendment_programmes` de l'amendement, CP non nul, dans l'ordre publié ; `dispositif` vaut `""` quand `moves` n'est pas vide (le tableau de crédits ne se lit pas en texte).
- Produces: `ReadingVote` gagne `amendment: VoteAmendment | null` et `groups: Array<{ party: string; position: GroupPosition }>` (même calcul que `VotePage.groups`, ordre des partis du bundle appliqué au rendu).
- Produces: `Analytics.hasDispositif` (motif `hasDecidedOn`).

- [ ] **Step 1:** Tests : l'amendement n° 7 de la fixture expose `dispositif` et `party` ; un amendement du gouvernement a `party === ""` ; une base sans colonne `dispositif` (ALTER TABLE DROP COLUMN sur une copie) donne `dispositif === ""` sans erreur ; `dossierPage(...).readings[0].votes` porte `amendment` et `groups`.
- [ ] **Step 2:** `node --experimental-strip-types --disable-warning=ExperimentalWarning --test tests/vote-amendment.test.ts` : échec attendu.
- [ ] **Step 3:** Étendre `amendmentOfVote(vote)` (ajouter `vid` au `Pick`) et la construction de `readings`.
- [ ] **Step 4:** Le test passe ; `npm test` vert. Commit « Fiches : dispositif, sigle et crédits de l'amendement ».

### Task 3: Sigle du groupe après le nom de l'auteur

**Files:**
- Modify: `server/src/fiche-parts.ts`, `server/src/vote-page.ts`, `server/src/text-page.ts`, `server/src/fiche-markdown.ts`
- Test: `server/tests/fiche-parts.test.ts`

**Interfaces:**
- Produces: `withAuthorGroup(label: string, group: string): string` (texte) : `("Amendement n° 4 de M. Tivoli, article premier", "RN")` → `"Amendement n° 4 de M. Tivoli (RN), article premier"` ; groupe vide ou libellé qui ne commence pas par « Amendement » → inchangé. Le HTML entoure le sigle d'un `<abbr title="<nom du groupe>">` via `groupAbbr(party: Party): string`.

- [ ] **Step 1:** Tests de `withAuthorGroup` (les trois cas ci-dessus, plus « Amendement n° 12 (rect.) de Mme X après l'article 3 »).
- [ ] **Step 2:** Échec attendu, puis implémentation : insertion avant la première `, ` qui suit « de ».
- [ ] **Step 3:** Utiliser le sigle dans : titre de la fiche scrutin, liste « Ce qui s'est joué avant », liste des votes de la fiche texte, Markdown. Le libellé du sigle est `partyOf(parties, party).label`.
- [ ] **Step 4:** Tests de page : /scrutin/<n de l'amendement 7> contient `(<abbr title=` ; Markdown contient `(SIGLE)`. `npm test` vert. Commit « Fiches : sigle du groupe de l'auteur ».

### Task 4: Le vote déplié, sur les deux fiches

**Files:**
- Modify: `server/src/fiche-parts.ts` (bloc commun), `server/src/vote-page.ts`, `server/src/text-page.ts`, `server/src/fiche-markdown.ts`, `dashboard/fiches.css` si besoin de classes
- Test: `server/tests/text-page.test.ts`, `server/tests/vote-amendment.test.ts`

**Interfaces:**
- Consumes: `VoteAmendment` (tâche 2), `withAuthorGroup` (tâche 3), `votePath` (tâche 5 : en attendant, `/scrutin/<n>`).
- Produces: `amendmentBody(amendment: VoteAmendment): string` : « Selon son auteur : » + exposé ; `target` (article visé) ; « Modification proposée : » + dispositif en `<blockquote>` (un `<p>` par ligne) ou, si `moves`, une phrase par mouvement « <montant> € de crédits de paiement <ajoutés à|retirés de> <programme> » ; sort ; lien vers l'amendement (nouvel onglet).

- [ ] **Step 1:** Tests : sur /texte/DLR5L17N1, chaque vote est un `<details class="vrow">` fermé ; celui de l'amendement 7 contient « Selon son auteur », « Modification proposée » et un lien « Qui a voté quoi » ; un vote sur l'ensemble n'a ni objet ni modification ; la barre des groupes est présente. Sur la fiche scrutin, la section « Ce que proposait l'amendement » contient « Modification proposée ». Test de poids : fixture copiée avec 300 votes d'amendement sur DLR5L17N1, HTML < 500 000 caractères.
- [ ] **Step 2:** Échec attendu, puis implémentation. Si le test de poids échoue : regrouper par article (`<details>` par article au-delà de 100 votes dans une lecture) et ne pas répéter la barre des groupes, remplacée par la position de chaque groupe en sigles (« Pour : EPR, DEM… »).
- [ ] **Step 3:** Markdown : même contenu en texte. `npm test` vert. Commit « Fiches : chaque vote se déplie et dit sur quoi il porte ».

### Task 5: Adresse /texte/<uid>/scrutin/<n> et redirections

**Files:**
- Modify: `server/src/app.ts`, `server/src/vote-page.ts`, `server/src/text-page.ts`, `server/src/home.ts`, `server/src/crawl.ts`, `server/src/edge-cache.ts`, `server/src/fiche-markdown.ts`, `server/src/deputy-page.ts`, `server/src/agenda-page.ts`
- Test: `server/tests/vote-page.test.ts`, `server/tests/edge-cache.test.ts`, `server/tests/crawl.test.ts` (ou le test du sitemap existant)

**Interfaces:**
- Produces: `Analytics.voteHome(number: number): string | null` : le `dossier_uid` du vote si `hasTextPage(uid)`, sinon `null`.
- Produces: `votePath(number: number, home: string | null): string` → `/texte/<uid encodé>/scrutin/<n>` ou `/scrutin/<n>`. Tous les liens internes vers un scrutin passent par elle.
- Routes : `GET /texte/:uid/scrutin/:n` et `.md` ; `/scrutin/:n(.md)` → 301 vers la maison quand elle existe ; mauvais uid → 301 ; scrutin inconnu → 404.

- [ ] **Step 1:** Tests : /scrutin/101 → 301, `Location: /texte/DLR5L17N1/scrutin/101` ; .md idem ; /scrutin/102 (sans dossier) → 200 ; /texte/AUTRE/scrutin/101 → 301 ; /texte/DLR5L17N1/scrutin/999999 → 404 ; un vote dont le dossier n'a pas de fiche → 200 sur /scrutin. La page /texte/DLR5L17N1/scrutin/101 : canonical, fil « Accueil › Textes de loi › Fin de vie › Scrutin n° 101 », en-tête du texte (titre lié, état en une ligne, nav « Le texte · Les votes (N) · Ce qu'en disent les groupes » vers `#h-clear`, `#h-votes`, `#h-groups` de la fiche texte), en-tête `Cloudflare-CDN-Cache-Control: max-age=86400`. Sitemap des scrutins : nouvelles adresses. Edge-cache : la route est mise en cache.
- [ ] **Step 2:** Échec attendu, puis implémentation. Les tests existants qui demandent /scrutin/101 suivent la nouvelle adresse (mettre à jour leurs URL, pas leurs assertions de contenu).
- [ ] **Step 3:** `npm test` vert. Commit « Fiches : le scrutin devient une pièce du texte ».

### Task 6: Accueil, « Ce que dit le texte »

**Files:**
- Modify: `server/src/home.ts` (et la requête `latestKeyVote` si elle ne rend pas le `dossier_uid`)
- Test: `server/tests/home.test.ts`

- [ ] **Step 1:** Test : le bloc `data-feature="dernier-vote"` contient `<a class="home-btn home-btn-line" href="/texte/<uid>">Ce que dit le texte` et « Qui a voté quoi » pointe vers `votePath` ; sans dossier, seul « Qui a voté quoi ».
- [ ] **Step 2:** Échec attendu, implémentation (classe secondaire existante ou ajoutée dans `dashboard/home.css` sans couleur en dur), test vert, `npm test` vert.
- [ ] **Step 3:** `roadmap.md` : R16, ligne d'état (le 16 décembre 2026 : objet, article visé, modification proposée et sigle de l'auteur sur les deux fiches ; scrutin rangé sous son texte). Commit « Accueil : lien vers la fiche du texte ; roadmap R16 ».

## Après le code

- PR en français, bloc d'accueil modifié : `dernier-vote` (bouton ajouté). Fusion directe quand la CI est verte (D-056).
- Wiki strategie : décision (approche C, choix de la relecture) dans `decisions.md` et `log.md`, PR séparée.
- Les données de `dispositif` arrivent au prochain refresh-data sur main ; d'ici là, les fiches n'affichent pas la modification (comportement de la base ancienne, testé).
