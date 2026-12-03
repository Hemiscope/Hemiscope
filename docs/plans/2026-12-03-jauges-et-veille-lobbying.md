# Jauges de vote, textes les plus débattus et veille sur le lobbying

Spec courte, rédigée le 2026-12-03 à la demande de Polo (fil « Ajouter jauges et veille lobbying à la roadmap »). Elle détaille les cas R20 à R24 et l'extension de R15 inscrits dans `roadmap.md`. Rien n'est codé. Les choix encore ouverts sont dans le wiki interne du projet.

Deux chantiers très différents. Les jauges reposent sur des chiffres que la base contient déjà : elles peuvent sortir avec le site Hemiscope, avant mi-janvier 2027. La veille sur le lobbying ouvre un nouveau front, juridique autant que technique, et se livre par lots, le plus exposé après la présidentielle.

## 1. Jauges et tris (R20) 🟢

### 1.1 Votes : la jauge pour, contre, abstention

Chaque scrutin de l'onglet Votes porte une barre horizontale à trois segments, proportionnels aux voix pour, contre et abstention. Couleurs de D-015 : pour en Surligneur, contre en Nuit, abstention en Glace hachurée, chaque segment doublé de son étiquette et de son nombre. Les non-votants ne sont pas dans la barre ; le nombre de votants est écrit à côté.

Données : `vote_positions` (une ligne par député et par scrutin) donne P, C et A pour chaque `vid`. Aucun téléchargement nouveau.

**Indice d'équilibre (le « score de bagarre » de Polo).** Pour un scrutin avec P voix pour, C contre et A abstentions :

```
E = min(P, C) / max(P, C)          (0 à 1 ; 1 = autant de pour que de contre)
a = A / (P + C + A)                 (part d'abstention)
tri « plus serrés d'abord » : E arrondi au centième décroissant, puis a croissant
```

E traite de la même façon un texte adopté et un texte rejeté, ce que le simple rapport pour/contre ne fait pas (2 contre 1 et 1 contre 2 donnent le même E). L'arrondi au centième rend la règle de Polo utile : sans lui, deux scrutins n'ont presque jamais exactement le même E et l'abstention ne départagerait jamais rien. Un scrutin sans voix exprimée (P = C = 0) n'a pas d'indice et va en fin de liste.

Exemples : 280 pour, 270 contre, 10 abstentions donne E = 0,96 ; 120 pour, 118 contre, 300 abstentions donne E = 0,98 mais a = 0,56 ; 500 pour, 20 contre donne E = 0,04.

Piège connu : un scrutin de nuit à 12 contre 11 sort en tête, alors qu'il n'a mobilisé personne. Proposition : par défaut, le tri « plus serrés » ne garde que les scrutins d'au moins 30 votants, avec un interrupteur pour tout voir. Question ouverte.

Tris proposés : plus serrés, plus larges (E croissant), plus récents, plus anciens. Ils se combinent avec les filtres existants (thème, votes clés, mots du titre).

Nom à l'écran : « bagarre » est un jugement, et la charte interdit d'en porter. Proposition : « Les votes les plus serrés » et « Les plus consensuels », « équilibre pour / contre » dans la légende. Le mot « bagarre » reste un nom de travail. Question ouverte.

### 1.2 Textes : la jauge « débattu »

Chaque texte de l'onglet Textes porte une jauge de 0 à 100, avec les trois chiffres bruts dessous : jours de séance, interventions, scrutins publics.

Données, déjà dans `analytics.sqlite` : jours distincts de `text_days`, `texts.speeches`, nombre de lignes de `text_votes` par texte.

```
j = jours de séance où le texte a été discuté
i = interventions en séance sur le texte
s = scrutins publics rattachés au texte
r(x) = rang centile de x parmi les textes de la législature (0 à 1, ex aequo au rang moyen)
D = 100 × (r(j) + r(i) + r(s)) / 3
```

