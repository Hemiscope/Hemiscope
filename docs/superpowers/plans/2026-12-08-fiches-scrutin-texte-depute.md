# Fiches scrutin, texte et député·e dans la DA Hemiscope : plan d'implémentation

> **Pour les agents :** sous-skill requis : superpowers:subagent-driven-development (recommandé) ou superpowers:executing-plans pour exécuter ce plan tâche par tâche. Les étapes utilisent des cases à cocher (`- [ ]`).

**But :** remplacer les vues de détail de l'outil `/hemicycle` par trois pages rendues par le serveur, `/scrutin/<numéro>`, `/texte/<uid>` et `/depute/<id>`, fidèles aux maquettes « fiches v2 » validées par le mainteneur le 8 décembre 2026.

**Architecture :** chaque fiche suit le modèle de l'agenda (`server/src/agenda-page.ts`) : un gabarit HTML statique dans `dashboard/` avec un emplacement `<!-- fiche -->`, une vue de données dans `Analytics`, une fonction de rendu pure qui renvoie du HTML, une route dans `app.ts`, un cache Cloudflare d'un jour. Les briques communes (marques de vote, barre de résultat, hémicycle en SVG, mention IA, sources) vivent dans `server/src/fiche-parts.ts`. Le seul JavaScript client (`dashboard/fiches.js`) améliore la page sans être nécessaire à sa lecture : chercher son député·e sur la fiche scrutin, choisir un groupe sur la fiche texte, suivre un·e député·e.

