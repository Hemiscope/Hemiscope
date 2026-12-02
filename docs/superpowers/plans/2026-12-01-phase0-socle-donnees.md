# Socle de données (phase 0) : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `analytics.sqlite` contient les dossiers législatifs avec leurs étapes, les amendements et les questions, reliés aux interventions, aux scrutins, aux députés et aux groupes ; le taux de couverture de chaque jointure est publié sur la page Méthode. S'y ajoute le plafond de 50 $ par mois des fiches R5.

**Architecture:** un module Python par source (`dossier_steps.py`, `amendments.py`, `questions.py`), chacun une fonction pure qui lit le JSON officiel et rend des dataclasses. Les archives des amendements et des questions restent zippées et sont lues directement, comme `build_agenda_db.py` lit l'agenda. `build_analytics_db.py` gagne une méthode `Builder.add_*` par source et une mesure de couverture écrite dans `meta`. Le serveur expose cette mesure à la page Méthode.

**Tech Stack:** Python 3 stdlib (`zipfile`, `json`, `sqlite3`, `html.parser`), pytest par `uv` ; serveur Node 22 (Hono, `node:sqlite`), `node --test`.

**Spec:** `roadmap.md` § 6 phase 0 (0.1, 0.3, 0.4, 0.7) et § 10 décision 3 ; `AGENTS.md`. Ordre général : `docs/superpowers/plans/2026-12-01-roadmap-index.md`.

## Global Constraints

- Archives : `https://data.assemblee-nationale.fr/static/openData/repository/17/loi/amendements_div_legis/Amendements.json.zip` (environ 365 Mo compressés) et les trois jeux de `questions/` (`questions_ecrites`, `questions_gouvernement`, `questions_orales_sans_debat`).
- On ne stocke jamais le dispositif complet d'un amendement : seulement le premier paragraphe de l'exposé sommaire, en texte brut, 500 caractères au plus.
- Le groupe d'un auteur est celui du jour du dépôt, par `Actor.party_on(date)` : même règle pour chacun, aucun cas particulier par nom ou par groupe.
- Les tests lisent seulement `tests/fixtures` et `server/fixtures`. Aucun test ne télécharge.
- Aucune dépendance nouvelle.
- Plafond R5 : 50 $ par mois, coupure automatique (`roadmap.md` § 10, décision 3).
- Une PR par tâche ou par paire de tâches voisines, titre en français ; `roadmap.md` coche 0.1, 0.3, 0.4 et 0.7 dans la PR qui les termine.

## Review Focus