Pourquoi des rangs centiles : le budget (PLF, PLFSS) écrase tout. Avec une moyenne brute, la loi de finances vaudrait 100 et presque tous les autres textes moins de 5. Le rang compare chaque texte aux autres et reste lisible. Pourquoi des poids égaux : un poids choisi à la main serait un choix éditorial invisible ; trois tiers se publient en une ligne sur la page Méthode.

Tris proposés : plus débattus, moins débattus, plus récents (dernier jour de débat), plus anciens. Interrupteur « exclure le budget », comme R18. Un texte sans séance publique affiche « Pas encore débattu en séance » au lieu d'une jauge à 0.

Ce que la jauge ne dit pas : l'importance d'un texte. Un texte consensuel adopté en une heure peut changer beaucoup de choses. La page Méthode le dit. R10 prévoyait « sans score composite » pour les indicateurs de procédure, parce que le mot « obstruction » jugeait ; ici le score mesure un volume de débat, pas une conduite, et ses trois composantes restent affichées.

Version de méthode : v1 = séance seulement. Une v2 ajoutera les jours de commission et les amendements quand la PR #22 (amendements) et les auditions (fil « Inclure les auditions parlementaires ») seront fusionnées. Chaque changement de formule change la version affichée (R13).

Le filtre par thème de l'onglet Textes est traité dans le fil « Filtrer les textes par thème » : les tris de R20 s'y ajoutent sans le refaire.

Effort : **S** pour chaque jauge. Aucune IA, donc hors gel électoral.

## 2. Veille sur le lobbying

### 2.1 Ce que disent vraiment les données

Tout le chantier dépend de quatre constats, vérifiés le 2026-12-03.