**Tech :** Node 22 (pas d'Astro : voir le volet SEO et IA), Hono, `node:sqlite`, TypeScript exécuté par `--experimental-strip-types`, tests `node:test` ; HTML, CSS et JS sans build.

**Spec :** maquettes `design/maquettes/fiches-v2/` du dépôt privé `Hemiscope/strategie` (PR strategie #4 : `scrutin.html`, `texte.html`, `depute.html`, `fiches.css`, `hemi.js`, `tokens.css`) et leurs captures 390 et 1440 px ; `design/DESIGN.md` du même dépôt ; esquisse P3 de `docs/superpowers/plans/2026-12-01-roadmap-index.md` ; `roadmap.md` R1, R6, R8, R14, R16. Le dépôt privé se clone à côté (`../strategie`). **Ne copiez aucun fichier du dépôt privé tel quel dans ce dépôt** : on porte le CSS et le balisage, on ne recopie ni les données d'exemple ni les commentaires de travail.

## Contraintes globales

- Test qui échoue d'abord, puis le code. `cd server && npm test` et `uv run --extra topics --with pytest pytest -q` passent avant chaque PR.
- Les tests lisent seulement `server/fixtures`, `tests/fixtures` et la base construite par `server/tests/analytics-fixture.ts`.
- Aucune dépendance nouvelle. Pas d'étape de build.
- Code, commentaires et identifiants en anglais ; tout ce que lit un visiteur en français, vouvoiement, écriture inclusive au point médian, titres en casse phrase, pas d'emoji. Nom « Hemiscope » sans accent.
- Aucune couleur en dur hors `dashboard/tokens.css` : `fiches.css` ne lit que des variables (le test de `brand.test.ts` s'étend à ce fichier).
- Couleurs de vote (D-015) : pour = disque plein Surligneur, contre = disque Nuit barré, abstention = demi-disque hachuré, n'a pas voté = anneau, siège vacant = petit point. Toujours doublées d'une étiquette texte. Couleur de groupe seulement en petite pastille. Pages de vote en thème Glace.
- Seuil de majorité = moitié des suffrages exprimés, plus un (`Math.floor(exprimés / 2) + 1`). Les abstentions ne comptent pas.
- Un seul surligneur `.hl` par écran, sur 2 à 5 mots, sur une seule ligne (`white-space: nowrap`). Jamais sur un camp ni sur l'issue d'un vote ; l'issue (« Adopté », « Rejeté ») en style neutre.
- Mêmes règles pour chaque député·e et chaque groupe ; pas de classement « meilleur / pire » ; chaque chiffre renvoie à sa source officielle.
- Mention IA (décision du mainteneur, 8 décembre 2026), mot pour mot : « Écrit par une IA à partir des débats, non relu. Chaque phrase cite sa source. Généré le <date>. » suivi du lien « Notre méthode » vers `/methode`. Elle ne nomme jamais le modèle.
- Fiches texte et scrutin hors quota (décision 1 de `roadmap.md`, D-003). Fiche député·e hors quota elle aussi (décision du mainteneur, 8 décembre 2026) : elle ne montre que des données publiques ; le quota reste sur les analyses de l'outil `/hemicycle`.
- La page d'accueil ne montre que des fonctions en ligne ; toute PR qui ajoute ou change un bloc d'accueil le dit dans sa description (`data-feature`).
- Une route nouvelle n'est cachée par Cloudflare que si `edge-cache.ts` l'autorise : jamais une réponse qui dépend du visiteur.
- Cache des fiches (mainteneur, 9 décembre 2026), en trois couches : (1) Cloudflare garde chaque fiche HTML, `.md`, le plan de site et `robots.txt` un jour (`edgeMaxAge`), et la purge complète déjà lancée après chaque redéploiement de `refresh-data` (`schedulePurge` dans `edge-cache.ts`) remet tout à jour, puisque les données ne changent qu'à ce moment-là ; (2) côté serveur, chaque vue (`votePage`, `dossier`, `deputyPage`, `indexableFiches`) passe par `Analytics.cached()`, qui vit autant que la base chargée : un robot qui parcourt le site après une purge ne recalcule pas deux fois la même fiche ; (3) la partie personnelle n'est jamais dans le HTML caché : bouton « Suivre », état de connexion et quota se lisent dans le navigateur par `/api/follows` et `/api/quota`, routes jamais cachées. Une réponse qui pose un cookie n'est jamais cachée (`edgeCacheValue`).
- Les descriptions IA de textes respectent `config.showUnreviewedTexts` exactement comme `/api/texts`.
- Référencement et lecture par les IA (volet du 9 décembre 2026, ci-dessous) : tout le contenu d'une fiche est dans le HTML servi, jamais derrière du JavaScript ; un seul `h1`, aucun saut de niveau de titre, chaque section a un `h2` ; dates en `<time datetime="AAAA-MM-JJ">` ; fil d'Ariane en `<nav aria-label="Fil d'Ariane">` ; `link rel="canonical"`, `meta description` et JSON-LD sur chaque fiche ; `meta robots` selon la règle d'indexation.
- Règle d'indexation (mainteneur, 9 décembre 2026) : une fiche est indexée si elle apporte ce que la source officielle n'offre pas sous cette forme, c'est-à-dire des données agrégées par Hemiscope (votes par groupe et par député·e, historique, écarts au groupe, lien entre un texte, ses débats et ses scrutins) et, quand il existe, un contexte écrit par IA. Une fiche qui recopie la source passe en `noindex, follow` et reste hors du plan de site. Concrètement : fiche député·e indexée si elle a au moins un vote public ou une prise de parole (646 aujourd'hui) ; fiche texte indexée si le texte a été débattu en séance, voté, ou a une description IA visible (317 sur 3 461 aujourd'hui) ; fiche scrutin indexée pour un vote sur l'ensemble, une motion ou un scrutin clé, qui porte le contexte du texte (environ 300 sur 10 271). Un scrutin d'amendement seul reprend la page de l'Assemblée et reste en `noindex`. Une fiche texte qui n'a que ses étapes et ses auteur·rices recopie le dossier officiel et reste en `noindex`. Le drapeau `indexable` est recalculé à chaque rendu depuis les données : une fiche bascule d'elle-même en index quand le lot nocturne lui écrit une description ou qu'un vote arrive, et le plan de site suit au déploiement suivant.

## Points de vigilance

Cinq cas que les maquettes ne montrent pas et qui casseront la page d'un visiteur s'ils ne sont pas testés. Chacun a son test dans la tâche indiquée.

1. **Texte sans description IA, sans vote ou sans ligne dans `texts`** (3 461 dossiers, 307 textes débattus, 19 descriptions) : la fiche texte s'affiche quand même, sans les sections vides et sans titre orphelin (tâche 6, `renders a dossier with no debate, no vote and no description`).
2. **Scrutin qui ne porte sur aucun texte connu** (motion de censure, scrutin hors dossier) : pas de lien « Voir la fiche du texte », pas de section « Ce qui s'est joué avant », pas de « Ce vote, et après ? » (tâche 4, `renders a vote that belongs to no dossier`).
3. **Député·e sans numéro de siège, ancien·ne député·e, membre du Gouvernement** : le siège manquant va en fin de son groupe ; un mandat terminé affiche « Ancien·ne député·e » et pas de place en Surligneur ; un identifiant `GOUV` répond 404 (tâche 8).
4. **Identifiant d'URL invalide ou inconnu** (`/scrutin/0`, `/scrutin/9999999`, `/texte/<script>`, `/depute/inconnu`) : 404 avec la page « introuvable » du site, jamais une erreur 500, jamais une valeur de l'URL réécrite sans échappement (tâches 4, 6, 8).
5. **Égalité ou absence de majorité dans un groupe** : la position du groupe est vide, affichée « Partagé », jamais attribuée à un camp (tâche 3, `groups with a tie get no position`).

## Volet SEO et IA (ajouté le 9 décembre 2026)

Demande du mainteneur : vérifier que la plateforme est prête pour les moteurs et pour les IA avant de coder. État constaté sur `main` le 9 décembre 2026, puis verdicts.

**État du site.** Pas de `robots.txt`, pas de `sitemap.xml`, pas de `llms.txt`, aucun JSON-LD. L'outil `/hemicycle` est vide sans JavaScript (`<main class="app-shell">` rempli par `app.js`) : un robot n'y lit que les balises OG de `share.ts`. L'accueil, l'agenda, la méthode et les pages fixes sont rendus par le serveur et lisibles. Cloudflare (offre gratuite) ne bloque aucun robot d'IA sur la zone (`ai_bots_protection`, `ai_search`, `ai_training` : `disabled` ; `robots.txt` non géré). La conversion Markdown de Cloudflare n'existe pas sur l'offre gratuite (`content_converter` non modifiable).

**Verdicts.**

| Sujet | Verdict | Pourquoi |
| --- | --- | --- |
| Rendu serveur, zéro contenu derrière du JS | **Impact fort, fait par ce plan** | Les fiches sont rendues par le serveur. C'est le gain principal : aujourd'hui aucune page de détail n'est lisible par un robot. |
| `sitemap.xml` et `robots.txt` | **Impact fort, tâche 10** | Sans plan de site, Google découvre mal 1 300 pages profondes. Coût : une heure. |
| Règle d'indexation (valeur ajoutée indexée, copie de la source en `noindex`) | **Impact fort, tâches 3, 5, 7, 10** | 3 144 dossiers sans débat ni vote et 10 000 scrutins d'amendement presque identiques recopient les pages de l'Assemblée. Indexés, ils feraient du site un réservoir de pages minces, et Google juge la qualité au niveau du site entier (politique « scaled content abuse »). Une synthèse IA seule ne suffit pas non plus : c'est l'agrégat de données qui fait la page, l'IA l'enrichit. |
| Sémantique HTML et `canonical` | **Impact moyen, tâches 2 et 10** | Aide moteurs, IA et lecteurs d'écran ; les liens partagés `/hemicycle?depute=…` désignent la fiche comme `canonical`. |
| JSON-LD (`BreadcrumbList`, `Legislation`, `Person`) | **Impact moyen, tâches 4, 6, 8** | Fil d'Ariane enrichi dans Google, entités claires pour les IA. Aucun résultat enrichi dédié aux lois : ne pas en attendre plus. |
| Pages `.md` | **Gain faible, tâche 11, en dernier** | Un agent lit très bien du HTML propre ; le Markdown économise des jetons. Pas de négociation sur `Accept` : Cloudflare gratuit ne tient pas compte de `Vary: Accept` et servirait le Markdown à un navigateur. Donc des URL distinctes `.md`. |
| `llms.txt` | **Gadget, mais coûte dix minutes, tâche 10** | Aucun grand moteur ni assistant ne documente sa lecture ; Google dit qu'aucun fichier spécial n'est nécessaire. Gardé comme sommaire pour les agents. |
| WebMCP | **Gadget aujourd'hui, pas dans ce plan** | Brouillon de groupe communautaire W3C, essai d'origine dans Chrome seulement, aucun assistant ne l'utilise. Le vrai levier IA reste le connecteur MCP de R25 (D-027). |
| Astro | **Non** | Le serveur rend déjà le HTML : Astro n'ajoute rien au référencement. Il imposerait une étape de build (interdite par `AGENTS.md`), la réécriture de l'accueil et de l'agenda, et une génération statique de 14 000 pages à chaque rafraîchissement des données, ou un mode serveur qui refait ce que fait Hono. |

**Le volume.** Il dope le référencement seulement s'il apporte des faits que personne d'autre n'assemble : vote de chaque député·e, parcours d'un texte, citations sourcées. Environ 1 300 pages indexées et solides valent mieux que 14 000 pages dont 90 % se ressemblent. Ce nombre monte avec le lot nocturne des descriptions IA (19 dossiers décrits aujourd'hui) : chaque texte décrit, débattu ou voté entre seul dans l'index, sans réglage. Les sections écrites par IA restent minoritaires sur chaque page, sourcées et signalées ; le cœur de chaque fiche est de la donnée officielle. Requêtes visées : nom d'un·e député·e plus « vote », titre d'un texte, « scrutin n° ».

Sources : Google, « AI features and your website » (aucun fichier spécial requis) ; Cloudflare, « Markdown for Agents » (offres payantes, `Vary: Accept`) ; brouillon WebMCP du W3C Web Machine Learning CG (4 décembre 2026) ; Google, règles anti-spam « scaled content abuse ».

---

### Tâche 1 : socle visuel des fiches

**Fichiers :**
- Modifier : `dashboard/tokens.css` (ajout du sélecteur `[data-theme="glace"]` sur le bloc `:root` des couleurs de marque et sur le bloc « Site additions »)
- Créer : `dashboard/fiches.css`
- Modifier : `server/src/app.ts` (`STATIC_FILES` : `/fiches.css`), `server/src/edge-cache.ts` (`LONG_LIVED` : `/fiches.css`)
- Test : `server/tests/brand.test.ts`

**Interfaces :**
- Produit : classes CSS utilisées par les tâches 2 à 8, portées de `fiches.css` et de la partie fiches de `hemiscope.css` des maquettes : `.fhero`, `.fhero--nuit`, `.fsec`, `.fsec--band`, `.fsec__head` (colonne gauche collante sur bureau, `position: sticky; top: var(--sticky-top)` au-delà de 960 px, statique en dessous), `.result`, `.rbar` (contour en calque unique posé par-dessus les segments, segments séparés par un filet, sans contour propre : correction du 8 décembre), `.hemi`, `.vote-mark`, `.gpanel`, `.navette`, `.qa`, `.ai-note`, `.sources`, `.authors`, `.grp` (pastille de groupe, couleur passée par `--g`).
- Un thème Glace explicite (`data-theme="glace"`) permet de poser un panneau clair dans une section Nuit.

- [ ] **Étape 1 : écrire le test qui échoue.** Dans `brand.test.ts`, faire porter le test « every color of the site stylesheet comes from the Hemiscope tokens » sur `["styles.css", "fiches.css"]` ; ajouter `"/fiches.css": "text/css; charset=utf-8"` aux types attendus du test des fichiers servis et vérifier `edgeMaxAge("/fiches.css", new URLSearchParams()) === 86400`. Ajouter un test `the glace theme can be set explicitly` : `tokens.css` contient `[data-theme="glace"]`.
- [ ] **Étape 2 : lancer `cd server && node --test tests/brand.test.ts`.** Attendu : échec (fichier absent).
- [ ] **Étape 3 : écrire `dashboard/fiches.css`** en portant les règles des maquettes, couleurs remplacées par les variables de `tokens.css`, images vers `/assets/*.webp` déjà servies (`lune.webp`, `vague.webp`, `bulle.webp`, `exclamation.svg`, `exclamation-nuit.svg`, `grain.svg`). Mobile d'abord, point de rupture 960 px. Servir le fichier et le cacher.
- [ ] **Étape 4 : relancer le test.** Attendu : PASS.
- [ ] **Étape 5 : commit** `git commit -m "Fiches : feuille de style et thème Glace explicite"`.

### Tâche 2 : briques de rendu communes

**Fichiers :**
- Créer : `server/src/fiche-parts.ts`
- Test : `server/tests/fiche-parts.test.ts`

**Interfaces :**
- Consomme : `escapeHtml` de `server/src/mailer.ts`, `percentText` de `server/src/percent.ts`.
- Produit :
  - `type VotePosition = "pour" | "contre" | "abstention" | "nv" | "vac"`
  - `type VoteCounts = { pour: number; contre: number; abstention: number; nonVotants: number; exprimes: number }`
  - `voteMark(position: VotePosition, label?: string): string` : `<svg class="vote-mark vote-<position>" role="img" aria-label="…"><use href="#v-<position>"/></svg>` ; libellés « Pour », « Contre », « Abstention », « N'a pas voté », « Siège vacant ».
  - `voteSprite(): string` : le `<svg>` de symboles (`#v-pour`, `#v-contre`, `#v-abstention`, `#v-nv`, `#v-vac`, `#v-seat`, motif `#hatch`) porté de `hemi.js`, à poser une fois par page.
  - `majorityThreshold(exprimes: number): number`
  - `resultBar(counts: VoteCounts): string` : barre `.rbar` à trois segments proportionnels aux voix, avec le repère du seuil et le texte « seuil : N ».
  - `type Seat = { position: VotePosition | "seat"; party: string; title: string; highlight?: boolean }`
  - `hemicycleSvg(seats: Seat[], options?: { rows?: number; label: string }): string` : SVG en rangées concentriques, même géométrie que `drawHemicycle` de `hemi.js` (12 rangées, `r0 = 0.36`, `viewBox="-1.04 -1.04 2.08 1.08"`), places attribuées dans l'ordre du tableau reçu, de gauche à droite ; `role="img"` et `aria-label` = `options.label` ; chaque siège porte un `<title>`.
  - `highlightTail(title: string): string` : échappe le titre et entoure de `<span class="hl">` ses deux derniers mots quand il en a au moins quatre, sinon ne surligne rien.
  - `frenchDate(day: string, options?: { weekday?: boolean; short?: boolean }): string` : `"2026-12-01"` → « 1er décembre 2026 », avec `weekday` « mardi 1er décembre 2026 », avec `short` « 1er déc. 2026 ».
  - `voteLabel(title: string): string` : intitulé court d'un scrutin (cas ci-dessous).
  - `aiNotice(generatedOn: string): string` : la mention IA mot pour mot (Contraintes globales), pour « Ce que prévoit le texte ».
  - `aiQuotesNotice(): string` : « Citations choisies par une IA dans le compte rendu, non relues. Les sigles et le vote du groupe viennent de l'Assemblée. » et le lien « Notre méthode », pour « Ce que chaque groupe en a dit » et « La question qui a partagé l'hémicycle ».
  - Les types `VotePosition` et `VoteCounts` sont déclarés ici et importés par `analytics.ts` avec `import type`.
  - `sourcesSection(lines: string[], reportSubject: string): string` : section « Sources » terminée par « Une erreur ? Signalez-la, nous corrigeons et datons chaque correction. », où « Signalez-la » est un `<button data-report-subject="<reportSubject>">` (sujets admis par `parseReport` : `scrutin:<n>`, `textes:<uid>`, `depute:<id>`). `fiches.js` `initReport(button)` ouvre un petit formulaire (message, e-mail facultatif, champ piège `website`) qui poste sur `POST /api/reports` avec `page: ""`.
  - `pageHead(meta: { title: string; description: string; canonical: string; index: boolean; jsonLd: object[]; markdown?: string }): string` : balises à insérer dans `<head>` : `<title>`, `meta description`, `link rel="canonical"` (adresse absolue sur `config.baseURL`, comme `share.ts`), `meta robots` (`index, follow` ou `noindex, follow`), OG de base, un `<script type="application/ld+json">` par objet (JSON échappé : `<` devient `\u003c`), et `link rel="alternate" type="text/markdown"` si `markdown` est donné.
  - `breadcrumbLd(items: Array<[string, string]>): object` : `BreadcrumbList` schema.org à partir de paires (libellé, chemin).
  - `notFoundPage(): string` : contenu de `<main>` pour une fiche introuvable (« Cette fiche n'existe pas », lien vers l'accueil et vers `/hemicycle`), servi avec le statut 404 dans le gabarit de la fiche, sans cache.

- [ ] **Étape 1 : écrire les tests qui échouent.**

```ts
test("the majority threshold is half the votes cast plus one", () => {
  assert.equal(majorityThreshold(203), 102);
  assert.equal(majorityThreshold(204), 103);
  assert.equal(majorityThreshold(0), 1);
});

test("short labels of the official vote titles", () => {
  const tail = " de la proposition de loi visant à reconnaître les victimes (deuxième lecture).";
  assert.equal(voteLabel(`l'amendement n° 4 du Gouvernement à l'article premier${tail}`), "Amendement n° 4 du Gouvernement, article premier");
  assert.equal(voteLabel(`l'amendement n° 4 (rect.) de Mme Reid Arbelot à l'article premier${tail}`), "Amendement n° 4 (rect.) de Mme Reid Arbelot, article premier");
  assert.equal(voteLabel(`l'amendement n° 2 de M. Laisney après l'article 6 bis${tail}`), "Amendement n° 2 de M. Laisney, après l'article 6 bis");
  assert.equal(voteLabel(`l'article 4${tail}`), "Article 4");
  assert.equal(voteLabel(`l'ensemble${tail}`), "Ensemble du texte");
  // Anything else keeps the official wording, capitalised, without the final period.
  assert.equal(voteLabel("la motion de censure déposée par M. X."), "La motion de censure déposée par M. X");
});

test("dates in French", () => {
  assert.equal(frenchDate("2026-12-01"), "1er décembre 2026");
  assert.equal(frenchDate("2026-12-01", { weekday: true }), "mardi 1er décembre 2026");
  assert.equal(frenchDate("2026-01-29", { short: true }), "29 janv. 2026");
});

test("the title highlight covers the last two words, escaped", () => {
  assert.equal(highlightTail("Indemniser les victimes des essais <nucléaires>"),
    'Indemniser les victimes des <span class="hl">essais &lt;nucléaires&gt;</span>');
  assert.equal(highlightTail("Budget 2027"), "Budget 2027");
});

test("the AI notice never names a model", () => {
  const html = aiNotice("2026-12-02");
  assert.match(html, /Écrit par une IA à partir des débats, non relu\. Chaque phrase cite sa source\. Généré le 2 décembre 2026\./);
  assert.match(html, /href="\/methode"/);
  assert.doesNotMatch(html, /DeepSeek|Mistral|OpenRouter|modèle/i);
});

test("the hemicycle draws one labelled mark per seat, in the order given", () => {
  const seats = [
    { position: "pour", party: "GDR", title: "A, GDR, pour" },
    { position: "contre", party: "RN", title: "B, RN, contre" },
    { position: "nv", party: "RN", title: "C, RN, n'a pas voté" },
  ] as const;
  const svg = hemicycleSvg([...seats], { label: "Résultat du scrutin" });
  assert.equal((svg.match(/<use /g) || []).length, 3);
  assert.match(svg, /role="img" aria-label="Résultat du scrutin"/);
  assert.ok(svg.indexOf("#v-pour") < svg.indexOf("#v-contre"));
  assert.match(svg, /<title>A, GDR, pour<\/title>/);
});

test("the report button carries a subject the report API accepts", () => {
  assert.match(sourcesSection(["x"], "scrutin:10227"), /data-report-subject="scrutin:10227"/);
});

test("the page head carries canonical, robots and escaped JSON-LD", () => {
  const head = pageHead({ title: "T", description: "D", canonical: "https://hemiscope.fr/texte/DL1", index: false,
    jsonLd: [{ "@type": "Thing", name: "</script><x>" }] });
  assert.match(head, /<link rel="canonical" href="https:\/\/hemiscope\.fr\/texte\/DL1" \/>/);
  assert.match(head, /<meta name="robots" content="noindex, follow" \/>/);
  assert.doesNotMatch(head, /<\/script><x>/);
});

test("the result bar marks the threshold and sizes the segments by votes", () => {
  const html = resultBar({ pour: 203, contre: 0, abstention: 99, nonVotants: 272, exprimes: 203 });
  assert.match(html, /seuil : 102/);
  assert.doesNotMatch(html, /#[0-9a-f]{3,6}\b/i);
});
```

- [ ] **Étape 2 : lancer `cd server && node --test tests/fiche-parts.test.ts`.** Attendu : échec (module absent).
- [ ] **Étape 2 bis : ajouter à `server/tests/helpers.ts`** `assertSemantic(html: string): void`, réutilisé par les tâches 4, 6 et 8 : exactement un `<h1`, aucun saut de niveau (un `h3` suit un `h2`), un `<nav aria-label="Fil d'Ariane">`, chaque `<time` a un `datetime="\d{4}-\d{2}-\d{2}"`, le texte du `<main>` sans ses `<script>` dépasse 500 caractères (le contenu est dans le HTML).
- [ ] **Étape 3 : implémenter `server/src/fiche-parts.ts`** selon les signatures ci-dessus. `voteLabel` : une expression par cas testé, sur les apostrophes droite et typographique ; on retire la queue « de la proposition de loi… (…lecture). » ou « du projet de loi… ».
- [ ] **Étape 4 : relancer.** Attendu : PASS.
- [ ] **Étape 5 : commit** `"Fiches : briques de rendu communes (marques de vote, hémicycle, seuil, mention IA)"`.

### Tâche 3 : données de la fiche scrutin

**Fichiers :**
- Modifier : `server/src/analytics.ts` (méthode publique `votePage`, types exportés)
- Modifier : `server/tests/analytics-fixture.ts` (le dossier `DLR5L17N1` reçoit une ligne `dossiers`, ses `dossier_steps` AN1 et SN1 et AN2 avec des dates, un auteur et deux cosignataires dans `dossier_authors`, des `politician_seats` pour les ALICES et BOB, un deuxième vote du même jour lié au texte dans `text_votes`, un vote sans dossier)
- Test : `server/tests/analytics.test.ts`

**Interfaces :**
- Consomme : `voteSummary`, `groupPosition`, `groupsOf` (privés, déjà dans `Analytics`).
- Produit :

```ts
export type VotePage = {
  number: number; date: string; title: string; label: string; adopted: boolean; type: string;
  url: string;                                  // scrutin sur assemblee-nationale.fr (voteUrl)
  themes: Array<{ id: string; label: string }>;
  counts: VoteCounts;                           // de fiche-parts.ts ; nonVotants = sièges pourvus − votants
  threshold: number;
  groups: Array<{ party: string; pour: number; contre: number; abstention: number; nonVotants: number; position: "pour" | "contre" | "abstention" | "" }>;
  seats: Array<{ id: string; name: string; party: string; seat: number | null; position: VotePosition }>;
  dossier: { uid: string; title: string; reading: string } | null;
  sameDay: Array<{ number: number; label: string; adopted: boolean; pour: number; contre: number; abstention: number }>;
  dossierUrl: string | null;
  indexable: boolean;                           // vote sur l'ensemble, motion (MOC) ou scrutin clé (is_key)
};
votePage(number: number): VotePage | null
```

  - `groups` dans l'ordre `partyOrder` du bundle, puis « NI » ; `position` = `groupPosition` (vide en cas d'égalité).
  - `seats` : les 577 député·es en mandat le jour du vote ; groupe = celui du jour du vote (`vote_positions.party`), sinon le groupe actuel ; ordre = ordre des groupes, puis siège officiel décroissant, puis nom (même règle que `chamberLayout` de `app.js`) ; sans siège en fin de groupe.
  - `dossier.reading` : libellé de la lecture tiré du préfixe de l'étape `*-DEBATS-SEANCE` du même jour (`AN1` « Première lecture », `AN2` et `AN21` « Deuxième lecture », `ANNLEC` « Nouvelle lecture », `ANLDEF` « Lecture définitive », `ANLUNI` « Lecture unique »), vide sinon.
  - `sameDay` : les autres scrutins du même dossier le même jour, par numéro croissant.

- [ ] **Étape 1 : tests qui échouent**, dans `analytics.test.ts` : `votePage returns the counts, the threshold and one seat per deputy` (seuil = `Math.floor(exprimés/2)+1`, `seats.length` égal au nombre de député·es de la base hors `GOUV`) ; `votePage lists the other votes of the same dossier that day` ; `groups with a tie get no position` (vote fixture où un groupe a autant de pour que de contre : `position === ""`) ; `votePage returns null for an unknown number` ; `a vote that belongs to no dossier has no dossier and no same-day list`.
- [ ] **Étape 2 : `cd server && node --test tests/analytics.test.ts`.** Attendu : échec sur `votePage is not a function`.
- [ ] **Étape 3 : implémenter `votePage`** et étendre la fixture. Les tests existants qui comptent des lignes de la fixture doivent rester verts : ajouter, ne rien modifier.
- [ ] **Étape 4 : relancer toute la suite serveur** (la fixture est partagée). Attendu : PASS, sauf le test « launch carousel » qui échoue déjà hors production.
- [ ] **Étape 5 : commit** `"Fiche scrutin : vue de données"`.

### Tâche 4 : page scrutin `/scrutin/<numéro>`

**Fichiers :**
- Créer : `dashboard/scrutin.html` (gabarit : `<head>` comme `agenda.html`, `<title>` et description remplacés par un emplacement `<!-- head -->`, plus `fiches.css` et `fiches.js` en `defer`, `<!-- site-header -->`, `<main id="contenu">` avec `<!-- fiche -->`, `<!-- site-footer -->`)
- Créer : `server/src/vote-page.ts`, `dashboard/fiches.js`
- Modifier : `server/src/app.ts` (route, `STATIC_FILES` pour `/fiches.js`), `server/src/edge-cache.ts`, `server/src/site-chrome.ts`
- Test : `server/tests/vote-page.test.ts`

**Interfaces :**
- Consomme : `Analytics.votePage` (tâche 3), `fiche-parts.ts` (tâche 2), bundle (`parties` : sigle, nom, couleur).
- Produit :
  - `renderVotePage(page: VotePage, bundle: DashboardBundle | null): string` : le contenu de `<main>`, sections dans l'ordre de la maquette : en-tête Glace (fil d'Ariane « Accueil › Votes › Scrutin n° N », sur-titre type de vote et thème, `h1` = titre du dossier sinon `label`, passé par `highlightTail`, phrase de résultat, issue neutre, date avec jour, hémicycle et légende) ; « Le résultat en dix secondes » (`resultBar`, phrase du seuil, phrase des non-votant·es) ; « Le vote de chaque groupe » ; « Ce qui s'est joué avant ce vote » (5 premiers de `sameDay`, lien « Voir les N votes » vers la fiche texte) ; « Et votre député·e, qu'a-t-il ou elle voté ? » ; « Ce vote, et après ? » seulement pour un vote sur l'ensemble d'un dossier ; « Sources ».
  - `withVotePage(html: string, page: VotePage | null, bundle): string` : remplace `<!-- fiche -->` et `<!-- head -->` par `pageHead` : titre « Qui a voté quoi au scrutin n° N · Hemiscope » (même titre que `pageTitle()` de `app.js`), description = la phrase de résultat, `index = page.indexable`, JSON-LD = `breadcrumbLd` plus un `WebPage` dont `about` est le dossier (`Legislation`, `url` = `/texte/<uid>`) quand il existe, `og:image` = `/og/accueil.png`.
  - Route `GET /scrutin/:number{[0-9]{1,6}}` ; 404 avec `notFoundPage()` sinon. `SitePage` du gabarit : `"votes"`.
  - `edgeMaxAge` : `/^\/scrutin\/[0-9]{1,6}$/` → un jour.
  - `fiches.js` : `initDeputyLookup(root: HTMLElement)` lit le JSON embarqué `<script type="application/json" id="vote-positions">` (`[{id, name, party, place, position}]`) et `/api/communes` (déjà servi), filtre par nom ou commune à chaque frappe, affiche au plus 8 lignes avec `voteMark` côté client (même sprite). Sans JavaScript, la section affiche un lien vers `/hemicycle?onglet=votes&scrutin=N`.
  - « Ce vote, et après ? » : trois questions fixes, choisies par l'état du dossier (texte de la maquette ; « Pourquoi une deuxième lecture ? » seulement si la lecture est la deuxième ; dernière réponse « promulgué » si `dossiers.promulgated` est rempli).

- [ ] **Étape 1 : tests qui échouent** (`vote-page.test.ts`, avec `startTestApp`) : `serves the vote page with its counts, threshold and hemicycle` (statut 200, `<h1`, `seuil : `, autant de `<use ` dans `.hemi` que de député·es, `Cloudflare-CDN-Cache-Control: max-age=86400`) ; `renders a vote that belongs to no dossier` (aucun `Voir la fiche du texte`, aucun `Ce vote, et après`) ; `answers 404 for an unknown or malformed number` (`/scrutin/0`, `/scrutin/9999999`, `/scrutin/abc`) ; `one highlight per page` (`(html.match(/class="hl"/g) || []).length === 1`) ; `the result names no winner in colour` (l'issue porte la classe neutre `.outcome`, pas `.hl`) ; `the vote positions are embedded for the lookup and escaped` (un nom de la fixture avec `<` ressort échappé dans le JSON : `\u003c`) ; `the vote page passes assertSemantic` ; `only final, motion and key votes are indexable` (vote d'amendement de la fixture : `noindex, follow`).
- [ ] **Étape 2 : lancer le test.** Attendu : échec (404 sur la route).
- [ ] **Étape 3 : implémenter** gabarit, `vote-page.ts`, route, cache, `fiches.js`. Le JSON embarqué s'échappe avec `JSON.stringify(...).replace(/</g, "\\u003c")`.
- [ ] **Étape 4 : relancer.** Attendu : PASS.
- [ ] **Étape 5 : vérifier le rendu.** Lancer le site sur la sauvegarde de données (`analysis_outputs/` décompressé, voir README « Serve Dashboard »), capturer `/scrutin/10227` à 390 et 1440 px avec Playwright, comparer aux captures de la maquette. Écarts admis : titre et textes tirés des données réelles. Écart à corriger : tout le reste.
- [ ] **Étape 6 : commit** `"Fiche scrutin : page /scrutin/<numéro>"`.

### Tâche 5 : données de la fiche texte

**Fichiers :**
- Modifier : `server/src/analytics.ts` (méthode `dossier`, types exportés)
- Modifier : `server/tests/analytics-fixture.ts` (une description `text_descriptions` pour le texte 1 avec `provides`, `questions`, `groups` au format de `describe_texts.py` v2 et `review = "pending"` ; un dossier `DLR5L17N2` sans ligne `texts`)
- Test : `server/tests/analytics.test.ts`

**Interfaces :**
- Produit :

```ts
type Quote = { quote: string; author: string; date: string; url: string };
export type DossierStep = { chamber: "AN" | "SN" | "CMP" | "CC"; date: string; end: string; title: string; detail: string; voteNumber: number | null; current: boolean };
export type DossierPage = {
  uid: string; title: string; kind: string; procedure: string; url: string;
  domain: { id: string; label: string } | null;
  status: { label: string; date: string; isLaw: boolean };   // « Adopté par l'Assemblée en deuxième lecture », « Promulgué »…
  figures: { sinceFiled: string; publicVotes: number; speakers: number };
  authors: { main: Array<{ id: string | null; name: string; party: string; seat: string }>; cosigners: number; byGroup: Array<{ party: string; count: number }> };
  steps: DossierStep[];
  next: { title: string; detail: string } | null;              // l'étape « À venir » de la frise
  description: { provides: Array<{ text: string; author: string; role: string; date: string; url: string }>;
                 questions: Array<{ question: string; positions: Array<{ group: string; quote: string; author: string; date: string; url: string }> }>;
                 groups: Array<{ group: string; these: Quote[]; arguments: Quote[]; mesures: Quote[] }>;
                 generatedOn: string } | null;
  indexable: boolean;                                        // débattu (ligne `texts`), au moins un scrutin, ou `description` non nulle
  filedOn: string;                                           // date du dépôt, pour `legislationDate`
  readings: Array<{ label: string; date: string; final: { number: number; adopted: boolean; pour: number; contre: number; abstention: number } | null; votes: Array<{ number: number; label: string; adopted: boolean; pour: number; contre: number; abstention: number }> }>;
};
dossier(uid: string, options: { showUnreviewed: boolean }): DossierPage | null
```

  - Lit `dossiers` d'abord : un dossier sans ligne `texts` a une fiche (sans débats ni votes).
  - `steps` : une étape par phase datée, regroupée comme la maquette : dépôt (`*-DEPOT`), commission (du premier au dernier `*-COM-FOND-REUNION`, `detail` = « N réunions, rapport déposé le … »), séance (`*-DEBATS-SEANCE`, `detail` = résultat du vote sur l'ensemble de ce jour s'il existe), puis CMP, Conseil constitutionnel et promulgation quand `dossiers` les renseigne. Les codes sans date (en-têtes de lecture) sont ignorés. `current` sur la dernière étape datée.
  - `readings` groupés par la lecture du jour de séance (même table de libellés que la tâche 3), du plus récent au plus ancien.
  - `description` : `null` si la description n'est pas visible selon `showUnreviewed` (même règle que `texts()`).
  - `authors.main` : rôle `author` ; `byGroup` : cosignataires comptés par groupe, décroissant.

- [ ] **Étape 1 : tests qui échouent** : `dossier builds the shuttle between the two chambers` (ordre AN, SN, AN ; dernière étape `current`) ; `dossier hides an unreviewed description when asked` (`showUnreviewed: false` → `description === null`) ; `dossier groups votes by reading, newest first` ; `dossier exists without a debated text` (`DLR5L17N2` : `readings` vide, `description` null) ; `dossier returns null for an unknown uid`.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter `dossier`.**
- [ ] **Étape 4 : relancer la suite serveur.** Attendu : PASS.
- [ ] **Étape 5 : commit** `"Fiche texte : vue de données (parcours, lectures, description)"`.

### Tâche 6 : page texte `/texte/<uid>`

**Fichiers :**
- Créer : `dashboard/texte.html`, `server/src/text-page.ts`
- Modifier : `server/src/app.ts`, `server/src/edge-cache.ts`, `dashboard/fiches.js`
- Test : `server/tests/text-page.test.ts`

**Interfaces :**
- Consomme : `Analytics.dossier` (tâche 5), `fiche-parts.ts`, bundle.
- Produit :
  - `renderTextPage(page: DossierPage, bundle): string`, sections dans l'ordre validé : en-tête Nuit (fil d'Ariane « Accueil › Textes de loi › <titre> », type et thème, `h1` par `highlightTail`, chapô = première phrase de `provides` si la description existe, sinon rien, encart « Où en est-il », trois chiffres) ; « Qui l'a déposé » juste après l'en-tête ; « Son parcours, de l'Assemblée au Sénat » (frise en navette : colonnes Assemblée et Sénat, zigzag SVG, étape en cours avec la marge intérieure du dernier état de la maquette, étape « À venir ») ; « Ce que prévoit le texte » (`aiNotice`, une carte par mesure avec sa source citée et son lien vers le compte rendu) ; « Les votes sur ce texte » (vote sur l'ensemble de la dernière lecture avec `resultBar` et lien vers `/scrutin/N`, puis une liste repliable `<details>` par lecture) ; « Ce que chaque groupe en a dit » (section Nuit : hémicycle par secteurs de groupes, rangée de sigles en boutons, panneau `data-theme="glace"` avec position = grande citation, arguments en cartes blanches, demandes en carte Lavande, vote du groupe dans l'en-tête du panneau) ; « La question qui a partagé l'hémicycle » ; « Sources ». Les sections dont la donnée manque ne sont pas rendues.
  - Sans JavaScript, « Ce que chaque groupe en a dit » montre tous les panneaux à la suite ; `fiches.js` `initGroupPicker(root: HTMLElement)` n'en garde qu'un visible, relie secteurs et sigles (`aria-pressed`), flèches gauche et droite du clavier, défilement horizontal des sigles sous 960 px.
  - `withTextPage(html, page, bundle)` : `pageHead` avec `<title>` « <titre> · Hemiscope », description = chapô ou « Le parcours, les votes et les débats de ce texte à l'Assemblée nationale. », `index = page.indexable`, JSON-LD = `breadcrumbLd` plus `Legislation` (`name`, `legislationIdentifier` = uid, `legislationDate` = `filedOn`, `legislationType` = `kind`, `legislationPassedBy` = Assemblée nationale quand le texte est adopté, `sameAs` = `url` du dossier officiel), OG comme la tâche 4.
  - Route `GET /texte/:uid{DL[A-Z0-9]{2,30}}` ; `edgeMaxAge` : `/^\/texte\/DL[A-Z0-9]{2,30}$/` → un jour.

- [ ] **Étape 1 : tests qui échouent** : `serves the text page in the validated order` (positions croissantes des titres « Qui l'a déposé », « Son parcours », « Ce que prévoit le texte », « Les votes sur ce texte », « Ce que chaque groupe en a dit », « Sources ») ; `renders a dossier with no debate, no vote and no description` (`DLR5L17N2` : 200, ni « Ce que prévoit », ni « Les votes sur ce texte », aucun `<h2>` suivi d'une section vide) ; `each AI-written section carries its notice and none names a model` (`aiNotice` sur « Ce que prévoit », `aiQuotesNotice` sur les deux sections de citations) ; `the same template for every group` (chaque panneau a les trois rubriques dans le même ordre, rubrique vide omise) ; `answers 404 for an unknown or malformed uid` (`/texte/DLINCONNU`, `/texte/%3Cscript%3E`) ; `hides the description when TEXTS_SHOW_UNREVIEWED=0` ; `the text page passes assertSemantic` ; `a dossier with no debate and no vote is noindex` ; `the same dossier becomes indexable once it has a visible description` (fixture `DLR5L17N2` avec une description `approved` : `index, follow`) ; `the Legislation JSON-LD names the official dossier`.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : relancer.** Attendu : PASS.
- [ ] **Étape 5 : vérifier le rendu** de `/texte/DLR5L17N53276` à 390 et 1440 px contre les captures de la maquette ; sur bureau, vérifier à la main que les titres de section restent collés à gauche puis se décrochent en bas de section.
- [ ] **Étape 6 : commit** `"Fiche texte : page /texte/<uid>"`.

### Tâche 7 : données de la fiche député·e

**Fichiers :**
- Modifier : `server/src/analytics.ts` (méthode `deputyPage`)
- Modifier : `server/tests/analytics-fixture.ts` (Alice 0 autrice du dossier `DLR5L17N1`)
- Test : `server/tests/analytics.test.ts`

**Interfaces :**
- Consomme : `politician(id, period)` existant sur la période du mandat entier (`this.period()` sans bornes), `politicianVotes`.
- Produit :

```ts
export type DeputyPage = {
  id: string; name: string; party: string; acteurId: string; current: boolean;
  seat: number | null;
  activity: { speeches: number; sittings: number; moreActiveThan: number | null; votes: number;
              withGroup: { comparable: number; share: number } | null;
              finals: { took: number; held: number; since: string } };
  topics: Array<{ id: string; label: string; speeches: number; share: number }>;   // 5 premiers
  finalVotes: Array<{ number: number; label: string; date: string; adopted: boolean; position: VotePosition; group: string }>; // 5 derniers votes sur l'ensemble
  deviations: { count: number; comparable: number; latest: Array<{ number: number; label: string; date: string; position: VotePosition; group: string }> }; // 3 derniers sur l'ensemble
  deposited: { uid: string; title: string; filed: string; cosigners: number; status: string } | null;  // dernier dossier dont il ou elle est auteur·rice
  debates: Array<{ date: string; title: string; speeches: number; words: number; sittings: number; url: string }>; // 4 derniers débats
  dataDate: string;
  indexable: boolean;                                        // au moins un vote public ou une prise de parole
};
deputyPage(id: string): DeputyPage | null
```

  - `null` pour un identifiant inconnu ou un membre du Gouvernement (`NON_DEPUTY_PARTIES`).
  - Les libellés des votes passent par `voteLabel` sauf pour un vote sur l'ensemble, qui prend le titre du dossier.

- [ ] **Étape 1 : tests qui échouent** : `fiche views are computed once per loaded database` (deux appels à `deputyPage`, `votePage` et `dossier` avec le même argument renvoient le même objet, `assert.equal` par référence) ; `deputyPage gives the three markers computed for everyone` ; `deputyPage lists the final votes against the group` (Alice 11 de la fixture) ; `deputyPage lists the dossier the deputy filed` ; `deputyPage returns null for a government member and an unknown id`.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : relancer la suite serveur.** Attendu : PASS.
- [ ] **Étape 5 : commit** `"Fiche député·e : vue de données"`.

### Tâche 8 : page député·e `/depute/<id>`

**Fichiers :**
- Créer : `dashboard/depute.html`, `server/src/deputy-page.ts`
- Modifier : `server/src/app.ts`, `server/src/edge-cache.ts`, `dashboard/fiches.js`
- Test : `server/tests/deputy-page.test.ts`

**Interfaces :**
- Consomme : `Analytics.deputyPage` (tâche 7), bundle (`politicians[].seat` pour la circonscription, `parties`), `fiche-parts.ts`, API existantes `GET/POST /api/follows`, `quota-gate.js` pour la connexion.
- Produit :
  - `renderDeputyPage(page: DeputyPage, bundle): string`, sections de la maquette : en-tête Nuit sans portrait (nom en `h1` sans surligneur, groupe en pastille, circonscription, bouton « Suivre son activité », lien « Sa fiche à l'Assemblée », phrase d'aide sur l'e-mail, hémicycle de tous les sièges avec le sien en Surligneur et la phrase « Sa place, avec son groupe, à <gauche | au centre | à droite> de l'hémicycle », déduite du tiers de l'hémicycle où tombe le siège) ; « Son activité en séance, depuis <mois année> » (trois repères) ; « Les sujets dont elle ou il <span class="hl">parle le plus</span> » (seul surligneur de la page) ; « Ses votes sur les textes importants » ; « Quand elle ou il a voté autrement que son groupe » ; carte « Texte déposé » ; « Ses dernières prises de parole » ; bande « Lire ces chiffres sans se tromper » (trois questions de la maquette, mot pour mot) ; « Sources ». Accords : « elle » / « il » uniquement si la civilité de `politicians.name` (« Mme » ou « M. ») le dit, sinon « elle ou il ».
  - Le bouton « Suivre » est un `<button data-follow="<id>">` dans le HTML caché ; `fiches.js` `initFollow(button)` lit `/api/follows` (non caché), bascule l'état, et pour un visiteur non connecté ouvre la connexion de `quota-gate.js` (ou renvoie vers `/hemicycle?connexion=1`).
  - Route `GET /depute/:id{[a-z0-9-]{3,80}}` ; `edgeMaxAge` : `/^\/depute\/[a-z0-9-]{3,80}$/` → un jour.
  - `pageHead` : `<title>` = celui de `pageTitle()` de `app.js`, `index = page.indexable`, JSON-LD = `breadcrumbLd` plus `Person` (`name`, `jobTitle` « Député·e », `memberOf` = Assemblée nationale et le groupe, `sameAs` = sa fiche officielle sur assemblee-nationale.fr), `og:image` = la carte existante `/og/depute/<id>.png`.

- [ ] **Étape 1 : tests qui échouent** : `serves the deputy page with three markers and no ranking word` (aucun « meilleur », « pire », « classement » hors de la question « Pourquoi aucun classement ? ») ; `the deputy's seat is the only highlighted seat` ; `a deputy without a seat number is still drawn, last of the group` ; `a former deputy is shown as such, without a highlighted seat` ; `answers 404 for a government member, an unknown id or a malformed id` ; `the cached page holds no personal data` (requêtée avec la session d'un compte qui suit ce·tte député·e : la réponse est identique octet pour octet à celle d'un anonyme, ne contient ni e-mail ni état de suivi, ne pose aucun cookie et porte `max-age=86400`) ; `one highlight per page` ; `the deputy page passes assertSemantic and carries a Person JSON-LD`.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : relancer.** Attendu : PASS.
- [ ] **Étape 5 : vérifier le rendu** de la fiche de l'autrice de la maquette à 390 et 1440 px contre ses captures ; tester « Suivre » connecté et non connecté dans le navigateur.
- [ ] **Étape 6 : commit** `"Fiche député·e : page /depute/<id>"`.

### Tâche 9 : brancher les fiches dans le site

**Fichiers :**
- Modifier : `dashboard/app.js` (cartes de vote, cartes de texte, détail député·e : lien « Voir la fiche » vers `/scrutin/N`, `/texte/<uid>`, `/depute/<id>`), `server/src/home.ts` (le dernier vote mène à `/scrutin/N`), `server/src/agenda-page.ts` (chaque texte de l'agenda dont le dossier est dans la base analytique mène à `/texte/<uid>` ; les autres gardent l'ancre `/agenda#texte-<uid>`), `server/src/site-chrome.ts` (`sitePageOf` pour les trois gabarits : `scrutin.html` → `"votes"`, `depute.html` → `"deputes"`, `texte.html` → `"none"` tant que le menu n'a pas d'entrée Textes), `dashboard/methode.html` (ancres `#seuil`, `#comparables`, `#themes-discours` citées par les liens « Comment nous comptons » des fiches), `roadmap.md`, `README.md`, `docs/superpowers/plans/2026-12-01-roadmap-index.md`
- Test : `server/tests/home.test.ts`, `server/tests/agenda.test.ts`, `server/tests/site-chrome.test.ts`, `server/tests/anchors.test.ts`

**Interfaces :**
- Consomme : les trois routes des tâches 4, 6 et 8.
- Les anciennes adresses `/hemicycle?scrutin=N` et `/hemicycle?depute=<id>` continuent de marcher (liens partagés).

- [ ] **Étape 1 : tests qui échouent** : la carte « dernier vote » de l'accueil pointe vers `/scrutin/<n>` ; l'agenda pointe vers `/texte/<uid>` pour un dossier présent dans la base analytique et garde `/agenda#texte-<uid>` sinon ; `sitePageOf("scrutin.html", …) === "votes"` ; chaque ancre de `/methode` citée par une fiche existe (étendre `anchors.test.ts`).
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter** ; dans `roadmap.md`, passer R1 (fiche texte), R14 (frise du parcours) et la partie « scrutins en clair » publiée à leur nouvel état ; dans le README, documenter les trois routes ; dans l'index des plans, P3 devient « détaillé : `2026-12-08-fiches-scrutin-texte-depute.md` ».
- [ ] **Étape 4 : lancer les deux suites complètes**, Python et serveur. Attendu : PASS (hors « launch carousel », préexistant).
- [ ] **Étape 5 : commit** `"Fiches : liens depuis l'outil, l'accueil et l'agenda"`. Description de PR : bloc d'accueil changé = `data-feature` du dernier vote (lien), aucun bloc ajouté ni retiré.

### Tâche 10 : plan de site, robots.txt, llms.txt et adresses canoniques

**Fichiers :**
- Créer : `server/src/crawl.ts`
- Modifier : `server/src/app.ts` (routes), `server/src/edge-cache.ts`, `server/src/share.ts` (le `canonical` des liens `/hemicycle?depute=<id>` et `?scrutin=<n>` désigne la fiche), `dashboard/index.html` (`<noscript>` qui renvoie vers les fiches et l'agenda), `README.md`
- Test : `server/tests/crawl.test.ts`

**Interfaces :**
- Consomme : `Analytics.indexableFiches(): { deputes: string[]; textes: string[]; scrutins: number[] }`, à ajouter ici, écrite en SQL avec les mêmes critères que les drapeaux `indexable` des tâches 3, 5 et 7 (un test compare les deux sur toute la fixture) ; `meta.lastDate` pour `lastmod`.
- Produit :
  - `robotsTxt(origin: string): string` : `User-agent: *`, `Allow: /`, `Disallow: /api/`, `Disallow: /admin`, `Disallow: /desabonnement`, puis `Sitemap: <origin>/sitemap.xml`. Aucune règle propre à un robot d'IA : la plateforme veut être lue et citée. La politique d'entraînement (`Content-Signal`) se règle plus tard, par décision du mainteneur.
  - `sitemapIndex(origin: string, lastmod: string): string` et `sitemapPart(kind: "deputes" | "textes" | "scrutins" | "pages", origin: string, urls: Array<{ path: string; lastmod: string }>): string` ; seules les fiches indexables y figurent, plus `/`, `/agenda`, `/methode`, `/a-propos`.
  - `llmsTxt(origin: string): string` : titre, une phrase sur Hemiscope, liens vers `/methode`, les gabarits d'URL des trois fiches et leur variante `.md` (tâche 11), la licence des contenus (CC BY-SA 4.0) et des données (Licence Ouverte 2.0).
  - Routes `GET /robots.txt`, `/sitemap.xml`, `/sitemap-<kind>.xml`, `/llms.txt`, avec le bon `Content-Type`, cachées un jour.

- [ ] **Étape 1 : tests qui échouent** : `robots.txt points to the sitemap and keeps the API out` ; `the sitemap lists only indexable fiches` (un vote d'amendement et `DLR5L17N2` absents, Alice 0 présente ; le sitemap lit le même `indexable` que les pages, jamais une liste à part) ; `every sitemap URL answers 200` (chaque `<loc>` de la fixture, requêté par `app.request`) ; `a shared /hemicycle link names the fiche as canonical` ; `llms.txt names no model and links the method`.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : relancer la suite serveur.** Attendu : PASS.
- [ ] **Étape 5 : commit** `"Référencement : robots.txt, plan de site, llms.txt, adresses canoniques"`. Après la mise en ligne, le mainteneur déclare `https://hemiscope.fr/sitemap.xml` dans Google Search Console et Bing Webmaster Tools (hors code).

### Tâche 11 : variantes Markdown des fiches (en dernier, gain faible)

**Fichiers :**
- Créer : `server/src/fiche-markdown.ts`
- Modifier : `server/src/app.ts`, `server/src/edge-cache.ts`, `server/src/vote-page.ts`, `server/src/text-page.ts`, `server/src/deputy-page.ts` (passer `markdown` à `pageHead`)
- Test : `server/tests/fiche-markdown.test.ts`

**Interfaces :**
- Consomme : `VotePage`, `DossierPage`, `DeputyPage`.
- Produit : `voteMarkdown(page: VotePage): string`, `textMarkdown(page: DossierPage): string`, `deputyMarkdown(page: DeputyPage): string`. Mêmes faits et mêmes sources que la page HTML, mêmes titres de section, liens absolus, mention IA mot pour mot sur les sections écrites par IA ; l'hémicycle est remplacé par le tableau des groupes. Routes `GET /scrutin/:number.md`, `/texte/:uid.md`, `/depute/:id.md`, `Content-Type: text/markdown; charset=utf-8`, `X-Robots-Tag: noindex` (la page HTML reste la page de référence), cachées un jour. Pas de négociation sur l'en-tête `Accept` (voir le volet SEO et IA).

- [ ] **Étape 1 : tests qui échouent** : `the markdown fiche has the same sections and sources as the HTML` (mêmes titres `h2`, mêmes URL de sources) ; `the markdown fiche is noindex` ; `the HTML fiche links its markdown alternate`.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : relancer.** Attendu : PASS.
- [ ] **Étape 5 : commit** `"Fiches : variantes Markdown pour les agents"`.

### Tâche 12 : mémoire du projet (dépôt privé, PR séparée)

**Fichiers (dépôt `Hemiscope/strategie`, branche à part) :**
- Modifier : `docs/wiki/decisions.md` (décisions : volet SEO et IA du 9 décembre 2026, Astro écarté, WebMCP reporté, règle d'indexation ; fiches v2 validées le 8 décembre 2026 ; fiche député·e hors quota, comme la fiche texte ; mention IA sans nom de modèle), `docs/wiki/design.md` (« Fiches v2 » passe de « en attente » à « validées, codées par ce plan »), `design/design-system/` (thème `glace` explicite ajouté aux tokens, comme `dashboard/tokens.css`), `docs/wiki/log.md`.

- [ ] **Étape 1 : écrire les changements** ; aucune donnée personnelle, aucun secret.
- [ ] **Étape 2 : vérifier** que `design/design-system/tokens` et `dashboard/tokens.css` ont les mêmes valeurs (comparaison des hex à la main ou par `grep -o '#[0-9A-F]\{6\}'` des deux fichiers).
- [ ] **Étape 3 : commit et PR** `"Wiki : fiches v2 validées et codées"`.
