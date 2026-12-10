# Spec d'origine : agent conversationnel Open Data Cour des comptes

Copie de la spec de cadrage remise par le mainteneur le 10 décembre 2026. Elle est conservée telle quelle pour mémoire. **Elle ne fait plus foi.**

Demande ajoutée par le mainteneur : le produit vit sous `finance.hemiscope.fr`, avec une page d'accueil explicative, et l'application est soumise aux mêmes restrictions qu'Hemiscope (comptes, quota de questions).

## Ce qu'il en est advenu

Vérification du 10 décembre 2026 : le catalogue data.gouv.fr de la Cour compte 237 jeux de données et aucune API, surtout des annexes de rapports datées de 2016 à 2022 ; les recommandations ouvertes s'arrêtent en mai 2018 ; aucun statut de suivi par recommandation n'est publié (seulement des agrégats annuels : en 2024, 507 recommandations de la Cour suivies, 64 % mises en œuvre totalement ou partiellement). nao Labs (Apache 2.0) rédige ses réponses, ce que la charte interdit (`roadmap.md` § 7 règle 10), et a ses propres comptes. Le même jour, le mainteneur a choisi de relier la Cour aux fiches existantes, sans IA, plutôt qu'un chat sur un sous-domaine : voir `docs/superpowers/plans/2026-12-10-cour-des-comptes-dans-les-fiches.md`.

---

**Statut :** Cadrage Architecture & MVP
**Stack cible :** Python (Ingestion) · DuckDB (Stockage & FTS) · dbt-duckdb (Modélisation & Sémantique) · nao Labs (Agent Conversationnel)
**Source de données :** Catalogue Open Data de la Cour des comptes & des CRTC (`data.gouv.fr`)

## 1. Vision & Proposition de Valeur

### 1.1 Objectif du projet

Permettre à des utilisateurs (citoyens, journalistes, chercheurs, décideurs publics) d'interroger en langage naturel l'ensemble des données chiffrées et des rapports publiés par la Cour des comptes et les Chambres régionales et territoriales des comptes (CRTC), avec un niveau d'exactitude comptable et de traçabilité incompatible avec un chatbot générique.

### 1.2 Différenciation face aux agents conversationnels classiques (RAG / ChatGPT)

Un agent RAG standard fonctionne par approximation sémantique sur les *k* extraits les plus proches : il échoue sur les calculs, confond les périmètres budgétaires et ne peut pas garantir l'exhaustivité.

Cette architecture repose sur un **raisonnement déterministe (SQL) sur 100 % du corpus structuré**, couplé à une recherche plein texte (FTS), offrant quatre capacités uniques :

1. **Audit longitudinal des recommandations :** comptage exact et taux de mise en œuvre par ministère, thème ou année sur l'ensemble des rapports.
2. **Détection de dérives budgétaires inter-rapports :** comparaison multi-annuelle à périmètre constant (AE vs CP) et jointure automatique avec les chapitres explicatifs.
3. **Comparaison territoriale (CRTC) :** filtrage et classement des collectivités locales/hôpitaux sur des ratios financiers normalisés.
4. **Requêtes négatives et d'exhaustivité :** détection d'absences de suivi (`LEFT JOIN ... WHERE suivi_id IS NULL`) et listes exhaustives sourcées.

## 2. Dimensionnement & Choix d'Architecture

### 2.1 Volumétrie réelle

- **Catalogue source :** ~240 jeux de données et ~330+ fichiers sur `data.gouv.fr` (CSV, feuilles de calcul d'enquêtes, rapports PDF).
- **Volume total :** quelques centaines de Mo à quelques Go maximum.
- **Défi principal :** non pas le volume, mais l'hétérogénéité des schémas et la cohabitation entre tableaux chiffrés et texte narratif.

### 2.2 Architecture cible

1. Source : API data.gouv.fr (organisation `cour-des-comptes`) : ~240 CSV/XLSX + métadonnées JSON, rapports PDF (Cour et CRTC).
2. Ingestion et extraction structurée (pipeline Python en batch) : normalisation CSV, parsing PDF (Docling / PyMuPDF) + extraction LLM en batch (métadonnées, recommandations, ratios clés, sections textuelles).
3. Stockage et moteur analytique : DuckDB (fichier unique), tables brutes et extraites, extension FTS (BM25).
4. Couche sémantique : dbt-duckdb, regroupement des ~240 CSV en moins de 35 modèles thématiques, table pivot `mart_indicateurs_cles`, documentation dans `schema.yml` (contexte du LLM).
5. Couche conversationnelle : nao Labs, lecture native du projet dbt, règles métier (`rules.md`), exécution SQL directe sur DuckDB et restitution sourcée.
