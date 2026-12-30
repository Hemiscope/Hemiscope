# Hemiscope — Feuille de route

> Document de référence des évolutions de la plateforme, établi le 17 novembre 2026, jour du lancement public.
> Il a été construit selon un double diamant : explorer les besoins, définir les problèmes, imaginer un maximum
> de cas d'usage, puis ne garder que ceux qui servent la **compréhension des enjeux** et le **contrôle citoyen**
> sans trahir la méthode du site.
>
> Verdicts : ✅ retenu · 🔁 retenu sous une autre forme · ⏸ plus tard · ❌ écarté.
> Risque : 🟢 sûr · 🟡 sûr avec garde-fous · 🟠 exposé · 🔴 écarté.

## Sommaire

1. [En bref](#1-en-bref)
2. [Ce qui guide les choix](#2-ce-qui-guide-les-choix)
3. [Diamant 1 : le problème](#3-diamant-1--le-problème)
4. [Diamant 2 : les solutions](#4-diamant-2--les-solutions)
5. [Évaluation des cas retenus](#5-évaluation-des-cas-retenus)
6. [Feuille de route](#6-feuille-de-route)
7. [Charte des fonctions rédigées par IA](#7-charte-des-fonctions-rédigées-par-ia)
8. [Sources de données](#8-sources-de-données)
9. [Mesurer le succès](#9-mesurer-le-succès)
10. [Décisions](#10-décisions)
11. [Historique](#11-historique)

---

## 1. En bref

Hemiscope montre aujourd'hui ce que les députés **disent** en séance et le confronte à ce qu'ils **votent**.
L'étape suivante consiste à mettre **le texte de loi au centre** : savoir ce qui va être débattu, ce qui est en jeu,
qui a dit et voté quoi, et ce que devient la loi après le vote. Le travail du député (initiatives, amendements,
questions, participation) et le rapport de force parlementaire viennent ensuite. Les synthèses rédigées par IA
arrivent en dernier, une fois le socle factuel en place, et sous des règles strictes.

| Phase | Contenu | Risque |
| --- | --- | --- |
| 0. Socle de données | Amendements, agenda, questions, le dossier législatif comme pivot | — |
| 1. Le texte au centre | Fiche texte, agenda et mémoire du sujet, suivre un texte ou un thème et « Mon fil », pédagogie, journal des corrections, jauges des votes et des textes | 🟢 |
| 2. Qui fait quoi | Activité du député, contrôle du gouvernement, sujets et attention par période, application des lois, indicateurs de procédure, scrutins en clair, circonscription, participation, déontologie et déclarations d'intérêts, Sénat, répertoire des lobbyistes, lobbying et fabrique de la loi | 🟢 🟡 |
| 3. Synthèses et mise en regard | Parole face aux votes (étendue), éclairages sourcés, contexte d'un texte, synthèse de l'activité d'un député, questions en langage naturel, intérêts déclarés en rapport avec un texte, amendements quasi identiques entre groupes | 🟡 🟠 |

Ce qui est écarté, et pourquoi (détail au § 5.5) : le fact-checking « vrai / faux » (remplacé par des éclairages
sourcés, sans verdict), toute note ou tout classement de députés, l'activité des collaborateurs, la recherche web
ouverte pour contextualiser un texte.

---

## 2. Ce qui guide les choix

### 2.1 La charte existante

Ces règles sont déjà publiques (pages Méthode et Qui sommes-nous). Toute évolution doit les respecter.

1. Uniquement des sources officielles ; chaque chiffre renvoie à sa source.
2. Les mêmes règles pour tous les députés et tous les groupes.
3. Une méthode automatique n'est publiée que si sa précision atteint au moins 85 % sur un échantillon d'au moins 100 résultats. Un modèle d'IA juge chaque résultat de l'échantillon ; une personne relit seulement les cas où le juge contredit la méthode. L'échantillon, le juge et le taux obtenu sont publiés sur la page Méthode.
4. Pas de classement « meilleurs » ou « pires » députés : on montre ce qui est dit et voté, pas un jugement. Exception : l'onglet Assemblée peut trier les député·es selon des faits notés au compte rendu (interruptions, applaudissements, protestations). Ces listes donnent la médiane et un lien vers les extraits comptés ; elles ne portent ni note, ni étiquette, ni jugement sur la qualité du travail d'un·e élu·e.
5. Pas de score de sentiment ni d'étiquette psychologique.
6. Les limites de chaque mesure sont écrites sur la page Méthode.
7. Le compte rendu officiel fait foi ; les erreurs signalées sont corrigées sous 48 heures.

### 2.2 Critères d'évaluation

Chaque cas d'usage est noté de 1 à 5 sur six critères.

| Critère | Question posée |
| --- | --- |
| **C** Compréhension | Un citoyen non initié comprend-il mieux un enjeu après l'avoir vu ? |
| **K** Contrôle | Peut-on demander des comptes grâce à lui (à un député, un groupe, le gouvernement) ? |
| **F** Fiabilité | Repose-t-il sur des données officielles, mesurables, vérifiables par n'importe qui ? |
| **N** Neutralité | Résiste-t-il aux accusations de parti pris, de diffamation ou d'antiparlementarisme ? |
| **R** Réalisabilité | Les données existent-elles, et l'effort est-il raisonnable pour une petite équipe ? |
| **D** Différenciation | Apporte-t-il plus que NosDéputés, Datan, La Fabrique de la loi, Légifrance ou le site de l'Assemblée ? |

Classes de risque :

- 🟢 **Sûr** : F et N valent au moins 4. Données officielles, aucun jugement.
- 🟡 **Sûr avec garde-fous** : F ou N vaut 3 ; une règle explicite, écrite sur la page Méthode, ramène le risque à un niveau acceptable.
- 🟠 **Exposé** : le cas dépend d'une génération de texte ou d'un cadrage éditorial. Il n'est lancé qu'avec les conditions du § 7.
- 🔴 **Écarté** : le risque ou le coût l'emporte sur la valeur, ou le cas contredit la charte.

---

## 3. Diamant 1 : le problème

### 3.1 Découvrir : qui, et à quel moment

| Public | Ce qu'il cherche | Ce qui le bloque aujourd'hui |
| --- | --- | --- |
| Électeur occasionnel | Comprendre un texte dont parle l'actualité ; savoir ce que fait son député | Intitulés illisibles, aucune vue d'ensemble d'un texte |
| Journaliste (PQR, national) | Angles locaux, chiffres sourcés, rapidement | Données éparpillées entre Assemblée, Sénat et Légifrance |
| Association, ONG, syndicat, fédération professionnelle | Savoir quand un texte passe, qui le soutient, ce qui a été modifié | L'agenda est découvert trop tard pour agir |
| Enseignant, étudiant | Comprendre la fabrique de la loi sur un cas réel | Le parcours d'un texte reste abstrait |
| Élu, collaborateur | Vérifier comment il est présenté, corriger une erreur | Pas de canal de réponse visible |
| Chercheur, data-journaliste | Réutiliser des données propres et documentées | Les données dérivées ne sont pas publiées |

Les moments qui comptent : **avant** un débat (le texte est inscrit à l'ordre du jour), **pendant** (polémique,
49.3, nuit d'amendements), **juste après** le vote, **des mois après** (la loi s'applique-t-elle ?), et **avant
une élection** (le bilan).

### 3.2 Découvrir : les frictions

| # | Friction |
| --- | --- |
| F1 | On découvre un texte quand il est déjà voté : l'agenda n'est pas visible du grand public. |
| F2 | Les intitulés des scrutins sont illisibles (« l'amendement n° 39 de M. X à l'article 2 »). |
| F3 | On ne sait pas ce qu'un texte change concrètement par rapport au droit existant. |
| F4 | On ne sait pas où en est un texte : navette, CMP, Conseil constitutionnel, décrets. |
| F5 | Les médias retiennent les clashs, pas les arguments de chaque camp. |
| F6 | Difficile de distinguer le travail parlementaire réel de la communication. |
| F7 | Les chiffres de présence circulent sans contexte et nourrissent l'antiparlementarisme. |
| F8 | On ne sait pas qui ralentit un débat, ni comment : obstruction ou droit d'amendement ? |
| F9 | Les affirmations faites en séance ne sont jamais confrontées aux faits. |
| F10 | Après le vote, personne ne vérifie que la loi est appliquée (décrets). |
| F11 | Aucune mémoire : le même sujet a été débattu deux ans plus tôt, et personne ne s'en souvient. |
| F12 | Méfiance envers les outils qui se disent neutres : qui est derrière, avec quelle méthode ? |
| F13 | Le gouvernement aussi doit rendre des comptes (questions restées sans réponse, 49.3). |
| F14 | Mon député parle-t-il de ma circonscription ? |

### 3.3 Définir : six questions

| # | Comment pourrions-nous… | Frictions |
| --- | --- | --- |
| Q1 | …permettre à chacun de savoir ce qui va être décidé, assez tôt pour s'en saisir ? | F1, F11 |
| Q2 | …rendre un texte compréhensible (enjeux, arguments, issue, suites) sans prendre parti ? | F2, F3, F4, F5, F10 |
| Q3 | …donner une image fidèle et complète du travail d'un député, sans le noter ? | F6, F7, F14 |
| Q4 | …rendre visibles les rapports de force et les procédures, sans juger leur légitimité ? | F8, F13 |
| Q5 | …confronter la parole aux faits de façon vérifiable et difficilement contestable ? | F9 |
| Q6 | …rendre l'outil lui-même contrôlable ? | F12 |

---

## 4. Diamant 2 : les solutions

### 4.1 Développer : 65 cas d'usage, critiqués un par un

Les cas 62 et 63 ont été ajoutés après la première version (§ 4.2.1).

#### Q1. Anticiper ce qui va être décidé

| # | Cas d'usage | Critique | Verdict |
| --- | --- | --- | --- |
| 1 | Agenda de la séance publique des semaines à venir (ordre du jour fixé par la Conférence des présidents) | Donnée officielle et simple. Condition de tout le reste : on ne contrôle pas ce qu'on découvre après coup. | ✅ R3 |
| 2 | Agenda des commissions (auditions, examen des textes, rapporteurs nommés) | Utile aux associations et aux journalistes ; moins lisible pour le grand public. | ✅ R3, second niveau |
| 3 | Pour chaque texte inscrit, la mémoire du sujet : débats, scrutins et textes antérieurs sur le même thème, XVIe législature comprise | Exploite ce qu’Hemiscope sait déjà faire (thèmes, extraits). Sources internes et officielles. | ✅ R3 |
| 4 | Recherche web approfondie automatique (« deep search ») sur chaque texte | Choisir les sources est un choix éditorial ; hallucinations ; résultat non reproductible ; coûteux. | ❌ remplacé par 5 |
| 5 | Synthèse de contexte à partir d'un corpus fermé de sources institutionnelles (exposé des motifs, étude d'impact, avis du Conseil d'État, rapport de commission) | Très forte valeur de compréhension. La génération de texte doit être encadrée. | 🔁 R5 |
| 6 | Alerte « un texte qui vous intéresse arrive en séance » (par texte ou par thème) | Prolonge « Suivre mon député ». Aucun risque éditorial. | ✅ R4 |
| 7 | Export calendrier (ICS) | Confort pour les journalistes ; faible coût, faible impact. | ⏸ |
| 8 | Prédire l'issue d'un vote | Spéculatif ; peut influencer ; les erreurs seraient très visibles. | ❌ |
| 9 | « Ce que ce texte change pour vous » (simulateur individuel) | Impossible à faire juste sans expertise texte par texte. Une erreur devient de la désinformation. | ❌ |
| 10 | Pétitions de l'Assemblée et consultations ouvertes sur le même sujet | Donne un levier d'action ; secondaire. | 🟡 partiel : pétitions de l'Assemblée, rattachées par la commission saisie (décembre 2026) |

#### Q2. Comprendre un texte

| # | Cas d'usage | Critique | Verdict |
| --- | --- | --- | --- |
| 11 | Fiche texte unique : parcours (dépôt, commission, séance, Sénat, CMP, Conseil constitutionnel, promulgation), procédure, issue | Pivot de tout le reste. Données 100 % officielles, déjà téléchargées. | ✅ R1 |
| 12 | Qui a voté quoi : vote sur l'ensemble et scrutins clés du texte, par groupe et par député | Déjà calculé par scrutin ; il manque la vue par texte. | ✅ R1 |
| 13 | Ce que chaque groupe en a dit : explication de vote de chaque groupe, extraits sourcés | L'atout propre d’Hemiscope. Exige une règle de sélection identique pour tous les groupes. | ✅ R1 |
| 14 | Scrutins en clair : l'objet de l'amendement (exposé sommaire de son auteur) et l'article visé à la place de « amendement n° 39 » | Lève un obstacle majeur (F2). L'exposé sommaire est l'argument de l'auteur : il doit lui être attribué. | 🔁 R16 |
| 15 | Avant / après : les articles de code modifiés par la loi (Légifrance) | Forte valeur, mais versions consolidées difficiles à aligner. | ⏸ |
| 16 | Résumé IA du texte | Même risque et même corpus que le cas 5 : fusionné. | 🔁 R5 |
| 17 | Glossaire contextuel (49.3, CMP, navette, niche, temps législatif programmé, irrecevabilité…) | Faible coût, forte compréhension, aucun risque. | ✅ R14 |
| 18 | « Comment se fait une loi », illustré par le parcours réel du texte consulté | Pédagogie concrète, utile aux enseignants. | ✅ R14 |
| 19 | Après le vote : décision du Conseil constitutionnel (censures), promulgation au Journal officiel, décrets d'application attendus et publiés | Contrôle de l'exécutif, données officielles (Légifrance). | ✅ R2 |
| 20 | La position du Sénat sur le même texte (data.senat.fr) | Complète la navette ; seconde source, autre format. | ⏸ |
| 21 | Arguments pour et contre générés par IA | Faux équilibre ; risque d'inventer des arguments que personne n'a tenus. Le cas 13 donne les arguments réellement prononcés. | ❌ |
| 22 | Version facile à lire et à comprendre (FALC), ou audio | Utile, mais demande une relecture humaine par texte. | ⏸ |

#### Q3. Le travail d'un député

| # | Cas d'usage | Critique | Verdict |
| --- | --- | --- | --- |
| 23 | Initiatives : propositions de loi déposées et cosignées, et leur sort | Factuel, dans les dossiers législatifs. | ✅ R6 |
| 24 | Amendements déposés et adoptés, texte par texte | Factuel. Compter récompense le volume : montrer le sort, signaler les séries. | ✅ R6 |
| 25 | Questions écrites et orales, avec ou sans réponse du gouvernement | Factuel ; sert aussi au contrôle du gouvernement. | ✅ R6, R11 |
| 26 | Fonctions : commissions, rapporteur, présidence, gouvernement, changements de groupe | Indispensable pour lire n'importe quel chiffre d'activité. | ✅ R6 |
| 27 | Synthèse IA « engagement et initiatives » | Un portrait est toujours un cadrage. Faisable sous gabarit strict. | 🔁 R7 |
| 28 | Participation aux scrutins, y compris par délégation | Le champ `parDelegation` existe dans chaque scrutin. Sujet sensible (F7). | ✅ R8 |
| 29 | Présence en commission | Contrôle réel, mais la donnée doit d'abord être validée. | 🔁 R8 |
| 30 | Activité des collaborateurs | Aucune activité publique attribuable : les collaborateurs ne votent pas et ne siègent pas. Salariés de droit privé : traitement de données personnelles injustifiable. | ❌ |
| 31 | Score global d'assiduité, classement des députés | Contraire à la charte. Un indicateur publié devient un objectif (loi de Goodhart) : questions et amendements gonflés. | ❌ |
| 32 | « Sa circonscription dans ses interventions » : mentions des communes de la circonscription en séance et dans les questions | Angle local inédit, la table des communes existe déjà. | ✅ R9 |
| 33 | Réseau des cosignatures entre groupes | Montre le travail transpartisan ; secondaire. | ⏸ |
| 34 | Liens vers les déclarations HATVP et le registre des déports | Transparence officielle ; liens seulement, sans interprétation. | ✅ R15 |
| 35 | Frais de mandat | Non publics. | ❌ |
| 36 | Promesses de campagne comparées aux votes | Programmes non structurés ; l'interprétation serait forcément partisane. | ❌ |
| 37 | Bilan de législature téléchargeable (PDF) par député | Demandé avant une élection, donc sensible. À décider hors période électorale. | ⏸ |
| 38 | « Écrire à mon député » (modèle de message) | Peut devenir un outil de spam ou de harcèlement ; peu différenciant. | ⏸ |

#### Q4. Rapports de force et procédures

| # | Cas d'usage | Critique | Verdict |
| --- | --- | --- | --- |
| 39 | Classer les textes par « obstruction » | Le mot est un jugement : l'obstruction des uns est le droit d'amendement des autres. | 🔁 R10 |
| 40 | Scrutins publics demandés par un groupe sur ses propres amendements | Indicateur factuel : chaque scrutin indique son demandeur et l'amendement visé. | ✅ R10 |
| 41 | Amendements de série (quasi identiques, déposés par le même groupe) | Mesurable par similarité de texte ; seuil à publier. | ✅ R10 |
| 42 | Rappels au règlement, suspensions de séance, motions de procédure (rejet préalable, renvoi en commission) | Lisibles dans les comptes rendus et les scrutins. | ✅ R10 |
| 43 | Outils du gouvernement et de la majorité : procédure accélérée, 49.3, vote bloqué, seconde délibération, temps législatif programmé, irrecevabilités | Sans eux, R10 ne montrerait qu'un camp. La symétrie est indispensable. | ✅ R10, R11 |
| 44 | Questions écrites : délai de réponse par ministère, part restée sans réponse dans le délai du Règlement | Contrôle de l'exécutif, données officielles. | ✅ R11 |
| 45 | Amendements identiques déposés par des groupes différents | Peut signaler une origine commune, mais ne doit jamais l'imputer. Repris le 3 décembre 2026 (§ 4.2.2). | ~~⏸~~ 🔁 R24 |
| 46 | Croisement avec le répertoire des représentants d'intérêts | Imputation d'influence, risque de diffamation. Repris le 3 décembre 2026 sous une forme qui juxtapose des déclarations officielles sans conclure (§ 4.2.2). | ~~❌~~ 🔁 R21, R22, R23 |
| 47 | Coalitions de vote, texte par texte | Intéressant ; Datan propose déjà une approche proche. | ⏸ |
| 63 | Sujets et attention par période : ce qui est déposé, inscrit, débattu et questionné, thème par thème, gouvernement et parlementaires | Les 29 thèmes et leur rattachement existent déjà. Un camembert à 29 parts serait illisible ; le budget écrase l'automne ; un dépôt ne dit rien de l'importance d'un texte. | ✅ R18 |
| 64 | « Mon fil » : une page qui rassemble, comme un fil d'actualité, tout ce que la personne suit (députés, textes, thèmes) : interventions, votes, inscriptions à l'ordre du jour | Prolonge « Suivre mon député » et R4. Aucun contenu éditorial ; l'ordre est chronologique, sans algorithme de recommandation. | ✅ R4 |
| 65 | Poser une question en langage naturel aux données et au corpus des débats | Très forte valeur pour la presse et la recherche. Mais une réponse rédigée à la volée heurte la charte (§ 7, règle 10) : hallucination, non reproductible, coût à chaque question. Forme retenue : la question devient une requête, la réponse est faite de chiffres, de tableaux et d'extraits cités, sans phrase libre. | 🔁 R19 |

#### Q5. La parole face aux faits

| # | Cas d'usage | Critique | Verdict |
| --- | --- | --- | --- |
| 48 | Fact-checking IA de toutes les interventions | Volume énorme, hallucinations, exposition juridique (diffamation), parti pris perçu, non reproductible. | ❌ |
| 49 | Fact-checking éditorial humain, avec verdict | C'est un métier de journaliste : équipe dédiée, code de déontologie, autre exposition juridique. La forme sans verdict est le cas 62. | ❌ |
| 50 | Mettre en regard les affirmations sur des votes (« vous avez voté contre… ») et le scrutin correspondant | Vérifiable par les données de l'Assemblée seules. On montre le scrutin, on ne prononce pas de verdict. | 🔁 R12 |
| 51 | Mettre en regard les chiffres officiels cités (INSEE, budget) et leur source | Utile, mais demande une relecture humaine pour chaque chiffre. | 🔁 R17 |
| 52 | Afficher les vérifications publiées par des médias de fact-checking signataires d'un code reconnu (format ClaimReview) | On cite au lieu de juger, mais la couverture des médias est inégale entre partis. | 🔁 R17 |
| 53 | Écart entre annonce et vote, étendu aux votes sur des articles et des amendements | Prolonge une mesure existante, précise à 98 %. | ✅ R12 |
| 54 | Indice de « probité » ou de « sincérité » | La probité (intégrité, conflits d'intérêts) ne se mesure pas dans un discours. Diffamatoire. | ❌ |
| 62 | Éclairages sourcés : sous une affirmation factuelle, les sources qui l'éclairent (données officielles, synthèses scientifiques, enquêtes de presse, réponse de l'intéressé), toutes citées, sans verdict ni commentaire | On cite au lieu de juger. Mais choisir les affirmations reste un acte éditorial, compter les sources trompe, et les désaccords tiennent souvent aux définitions. | 🔁 R17 |

#### Q6. Un outil lui-même contrôlable

| # | Cas d'usage | Critique | Verdict |
| --- | --- | --- | --- |
| 55 | Journal public des corrections | Preuve de sérieux, coût faible. | ✅ R13 |
| 56 | Droit de réponse vérifié pour les élus (lien de connexion envoyé à leur adresse @assemblee-nationale.fr) | Réutilise le lien magique existant ; désamorce les conflits. | ✅ R13 |
| 57 | Exports CSV et API des données dérivées, sous Licence Ouverte | Permet de vérifier Hemiscope ; sert la presse et la recherche. | ✅ R13 |
| 58 | Date de mise à jour et version de méthode sur chaque chiffre | Indispensable dès qu'un chiffre est cité ailleurs. | ✅ R13 |
| 59 | Comité de relecture pluraliste pour les fonctions rédigées par IA | Garde-fou de R5 et R7. Pas de ressources pour le constituer (décision du 30 novembre 2026) : remplacé par une relecture ouverte, avec des avis partagés et publics. | 🔁 § 7 |
| 60 | Quiz « Qui a dit ? » | Choisir les citations est un choix éditorial ; transforme le débat en jeu. | ❌ |
| 61 | « Quel député vote comme moi ? » | Forte demande avant la présidentielle, mais le choix des questions oriente le résultat. | ⏸ |

### 4.2 Les six idées de départ, passées au crible

| Idée de départ | Ce qui est gardé | Ce qui change | Verdict |
| --- | --- | --- | --- |
| Classer les textes selon les obstructions, en lien avec les scrutins publics demandés sur ses propres amendements | Le classement des textes, et l'indicateur « scrutins demandés sur ses propres amendements », calculable avec les données actuelles : 8 876 des 8 906 scrutins publics de la législature indiquent leur demandeur, et leur objet nomme l'amendement visé | Le mot « obstruction » disparaît. On montre des indicateurs bruts, rapportés au nombre de sièges, avec les outils du gouvernement à côté de ceux de l'opposition. Les textes se trient indicateur par indicateur, sans score composite. | 🟡 R10 |
| Agenda des textes à venir, avec une recherche de contexte systématique | L'agenda et la mémoire interne : débats, scrutins et dossiers antérieurs | L'agenda vient du jeu de données « Agenda » de l'Assemblée (l'équivalent du feuilleton), pas du JORF : le Journal officiel publie les lois une fois promulguées, il sert donc à l'après-vote. La recherche web ouverte est remplacée par un corpus fermé de sources institutionnelles. | 🟢 R3 + 🟠 R5 |
| Garder ce contexte sur chaque texte, avec la décision et qui a voté pour ou contre | Tout | Devient la fiche texte, page pivot du site, prolongée par l'après-vote (Conseil constitutionnel, promulgation, décrets). | 🟢 R1 + R2 |
| Résumé IA neutre de l'engagement et des initiatives de chaque député | L'objectif | D'abord les faits bruts (R6), puis une synthèse rédigée par gabarit fixe, sans IA générative ; une IA ne viendrait qu'ensuite, pour la seule formulation. | 🟢 R6 → 🟠 R7 |
| Fact-checking de chaque intervention pour évaluer la probité des discours | La confrontation de la parole aux faits | Pas de verdict « vrai / faux » ni de note de « probité ». Deux formes : les affirmations sur des votes mises en regard du scrutin réel (R12), et des éclairages sourcés sans verdict (R17, voir § 4.2.1). | 🔴 sous sa forme initiale → 🟡 R12 + 🟠 R17 |
| Assiduité de chaque membre, en recoupant ses participations, celles de ses collaborateurs, aux votes et en commission | Votes et commissions | Les collaborateurs sont exclus (aucune activité publique, données personnelles). Pas de score global ni de classement. La présence en commission est validée (§ 6.1). | 🟡 R8 |

#### 4.2.1 Idées ajoutées après la première version (17 novembre 2026)

| Idée | Ce qui est gardé | Ce qui change | Verdict |
| --- | --- | --- | --- |
| Éclairer ce qui est dit par des études scientifiques et par la concordance de sources journalistiques, toutes citées, y compris celles qui contredisent, sans commentaire ni prise de position | Citer plutôt que juger ; montrer toutes les sources, y compris les démentis | Les affirmations éclairées sont choisies par une règle publique, indépendante de leur contenu. Les sources sont classées par nature, jamais comptées : cinq articles qui reprennent une même enquête ne sont qu'une source. Seules les synthèses scientifiques comptent, pas une étude isolée. La presse vient d'un panel de médias de toutes sensibilités, fixé à l'avance sur des critères de qualité, sans étiquette gauche ou droite. Quand les sources n'emploient pas les mêmes termes (arme ou composant, licence ou livraison), une alerte le signale en citant les mots de chacune et la définition officielle s'il y en a une. Travail éditorial humain, piloté sur une dizaine de cas. | 🟠 R17 |
| Catégoriser les textes et montrer par période, en camembert, les sujets qui occupent le gouvernement et les parlementaires | La vue par période, la distinction entre gouvernement et parlementaires, la lecture en un coup d'œil | Quatre angles plutôt qu'un : ce qui est déposé, inscrit à l'ordre du jour, débattu, et demandé au gouvernement. Des barres triées plutôt qu'un camembert à 29 parts ; un anneau à 6 parts plus « autres » seulement pour l'accueil et les cartes de partage. Le budget est montré à part. | 🟢 R18 |

#### 4.2.2 Idées ajoutées le 3 décembre 2026

Demande de Polo : rendre l'information plus visuelle et plus facile à trier, et inclure une veille sur le lobbying. Spec détaillée, formules et risques : `docs/plans/2026-12-03-jauges-et-veille-lobbying.md`.

| # | Idée | Critique | Verdict |
| --- | --- | --- | --- |
| 66 | Jauge pour, contre, abstention sur chaque scrutin, tri des votes du plus serré au plus consensuel, et par date | Données déjà en base. « Bagarre » est un jugement : à l'écran, « votes les plus serrés ». Un scrutin de nuit à 12 contre 11 ne doit pas passer devant tout : seuil de votants par défaut. | ✅ R20 |
| 67 | Jauge « débattu » sur chaque texte (jours de séance, interventions, scrutins publics), tri par niveau de débat et par date | Score en rangs centiles à poids égaux, pour que le budget n'écrase pas tout ; les trois chiffres bruts restent affichés. Mesure un volume, pas l'importance d'un texte. | ✅ R20 |
| 68 | Répertoire des lobbyistes déclarés à la HATVP, recherche par lobbyiste, secteur, client, type d'action, et budget de lobbying par thème | Open data officiel, nocturne. Dépenses par tranches : toujours une fourchette. Les fiches ne nomment ni la personne rencontrée ni l'amendement : pas de « rendez-vous » nominatif possible. | 🟡 R21 |
| 69 | Lier les lobbyistes aux textes et aux amendements, cartographier les secteurs qui pèsent sur un texte, y joindre auditions et contributions annexées | Le texte visé n'est qu'en texte libre : rapprochement automatique soumis au protocole de validation (85 %). Décalage d'un an des déclarations. | 🟡 R22 |
| 70 | Déclarations d'intérêts et d'activités (DIA) sur la fiche député | Officiel et déjà prévu en lien (R15) : on affiche le contenu, sans commentaire. | 🟢 R15 |
| 71 | Repérer des conflits d'intérêts potentiels en croisant votes, amendements et DIA | Le mot « conflit » impute. Forme retenue : « intérêts déclarés en rapport avec ce texte », seulement quand trois déclarations officielles se rejoignent sur la même organisation, ou sur le même secteur pour un intérêt encore détenu ; AIPD et relecture juridique avant mise en ligne. | 🟠 R23 |
| 73 | Interroger les données d'Hemiscope depuis Claude ou un autre assistant, par un connecteur MCP, avec un skill qui apprend la méthode (lire un scrutin, précautions sur le lobbying, citer les sources) | Canal vers journalistes et associations. Lecture seule, requêtes préparées, chaque résultat avec sa source. Ajouté le 3 décembre 2026. | 🟡 R25 |
| 72 | Détecter les « amendements clés en main » : rédactions quasi identiques entre groupes, comparaison avec les publications des lobbyistes | Mesurable sans IA (MinHash, seuil publié). Ne jamais imputer une source externe. Les livres blancs pris sur les sites des lobbyistes heurtent la règle 1 (sources officielles) : d'abord les contributions publiées par l'Assemblée. | 🟠 R24 |
| 74 | Budget : une page « Où vont 1 000 € de dépenses de l'État » et une page par mission, avec ce que la Cour des comptes constate (notes, recommandations citées) et ce que les député·es proposent par amendement | Aucune IA : extraction, comptage et citation. La Cour constate, Hemiscope relie ; aucun classement de missions, de groupes ni de député·es ; recommandations cachées tant que la précision mesurée n'atteint pas 85 %. Ajouté le 10 décembre 2026. | 🟡 R26 |

### 4.3 Livrer : les 19 cas retenus

| Réf. | Cas retenu | Issu de | Risque | Phase |
| --- | --- | --- | --- | --- |
| R1 | Fiche texte : parcours, votes, ce que chaque groupe en a dit | 11, 12, 13 | 🟢 | 1 |
| R2 | Après le vote : Conseil constitutionnel, promulgation, application | 19 | 🟢 | 1 (étapes), 2 (décrets) |
| R3 | Agenda et mémoire du sujet | 1, 2, 3 | 🟢 | 1 |
| R4 | Suivre un texte ou un thème, et « Mon fil » | 6, 64 | 🟢 | 1 |
| R5 | Contexte et enjeux d'un texte, à partir d'un corpus fermé | 5, 16 | 🟠 | 3 |
| R6 | Activité parlementaire du député | 23 à 26 | 🟢 | 2 |
| R7 | Synthèse de l'activité d'un député | 27 | 🟠 | 3 |
| R8 | Participation aux scrutins et en commission | 28, 29 | 🟡 | 2 |
| R9 | Sa circonscription dans ses interventions | 32 | 🟢 | 2 |
| R10 | Indicateurs de procédure par texte | 39 à 43 | 🟡 | 2 |
| R11 | Contrôle du gouvernement | 43, 44 | 🟢 | 2 |
| R12 | Parole face aux votes, étendue | 50, 53 | 🟡 | 3 |
| R13 | Confiance : corrections, droit de réponse, datation, exports | 55 à 58 | 🟢 | 1 |
| R14 | Pédagogie : glossaire et parcours d'un texte | 17, 18 | 🟢 | 1 |
| R15 | Déontologie : déclarations d'intérêts (HATVP) et registre des déports | 34, 70 | 🟢 | 2 |
| R16 | Scrutins en clair | 14 | 🟡 | 2 |
| R17 | Éclairages sourcés, sans verdict | 51, 52, 62 | 🟠 | 3 |
| R18 | Sujets et attention par période | 63 | 🟢 | 2 |
| R19 | Questions en langage naturel, réponses sourcées | 65 | 🟠 | 3 |
| R20 | Jauges et tris : votes les plus serrés, textes les plus débattus | 66, 67 | 🟢 | 1 |
| R21 | Répertoire des lobbyistes et lobbying déclaré par thème | 68 | 🟡 | 2 |
| R22 | Lobbying et fabrique de la loi | 46, 69 | 🟡 | 2 |
| R23 | Intérêts déclarés en rapport avec un texte | 46, 71 | 🟠 | 3 |
| R24 | Amendements de rédaction quasi identique entre groupes | 45, 72 | 🟠 | 3 |
| R25 | Connecteur MCP en lecture seule et skill Claude | 73 | 🟡 | 2 |
| R26 | Budget : ce que la Cour constate, ce que les député·es proposent | 74 | 🟡 | 2 |

R15 s'étend au contenu des déclarations d'intérêts (cas 70). Depuis le 10 décembre 2026 : 74 cas d'usage, 26 retenus.

---

## 5. Évaluation des cas retenus

### 5.1 Notes

Notes données pour le cas tel qu'il sera construit, garde-fous compris.

| Réf. | Cas | C | K | F | N | R | D | Total /30 | Risque |
| --- | --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| R1 | Fiche texte | 5 | 4 | 5 | 5 | 4 | 4 | **27** | 🟢 |
| R3 | Agenda et mémoire du sujet | 5 | 4 | 5 | 5 | 4 | 4 | **27** | 🟢 |
| R2 | Après le vote | 4 | 5 | 5 | 5 | 3 | 4 | **26** | 🟢 |
| R18 | Sujets et attention par période | 5 | 4 | 5 | 4 | 4 | 4 | **26** | 🟢 |
| R4 | Suivre un texte ou un thème | 3 | 4 | 5 | 5 | 5 | 3 | **25** | 🟢 |
| R9 | Sa circonscription | 4 | 4 | 4 | 4 | 4 | 5 | **25** | 🟢 |
| R11 | Contrôle du gouvernement | 3 | 5 | 5 | 4 | 4 | 4 | **25** | 🟢 |
| R6 | Activité du député | 4 | 5 | 5 | 4 | 4 | 2 | **24** | 🟢 |
| R13 | Confiance | 2 | 4 | 5 | 5 | 5 | 3 | **24** | 🟢 |
| R14 | Pédagogie | 5 | 2 | 5 | 5 | 5 | 2 | **24** | 🟢 |
| R16 | Scrutins en clair | 5 | 3 | 4 | 3 | 4 | 4 | **23** | 🟡 |
| R10 | Indicateurs de procédure | 4 | 4 | 4 | 3 | 3 | 5 | **23** | 🟡 |
| R12 | Parole face aux votes | 4 | 5 | 4 | 3 | 2 | 5 | **23** | 🟡 |
| R15 | Déontologie | 2 | 4 | 5 | 4 | 5 | 1 | **21** | 🟢 |
| R5 | Contexte d'un texte | 5 | 3 | 3 | 3 | 2 | 5 | **21** | 🟠 |
| R8 | Participation | 3 | 5 | 4 | 3 | 3 | 2 | **20** | 🟡 |
| R17 | Éclairages sourcés | 4 | 4 | 3 | 2 | 2 | 5 | **20** | 🟠 |
| R7 | Synthèse du député | 4 | 3 | 3 | 2 | 3 | 4 | **19** | 🟠 |
| R20 | Jauges et tris | 5 | 3 | 5 | 4 | 5 | 3 | **25** | 🟢 |
| R21 | Répertoire des lobbyistes | 4 | 4 | 4 | 3 | 4 | 4 | **23** | 🟡 |
| R22 | Lobbying et fabrique de la loi | 4 | 5 | 3 | 3 | 2 | 5 | **22** | 🟡 |
| R23 | Intérêts déclarés et texte | 3 | 5 | 3 | 2 | 2 | 5 | **20** | 🟠 |
| R24 | Amendements quasi identiques | 3 | 4 | 4 | 2 | 3 | 5 | **21** | 🟠 |
| R25 | Connecteur MCP et skill | 3 | 4 | 5 | 4 | 4 | 5 | **25** | 🟡 |
| R26 | Budget et Cour des comptes | 5 | 5 | 4 | 3 | 4 | 4 | **25** | 🟡 |

### 5.2 🟢 Sûrs et peu critiquables

Ces cas ne reposent que sur des données officielles et ne portent aucun jugement. Ils peuvent être livrés dès que
les données sont intégrées.

**R1. Fiche texte.**
Pourquoi c'est sûr : dossiers législatifs, scrutins et comptes rendus, déjà téléchargés et déjà maîtrisés par le pipeline.
- *« Vos extraits favorisent tel groupe. »* La sélection suit une règle fixe, publiée : l'explication de vote de chaque groupe (le Règlement attribue un orateur par groupe), dans un ordre fixe, avec une longueur plafonnée identique. À défaut, l'intervention du groupe en discussion générale ; à défaut, la mention « aucune prise de parole ».
- *« Ce texte a été adopté au 49.3, il n'y a pas eu de vote. »* La fiche montre la procédure et le scrutin sur la motion de censure qui en découle.

**R2. Après le vote.**
Pourquoi c'est sûr : dates et décisions officielles (les étapes CC-SAISIE, CC-CONCLUSION et PROM-PUB figurent déjà dans les dossiers ; Légifrance pour les décrets).
- *« Vous comptez mal les décrets attendus. »* On reprend l'échéancier d'application publié sur Légifrance tel quel, sans recalcul.

**R3. Agenda et mémoire du sujet.**
Pourquoi c'est sûr : l'ordre du jour est officiel ; la mémoire ne puise que dans le corpus d’Hemiscope.
- *« L'ordre du jour a changé. »* Chaque point indique son état publié (confirmé, éventuel) et la date de mise à jour des données, avec la mention « susceptible d'évoluer » ; rafraîchissement quotidien. La date de la Conférence des présidents n'est presque jamais publiée dans les données : elle n'est affichée que lorsqu'elle existe.
- *« Le rapprochement entre ces textes est arbitraire. »* Chaque lien dit pourquoi il est là : même dossier, même thème du lexique, même code modifié.

**R4. Suivre un texte ou un thème, et « Mon fil ».** Aucun contenu éditorial ; reprend les règles de désabonnement existantes. Le fil est strictement chronologique : pas de tri par popularité ni de recommandation, qui deviendraient un choix éditorial.

**R6. Activité parlementaire du député.**
Pourquoi c'est sûr : des comptes de documents officiels.
- *« Compter récompense le volume et pénalise les présidents de commission ou les anciens ministres. »* Pas de classement ; le sort des textes et des amendements est montré (adoptés sur déposés) ; les fonctions sont affichées en tête de fiche ; les amendements de série sont signalés ; la médiane de l'hémicycle sert seulement de repère.
- *« NosDéputés le fait déjà. »* C'est vrai en partie ; la vue reste nécessaire pour R7 et pour une fiche complète.

**R9. Sa circonscription dans ses interventions.**
- *« Faux positifs (communes nommées Vertus, Mars, Saint-Denis…). »* Correspondance exacte avec majuscule, désambiguïsation par le département, liste d'exclusion, précision mesurée sur un échantillon d'au moins 100 mentions (juge IA, relecture humaine des seuls désaccords, règle 3 du § 2.1) : publication à partir de 85 %.
- *« Vous suggérez qu'un député doit parler de sa circonscription. »* Un député représente la Nation entière : la page le dit, et aucun « taux de mention » n'est comparé entre députés.

**R11. Contrôle du gouvernement.**
Pourquoi c'est sûr : données officielles, et la critique vise aussi l'exécutif, ce qui équilibre l'ensemble.
- *« Une question sans réponse n'est pas toujours la faute du ministère. »* Les statuts officiels (retirée, caduque, signalée) sont distingués ; le délai suit la règle du Règlement (art. 135 : un mois, prolongeable d'un mois) ; les changements de gouvernement sont indiqués.

**R13. Confiance.**
- *« Le droit de réponse sert à faire pression. »* La réponse est publiée à côté de la donnée ; la donnée ne change que si elle est factuellement fausse, et la correction est inscrite au journal public.

**R14. Pédagogie.** Définitions reprises des fiches officielles de l'Assemblée, citées.

**R15. Déontologie.** Liens vers les documents officiels, sans aucune interprétation.

**R18. Sujets et attention par période.**
Pourquoi c'est sûr : des comptes de données officielles, classés par les 31 thèmes publics du lexique, dont la précision est déjà mesurée (98,9 %).
- *« Votre classement thématique est arbitraire. »* Le lexique est public ; chaque part est cliquable et mène à la liste des textes ou des interventions qu'elle compte.
- *« Le budget écrase tout. »* D'octobre à décembre, le PLF et le PLFSS occupent l'essentiel du temps de séance : le budget est montré à part, et on peut l'exclure.
- *« Vous suggérez que le gouvernement confisque l'ordre du jour. »* On montre côte à côte ce que déposent les députés et ce que dépose le gouvernement. Le cadre de l'article 48 de la Constitution (deux semaines sur quatre réservées au gouvernement, une au contrôle, un jour par mois aux groupes d'opposition et minoritaires) est expliqué dans le glossaire (R14), sans commentaire.
- *« Un texte déposé n'est pas un texte important. »* La vue le dit : sur la législature, 2 118 propositions de loi ordinaires ont été déposées contre 73 projets de loi ordinaires, et la plupart des propositions ne sont jamais débattues. C'est justement l'écart que la vue rend visible.

### 5.3 🟡 Sûrs avec garde-fous

**R8. Participation aux scrutins et en commission.**
Risques : antiparlementarisme ; la présence en séance n'est pas publique (la page Méthode le dit déjà) ; la donnée de commission n'est pas encore validée.
Garde-fous :
- Ni score global, ni classement, ni le mot « absentéisme ».
- Les scrutins solennels sont distingués des scrutins ordinaires ; les votes par délégation sont affichés ; les causes officielles (membre du gouvernement, présidence de séance) sont exclues du calcul.
- Présence en commission publiée seulement après validation, avec une concordance d'au moins 95 % avec les comptes rendus de commission. Le seuil est plus haut que la règle générale, car le sujet est sensible. Le spike 0.5 a mesuré plus de 99,9 % (§ 6.1).
- Encadré « Ce que ce chiffre ne dit pas » : mission, maladie, travail en circonscription, délégation.
- Collaborateurs exclus.

**R10. Indicateurs de procédure par texte.**
Risques : lecture partisane ; tentation de désigner un « groupe obstructeur ».
Garde-fous :
- Intitulé « Comment le texte a été débattu ». Le mot « obstruction » n'est jamais employé.
- Les indicateurs de l'opposition (amendements, séries, scrutins demandés, rappels au règlement, motions) et ceux du gouvernement et de la majorité (procédure accélérée, 49.3, vote bloqué, seconde délibération, temps législatif programmé, irrecevabilités) sont toujours affichés ensemble.
- Chiffres rapportés au nombre de sièges du groupe.
- Les textes se trient par un indicateur choisi par le visiteur ; il n'y a pas de score composite.
- L'indicateur « scrutins demandés sur ses propres amendements » n'est publié qu'après vérification sur un échantillon : la correspondance entre le demandeur et l'auteur de l'amendement doit être juste dans au moins 95 % des cas.

**R12. Parole face aux votes, étendue.**
Risques : détection erronée d'une affirmation ; image de tribunal.
Garde-fous :
- On montre, on ne juge pas : ni « vrai », ni « faux ». La phrase, le scrutin et le résultat par groupe sont affichés côte à côte.
- Seules les affirmations dont la correspondance avec un scrutin est univoque (même texte, même groupe visé) sont retenues.
- Précision mesurée d'au moins 90 % avant publication.
- Droit de réponse de l'élu (R13).

**R16. Scrutins en clair.**
Risque : l'exposé sommaire est l'argument de l'auteur, présenté à un endroit qui se veut neutre.
Garde-fous : mention « selon son auteur » ; sort de l'amendement et, quand la donnée existe, avis de la commission et du gouvernement ; aucune reformulation par IA sans relecture.

### 5.4 🟠 Exposés : seulement aux conditions du § 7

**R5. Contexte et enjeux d'un texte.**
Risques :
- Hallucination.
- Cadrage : ce qu'on choisit de dire est déjà un choix.
- **Biais structurel** : un projet de loi arrive avec une étude d'impact et un avis du Conseil d'État, une proposition de loi non. Le contexte d'un texte du gouvernement reprendrait donc surtout le cadrage du gouvernement, et celui d'un texte de l'opposition serait plus pauvre.

Garde-fous :
- Chaque information est attribuée à son origine : « selon le Gouvernement (étude d'impact) », « selon la commission (rapport) », « selon les auteurs (exposé des motifs) ».
- Les arguments des groupes viennent de R1 (prononcés et cités), jamais générés.
- Corpus fermé, une source par phrase, vérification automatique puis relecture humaine avant toute première publication.

Conditions de lancement : 30 textes de test dont autant de propositions que de projets, aucune phrase sans appui dans sa source sur cet échantillon, relecture ouverte (§ 7, règle 11) sur cet échantillon. *Levée le 1er décembre 2026 : publication sans relecture humaine, voir ci-dessous.*

*État au 30 novembre 2026.* Une première version est écrite (`describe_texts.py`, onglet « Textes ») : une fiche par texte assez débattu, générée une fois par texte et version du prompt, avec « Ce que prévoit le texte » (phrases adossées à la présentation en séance) et « Questions en débat » (question neutre, puis citations exactes de groupes différents, jamais de position résumée). Écarts avec ce paragraphe : le corpus se limite aux débats (exposés des motifs, études d'impact et rapports ne sont pas encore intégrés, donc le biais Gouvernement/opposition ci-dessus n'est pas levé : un projet est présenté par un ministre, une proposition par son rapporteur) ; et les conditions de lancement ne sont pas remplies. Les fiches restent donc invisibles tant qu'une personne ne les a pas relues (`themes/texts_review.json`, ou `TEXTS_SHOW_UNREVIEWED=1` pour les voir avant relecture). L'échantillon à relire est produit à chaque exécution de « Refresh data » (artefact `texts-review`). Échéance : pas de nouvelle fonction rédigée par IA dans les huit semaines avant le premier tour de la présidentielle, soit vers la mi-février 2027.

*Décisions du 1er décembre 2026 (version 2 du prompt).*
- **Modèle** : DeepSeek V4.1 Flash, par le point d'accès standard d'OpenRouter, en lot chaque soir (workflow « Describe texts », 20 textes au plus par soir : la version 2 coûte environ 0,07 $ par texte, dont 0,055 $ pour le juge, mesuré sur 5 textes le 1er décembre 2026, soit 45 $ par mois au plus, sous le plafond de 50 $) ; le contrôle est fait par un autre modèle, Claude Sonnet 5.5. Choix fait après un comparatif sur 27 textes, avec le même juge : DeepSeek garde 72 % des éléments rédigés contre 59 % pour Mistral Large 4, avec deux fois moins de phrases non appuyées par leur source (15 contre 33), pour 0,005 $ par texte contre 0,027 $ (`compare_text_models.py`, workflow « Compare text models »).
- **Map-reduce** : même avec un contexte d'un million de tokens, la précision baisse au milieu des longs textes. Chaque passage de la présentation et les interventions de chaque groupe sont donc lus dans un appel séparé ; les phrases sont ensuite choisies, et les points de divergence tirés du seul matériau déjà vérifié. Le modèle ne réécrit rien à l'étape de synthèse : il choisit.
- **Format symétrique** : la même grille pour chaque groupe, dans le même ordre : « Thèse défendue », « Arguments factuels avancés », « Amendements ou mesures proposées », puis « Points de divergence » entre groupes. Pour rester dans la règle ci-dessus (« jamais de position résumée »), chaque rubrique est remplie de **citations exactes**, vérifiées mot pour mot, ou marquée « non abordé » ; le juge vérifie en plus que chaque citation relève bien de sa rubrique.
- **Température 0** et consigne d'ancrage dans chaque prompt : « utilise uniquement le texte fourni ; si une information est absente, indique-le » (rubrique vide plutôt que comblée).
- **Mots interdits** : les expressions juridiques qui contiennent un mot de la liste sans porter d'appréciation (« entités importantes » de la directive NIS 2, « monument historique »…) sont sorties du contrôle, par une liste publique (`themes/allowed_expressions.txt`).
- **Publication sans relecture humaine** (décision de Polo, 1er décembre 2026 : « c'est un outil, pas un journal ») : les fiches sont publiées dès qu'elles passent les contrôles automatiques et le juge. Chacune porte en tête la mention « Fiche générée par IA, sans relecture humaine. Elle peut contenir des erreurs et n'engage pas Hemiscope » ; seules les interventions citées font foi. Le bouton « Signaler une erreur » sert de relecture : une fiche fautive est retirée par la liste `rejected` de `themes/texts_review.json`. `TEXTS_SHOW_UNREVIEWED=0` cache toutes les fiches non approuvées d'un coup si besoin. Cela remplace, pour R5, la relecture ouverte de sept jours (règle 11) et la relecture d'échantillon. Limite à connaître : une mention ne retire pas la responsabilité d'éditeur du site sur ce qu'il publie ; le format en citations exactes, vérifiées mot pour mot, est ce qui réduit réellement le risque.
- **Contexte autour du texte, en trois couches** (demande de Polo, 1er décembre 2026 : expliquer Sala, Salia, Lavender, Gospel, l'actualité, les enjeux). L'IA ne rédige jamais l'état de l'art elle-même (règle 10) ; elle repère et cite. (1) *Glossaire tiré des débats* : un terme technique repéré dans la fiche est suivi de la phrase d'un député qui le définit, avec son auteur ; à faire dans la version 3 du prompt, sans dépendance. (2) *Documents officiels du dossier* : rapport de commission, étude d'impact, avis du Conseil d'État, cités par extraits, jamais résumés ; dépend du chantier 0.4 (dossiers législatifs) et entre dans l'index FTS5 de R19. Beaucoup de ces documents sont des PDF : c'est la condition prévue pour rouvrir la question de RAGFlow. (3) *Ce qui sort du Parlement* (actualité, faits absents du débat) : relève de R17, panel de sources fixé à l'avance, lien et courte citation ; **publié sans relecture humaine, par une règle d'exhaustivité** (décision de Polo, 1er décembre 2026) : on ne choisit pas les articles, on interroge tout le panel et tout ce qui sort est inclus. Le choix restant est donc celui du panel lui-même, à publier avec ses critères, et l'ordre d'affichage, qui doit être mécanique (date, puis source) et donner le compte total des résultats. Mention IA et « Signaler une erreur » comme pour les fiches. À reprendre dans la décision 8 du § 10, qui prévoyait une sélection des affirmations.
- Reste à faire : l'équilibre entre propositions et projets reste à mesurer (le comparatif ne l'assurait pas).

*État au 29 décembre 2026 : couche (2) commencée, sans IA.* Chaque fiche texte ouvre sur « Le texte en bref » : les premiers paragraphes de l'exposé des motifs du premier texte déposé, mot pour mot, coupés à la fin d'une phrase (600 à 900 signes environ), attribués « Selon le Gouvernement (exposé des motifs) » ou « Selon l'auteur du texte (exposé des motifs) », avec un lien vers le document entier. La même règle vaut pour les projets et les propositions, quel que soit le groupe de l'auteur : on prend le premier texte déposé, à l'Assemblée (HTML des données ouvertes) ou au Sénat quand le texte y a été déposé d'abord (page de l'exposé sur senat.fr, choix de Polo du 29 décembre 2026). Sans exposé lisible, pas de bloc. Mesuré le 29 décembre 2026 : 296 fiches sur 329 ont un extrait ; les autres sont surtout des lois de finances (exposé article par article) et des textes dont la page HTML ne contient pas l'exposé. L'étude d'impact et l'avis du Conseil d'État ne sont pas repris : ils n'existent que pour les projets. Le glossaire (R14) explique aussi les sigles des politiques publiques (Anru, NPNRU, PNRU, QPV, RSA…), chacun développé, défini en une phrase et relié à sa source officielle.

**R7. Synthèse de l'activité d'un député.**
Risques : un portrait est toujours un jugement ; longueurs inégales ; hallucination ; sensibilité en période électorale.
Garde-fous, en deux temps :
- **R7a**, synthèse par gabarit, sans IA générative : des phrases fixes remplies par les données de R6 (« Depuis juillet 2024, X est intervenu 143 fois en séance, surtout sur la santé (38 %) et l'agriculture (21 %). Il a déposé 4 propositions de loi, dont 1 adoptée… »). Zéro hallucination possible, même forme pour les 577 députés.
- **R7b**, éventuellement : une IA reformule le gabarit pour le rendre plus fluide, sans rien y ajouter. Une vérification automatique s'assure que chaque nombre et chaque nom figurent dans les données, et une liste publique d'adjectifs interdits (actif, discret, engagé, combatif…) s'applique.

Pas de lancement dans les semaines qui précèdent un scrutin national.

**R17. Éclairages sourcés, sans verdict.**
Principe : sous une affirmation factuelle prononcée en séance, afficher les sources qui l'éclairent, y compris celles qui la contredisent, sans verdict ni commentaire.
Risques :
- **La sélection** : avec plus de 77 000 interventions, choisir lesquelles éclairer est l'acte éditorial principal. Si on éclaire surtout le gouvernement, ou surtout un camp, c'est une prise de position, même avec des sources impeccables.
- **Le comptage** : plusieurs médias reprennent souvent une même enquête ou une même dépêche. Afficher cinq articles donne l'illusion de cinq sources. À l'inverse, une étude face à un démenti suggère un équilibre qui n'existe pas forcément.
- **Les définitions** : beaucoup de désaccords portent sur les mots. Sur les exportations d'armement, par exemple : arme ou composant, bien à double usage, licence accordée ou livraison effectuée, matériel destiné à la réexportation. Deux sources contraires peuvent être exactes chacune dans ses termes. Les juxtaposer sans le montrer induit en erreur ; l'expliquer avec nos mots, c'est déjà commenter.
- **Les études** : une étude isolée se trouve pour presque toute thèse.
- **Le droit** : placer le nom d'un élu à côté d'articles qui le contredisent peut se lire comme une insinuation.
- **Le coût** : c'est un travail éditorial humain, qui ne s'automatise pas de façon fiable.

Garde-fous :
- Seulement des affirmations factuelles vérifiables : pas d'opinion, pas de prévision.
- **Règle de sélection publique, indépendante du contenu**, arrêtée le 30 novembre 2026 : sont éligibles les affirmations contestées dans l'hémicycle même (les comptes rendus notent les interruptions comme « C'est faux ! », déjà extraites dans les apartés) **et** celles déjà traitées par un média de vérification signataire d'un code reconnu (IFCN, EFCSN).
- **Les sources sont classées par nature, dans cet ordre** :
  1. données officielles primaires, par exemple le rapport annuel du gouvernement au Parlement sur les exportations d'armement, ou les réponses des ministres aux questions écrites ;
  2. évaluations institutionnelles : Cour des comptes, autorités indépendantes ;
  3. synthèses scientifiques : méta-analyses, expertises collectives (Inserm, GIEC…), statistiques publiques ;
  4. articles des médias du panel (ci-dessous), avec leur source d'origine, les reprises étant regroupées sous elle ;
  5. réponse de la personne ou du ministère concerné.
- **Un panel de médias fixé à l'avance**, et non choisi affirmation par affirmation :
  - **composition par règle, sans choix titre par titre** (décision de Polo, 1er décembre 2026) : (a) tout média certifié Journalism Trust Initiative (RSF), la liste s'allongeant d'elle-même à chaque certification ; au 1er décembre 2026, Radio France (franceinfo, France Inter, France Culture, ici), les 9 quotidiens du groupe EBRA (Le Progrès, Le Dauphiné Libéré, L'Est Républicain, DNA, L'Alsace, Le Républicain Lorrain, Le Bien Public, Le Journal de Saône-et-Loire, Vosges Matin), et, à confirmer titre par titre, France Télévisions, le groupe TF1 et France Médias Monde ; (b) plus la presse reconnue d'information politique et générale (CPPAP), pour équilibrer un panel JTI dominé par le service public et la presse régionale, et parce que le label médias voulu par l'Élysée fin 2025 a été attaqué comme partial : ce critère fait entrer des titres de toutes sensibilités (Le Monde, Le Figaro, Libération, L'Humanité, Mediapart, Valeurs actuelles, le JDD, sous réserve de vérification de la liste). Aucun ajout ni retrait à la main : un titre qui plaît (ou déplaît) n'entre que s'il remplit l'un des deux critères. Le Canard enchaîné, qui ne publie presque rien en ligne, ne peut pas être interrogé. Contrainte pratique : chaque titre doit offrir un flux exploitable (RSS ou plan du site) ; pour les titres payants, seuls le titre, le lien et le chapô sont repris. Les codes IFCN ou EFCSN des cellules de vérification restent un critère de la hiérarchie des sources ;
  - la composition et les critères sont publiés sur la page Méthode, soumis aux avis publics (§ 7, règle 11) avant d'être arrêtés, puis revus au plus une fois par an ; des faits sur chaque média (propriétaire, charte) sont liés depuis la page Méthode (décision du 30 novembre 2026) ;
  - pour chaque éclairage, tout le panel est interrogé, et tout ce qui est trouvé est affiché. Un média qui n'a rien publié est mentionné (« pas d'article trouvé »), sans que l'on fabrique de contrepoint pour équilibrer ;
  - aucune étiquette « gauche » ou « droite » n'est affichée : chaque média contesterait sa case, l'axe gauche-droite écrase d'autres sensibilités, et étiqueter ferait d'un fait une opinion de camp. Le lecteur compare lui-même.
- Ni verdict, ni comptage, ni code couleur. Chaque source est datée.
- **Alerte « termes différents »** : quand les sources n'emploient pas les mêmes mots pour la même chose, une mention le signale.
  - Elle est rédigée comme un constat (« Les sources n'emploient pas les mêmes termes »), suivi des mots exacts de chacune entre guillemets (par exemple « armes » et « composants »). Elle ne dit jamais que « le désaccord porte sur la définition » : ce serait une interprétation, qui pourrait minimiser une vraie contradiction.
  - Quand une définition officielle existe, elle est citée et liée : le Code de la défense pour les matériels de guerre, le règlement européen pour les biens à double usage.
  - Elle est posée par un humain, éventuellement sur suggestion d'une IA, avec la même règle pour tous les camps.
- Compteur public des éclairages par groupe et pour le gouvernement, rapporté au temps de parole.
- Relecture ouverte avant publication (§ 7, règle 11) ; droit de réponse (R13).
- Si une IA aide à trouver des sources, la charte du § 7 s'applique ; le choix final reste humain.

Conditions de lancement : un pilote d'une dizaine de cas, choisis par la règle publique et portant sur des groupes variés, soumis à la relecture ouverte. La méthode est travaillée avec l'équipe de l'USI (décision du 30 novembre 2026). Pas de lancement dans les semaines qui précèdent un scrutin national.

**R19. Questions en langage naturel, réponses sourcées.**
Principe : le visiteur pose une question en français (« Qui a le plus parlé de l'hôpital depuis janvier ? », « Comment le RN a-t-il voté sur les amendements budgétaires ? ») ; une IA la traduit en requête sur les bases d’Hemiscope et en recherche dans le corpus des débats ; la réponse se compose de chiffres, de tableaux et d'extraits cités avec leur lien vers le compte rendu ou le scrutin.
Risques :
- Hallucination, ou requête fausse qui produit un chiffre faux présenté comme exact.
- Questions orientées (« Pourquoi tel groupe ment-il ? ») : l'outil ne doit pas en accepter la prémisse.
- Coût à chaque question, et réponses différentes à la même question.
- Mauvais usage en période électorale : captures d'écran sorties de leur contexte.

Garde-fous :
- Aucune phrase rédigée librement : la réponse n'est faite que de résultats de requête et d'extraits cités, avec une phrase d'introduction fixe.
- La requête et la période sont affichées et modifiables ; chaque chiffre renvoie à la liste de ce qu'il compte.
- Les questions qui portent un jugement ou une opinion sont refusées avec un message neutre, et le refus propose une formulation factuelle.
- **Réservé aux inscrits** (décision du 30 novembre 2026) : 5 questions par mois et par compte connecté, comptées à part des 10 analyses gratuites. Aucun accès anonyme : un visiteur non inscrit est invité à créer un compte.
- **Coupure à 20 $ par mois**, propre à R19 : une fois le montant atteint, les appels s'arrêtent automatiquement ; R19 affiche un message et rouvre le mois suivant.
- Les réponses sont mises en cache par question normalisée, pour qu'une même question donne la même réponse.
- Un bouton « Signaler » sur chaque réponse alimente le journal des corrections (R13).

*Décisions du 1er décembre 2026.*
- **Modèle : Mistral Small 4**, pour l'image et le soutien à l'économie française, appelé directement chez Mistral (hébergement en Europe, sans l'offre Business d'OpenRouter) : 0,15 $ par million de tokens en entrée et 0,60 $ en sortie, soit moins de 0,001 $ pour traduire une question.
- **Recherche dans un corpus élargi** : interventions, textes de loi, fiches de R5, puis coupures de presse. Le modèle traduit la question en requête et en recherche ; la recherche retrouve les passages ; la réponse les affiche cités et liés. La règle 10 du § 7 reste entière : pas de réponse rédigée, même en « chat ». Si l'on veut un jour des réponses rédigées, c'est une modification de la charte, à soumettre d'abord à la relecture ouverte.
- **Moteur de recherche : SQLite FTS5 seul (décision de Polo, 1er décembre 2026).** Un index plein texte SQLite (BM25) dans la base existante : coût serveur et IA nul, résultat reproductible. RAGFlow a été étudié : son API de recherche seule (`/api/v1/retrieval`) ne rédige rien et respecterait la règle 10, mais ses atouts (lecture de PDF complexes, recherche hybride, ingestion de jeux de données, recherche web) ne servent pas ici : le corpus est du XML propre de l'Assemblée, déjà découpé par intervention, sans recherche web ni chaîne d'ingestion. Il demanderait en plus un serveur de 16 Go de mémoire (Elasticsearch ou Infinity, MySQL, MinIO, Redis), soit 20 à 40 € par mois, contre 512 Mo sur Render aujourd'hui. À rouvrir si le corpus s'élargit à beaucoup de PDF (études d'impact, rapports, presse) ou si le jeu de 200 questions montre trop de ratés. Chaîne de recherche prévue : le modèle découpe la question en plusieurs requêtes FTS5 et y ajoute les variantes (préfixes comme `retrait*`, FTS5 n'ayant pas de racinisation française) et les synonymes ; les résultats sont fusionnés ; le modèle reçoit les 30 meilleurs passages (BM25) et en choisit quelques-uns sans les réécrire (reclassement) ; le compte total des occurrences est toujours donné, ce qu'un moteur vectoriel à k voisins ne sait pas faire.
- **Coupures de presse** : seulement les métadonnées, le lien et une citation courte, faute de licence. Le droit voisin des éditeurs de presse (code de la propriété intellectuelle, art. L218-2) interdit de stocker et d'afficher les articles. Elles suivent le panel et les règles de R17, pour ne pas choisir les médias question par question.

Conditions de lancement : un jeu de 200 questions de test avec leurs réponses attendues, publié ; au moins 95 % de réponses exactes sur ce jeu ; une bêta fermée pour journalistes et chercheurs ; relecture ouverte des résultats de l'évaluation. Pas de lancement dans les huit semaines qui précèdent un scrutin national.

### 5.5 🔴 Écartés

| # | Cas | Raison principale |
| --- | --- | --- |
| 4 | Recherche web ouverte pour contextualiser | Choisir les sources est un choix éditorial invisible ; non reproductible. |
| 8 | Prédire l'issue d'un vote | Spéculatif, peut influencer. |
| 9 | Simulateur « ce que ça change pour vous » | Impossible à faire juste à grande échelle. |
| 21 | Arguments pour et contre générés par IA | Faux équilibre ; arguments inventés. |
| 30 | Activité des collaborateurs | Pas d'activité publique ; données personnelles de salariés. |
| 31 | Score ou classement d'assiduité | Contraire à la charte ; effet Goodhart. |
| 35 | Frais de mandat | Non publics. |
| 36 | Promesses de campagne et votes | Interprétation partisane inévitable. |
| ~~46~~ | ~~Croisement avec les représentants d'intérêts~~ | ~~Imputation, diffamation.~~ Repris le 3 décembre 2026 sous une autre forme : R21 à R23 (§ 4.2.2). |
| 48, 49 | Fact-checking automatique ou éditorial, avec verdict | Exposition juridique, volume, parti pris perçu, autre métier. Remplacé par R17, sans verdict. |
| 54 | Indice de « probité » | Non mesurable dans un discours ; diffamatoire. |
| 60 | Quiz « Qui a dit ? » | Sélection éditoriale, ludification du débat. |

---

## 6. Feuille de route

### 6.0 Calendrier et contraintes

- **Novembre 2026** : lancement public. L'automne est la saison budgétaire (PLF, PLFSS) : l'agenda a de la valeur tout de suite.
- **Printemps 2027** : élection présidentielle. Il est recommandé de livrer avant les phases 1 et 2, qui sont factuelles, et de lancer les cas 🟠 après le scrutin.
- **Gel électoral** (décision du 30 novembre 2026) : à partir de huit semaines avant le premier tour, vers la mi-février 2027, aucune nouvelle fonction rédigée par IA ni aucun nouvel éclairage sourcé n'est mis en ligne, et ce jusqu'à la fin du scrutin. Les fonctions factuelles continuent d'être livrées.
- Les phases suivent l'ordre des dépendances ; les trimestres sont indicatifs.
- Effort : **S** (quelques jours), **M** (une à deux semaines), **L** (plus de deux semaines).

### Phase 0. Socle de données (T4 2026)

Prérequis de tout le reste.

- [x] **0.1 Amendements** (`loi/amendements_div_legis/Amendements.json.zip`, environ 365 Mo compressés) : auteur, cosignataires, groupe, texte et article visés, sort, date, premier paragraphe de l'exposé sommaire. Agréger dans `build_analytics_db.py` sans stocker les dispositifs complets : `analytics.sqlite` est reconstruite et publiée par la CI. **L**
  - Fait le 1er décembre 2026 : 154 557 amendements, dont 154 384 reliés à leur dossier (99,9 %). La couverture des auteurs et des groupes sera publiée sur la page Méthode après le premier rafraîchissement hebdomadaire.
- [x] **0.2 Agenda** (`vp/reunions/Agenda.json.zip`, environ 9 Mo). Fait le 17 novembre 2026.
  - `build_agenda_db.py` écrit `analysis_outputs/agenda.sqlite` (schéma `agenda_schema.sql`) en quelques secondes, en lisant directement l'archive. La base contient les séances et réunions de commission avec leur état, les points de l'ordre du jour et le dossier visé par chacun, ainsi que les présences en commission (présent, excusé, absent).
  - Volume au 17 novembre 2026 : 8 367 réunions, 6 531 points, 3 298 liens vers un dossier, 193 148 présences. La base pèse 26 Mo, 4,4 Mo compressée.
  - `.github/workflows/refresh-agenda.yml` la reconstruit chaque jour et la publie sur la release `data` (`agenda.sqlite.gz`), après un contrôle de volume.
  - Tests : `tests/test_build_agenda_db.py`.
  - Le serveur ne la lit pas encore : R3 décidera comment Render récupère le fichier quotidien, par un téléchargement au démarrage puis à intervalle régulier, ou par un redéploiement quotidien.
  - Constats :
    - Le jeu annonce aussi les séances du Sénat : 160 sur 1 166. On filtre les séances de l'Assemblée par `organ_type = 'ASSEMBLEE'`.
    - 629 des 634 séances passées de l'Assemblée se rattachent à leurs interventions dans `analytics.sqlite` (`report_ref = session_uid`). Les 5 autres n'ont aucune intervention extraite, comme la séance d'ouverture du 18 juillet 2024.
    - 32 doublons dans les listes de présence de la source ; ils sont ignorés.
    - 71 organes, surtout des missions d'information, sont absents du référentiel AMO : leur nom reste vide.
    - La date de la Conférence des présidents n'est presque jamais publiée.
    - Le code de nature des points (`ODJPR`, `ODJAN`, `ODJSN`) est conservé tel quel, sans interprétation.
- [x] **0.3 Questions** (`questions/questions_ecrites`, `questions_gouvernement`, `questions_orales_sans_debat`) : auteur, ministère, dates de question et de réponse, statut. **M**
  - Fait le 1er décembre 2026 : 23 029 questions (20 171 écrites, 1 960 au gouvernement, 898 orales sans débat). La couverture des auteurs sera publiée sur la page Méthode après le premier rafraîchissement hebdomadaire.
- [x] **0.4 Le dossier comme pivot** : table `dossiers` (uid, titre, projet ou proposition, auteurs et cosignataires, procédure accélérée, étapes datées, CMP, saisine et décision du Conseil constitutionnel, promulgation), reliée aux interventions (`speeches.bill_number`), aux scrutins (`votes.dossier_title` vers l'uid) et aux amendements. **M**
  - Fait le 1er décembre 2026 : 3 458 dossiers.
- [x] **0.5 Spike : présence en commission.** Fait le 17 novembre 2026. **Verdict : feu vert pour le volet commissions de R8**, dans le périmètre ci-dessous. Détail au § 6.1.
- [x] **0.6 Spike : XVIe législature.** Fait le 17 novembre 2026. **Verdict : intégrer une mémoire légère, séparée de la base principale**, et non la XVIe entière. Détail au § 6.2.
- [x] **0.7 Documentation** : page Méthode (§ Limites : amendements et questions entrent dans le périmètre) et README (pipeline). **S**
  - Fait le 1er décembre 2026 : la page Méthode affiche un tableau « Couverture des jointures », lu par `GET /api/method` dans la clé `joinCoverage` de la base. Les taux d'auteur et de groupe apparaîtront après le premier rafraîchissement hebdomadaire.

*Fait quand* : la base contient dossiers, amendements, agenda et questions ; des tests Python couvrent les jointures (un scrutin vers son dossier, un amendement vers son auteur et son groupe) ; le taux de couverture de chaque jointure est mesuré et publié sur la page Méthode.

#### 6.1 Résultats du spike 0.5 : présence en commission

Source : `Agenda.json.zip` téléchargé le 17 novembre 2026, comparé aux comptes rendus officiels
(`https://www.assemblee-nationale.fr/dyn/opendata/<compteRenduRef>.html`, rubrique « Membres présents ou excusés »).
Script reproductible : [`scripts/spike_commission_presence.py`](scripts/spike_commission_presence.py) (`uv run python scripts/spike_commission_presence.py . <dossier_cache> 50`).

- **La donnée existe.** Chaque réunion de commission porte `participants.participantsInternes`. Chaque membre de l'organe y figure avec l'une de trois valeurs : `présent`, `absent` ou `excusé`. Les listes couvrent tous les membres, pas seulement les présents : seules 10 listes sur 3 577 ne contiennent que des présents, et elles comptent de 70 à 74 noms pour une commission permanente.
- **Couverture** des 5 914 réunions tenues (confirmées et passées) :

  | Type d'organe | Réunions | Avec liste |
  | --- | --: | --: |
  | Commissions permanentes | 1 806 | 1 802 (99,8 %) |
  | Commissions d'enquête | 833 | 817 (98 %) |
  | Groupes d'amitié | 444 | 441 |
  | Délégations | 140 | 137 |
  | Commissions spéciales | 83 | 71 |
  | CMP | 55 | 54 |
  | Missions d'information | 1 245 | **0** |
  | Organes absents du référentiel AMO | 931 | 39 |

- **Concordance avec les comptes rendus**, sur 50 réunions tirées au hasard (graine fixe). 47 ont pu être comparées : 2 comptes rendus n'ont pas de liste, et un troisième la met sous une forme que l'analyseur ne lit pas.
  - 912 « présent » sur 912 se retrouvent dans la liste des présents du compte rendu. Le seul écart apparent tient au nom suivi du département dans le référentiel AMO (« Alexandra Martin (Alpes-Maritimes) »).
  - 297 « excusé » sur 300 se retrouvent parmi les excusés du compte rendu ; aucun des 1 202 « absent » n'y figure. La distinction entre absent et excusé est donc fiable.
  - 2 vrais désaccords sur environ 2 400 statuts, tous deux dans la même réunion (Affaires étrangères, 21 janvier 2026) : un membre noté absent, l'autre excusé, alors que le compte rendu les cite présents.
  - Au total, 45 réunions sur 47 concordent exactement, et plus de 99,9 % des statuts. Le seuil de 95 % fixé au § 5.3 est franchi.
- **Conséquences pour R8** :
  - Publier la présence dans les commissions permanentes, les commissions d'enquête, les commissions spéciales, les délégations et les CMP.
  - Ne rien afficher pour les missions d'information, qui ne publient pas de liste : le dire sur la page Méthode.
  - Toujours distinguer « excusé » d'« absent ».
  - Ajouter un lien vers le compte rendu de chaque réunion, pour vérification.
  - Les deux sources viennent des services de l'Assemblée : leur concordance prouve la cohérence de la donnée publiée, pas la réalité de la présence physique. La page Méthode le dira.

#### 6.2 Résultats du spike 0.6 : XVIe législature

- **Données** : débats (archive de 57,5 Mo, 605 séances, 328 Mo une fois décompressée) et scrutins (10,1 Mo, 4 106 scrutins) téléchargés depuis `repository/16`. Les dossiers législatifs de la XVIe (9,1 Mo) existent aussi. Le référentiel AMO déjà utilisé contient les mandats et les groupes de la XVIe : pas de second téléchargement.
- **Extraction** : `extract_speeches.py` fonctionne sans modification. En 6 minutes, il produit 73 136 interventions (contre 77 128 pour la XVIIe), toutes rattachées à un député (`acteur_id`), dont 85 % portent un numéro de texte (contre 86,4 %), ainsi que 140 894 apartés.
- **Anomalie de la source** : une séance (`CRSANR5L16S2021O1N144`, 24 interventions) est datée du 1er février 2021. Il faut l'écarter, ou la corriger à partir de son contenu.
- **Volume** : le corpus est de la même taille que celui de la XVIIe (15,1 millions de mots contre 15,6). Intégrer la XVIe entière doublerait donc à peu près `analytics.sqlite` (428 Mo aujourd'hui), dont l'essentiel vient des expressions par député et par mois (environ 230 Mo). La reconstruction en CI et le déploiement sur Render en pâtiraient.
- **Code qui suppose la XVIIe** :
  - `reference_data.py` : filtres `legislature == "17"` sur les groupes, les sièges et les dossiers ; `DOCUMENT_NUMBER_RE` en `L17` ; gouvernement à partir de 2024.
  - `GROUP_CODES` ne connaît pas les groupes de 2022 (RE, LFI-NUPES, LR, Écolo-NUPES, GDR-NUPES…).
  - `asides.CAMPS` décrit les alliances de juin 2024 ; celles de 2022 sont différentes.
  - `build_analytics_db.py` : `LEGISLATURE_START` et le découpage des sessions.
  - Côté serveur : `press.ts` (`VTANR5L17V…`) et `outreach.ts`.
- **Recommandation pour R3, validée le 30 novembre 2026** : une **mémoire légère** de la XVIe, dans une table séparée. Elle garderait les dossiers, les votes sur l'ensemble et les scrutins clés avec leurs résultats par groupe, et les extraits rattachés aux thèmes. Elle laisserait de côté les expressions, le style, les apartés et le palmarès. Ordre de grandeur : quelques dizaines de Mo (les extraits thématiques de la XVIIe pèsent environ 36 Mo). Le pipeline prend la législature en paramètre, et les codes de groupe ainsi que les camps de 2022 sont ajoutés. Effort : **M**. Les fiches de la XVIe restent en lecture seule, sans comparaison directe des groupes entre législatures, puisque les groupes ont changé.

#### 6.3 Constats annexes des spikes

- **Agenda (R3)** : le 17 novembre 2026, le jeu Agenda contenait 28 séances à venir, jusqu'au 3 décembre 2026, soit environ deux semaines et demie d'avance. Sur leurs 148 points à l'ordre du jour, 133 (90 %) renvoient directement à leur dossier législatif (`dossiersLegislatifsRefs`) ; les autres sont surtout des questions au gouvernement. Le jeu contient aussi 122 réunions de commission à venir.
- **Scrutins (R10)** : 8 876 des 8 906 scrutins de la XVIIe indiquent leur demandeur ; 74 sont des scrutins solennels et 23 des motions de censure.
- **Déontologie (R15)** : le référentiel AMO déjà téléchargé contient un dossier `deport/`. Le registre des déports est donc disponible en données ouvertes, et pas seulement sous forme de liens.

### Phase 1. Le texte au centre (T4 2026 - T1 2027)

**R1. Fiche texte** (`/texte/<uid>`, nouvel onglet « Textes »). **L**
- Contenu : titre et auteurs, type, frise du parcours réel, procédure (accélérée, 49.3, CMP), issue ; vote sur l'ensemble par groupe et par député ; scrutins clés du texte ; ce que chaque groupe en a dit (règle du § 5.2) ; positions annoncées confrontées aux votes ; étapes après le vote (Conseil constitutionnel, promulgation) ; carte de partage (le générateur d'images OG existe déjà).
- *Fait quand* : tous les textes adoptés de la législature ont une fiche ; chaque élément renvoie à sa source ; la règle de sélection des prises de parole figure sur la page Méthode.
- **Fait le 17 novembre 2026 : le volet « qui a voté quoi »**, en avance sur la fiche texte.
  - Onglet Votes : tous les scrutins publics, filtrés par thème, votes clés ou mots du titre.
  - Un scrutin choisi colore chaque siège selon le vote du député, avec une carte : résultat, décomptes et position de chaque groupe. Chaque scrutin a son lien.
  - Chaque ligne de vote du tableau de bord y renvoie (« Qui a voté quoi »).
  - Correctif associé : chaque député garde **la même place** dans l'hémicycle sur tous les écrans, dans l'ordre de son siège officiel (`numPlace`).
  - Reste : la carte de partage d'un scrutin (image OG), la vue par texte (tous les scrutins d'un dossier), et les mises au point de vote.
- **Fait le 9 décembre 2026 : les fiches texte, scrutin et député·e**, pages rendues par le serveur, hors quota, gardées un jour par Cloudflare (plan `docs/superpowers/plans/2026-12-08-fiches-scrutin-texte-depute.md`).
  - `/texte/<uid>` : titre, auteur·rices, « Où en est-il », frise du parcours entre l'Assemblée et le Sénat, ce que prévoit le texte (description IA quand elle existe, avec la mention IA), les votes de chaque lecture avec le vote sur l'ensemble, ce que chaque groupe en a dit, la question qui a partagé l'hémicycle, les sources. Une fiche pour chacun des dossiers de la base, débattu ou non.
  - `/scrutin/<numéro>` : le résultat en dix secondes avec le seuil de majorité expliqué, l'hémicycle, le vote de chaque groupe, les votes du même texte le même jour, la recherche de son député·e, « Ce vote, et après ? » pour un vote sur l'ensemble.
  - `/depute/<id>` : place dans l'hémicycle, trois repères d'activité en séance, sujets, votes sur l'ensemble d'un texte, écarts au groupe, dernier texte déposé, dernières prises de parole, bouton « Suivre ».
  - Les cartes de vote, de texte et le détail d'un·e député·e de l'outil, le dernier vote de l'accueil et l'agenda mènent à ces fiches. Les anciennes adresses `/hemicycle?scrutin=N` et `/hemicycle?depute=<id>` continuent de marcher.
  - Reste : un onglet « Textes » dans le menu, la carte de partage (image OG) de chaque fiche, les positions annoncées confrontées aux votes et les étapes après le vote (R2) sur la fiche texte.

**R3. Agenda et mémoire du sujet** (`/agenda`, plus un bloc « Cette semaine à l'Assemblée » sur l'accueil). **M**
- Contenu : les points de l'ordre du jour, chacun relié à sa fiche texte ; la mémoire du sujet (débats antérieurs par thème, scrutins, textes liés avec la raison du lien) ; l'état de chaque point, la date de mise à jour et la mention « susceptible d'évoluer ».
- Données : `agenda.sqlite` (0.2), téléchargée par le serveur toutes les trois heures.
- *Fait quand* : rafraîchi chaque jour ; tous les points de l'ordre du jour de la séance publique sont reliés à leur dossier, quand il existe.
- **Fait le 17 novembre 2026 (première version)** :
  - Page `/agenda` rendue par le serveur, gratuite. Elle montre les séances publiques annoncées, point par point, avec les points « éventuels » signalés et les points retirés masqués.
  - Une fiche par texte au programme :
    - type (projet du Gouvernement, proposition de loi ou de résolution), chambre d'origine, premier auteur et son groupe, commission saisie au fond, thème du lexique ;
    - « Déjà en séance » : interventions, scrutins et votes clés déjà relevés, rattachés par le titre du dossier.
  - Les réunions de commission des sept jours suivants, groupes d'amitié et d'études exclus.
  - Bloc « Cette semaine à l'Assemblée » sur l'accueil ; section 7 de la page Méthode ; lien « Agenda » dans la navigation.
  - Le serveur télécharge lui-même `agenda.sqlite.gz` toutes les trois heures en production (`AGENDA_DB_URL`) : pas de redéploiement quotidien.
  - Au 17 novembre 2026 : 45 textes au programme, dont 4 déjà débattus en séance ; les autres arrivent pour la première fois.
- **Fait le 3 décembre 2026 : les auditions des commissions** (idée 2, second niveau). Onglet « Auditions » de l'hémicycle et `/api/auditions` : auditions et tables rondes des commissions, commissions d'enquête, missions d'information et délégations depuis juillet 2024 (4 224 réunions au 3 décembre 2026), filtrables par thème et par mots, avec le compte rendu et la fiche officielle de chaque réunion. Détection et thème par règles (`hearings.py`), mesurés par juge IA : détection 100/100, thème 100/113 (88 %), puis 103/113 (91 %) après relecture humaine des 13 désaccords le 4 décembre 2026 (section 9 de la page Méthode). Pas de bloc d'accueil. Le même jour, le thème passe au classifieur Jev (TypeSafe, via OpenRouter, seuil 0,5, réponses mises en cache, `classify_hearings.py`) : 93,3 % de thèmes justes et 90 auditions sur 100 avec thème (95,7 % et 91 à une première mesure), contre 82,6 % et 69 pour les règles sur le même échantillon ; coût d'environ 0,85 $ pour toute la législature, quelques centimes par jour ensuite, plafond de 1 $ par passage décidé par le mainteneur (toute la législature est classée dès le premier passage).
- Reste pour R3 :
  - auditions : séparer l'organisme entendu du nom de la personne, pour relier les organisations au répertoire de la HATVP (R22) ;
  - mémoire par thème plus fine (débats antérieurs les plus pertinents, textes liés avec la raison du lien) ;
  - XVIe législature : mémoire légère validée le 30 novembre 2026 (§ 6.2), effort **M** ;
  - ~~lien vers la fiche texte une fois R1 livrée~~ : fait le 9 décembre 2026, chaque texte de l'agenda dont le dossier est dans la base mène à sa fiche `/texte/<uid>`, sur la page et dans le bloc d'accueil ; les autres gardent leur fiche sur l'agenda.

**R4. Suivre un texte ou un thème.** **S-M**
- Étendre `follows` à trois types : député, dossier, thème. Événements d'alerte : inscription à l'ordre du jour, vote, CMP, décision du Conseil constitutionnel, promulgation. Mêmes règles de désabonnement en un clic.
- **Thèmes : en ligne le 17 décembre 2026.** Bouton « S'abonner » sur la page de chacun des 31 thèmes (pas sur les domaines), avec consentement exprès (RGPD art. 9) dans la fenêtre qui s'ouvre. Un email par jour au plus, vers 9 h (Paris), seulement s'il y a du nouveau : texte du thème inscrit à l'ordre du jour de la séance, débattu en séance, audition en commission sur le thème, scrutin sur l'ensemble d'un texte du thème (le lendemain du vote, lu dans la base quotidienne de l'agenda avec la même règle de thèmes que la base d'analyse). Six événements au plus par thème, un événement n'est jamais envoyé deux fois, désabonnement d'un thème ou de tout en un clic (`server/src/theme-alerts.ts`).
- Reste pour R4 : suivre un texte précis (même mécanisme, événements du dossier : ordre du jour, vote, CMP, Conseil constitutionnel, promulgation), puis « Mon fil ».
- **« Mon fil »** (`/fil`, ajouté le 30 novembre 2026) : une page qui rassemble, dans l'ordre chronologique, les événements de tout ce que la personne suit : interventions d'un député suivi, scrutins, interventions rattachées à un thème suivi, inscription d'un texte suivi à l'ordre du jour. Un bouton « Suivre » sur chaque fiche député, chaque thème et chaque texte. Pas de tri par popularité ni de recommandation.
  - Première version possible avec les données actuelles (interventions, scrutins, agenda) ; les amendements (0.1), les questions (0.3) et les étapes des dossiers (0.4) enrichissent le fil ensuite.
  - *Fait quand* : chaque événement du fil renvoie à sa source ; les alertes par email et le fil reposent sur les mêmes événements.

**R20. Jauges et tris : votes les plus serrés, textes les plus débattus** (onglets Votes et Textes, ajouté le 3 décembre 2026). **S** + **S**
- Votes : barre pour, contre, abstention sur chaque scrutin (couleurs de vote du design system) ; indice d'équilibre E = min(pour, contre) / max(pour, contre), tri par E arrondi au centième puis par part d'abstention croissante ; tri par date.
- Textes : jauge de 0 à 100, moyenne des rangs centiles des jours de séance, des interventions et des scrutins publics ; tri par niveau de débat et par date ; option « exclure le budget ».
- Formules, cas limites et noms à l'écran : `docs/plans/2026-12-03-jauges-et-veille-lobbying.md` § 1. Aucune IA, aucune nouvelle donnée.
- *Fait quand* : les deux formules et leurs limites sont sur la page Méthode, avec leur version ; chaque jauge montre ses chiffres bruts.
- À livrer avec le site Hemiscope, avant mi-janvier 2027. Le filtre par thème de l'onglet Textes vient du fil « Filtrer les textes par thème ».
- **Fait le 15 décembre 2026 : l'onglet Votes** (jauge pour, contre, abstention sur chaque scrutin de la liste, tris « les plus serrés », « les plus consensuels », « les plus récents », « les plus anciens », seuil de 30 votants avec une case pour tout voir, méthode version 1 sur la page Méthode).
- **Fait le 15 décembre 2026 : l'onglet Textes** (jauge « débattu » de 0 à 100 avec ses trois chiffres bruts, tris « les plus débattus », « les moins débattus », « les plus récents », « les plus anciens », option « exclure le budget », méthode version 1 sur la page Méthode).

**R14. Pédagogie.** **S**
- Page `/glossaire`, infobulles dans les fiches, frise « comment se fait une loi » appliquée au texte consulté.
- **Fait le 9 décembre 2026 : la frise du parcours** sur la fiche texte (étapes réelles du dossier, en navette entre l'Assemblée et le Sénat, étape en cours et étape à venir), et l'explication « Ce vote, et après ? » sur la fiche d'un vote sur l'ensemble. Reste : la page `/glossaire` et les infobulles.
- **Fait le 17 décembre 2026 : le glossaire contextuel** (piste A, spec `docs/superpowers/specs/2026-12-17-glossaire-contextuel-design.md`). Douze mots de la procédure, chacun avec une définition courte et la fiche de l'Assemblée en source ; une carte au toucher sur les fiches ; sur la fiche texte, « Les mots de la procédure » avec les faits du texte (49.3 engagés, motions de censure et leurs voix face aux 289 nécessaires, CMP et son issue, lectures, dernier mot de l'Assemblée) ; page `/glossaire`. Sans IA. La fiche d'une motion de censure affiche désormais le bon seuil, 289 voix. Plus tard : les mots du budget (FCTVA, mission), et la piste B, un paragraphe de contexte écrit par IA, après la présidentielle.

**R13. Confiance.** **M**
- Journal public `/corrections` (date, élément corrigé, avant / après, origine du signalement).
- Droit de réponse : un élu se connecte par lien envoyé à son adresse `@assemblee-nationale.fr` ; sa réponse est publiée à côté de la donnée.
- Mention « Données à jour au … » et version de méthode sur chaque vue ; export CSV de chaque vue.
- **Fait le 11 décembre 2026 : le script d'export** `scripts/export_reports.py`, qui écrit en CSV les réactions et la parole par député·e et par groupe, les textes votés récemment, les scrutins de la semaine, les données de /budget et les notes, rapports et recommandations de la Cour des comptes (`constats_cour.csv`, recommandations citées mot pour mot avec leur page). Chaque ligne donne la valeur brute, sa définition, sa période, sa source officielle et sa date de calcul ; `definitions.csv` donne chaque définition et la version de méthode. Reste : le téléchargement depuis chaque vue du site.

### Phase 2. Qui fait quoi (T1 - T2 2027, l'essentiel avant la présidentielle)

**R6. Activité parlementaire du député.** **M**
- Bloc « Ses initiatives » sur la fiche député : fonctions et changements de groupe en tête ; propositions de loi déposées et cosignées avec leur sort ; amendements déposés et adoptés par texte, séries signalées ; questions et réponses ; rapports.

**R11. Contrôle du gouvernement** (vue « Gouvernement »). **M**
- Questions écrites par ministère : délai médian de réponse, part restée sans réponse dans le délai du Règlement, statuts distingués.
- Par gouvernement : recours au 49.3, à la procédure accélérée, aux ordonnances.

**R2. Application des lois.** **M**
- Échéanciers d'application et décrets publiés (Légifrance, API PISTE de la DILA, sur inscription) ; détail des articles censurés par le Conseil constitutionnel.

**R10. Indicateurs de procédure par texte.** **L**
- Bloc « Comment le texte a été débattu » sur la fiche texte, plus une liste des textes triable par indicateur. Garde-fous du § 5.3. Échantillon de vérification de la correspondance entre demandeur et auteur avant publication.

**R16. Scrutins en clair.** **M**
- Objet de l'amendement (attribué à son auteur), article visé, sort, avis quand la donnée existe, partout où un scrutin est cité (fiches, alertes, partages).
- **En partie fait le 9 décembre 2026, avec la fiche scrutin** : le type de vote en mots (sur un amendement, un article, l'ensemble, une motion), le résultat et le seuil de majorité expliqués, les votes du même texte le même jour. Reste l'essentiel de R16 : l'objet de l'amendement selon son auteur, l'article visé et les avis.
- **Objet de l'amendement, décembre 2026** : sur la fiche scrutin (y compris la liste des votes du même jour), dans sa version Markdown et sur la carte de l'onglet Votes, l'article visé en clair, le premier paragraphe de l'exposé sommaire présenté comme « Selon son auteur », coupé à la fin d'une phrase, le sort et le lien vers l'amendement sur le site de l'Assemblée. L'amendement est retrouvé par son dossier, son numéro et le jour où l'Assemblée l'a examiné (`decided_on`, tiré de `dateSort`). Les données ouvertes ne donnent pas les avis de la commission et du gouvernement : rien n'est affiché à leur place. Reste : les alertes et les visuels de partage ; un résumé par IA du dispositif n'est envisagé qu'avec relecture et avant le gel de mi-février 2027.
- **Texte et scrutin, un seul sujet, 16 décembre 2026** : sur la fiche texte, chaque vote se déplie et dit sur quoi il porte (objet selon son auteur, modification proposée tirée du dispositif ou crédits déplacés pour un amendement budgétaire, position de chaque groupe). Le sigle du groupe de l'auteur suit son nom partout où le vote est cité. Le scrutin d'un texte vit désormais sous lui (`/texte/<identifiant>/scrutin/<numéro>`, l'ancienne adresse redirige) avec l'en-tête du texte. L'accueil mène aussi à la fiche du texte (« Ce que dit le texte »). Une analyse IA de l'enjeu d'un amendement est un sujet à part : elle demande des sources hors du corpus fermé.

**R9. Sa circonscription dans ses interventions.** **M**
- Échantillon de vérification d'au moins 100 mentions, jugé par IA, désaccords relus ; seuil de 85 % ; mention « un député représente la Nation entière ».

**R8. Participation.** **M**
- Scrutins : solennels et ordinaires, délégations.
- Commissions : le spike 0.5 est concluant (§ 6.1). On publie les commissions permanentes, les commissions d'enquête, les commissions spéciales, les délégations et les CMP, avec trois statuts (présent, excusé, absent) et un lien vers le compte rendu. Les missions d'information sont exclues, faute de liste.
- Garde-fous du § 5.3.

**R15. Déontologie.** **S-M**
- Liens vers la déclaration d'intérêts et d'activités (HATVP) et vers le registre des déports.
- Étendu le 3 décembre 2026 : le contenu de la DIA s'affiche par rubrique sur la fiche député (activités, participations, fonctions), brut et daté, depuis l'open data de la HATVP. Les rubriques qui touchent des tiers restent au lien. Jamais de déclaration de patrimoine.

**R21. Répertoire des lobbyistes** (ajouté le 3 décembre 2026). **M**
- Import nocturne du répertoire des représentants d'intérêts (JSON HATVP, Licence Ouverte) dans `lobbying.sqlite`, publiée sur la release `data`.
- Page « Lobbying » : recherche par représentant, secteur, client, type d'action, responsable visé (par catégorie), exercice ; dépenses en fourchettes ; personnes physiques non affichées.
- Onglet Thèmes : bloc « Lobbying déclaré », fourchette de dépenses et nombre de fiches par thème, par ordre décroissant ; table de correspondance des 31 domaines HATVP vers les 31 thèmes, faite à la main ; estimation présentée comme telle.
- *Fait quand* : chaque chiffre renvoie à la fiche HATVP ; la page Méthode explique les tranches, la répartition par thème, le décalage d'un an et les acteurs non tenus de s'inscrire.

**R22. Lobbying et fabrique de la loi** (ajouté le 3 décembre 2026). **L**
- Bloc « Représentants d'intérêts déclarés sur ce texte » de la fiche texte : fiches d'activité rattachées au dossier, rapports de force par secteur (organisations, fiches, actions, fourchette de dépenses), organisations auditionnées reliées au répertoire, contributions écrites annexées aux rapports.
- Rapprochements soumis au protocole de validation (identifiants, règle, juge IA, contrôle humain de l'échantillon et des désaccords, 85 %).
- Dépend de la PR #22 (dossiers, amendements), des auditions (fil « Inclure les auditions parlementaires ») et de R21.

**R25. Connecteur MCP en lecture seule et skill Claude** (ajouté le 3 décembre 2026, après la mise en ligne du site). **M**
- Couche MCP sur le serveur Hono : outils de recherche et de lecture sur ce que la base contient déjà, chaque résultat avec son lien source et sa date. Aucune écriture, aucune donnée de compte, aucune IA côté serveur.
- Skill livré avec : lecture d'un scrutin, limites des jauges, règles sur le lobbying, citation des sources.
- Empaqueté en plugins pour Claude Code, Codex, Cursor et les agents qui lisent le format portable « Agent Plugins » (VS Code, Copilot) : un dépôt public, un seul serveur MCP distant, un seul skill ; soumission aux répertoires de connecteurs et de plugins (demande de Polo, 3 décembre 2026).
- Quota gratuit, au-delà conditions à fixer ; clé et limite de débit par compte ; requêtes préparées et plafonnées, cache Cloudflare. Test de charge avant l'ouverture. Détail : `docs/plans/2026-12-03-jauges-et-veille-lobbying.md` § 4.

**R26. Budget : ce que la Cour constate, ce que les député·es proposent** (ajouté le 10 décembre 2026, après la mise en ligne du site). **L**
- Page « Où vont 1 000 € de dépenses de l'État » (`/budget`, décision du 10 décembre 2026) : budget général, crédits de paiement de la loi de finances la plus récente, une ligne par mission, total exact de 1 000 €. Les missions qui ne sont pas des services (remboursements et dégrèvements, engagements financiers de l'État) y sont expliquées.
- Une page par mission (`/budget/<mission>`) : à quoi elle sert, crédits proposés, votés et payés, charges des comptes de l'État (jamais comparées aux crédits), objectifs chiffrés avec le statut de l'administration, notes de la Cour des comptes datées, recommandations citées mot pour mot avec le lien vers la page du PDF, amendements déposés sur la mission, par budget puis par groupe, les amendements identiques montrés une fois.
- Sur les fiches texte et député·e : les passages des débats et les amendements qui s'appuient sur la Cour des comptes.
- Sans IA. Deux méthodes automatiques soumises au protocole de validation (juge IA, relecture des désaccords, 85 % sur au moins 100 résultats) : citations de la Cour dans les débats, extraction des recommandations. Citations et recommandations restent cachées tant que leur taux n'est pas publié sur la page Méthode. La mission d'un amendement n'est pas une méthode : c'est le champ que l'Assemblée publie (`missionVisee`).
- Mêmes règles pour chaque mission, groupe et député·e ; aucun classement (pas de « mission la plus critiquée »). Les fichiers de budget.gouv.fr sont déposés à la main deux fois par an.
- Plan : `docs/superpowers/plans/2026-12-10-cour-des-comptes-dans-les-fiches.md` ; inventaire des sources : `docs/plans/finance/2026-12-10-inventaire-donnees-budgetaires.md`. Bloc d'accueil `data-feature="budget"` dans une PR à part, une fois les pages en ligne.
- *Fait quand* : chaque montant, amendement, intervention et recommandation renvoie à sa source, et la page Méthode publie les deux taux.

**Sénat (cas 20, avancé du backlog le 30 novembre 2026).** **M**
- Après la fiche texte (R1). On commence par les scrutins du Sénat et la navette (étapes du texte au Sénat, CMP) affichés sur la fiche texte, à partir de data.senat.fr. Les débats du Sénat viendront plus tard.

**R18. Sujets et attention par période** (vue « De quoi parle l'Assemblée », dans l'onglet Assemblée, avec un résumé sur l'accueil). **M**
- Pour la période choisie, la part de chacun des 31 thèmes selon quatre angles :
  1. **déposé** : propositions de loi des députés (par groupe) et projets de loi du gouvernement ;
  2. **inscrit** à l'ordre du jour, à partir d'`agenda.sqlite`. Les codes de nature des points (`ODJPR`, `ODJAN`, `ODJSN`) ne seront interprétés qu'une fois leur sens confirmé ;
  3. **débattu** : part du temps de parole en séance, déjà calculée ;
  4. **demandé au gouvernement** : questions écrites et questions au gouvernement, après l'étape 0.3.
- Vue principale : l'écart entre ce qui est déposé et ce qui est débattu, thème par thème.
- Forme :
  - barres horizontales triées par part, avec un repère pour la période précédente ;
  - paires de barres « déposé / débattu » ;
  - un anneau à 6 parts plus « autres », seulement pour les cartes de partage ; l'accueil montre des barres (décision du 30 novembre 2026) ;
  - pas de camembert à 29 parts : les parts sous 3 % y sont invisibles, et deux camemberts se comparent mal.
- Le budget (PLF, PLFSS) est montré à part, et on peut l'exclure.
- Un texte rattaché à plusieurs thèmes compte dans chacun ; la vue précise alors que les parts ne totalisent pas 100 %.
- Les thèmes des questions reposent sur la densité de mots-clés : précision mesurée à 91,9 % au lieu de 100 % pour le rattachement par le texte débattu. La page Méthode le dira.
- Données : thèmes et rattachements (existants), dossiers (0.4), agenda (0.2), questions (0.3). Les angles « déposé » et « débattu » peuvent sortir avant les deux autres.
- *Fait quand* : chaque part mène à la liste des textes ou des interventions qu'elle compte, et la méthode figure sur la page Méthode.

### Phase 3. Synthèses et mise en regard (S2 2027, après la présidentielle)

Prérequis : charte IA publiée (§ 7), relecture ouverte en place (§ 7, règle 11), fournisseur d'IA choisi (§ 10, décision 3), échantillons de vérification prêts.

**R12. Parole face aux votes, étendue.** **L**
- Annonces confrontées aux votes sur des articles et des amendements ; affirmations sur des votes (« vous avez voté contre… ») mises en regard du scrutin. Seuil de 90 %.

**R5. Contexte et enjeux d'un texte.** **L**
- Bloc « Contexte » de la fiche texte. Conditions de lancement du § 5.4.
- **Plafond de 50 $ par mois** pour les synthèses de textes (décision du 30 novembre 2026), avec coupure automatique (implémentée : coupure à 50 $, dépenses dans `spend.json` sur la release `data`). Il couvre la première passe sur l'ensemble des textes (10 à 50 $ estimés) dès le premier mois, puis les nouveaux textes.

**R7. Synthèse de l'activité d'un député.** **M** (R7a), **L** (R7b)
- R7a d'abord. R7b seulement si R7a ne suffit pas et si l'audit est concluant.

**R17. Éclairages sourcés, sans verdict.** **L**, travail éditorial continu
- Bloc « Éclairages » sous l'intervention concernée, et sur la fiche texte.
- D'abord un pilote d'une dizaine de cas, aux conditions du § 5.4. La sélection n'est pas automatisée.
- *Fait quand* : la règle de sélection, la hiérarchie des sources, le panel de médias avec ses critères et le compteur par groupe sont publiés sur la page Méthode ; chaque éclairage a été soumis à la relecture ouverte et proposé en droit de réponse.

**R19. Questions en langage naturel, réponses sourcées.** **L**
- Champ « Posez votre question » sur l'accueil et dans chaque onglet. Conditions de lancement du § 5.4 ; d'abord en bêta fermée pour journalistes et chercheurs.
- Données : `analytics.sqlite`, `agenda.sqlite` et le corpus des interventions ; un schéma documenté des tables exposées à la requête, en lecture seule.
- Recherche : index plein texte SQLite FTS5 sur les interventions découpées en paragraphes, puis sur les textes de loi (0.4) et les fiches de R5 ; sans vecteurs ; à rouvrir seulement si l'évaluation le demande (§ 5.4). Modèle : Mistral Small 4.
- *Fait quand* : le jeu de 200 questions de test et le taux de réponses exactes sont publiés sur la page Méthode ; chaque réponse affiche sa requête et ses sources.

**R23. Intérêts déclarés en rapport avec un texte** (ex-cas 46, ajouté le 3 décembre 2026). **M**
- Une ligne seulement quand trois déclarations officielles se rejoignent sur la même organisation : la DIA du député, une action déclarée ou une audition sur le texte, et un vote, un amendement ou une intervention du député sur ce texte. Rapprochement validé à 95 %.
- Par secteur (décision du 3 décembre 2026) : seulement pour un intérêt encore détenu (participation, activité ou fonction conservée), jamais pour une activité passée.
- Jamais « conflit d'intérêts » ; registre des déports et droit de réponse affichés ; aucun compteur par député ni par groupe.
- Avant mise en ligne : AIPD, relecture par un avocat en droit de la presse, préavis de sept jours aux députés concernés.

**R24. Amendements de rédaction quasi identique entre groupes** (ex-cas 45, ajouté le 3 décembre 2026). **M**
- Comparaison par passages, pas par documents : fenêtres de deux ou trois phrases ; copies littérales par suites de 8 mots (MinHash) et reformulations par embeddings calculés en local ; formules courantes et citations de la loi existante écartées ; passage commun d'au moins 25 mots. Amendements identiques de l'Assemblée repris tels quels, passages communs surlignés.
- Affichage : « Rédaction quasi identique déposée par N groupes », jamais d'origine imputée. Comparaison avec les contributions annexées aux rapports d'abord ; livres blancs des lobbyistes seulement après une décision sur la règle 1.

### Backlog ⏸

| # | Cas | Condition pour le reprendre |
| --- | --- | --- |
| 7 | Export calendrier (ICS) | Demande des journalistes après R3 |
| 10 | Pétitions et consultations liées | En partie fait le 18 décembre 2026 : les pétitions de l'Assemblée sur la fiche texte et la page d'un domaine, rattachées par la commission saisie, ordre de dépôt, sans auteur ni statut, en ligne seulement une fois `PETITIONS_PUBLISHED=1` (après relecture des titres et mise à jour des pages Méthode et Conditions). Restent le Sénat (aucun rattachement officiel) et les 31 thèmes (rattachement par le titre, à évaluer sur 100 pétitions, 85 % exigés) |
| 15 | Avant / après des articles de code | Après R2, en s'appuyant sur les versions consolidées de Légifrance |
| 22 | Version FALC ou audio | Partenaire spécialisé pour la relecture |
| 33 | Réseau des cosignatures | Après R6 |
| 37 | Bilan PDF par député | Décision hors période électorale |
| 38 | « Écrire à mon député » | Protection anti-abus éprouvée |
| ~~45~~ | ~~Amendements identiques entre groupes~~ | Devenu R24 le 3 décembre 2026 |
| 47 | Coalitions de vote par texte | Après R1 |
| 61 | « Quel député vote comme moi ? » | Méthode de choix des questions publiée et non éditoriale (par exemple tous les votes clés d'une période) |

---

## 7. Charte des fonctions rédigées par IA

S'applique à R5, R7b, R19, à toute reformulation automatique et, pour R17, à toute aide automatique à la recherche de sources. Elle sera publiée sur la page Méthode avant le premier lancement.

1. **Corpus fermé** : seules les sources listées sont utilisées, sans web ouvert.
2. **Une source par phrase** : une phrase sans source n'est pas publiée.
3. **Vérification** : chaque phrase est comparée automatiquement au passage cité ; une phrase que la comparaison n'appuie pas n'est pas publiée. Avant la première publication puis à chaque changement de modèle ou de gabarit, un juge IA note un échantillon ; une personne relit seulement les désaccords. Pas de relecture humaine fiche par fiche.
4. **Gabarit identique** pour tous les textes ou tous les députés : même structure, longueur comparable, ordre fixe.
5. **Vocabulaire** : liste publique d'adjectifs évaluatifs interdits ; on n'écrit « défend » ou « s'oppose » que s'il existe un vote ou une annonce citée.
6. **Attribution par origine** : Gouvernement, commission, auteurs, groupes.
7. **Mention visible** : « Rédigé automatiquement à partir de … le … », version, historique conservé.
8. **Évaluation publiée** : taux de phrases appuyées par leur source et résultat de l'audit pluraliste, sur la page Méthode, avant la mise en ligne.
9. **Calendrier** : pas de nouvelle fonction rédigée par IA dans les huit semaines qui précèdent un scrutin national (pour la présidentielle de 2027 : à partir de la mi-février 2027).
10. **Génération figée** : modèle et paramètres consignés, texte généré une fois et mis en cache, jamais à la volée pour chaque visiteur (coût et reproductibilité). Seule exception, R19 : la requête est produite à la question, mais la réponse ne contient que des résultats de requête et des extraits cités, jamais de phrase rédigée, et elle est mise en cache par question normalisée.
11. **Relecture ouverte** (remplace le comité de relecture pluraliste, faute de ressources, décision du 30 novembre 2026) : tout contenu rédigé par IA et tout éclairage est d'abord publié comme « en relecture » pendant au moins sept jours ; chacun, élus et collaborateurs compris, peut y laisser un avis signé, publié à côté du contenu ; chaque avis reçoit une réponse publique, et toute correction entre au journal des corrections (R13). Un partenariat avec l'équipe NLP de l'USI peut renforcer cette relecture sur la méthode. Exception : les fiches texte de R5 sont publiées sans relecture, avec une mention IA et le bouton « Signaler une erreur » (décision du 1er décembre 2026).

---

## 8. Sources de données

| Source | Contenu | Statut | Sert à |
| --- | --- | --- | --- |
| Assemblée : comptes rendus (Syceron) | Débats en séance publique | ✅ utilisé | Tout |
| Assemblée : AMO | Députés, groupes, organes, mandats | ✅ utilisé | Tout |
| Assemblée : scrutins | Votes nominatifs, demandeur, délégations, mises au point | ✅ utilisé | R1, R8, R10, R12 |
| Assemblée : dossiers législatifs | Étapes, documents, auteurs | ✅ en partie | R1, R2, R6 |
| Assemblée : amendements | Auteur, sort, exposé sommaire | ✅ intégré (0.1) | R6, R10, R16 |
| Assemblée : agenda (réunions) | Ordre du jour, réunions de commission, présences en commission | ✅ intégré (0.2) : `agenda.sqlite`, rafraîchi chaque jour | R3, R8 |
| Assemblée : questions écrites, au gouvernement, orales sans débat | Questions et réponses | ✅ intégré (0.3) | R6, R9, R11 |
| Assemblée : XVIe législature | Débats, scrutins et dossiers 2022-2024 | ⬜ mémoire légère recommandée (§ 6.2) | R3 |
| Assemblée : registre des déports (dans AMO, dossier `deport/`) | Déports déclarés par les députés | ⬜ à intégrer | R15 |
| Légifrance (API PISTE, DILA) | JORF, textes consolidés, échéanciers d'application, décisions du Conseil constitutionnel | ⬜ à intégrer | R2, 15 |
| Sénat (data.senat.fr) | Dossiers et scrutins du Sénat | ⬜ phase 2, après R1 | 20 |
| HATVP (open data) | Déclarations d'intérêts et d'activités, XML complet sur data.gouv.fr | ⬜ liens, puis contenu | R15, R23 |
| HATVP : répertoire des représentants d'intérêts (open data, JSON mis à jour chaque nuit) | Organisations, secteurs, clients, dépenses par tranches, fiches d'activité | ⬜ à intégrer | R21, R22, R23 |
| Assemblée : rapports parlementaires (annexes) | Personnes auditionnées, contributions écrites annexées | ⬜ à intégrer | R22, R24 |
| Vie-publique.fr (DILA) | Fiches explicatives | ⬜ liens ; conditions de réutilisation à vérifier | R5, R14 |
| Fact Check Tools (ClaimReview) | Vérifications publiées par des médias | ⏸ phase 3 | R17 |
| Cour des comptes (ccomptes.fr) : notes d'exécution budgétaire par mission, recommandations | Constats et recommandations, PDF ; source nommée, document identifié, sens inchangé | ⬜ à intégrer (R26) | R26 |
| État : balances des comptes et indicateurs de performance (data.economie.gouv.fr, Licence Ouverte 2.0) | Charges par mission, objectifs et statuts publiés par l'administration | ⬜ à intégrer (R26) | R26 |
| budget.gouv.fr : crédits proposés, votés et payés par mission | Fichiers téléchargés à la main deux fois par an (octobre, avril), le site refuse les robots | ⬜ à intégrer (R26) | R26 |
| Rapports officiels thématiques (rapport au Parlement sur les exportations d'armement, Cour des comptes, expertises collectives…) | Sources primaires et synthèses pour les éclairages | ⬜ au cas par cas | R17 |
| Panel de médias (une dizaine, critères de qualité publiés) | Articles pour les éclairages | ⬜ à constituer, critères soumis aux avis publics | R17 |
| Textes de définition officiels (Code de la défense, règlements européens…) | Définitions citées par l'alerte « termes différents » | ⬜ au cas par cas | R17 |
| Pétitions de l'Assemblée (petitions.assemblee-nationale.fr), relevé hebdomadaire de data.gouv.fr (DINUM, Licence Ouverte 2.0) | Titre, date de dépôt, signatures, commission saisie, lien officiel ; ni texte, ni auteur, ni statut (statut « acceptée » mal relevé) | ✅ intégré, affichage derrière `PETITIONS_PUBLISHED` | 10 |

Les jeux de l'Assemblée sont sous Licence Ouverte ; leur présence a été vérifiée le 17 novembre 2026 sous
`https://data.assemblee-nationale.fr/static/openData/repository/17/`.

---

## 9. Mesurer le succès

Mesures côté serveur uniquement, sans traceur, dans l'esprit des `campaign_visits` existantes.

| Objectif | Mesure |
| --- | --- |
| Compréhension | Fiches textes consultées par semaine ; part des visites de l'agenda qui ouvrent une fiche texte |
| Contrôle | Suivis de textes et de thèmes créés ; alertes envoyées ; désabonnements |
| Qualité | Signalements d'erreur pour 1 000 vues ; délai de correction (cible : moins de 48 heures) ; précision de chaque mesure sur son échantillon |
| Confiance | Droits de réponse reçus et traités ; aucune contestation publique laissée sans réponse ; répartition des éclairages sourcés par groupe, comparée au temps de parole |
| Réutilisation | Téléchargements d'exports ; reprises dans la presse |

---

## 10. Décisions

Les neuf décisions ouvertes au lancement ont été tranchées le 30 novembre 2026.

| # | Sujet | Décision |
| --- | --- | --- |
| 1 | Quota | Les fiches textes et l'agenda ne comptent pas dans les 10 analyses gratuites : ce sont des pages publiques, indexables et partageables. Les questions en langage naturel (R19) sont réservées aux inscrits, avec 5 questions par mois et par compte. |
| 2 | XVIe législature | Mémoire légère (§ 6.2), pas d'intégration complète. |
| 3 | IA de la phase 3 | L'équipe de l'USI compare deux ou trois modèles sur la fidélité aux sources ; plafonds séparés avec coupure automatique : 20 $ par mois pour R19, 50 $ par mois pour R5. Le choix vaut pour R5, R7b et R19. Accès par OpenRouter (voir ci-dessous). Estimation au tarif de Mistral Large 4 (0,70 $ par million de tokens en entrée, 2,10 $ en sortie) : R5, R7b et R17 coûtent moins de 40 $ par mois ; une question R19 coûte de 0,009 à 0,035 $. |
| 4 | Comité de relecture pluraliste | Pas de comité pour l'instant, faute de ressources. Remplacé par une relecture ouverte, avec des avis partagés et publics (§ 7, règle 11). |
| 5 | Période électorale | Gel des fonctions rédigées par IA et des éclairages sourcés à partir de huit semaines avant le premier tour de la présidentielle, vers la mi-février 2027 ; les fonctions factuelles continuent. |
| 6 | Sénat | Phase 2, après la fiche texte : scrutins et navette d'abord, débats ensuite. |
| 7 | Noms | Onglet « Textes » ; « Comment le texte a été débattu » pour R10 ; « De quoi parle l'Assemblée » pour R18. |
| 8 | Éclairages sourcés (R17) | Sélection : les affirmations contestées en séance et celles déjà traitées par un média signataire IFCN ou EFCSN. Méthode travaillée avec l'USI. Des faits sur chaque média du panel (propriétaire, charte) sont liés. *Complété le 1er décembre 2026* : publication sans relecture humaine, règle d'exhaustivité (tout ce qui sort du panel est affiché) ; panel = médias certifiés JTI plus presse d'information politique et générale. |
| 9 | Forme de R18 sur l'accueil | Barres ; l'anneau est réservé aux cartes de partage. |

**Accès aux modèles : OpenRouter** (décision du 30 novembre 2026, routage européen abandonné le 1er décembre 2026).
- Les appels passent par le point d'accès standard d'OpenRouter, sans routage européen : l'offre Business qu'il exige n'est pas souscrite.
- Chaque requête fixe `provider: { data_collection: "deny", zdr: true }` : aucun fournisseur qui conserve les données. Le corpus envoyé est public (débats, textes officiels) ; aucune donnée personnelle des utilisateurs n'est transmise.
- Le prix d'inférence est celui du fournisseur, sans marge ; OpenRouter prélève 5,5 % sur l'achat de crédits.

**Choix des modèles** (décision du 1er décembre 2026, après un comparatif sur 27 textes, § 5.4) :
- R5 : DeepSeek V4.1 Flash par OpenRouter, en lot chaque soir, contrôlé par Claude Sonnet 5.5. Seuls des débats publics sont envoyés.
- R19 : Mistral Small 4, appelé chez Mistral, en Europe.
- L'équipe de l'USI peut reprendre le comparatif (`compare_text_models.py`) sur d'autres modèles et sur des textes équilibrés entre projets et propositions.

---

## 11. Historique

| Date | Changement |
| --- | --- |
| 2026-11-17 | Création : double diamant, 61 cas d'usage, 16 retenus, phases 0 à 3. |
| 2026-11-17 | Spikes 0.5 (présence en commission : feu vert) et 0.6 (XVIe législature : mémoire légère) ; constats sur l'agenda et le registre des déports (§ 6.1 à 6.3). |
| 2026-11-17 | 0.2 fait : `agenda.sqlite` et son rafraîchissement quotidien. |
| 2026-11-17 | Ajouts après discussion : éclairages sourcés sans verdict (R17, 🟠, phase 3), qui remplacent le fact-checking ; sujets et attention par période (R18, 🟢, phase 2). 63 cas d'usage, 18 retenus. |
| 2026-11-17 | R17 précisé : panel de médias de toutes sensibilités, fixé à l'avance sur des critères de qualité, sans étiquette gauche ou droite ; alerte « termes différents » rédigée comme un constat, avec la définition officielle quand elle existe. |
| 2026-11-30 | Les neuf décisions du § 10 tranchées ; le comité de relecture est remplacé par une relecture ouverte avec avis publics (§ 7, règle 11) ; « Mon fil » ajouté à R4 (cas 64) ; nouveau cas R19, questions en langage naturel avec réponses sourcées (cas 65, 🟠, phase 3) ; le Sénat passe du backlog à la phase 2. 65 cas d'usage, 19 retenus. |
| 2026-11-30 | R19 réservé aux inscrits, 5 questions par mois et par compte ; coupure automatique des dépenses IA à 20 $ par mois ; estimation des coûts au tarif de Mistral Large 4 (§ 10, décision 3). |
| 2026-11-30 | Plafonds séparés : 20 $ par mois pour R19, 50 $ par mois pour R5 ; accès aux modèles par OpenRouter (§ 10, décision 3). |
| 2026-12-01 | Routage européen abandonné : OpenRouter standard, sans conservation des données par les fournisseurs. |
| 2026-12-01 | Modèles choisis : DeepSeek V4.1 Flash pour R5, en lot chaque soir (comparatif sur 27 textes) ; Mistral Small 4 pour R19. Fiches R5 en version 2 : map-reduce, même grille de citations pour chaque groupe, température 0, ancrage strict. Recherche de R19 par SQLite FTS5 seul (RAGFlow étudié, non retenu) ; fiches R5 publiées sans relecture humaine, avec mention « générée par IA » ; coupures de presse limitées aux liens et citations courtes. |
| 2026-12-01 | Phase 0 terminée : 0.1, 0.3, 0.4 et 0.7 faits (3 458 dossiers, 154 557 amendements, 23 029 questions) ; la page Méthode publie la couverture des jointures ; coupure de dépense de R5 à 50 $ implémentée. |
| 2026-12-02 | Validation des méthodes automatiques (§ 2.1, règle 3, et § 7, règle 3) : un juge IA note l'échantillon et une personne relit seulement les désaccords ; seuil de 85 % maintenu. Plus de mesure entièrement à la main. |
| 2026-12-03 | Demande de Polo : jauges et tris des votes et des textes (R20, 🟢, phase 1) ; veille sur le lobbying : répertoire (R21) et lobbying sur les textes (R22), 🟡, phase 2 ; DIA affichées sur la fiche député (R15 étendu) ; intérêts déclarés en rapport avec un texte (R23) et amendements quasi identiques (R24), 🟠, phase 3. Les cas 45 et 46 sont repris. 72 cas d'usage, 24 retenus. Le même jour, connecteur MCP et skill Claude (R25, 🟡, phase 2, après la mise en ligne du site) : 73 cas, 25 retenus. Spec : `docs/plans/2026-12-03-jauges-et-veille-lobbying.md`. |
| 2026-12-03 | Auditions des commissions en ligne (R3, idée 2) : onglet « Auditions », filtré par thème ; thème juste à 88 % selon un juge IA, désaccords à relire. |
| 2026-12-03 | Lexique : nouveau thème « Numérique et intelligence artificielle » (titres seulement, pas encore les discours) et formes ajoutées (natalité, réindustrialisation, diplomatique, migrants, terroriste, européennes...). Auditions avec thème : 2 782 → 3 199 sur 4 724 ; précision des ajouts 98/100 (juge IA). Votes : 264 changent de thème, tous dans 4 dossiers vérifiés (ArcelorMittal, cybersécurité, réseaux sociaux et mineurs). |
| 2026-12-04 | Lexique : 31e et dernier thème « Religion et laïcité » (titres seulement), puis liste des thèmes figée à 31 sur décision du mainteneur : un nouveau sujet se range dans un thème existant. Auditions : 46 gagnent le thème, 45 à raison après relecture des 46 (l'erreur : une adjointe « en charge des cultes » auditionnée sur les musées). Votes : 33 gagnent le thème, tous sur la proposition de loi contre l'antisémitisme dans l'enseignement supérieur. |
| 2026-12-10 | Budget : cas R26 (🟡, phase 2, après la mise en ligne du site) : page « Où vont 1 000 € de dépenses de l'État », une page par mission, notes et recommandations de la Cour des comptes, amendements sur chaque mission, citations de la Cour sur les fiches ; 74 cas, 26 retenus. Trois sources ajoutées (§ 8). Plan : `docs/superpowers/plans/2026-12-10-cour-des-comptes-dans-les-fiches.md`. |
| 2026-12-18 | Cas 10 en partie (décision D-061) : pétitions de l'Assemblée relevées chaque semaine par data.gouv.fr, rattachées à un texte ou à un domaine par la commission saisie, la plus récente d'abord ; titre seul, entre guillemets, jamais l'auteur ni le statut ; bloc éteint jusqu'à `PETITIONS_PUBLISHED=1`. Source ajoutée (§ 8). |
| 2026-12-29 | Charte (§ 2.1, règle 4) : exception pour le palmarès de l'onglet Assemblée, qui trie les député·es selon des faits notés au compte rendu (interruptions, applaudissements, protestations), avec la médiane et un lien vers les extraits comptés, sans note, étiquette ni jugement sur la qualité du travail. |
