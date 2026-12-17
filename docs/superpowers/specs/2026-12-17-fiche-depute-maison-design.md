# La fiche député·e devient la maison : conception

Date : 2026-12-17. Cas de la feuille de route : R6 (fiche député·e), R8. Demande
de Polo (fil « Réunir fiche député·e et onglet hémicycle »), piste A, avec deux
conditions : le contenu reste indexable (moteurs et IA) et l'analyse entre dans
le quota, pour donner envie de s'inscrire, l'inscription restant gratuite.

## Pourquoi

La fiche `/depute/<id>` (rendue par le serveur, indexée) a été codée d'après la
maquette « fiches v2 » du 8 décembre : une page courte. Le plan de codage
prévoyait qu'elle remplace la vue de détail de `/hemicycle`, mais l'onglet est
resté. Deux pages pour la même personne, et la plus riche (annonces de vote,
extraits, « En séance », « Ses mots », filtre par thème) est celle que les
moteurs ne lisent pas. Même logique que D-057 (texte et scrutin) : une seule
maison.

## Ce qui change

1. **Fiche enrichie.** Après les votes, quatre sections d'analyse, dans la DA
   des fiches, calculées sur toute la législature avec `Analytics.politician()`
   (la même fonction que l'onglet, donc les mêmes chiffres) :
   - « Ce qu'il a annoncé en séance » : annonces de vote par thème avec une
     citation, plus les absences aux votes clés et leur mise en garde ;
   - « Ses interventions » : paragraphes entiers du compte rendu ;
   - « En séance » : interruptions, répliques, applaudissements venus d'un autre
     camp, qui elle ou il nomme, formulation ;
   - « Ses mots » : expressions distinctives.
2. **Sous-page par thème** `/depute/<id>/theme/<thème>` : la même fiche filtrée
   (sa part de parole sur le thème, ses annonces, ses votes et ses interventions
   sur le thème). Chaque barre de « Les sujets dont il parle le plus » y mène.
   Indexée quand la fiche l'est et qu'elle ou il a au moins 5 interventions sur
   le thème ; listée alors dans `sitemap-deputes.xml`.
3. **Quota, modèle « compteur ».** Le HTML reste identique pour tous et caché un
   jour : moteurs et IA lisent tout (variante `.md` aussi). Les sections
   d'analyse portent la classe `fsec--analyse`, et le JSON-LD de la page dit
   `isAccessibleForFree: false` avec `hasPart` sur ce sélecteur, comme Google le
   demande pour un contenu à accès compté (pas de dissimulation). Dans le
   navigateur, `fiches.js` appelle `POST /api/meter` : une analyse décomptée,
   avec la même clé de vue que l'onglet (`politician:<id>:<thème>:<période>`),
   donc rouvrir la même fiche ne coûte rien. Connecté·e : illimité. Quota
   épuisé : les sections d'analyse se replient derrière « Créez un compte
   gratuit pour continuer » (lien vers la connexion, retour sur la fiche). Le
   haut de la fiche (repères, sujets, votes, prises de parole) reste libre,
   comme le dit D-035. Les robots connus ne sont pas décomptés.
4. **L'onglet renvoie à la fiche.** `/hemicycle?depute=<id>[&theme=<t>]` répond
   en 301 vers la fiche ou sa sous-page, sauf pendant un parcours de connexion
   (`suivre`, `verifie`, `error`, `connexion`, `abonner`). Dans l'outil, choisir
   un·e député·e ouvre sa fiche. Les membres du Gouvernement et les orateurs
   sans fiche gardent la vue de l'outil. Le choix de période de l'outil
   disparaît pour les député·es : la fiche couvre la législature.

## Hors champ

Le mode « détaillé » de l'outil (marqueurs de style) ne passe pas sur la fiche.
Pas de nouvelle donnée, pas d'IA.

## Tests

Sections présentes et classées `fsec--analyse` ; JSON-LD `isAccessibleForFree`
avec `hasPart` ; sous-page thème (200, titre, indexation au seuil, 404 sur un
thème inconnu, liste du plan de site) ; `POST /api/meter` (compte une fois par
vue, partage la clé de l'onglet, 429 au-delà, illimité connecté·e, refuse une
autre origine) ; 301 de `/hemicycle?depute=` et pas de 301 avec `suivre` ;
`.md` reprend les sections ; la page cachée reste identique pour un visiteur
connecté ou non.
