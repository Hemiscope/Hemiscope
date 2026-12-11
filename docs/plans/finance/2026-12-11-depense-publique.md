# Où vont 1 000 € de dépense publique : plan

Proposé le 11 décembre 2026, à valider par le mainteneur. Suite de R26 (budget de l'État et Cour des comptes).

## Pourquoi

La page /budget montre le budget de l'État, mission par mission. Un·e lecteur·rice y cherche les retraites et ne les trouve presque pas : elles sont versées par la Sécurité sociale, et celles des fonctionnaires par le compte d'affectation spéciale « Pensions », hors budget général. Le budget de l'État n'est qu'une part de la dépense publique, de l'ordre d'un tiers une fois les transferts retirés. Il manque la vue d'ensemble.

## Le fil de la page

Demande du mainteneur (11 décembre) : être très didactique. Une vue d'ensemble assez simple pour s'orienter, puis le détail à la demande, et pour chaque bloc, où aller chercher l'information. La page suit trois questions, dans cet ordre.

### 1. D'où vient l'argent

Les recettes de toutes les administrations publiques, ramenées à 1 000 € de dépense. Chaque ligne a une phrase en clair et s'ouvre sur son détail :

- **les impôts** (TVA, impôt sur le revenu, CSG, impôt sur les sociétés, impôts locaux…), détaillés par le tableau Insee 3.217 « Principaux impôts par catégorie » ;
- **les cotisations sociales**, versées par les salarié·es et les employeurs, qui financent surtout la Sécurité sociale ;
- **les ventes et redevances** : ce que les usagers paient pour un service (cantine, piscine, hôpital, péages publics) ;
- **les revenus du patrimoine** : dividendes des entreprises dont l'État est actionnaire, intérêts, loyers ;
- **les autres recettes** (transferts, aides européennes…) ;
- **le trou, comblé par l'emprunt** : la différence entre ce qui est dépensé et ce qui rentre, c'est-à-dire le déficit public de l'année. Dit en euros sur 1 000 et en clair : « sur 1 000 € dépensés, X € ont été empruntés ». Lien vers la charge de la dette, qui est elle-même une dépense.

Source : tableau 3.201 « Dépenses et recettes des administrations publiques », et 3.215 par sous-secteur (État, collectivités, Sécurité sociale) pour dire qui encaisse quoi.

### 2. Où va l'argent

/budget devient la porte d'entrée, en deux niveaux sur la même page.

1. **Où vont 1 000 € de dépense publique.** Toutes les administrations publiques confondues : État et agences, collectivités locales, Sécurité sociale. Une ligne par fonction de la nomenclature COFOG (protection sociale, santé, enseignement, défense, services publics généraux, affaires économiques, ordre et sûreté publics, logement, environnement, loisirs et culture). La protection sociale se détaille en vieillesse (retraites), maladie et invalidité, famille, chômage, etc., quand la donnée le permet. Sous chaque ligne : qui dépense (part de l'État, des collectivités, de la Sécurité sociale). Année : la dernière publiée par l'Insee (2025 aujourd'hui), dite en clair : « ce qui a été dépensé en 2025 ».
2. **Ce que le Parlement vote.** Deux budgets votés, présentés comme sœurs et jamais additionnés à la vue d'ensemble :
   - le budget de l'État, mission par mission : la page actuelle, inchangée, avec ses pages mission ;
   - la loi de financement de la sécurité sociale (LFSS), branche par branche : objectifs de dépenses par branche et Ondam, articles et amendements. Étape 2, voir plus bas.

### 3. Comment l'impôt est dépensé

Une limite à dire clairement : en France, l'impôt n'est pas affecté. L'impôt sur le revenu d'une personne ne finance pas l'école plutôt que la défense ; tout entre dans une caisse commune (principe d'universalité budgétaire). Les seules exceptions visibles sont les cotisations et une part de la CSG, réservées à la Sécurité sociale. La page ne prétend donc pas suivre « votre » impôt. Elle répond par une règle de trois explicite : « sur 1 000 € de dépense publique, X € sont payés par l'impôt, Y € par les cotisations, Z € par l'emprunt ; si l'on répartit l'impôt comme la dépense, il en va tant à chaque fonction ». La phrase dit que c'est une répartition proportionnelle, pas un suivi de l'argent.

### Lien entre les niveaux

Une phrase relie les deux niveaux et dit pourquoi les chiffres ne s'additionnent pas : la vue d'ensemble compte ce qui a été dépensé, consolidé (un euro que l'État verse à une commune n'est compté qu'une fois), ventilé par fonction ; un budget voté compte ce qui est autorisé pour l'année, ventilé par mission ou par branche.

## Données

- **Source : Insee, comptes nationaux annuels, base 2020.** Tableau 3.307 « Répartition par sous-secteur des dépenses consolidées des administrations publiques ventilées par fonction » (xlsx, milliards d'euros), paru le 3 décembre 2026 avec les données 2025 ; tableaux 3.301 à 3.306 pour le détail par sous-secteur. Page : https://www.insee.fr/fr/statistiques/8988847. Ordre de grandeur publié : dépense publique de 57,3 % du PIB en 2025 (Insee Première n° 2140, 2 décembre 2026).
- **Collecte.** Un téléchargement par an (début décembre), dans le job de collecte hebdomadaire, comme les comptes de l'État : un fichier `public-spending.jsonl.gz` publié sur la release `data`. À vérifier d'abord : l'API Melodi de l'Insee (jeu « Comptes des administrations publiques ») si elle porte le même tableau ; sinon le fichier xlsx, lu avec `xlrd`/`openpyxl` dans l'extra `court` (ajout d'une dépendance à valider). Les sessions cloud n'atteignent pas insee.fr : les essais passent par le runner GitHub.
- **Table.** `public_spending(year, function_code, function_label, sector, amount)` ; `sector` ∈ `total`, `state`, `odac`, `local`, `social_security`. Codes COFOG à deux niveaux (01 à 10, puis 10.2 vieillesse, etc.).
- **Recettes.** Tableaux 3.201, 3.215 et 3.217 (« Dépenses et recettes des administrations publiques », https://www.insee.fr/fr/statistiques/8574705), même collecte annuelle. Table `public_revenue(year, category, sector, amount)` ; le déficit est la différence publiée par l'Insee (capacité ou besoin de financement), jamais recalculée à la main.
- **Hors budget général.** Les comptes spéciaux et budgets annexes sont déjà dans le fichier LFI (« Type Mission » CAS, CCF, BA) : CAS Pensions 69,9 Md€, avances aux collectivités 135,9 Md€ (des avances d'impôts locaux, pas une dépense), contrôle aérien 2,4 Md€, etc. Ils ont leur page sous « Hors budget général », chacun avec une phrase qui dit s'il s'agit d'une dépense, d'un prêt ou d'une avance.
- **Prélèvements sur recettes.** Contribution au budget de l'Union européenne et dotations aux collectivités, votées dans la première partie de la loi de finances (état A). Source à trouver dans les fichiers budget.gouv.fr de la LFI ; dépôt manuel si besoin.
- **Phrases simples.** Un fichier `court/cofog_plain.csv`, une phrase par fonction, relu par le mainteneur comme les 32 phrases des missions.

## Règles

- Chaque montant renvoie au tableau Insee. Aucun calcul autre que la règle de trois vers 1 000 € et l'arrondi à l'euro.
- Aucun classement de fonctions présenté comme un jugement ; ordre par montant, comme les missions.
- Pas de passage automatique d'une fonction COFOG à une mission : les deux nomenclatures ne se recoupent pas. Le lien entre les niveaux est éditorial (une phrase, un lien), pas un chiffre.
- Pas d'IA.

## Étapes

1. **Vue d'ensemble (une PR).** Collecte Insee (recettes et dépenses), tables, page /budget en trois questions, phrases simples, section Méthode, tests sur une fixture du tableau 3.307. Bloc d'accueil : aucun dans cette PR.
2. **Hors budget général et prélèvements sur recettes (une PR).** Pages des comptes spéciaux et budgets annexes depuis le fichier LFI déjà déposé ; prélèvements sur recettes si la source est trouvée.
3. **LFSS (plan à part).** Les amendements de la LFSS sont déjà dans les données de l'Assemblée ; il faut les rattacher à une branche (par l'article visé) et trouver les objectifs votés par branche dans une source officielle lisible. Piste : le texte de la loi sur Légifrance (articles « objectifs de dépenses ») ou les annexes du PLFSS ; dépôt manuel si le site bloque les robots, comme pour budget.gouv.fr.
4. **Accueil.** Bloc `data-feature="budget"` une fois les deux niveaux en ligne.

## Questions ouvertes

- Le mainteneur valide-t-il la structure à deux niveaux sur une seule page /budget ?
- Afficher le détail de la protection sociale (retraites à part) dès l'étape 1 ? Recommandé : oui, c'est la question qui a fait naître la page.
- Lire l'xlsx Insee demande `openpyxl` si le fichier n'est pas lisible par `xlrd` : à décider si l'API Melodi ne suffit pas.
