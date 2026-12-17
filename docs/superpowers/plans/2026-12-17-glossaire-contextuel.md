# Glossaire contextuel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clickable procedure terms (49.3, CMP, navette…) with a short definition, an official source and, on a text page, the facts of that text; plus a `/glossaire` page.

**Architecture:** A lexicon module renders a term as a `<button popovertarget>` and a `<span popover>` card, server side. `Analytics.procedureFacts(uid)` reads facts from `dossiers`, `dossier_steps` and `votes` (no schema change). The text page shows a "Les mots de la procédure" strip after the path; the vote page uses the terms in its threshold block.

**Tech Stack:** Node 22, TypeScript (strip-types), Hono, node:sqlite, node:test.

**Spec:** `docs/superpowers/specs/2026-12-17-glossaire-contextuel-design.md`

## Global Constraints

- Visitor text in French; code and identifiers in English.
- No AI, no judgement words: « 263 voix pour, il en fallait 289 », never « sauvé ».
- Every term links to an official Assemblée nationale page.
- A fact sentence only when the data exists; never an empty « Sur ce texte ».
- No new dependency; no home block.

## Review Focus

- A text with no 49.3, no CMP: the strip shows navette only, no empty list.
- A censure motion on the same day as engagements on two texts: attached to neither.
- An engagement title that contains a longer title (« loi de finances rectificative pour 2026 » vs « loi de finances pour 2026 »): no false match.
- Several terms on one page: unique popover ids.
- Keyboard and touch: the term is a real `<button>`.

---

### Task 1: Lexicon and term rendering

**Files:** Create `server/src/glossary.ts`; Test `server/tests/glossary.test.ts`.

**Interfaces — Produces:**
- `type GlossaryTerm = { id: string; label: string; definition: string; source: string }`
- `GLOSSARY: GlossaryTerm[]` with ids `49-3, motion-de-censure, majorite-absolue, suffrages-exprimes, navette, cmp, nouvelle-lecture, lecture-definitive, procedure-acceleree, conseil-constitutionnel, promulgation, amendement`.
- `termOf(id: string): GlossaryTerm` (throws on unknown id).
- `termButton(id: string, text: string, key: string, facts?: string[]): string` — `key` makes the popover id unique (`g-${id}-${key}`).

- [ ] Tests: every term has id, label, a definition of at most 3 sentences, an `https://www.assemblee-nationale.fr/` source; ids unique; `termButton` returns a `<button type="button" class="term" popovertarget="g-cmp-x">` and a `<span popover id="g-cmp-x" class="gcard">` holding the label, the definition, « Sur ce texte » only when `facts` is non-empty, the source link and a link to `/glossaire#cmp`; text is escaped.
- [ ] Implement, run `node --test tests/glossary.test.ts`, commit.

### Task 2: Procedure facts

**Files:** Modify `server/src/analytics.ts`, `server/tests/analytics-fixture.ts`; Test `server/tests/glossary.test.ts`.

**Interfaces — Produces:** `Analytics.procedureFacts(uid: string): ProcedureFacts` with
`ProcedureFacts = { engagements: Array<{ date: string; motions: Array<{ number: number; pour: number }> }>; cmp: { date: string; agreed: boolean | null } | null; readings: { an: number; sn: number }; lastWord: string; accelerated: string }`.

Rules: an engagement is a dossier whose title starts with « Engagement de la responsabilité du Gouvernement » and contains the text's title (case-insensitive) not followed by a letter; its date is its `AN21-DGVT` step. Its motions are `votes` with `vote_type = 'MOC'`, « alinéa 3 » in the title and a date equal to one of its `AN21-MOTION-VOTE` dates, unless that date also belongs to an engagement on another text. `readings` counts distinct dated reading prefixes per chamber (`AN1`, `AN2`, `ANNLEC`, `ANLDEF`… for AN; `SN…` for Sénat). `lastWord` is the date of the first `ANLDEF` step. CMP outcome: `false` if an `ANNLEC`/`SNNLEC` step follows the CMP, `true` if a `CMP-DEBATS` step exists, else `null`.

- [ ] Fixture: a finance bill with two engagements (one with two motions), a CMP followed by `ANNLEC`, an `ANLDEF` step; a second text engaged the same day as one motion date; a « rectificative » title.
- [ ] Tests for each rule above, including the two Review Focus cases. Implement, run, commit.

### Task 3: Fact sentences and pages

**Files:** Modify `server/src/glossary.ts`, `server/src/text-page.ts`, `server/src/vote-page.ts`, `server/src/fiche-markdown.ts`, `server/src/app.ts`, `dashboard/fiches.css`; Tests in `glossary.test.ts`, `text-page.test.ts`, `vote-page.test.ts`.

**Interfaces — Produces:** `factSentences(id: string, facts: ProcedureFacts, voteHref: (n: number) => string): string[]`; `TextExtras.procedure?: ProcedureFacts`.

Copy (exact): « Engagé N fois : le 11 décembre 2026, le 16 décembre 2026. » ; « Motion de censure du 14 décembre 2026 : 263 voix pour, il en fallait 289. » (with a link « le vote » to the scrutin) ; « Une CMP s'est réunie le … : pas d'accord. » / « … : accord. » ; « N lectures à l'Assemblée, M au Sénat. » ; « L'Assemblée a eu le dernier mot le … » ; « Procédure accélérée engagée le … ».

- [ ] Text page: after the path section, a strip « Les mots de la procédure » listing navette always and each other term that has facts. Markdown: same terms as a list with definition and facts.
- [ ] Vote page: « suffrages exprimés » becomes a term button; a MOC page gets « motion de censure » and « majorité absolue » buttons in its threshold block.
- [ ] CSS: `.gcard` card in the fiches DA, readable at 390 px.
- [ ] Tests, run the server suite, commit.

### Task 4: /glossaire page

**Files:** Modify `server/src/app.ts`, `server/src/edge-cache.ts`, `server/src/site-chrome.ts`, `dashboard/methode.html`, `roadmap.md`; Test `server/tests/glossary.test.ts`, `edge-cache.test.ts`.

- [ ] `GET /glossaire`: every term as `<section id="<id>">` with label, definition, source; served with the site chrome, indexable, in `LONG_LIVED`, in the sitemap; footer link « Glossaire » next to « Méthode et limites ».
- [ ] roadmap R14: glossary shipped (path illustration still open).
- [ ] Full server and Python suites, commit, merge to main.