1. **Amendement d'un auteur qui n'est pas un député** (Gouvernement, commission, rapporteur au nom d'une commission) : il est gardé avec `author_kind` à `government` ou `committee`, `pid` à NULL et `party` vide, et il ne compte pas comme un échec de la jointure auteur. Test dans la tâche 4.
2. **Amendement ou question dont la référence ne mène à aucun dossier connu** (texte d'une autre législature, document absent du jeu) : la ligne est gardée avec `dossier_uid = ''` et compte comme non reliée dans la couverture ; rien ne plante. Tests dans les tâches 5 et 7.
3. **Exposé sommaire vide, absent, ou en HTML avec entités et balises imbriquées** : on obtient `''` ou un texte brut propre, sans balise ni entité. Test dans la tâche 4.
4. **Question sans réponse, retirée ou devenue caduque** : `answered_on = ''` et le statut officiel conservé tel quel, sans interprétation. Test dans la tâche 6.
5. **Même uid présent deux fois dans une archive**, ou un scrutin déjà relié par son titre : une seule ligne en base, la première lue. Tests dans les tâches 5 et 7.

---

### Task 1: Télécharger les nouvelles archives et capturer des échantillons réels

Les échantillons réels font foi pour les chemins de champs des tâches 2, 4 et 6. *Fait le 1er décembre 2026* : archives téléchargées, échantillons dans `tests/fixtures/opendata/` ; ils ont corrigé le plan sur trois points (valeurs vides codées `{"@xsi:nil": "true"}`, pas de type d'auteur « commission » mais « Rapporteur », dossier d'un amendement absent du JSON).

**Files:**
- Modify: `scripts/download_open_data.py` (`DATASETS`, `ARCHIVE_ONLY`, docstring)
- Create: `tests/fixtures/opendata/amendement.json`, `tests/fixtures/opendata/amendement_gouvernement.json`, `tests/fixtures/opendata/question_qe.json`, `tests/fixtures/opendata/question_qg.json`, `tests/fixtures/opendata/dossier_adopte.json`
- Test: `tests/test_fetch.py`

**Interfaces:**
- Produces: clés `amendements`, `questions_ecrites`, `questions_gouvernement`, `questions_orales` dans `DATASETS`, toutes dans `ARCHIVE_ONLY` ; archives écrites sous `data/raw/opendata/<clé>.zip` par la logique existante.

- [ ] **Step 1: Write the failing test**

```python
def test_amendments_and_questions_stay_zipped(self) -> None:
    from scripts.download_open_data import ARCHIVE_ONLY, DATASETS
    for key in ("amendements", "questions_ecrites", "questions_gouvernement", "questions_orales"):
        self.assertIn(key, DATASETS)
        self.assertIn(key, ARCHIVE_ONLY)
        self.assertTrue(DATASETS[key].startswith("https://data.assemblee-nationale.fr/static/openData/repository/17/"))
```

- [ ] **Step 2: Run it to verify it fails**

Run: `uv run --extra topics --with pytest pytest -q tests/test_fetch.py -k zipped`
Expected: FAIL, `KeyError` ou `AssertionError` sur `amendements`.

- [ ] **Step 3: Add the four URLs to `DATASETS` and to `ARCHIVE_ONLY`**

Noms exacts des fichiers zip : lire la page de chaque jeu sur data.assemblee-nationale.fr ; pour les amendements, `loi/amendements_div_legis/Amendements.json.zip`.

- [ ] **Step 4: Run the test, it passes**

- [ ] **Step 5: Capture the fixtures** (sur une machine qui atteint le site)

Run: `uv run python scripts/download_open_data.py --only amendements questions_ecrites questions_gouvernement dossiers`
Puis extraire à la main un enregistrement de chaque sorte listée dans **Files** : un amendement de député adopté avec cosignataires ; un amendement du Gouvernement ; une question écrite avec réponse ; une question au gouvernement ; un dossier adopté, promulgué, passé en CMP et au Conseil constitutionnel. Retirer les champs volumineux (dispositif, texte de la réponse) sans toucher aux autres.

- [ ] **Step 6: Commit**

```bash
git add scripts/download_open_data.py tests/test_fetch.py tests/fixtures/opendata/
git commit -m "Télécharger amendements et questions, échantillons réels en fixtures"
```

### Task 2: Étapes datées d'un dossier

**Files:**
- Create: `dossier_steps.py`
- Test: `tests/test_dossier_steps.py`

**Interfaces:**
- Produces:
  - `@dataclass(frozen=True) class DossierStep: code: str; chamber: str; date: str; label: str; organ: str`. `chamber` vaut `AN`, `SN`, `CMP`, `CC` ou `PROM` selon le préfixe de `codeActe` ; `date` en `YYYY-MM-DD`, `''` si absente.
  - `parse_steps(acts: object) -> list[DossierStep]` : parcourt récursivement `actesLegislatifs`, garde chaque acte qui porte un `codeActe`, triés par `(date, code)`, les actes sans date en dernier.
  - `@dataclass(frozen=True) class DossierFlags: accelerated: bool; cmp: bool; cc_referral: str; cc_decision: str; cc_decision_label: str; promulgated: str`
  - `dossier_flags(steps: list[DossierStep]) -> DossierFlags` : `accelerated` si un code contient `PROCACC` ; `cmp` si un code commence par `CMP` ; `cc_referral` est la date du premier code `CC-SAISIE*` ; `cc_decision` et `cc_decision_label` viennent du code `CC-CONCLUSION` ; `promulgated` est la date du premier code `PROM-PUB`.

- [ ] **Step 1: Write the failing tests**

```python
def test_steps_of_an_adopted_dossier_are_dated_and_ordered(self) -> None:
    raw = json.loads((FIXTURES / "dossier_adopte.json").read_text())["dossierParlementaire"]
    steps = parse_steps(raw["actesLegislatifs"])
    self.assertEqual([s.date for s in steps if s.date], sorted(s.date for s in steps if s.date))
    self.assertEqual(steps[0].chamber, "AN")  # ou "SN" si l'échantillon part du Sénat : lire la fixture

def test_flags_of_an_adopted_dossier(self) -> None:
    flags = dossier_flags(parse_steps(ADOPTED["actesLegislatifs"]))
    self.assertTrue(flags.cmp)
    self.assertRegex(flags.cc_decision, r"^\d{4}-\d{2}-\d{2}$")
    self.assertRegex(flags.promulgated, r"^\d{4}-\d{2}-\d{2}$")

def test_no_acts_gives_no_steps_and_empty_flags(self) -> None:
    self.assertEqual(parse_steps(None), [])
    self.assertEqual(dossier_flags([]), DossierFlags(False, False, "", "", "", ""))
```

Les valeurs attendues exactes (dates, libellé de la décision) se lisent dans la fixture de la tâche 1 et s'écrivent en dur dans le test.

- [ ] **Step 2: Run them, they fail** (`ModuleNotFoundError: dossier_steps`)

Run: `uv run --extra topics --with pytest pytest -q tests/test_dossier_steps.py`

- [ ] **Step 3: Implement `parse_steps` and `dossier_flags` in `dossier_steps.py`**

Le parcours récursif reprend la forme de `ReferenceData._committee_in_charge`. Date : les dix premiers caractères de `dateActe`.

- [ ] **Step 4: Run them, they pass**

- [ ] **Step 5: Commit** — `git commit -m "Étapes datées des dossiers législatifs"`

### Task 3: Le dossier comme pivot (0.4)

**Files:**
- Modify: `reference_data.py` (`Dossier`, `ReferenceData._load_dossiers`)
- Modify: `analytics_schema.sql`, `build_analytics_db.py` (`Builder.add_dossiers`, `Builder.add_votes`, `Builder.add_speeches`, `build`)
- Test: `tests/test_reference_dossiers.py`, `tests/test_build_analytics_db.py`

**Interfaces:**
- Consumes: `parse_steps`, `dossier_flags` (tâche 2).
- Produces:
  - `Dossier` gagne `kind: str` (`projet`, `proposition`, `resolution` ou `''`, d'après `procedureParlementaire.libelle`), `authors: list[str]`, `cosigners: list[str]` (uids d'acteurs, depuis l'`initiateur` des actes de dépôt), `steps: list[DossierStep]`.
  - `ReferenceData.document_to_dossier: dict[str, str]` : uid de document vers uid de dossier, pour tous les documents lus, de la XVIIe ou repris.
  - Tables :
    ```sql
    CREATE TABLE dossiers (
      uid TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, procedure TEXT NOT NULL,
      committee TEXT NOT NULL, url TEXT NOT NULL, accelerated INTEGER NOT NULL, cmp INTEGER NOT NULL,
      cc_referral TEXT NOT NULL, cc_decision TEXT NOT NULL, cc_decision_label TEXT NOT NULL,
      promulgated TEXT NOT NULL
    );
    CREATE TABLE dossier_steps (dossier_uid TEXT NOT NULL, position INTEGER NOT NULL, code TEXT NOT NULL,
      chamber TEXT NOT NULL, date TEXT NOT NULL, label TEXT NOT NULL, organ TEXT NOT NULL,
      PRIMARY KEY (dossier_uid, position)) WITHOUT ROWID;
    CREATE TABLE dossier_authors (dossier_uid TEXT NOT NULL, acteur_id TEXT NOT NULL, pid INTEGER,
      role TEXT NOT NULL, PRIMARY KEY (dossier_uid, acteur_id)) WITHOUT ROWID;   -- role: author | cosigner
    CREATE TABLE speech_dossiers (sid INTEGER NOT NULL, dossier_uid TEXT NOT NULL,
      PRIMARY KEY (sid, dossier_uid)) WITHOUT ROWID;
    CREATE INDEX speech_dossiers_dossier ON speech_dossiers (dossier_uid);
    ```
  - Colonne `votes.dossier_uid TEXT NOT NULL` ajoutée en dernière position (l'uid de `dossier_for_vote`, `''` sinon) : `server/src/analytics.ts` lit `votes` par `SELECT *` et par nom de colonne, la dernière position ne casse rien ; ajouter le champ au type `VoteRow`.
  - `Builder.add_dossiers(reference: ReferenceData) -> int` : une ligne par dossier de `reference.dossiers`, avec ses étapes et ses auteurs ; `pid` résolu par `politicians.acteur_id`.
  - `speech_dossiers` rempli par `texts.texts_of_speech` pour chaque intervention gardée ; un débat commun donne une ligne par dossier.

- [ ] **Step 1: Write the failing tests**

```python
# tests/test_reference_dossiers.py
def test_documents_point_to_their_dossier(self) -> None:
    reference = self.reference()
    self.assertEqual(reference.document_to_dossier["PRJLANR5L17BTC1191"], "DLR5L16N2")
    self.assertNotIn("PRJLANR5L16B2000", reference.document_to_dossier)  # dossier jamais repris

# tests/test_build_analytics_db.py : sur la base construite par test_monthly_aggregates_add_up
def test_the_adopted_dossier_has_its_steps_and_flags(self) -> None:
    steps = db.execute("SELECT COUNT(*) FROM dossier_steps WHERE dossier_uid = ?", (ADOPTED_UID,)).fetchone()[0]
    self.assertEqual(steps, len(parse_steps(ADOPTED["actesLegislatifs"])))
    self.assertNotEqual(db.execute("SELECT promulgated FROM dossiers WHERE uid = ?", (ADOPTED_UID,)).fetchone()[0], "")

def test_a_vote_points_to_its_dossier_uid(self) -> None:
    uid, title = db.execute("SELECT dossier_uid, dossier_title FROM votes WHERE dossier_title != '' LIMIT 1").fetchone()
    self.assertEqual(db.execute("SELECT title FROM dossiers WHERE uid = ?", (uid,)).fetchone()[0], title)

def test_a_speech_with_a_bill_number_points_to_its_dossier(self) -> None:
    self.assertGreater(db.execute("SELECT COUNT(*) FROM speech_dossiers").fetchone()[0], 0)
```

Si la base de fixtures actuelle (`NO_OPEN_DATA`) ne contient ni dossier ni scrutin, ajouter dans `tests/fixtures/opendata/` le minimum qui fait passer ces trois tests : le dossier de la tâche 1 et un scrutin qui le cite. Le test du scrutin le précise dans un commentaire.

- [ ] **Step 2: Run them, they fail**

Run: `uv run --extra topics --with pytest pytest -q tests/test_reference_dossiers.py tests/test_build_analytics_db.py`

- [ ] **Step 3: Implement** les champs de `Dossier`, `document_to_dossier`, le schéma, `add_dossiers`, la colonne `votes.dossier_uid` et `speech_dossiers`. `build()` appelle `add_dossiers` juste après `add_votes`.

- [ ] **Step 4: Run the Python suite, then the server suite** (une colonne de `votes` a changé)

Run: `uv run --extra topics --with pytest pytest -q && (cd server && npm test)`
Expected: tout passe.

- [ ] **Step 5: Commit** — `git commit -m "Le dossier comme pivot : table dossiers, étapes, auteurs et jointures"`

### Task 4: Lire les amendements

**Files:**
- Create: `amendments.py`
- Test: `tests/test_amendments.py`

**Interfaces:**
- Produces:
  - `@dataclass(frozen=True) class Amendment: uid: str; number: str; text_ref: str; author_kind: str; author_acteur: str; author_organ: str; cosigners: tuple[str, ...]; article: str; status: str; filed_on: str; summary: str`
    - `author_kind` : `deputy`, `government` ou `committee`, d'après `signataires.auteur.typeAuteur` (chemin à confirmer sur la fixture).
    - `status` : le sort officiel tel quel (`Adopté`, `Rejeté`, `Tombé`, `Non soutenu`, `Retiré`…), `''` si l'amendement n'a pas été examiné.
  - `amendment_from_json(raw: dict) -> Amendment` : un enregistrement `{"amendement": {...}}`.
  - `iter_amendments(archive: Path) -> Iterator[Amendment]` : lit chaque membre `.json` du zip sans l'extraire.
  - `summary_paragraph(html: str, limit: int = 500) -> str` : premier paragraphe non vide de l'exposé sommaire, balises retirées, entités décodées, espaces resserrés, coupé à `limit` sur une fin de phrase si possible (réutiliser `describe_texts.cut`).

- [ ] **Step 1: Write the failing tests**

```python
def test_deputy_amendment_fields(self) -> None:
    a = amendment_from_json(load("amendement.json"))
    self.assertEqual(a.author_kind, "deputy")
    self.assertTrue(a.author_acteur.startswith("PA"))
    self.assertGreaterEqual(len(a.cosigners), 1)
    self.assertEqual(a.status, "Adopté")
    self.assertRegex(a.filed_on, r"^\d{4}-\d{2}-\d{2}$")
    self.assertLessEqual(len(a.summary), 500)

def test_government_amendment_has_no_deputy(self) -> None:
    a = amendment_from_json(load("amendement_gouvernement.json"))
    self.assertEqual(a.author_kind, "government")
    self.assertEqual(a.cosigners, ())

def test_summary_is_plain_text_first_paragraph(self) -> None:
    html = "<p>Cet amendement vise &agrave; <b>pr&eacute;ciser</b> le texte.</p><p>Second.</p>"
    self.assertEqual(summary_paragraph(html), "Cet amendement vise à préciser le texte.")
    self.assertEqual(summary_paragraph(""), "")
    self.assertEqual(summary_paragraph("<p> </p><p>Seul.</p>"), "Seul.")

def test_archive_is_read_without_extraction(self) -> None:
    # zip temporaire de deux fixtures, dont un uid en double
    self.assertEqual([a.uid for a in iter_amendments(archive)], [UID_1, UID_2, UID_1])
```

Le dédoublonnage se fait à l'écriture en base (tâche 5), pas ici.

- [ ] **Step 2: Run them, they fail**

Run: `uv run --extra topics --with pytest pytest -q tests/test_amendments.py`

- [ ] **Step 3: Implement `amendments.py`** ; l'extraction de texte passe par `html.parser.HTMLParser` de la stdlib.

- [ ] **Step 4: Run them, they pass**

- [ ] **Step 5: Commit** — `git commit -m "Lecture des amendements depuis l'archive officielle"`

### Task 5: Amendements en base (0.1)

**Files:**
- Modify: `analytics_schema.sql`, `build_analytics_db.py`
- Test: `tests/test_build_analytics_db.py`

**Interfaces:**
- Consumes: `Amendment`, `iter_amendments` (tâche 4) ; `ReferenceData.document_to_dossier` (tâche 3).
- Produces:
  ```sql
  CREATE TABLE amendments (
    aid INTEGER PRIMARY KEY, uid TEXT UNIQUE NOT NULL, number TEXT NOT NULL, dossier_uid TEXT NOT NULL,
    text_ref TEXT NOT NULL, author_kind TEXT NOT NULL, pid INTEGER, party TEXT NOT NULL,
    article TEXT NOT NULL, status TEXT NOT NULL, filed_on TEXT NOT NULL, summary TEXT NOT NULL
  );
  CREATE INDEX amendments_dossier ON amendments (dossier_uid);
  CREATE INDEX amendments_pid ON amendments (pid);
  CREATE TABLE amendment_cosigners (aid INTEGER NOT NULL, pid INTEGER NOT NULL, party TEXT NOT NULL,
    PRIMARY KEY (aid, pid)) WITHOUT ROWID;
  ```
  - `Builder.add_amendments(amendments: Iterable[Amendment], reference: ReferenceData) -> int` : `INSERT OR IGNORE` sur `uid` ; `party = actor.party_on(filed_on)` pour l'auteur député et chaque cosignataire ; `pid` NULL hors député ; un cosignataire inconnu de `politicians` est ignoré.

- [ ] **Step 1: Write the failing tests**

```python
def test_amendment_points_to_dossier_author_and_group(self) -> None:
    count = builder.add_amendments([DEPUTY_AMENDMENT], reference)
    self.assertEqual(count, 1)
    dossier_uid, pid, party = db.execute("SELECT dossier_uid, pid, party FROM amendments").fetchone()
    self.assertEqual(dossier_uid, EXPECTED_DOSSIER)      # depuis text_ref, via document_to_dossier
    self.assertEqual(party, EXPECTED_PARTY_ON_FILING_DAY)

def test_unknown_text_keeps_the_amendment_without_dossier(self) -> None:
    builder.add_amendments([replace(DEPUTY_AMENDMENT, uid="X", text_ref="PRJLANR5L16B9999")], reference)
    self.assertEqual(db.execute("SELECT dossier_uid FROM amendments WHERE uid = 'X'").fetchone()[0], "")

def test_duplicate_uid_is_stored_once(self) -> None:
    self.assertEqual(builder.add_amendments([DEPUTY_AMENDMENT, DEPUTY_AMENDMENT], reference), 1)

def test_government_amendment_has_no_pid_and_no_party(self) -> None:
    builder.add_amendments([GOVERNMENT_AMENDMENT], reference)
    self.assertEqual(db.execute("SELECT pid, party FROM amendments WHERE author_kind = 'government'").fetchone(), (None, ""))
```

Le compte rendu par `add_amendments` est le nombre de lignes réellement insérées.

- [ ] **Step 2: Run them, they fail**
- [ ] **Step 3: Implement the tables and `add_amendments`**
- [ ] **Step 4: Run them, they pass**
- [ ] **Step 5: Commit** — `git commit -m "Amendements dans analytics.sqlite, reliés au dossier, à l'auteur et au groupe"`

### Task 6: Lire les questions

**Files:**
- Create: `questions.py`
- Test: `tests/test_questions.py`

**Interfaces:**
- Produces:
  - `@dataclass(frozen=True) class Question: uid: str; kind: str; number: str; author_acteur: str; ministry: str; subject: str; asked_on: str; answered_on: str; status: str; text_refs: tuple[str, ...]`
    - `kind` : `QE`, `QG` ou `QOSD`, d'après le champ `type` de l'enregistrement.
    - `ministry` : le libellé du ministère attributaire ; `subject` : la rubrique et l'analyse, séparées par « : » (`indexationAN`, à confirmer sur la fixture).
    - `status` : le code de clôture officiel tel quel, `''` si la question est ouverte.
  - `question_from_json(raw: dict) -> Question`
  - `iter_questions(archive: Path) -> Iterator[Question]`

- [ ] **Step 1: Write the failing tests**

```python
def test_written_question_with_answer(self) -> None:
    q = question_from_json(load("question_qe.json"))
    self.assertEqual(q.kind, "QE")
    self.assertRegex(q.asked_on, DATE)
    self.assertRegex(q.answered_on, DATE)
    self.assertLessEqual(q.asked_on, q.answered_on)
    self.assertTrue(q.ministry)

def test_open_question_has_no_answer_date(self) -> None:
    raw = load("question_qe.json")
    drop_answer(raw)  # helper de test : retire textesReponse et cloture
    q = question_from_json(raw)
    self.assertEqual((q.answered_on, q.status), ("", ""))

def test_government_question(self) -> None:
    self.assertEqual(question_from_json(load("question_qg.json")).kind, "QG")
```

- [ ] **Step 2: Run them, they fail**
- [ ] **Step 3: Implement `questions.py`**
- [ ] **Step 4: Run them, they pass**
- [ ] **Step 5: Commit** — `git commit -m "Lecture des questions écrites, au gouvernement et orales"`

### Task 7: Questions en base, couverture des jointures et branchement du pipeline (0.3)

**Files:**
- Modify: `analytics_schema.sql`, `build_analytics_db.py` (`Builder.add_questions`, `Builder.join_coverage`, `Builder.add_meta`, `build`, `parse_args`, `main`)
- Modify: `.github/workflows/refresh-data.yml` (téléchargement, arguments, minimums)
- Modify: `README.md` (Rebuild Pipeline)
- Test: `tests/test_build_analytics_db.py`

**Interfaces:**
- Consumes: `Question`, `iter_questions` (tâche 6) ; `iter_amendments` (tâche 4).
- Produces:
  ```sql
  CREATE TABLE questions (
    qid INTEGER PRIMARY KEY, uid TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, number TEXT NOT NULL,
    pid INTEGER, party TEXT NOT NULL, ministry TEXT NOT NULL, subject TEXT NOT NULL,
    asked_on TEXT NOT NULL, answered_on TEXT NOT NULL, status TEXT NOT NULL
  );
  CREATE INDEX questions_pid ON questions (pid);
  CREATE INDEX questions_ministry ON questions (ministry, asked_on);
  ```
  - `Builder.add_questions(questions: Iterable[Question], reference: ReferenceData) -> int` : `INSERT OR IGNORE`, `party = party_on(asked_on)`.
  - `Builder.join_coverage() -> dict[str, dict[str, int]]` : pour chaque jointure, `{"matched": n, "total": m}`. Clés exactes : `vote_dossier` (scrutins), `speech_dossier` (interventions qui portent un `bill_number`), `amendment_dossier`, `amendment_author` (amendements de député seulement), `amendment_group` (idem, `party != ''`), `question_author`. Écrit dans `meta` sous la clé `joinCoverage`.
  - `build(..., amendments_archive: Path | None = None, question_archives: Sequence[Path] = ())` ; options CLI `--amendments` (défaut `data/raw/opendata/amendements.zip`) et `--questions` (les trois zips par défaut), ignorées quand le fichier n'existe pas, pour que la reconstruction locale sans ces archives continue de marcher.
  - `build()` renvoie aussi `amendments` et `questions` dans son dictionnaire de comptes ; `main()` les affiche.

- [ ] **Step 1: Write the failing tests**

```python
def test_coverage_counts_matched_and_total(self) -> None:
    builder.add_amendments([DEPUTY_AMENDMENT, replace(DEPUTY_AMENDMENT, uid="X", text_ref="inconnu")], reference)
    self.assertEqual(builder.join_coverage()["amendment_dossier"], {"matched": 1, "total": 2})

def test_government_amendments_are_out_of_the_author_coverage(self) -> None:
    builder.add_amendments([DEPUTY_AMENDMENT, GOVERNMENT_AMENDMENT], reference)
    self.assertEqual(builder.join_coverage()["amendment_author"]["total"], 1)

def test_coverage_is_written_to_meta(self) -> None:
    # base complète construite par build() sur les fixtures, avec un zip d'amendements et un zip de questions
    meta = json.loads(db.execute("SELECT value FROM meta WHERE key = 'joinCoverage'").fetchone()[0])
    self.assertEqual(set(meta), {"vote_dossier", "speech_dossier", "amendment_dossier", "amendment_author", "amendment_group", "question_author"})

def test_build_without_the_new_archives_still_works(self) -> None:
    counts = build(...)  # sans amendments_archive ni question_archives
    self.assertEqual((counts["amendments"], counts["questions"]), (0, 0))
```

- [ ] **Step 2: Run them, they fail**
- [ ] **Step 3: Implement** la table, `add_questions`, `join_coverage`, l'écriture dans `meta`, les arguments de `build` et du CLI.
- [ ] **Step 4: Run the Python suite**

Run: `uv run --extra topics --with pytest pytest -q`
Expected: tout passe.

- [ ] **Step 5: Wire the workflow**

Dans `refresh-data.yml` : ajouter les quatre clés à l'appel de `download_open_data.py` ; dans `check_release.py`, ajouter `amendments` et `questions` aux `checks`. Les minimums valent 90 % des comptes du premier passage réussi, lancé à la main par le mainteneur (`workflow_dispatch`) ; noter les comptes et les minimums dans la description de la PR. Ne pas lancer ce workflow pour tester : il publie sur la release `data`.

- [ ] **Step 6: Update the README** : la ligne de téléchargement et une phrase sur les nouvelles tables sous « Rebuild Pipeline ».

- [ ] **Step 7: Commit** — `git commit -m "Questions en base, couverture des jointures, pipeline et CI"`

### Task 8: Plafond mensuel de 50 $ pour les fiches R5

**Files:**
- Modify: `describe_texts.py` (`SpendLedger`, `parse_args`, `main`)
- Modify: `.github/workflows/describe-texts.yml` (garder `spend.json` sur la release `data`)
- Test: `tests/test_describe_texts.py`

**Interfaces:**
- Produces:
  - `class SpendLedger` dans `describe_texts.py` :
    - `SpendLedger.load(path: Path, month: str) -> SpendLedger` ; fichier JSON `{"YYYY-MM": usd}` ; absent, il vaut `{}`.
    - `add(usd: float) -> None` (sûr entre threads, comme `USAGE.add`), `spent() -> float` pour le mois, `save() -> None`.
  - `--monthly-cap-usd` (défaut : variable `TEXTS_MONTHLY_CAP_USD`, sinon `50`). Avant de soumettre chaque texte, `main()` s'arrête de soumettre si `ledger.spent() >= cap` et écrit `Monthly cap of $50 reached: N texts left for next month.` Avec `--workers 3`, au plus trois textes déjà partis peuvent dépasser le plafond ; c'est accepté.
  - Le coût vient de `usage.cost` des réponses OpenRouter, déjà lu dans `call_model` ; l'appel ajoute aussi ce coût au registre. Le juge (`anthropic/claude-sonnet-5.5`) passe par OpenRouter et compte dans le même plafond.
  - Fichier : `analysis_outputs/texts/spend.json`, publié sur la release `data` sous `text-spend.json.gz` et relu au début de chaque lot, comme `text-descriptions.jsonl.gz`.

- [ ] **Step 1: Write the failing tests**

```python
def test_ledger_sums_the_current_month_only(self) -> None:
    path.write_text(json.dumps({"2026-11": 49.0, "2026-12": 3.5}))
    ledger = SpendLedger.load(path, "2026-12")
    ledger.add(1.25)
    self.assertAlmostEqual(ledger.spent(), 4.75)
    ledger.save()
    self.assertEqual(json.loads(path.read_text())["2026-11"], 49.0)

def test_missing_file_starts_at_zero(self) -> None:
    self.assertEqual(SpendLedger.load(tmp / "absent.json", "2026-12").spent(), 0.0)

def test_run_stops_submitting_at_the_cap(self) -> None:
    # main() avec un ledger déjà à 50.0 et call_model remplacé par un double qui échoue s'il est appelé
    self.assertIn("Monthly cap of $50 reached", output)
```

- [ ] **Step 2: Run them, they fail**

Run: `uv run --extra topics --with pytest pytest -q tests/test_describe_texts.py -k "ledger or cap"`

- [ ] **Step 3: Implement `SpendLedger` and the check in `main()`**
- [ ] **Step 4: Run them, they pass**
- [ ] **Step 5: Keep `spend.json` on the release** : dans `describe-texts.yml`, télécharger `text-spend.json.gz` s'il existe avant le lot, le republier après, avec la même boucle que `descriptions` et `rejected`.
- [ ] **Step 6: Commit** — `git commit -m "Coupure automatique des fiches IA à 50 $ par mois"`

### Task 9: Page Méthode et feuille de route (0.7)

**Files:**
- Modify: `server/src/analytics.ts` (`AnalyticsMeta.joinCoverage`), `server/src/app.ts` (route `GET /api/method`)
- Modify: `dashboard/methode.html`, `dashboard/pages.js`
- Modify: `server/tests/analytics-fixture.ts`, `server/tests/api.test.ts`
- Modify: `roadmap.md` (0.1, 0.3, 0.4, 0.7 cochés ; § 8 sources ; § 11 historique)

**Interfaces:**
- Consumes: clé `joinCoverage` de `meta` (tâche 7).
- Produces:
  - `AnalyticsMeta.joinCoverage: Record<string, { matched: number; total: number }> | null` (null si la base n'a pas la clé).
  - `GET /api/method` → `{ joinCoverage, dataDate }`, public, hors quota, `Cache-Control: public, max-age=3600`.
  - Dans `methode.html`, § Limites : un tableau « Couverture des jointures » rempli par `pages.js`, une ligne par clé, en pourcentage arrondi à l'unité, avec le nombre de lignes reliées sur le total. Libellés : « Scrutins reliés à leur dossier », « Interventions sur un texte reliées à leur dossier », « Amendements reliés à leur dossier », « Amendements de député reliés à leur auteur », « Amendements de député reliés à un groupe », « Questions reliées à leur auteur ». Le texte dit que les amendements et les questions entrent dans le périmètre.

- [ ] **Step 1: Write the failing test**

```ts
test("the method endpoint returns the join coverage", async () => {
  const { request } = (await startTestApp()).client();
  const body = await (await request("/api/method")).json();
  assert.deepEqual(body.joinCoverage.amendment_dossier, { matched: 9, total: 10 }); // valeurs posées dans analytics-fixture.ts
});

test("a database without coverage answers null", async () => { /* fixture sans la clé */ });
```

- [ ] **Step 2: Run it, it fails** — `cd server && node --test tests/api.test.ts`
- [ ] **Step 3: Implement** la lecture de `meta`, la route, le tableau et son remplissage.
- [ ] **Step 4: Run both suites** — `uv run --extra topics --with pytest pytest -q && (cd server && npm test)`
- [ ] **Step 5: Update `roadmap.md`** : cocher 0.1, 0.3, 0.4 et 0.7 avec la date et les volumes du premier passage réel ; passer les amendements et les questions à « ✅ intégré » au § 8 ; une ligne au § 11.
- [ ] **Step 6: Commit** — `git commit -m "Couverture des jointures sur la page Méthode ; phase 0 terminée"`

---

*Fait quand* (`roadmap.md`, phase 0) : la base contient dossiers, amendements, agenda et questions ; des tests Python couvrent les jointures (un scrutin vers son dossier, un amendement vers son auteur et son groupe) ; le taux de couverture de chaque jointure est mesuré et publié sur la page Méthode.
