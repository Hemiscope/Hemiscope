-- analytics.sqlite, written by build_analytics_db.py and read by server/src/analytics.ts.
-- Months are "YYYY-MM"; dates are "YYYY-MM-DD".
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE politicians (
  pid INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  party TEXT NOT NULL, acteur_id TEXT NOT NULL
);
CREATE TABLE speeches (
  sid INTEGER PRIMARY KEY, speech_id TEXT UNIQUE NOT NULL, pid INTEGER NOT NULL,
  party TEXT NOT NULL, date TEXT NOT NULL, month TEXT NOT NULL, session_uid TEXT NOT NULL,
  debate_title TEXT NOT NULL, section_code TEXT NOT NULL, bill_number TEXT NOT NULL,
  words INTEGER NOT NULL, tokens INTEGER NOT NULL,
  -- id_syceron of the speech's first paragraph: the HTML id of that paragraph on
  -- the report page, so a link opens the speech and not the top of the sitting.
  anchor TEXT NOT NULL DEFAULT ''
);
CREATE INDEX speeches_pid_date ON speeches (pid, date);
CREATE INDEX speeches_date ON speeches (date);
CREATE INDEX speeches_party_date ON speeches (party, date);
CREATE TABLE ngrams (gid INTEGER PRIMARY KEY, n INTEGER NOT NULL, text TEXT NOT NULL, total INTEGER NOT NULL);
CREATE INDEX ngrams_n_total ON ngrams (n, total);
-- sittings: distinct sittings the phrase was said in that month. A sitting
-- lies within one day, so summing months gives the sittings of a period.
CREATE TABLE person_ngram_month (
  pid INTEGER, n INTEGER, month TEXT, gid INTEGER, count INTEGER, sittings INTEGER,
  PRIMARY KEY (pid, n, month, gid)
) WITHOUT ROWID;
CREATE TABLE party_ngram_month (
  party TEXT, n INTEGER, month TEXT, gid INTEGER, count INTEGER, sittings INTEGER,
  PRIMARY KEY (party, n, month, gid)
) WITHOUT ROWID;
CREATE TABLE global_ngram_month (
  gid INTEGER, month TEXT, count INTEGER, PRIMARY KEY (gid, month)
) WITHOUT ROWID;
CREATE TABLE person_totals (
  pid INTEGER, n INTEGER, month TEXT, total INTEGER, PRIMARY KEY (pid, n, month)
) WITHOUT ROWID;
CREATE TABLE party_totals (
  party TEXT, n INTEGER, month TEXT, total INTEGER, PRIMARY KEY (party, n, month)
) WITHOUT ROWID;
CREATE TABLE global_totals (n INTEGER, month TEXT, total INTEGER, PRIMARY KEY (n, month)) WITHOUT ROWID;
CREATE TABLE theme_attributions (
  sid INTEGER NOT NULL, theme TEXT NOT NULL, domain TEXT NOT NULL, method TEXT NOT NULL,
  relevance REAL, terms TEXT NOT NULL, excerpt TEXT NOT NULL, dossier_title TEXT NOT NULL,
  PRIMARY KEY (theme, sid)
) WITHOUT ROWID;
CREATE INDEX theme_attributions_sid ON theme_attributions (sid);
CREATE TABLE votes (
  vid INTEGER PRIMARY KEY, uid TEXT UNIQUE NOT NULL, number INTEGER NOT NULL, date TEXT NOT NULL,
  title TEXT NOT NULL, adopted INTEGER NOT NULL, vote_type TEXT NOT NULL, is_key INTEGER NOT NULL,
  dossier_title TEXT NOT NULL, group_majority TEXT NOT NULL, group_counts TEXT NOT NULL,
  dossier_uid TEXT NOT NULL
);
CREATE INDEX votes_date ON votes (date);
CREATE TABLE vote_positions (
  vid INTEGER, pid INTEGER, party TEXT, position TEXT, PRIMARY KEY (pid, vid)
) WITHOUT ROWID;
CREATE INDEX vote_positions_vid ON vote_positions (vid);
CREATE INDEX vote_positions_party ON vote_positions (party, vid);
CREATE TABLE vote_themes (vid INTEGER, theme TEXT, PRIMARY KEY (theme, vid)) WITHOUT ROWID;
-- Each politician's official seat number (numPlace, 1 to 650, RN on the right
-- of the chamber to LFI on the left) in the latest public vote that lists it,
-- and that vote's date. The hemicycle uses it to keep everyone in one place.
CREATE TABLE politician_seats (pid INTEGER PRIMARY KEY, seat INTEGER NOT NULL, date TEXT NOT NULL);
CREATE TABLE stances (
  sid INTEGER NOT NULL, theme TEXT NOT NULL, stance TEXT NOT NULL, confidence REAL NOT NULL,
  method TEXT NOT NULL, quote TEXT NOT NULL, PRIMARY KEY (theme, sid)
) WITHOUT ROWID;
CREATE INDEX stances_sid ON stances (sid);
-- Interruptions are not speeches. keep = 1 is a short named line eligible to
-- become a "favorite" once it also clears the repetition bar in the server.
CREATE TABLE interruptions (
  iid INTEGER PRIMARY KEY,
  pid INTEGER,
  party TEXT NOT NULL,
  date TEXT NOT NULL,
  session_uid TEXT NOT NULL,
  debate_title TEXT NOT NULL,
  quote TEXT NOT NULL,
  norm TEXT NOT NULL,
  words INTEGER NOT NULL,
  keep INTEGER NOT NULL,
  anchor TEXT NOT NULL DEFAULT ''
);
CREATE INDEX interruptions_pid_date ON interruptions (pid, date);
CREATE INDEX interruptions_party_date ON interruptions (party, date);
-- Reactions after a sentence: kind is 'applaudissement' or 'protestation'
-- (protests, exclamations and boos aimed at the speaker). groups lists the
-- reacting groups (codes); other_camps counts the June 2024 alliances, other
-- than the speaker's, among them (0 for a minister). See asides.CAMPS.
CREATE TABLE reactions (
  rid INTEGER PRIMARY KEY,
  pid INTEGER NOT NULL,
  party TEXT NOT NULL,
  date TEXT NOT NULL,
  session_uid TEXT NOT NULL,
  debate_title TEXT NOT NULL,
  kind TEXT NOT NULL,
  quote TEXT NOT NULL,
  norm TEXT NOT NULL,
  detail TEXT NOT NULL,
  groups TEXT NOT NULL,
  other_camps INTEGER NOT NULL,
  anchor TEXT NOT NULL DEFAULT ''
);
CREATE INDEX reactions_pid_date ON reactions (pid, date);
CREATE INDEX reactions_party_date ON reactions (party, date);
CREATE TABLE person_style_month (
  pid INTEGER, month TEXT,
  words INTEGER NOT NULL, negation INTEGER NOT NULL, obligation INTEGER NOT NULL, possibility INTEGER NOT NULL,
  je INTEGER NOT NULL, nous INTEGER NOT NULL, vous INTEGER NOT NULL,
  PRIMARY KEY (pid, month)
) WITHOUT ROWID;
CREATE TABLE party_style_month (
  party TEXT, month TEXT,
  words INTEGER NOT NULL, negation INTEGER NOT NULL, obligation INTEGER NOT NULL, possibility INTEGER NOT NULL,
  je INTEGER NOT NULL, nous INTEGER NOT NULL, vous INTEGER NOT NULL,
  PRIMARY KEY (party, month)
) WITHOUT ROWID;
CREATE TABLE global_style_month (
  month TEXT PRIMARY KEY,
  words INTEGER NOT NULL, negation INTEGER NOT NULL, obligation INTEGER NOT NULL, possibility INTEGER NOT NULL,
  je INTEGER NOT NULL, nous INTEGER NOT NULL, vous INTEGER NOT NULL
);
CREATE TABLE mentions (
  pid INTEGER NOT NULL,
  target_pid INTEGER NOT NULL,
  date TEXT NOT NULL,
  session_uid TEXT NOT NULL,
  quote TEXT NOT NULL,
  anchor TEXT NOT NULL DEFAULT ''
);
CREATE INDEX mentions_pid_date ON mentions (pid, date);
-- Sentences of a speech that name the Cour des comptes (body "cour") or a
-- regional or territorial chamber of accounts (body "crtc"): court_citations.py.
-- ord numbers the citations of one speech from 0.
CREATE TABLE court_citations (
  sid INTEGER NOT NULL,
  ord INTEGER NOT NULL,
  body TEXT NOT NULL,
  quote TEXT NOT NULL,
  PRIMARY KEY (sid, ord)
) WITHOUT ROWID;
-- A text is a legislative dossier debated in the chamber (texts.py): a bill, a
-- resolution, a budget. uid is the dossier uid, or "N<bill number>" when the
-- open data cannot place the number. A joint discussion counts for each of its
-- texts. final_vid is the last vote on the whole text (0 if none is public).
CREATE TABLE texts (
  tid INTEGER PRIMARY KEY, uid TEXT UNIQUE NOT NULL, title TEXT NOT NULL, procedure TEXT NOT NULL,
  committee TEXT NOT NULL, domain TEXT NOT NULL, bill_numbers TEXT NOT NULL, url TEXT NOT NULL,
  first_date TEXT NOT NULL, last_date TEXT NOT NULL,
  speeches INTEGER NOT NULL, words INTEGER NOT NULL, speakers INTEGER NOT NULL, final_vid INTEGER NOT NULL
);
CREATE TABLE text_days (
  tid INTEGER NOT NULL, date TEXT NOT NULL, speeches INTEGER NOT NULL, words INTEGER NOT NULL,
  PRIMARY KEY (tid, date)
) WITHOUT ROWID;
CREATE INDEX text_days_date ON text_days (date);
CREATE TABLE text_votes (tid INTEGER NOT NULL, vid INTEGER NOT NULL, PRIMARY KEY (tid, vid)) WITHOUT ROWID;
-- Themes the title of a text names (analyze_votes.title_theme_matcher), with their parent domain.
-- The server also files a text under its dossier's domain and under the themes of its votes.
CREATE TABLE text_themes (tid INTEGER NOT NULL, theme TEXT NOT NULL, PRIMARY KEY (theme, tid)) WITHOUT ROWID;
-- Legislative dossiers of reference_data.py (17th legislature, or taken up again
-- in it). kind: projet, proposition, resolution or "". Dates are "" when the
-- step did not happen. Steps follow dossier_steps.parse_steps order (by date).
CREATE TABLE dossiers (
  uid TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, procedure TEXT NOT NULL,
  committee TEXT NOT NULL, url TEXT NOT NULL, accelerated INTEGER NOT NULL, cmp INTEGER NOT NULL,
  cc_referral TEXT NOT NULL, cc_decision TEXT NOT NULL, cc_decision_label TEXT NOT NULL,
  promulgated TEXT NOT NULL
);
CREATE TABLE dossier_steps (dossier_uid TEXT NOT NULL, position INTEGER NOT NULL, code TEXT NOT NULL,
  chamber TEXT NOT NULL, date TEXT NOT NULL, label TEXT NOT NULL, organ TEXT NOT NULL,
  PRIMARY KEY (dossier_uid, position)) WITHOUT ROWID;
