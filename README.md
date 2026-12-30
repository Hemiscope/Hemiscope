# Hémiscope

Hemiscope lets anyone read the activity of the Assemblée
nationale: what each deputy and group says, votes and announces, on which
text, for any period of the 17th legislature. Built only from official open
data (Syceron debate XML, actors and organs, public votes, legislative files,
agenda, amendments and questions). Free and non-profit.

- Site: https://hemiscope.fr (launch page for now)
- Code: https://github.com/Hemiscope/Hemiscope, under the AGPL-3.0 (see
  [License](#license))
- Project context for people and agents (decisions, product, brand, stack):
  `docs/wiki/` (added by the wiki pull request)
- Product plan and case numbers (R1 to R19): [`roadmap.md`](roadmap.md), in French
- Working rules for contributors and coding agents: [`AGENTS.md`](AGENTS.md);
  contribution agreement: [`CONTRIBUTING.md`](CONTRIBUTING.md)

The project started in 2026 with students of the Università della Svizzera
italiana (USI), whose first dashboard and n-gram analysis are still part of
the code.

## Data Sources

Raw data is not committed. Both downloaders write under `data/raw/`, which is
ignored by git.

- Debates (comptes rendus): https://data.assemblee-nationale.fr/travaux-parlementaires/debats
- Actors, mandates and organs (AMO), public votes (scrutins) and legislative files (dossiers).
- Agenda (réunions): public sittings and committee meetings, their order of
  business and committee attendance. Kept as `data/raw/opendata/agenda.json.zip`,
  not extracted.
- Amendments and written, government and oral questions. Kept as
  `data/raw/opendata/{amendements,questions_ecrites,questions_gouvernement,questions_orales}.json.zip`,
  not extracted (the amendments archive is about 380 MB).

## Rebuild Pipeline

Run from the repository root.

```bash
uv run python scripts/download_assemblee_data.py
uv run python scripts/download_open_data.py  # AMO, votes, dossiers (and their exposés des motifs), agenda, amendments, questions, petitions
uv run python extract_speeches.py "data/raw/xml/compteRendu/*.xml" "extracted_texts/project_full"
uv run --extra topics python analyze_themes.py
uv run python analyze_stances.py
uv run python scripts/collect_state_accounts.py  # State accounts, mission texts and indicators (optional)
uv run --extra court python scripts/collect_court_notes.py  # Cour des comptes budget notes and recommendations (optional, slow the first time)
uv run python build_analytics_db.py  # add --budget-sources DIR for the credits (see below)
uv run python dashboard/build_dashboard_data.py
uv run python scripts/build_communes.py
uv run python build_agenda_db.py
```

- `describe_texts.py` (AI text descriptions, run nightly by its own workflow) stops writing once the
  month's OpenRouter spending reaches `--monthly-cap-usd` (variable `TEXTS_MONTHLY_CAP_USD`, default 50);
  the spending is kept in `analysis_outputs/texts/spend.json`.
- `extract_speeches.py` writes the dated speech index
  `extracted_texts/project_full/speeches.jsonl` (agenda item, bill number,
  article, `acteur_id`) and one file per speaker. Interruptions and stage
  directions are kept out of that text and written to `asides.jsonl`.
- `analyze_themes.py` attributes speeches to the curated themes of
  `themes/lexicon.json`: first by the bill being debated and its committee,
  then by keyword density (never a single keyword). Output:
  `analysis_outputs/themes/`.
- `analyze_stances.py` finds explicit vote announcements ("nous voterons ce
  texte") with high-precision rules, evaluates them on
  `stances/gold/stance_labels.jsonl` and only publishes methods whose measured
  precision is at least 85 %. `--nli` adds a zero-shot NLI classifier (needs
  `transformers`). Output: `analysis_outputs/stances/`.
- `build_analytics_db.py` builds `analysis_outputs/analytics.sqlite`: monthly
  aggregates, n-gram counts, theme attributions, votes and stances, so the
  server can answer for any period. It also checks the stances against the
  speakers' actual key votes. N-gram counts per speaker and group also record
  the number of distinct sittings: a distinctive phrase must come from at
  least 3 sittings, and its "×N" ratio is only shown with at least 10 uses by
  the speaker and 20 by everyone else (otherwise the raw counts are shown).
  The same file stores interruptions, applause and protests (`reactions.kind`
  is `applaudissement` or `protestation`: protests, exclamations and boos aimed
  at the speaker, with the reacting groups and how many camps other than the
  speaker's they span; camps are the June 2024 alliances, see `asides.CAMPS`),
  wording rates (negation, obligation, possibility, pronouns) and named
  colleagues, read from `asides.jsonl` when that file sits next to the speech
  index. A database built before applause carried camps still serves, without
  the applause section; one built before protests were read serves without the
  « chahutés » ranking.
  It also stores the amendments and the written, government and oral questions
  (tables `amendments`, `amendment_cosigners`, `questions`) read from the zips of
  `data/raw/opendata/` (`--amendments`, `--questions`; a missing zip is skipped),
  and writes in `meta.joinCoverage` how many votes, speeches, amendments and
  questions it could tie to a dossier, a deputy or a group.
- `scripts/collect_state_accounts.py` asks data.economie.gouv.fr (Licence Ouverte 2.0, standard library
  only, one `exports/json` request per dataset, retried when the portal drops the connection) for the
  State's accounting charges per mission and year (`balances_des_comptes_etat`, summed by the API), the
  official text presenting each mission, and the performance indicators of the annual performance
  projects and reports (2022 to 2024, then the RAP 2025 dataset). It writes
  `data/raw/state/state-accounts.jsonl.gz`, one JSON line per row with a `source` (`balances`, `purposes`,
  `performance`), and leaves the old file alone when a source answers with too few rows. The weekly
  collection publishes it as the asset `state-accounts.jsonl.gz` of the `data` release; the refresh
  workflow downloads it when it exists.
- `scripts/collect_court_notes.py` (needs `uv sync --extra court`, which adds pypdf and xlrd) reads the
  publication pages of the Cour des comptes' annual report on the State budget (which lists the "notes
  d'analyse de l'exécution budgétaire", one per mission), of the certification of the State's accounts and of
  the report on public finances, exercises 2023 and later, and the numbered recommendations of each PDF
  (`court_notes.py`: the list at the start of a note and the passage of the body count once, the body wording and
  page win; the follow-up annex about the previous year's recommendations is not read). The pages are found in the
  site's publications sitemap (`--seed URL` names pages instead); it is polite (one request at a time, `--pause`
  seconds before each, no address with a query string, which `robots.txt` of ccomptes.fr forbids) and
  incremental: a note already in the previous file with the same PDF address is not downloaded again, and
  `--limit N` stops after N PDFs. It writes `data/raw/court/court-notes.jsonl.gz`, one JSON line per note
  (`id`, `title`, `kind` = `note_execution`, `budget_etat`, `certification` or `finances_publiques`,
  `exercise`, `published_on`, `mission_label` as the Cour prints it, `page_url`, `pdf_url`, `recommendations`
  with `number`, `text` (word for word as printed, only line breaks joined), `status`, `addressee` and the PDF `page`), and `--summary FILE` appends the notes per exercise, the missions
  without a note in the latest exercise and (on a first run, or with `--legal`) the reuse terms of the site's
  legal notice. `.github/workflows/collect-court-notes.yml` runs it every Monday at 05:00 UTC, on `main` only,
  next to `collect_state_accounts.py`, and publishes `court-notes.jsonl.gz` and `state-accounts.jsonl.gz` on the
  `data` release; the refresh workflow downloads them when they exist.
- `build_analytics_db.py --court-notes PATH` (default `data/raw/court/court-notes.jsonl.gz`, skipped when
  missing) stores `court_notes` and `court_recommendations`. A mission note is tied to its mission page by its
  label: the label as the Cour prints it and the labels of the `missions` table (the finance bill's, the
  accounts') are compared without case, accents, punctuation or the word "Mission"; then `court/court_labels.csv`
  (`mission_label`, `code`: a mission the Cour called by an older name, tied to its accounts code, which
  `court/missions_alias.csv` brings to the current one). A label that matches none leaves the note without a slug
  and is listed in `meta.courtNotes.unmatchedMissionLabels`; "Recettes fiscales", "Dépenses fiscales" and the levies
  are no mission and are listed apart in `meta.courtNotes.nonMissionLabels`; `meta.joinCoverage.court_notes`
  counts the notes tied to a mission out of the mission notes (non-missions left out).
- `build_analytics_db.py --state-accounts PATH` (default `data/raw/state/state-accounts.jsonl.gz`, skipped
  when missing) stores the missions (`missions`: accounts code `M` + the two letters of an amendment's
  mission code, label, slug and presentation text of the latest year; `general_budget` tells the general budget from special accounts and annexed budgets, and `plain` holds the phrase of `court/missions_plain.csv`), their charges (`mission_charges`,
  accounting charges, not voted credits) and their indicators (`mission_indicators`, status `reached`,
  `improved`, `not_improved` or `missing`; the official label is kept as published, and a row with a status but no figure keeps it with an empty result),
  and fills `amendments.mission_slug`. A mission whose code changes between budgets goes in
  `court/missions_alias.csv` (`code_ancien`, `code_nouveau`, two letters) so it keeps one page.
  `court/missions_plain.csv` holds one plain phrase per general-budget mission (for the mission pages;
  `meta.budgetCoverage.missionsWithoutPlainPhrase` lists the codes of the latest finance bill without one, `plainWithoutMission` the phrases whose code matches no mission, `creditCodesWithoutMission` the credit codes with no mission).
- `build_analytics_db.py --budget-sources DIR` reads the budget.gouv.fr files, which block robots: twice a
  year (October for the finance bill, then the initial finance law once voted, April for the results bill) the maintainer downloads them and
  uploads them to the `data` release as assets named `budget-*`. Recognised by name (table `CREDIT_FILES`
  of `state_credits.py`, one row per file and year): the results bill ZIP `plrg-YYYY-donnees-ouvertes-v2.zip`
  (`Annexe1-Etat_CP-YYYY.csv` and `Annexe1-Etat_AE-YYYY.csv`) and the finance bill
  `plf-YYYY-depenses-destination-nature.xls` and the initial finance law "Crédits AE et CP votés"
  `lfi-YYYY-credits-votes.xls` (or the same tables saved as CSV). They fill `mission_credits`:
  per mission, the credits proposed by the Government (`plf`), voted (`lfi`) and spent (`executed`), each
  with the budget.gouv.fr page of its file. Executed rows reach their mission through the programme number
  and the programme map of the finance bill; a closed programme stays out and is listed in
  `meta.budgetCoverage.unmappedProgrammes`. Reading the `.xls` needs `uv sync --extra court` (xlrd); the
  core pipeline and the tests stay on the standard library. A new drop needs one new row in `CREDIT_FILES`.
- `python public_finance.py DIR` (default `data/raw/insee`) downloads Insee's tables of public money
  (`PUBLIC_FILES`: 3.307 spending by COFOG function and sub-sector, 3.201 spending and revenue, 3.217 main
  taxes; national accounts, published each December for the previous year). A file that fails or is not an
  `.xlsx` is skipped. `build_analytics_db.py --public-finance DIR` reads them with the standard library and
  fills `public_spending`, `public_revenue` (five revenue kinds and the borrowing, which add up to the
  spending) and `public_taxes`; refresh-data runs both. When Insee moves the files, update the URLs in
  `PUBLIC_FILES`. Budget amendments also keep their lines per programme in `amendment_programmes`
  (payment credits taken, negative, or given, positive).
- `dashboard/build_dashboard_data.py` writes the small first-load bundle
  `dashboard/data/dashboard-data.json` (people, groups, style markers, and
  each deputy's constituency from AMO).
- `scripts/build_communes.py` writes `dashboard/data/communes.json`, the
  commune and postal code → constituency table behind « Trouver mon député »
  (INSEE, La Poste, and the 2024 polling stations for the arrondissements of
  Paris, Lyon and Marseille; sources cached under `data/raw/geo/`). It ends
  with a coverage check against the open seats.
- `build_agenda_db.py` writes `analysis_outputs/agenda.sqlite`
  (`agenda_schema.sql`) from the Agenda archive, in a few seconds: every
  sitting and committee meeting of the legislature, past and announced, with
  its state (confirmed, possible, cancelled, removed), the items of the order
  of business and the legislative dossier each item is about, and, for
  committee meetings, every member marked present, excused or absent. The
  dataset also announces Senate sittings (`organ_type = 'SENAT'`); an Assembly
  sitting's `report_ref` is the `session_uid` of its speeches in
  `analytics.sqlite`. For each dossier on the agenda, the `dossiers` table
  stores what the agenda page shows next to it: Government or Members' bill,
  the chamber where it was first deposited, the first author and his or her
  group, the committee in charge and the lexicon themes its title names
  (`analyze_themes.title_themes`). Organ names, authors and groups come from
  AMO and dossiers from the dossiers download; a name or title missing from
  them is left empty (information missions, for instance, are not all in AMO,
  and publish no attendance). It also fills `hearings` and `hearing_themes`:
  the committee meetings that hold an audition or a round table, the
  convocation lines shown and their lexicon themes (rules and measured
  precision in `hearings.py`; samples in `themes/gold/hearing_*_sample.jsonl`),
  served by `/api/auditions` to the « Auditions » tab. It only needs
  `download_open_data.py --only amo dossiers agenda`, so it can run on its own.
- `scripts/export_reports.py` exports derived data as CSV files (roadmap R13)
  from `analytics.sqlite`, into `analysis_outputs/exports/` (not versioned):
  interruptions, applause, protests, speeches and words per deputy and group
  (window and legislature), amendments, speeches and votes of the texts voted
  in the window, the votes of its last 7 days with each group's position and
  cohesion, the data of each /budget chart, and the Cour des comptes' notes,
  reports and recommendations (`constats_cour.csv`, each recommendation word for
  word with its PDF page; its `online` column follows the site, recommendations
  included only once `--court-recommendations-published` or
  `COURT_RECOMMENDATIONS_PUBLISHED=1` says they are shown). Each row holds a raw value, a
  definition id, its period, its official source and the computation date;
  `definitions.csv` gives each definition and the method version. No rank:
  files are sorted by group, then name.
  `--since`/`--until` set the window (default: the 28 days ending on the latest
  date of the database), `--vote-days` the days of votes (0: whole window),
  `--db` and `--out` the paths.

`uv run --extra topics --with pytest pytest -q` runs the Python tests (add `--extra court` to also run the one
that reads a PDF with pypdf; CI does).

### Daily agenda refresh

`.github/workflows/refresh-agenda.yml` rebuilds `agenda.sqlite` every day at
04:13, 06:13 and 08:13 UTC, since GitHub delays or drops busy scheduled slots
(or by hand from the Actions tab), and publishes it on the `data`
release as `agenda.sqlite.gz`, next to the daily `analytics.sqlite.gz`. It
refuses to publish a database smaller than the current legislature
(800 sittings, 5,000 committee meetings, 4,000 agenda items, 100,000
attendance rows) or one with an unexpected attendance status. These floors
only hold within one legislature: lower them after a dissolution.

## Serve Dashboard

A small Node server (Hono, Better Auth, SQLite) serves the dashboard and
answers every analysis from `analytics.sqlite`. Sessions and the free-analysis
counter live in `server/data/auth.sqlite`.

Node.js 22.13 or newer is required (`node -v`). From `server/`, install dependencies once, then start. `npm start` runs the TypeScript entry with Node itself. Sessions are stored with Node's built-in SQLite, so the install does not compile a native module and does not need Visual Studio or `pnpm approve-builds`.

```bash
cp server/.env.example server/.env
# set BETTER_AUTH_SECRET to a 32+ character random string before production
cd server
npm install
npm start
```

On Windows Command Prompt the same two commands apply. `npm start` alone fails with « tsx n'est pas reconnu » when `npm install` has not been run in `server/`.

Open http://127.0.0.1:8000.

- `/` is the home page (`dashboard/accueil.html`): what the tool does, a
  deputy search and a few figures filled in by the server. The dashboard
  lives at `/hemicycle`; `/` still opens it directly when the link carries
  dashboard parameters (`?depute=`, `?suivre=`, `?verifie=`...), so shared
  and emailed links keep working. Campaign tags (`utm_*`) alone land on the
  home page.
- The first screen is free. Each analysis a visitor asks for (a deputy, a
  group, a theme or the Assembly, for a period) counts once, whatever the
  number of requests behind it; seeing it again is free.
- After 10 analyses (IP **and** device cookie), access stays free once the
  visitor confirms an email: a magic link, valid 15 minutes. The address is
  stored only after the link is opened, and only to tell people from robots.
  A honeypot field, a disposable-domain list, a per-IP rate limit (5 per hour,
  IPv6 counted per /64), a resend cooldown, at most 5 links per address and
  per day, a service-wide `EMAIL_DAILY_LIMIT` and optional Cloudflare Turnstile
  protect the form.
- Signed-in accounts have no analysis quota, only a ceiling against scraping
  (`ACCOUNT_REQUESTS_PER_MINUTE`, `ACCOUNT_REQUESTS_PER_DAY`); administrators
  are not limited.
- With no mailer configured (development on this machine only: `HOST` and
  `BETTER_AUTH_URL` on localhost), the link is logged and shown in the
  browser. Outside localhost, development mode refuses to start without
  `BETTER_AUTH_SECRET` and never shows the link.
- Only two Better Auth routes are reachable: `GET /api/auth/magic-link/verify`
  and `POST /api/auth/sign-out`. Links are always requested through
  `/api/register`, so its checks cannot be skipped.
- « Se connecter » in the header sends the same link at any time. A known
  address gets its existing account back; nothing is created twice. Sessions
  last 30 days and are extended at most once a day while the account is used,
  so only 30 days without a visit sign a person out.
- `/conditions` states the terms and retention; `/mentions-legales` holds the
  legal notice (publisher, host, right of reply); `/methode` explains how themes,
  distinctive phrases, votes and estimated stances are computed.
- `/agenda` lists the public sittings announced by the Assembly, item by item,
  then, for each text on the programme, who deposited it, the committee in
  charge, its theme and what Hemiscope already holds on it in public session
  (speeches, public votes, key votes), and the committee meetings of the next
  seven days. It is rendered by the server from `agenda.sqlite` and is free:
  it is not an analysis. The home page shows the texts of the next seven days.
  In production the server downloads `agenda.sqlite.gz` from the `data`
  release at start (when its copy is more than three hours old) and every
  three hours, into `DATA_DIR`; a download that does not read back as an
  agenda database leaves the current file in place.
- Three fiches are rendered by the server from `analytics.sqlite` and the
  bundle, free (not metered) and kept a day at the edge: `/scrutin/<number>`
  (a public vote: result, majority threshold, hemicycle, each group's vote,
  the other votes of the same text that day, a deputy lookup),
  `/texte/<uid>` (a legislative dossier: authors, journey between the two
  chambers, AI description when there is one, votes of each reading, what each
  group said) and `/depute/<id>` (a deputy: seat, three activity markers,
  topics, final votes, votes against the group, latest speeches, « Suivre »,
  then the tool's analyses: vote announcements, key votes missed, whole
  speeches, « En séance », distinctive words). `/depute/<id>/theme/<theme>`
  is the same deputy on one theme, indexed from 5 speeches on it. The
  analyses are in the HTML for everyone and declared as metered content in
  the JSON-LD; in the browser `fiches.js` calls `POST /api/meter`, which
  counts one free analysis under the tool's key and folds them once the free
  analyses are used up.
  An unknown or malformed id answers 404 with the site's « not found » page.
  A fiche that only repeats the official source is `noindex, follow`. The
  dashboard's vote cards, text cards and deputy detail,
  the home page's latest vote and the agenda's texts link to them; the older
  `/hemicycle?scrutin=N` address keeps working and names the fiche as its
  canonical address when it exists. `/hemicycle?depute=<id>[&theme=<t>]` (or
  `/?depute=`) moves for good (301) to the deputy page, campaign tags kept,
  except during a sign-in or follow (`suivre`, `verifie`, `error`,
  `connexion`, `abonner`).
- Budget pages, also rendered from `analytics.sqlite`, free and kept a day at the edge: `/budget` (« Où vont
  1 000 € de dépenses de l'État »: the general budget's payment credits of the most recent file, the finance
  bill as the Government proposed it or the voted finance law when that file is available, the page saying
  which; one line per mission, rounded by largest remainder to exactly 1 000 €) and `/budget/<mission>` (one
  page per mission code: what it funds, credits proposed, voted and paid, accounting charges kept apart, performance
  indicators as the administration publishes them, the Cour des comptes notes and recommendations, and the
  état B amendments filed on the mission, the 50 most recent per budget, identical ones shown once). The
  « Budget » link of the menu and the `/budget` line of `/llms.txt` appear only when the database holds the
  budget shares (a credits file). A mission page is indexed when the mission is in the general budget or
  has amendments or notes, otherwise `noindex, follow`; the recommendations stay hidden until
  `COURT_RECOMMENDATIONS_PUBLISHED=1`, and the sentences and amendments citing the Cour on text and deputy
  pages until `COURT_CITATIONS_PUBLISHED=1` (see the variable table below). The method, with the two automatic
  methods and their measured precision, is on `/methode#budget`.
- Petitions (roadmap case 10): `build_analytics_db.py` reads `data/raw/opendata/petitions.csv`, the weekly
  survey data.gouv.fr makes of the Assemblée's petition platform (`download_open_data.py --only petitions`,
  Licence Ouverte 2.0), and keeps the petitions of the current legislature filed with a permanent committee:
  title, filing date, signatures, committee and official link, never their text, author or status
  (`petitions.py`). Without the file, there are none. A text page and the domain page of the tool list the
  petitions filed with the committee of that domain, newest first, once `PETITIONS_PUBLISHED=1`. A title
  listed in `petitions/masked.txt` is replaced by « Titre non reproduit sur Hemiscope ».
- Exposés des motifs (roadmap R5, « Le texte en bref »): right after the dossiers archive,
  `download_open_data.py` fetches the exposé of the first deposited text of each dossier debated in the
  Assemblée, one page per text (about 450 pages, five minutes): the Assemblée's open-data HTML
  (`/dyn/opendata/<uid>.html`) for a text filed there, senat.fr (`/leg/exposes-des-motifs/…-expose.html`) for
  one filed at the Sénat first. It writes `data/raw/opendata/motives.jsonl` (`motives.py`), which
  `build_analytics_db.py --motives` reads into `dossier_motives`: the first paragraphs, word for word, cut at
  the end of a sentence. A page that cannot be read gives no block on the text page, never a warning there.
  Finance bills give no excerpt: their motives come article by article, under no general heading.
- Robots: `/robots.txt` (everything allowed but `/api/`, `/admin`,
  `/desabonnement` and `/lettre/`, no rule of its own for AI crawlers), `/sitemap.xml` (an
  index of `/sitemap-pages.xml`, `-deputes`, `-textes`, `-scrutins` and `-budget`, which
  list only the indexed fiches, from `Analytics.indexableFiches()`, the same
  rule as each fiche's `meta robots`) and `/llms.txt` (what the site is, the
  fiche and budget address templates, the method page and the licences: contents
  CC BY-SA 4.0, data Licence Ouverte 2.0). All three are kept a day at the
  edge; the purge after each data refresh updates the sitemap. Declare
  `https://hemiscope.fr/sitemap.xml` in Google Search Console and Bing
  Webmaster Tools.
- `GET /api/communes?q=` (free, same origin, 120 per minute and per IP)
  searches communes by name or postal code; without `communes.json` it
  answers 503 and the dashboard hides the finder.
- Shared links show a card: the server injects the Open Graph and Twitter tags
  of `?depute=`, `?groupe=` or `?theme=` into the page, and draws the
  1200×630 PNG at `/og/depute/<id>.png` (also `groupe`, `theme`,
  `accueil.png`). Text, vote and budget pages name their own card,
  `/og/texte/<uid>.png`, `/og/scrutin/<n>.png` and `/og/budget.png`: the
  official title, a date and at most one figure the page shows. Cards are cached in memory and for a day by clients; new
  renders are limited to 30 per minute and per IP.

When `SIGNUP_NOTIFY_EMAIL` is set, each new account triggers a notification to
that address with the user's email and IP address. There is no default
recipient: without the variable (or with `off`), nobody is notified and the
server warns at start in production. It is sent through the same Resend
mailer, so it requires `RESEND_API_KEY` and `EMAIL_FROM`.

The client IP (quota, sign-up limit, Better Auth rate limit, notification) is
the socket address unless `TRUST_PROXY` says otherwise:

- `TRUST_PROXY=1` (or `2`, `3`…): that many reverse proxies append to
  `X-Forwarded-For`. The address is read from the right, so entries a client
  adds on the left are ignored. A count larger than the real chain lets
  clients choose their address again; a smaller one gives everyone the
  proxy's address.
- `TRUST_PROXY=cloudflare`: the server is only reachable through Cloudflare.
  The IP comes from `CF-Connecting-IP`, the location from `CF-IPCountry` and
  `CF-IPCity`.

In production, the server logs a warning once if a request carries
`X-Forwarded-For` while `TRUST_PROXY=0`.

#### Deploying on Render

`.github/workflows/deploy.yml` deploys production after each push to `main`,
once the Tests workflow has passed on that commit: it calls the Render deploy
hook (`RENDER_DEPLOY_HOOK_URL`, a secret of the `production` environment, also
used by refresh-data). Auto-Deploy stays off on the Render service, so a merge
deploys once, and never when the tests fail.

#### Setting TRUST_PROXY on Render

Render runs the service behind its own proxies (Cloudflare, then Render's load
balancer), even without a Cloudflare account of yours; a custom domain proxied
by your own Cloudflare zone adds more. The service must listen on `0.0.0.0`,
so with `TRUST_PROXY=0` every visitor gets the proxy's address and shares one
quota. The admin page measures the chain instead of guessing it:

1. Set `ADMIN_EMAILS` on Render and deploy.
2. Open `/admin`, section « Adresse IP vue par le serveur ». Compare « votre
   adresse probable » with the address https://ifconfig.me shows in the same
   browser.
3. If they match, set the suggested value (`TRUST_PROXY=2`, for instance) in
   the service's Environment and redeploy.
4. Back on `/admin`, the address kept by the server must be yours, and
   « Tester l'usurpation » must succeed (a forged `X-Forwarded-For`, plus a
   forged `CF-Connecting-IP` with `TRUST_PROXY=cloudflare`, does not change
   it). If it fails, the value is too high.
5. Sign up with a test address and check that the IP in the signup
   notification is yours.

#### Cloudflare edge cache

The site's own domain can sit behind a Cloudflare zone that keeps the public
pages and the open-data API reads close to visitors. The server decides what
may be kept: it adds `Cloudflare-CDN-Cache-Control: max-age=N` (an instruction
for the edge only, removed before the browser) to GET answers that are the same
for everyone, and browsers still receive `Cache-Control: no-store`. The rules
live in `server/src/edge-cache.ts`: home page and agenda 15 minutes; other
pages, fiches, `robots.txt`, `llms.txt`, the sitemap, scripts, images, share cards, `/api/votes`, `/api/texts`,
`/api/vote/<n>`, `/api/palmares/<list>/<deputy>` and `/api/communes` one day. Metered analyses
(`/api/politician`, `/api/party`, `/api/theme`, `/api/assembly`), accounts,
`/admin`, error answers, answers setting a cookie and campaign links
(`utm_*`) are never marked: the quota and the campaign counts must see every
request. A tagged link has its own cache key (Cloudflare keys on the full
query string by default), so it always reaches the server and is counted.
Keep it that way: a Cloudflare rule that ignores or strips the query string
from the cache key would let the edge answer tagged visits, which would then
go uncounted.

Setup, once:

1. Add the domain to Cloudflare, proxied (orange cloud), pointing at the
   Render service.
2. Caching > Cache Rules: one rule for the hostname, « Eligible for cache »,
   Edge TTL « Use cache-control header if present, bypass cache if not ».
   Without it Cloudflare does not keep HTML or JSON.
3. Create an API token limited to « Zone > Cache Purge » on that zone, then
   set `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_API_TOKEN` on Render.
4. Set `TRUST_PROXY` again with the `/admin` check above: the zone adds a hop.

Each deploy (hence each data collection, which redeploys) purges the whole
zone 90 seconds after the server starts, once Render has switched traffic to
the new instance. The log says « Cloudflare cache purged. » or that the purge
failed, in which case pages refresh at the latest when their age runs out.
Check a page with `curl -sI https://<domain>/api/votes | grep -i cf-cache-status`:
`MISS` then `HIT`. A metered route must answer `DYNAMIC` or `BYPASS`.

Do not serve `dashboard/` with a static server in production: the analyses
would bypass the quota.

### Administration

`/admin` lists the accounts and lets an administrator block or unblock them.
It also shows each account's requests (today, 7 days, 30 days, total), the
daily requests over 30 days, and where accounts connect from (countries and
cities). Only signed-in accounts whose email is listed in `ADMIN_EMAILS`
(comma-separated) can open it: for everyone else, signed in or not, `/admin`,
`/admin.js` and `/api/admin/*` answer 404, as they do without `ADMIN_EMAILS`.
The page has no sign-in form: an administrator signs in from the homepage
(« Se connecter ») and then opens `/admin`. Adding an administrator means
editing `ADMIN_EMAILS` and restarting the server.

- A request is one analysis call (deputy, group, theme, Assembly) made by a
  signed-in account. Anonymous visitors are not tied to an account: only
  their 30-day total appears.
- Blocking closes the account's sessions at once, refuses new sessions and
  refuses to send it a new link. The person falls back to the anonymous free
  quota. Administrators cannot be blocked.
- The location is the country and city deduced from the IP address at sign-in
  and at each request. The IP address itself is not stored for this. With
  `TRUST_PROXY=cloudflare`, the `CF-IPCountry` and `CF-IPCity` headers are
  used. Otherwise, download the free DB-IP Lite database (CC BY 4.0) once
  a month:

```bash
cd server
npm run geoip               # city precision, about 130 MB on disk and in memory
npm run geoip -- --country  # country only, about 8 MB
```

The running server reloads the file within 10 minutes. On hosts where the
data disk is only mounted at runtime (Render), start with
`npm run geoip -- --if-stale && npm start`: the file is only downloaded when
missing or older than 30 days, and a failed download never blocks the start. Request counts and
locations are kept 12 months and deleted with the account.

Automatic sending: the last step of `.github/workflows/refresh-data.yml` reads
the last corpus day of the new database, then calls `POST /api/cron/alerts`
with `Authorization: Bearer $ALERTS_CRON_TOKEN` and `{"through": "<day>"}`.
The server answers 409 `stale` while it still runs an older database: the step
retries for up to 45 minutes, then fails without sending anything. It then
polls `GET /api/cron/alerts` and logs the counts (sent, failed, up to date),
never an address. A second call for the same corpus day sends nothing new: each
follow remembers the last corpus day already reported. Without
`ALERTS_CRON_TOKEN` on the server the route answers 404; without the
`ALERTS_CRON_TOKEN` secret in the `production` environment the step is skipped.

### « S'abonner à un thème » alerts

A signed-in account can follow any of the 31 themes (`GET/POST /api/theme-follows`
with `{"theme", "consent": true}`, `DELETE /api/theme-follows/:id`); the POST is
refused without the consent the dialog asks for, since a followed theme can
reveal an opinion. The server sends one email a day per account, from 9 a.m.
Paris time (checked every 15 minutes, claimed once a day in `scheduled_runs`),
only when the account has news: a text of the theme on the order of business or
debated in a sitting, a committee hearing on the theme, a vote on a whole text
of the theme. Votes come the day after from agenda.sqlite (`key_votes`, built
from the Scrutins download with the same theme rule as analytics.sqlite), and
link to the Assembly's page until the next daily rebuild gives them one on Hemiscope.
The server fetches the agenda again just before sending. Events already sent are kept 60
days in `theme_notices` and never sent again. It needs `RESEND_API_KEY` and
`EMAIL_FROM`; the unsubscribe links reuse `/desabonnement` with `p=theme:<id>`.

### « La lettre d'Hemiscope » (newsletter sign-up)

One list, the same letter for everyone, unrelated to the follows (`server/src/newsletter.ts`).
A signed-in account subscribes in one click (`GET/POST/DELETE /api/newsletter`, the POST
with `{"source"}`). A visitor without an account posts `{"email", "source"}` to
`/api/newsletter/request` (same guards as the sign-in link) and gets a signed link to
`/lettre/confirmer`, valid 48 hours: nothing is stored before it is opened. A subscriber
row holds the address, the time, the version of the consent text
(`NEWSLETTER_CONSENT_VERSION`) and the source (`compte`, `accueil`, `theme`, `fiche` or
`suivi`), never which deputy or theme. Unsubscribing (`/lettre/desabonnement`, one
click, signed with `BETTER_AUTH_SECRET`) or deleting the account leaves only a keyed
hash on the exclusion list, which `newsletterRecipients()` applies. Subscribers
without an account go 3 years after their consent, opt-out hashes 3 years after the
opt-out. No letter is sent from here yet.

The « M'abonner » block (`server/src/newsletter-block.ts`) replaces the
`<!-- lettre:compte|accueil|theme|fiche -->` slots of the pages; it is static, so the
pages stay cacheable, and `dashboard/newsletter.js` reads the visitor's state from
`/api/newsletter` in the browser. No window over the page, nothing ticked in advance.
The follow windows (the address form of « Suivre » a deputy, the « S'abonner » window
of a theme) carry an unticked box from `<!-- lettre-case:ID -->`, hidden for a
subscriber; it subscribes with the source `suivi` once the address is proven (after
the emailed link, the choice waits 30 minutes in `localStorage`).

### « Suivre mon député » alerts

A signed-in account can follow up to 10 deputies (`GET/POST /api/follows`,
`DELETE /api/follows/:id`); an anonymous visitor who clicks « Suivre » goes
through the email form and the follow is applied when the link is opened.
The daily « Refresh data » workflow sends them on its own once Render serves
the database it just built (see below). They can also be sent from `/admin`
(section « Alertes ») or from the command line:

```bash
cd server
npm run alerts            # dry run: who would receive what
npm run alerts -- --send  # send (needs RESEND_API_KEY and EMAIL_FROM)
```

Each account gets one email covering what its deputies said and voted since
the previous alert, and nothing when there is nothing new. Every email carries
one-click unsubscribe links (`/desabonnement`, signed with
`BETTER_AUTH_SECRET`, plus the `List-Unsubscribe` headers); follows are
deleted with the account.

### Launch outreach files

```bash
cd server
npm run outreach -- --base https://your-domain
```

writes, under `outreach/` (gitignored, it holds contact data):

- `deputes.csv`: one row per sitting deputy who has a page, with their AMO
  address (the `@assemblee-nationale.fr` one when there are several), their
  figures, a personal subject line and opening sentence, and a link with UTM
  tags. Semicolons and a byte order mark, for Excel and mail-merge tools.
- `modele-email-depute.txt`: the message, with `{{column}}` fields.
- `pqr/<dept>-<name>.md` and `pqr/index.csv`: one press dossier per
  department for the regional papers (angles, table of the deputies,
  quotes with their report links, method).
- `presse/communique.md`: the national press release. `--launch 2026-11-17`
  sets the embargo date.
- `presse/ecarts-annonces-votes.md`: for the outlet offered the exclusive,
  the deputies who voted otherwise than they announced, each with the quote,
  the official report, the scrutin and whether a vote correction was filed.

```bash
npm run visuals
```

writes, under `outreach/visuels/`:

- `carrousel/`: the eight square slides to post on launch day, one phrase per
  group. The phrases are chosen in `src/carousel.ts`.
- `groupes/`: one landscape card per group, with the phrase the site itself
  would show.

```bash
npm run social -- budget
```

writes the social-media cards of a template under `outreach/reseaux/<template>/`
(ignored by git), from the analytics database: one PNG per card, its alt
text (`.alt.txt`, every figure spelled out with the source) and `liens.txt`,
the page link tagged for Instagram, X and Bluesky. `budget`: the illustrated
carousel of where 1 000 € of public money come from (five 1080×1350 slides)
and one 1600×900 image, with the labels of `/budget`. A card the generator
refuses (figures that do not add up to 1 000 €, text that does not fit,
a character the fonts lack, anything outside the safe zone) writes nothing
and prints the reason. The script never posts anything.

```bash
npx playwright-core install chromium-headless-shell   # once
npm run social -- question outreach/card.json
```

`question`: « Une question, une page », a question and the page of the site
that answers it, as two 1080×1350 slides, a 1080×1920 story and a 1600×900
image. `card.json` (keep it under `outreach/`) holds the fields of
`QuestionCard` (`src/social/question.ts`) and `anchor`, the CSS selector of
the answering block. `aiWritten` is required: when it is `true` (the page
shows a summary or a lede written by an AI), every image and the alt text
carry the fixed notice « Texte écrit par une IA à partir des débats, non
relu. ». The page is captured in a headless Chromium (window of
1 280 px, density 2) driven by `playwright-core`, a dev dependency loaded by
this command only, never by the server or the tests. The browser is not an
npm package: the first command downloads Playwright's build of Chromium
headless shell from Playwright's CDN into `~/.cache/ms-playwright`. On a
bare Linux it also needs the system libraries listed by
`npx playwright-core install-deps chromium-headless-shell` (root) and one
fallback font known to fontconfig. The address is checked before the
browser opens: only `https://hemiscope.fr` pages. No card when the page does
not answer 200, when a redirect leaves hemiscope.fr, or when the anchor is
missing.

Every link carries `utm_source`, `utm_medium` and `utm_campaign`
(`depute`/`lancement-deputes`, `presse`/`pqr-<dept>`). When any public page
(home, dashboard, text, vote and deputy fiches, `/budget` and its missions,
agenda, Méthode…: an HTML page `server/src/edge-cache.ts` lets the edge keep)
is opened with them, the server adds one to a per-day total for that source,
medium, campaign and page path (`campaign_visits`: no address, no cookie, no
query string, kept two years); link previews, crawlers and prefetches are not
counted, nor more than 10 visits a minute from one address. Rows counted
before pages were recorded have an empty page. The read-only view
`campaign_weeks` totals them per week (starting on Monday), source, medium,
campaign and page:

```sql
SELECT week, source, page, SUM(visits) AS visits
FROM campaign_weeks GROUP BY week, source, page ORDER BY week DESC, visits DESC;
```

`/admin`, section « Campagnes », shows the last 90 days, also per week and
page. The dashboard then drops the tags from the address bar, so a link
shared onwards does not inherit the campaign (the other pages keep them).

Deputies without a page (a recent substitute who has not spoken, the
President of the Assembly) are listed on the console and left out. The
script needs the AMO download (`--amo` to point elsewhere).

Environment (`server/.env`):

| Variable | Purpose |
| --- | --- |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | Session signing and public URL (https in production) |
| `HOST`, `PORT`, `TRUST_PROXY` | Bind address; `TRUST_PROXY` = number of reverse proxies, or `cloudflare` (see above) |
| `FREE_REQUEST_LIMIT` | Analyses without an account before the email (default 10) |
| `ACCOUNT_REQUESTS_PER_MINUTE`, `ACCOUNT_REQUESTS_PER_DAY` | Ceilings for signed-in accounts, administrators excepted (default 120 and 2000 analysis requests) |
| `RESEND_API_KEY`, `EMAIL_FROM` | Magic-link mailer, required in production |
| `EMAIL_DAILY_LIMIT` | Sign-in links sent per 24 hours, all addresses together (default 200) |
| `SIGNUP_NOTIFY_EMAIL` | Recipient of the new-account notification (no default: empty or `off` disables it) |
| `ADMIN_EMAILS` | Comma-separated accounts allowed on `/admin` (empty disables it) |
| `ALERTS_CRON_TOKEN` | Bearer token of `POST /api/cron/alerts`, the same value as the `ALERTS_CRON_TOKEN` secret of the GitHub `production` environment (empty closes the route) |
| `GEOIP_DB_PATH` | MMDB file for the admin geography (default `server/data/geoip.mmdb`, see `npm run geoip`) |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Optional captcha on the email form (both or neither) |
| `ANALYTICS_DB_PATH` | Defaults to `analysis_outputs/analytics.sqlite` |
| `DASHBOARD_DATA_PATH`, `DATA_DIR` | First-load bundle and server data directory |
| `COURT_RECOMMENDATIONS_PUBLISHED` | Shows the Cour des comptes recommendations on mission pages. Hidden by default; set to `1` only once the Méthode page publishes a precision of at least 85 % |
| `COURT_CITATIONS_PUBLISHED` | Shows the sentences of the debates and the amendments that cite the Cour des comptes on text and deputy pages (HTML and Markdown). Hidden by default; set to `1` only once the Méthode page publishes a precision of at least 85 % |
| `PETITIONS_PUBLISHED` | Shows the petitions of the Assemblée's platform on text pages and domain pages. Hidden by default; set to `1` only once the maintainer has checked the titles shown and the Méthode and conditions pages describe the block |
| `COMMUNES_PATH` | Commune table for « Trouver mon député » (default `dashboard/data/communes.json`) |
| `AGENDA_DB_URL` | Where the server downloads `agenda.sqlite.gz` (https). Production defaults to the `data` release of this repository; `off` disables the download. Unset elsewhere |
| `AGENDA_DB_PATH` | The agenda database (default `DATA_DIR/agenda.sqlite` when downloading, else `analysis_outputs/agenda.sqlite`) |
| `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_API_TOKEN` | Optional: purge the Cloudflare edge cache after each deploy (both or neither, see « Cloudflare edge cache ») |
| `AUTH_TRUSTED_ORIGINS`, `ALLOW_INSECURE_HTTP` | Extra allowed origins; plain HTTP outside production |
| `STANCE_LLM_URL`, `STANCE_LLM_MODEL`, `STANCE_LLM_KEY` | Optional LLM classifier for `analyze_stances.py` |

Production checklist:

- `NODE_ENV=production`
- `BETTER_AUTH_SECRET` (>= 32 chars) and `BETTER_AUTH_URL=https://...`
- `RESEND_API_KEY` and `EMAIL_FROM`
- `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`: without them, robots can
  spend the whole `EMAIL_DAILY_LIMIT` (the server warns at start)
- `HOST=127.0.0.1` behind a reverse proxy (`0.0.0.0` on Render), with
  `TRUST_PROXY` set to the number of proxies (or `cloudflare`), checked on
  `/admin` (see « Setting TRUST_PROXY on Render »)
- `SIGNUP_NOTIFY_EMAIL` if new accounts should be notified
- behind your own Cloudflare zone: the Cache Rule and `CLOUDFLARE_*` (see
  « Cloudflare edge cache »)
- `server/data/` is not published (gitignored)
- put the publisher's address and phone in `dashboard/mentions-legales.html`

```bash
cd server && npm test
```

## Dashboard

Five tabs: **Thèmes**, **Député**, **Groupe**, **Assemblée**, **Votes** (plus
**Style** in the detailed mode). The period selector (whole legislature, last 12 or 3
months, parliamentary sessions, custom months) applies everywhere, including
seat sizes, and the state is kept in the URL so any view can be shared.

Every deputy keeps one place in the hemicycle on every screen: the layout is
computed once from everyone the chamber can show, groups in sectors from left
to right and, inside a group, the official seat number of the latest public
vote (`politician_seats` in `analytics.sqlite`, `place` in the bundle). Filters,
searches, themes, periods and votes dim seats; they never move them.

**Votes** (« Qui vote quoi ») lists the public votes, newest first, filtered by
the theme of the toolbar, key votes only (default) or words of the title
(`GET /api/votes?theme=&cles=1&q=&offset=`). Each vote carries its pour / contre /
abstention gauge; `tri=anciens` lists the oldest first, and `tri=serres` or
`tri=consensuels` sorts by the balance index min(pour, contre) / max(pour, contre)
(R20, `server/src/balance.ts`), keeping only the votes with at least 30 voters
unless `tous=1`. Choosing one
(`/hemicycle?onglet=votes&scrutin=8280`, `GET /api/vote/8280`) colours each
seat by the deputy's vote: pour, contre, abstention, non-votant, or « n'a pas
pris part au vote » for a deputy the vote does not list while he or she sat
(between the first and the last vote that lists him or her: `votedFrom`,
`votedUntil` in the bundle). The card gives the result, the tallies and each
group's position. Both routes read public records: they are free (not
metered), same origin, 120 per minute and per IP. Every vote row elsewhere in
the dashboard links to it (« Qui a voté quoi »).

The **Assemblée** tab ends with a « Palmarès de l'hémicycle » (`palmares` in
`/api/assembly`, ordered in `server/src/palmares.ts`): the deputies who
interrupt the most, the most applauded by another camp (camp by camp), the
most protested at by another camp (« chahutés »), the most applauded by their
own camp only, and the groups by the share of their applause given to another
camp. Deputies present in at least 10 sittings, as deputies (a spell in the
government is not counted), are ranked per sitting or in all.
`GET /api/palmares/<list>/<deputy>?from=&to=&page=` lists what one figure
counts, newest first, 100 per page (`<list>`: `interruptions`,
`applaudissements`, `applaudissements-camp`, `protestations`), with the same
filters as the counts: date, sentence, the report's reaction, link to the
report. Public extracts, so not metered (120 per minute and per IP, like the
votes) and cached one day at the edge; any other list, query parameter,
period or page is refused with 400 or 404.

The search box also takes a commune or a postal code and lists the deputies
of its constituencies (the welcome card and the deputy picker have the same
finder). Deputy, group and theme pages have a « Partager » menu (WhatsApp, X,
Bluesky, Facebook, LinkedIn, email, copy link); deputy pages have « Suivre ».

## Ignored Outputs

- `data/raw/`
- `extracted_texts/`
- `analysis_outputs/`
- `dashboard/data/`
- `outreach/`

## License

The code is released under the GNU Affero General Public License v3
(`AGPL-3.0-only`, see [`LICENSE`](LICENSE)). Anyone who runs a modified version
online must publish its source. Commercial licenses are reserved to the
association behind Hémiscope. Generated content is CC BY-SA 4.0; source data
from the Assemblée nationale, the Sénat and the HATVP stays under the Licence
Ouverte Etalab 2.0. Details in [`LICENSING.md`](LICENSING.md); contributions
follow [`CONTRIBUTING.md`](CONTRIBUTING.md).
