# AGENTS.md

Instructions for coding agents (Claude Code, Codex, Cursor...) working on Polititia.
`CLAUDE.md` only imports this file: edit this one.

## What Polititia is

A free, non-profit site that lets citizens read the activity of the Assemblée
nationale (and soon the Sénat): who said what, who voted what, on which text.
One maintainer. The product plan is `roadmap.md` (in French): start any feature
from its case number there (R1 to R25) and from its section 10 decisions, not
from guesses.

## Public or private: where a file goes

This repository is **public**. The project memory (decisions, open
questions, state of the project) is the wiki of the private repository
`Hemiscope/strategie`: read `docs/wiki/index.md` there before any task.

Hémiscope lives in two repositories (decision D-033):

- **`Hemiscope/Hemiscope`, public** (AGPL-3.0): the code, tests and fixtures,
  `roadmap.md`, methods and technical specs (`docs/plans/` for a feature,
  `docs/superpowers/`), README, LICENSE, AGENTS.md. Anything a visitor or a
  contributor must be able to check.
- **`Hemiscope/strategie`, private**: the project wiki `docs/wiki/`
  (decisions, open questions, state of the project), the brand and design
  (`design/`: logos sources, mockups, moodboards, waiting page), strategy and
  business plans (business model, prices, Pro offer, funding, legal setup,
  partners, market and competitor studies), communication and social media
  plans, any list of people or accounts (journalists, deputies, contacts),
  meeting notes.

**When in doubt, private.** Never copy a private file into the public
repository, even in a pull request: an open pull request is public. A
decision taken while working on the public repository is recorded in the
private wiki through a separate pull request on `Hemiscope/strategie`.

Agents work with both repositories cloned side by side (`../strategie` from
the public one, `../Hemiscope` from the private one) and read the wiki first.

CI enforces part of this rule: `.github/workflows/confidentiality.yml` fails
when a private path or a known private marker appears in this repository.

## Layout

- Python pipeline at the root (`extract_speeches.py`, `analyze_*.py`,
  `build_analytics_db.py`, `build_agenda_db.py`, `describe_texts.py`...) turns
  the official open data into `analytics.sqlite` and `agenda.sqlite`.
  `scripts/` downloads the raw data. Order of the steps: README, "Rebuild Pipeline".
- `server/`: Node 22 server (Hono, Better Auth, Node's built-in SQLite),
  TypeScript run directly by Node with `--experimental-strip-types`, no build step.
- `dashboard/`: static HTML, CSS and plain JS served by the server.
- `themes/`, `stances/`: curated lexicons and reviews, edited by hand.
- `.github/workflows/`: `tests.yml` (CI) and the data jobs (refresh data,
  agenda, nightly text descriptions). The data jobs run on `main` only and
  publish to the `data` release: do not trigger them to test a change.

## Commands

```bash
# Python tests (from the root)
uv sync --frozen --extra topics
uv run --extra topics --with pytest pytest -q

# Server tests
cd server && npm ci && npm test

# Run the site locally (needs the built databases, see README)
cd server && cp .env.example .env && npm start   # http://127.0.0.1:8000
```

Both suites must pass before a pull request; CI runs them on every PR.
Tests read only `tests/fixtures` and `server/fixtures`: never make a test
download data or call a paid API.

## How to work here

- Write a failing test first for any behaviour change, then the code.
- Keep dependencies minimal. The Python project has no runtime dependency
  outside the optional extras; the server compiles no native module. Ask
  before adding one.
- Code, comments, identifiers and README are in English. Everything a visitor
  reads (pages, emails) and `roadmap.md` are in French.
- The home page shows only features already live. Each home block carries a
  `data-feature` attribute naming its feature (from the Hemiscope redesign
  on). A pull request that ships or
  removes an R case says in its description which home block it adds,
  changes or removes (or "none").
- Production sits behind Cloudflare, which caches what `server/src/edge-cache.ts`
  allows. A new route is not cached unless added there; never add a metered,
  personal or admin route, nor one whose answer depends on the visitor.
- Small pull requests, one subject each, title in French. Update `roadmap.md`
  when a case changes status, and the README when a command or variable changes.
- Never commit data or secrets: `data/`, `*.sqlite`, `.env`, `outreach/`
  are ignored on purpose (personal contact data in `outreach/`).

## Editorial rules the code must respect

These are public promises (roadmap.md, section 2.1 and 7). A change that breaks
one is a bug, even if the tests pass.

- Official sources only, and every figure links to its source.
- The same rules for every deputy and every group: no special case by name,
  party or group.
- No "best" or "worst" ranking, no sentiment score, no psychological label.
- An automatic method ships only if its precision is at least 85 % on a sample of
  at least 100 results. An AI judge scores the whole sample; a person rereads only
  the cases where the judge and the method disagree. Sample, judge and rate go on
  the Méthode page.
- AI-written content: closed corpus, one cited source per sentence, identical
  template for every text, model and parameters recorded, generated once in a
  batch and cached, never generated on the fly for a visitor. Only exception:
  R19 (questions) builds a query per question, but its answer holds only query
  results and cited passages.
- AI models: text descriptions use DeepSeek V4.1 Flash through OpenRouter,
  temperature 0, nightly batch; R19 uses Mistral Small 4, called at Mistral directly,
  with SQLite FTS5 search (no vectors). Monthly caps with automatic cut-off: $50 for texts, $20 for questions.
  Hearing themes use TypeSafe Jev through OpenRouter's Decisions API, threshold 0.5, answers cached,
  capped at $1 per daily run (classify_hearings.py).
  Do not change a model, a provider or a cap without the maintainer's decision.
- No new AI-written feature goes live in the eight weeks before a national
  election (for 2027: from mid-February 2027).