-- role: author | cosigner. pid is NULL for an acteur who never spoke (a senator, a minister...).
CREATE TABLE dossier_authors (dossier_uid TEXT NOT NULL, acteur_id TEXT NOT NULL, pid INTEGER,
  role TEXT NOT NULL, PRIMARY KEY (dossier_uid, acteur_id)) WITHOUT ROWID;
-- The dossiers a speech belongs to (texts.texts_of_speech): one row per dossier of a joint debate.
CREATE TABLE speech_dossiers (sid INTEGER NOT NULL, dossier_uid TEXT NOT NULL,
  PRIMARY KEY (sid, dossier_uid)) WITHOUT ROWID;
CREATE INDEX speech_dossiers_dossier ON speech_dossiers (dossier_uid);
-- Amendments (amendments.py). author_kind: deputy | government | committee. pid and
-- party are set for a deputy author only (party = group on filed_on); dossier_uid is ""
-- when the amended text is not in a known dossier. state is the processing state code
-- (DI discussed, ET in progress, AC to discuss, IR* inadmissible, RT withdrawn...); status
-- (the outcome) is empty for a large share. A cosigner who never spoke is not listed.
CREATE TABLE amendments (
  aid INTEGER PRIMARY KEY, uid TEXT UNIQUE NOT NULL, number TEXT NOT NULL, dossier_uid TEXT NOT NULL,
  text_ref TEXT NOT NULL, author_kind TEXT NOT NULL, pid INTEGER, party TEXT NOT NULL,
  article TEXT NOT NULL, status TEXT NOT NULL, filed_on TEXT NOT NULL, summary TEXT NOT NULL,
  state TEXT NOT NULL,
  -- Budget amendments: the mission aimed at (missionVisee) and the euros moved (sum of positive CP).
  mission TEXT NOT NULL DEFAULT '', mission_code TEXT NOT NULL DEFAULT '', credits_moved INTEGER NOT NULL DEFAULT 0,
  -- missions.slug of that mission ("" when the amendment names none, or a code with no mission).
  mission_slug TEXT NOT NULL DEFAULT '',
  -- The day the chamber decided it (cycleDeVie.dateSort), "" when unknown: a vote page finds
  -- the amendment it is about by dossier, number and this day (roadmap R16).
  decided_on TEXT NOT NULL DEFAULT '',
  -- The change proposed to the text (corps.contenuAuteur.dispositif), plain paragraphs, one per line.
  dispositif TEXT NOT NULL DEFAULT ''
);
CREATE INDEX amendments_dossier ON amendments (dossier_uid, number);
CREATE INDEX amendments_mission_slug ON amendments (mission_slug);
CREATE INDEX amendments_pid ON amendments (pid);
-- Budget amendments: each programme an amendment takes credits from (negative) or gives them to
-- (positive), in euros, in the order published (amendments.programme_moves).
CREATE TABLE amendment_programmes (aid INTEGER NOT NULL, position INTEGER NOT NULL, label TEXT NOT NULL,
  ae INTEGER NOT NULL, cp INTEGER NOT NULL, PRIMARY KEY (aid, position)) WITHOUT ROWID;
