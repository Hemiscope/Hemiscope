# Glossaire contextuel : conception

Date : 2026-12-17. Cas de la feuille de route : R14 (pédagogie), idée 17
(« glossaire contextuel »). Demande de Polo (fil « Étudier une veille médias TV
et presse »), piste A retenue le 17 décembre 2026, piste B plus tard.

## Pourquoi

Parti d'une interview de Gérard Larcher sur France Inter (16 décembre 2026,
budget 2027) : pour la comprendre, il faut savoir ce que sont une CMP, le
dernier mot de l'Assemblée, le 49.3, une motion de censure, et voir où en est
le texte. Hémiscope a les données, mais aucun mot n'est expliqué : seul le style
`.term` existe (un `title` au survol, illisible sur téléphone). But : qu'un
visiteur qui ne connaît pas la procédure comprenne le rapport de force et « lise
entre les lignes » seul, à partir des faits.

## Approches considérées

- **A. Définition courte, plus les faits du texte (retenue).** Chaque terme a
  une définition fixe de trois phrases au plus, avec un lien vers la fiche
  officielle de l'Assemblée. Sur une fiche texte, la carte ajoute « Sur ce
  texte » : des phrases à gabarit remplies par nos données. Aucune IA, aucun
  commentaire. Sort avant le gel électoral (mi-février 2027).
- **B. Plus un paragraphe IA par texte** (batch nocturne, corpus fermé). Plus
  riche, mais c'est R5, phase 3, et le gel électoral l'interdit à partir de
  mi-février. Plus tard, par-dessus A.
- **C. Dossiers écrits à la main** pour les grands textes. Meilleur rendu, mais
  chaque dossier est un choix éditorial et le temps manque. Écarté.

## Ce qui change

1. **Un lexique en code**, `server/src/glossary.ts` : pour chaque terme un
   identifiant, un libellé, ses variantes d'écriture, une définition (texte
   rédigé par nous, en français simple, sans copier la fiche officielle) et
   l'adresse de la fiche officielle citée en source. Premier lot, procédure
   seulement : 49.3, motion de censure, majorité absolue (289), suffrages
   exprimés, navette, commission mixte paritaire, nouvelle lecture, lecture
   définitive (dernier mot de l'Assemblée), procédure accélérée, saisine du
   Conseil constitutionnel, promulgation, amendement. Les mots du budget
   (FCTVA, mission) viennent dans un second lot.
2. **Un terme cliquable**, rendu par le serveur : un `<button>` qui ouvre une
   carte (attribut HTML `popover`, natif, sans bibliothèque), lisible au doigt
   et au clavier. Le texte de la carte est dans le HTML, donc lu par les moteurs
   et par la variante `.md`. Le `title` actuel de « suffrages exprimés » passe
   sur ce modèle.
3. **« Sur ce texte »**, seulement là où la donnée existe, jamais de phrase vide :
   - 49.3 : combien de fois le Gouvernement l'a engagé sur ce texte, à quelles
     dates ; pour chaque fois, les motions de censure, leurs voix pour et les
     289 nécessaires, avec un lien vers le scrutin (détail par groupe) ;
   - CMP : date de convocation et issue (accord ou désaccord) ;
   - navette : nombre de lectures dans chaque chambre ;
   - lecture définitive : si l'Assemblée a eu le dernier mot, et quand ;
   - procédure accélérée : engagée ou non, date ;
   - Conseil constitutionnel : saisine et décision ; promulgation : date.
4. **Où les termes apparaissent** : fiche texte (parcours, en-tête de procédure),
   fiche scrutin (motions de censure, seuil). Seule la première occurrence d'un
   terme par section devient cliquable.
5. **Une page `/glossaire`**, indexée et cachée un jour (ajout dans
   `edge-cache.ts`), qui liste tous les termes avec leur définition et leur
   source. Liée depuis le pied de page et la page Méthode. Aucun bloc d'accueil
   (règle de l'accueil : rien à ajouter, la page n'est pas une fonction de
   l'outil à proprement parler).

## Données : ce qu'il faut ajouter

Vérifié sur la base du 3 décembre 2026 :
- Le 49.3 n'est pas une étape du dossier du texte. L'Assemblée en fait un
  dossier à part, titré « Engagement de la responsabilité du Gouvernement sur
  … », avec ses étapes `AN21-DGVT`, `AN21-MOTION`, `AN21-MOTION-VOTE`. Il faut
  rattacher chacun au dossier du texte par son titre (règle publique, testée).
- Les scrutins de motion de censure (`vote_type = 'MOC'`) ont un `dossier_uid`
  vide. Les rattacher à l'engagement par la date de `AN21-MOTION-VOTE` et la
  mention « article 49, alinéa 3 » de leur titre. Une motion de l'article 49,
  alinéa 2 (sans 49.3) n'est rattachée à aucun texte.
- L'issue d'une CMP se déduit des étapes déjà stockées : une nouvelle lecture
  (`ANNLEC`, `SNNLEC`) après la CMP veut dire désaccord ; la discussion du texte
  de la CMP en séance (`CMP-DEBATS-…`) sans nouvelle lecture veut dire accord.
  Pas de changement de schéma.
- Une motion déposée le même jour que les engagements de deux textes
  différents n'est rattachée à aucun des deux (pas de devinette).

Ces rattachements sont des règles exactes sur des identifiants et des dates,
pas une méthode statistique : le seuil de 85 % ne s'applique pas, mais chaque
règle a ses tests sur des cas réels (budget 2026 et 2027).

## Contraintes tenues

Sources officielles seulement, chaque chiffre lié. Mêmes phrases pour tous les
textes et tous les groupes. Pas d'IA, pas de jugement : on écrit « 263 voix
pour, il en fallait 289 », jamais « le Gouvernement a été sauvé par ».

## Hors champ

Le Sénat comme source propre (ses scrutins, ses comptes rendus) : les étapes
sénatoriales viennent aujourd'hui du dossier de l'Assemblée, cela suffit pour
la CMP et la navette. Les mots du budget. La piste B.

## Laissé au constructeur

Le rendu exact de la carte dans la DA des fiches ; la liste des variantes
d'écriture ; le choix des sections où chercher les termes.

## Tests

Lexique : chaque terme a définition, source et identifiant unique. Rendu : un
terme devient un bouton avec sa carte, une seule fois par section. Faits :
rattachement d'un engagement 49.3 et de ses motions au bon texte (fixtures
tirées du budget 2026), issue de CMP, aucune phrase « Sur ce texte » sans
donnée. Page `/glossaire` servie et cachée.