1. **Le répertoire des représentants d'intérêts (RRI) de la HATVP est en open data**, mis à jour chaque nuit, sous Licence Ouverte. Fichier JSON complet sur data.gouv.fr ([jeu de données](https://www.data.gouv.fr/datasets/donnees-du-repertoire-des-representants-dinterets-au-format-json/), [notice](https://www.hatvp.fr/wordpress/wp-content/uploads/2019/06/Notice-open-data-RRI.pdf)). Il contient l'identité de chaque organisation, ses secteurs d'activité, ses clients (pour les cabinets), ses dirigeants et collaborateurs, et pour chaque exercice : les dépenses de lobbying, le nombre d'actions et des fiches d'activité (objet, domaines parmi une liste fermée de 31, types d'actions, catégories de responsables publics visés, type de décision visée).
2. **Les dépenses sont déclarées par tranches**, pas en euros exacts : moins de 10 000 €, 10 000 à 25 000 €, 25 000 à 50 000 €, et ainsi de suite (arrêté du 4 juillet 2017). Tout total est donc une fourchette.
3. **Les fiches ne nomment ni le député rencontré ni l'amendement visé.** Les responsables publics sont donnés par catégorie (« député », « membre du Gouvernement »…). Le texte visé n'apparaît qu'en texte libre, dans l'objet ou les observations, et 74,3 % seulement des objets atteignaient en 2024 le minimum de lisibilité demandé par la HATVP ([bilan RRI 2024](https://www.hatvp.fr/wordpress/wp-content/uploads/2025/09/HATVP_BILAN_RRI-2024_web.pdf)). Aucun « rendez-vous » nominatif n'existe dans les données : seule l'action « organiser des discussions informelles ou des réunions en tête-à-tête » est comptée.
4. **Le décalage est d'un an.** Les activités sont déclarées une fois par an, dans les trois mois qui suivent la clôture de l'exercice. Une action de janvier 2026 apparaît au plus tard fin mars 2027. Les textes en cours n'auront donc presque aucune donnée de lobbying avant le printemps 2027 ; la veille éclaire d'abord les textes de 2024 et 2025. La HATVP propose un rythme semestriel, sans date ([CMS, avril 2026](https://cms.law/fr/fra/a-la-une/la-representation-d-interets-en-france-bilan-et-perspectives-d-un-dispositif-en-mouvement)).

Ordre de grandeur : environ 3 500 représentants inscrits en 2025, 15 633 fiches d'activité en 2023, dont 59,6 % visaient le Parlement.

Les **déclarations d'intérêts et d'activités (DIA)** des députés sont aussi en open data, sous Licence Ouverte : XML complet sur data.gouv.fr ([jeu de données](https://www.data.gouv.fr/datasets/5979b06088ee380e9896013c)), mis à jour le 2026-11-12. Rubriques prévues par l'article LO 135-1 du code électoral : activités professionnelles des cinq dernières années, activités de consultant, fonctions dirigeantes, participations financières, activités du conjoint, mandats, fonctions bénévoles, collaborateurs. Les déclarations de situation patrimoniale des députés ne sont pas publiées en ligne et n'entrent jamais dans Hemiscope. Le schéma exact du XML et ce qu'il masque (noms de tiers) restent à vérifier au premier spike.

Un registre distinct, celui des activités d'influence étrangère, est public depuis 2025 et nomme les personnes contactées. Son open data n'est pas confirmé : à regarder plus tard.

### 2.2 Le cas 46 change de verdict

La feuille de route avait écarté en novembre le « croisement avec le répertoire des représentants d'intérêts » (cas 46, ❌, « imputation d'influence, risque de diffamation ») et mis en attente les « amendements identiques entre groupes » (cas 45, ⏸). Polo les remet au programme le 2026-12-03. Le risque n'a pas disparu : il se traite par la forme. Trois règles valent pour tout le chantier.

- **On juxtapose des déclarations officielles, on ne conclut rien.** Jamais les mots « conflit d'intérêts », « influence », « lobby derrière », « dicté ». Le titre type est « Intérêts déclarés en rapport avec ce texte ». La jurisprudence de la loi de 1881 punit aussi la diffamation par insinuation : un rapprochement mis en scène peut suffire. La forme compte autant que le fond.
- **Déclaré ne veut pas dire influent, et non déclaré ne veut pas dire absent.** Chaque page le rappelle : le répertoire ne couvre que les acteurs qui s'inscrivent, avec un an de retard, et certains (élus, partis, syndicats dans le dialogue social, cultes) n'y sont pas tenus.
- **Les mêmes règles pour tous** : même seuil, même affichage pour chaque député, chaque groupe, chaque secteur. Pas de score, pas de classement de députés.

### 2.3 Protocole de validation des rapprochements automatiques

Plusieurs fonctions rapprochent des noms ou des textes libres : fiche d'activité et dossier législatif, organisation du RRI et organisation auditionnée, entreprise d'une DIA et organisation du RRI. Chacune suit le même protocole, qui applique la règle 3 de la charte (85 % de précision mesurée à la main).

1. **Identifiants d'abord** : SIREN, identifiant HATVP, identifiant de dossier de l'Assemblée. Un rapprochement par identifiant est sûr et n'a pas besoin de juge.
2. **Candidats par règle** : sinon, une règle publique propose des paires (nom normalisé, recherche FTS5 sur les titres de dossiers, année compatible).
3. **Juge IA** : un modèle confirme ou rejette chaque paire candidate, avec sa raison. Il ne crée jamais de paire.
4. **Contrôle humain** : un échantillon d'au moins 200 paires est vérifié à la main, plus toutes les paires où la règle et le juge sont en désaccord. La précision est publiée sur la page Méthode.
5. **Seuil** : 85 % pour un lien entre lobbyiste et texte ; 95 % pour tout lien qui touche un député nommé (même logique que la présence en commission, § 5.3).

Juge : d'abord une **proximité vectorielle calculée en local** (piste de Polo, 2026-12-03). Un petit modèle d'embeddings multilingue tourne sur processeur dans le lot de nuit, sans API ni coût, et classe les dossiers les plus proches de chaque fiche. Si le contrôle humain de l'étape 4 mesure au moins 85 %, aucun juge IA payant n'est ajouté. Sinon, un modèle payant (proposition : DeepSeek V4.1 Flash, plafond séparé de 10 $ par mois) ne tranche que les paires douteuses. Le volume est faible : de l'ordre de 15 000 fiches par an, traitées une seule fois. Le modèle d'embeddings est une nouvelle dépendance Python (extra optionnel), à valider par Polo selon `AGENTS.md`.

### 2.4 Les cas

**R21. Répertoire des lobbyistes** 🟡 · phase 2 · **M**

Import nocturne du JSON du RRI dans une base `lobbying.sqlite`, publiée sur la release `data` comme `agenda.sqlite`. Page « Lobbying » : recherche par représentant, secteur d'activité, client, type d'action (réunions, envoi de notes et de propositions de rédaction, consultations, etc.), catégorie de responsable visé, exercice ; fiche par organisation avec ses fiches d'activité, ses dépenses (fourchette) et ses clients, chaque ligne liée à la page HATVP. Les secteurs et clients sont ceux que les déclarants ont eux-mêmes choisis : aucun étiquetage par IA n'est nécessaire. Les personnes physiques (dirigeants, collaborateurs) ne sont pas affichées : l'organisation suffit, et c'est moins de données personnelles.

Dans l'onglet Thèmes, un bloc « Lobbying déclaré » : pour chacun des 29 thèmes, la fourchette de dépenses et le nombre de fiches, triés par ordre décroissant (milieu de fourchette). Méthode : les 31 domaines HATVP sont reliés une fois, à la main, aux 29 thèmes (fichier `themes/hatvp_domaines.json`, relu comme les lexiques) ; la dépense d'une organisation est répartie à parts égales entre ses fiches de l'exercice ; par défaut, seules les fiches qui visent le Parlement comptent. La vue dit en tête que c'est une estimation, et pourquoi : les dépenses sont déclarées par tranche et pour l'ensemble de l'activité de l'organisation, pas par sujet.

**R15 étendu. Déclarations d'intérêts sur la fiche député** 🟢 · phase 2 · **S-M**

Au lieu d'un simple lien, la fiche député affiche le contenu de sa DIA par rubrique (activités, participations, fonctions), avec la date de dépôt et le lien vers la HATVP, plus le registre des déports. Affichage brut, sans commentaire. Les rubriques qui touchent des tiers (conjoint, collaborateurs) restent au lien vers la HATVP. La mise en relation avec le RRI est dans R23.

**R22. Lobbying et fabrique de la loi** 🟡 · phase 2 · **L**

Sur la fiche texte, un bloc « Représentants d'intérêts déclarés sur ce texte » :

- les fiches d'activité rattachées au dossier par le protocole du § 2.3 ;
- la carte des rapports de force : par secteur (énergie, numérique, santé…), le nombre d'organisations, de fiches et d'actions, la fourchette de dépenses répartie comme dans R21 ; barres horizontales triées, comme R18, pas de graphe en réseau ;
- les organisations auditionnées au cours de la fabrique du texte (données du fil « Inclure les auditions parlementaires »), reliées au RRI quand elles y sont inscrites ;
- les contributions écrites annexées aux rapports parlementaires, quand le rapport les publie.

Un amendement n'est relié à un lobbyiste que si la fiche HATVP le cite explicitement (numéro ou objet sans ambiguïté), ce qui reste rare. On ne devine pas.

Dépend de : PR #22 (dossiers et amendements), fil auditions, R21.

**R23. Intérêts déclarés en rapport avec un texte** (ex-cas 46) 🟠 · phase 3 · **M**

Sur la fiche député et la fiche texte, une ligne n'apparaît que si trois déclarations officielles se rejoignent sur **la même organisation** (identifiant ou nom validé à 95 %) :

1. la DIA du député mentionne cette organisation ;
2. cette organisation, ou un cabinet pour son compte, a déclaré des actions sur ce texte (R22), ou y a été auditionnée ;
3. le député a voté sur ce texte, déposé ou cosigné un amendement, ou y est intervenu.

L'affichage reprend les trois faits, chacun avec sa source, la mention du registre des déports (le député s'est-il déporté ?) et le droit de réponse (R13). Pas d'icône d'alerte, pas de couleur rouge, pas de compteur par député ni par groupe.

Recoupement par **secteur** (décision de Polo, 2026-12-03, D-026) : une seconde ligne, distincte, apparaît quand un intérêt **encore détenu** par le député (participation financière, activité professionnelle ou fonction conservée selon sa DIA) relève du même secteur que des représentants d'intérêts ayant déclaré des actions sur ce texte. Par exemple : « Participation déclarée dans le secteur pharmaceutique ; 6 représentants d'intérêts de ce secteur ont déclaré des actions sur ce texte ». Les activités passées (un ancien métier) n'ouvrent pas de lien : presque tous les élus en ont un, et le rapprochement suggérerait un soupçon sans fait. La correspondance entre une rubrique de DIA et un secteur HATVP suit le protocole du § 2.3, au seuil de 95 %.

Avant mise en ligne : analyse d'impact (AIPD) au sens du RGPD, puisque le traitement croise des données sur des personnes nommées ; relecture par un avocat en droit de la presse ; préavis aux députés concernés par le lien de connexion de R13, avec sept jours pour répondre (§ 7, règle 11).

**R24. Amendements de rédaction quasi identique entre groupes** (ex-cas 45) 🟠 · phase 3 · **M**

Le but n'est pas de dire que deux amendements se ressemblent en entier, mais de trouver **un passage commun** qui trahit une origine partagée, y compris un paragraphe d'exposé sommaire repris d'une contribution ou d'un autre groupe. On compare donc des passages, pas des documents (précision de Polo, 2026-12-03). Méthode en trois temps, comme un détecteur de plagiat :

1. **Découpage** : le dispositif d'un amendement est court et reste un bloc ; l'exposé sommaire, les contributions annexées et, plus tard, les autres documents sont découpés en fenêtres de deux ou trois phrases qui se chevauchent d'une phrase.
2. **Recherche des passages candidats**, deux passages en parallèle :
   - copie littérale : suites de 8 mots (après normalisation de la casse, de la ponctuation et des numéros d'article) indexées par MinHash ; un passage partagé est ensuite étendu mot à mot jusqu'à sa vraie longueur ;
   - reformulation : chaque fenêtre est transformée en vecteur par le modèle d'embeddings local du § 2.3 ; pour chacune, on cherche les fenêtres les plus proches parmi les amendements d'autres groupes sur le même texte et dans les contributions. Le volume tient en mémoire, sans base vectorielle.
3. **Filtrage du bruit**, sans lequel tout se ressemble : on retire les formules que tout le monde écrit (« Cet amendement vise à », « Le code de la santé publique est ainsi modifié ») en écartant toute suite présente dans plus de 1 % des amendements de la législature ; on retire les citations de la loi existante entre guillemets, puisque chacun cite le même article ; on ne garde qu'un passage commun d'au moins 25 mots, ou une fenêtre très proche dont l'alignement mot à mot confirme au moins 60 % de mots en commun.

Les amendements déjà déclarés identiques par l'Assemblée sont repris tels quels. L'affichage montre les deux passages côte à côte, la partie commune surlignée, avec deux étiquettes distinctes : « passage identique » (copie littérale) et « rédaction proche » (reformulation, publiée seulement si l'échantillon de contrôle atteint 85 %). Les seuils (8 mots, 1 %, 25 mots, 60 %) sont des points de départ, à régler sur un échantillon relu à la main et publiés sur la page Méthode.

Ce que l'affichage dit : « Rédaction quasi identique déposée par N groupes ». Jamais « source externe ». Une même rédaction a souvent une origine ordinaire : amendement repris du Sénat, suggestion d'une association d'élus, d'un ministère ou d'une commission. Si une fiche HATVP cite cet amendement, R22 l'affiche à côté ; sinon, rien.

Comparaison avec les publications des lobbyistes : la règle 1 de la charte (sources officielles seulement) exclut aujourd'hui les livres blancs pris sur leurs sites. Proposition : commencer par les contributions écrites publiées par l'Assemblée en annexe des rapports, qui sont officielles. Les livres blancs ne viendraient qu'avec une exception écrite à la règle 1, décidée par Polo, en respectant l'exception de fouille de textes (article L122-5-3 du code de la propriété intellectuelle, sauf opposition de l'auteur) et en ne citant que de courts passages. Question ouverte.

### 2.5 Risques

| Risque | Ce qui le réduit |
| --- | --- |
| Diffamation, y compris par insinuation | Vocabulaire fixé (§ 2.2), trois déclarations officielles exigées (R23), droit de réponse, relecture juridique avant R23 et R24 |
| Données personnelles (RGPD) | Organisations seulement dans R21 ; rubriques touchant des tiers non reprises ; AIPD avant R23 ; aucune donnée patrimoniale |
| Fausse image du lobbying | « Déclaré ne veut pas dire influent » sur chaque vue ; décalage d'un an affiché ; acteurs non tenus de s'inscrire listés sur la page Méthode |
| Fourchettes prises pour des montants | Toujours une fourchette, jamais un chiffre seul ; répartition par thème présentée comme estimation |
| Erreurs de rapprochement | Protocole du § 2.3, seuils 85 % et 95 %, signalement d'erreur et journal des corrections (R13) |
| Période électorale | R23 et R24 seulement après la présidentielle, même si ce ne sont pas des fonctions rédigées par IA |
| Neutralité | Mêmes règles et même seuil pour tous ; aucun compteur par groupe |

## 3. Phasage

| Lot | Quand | Contenu | Dépend de |
| --- | --- | --- | --- |
| 1 | décembre 2026, avant le lancement d'Hemiscope mi-janvier | R20 : jauges et tris des votes et des textes | rien |
| 2 | janvier à mars 2027 | R21 (import RRI, page Lobbying, bloc Thèmes) et R15 étendu (DIA brutes) | spike de deux jours sur les schémas JSON et XML |
| 3 | février à juin 2027 | R22 : fiches liées aux textes, rapports de force, auditions, contributions annexées | PR #22, fil auditions, protocole § 2.3 validé |
| 4 | second semestre 2027, après la présidentielle | R23 puis R24 | R22, AIPD, relecture juridique |

Le gel du 21 février 2027 (réseaux) et de mi-février (fonctions rédigées par IA) ne bloque ni R20, ni R21, ni R15 : ce sont des données brutes. R22 utilise un juge IA pour classer, pas pour rédiger ; s'il n'est pas prêt mi-février, il attend quand même la fin du scrutin, par prudence.

## 4. Connecteur MCP et skill Claude (R25) 🟡

Ajouté le 2026-12-03 (D-027, Polo, après une proposition du coordinateur). Hemiscope expose en lecture seule, par le protocole MCP, ce que sa base a déjà nettoyé et croisé : scrutins et positions, interventions, thèmes, textes et fiches R5, jauges de R20, agenda et auditions, puis lobbying (R21, R22) et DIA (R15) quand ils existent. Une question comme « quels députés ont voté contre tel amendement » devient un appel au lieu de fouiller les archives de l'Assemblée.

**Forme.** Une couche MCP au-dessus du serveur Hono, sur le même processus et les mêmes requêtes que l'API du site : outils de recherche et de lecture, chaque résultat avec son lien source officiel et sa date de mise à jour. Pas d'écriture, pas de donnée de compte. Les contenus IA (fiches R5) gardent leur mention « générée par IA, sans relecture humaine ».

**Skill Claude** livré avec : comment lire un scrutin (pour, contre, abstention, non-votants, délégations), ce que mesurent et ne mesurent pas les jauges, les règles du § 2.2 sur le lobbying (jamais « conflit d'intérêts », déclaré ne veut pas dire influent, décalage d'un an), l'obligation de citer chaque source. La charte d'Hemiscope voyage ainsi avec les données.

**Accès.** Quota gratuit ; au-delà, conditions, clé par compte et limite de débit par clé à fixer au lancement.

**Charge sur SQLite.** Le serveur ouvre `analytics.sqlite` et `agenda.sqlite` en lecture seule (`node:sqlite`, `readOnly: true`) ; les bases ne sont jamais écrites pendant le service, elles sont remplacées en bloc par le rafraîchissement. Plusieurs dizaines de clients simultanés ne posent pas de problème de verrou : en lecture seule, SQLite n'en prend aucun qui bloque. La vraie limite est ailleurs : Node exécute les requêtes l'une après l'autre sur un seul fil, et chacune prend de l'ordre de la milliseconde quand elle suit un index. Garde-fous : seulement des requêtes préparées et indexées (pas de SQL libre envoyé par un client), un nombre de lignes plafonné par réponse, un délai maximal par requête, le cache Cloudflare pour les réponses identiques et la limite de débit par clé. Si la charge grimpe un jour, des lecteurs en plus (worker threads, ou une seconde instance Render) se branchent sur les mêmes fichiers sans rien changer au schéma. À mesurer par un test de charge avant l'ouverture.

**Paquets pour les agents** (demande de Polo, 2026-12-03). Un seul serveur MCP, hébergé par Hemiscope (`https://hemiscope.fr/mcp`, transport HTTP), et un seul skill, empaquetés pour chaque écosystème. Le serveur étant distant, aucun paquet n'embarque de code : chacun ne contient que l'adresse du serveur et le skill. Une mise à jour du serveur profite donc à tous sans republier les paquets.

Un dépôt public dédié (`hemiscope-agents`), sous licence ouverte, contient :

| Fichier | Lu par |
| --- | --- |
| `skills/hemiscope/SKILL.md` (format Agent Skills) | tous : Claude Code, Codex, Cursor, Copilot |
| `plugin.json` et `mcp.json` à la racine, format portable « Agent Plugins » 1.0 (août 2026, porté par Vercel, OpenAI, Cursor, GitHub, Microsoft) | Codex, Cursor, VS Code et GitHub Copilot |
| `.codex-plugin/plugin.json`, `.mcp.json` (formats de compatibilité) et `.agents/plugins/marketplace.json` | anciennes versions de Codex, installation par `codex plugin marketplace add` |
| `.cursor-plugin/plugin.json` | Cursor, format natif, pour sa place de marché |
| `.claude-plugin/plugin.json` et `.claude-plugin/marketplace.json` | Claude Code, installation par `/plugin marketplace add` (Anthropic ne lit pas encore le format portable) |

Distribution : le dépôt sert lui-même de place de marché pour Claude Code et Codex ; soumission ensuite au répertoire des connecteurs de claude.ai (le serveur distant suffit, avec connexion OAuth), au répertoire de plugins d'OpenAI et à la place de marché de Cursor. Connexion : OAuth sur le compte Hemiscope, qui porte le quota ; une clé d'API reste possible pour les scripts.

Sources vérifiées le 2026-12-03, à revérifier au moment de publier car ces formats bougent vite : [Codex, construire un plugin](https://developers.openai.com/codex/plugins/build/), [Agent Plugins 1.0](https://blakecrosley.com/blog/agent-plugins-standard), [compatibilité Codex, Cursor et Claude Code](https://flaviocopes.com/ai-glossary/agent-plugins/). La documentation officielle de Cursor n'a pas pu être lue ce jour-là.

**Quand.** Après la mise en ligne du site Hemiscope, mi-janvier 2027. Aucune IA côté serveur : le connecteur ne rédige rien, il n'est pas concerné par le gel électoral. Effort **M**.
