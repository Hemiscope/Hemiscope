# Texte et scrutin, un seul sujet : conception

Date : 2026-12-16. Cas de la feuille de route : R16 (Scrutins en clair), étendu. Demande de Polo (fil « Améliorer les fiches scrutin et texte »).
Fait avant : liens sortants en nouvel onglet (Hemiscope#44, fusionnée).

## Intention

Un texte de loi est un seul sujet. Aujourd'hui on le coupe en deux : la fiche
scrutin montre le vote sans dire ce que le texte prévoit, la fiche texte liste
les votes sans dire ce que chaque amendement change. Le lecteur fait des
allers-retours pour comprendre « sur quoi on a voté ». Polo : « on lit le vote
et les amendements sur une page mais pour comprendre l'objet du vote il faut
passer sur une autre page alors qu'il s'agit d'un seul sujet ».

Public : citoyen·nes sur mobile d'abord, journalistes et associations ensuite.

## Objectifs

1. Le texte devient la maison, chaque scrutin une pièce de cette maison
   (approche C, choisie par Polo le 2026-12-16).
2. Sur la fiche texte, chaque vote se déplie et dit, sans quitter la page :
   l'objet de l'amendement selon son auteur, l'article visé, la modification
   proposée, le résultat et la position de chaque groupe.
3. La fiche scrutin porte l'en-tête du texte (titre, où il en est) et redit
   l'objet de l'amendement, l'article visé et la modification.
4. Le nom de l'auteur d'un amendement est suivi du sigle de son groupe, partout
   où le libellé du vote apparaît (fiche texte, fiche scrutin, liste « Ce qui
   s'est joué avant »). Exemple : « Amendement n° 4 de M. Tivoli (RN), article
   premier ».
5. Accueil, bloc `dernier-vote` : un second bouton « Ce que dit le texte » vers
   la fiche texte, à côté de « Qui a voté quoi ».

## Non-objectifs

- L'analyse IA de l'enjeu d'un amendement (point 3 de Polo). Elle demande de
  rouvrir une règle publique (corpus fermé) : sujet suivant, conçu à part.
- Le texte actuel de l'article visé : absent de nos sources. On affiche son nom
  (« Article premier »), pas sa rédaction.
- Les votes sans dossier (501 scrutins sur 10 271 au 2 décembre : motions,
  suspensions...) : leur page reste /scrutin/<n>, inchangée.
- L'outil Hémicycle (`app.js`) : ses liens /scrutin/<n> suivent la redirection.

## Anti-objectifs

- Une fiche texte qui pèse des mégaoctets : le plus gros dossier compte 931
  scrutins. Le mobile doit rester fluide.
- Perdre l'image de partage propre à chaque scrutin ou une page déjà indexée
  sans redirection permanente.
- Un traitement à part pour un groupe ou un nom : même gabarit pour tous.

## Contraintes

- Règles éditoriales (AGENTS.md) : sources officielles, chaque chiffre lié à sa
  source, même règle pour tous, pas de classement.
- Règle d'indexation (2026-12-09) : on indexe ce qui porte nos agrégats, le
  reste en noindex. La pièce scrutin garde la règle actuelle des scrutins
  (ensemble, motion, vote clé indexés ; le reste noindex).
- Cache Cloudflare : toute nouvelle route passe par `server/src/edge-cache.ts`.
- Pas de build, pas de dépendance nouvelle. HTML rendu serveur, `<details>`
  natif pour les dépliants (zéro JS nécessaire).
- DA : design/DESIGN.md du dépôt strategie ; tests `brand.test.ts` (aucune
  couleur en dur, aucun attribut style).

## Approches considérées

- **A. Une seule page par texte** : tout sur /texte, /scrutin redirigé vers une
  ancre. Le plus simple à lire, mais page trop lourde pour les gros textes et
  perte de l'image de partage par vote.
- **B. Deux pages complètes** : chacune recopie ce qui manque. Aucun changement
  d'adresse, mais duplication et toujours deux sujets.
- **C. Le texte comme maison, le scrutin comme pièce** (retenue) : adresse
  /texte/<uid>/scrutin/<n>, en-tête commun, dépliants sur la fiche texte,
  redirections permanentes. Règle la gêne sans alourdir ni perdre le partage.

## Ce qui est décidé

### Adresses

- Nouvelle route `/texte/<uid>/scrutin/<n>` (et sa variante `.md`), rendue par
  le code actuel de la fiche scrutin, avec l'en-tête du texte.
- `/scrutin/<n>` d'un vote rattaché à un dossier : 301 vers la nouvelle adresse
  (et `.md` vers `.md`). Sans dossier : rendu inchangé.
- Une adresse /texte/<uid>/scrutin/<n> dont le scrutin n'appartient pas à ce
  dossier : 301 vers la bonne, ou 404 si le scrutin n'existe pas.
- Canonical, sitemap (`sitemap-scrutins.xml`), llms.txt, JSON-LD et fil
  d'Ariane passent à la nouvelle adresse. Fil : Accueil › Textes de loi ›
  <titre du texte> › Scrutin n° <n>.
- L'image de partage garde son adresse `/og/scrutin/<n>.png`.

### En-tête commun

Sur la pièce scrutin, au-dessus du résultat : le titre du texte (lien vers la
fiche), son état (« Où en est-il ») en une ligne, et une barre de navigation
« Le texte · Les votes (N) · Ce qu'en disent les groupes » qui renvoie aux
sections de la fiche texte.

### Le vote déplié (fiche texte)

Chaque ligne de « Les votes sur ce texte » devient un `<details>` fermé :

- résumé visible : marque d'issue, libellé avec sigle du groupe, décompte ;
- une fois ouvert : objet selon son auteur (exposé sommaire, déjà en base),
  article visé, modification proposée (dispositif, nouveau), barre par groupe
  (position de chaque groupe, même composant que la fiche scrutin), lien
  « Qui a voté quoi » vers la pièce scrutin, lien vers l'amendement à
  l'Assemblée.
- Un vote qui n'est pas sur un amendement (article, ensemble, motion) : pas
  d'objet ni de modification, le reste identique.

### La pièce scrutin

Garde tout ce qu'elle a. La section « Ce que proposait l'amendement » ajoute
l'article visé et la modification proposée, sous l'objet selon son auteur.

### Modification proposée (données)

- `amendments.py` lit `corps.contenuAuteur.dispositif` (HTML) en texte brut,
  paragraphes conservés, comme l'exposé sommaire.
- Nouvelle colonne `dispositif` dans `amendments` (`build_analytics_db.py`).
  Une base sans la colonne se lit sans planter (comme `decided_on`).
- Affichée comme citation attribuée : « Modification proposée : » + texte,
  source = lien vers l'amendement.

### Sigle du groupe

Le groupe de l'auteur le jour du vote (règle de la fiche : « le groupe est
celui de chaque député·e le jour du vote »), lu dans les positions du scrutin
quand l'auteur a voté, sinon `amendments.party` (jour du dépôt). Gouvernement
et commission : pas de sigle. Le sigle est un `<abbr>` avec le nom du groupe.

### Accueil

Bloc `dernier-vote` : bouton « Ce que dit le texte » (style secondaire) vers
/texte/<uid> quand le vote a un dossier ; « Qui a voté quoi » pointe vers la
nouvelle adresse. Pas de dossier : seul « Qui a voté quoi ».

### Choix faits à la relecture (à vérifier par Polo)

- **Maison d'un scrutin** : le texte de `votes.dossier_uid`. Un vote relié à un
  texte seulement par `text_votes` garde /scrutin/<n>, sans redirection. Sur la
  fiche d'un autre texte qui l'affiche, « Qui a voté quoi » pointe vers son
  adresse canonique.
- **Redirection** : la 301 ne part que si /texte/<uid> se rend (200) ; sinon
  /scrutin/<n> reste servi tel quel. Jamais de 301 vers une 404.
- **Amendements de crédits (budget)** : pas de dispositif aplati. On affiche les
  mouvements déjà lus par le pipeline (programmes, montants en CP) en phrases
  « X € de <programme A> vers <programme B> », comme les pages mission.
- **Sigle** : celui du seul auteur nommé dans le libellé du vote (le premier
  signataire). Cosignataires et « plusieurs de ses collègues » : pas de sigle
  de plus. Même règle partout.

## Laissé au constructeur

- Poids de la fiche texte : au-delà d'un seuil (ordre de grandeur 100 votes par
  lecture), regrouper les votes par article dans des `<details>` de second
  niveau, ou paginer la liste ; mesurer le poids HTML sur le plus gros dossier
  et viser moins de 500 Ko non compressés.
- Longueur maximale du dispositif affiché avant « Lire la suite à
  l'Assemblée ».
- Découpage en PR (une par sujet : données, adresses, dépliants, accueil).
- Texte exact des intitulés, dans le ton de la DA (vouvoiement, casse phrase).

## Suite

Après ce chantier : concevoir l'analyse IA de l'enjeu d'un amendement
(décision à prendre sur l'ouverture du corpus à une liste fermée de sources
publiques, seuil de 85 % sur 100 exemples, gel IA à partir de mi-février 2027).