CREATE TABLE amendment_cosigners (aid INTEGER NOT NULL, pid INTEGER NOT NULL, party TEXT NOT NULL,
  PRIMARY KEY (aid, pid)) WITHOUT ROWID;
-- Written (QE), government (QG) and oral (QOSD) questions (questions.py). pid is NULL
-- when the author never spoke; party is the author's group on asked_on ("" if unknown).
-- answered_on and status are "" while the question is open.
CREATE TABLE questions (
  qid INTEGER PRIMARY KEY, uid TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, number TEXT NOT NULL,
  pid INTEGER, party TEXT NOT NULL, ministry TEXT NOT NULL, subject TEXT NOT NULL,
  asked_on TEXT NOT NULL, answered_on TEXT NOT NULL, status TEXT NOT NULL
);
CREATE INDEX questions_pid ON questions (pid);
CREATE INDEX questions_ministry ON questions (ministry, asked_on);
-- What the text provides and the questions it raises, written by describe_texts.py
-- from the debates only. provides is a JSON list of sentences; questions a JSON
-- list of {question, positions: [{group, quote, speech_id, ...}]}; groups (prompt v2) a
-- JSON list of {group, these, arguments, mesures}, each heading a list of exact quotes.
-- review is "pending" until a person has read it, "approved" afterwards.
CREATE TABLE text_descriptions (
  tid INTEGER PRIMARY KEY, provides TEXT NOT NULL, questions TEXT NOT NULL,
  model TEXT NOT NULL, prompt_version TEXT NOT NULL, source_hash TEXT NOT NULL,
  generated_on TEXT NOT NULL, review TEXT NOT NULL, groups TEXT NOT NULL DEFAULT '[]'
);
-- The State's missions (state_accounts.py). code is the accounts code: "M" + the two letters of an
-- amendment's mission_code (TA gives MTA); three-digit codes (903...) are special accounts and annexed
-- budgets. label, slug and purpose (the official presentation text) are the latest year's;
-- purpose_year is the year the purpose comes from. general_budget is 1 for a mission of the general
-- budget (état B; its label is the finance bill's), 0 for a special account or an annexed budget.
-- plain is the short phrase of court/missions_plain.csv ('' when there is none).
CREATE TABLE missions (
  code TEXT PRIMARY KEY, label TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, purpose TEXT NOT NULL,
  purpose_year INTEGER NOT NULL, general_budget INTEGER NOT NULL, plain TEXT NOT NULL DEFAULT ''
);
-- Accounting charges booked by the State in the year (comptabilité générale), in euros: neither
-- voted credits nor payment credits.
CREATE TABLE mission_charges (
  code TEXT NOT NULL, year INTEGER NOT NULL, charges INTEGER NOT NULL, PRIMARY KEY (code, year)
);
-- General budget credits (state_credits.py), in euros. stage: plf (proposed by the Government),
-- lfi (voted), executed (spent). ae: commitment authorisations; cp: payment credits.
-- source_url: the page of budget.gouv.fr that holds the file.
CREATE TABLE mission_credits (
  code TEXT NOT NULL, year INTEGER NOT NULL, stage TEXT NOT NULL, ae INTEGER NOT NULL, cp INTEGER NOT NULL,
  source_url TEXT NOT NULL, PRIMARY KEY (code, year, stage)
);
-- Objectives the administration sets itself (state_performance.py). status: reached | improved |
-- not_improved | missing (the official label says the data is not filled in or not retained, or is empty).
-- A row keeps its official status even with no published result: actual is then NULL.
-- programme is the programme number, "" for a mission-level indicator; target and actual are
-- NULL when the source gives none (or a value that is not a number).
CREATE TABLE mission_indicators (
  mission_code TEXT NOT NULL, year INTEGER NOT NULL, programme TEXT NOT NULL, objective TEXT NOT NULL,
  indicator TEXT NOT NULL, sub_indicator TEXT NOT NULL, unit TEXT NOT NULL, target REAL, actual REAL,
  status TEXT NOT NULL
);
CREATE INDEX mission_indicators_mission ON mission_indicators (mission_code, year);
-- Public money as a whole (public_finance.py), from Insee's national accounts, in euros. Spending by
-- function of the COFOG classification: sector all (every public body, consolidated: a transfer between two
-- of them counted once), central (the State and its agencies), local, social_security. code is "total",
-- "01" to "10" or a group ("10.2"). source_url is the Insee page that lists the file.
CREATE TABLE public_spending (
  year INTEGER NOT NULL, sector TEXT NOT NULL, code TEXT NOT NULL, label TEXT NOT NULL, amount INTEGER NOT NULL,
  source_url TEXT NOT NULL, PRIMARY KEY (year, sector, code)
) WITHOUT ROWID;
-- Revenue of every public body by kind (taxes, net of what will never be collected; contributions; sales;
-- property; transfers), the year's borrowing need (borrowing) and both totals (spending, revenue).
-- The five kinds and the borrowing add up to the spending.
CREATE TABLE public_revenue (
  year INTEGER NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL, source_url TEXT NOT NULL,
  PRIMARY KEY (year, kind)
) WITHOUT ROWID;
-- The main taxes (public_finance.MAIN_TAXES), position in that order.
CREATE TABLE public_taxes (
  year INTEGER NOT NULL, position INTEGER NOT NULL, label TEXT NOT NULL, amount INTEGER NOT NULL,
  source_url TEXT NOT NULL, PRIMARY KEY (year, position)
) WITHOUT ROWID;
-- The Cour des comptes' budget notes (court_notes.py): the note of each mission (note_execution), the
-- report on the State budget (budget_etat), the certification of the State's accounts (certification) and the
-- report on public finances (finances_publiques), from the exercise 2023. mission_slug is the missions.slug
-- of the mission the Cour's label names ('' for a report, or when no mission carries that label:
-- meta.courtNotes lists those labels; its nonMissionLabels are revenue and levies, which have no mission page). published_on is the date printed on the Cour's page.
CREATE TABLE court_notes (
  id TEXT PRIMARY KEY, title TEXT, kind TEXT, exercise INTEGER, published_on TEXT,
  mission_slug TEXT NOT NULL DEFAULT '', page_url TEXT, pdf_url TEXT
);
CREATE INDEX court_notes_mission ON court_notes (mission_slug, published_on);
-- The numbered recommendations of a note. text is the Cour's own wording, word for word as printed after the
-- number (only line breaks joined, running heads removed): it is never rewritten. status ("réitérée",
-- "nouvelle"...) and addressee are read from it into columns of their own (NULL when the text names none).
-- page is the page of the PDF where the recommendation starts (pdf_url + "#page=" + page opens it).
CREATE TABLE court_recommendations (
  note_id TEXT NOT NULL, number INTEGER NOT NULL, text TEXT NOT NULL, page INTEGER NOT NULL,
  status TEXT, addressee TEXT,
  PRIMARY KEY (note_id, number)
) WITHOUT ROWID;
-- The exposé des motifs of a dossier's first deposited text (motives.py), quoted word for word: excerpt is a
-- JSON list of its first paragraphs, cut at the end of a sentence. author_kind: government (a bill) | author.
-- url is the official page of the whole exposé (Assemblée open data, or senat.fr for a text filed there first).
CREATE TABLE dossier_motives (
  dossier_uid TEXT PRIMARY KEY, document_uid TEXT NOT NULL, author_kind TEXT NOT NULL, url TEXT NOT NULL,
  excerpt TEXT NOT NULL
) WITHOUT ROWID;
-- Petitions of the current legislature on the Assemblée's official platform (petitions.py), from the weekly
-- survey of data.gouv.fr. domain is the lexicon domain of the committee the Assemblée filed the petition with.
-- No text, no author, no status (petitions.py says why). meta.petitionsUpdated is the date of the survey.
CREATE TABLE petitions (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, filed_on TEXT NOT NULL, signatures INTEGER NOT NULL,
  committee TEXT NOT NULL, domain TEXT NOT NULL, url TEXT NOT NULL
);
CREATE INDEX petitions_domain ON petitions (domain, filed_on);
