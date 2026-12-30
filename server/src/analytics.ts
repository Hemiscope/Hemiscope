import { existsSync, statSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { dirichletLogOdds, MIN_COUNT, type LogOddsRow } from "./lexical.ts";
import {
  median,
  perMember,
  perThousand,
  previousWindow,
  rankAmong,
  risingPhrases,
  selectFavorites,
  selectMoments,
  wordingSentence,
  wordingStandouts,
  MENTION_MIN_COUNT,
  MENTION_MIN_SITTINGS,
  MIN_RISE_COUNT,
  RANK_MIN_SITTINGS,
  WORDING_KEYS,
  WORDING_MIN_WORDS,
  type CountedLine,
  type StyleCounts,
  type WordingKey,
  type WordingSubject,
} from "./flavor.ts";
import { amendmentNumber, amendmentTarget, authorSummary, frenchDate, majorityThreshold, voteLabel, type GroupPosition, type VoteCounts, type VotePosition } from "./fiche-parts.ts";
import {
  BudgetData,
  courtCitationsPublished,
  courtRecommendationsPublished,
  type BudgetShares,
  type PublicMoney,
  type CourtMention,
  type CourtReport,
  type MissionPage,
  AMENDMENT_URL,
} from "./budget-data.ts";
import { BALANCE_MIN_VOTERS, balanceOf, balanceOrderSql, votersSql } from "./balance.ts";
import { DEBATE_METHOD_VERSION, debateScores, isBudgetText } from "./debate.ts";
import {
  applauseGivers,
  leaders,
  CAMP_LEADERS,
  CAMP_ORDER,
  CAMPS,
  COUNTED_LISTS,
  COUNTED_PAGE_SIZE,
  type ApplauseCell,
  type CountedList,
  type Leader,
  type Leaders,
} from "./palmares.ts";

// Everything a visitor can filter by period is computed here from the monthly
// aggregates of analytics.sqlite (see build_analytics_db.py).

const NGRAM_SIZES = [1, 2, 3, 4] as const;
const TOP_PHRASES = 25;
// A phrase said in a single debate is that debate's subject, not a habit.
const MIN_SITTINGS = 3;
// "N times more often" only when both sides are counted often enough: with
// 3 uses elsewhere, one more or one less moves the ratio by a third.
const RATIO_MIN_COUNT = 10;
const RATIO_MIN_REST = 20;
const EXCERPT_LIMIT = 6;
const REPORT_URL = "https://www.assemblee-nationale.fr/dyn/17/comptes-rendus/seance/";
const VOTE_URL = "https://www.assemblee-nationale.fr/dyn/17/scrutins/";
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,200}$/;
// Groups that are not parliamentary groups: government members and people
// heard in the chamber without a deputy mandate.
const NON_DEPUTY_PARTIES = new Set(["GOUV", "UNLABELED"]);
// A deputy's counts leave out what they said or did as a minister: rows carry
// the party at the time, GOUV for a member of the government.
const AS_DEPUTY = `party NOT IN (${[...NON_DEPUTY_PARTIES].map((party) => `'${party}'`).join(", ")})`;
const APPLAUSE = "kind = 'applaudissement'";
const PROTEST = "kind = 'protestation'";
const NON_INSCRITS = "NI";
const CACHE_LIMIT = 400;
const FICHE_CACHE_LIMIT = 2000;
// A vote page holds one entry per seat (577) and weighs about 120 KB; rebuilding one takes about
// ten milliseconds and the edge keeps each page a day. 60 of them take about 7 MB, where 300
// weighed several tens of MB once in memory.
export const VOTE_PAGE_CACHE_LIMIT = 60;

export const VOTE_SORTS = ["recents", "anciens", "serres", "consensuels"] as const;
export type VoteSort = (typeof VOTE_SORTS)[number];

export type ThemeCatalogEntry = { id: string; label: string; type: string; parent: string | null; committee: string };

export type AnalyticsMeta = {
  firstDate: string;
  lastDate: string;
  months: string[];
  sessions: Array<{ id: string; label: string; from: string; to: string }>;
  alpha0: number;
  corpusTotals: Record<string, number>;
  builtOn: string;
  themes: ThemeCatalogEntry[];
  // Share of rows each join resolved, null for databases built before it was measured.
  joinCoverage: Record<string, { matched: number; total: number }> | null;
};

export type Period = { from: string; to: string; firstDay: string; lastDay: string; isAll: boolean };

export class PeriodError extends Error {}

type PhraseRow = { ngram: string; count: number; ratio?: number | null; z?: number; rest?: number; sittings?: number | null };
type PhrasesBySize = Record<string, PhraseRow[]>;

type VoteRow = {
  vid: number;
  number: number;
  date: string;
  title: string;
  adopted: number;
  vote_type: string;
  is_key: number;
  dossier_title: string;
  group_majority: string;
  group_counts: string;
  dossier_uid: string;
};

type GroupCounts = { pour: number; contre: number; abstention: number; members?: number };

// applause: from another camp; ownApplause: from the deputy's own camp only;
// protests: protests, exclamations or boos from another camp.
type ChamberEntry = { sittings: number; interruptions: number; applause: number; ownApplause: number; protests: number; style: StyleCounts };
type GroupEntry = { members: number; interruptions: number; applause: number };
type Chamber = {
  people: Map<number, ChamberEntry>;
  // Deputies present often enough to be ranked.
  ranked: Set<number>;
  interruptionRates: number[];
  applauseRates: number[];
  wordingPools: Record<WordingKey, number[]>;
  groups: Map<string, GroupEntry>;
};

// R16: the amendment a public vote is about. summary is the first paragraph of
// its exposé sommaire, the author's own argument, cut cleanly ("" when empty); status is its
// outcome as published ("" when not). The source gives no opinion of the
// committee or the Government: none is shown.
// dispositif: the change it proposes, plain paragraphs one per line ("" for a budget amendment,
// whose credit moves are given instead, or a database built before the column). party: the
// author's group on the day of the vote, else on the day of filing ("" for the Government or a committee).
export type VoteAmendment = {
  url: string; target: string; summary: string; status: string;
  dispositif: string; party: string; moves: Array<{ programme: string; cp: number }>;
};

export type VotePage = {
  number: number;
  date: string;
  title: string;
  label: string;
  adopted: boolean;
  type: string;
  url: string;
  themes: Array<{ id: string; label: string }>;
  counts: VoteCounts;
  threshold: number;
  groups: Array<{ party: string; pour: number; contre: number; abstention: number; nonVotants: number; position: GroupPosition }>;
  seats: Array<{ id: string; name: string; party: string; seat: number | null; position: VotePosition }>;
  // votes: how many public votes the dossier counts, for the header of the vote's page.
  dossier: { uid: string; title: string; reading: string; promulgated: string; votes: number } | null;
  // The text whose page is this vote's home (votePath), null when it has none.
  home: string | null;
  sameDay: Array<{ number: number; label: string; adopted: boolean; pour: number; contre: number; abstention: number; amendment: VoteAmendment | null }>;
  dossierUrl: string | null;
  amendment: VoteAmendment | null;
  indexable: boolean;
};

type Quote = { quote: string; author: string; date: string; url: string };
// 289 of 577 seats, whatever the number of deputies present.
export const CENSURE_THRESHOLD = 289;

export type ProcedureFacts = {
  engagements: Array<{ date: string; motions: Array<{ number: number; date: string; pour: number }> }>;
  cmp: { date: string; agreed: boolean | null } | null;
  readings: { an: number; sn: number };
  lastWord: string;
  accelerated: string;
  council: { referral: string; decision: string; label: string } | null;
  promulgated: string;
};

export type DossierStep = {
  chamber: "AN" | "SN" | "CMP" | "CC";
  date: string;
  end: string;
  title: string;
  detail: string;
  voteNumber: number | null;
  current: boolean;
  // On the agenda of a day after the data: told « à venir », never as done.
  planned: boolean;
};
// What a vote puts to the chamber, for « sur les articles, les amendements... »: read from its
// official title, whose typos (« l'amendemement », « l'aticle ») are those of the source.
export type VoteKind = "ensemble" | "article" | "amendement" | "motion" | "autre";
export type ReadingVote = {
  number: number; label: string; kind: VoteKind; adopted: boolean; pour: number; contre: number; abstention: number;
  amendment: VoteAmendment | null;
  groups: Array<{ party: string; position: GroupPosition }>;
  // The text whose page is the vote's home (votePath): this one, or another for a vote linked by text_votes.
  home: string | null;
};
export type DossierPage = {
  uid: string;
  title: string;
  kind: string;
  procedure: string;
  url: string;
  domain: { id: string; label: string } | null;
  // rejected: the vote on the whole text of the latest step rejected it; nothing more is promised.
  status: { label: string; date: string; isLaw: boolean; rejected: boolean };
  figures: { sinceFiled: string; publicVotes: number; speakers: number };
  authors: {
    main: Array<{ id: string | null; name: string; party: string; seat: string }>;
    cosigners: number;
    byGroup: Array<{ party: string; count: number }>;
  };
  steps: DossierStep[];
  next: { title: string; detail: string } | null;
  description: {
    provides: Array<{ text: string; author: string; role: string; date: string; url: string }>;
    questions: Array<{ question: string; positions: Array<{ group: string; quote: string; author: string; date: string; url: string }> }>;
    groups: Array<{ group: string; these: Quote[]; arguments: Quote[]; mesures: Quote[] }>;
    generatedOn: string;
  } | null;
  // The first paragraphs of the exposé des motifs, word for word (motives.py), and its official page.
  motives: { author: "government" | "author"; url: string; paragraphs: string[] } | null;
  indexable: boolean;
  filedOn: string;
  readings: Array<{
    label: string;
    date: string;
    final: { number: number; adopted: boolean; pour: number; contre: number; abstention: number } | null;
    votes: ReadingVote[];
  }>;
};

export type DeputyVote = { number: number; label: string; date: string; position: VotePosition; group: string };
export type DeputyPage = {
  id: string;
  name: string;
  party: string;
  acteurId: string;
  current: boolean;
  seat: number | null;
  activity: {
    speeches: number;
    sittings: number;
    moreActiveThan: number | null;
    votes: number;
    withGroup: { comparable: number; share: number } | null;
    finals: { took: number; held: number; since: string };
  };
  topics: Array<{ id: string; label: string; speeches: number; share: number }>;
  finalVotes: Array<DeputyVote & { adopted: boolean }>;
  deviations: { count: number; comparable: number; latest: DeputyVote[] };
  deposited: { uid: string; title: string; filed: string; cosigners: number; status: string } | null;
  debates: Array<{ date: string; title: string; speeches: number; words: number; sittings: number; url: string }>;
  dataDate: string;
  indexable: boolean;
};

const CHAMBER_SEATS = 577;
const READINGS: Record<string, string> = {
  AN1: "Première lecture",
  AN2: "Deuxième lecture",
  AN21: "Deuxième lecture",
  ANNLEC: "Nouvelle lecture",
  ANLDEF: "Lecture définitive",
  ANLUNI: "Lecture unique",
  SN1: "Première lecture",
  SN2: "Deuxième lecture",
  SN3: "Troisième lecture",
  SNNLEC: "Nouvelle lecture",
  SNLDEF: "Lecture définitive",
  SNLUNI: "Lecture unique",
};
const CMP_READING = "Conclusions de la CMP";
const ENSEMBLE = /^l['’]ensemble\b/;
// ENSEMBLE in SQL, for indexableFiches(): the title, trimmed like String.trim() does for the
// whitespace of the data, starts with « l'ensemble » followed by no word character. GLOB is
// case-sensitive, like the regular expression.
const TRIMMED_TITLE = "ltrim(title, char(32, 9, 10, 11, 12, 13, 160))";
const ENSEMBLE_SQL = `(${TRIMMED_TITLE} GLOB 'l[''’]ensemble*' AND NOT ${TRIMMED_TITLE} GLOB 'l[''’]ensemble[A-Za-z0-9_]*')`;
const CIVILITY = /^(m\.|mme|mlle)\s+/i;

export function voteKind(title: string): VoteKind {
  if (ENSEMBLE.test(title.trim())) return "ensemble";
  const text = title.trim().toLowerCase();
  if (/^(?:l['’]|le )(?:sous-)?amen/.test(text)) return "amendement";
  if (/^l['’]a(?:r)?ticle\b/.test(text)) return "article";
  if (/^(?:sur )?la motion\b/.test(text)) return "motion";
  return "autre";
}
// A deputy is still sitting when last seen (a public vote or a speech) this many days
// before the newest data. The analytics database holds no end of mandate; the summer
// recess (about ten weeks) must not turn everyone into a former deputy.
const CURRENT_WINDOW_DAYS = 90;
const DEPUTY_TOPICS = 5;
const DEPUTY_FINAL_VOTES = 5;
const DEPUTY_DEVIATIONS = 3;
const DEPUTY_DEBATES = 4;

// The report of a sitting, opened at one paragraph when its anchor is known. The
// anchor is the paragraph's id_syceron, which the report page uses as HTML id: a
// sitting often debates several texts, and its top is the first one of the day.
export function reportUrl(sessionUid: string, anchor = ""): string {
  if (!sessionUid) {
    return "";
  }
  const page = `${REPORT_URL}${encodeURIComponent(sessionUid)}`;
  return /^\d+$/.test(anchor) ? `${page}#${anchor}` : page;
}

export function voteUrl(number: number): string {
  return `${VOTE_URL}${number}`;
}

// "1 an", "8 mois", "12 jours": the time between two days, "" when either is unknown.
function sinceLabel(from: string, to: string): string {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (!from || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return "";
  }
  const months =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth() - (end.getUTCDate() < start.getUTCDate() ? 1 : 0);
  if (months >= 12) {
    const years = Math.floor(months / 12);
    return `${years} an${years > 1 ? "s" : ""}`;
  }
  if (months >= 1) {
    return `${months} mois`;
  }
  const days = Math.floor((end.getTime() - start.getTime()) / 86_400_000);
  return `${days} jour${days > 1 ? "s" : ""}`;
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function stanceLevel(favorable: number, unfavorable: number, mixed: number): string {
  const total = favorable + unfavorable + mixed;
  if (!total) {
    return "non-exprime";
  }
  if (favorable === total) {
    return "favorable";
  }
  if (unfavorable === total) {
    return "defavorable";
  }
  if (favorable * 3 >= total * 2) {
    return "plutot-favorable";
  }
  if (unfavorable * 3 >= total * 2) {
    return "plutot-defavorable";
  }
  return "partage";
}

// A least-recently-used cache over a Map, whose order is the order of insertion.
function lru<T>(cache: Map<string, unknown>, limit: number, key: string, compute: () => T): T {
  if (cache.has(key)) {
    const value = cache.get(key) as T;
    cache.delete(key);
    cache.set(key, value);
    return value;
  }
  const value = compute();
  cache.set(key, value);
  if (cache.size > limit) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  return value;
}

export type PetitionItem = { id: number; title: string; filedOn: string; signatures: number; url: string };
export type PetitionList = { committee: string; total: number; updated: string; items: PetitionItem[] };

export class Analytics {
  readonly path: string;
  readonly db: DatabaseSync;
  readonly meta: AnalyticsMeta;
  readonly themeIds: Map<string, ThemeCatalogEntry>;
  // Databases built before the sittings column keep working, unfiltered.
  private readonly hasSittings: boolean;
  private readonly hasFlavor: boolean;
  // Databases built before applause was tied to camps have no applause section.
  private readonly hasApplause: boolean;
  // Databases built before protests were read have no « chahutés » ranking.
  private readonly hasProtests: boolean;
  // Databases built before « Textes » have no texts tables, and none of descriptions before describe_texts.py.
  private readonly hasTexts: boolean;
  private readonly hasDescriptions: boolean;
  private readonly hasGroupPositions: boolean;
  // Databases built before R16 have no day of decision for amendments.
  private readonly hasDecidedOn: boolean;
  private readonly hasDispositif: boolean;
  private readonly hasMoves: boolean;
  // Tables that carry the paragraph anchor of the report (databases built before it have none).
  private readonly anchored: Set<string>;
  // Databases built before text themes file a text only under its domain and its votes' themes.
  private readonly hasTextThemes: boolean;
  // Databases built before petitions (case 10) have no such table; petitionsUpdated is the survey date.
  private readonly hasPetitions: boolean;
  // Databases built before the exposés des motifs (case R5) have no such table.
  private readonly hasMotives: boolean;
  private readonly petitionsUpdated: string;
  private readonly budget: BudgetData;
  private cache = new Map<string, unknown>();
  private ficheCache = new Map<string, unknown>();
  private votePageCache = new Map<string, unknown>();
  private voteGroups = new Map<number, { majority: Record<string, string>; counts: Record<string, GroupCounts> }>();
  private textDebates: Map<number, { score: number | null; days: number; speeches: number; votes: number }> | null = null;

  constructor(path: string, options: { courtRecommendationsPublished?: boolean; courtCitationsPublished?: boolean } = {}) {
    this.path = path;
    this.db = new DatabaseSync(path, { readOnly: true });
    this.db.exec("PRAGMA query_only = ON");
    const rows = this.db.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>;
    const meta = Object.fromEntries(rows.map((row) => [row.key, parseJson(row.value, null)])) as Partial<AnalyticsMeta>;
    this.meta = {
      firstDate: meta.firstDate || "",
      lastDate: meta.lastDate || "",
      months: meta.months || [],
      sessions: meta.sessions || [],
      alpha0: Number(meta.alpha0 || 1000),
      corpusTotals: meta.corpusTotals || {},
      builtOn: meta.builtOn || "",
      themes: meta.themes || [],
      joinCoverage: meta.joinCoverage || null,
    };
    this.themeIds = new Map(this.meta.themes.map((theme) => [theme.id, theme]));
    const columns = this.db.prepare("PRAGMA table_info(person_ngram_month)").all() as Array<{ name: string }>;
    this.hasSittings = columns.some((column) => column.name === "sittings");
    const tables = new Set(
      (this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((row) => row.name),
    );
    this.hasFlavor = ["interruptions", "reactions", "person_style_month", "global_style_month", "mentions"].every((name) =>
      tables.has(name),
    );
    this.hasApplause =
      this.hasFlavor &&
      (this.db.prepare("PRAGMA table_info(reactions)").all() as Array<{ name: string }>).some((column) => column.name === "other_camps");
    this.hasTexts = ["texts", "text_days", "text_votes"].every((name) => tables.has(name));
    this.hasDescriptions = this.hasTexts && tables.has("text_descriptions");
    this.hasTextThemes = this.hasTexts && tables.has("text_themes");
    this.hasPetitions = tables.has("petitions");
    this.hasMotives = tables.has("dossier_motives");
    this.petitionsUpdated = typeof (meta as Record<string, unknown>).petitionsUpdated === "string"
      ? String((meta as Record<string, unknown>).petitionsUpdated)
      : "";
    // Prompt v2 adds the same three headings for every group; older databases have no such column.
    this.hasGroupPositions =
      this.hasDescriptions &&
      (this.db.prepare("PRAGMA table_info(text_descriptions)").all() as Array<{ name: string }>).some((column) => column.name === "groups");
    this.hasDecidedOn =
      tables.has("amendments") &&
      (this.db.prepare("PRAGMA table_info(amendments)").all() as Array<{ name: string }>).some((column) => column.name === "decided_on");
    this.hasMoves = tables.has("amendment_programmes");
    this.hasDispositif =
      tables.has("amendments") &&
      (this.db.prepare("PRAGMA table_info(amendments)").all() as Array<{ name: string }>).some((column) => column.name === "dispositif");
    this.anchored = new Set(
      ["speeches", "interruptions", "reactions", "mentions"].filter(
        (name) =>
          tables.has(name) &&
          (this.db.prepare(`PRAGMA table_info(${name})`).all() as Array<{ name: string }>).some((column) => column.name === "anchor"),
      ),
    );
    this.budget = new BudgetData(this.db, reportUrl, this.anchorOf("speeches", "s"), {
      recommendationsPublished: options.courtRecommendationsPublished ?? courtRecommendationsPublished(),
      citationsPublished: options.courtCitationsPublished ?? courtCitationsPublished(),
    });
    this.hasProtests = this.hasApplause && Boolean(this.db.prepare(`SELECT 1 FROM reactions WHERE ${PROTEST} LIMIT 1`).get());
  }

  close(): void {
    this.db.close();
  }

  // -- budget (see budget-data.ts) -------------------------------------------

  budgetShares(): BudgetShares | null {
    return this.cached("budget-shares", () => this.budget.budgetShares());
  }

  publicMoney(): PublicMoney | null {
    return this.cached("public-money", () => this.budget.publicMoney());
  }

  courtReports(): CourtReport[] {
    return this.cached("budget-court-reports", () => this.budget.courtReports());
  }

  missions(): Array<{ slug: string; label: string; amendments: number; notes: number }> {
    return this.cached("budget-missions", () => this.budget.missions());
  }

  // A fiche like the others: its own cache, so that a crawl of the mission pages never evicts the activity views.
  missionPage(slug: string): MissionPage | null {
    return this.cachedFiche(`budget-mission:${slug}`, () => this.budget.missionPage(slug));
  }

  // Facts of a text's procedure for the glossary cards (roadmap R14). The 49.3 is
  // its own dossier in the open data (« Engagement de la responsabilité du
  // Gouvernement sur … »), tied here to the text by its title; censure motions
  // carry no dossier and are tied to an engagement by the day of their vote,
  // unless engagements on two different texts were voted on that day.
  procedureFacts(uid: string): ProcedureFacts {
    return this.cached(`procedure:${uid}`, () => {
      const empty: ProcedureFacts = { engagements: [], cmp: null, readings: { an: 0, sn: 0 }, lastWord: "", accelerated: "", council: null, promulgated: "" };
      const dossier = this.db.prepare("SELECT title, cc_referral, cc_decision, cc_decision_label, promulgated FROM dossiers WHERE uid = ?").get(uid) as
        | { title: string; cc_referral: string; cc_decision: string; cc_decision_label: string; promulgated: string }
        | undefined;
      if (!dossier) return empty;
      const steps = this.db
        .prepare("SELECT code, date FROM dossier_steps WHERE dossier_uid = ? AND date != '' ORDER BY date, position")
        .all(uid) as Array<{ code: string; date: string }>;
      const prefixes = new Set(steps.map((step) => step.code.split("-")[0]));
      const reading = /^(AN|SN)([1-9]|NLEC|LDEF|LUNI)$/;
      const readings = {
        an: [...prefixes].filter((prefix) => reading.test(prefix) && prefix.startsWith("AN")).length,
        sn: [...prefixes].filter((prefix) => reading.test(prefix) && prefix.startsWith("SN")).length,
      };
      const cmpStep = steps.find((step) => step.code.startsWith("CMP"));
      const cmp = cmpStep
        ? {
            date: (steps.find((step) => step.code === "CMP-SAISIE") || cmpStep).date,
            agreed: steps.some((step) => /^(AN|SN)NLEC/.test(step.code) && step.date >= cmpStep.date)
              ? false
              : steps.some((step) => step.code.startsWith("CMP-DEBATS")) ? true : null,
          }
        : null;
      const lastWord = steps.find((step) => step.code.startsWith("ANLDEF"))?.date || "";
      const accelerated = steps.find((step) => step.code.includes("PROCACC"))?.date || "";

      // Every engagement, with the text it names, and its days of motion votes.
      const fold = (text: string) => text.toLowerCase().replace(/[’`]/g, "'");
      const all = this.db
        .prepare("SELECT uid, title FROM dossiers WHERE title LIKE 'Engagement de la responsabilit%'")
        .all() as Array<{ uid: string; title: string }>;
      const titles = (this.db.prepare("SELECT DISTINCT title FROM dossiers WHERE title NOT LIKE 'Engagement de la responsabilit%'").all() as Array<{ title: string }>)
        .map((row) => row.title);
      const names = (engagement: string, title: string) => {
        const at = fold(engagement).indexOf(fold(title));
        return title.length > 0 && at >= 0 && !/[a-zà-ÿ0-9]/.test(fold(engagement).charAt(at + title.length));
      };
      const stepsOf = this.db.prepare("SELECT code, date FROM dossier_steps WHERE dossier_uid = ? AND date != ''");
      const engagementsByDay = new Map<string, Set<string>>();
      const ours: Array<{ date: string; voteDays: string[] }> = [];
      for (const engagement of all) {
        // The longest text title it names: « … rectificative pour 2026 » is not « … pour 2026 ».
        const named = titles.filter((title) => names(engagement.title, title)).sort((a, b) => b.length - a.length)[0];
        if (!named) continue;
        const own = stepsOf.all(engagement.uid) as Array<{ code: string; date: string }>;
        const voteDays = [...new Set(own.filter((step) => step.code === "AN21-MOTION-VOTE").map((step) => step.date))];
        for (const day of voteDays) {
          if (!engagementsByDay.has(day)) engagementsByDay.set(day, new Set());
          engagementsByDay.get(day)!.add(fold(named));
        }
        if (fold(named) === fold(dossier.title)) {
          ours.push({ date: own.find((step) => step.code === "AN21-DGVT")?.date || voteDays[0] || "", voteDays });
        }
      }
      const motionsOn = this.db.prepare(
        "SELECT number, group_counts FROM votes WHERE vote_type = 'MOC' AND date = ? AND title LIKE '%alinéa 3%' ORDER BY number",
      );
      const engagements = ours
        .filter((engagement) => engagement.date)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((engagement) => ({
          date: engagement.date,
          motions: engagement.voteDays
            .filter((day) => (engagementsByDay.get(day)?.size || 0) === 1)
            .flatMap((day) => (motionsOn.all(day) as Array<{ number: number; group_counts: string }>).map((row) => ({
              number: row.number,
              date: day,
              pour: Number(JSON.parse(row.group_counts || "{}")?._total?.pour || 0),
            }))),
        }));
      const council = dossier.cc_referral || dossier.cc_decision
        ? { referral: dossier.cc_referral, decision: dossier.cc_decision, label: dossier.cc_decision_label }
        : null;
      return { engagements, cmp, readings, lastWord, accelerated, council, promulgated: dossier.promulgated };
    });
  }

  // The petitions the Assemblée filed with the committee of a domain (petitions.py), newest first: the
  // order of filing, never the number of signatures. null for a theme, an unknown id or no petition.
  petitionsOfDomain(domainId: string, limit = 10): PetitionList | null {
    const domain = this.themeIds.get(domainId);
    if (!this.hasPetitions || !domain || domain.type !== "domain") return null;
    return this.cached(`petitions:${domainId}:${limit}`, () => {
      const total = Number((this.db.prepare("SELECT COUNT(*) AS n FROM petitions WHERE domain = ?").get(domainId) as { n: number }).n);
      if (!total) return null;
      const committee = this.db
        .prepare("SELECT committee FROM petitions WHERE domain = ? GROUP BY committee ORDER BY COUNT(*) DESC, committee LIMIT 1")
        .get(domainId) as { committee: string };
      const items = this.db
        .prepare(
          `SELECT id, title, filed_on AS filedOn, signatures, url FROM petitions
           WHERE domain = ? ORDER BY filed_on DESC, id DESC LIMIT ?`,
        )
        .all(domainId, limit)
        .map((row) => ({ ...(row as unknown as PetitionItem) }));
      return { committee: committee.committee, total, updated: this.petitionsUpdated, items };
    });
  }

  courtMentionsOfDossier(uid: string, limit = 20): { total: number; items: CourtMention[]; amendments: number } {
    return this.cached(`court-dossier:${uid}:${limit}`, () => this.budget.courtMentionsOfDossier(uid, limit));
  }

  courtMentionsOfDeputy(id: string, limit = 20): { total: number; items: CourtMention[] } {
    return this.cached(`court-deputy:${id}:${limit}`, () => this.budget.courtMentionsOfDeputy(id, limit));
  }

  // -- periods ------------------------------------------------------------

  period(from?: string | null, to?: string | null): Period {
    const first = this.meta.firstDate.slice(0, 7);
    const last = this.meta.lastDate.slice(0, 7);
    const start = from || first;
    const end = to || last;
    if (!MONTH_RE.test(start) || !MONTH_RE.test(end)) {
      throw new PeriodError("invalid_period");
    }
    if (start > end) {
      throw new PeriodError("invalid_period");
    }
    const clampedStart = start < first ? first : start;
    const clampedEnd = end > last ? last : end;
    if (clampedStart > clampedEnd) {
      throw new PeriodError("empty_period");
    }
    return {
      from: clampedStart,
      to: clampedEnd,
      firstDay: `${clampedStart}-01`,
      lastDay: `${clampedEnd}-31`,
      isAll: clampedStart === first && clampedEnd === last,
    };
  }

  private cached<T>(key: string, compute: () => T): T {
    return lru(this.cache, CACHE_LIMIT, key, compute);
  }

  // Fiche views get their own bounded LRUs so that crawling them never evicts the activity views
  // of the shared cache (fiche cache ruling of 9 December 2026: a robot crawling the site after a
  // purge never computes the same fiche twice in quick succession). Two caps: dossiers, deputy
  // pages and the sitemap lists share FICHE_CACHE_LIMIT (2,000) entries; vote pages, much
  // heavier, have their own VOTE_PAGE_CACHE_LIMIT (60), so that a crawl of the 10,000 votes
  // never evicts the others.
  private cachedFiche<T>(key: string, compute: () => T): T {
    return lru(this.ficheCache, FICHE_CACHE_LIMIT, key, compute);
  }

  isValidId(id: string): boolean {
    return ID_RE.test(id);
  }

  private themeFilter(themeId: string): string[] {
    const theme = this.themeIds.get(themeId);
    if (!theme) {
      return [];
    }
    return [theme.id];
  }

  // -- phrases ------------------------------------------------------------

  private priorFor(n: number) {
    const total = Number(this.meta.corpusTotals[String(n)] || 0) || 1;
    return (corpusCount: number) => corpusCount / total;
  }

  private globalTotal(n: number, period: Period): number {
    const row = this.db
      .prepare("SELECT COALESCE(SUM(total), 0) AS total FROM global_totals WHERE n = ? AND month BETWEEN ? AND ?")
      .get(n, period.from, period.to) as { total: number };
    return Number(row.total || 0);
  }

  private commonGlobal(n: number, period: Period): PhraseRow[] {
    if (period.isAll) {
      return (
        this.db
          .prepare("SELECT text AS ngram, total AS count FROM ngrams WHERE n = ? ORDER BY total DESC LIMIT ?")
          .all(n, TOP_PHRASES) as PhraseRow[]
      ).map((row) => ({ ngram: row.ngram, count: Number(row.count) }));
    }
    return (
      this.db
        .prepare(
          `SELECT ng.text AS ngram, SUM(g.count) AS count
           FROM ngrams ng JOIN global_ngram_month g ON g.gid = ng.gid
           WHERE ng.n = ? AND g.month BETWEEN ? AND ?
           GROUP BY ng.gid ORDER BY count DESC LIMIT ?`,
        )
        .all(n, period.from, period.to, TOP_PHRASES) as PhraseRow[]
    ).map((row) => ({ ngram: row.ngram, count: Number(row.count) }));
  }

  // Common and distinctive phrases for one politician (`pid`) or one group.
  private phrases(kind: "person" | "party", key: number | string, period: Period) {
    const table = kind === "person" ? "person_ngram_month" : "party_ngram_month";
    const totals = kind === "person" ? "person_totals" : "party_totals";
    const column = kind === "person" ? "pid" : "party";
    const common: PhrasesBySize = {};
    const distinctive: PhrasesBySize = {};
    for (const n of NGRAM_SIZES) {
      const targetTotal = Number(
        (
          this.db
            .prepare(`SELECT COALESCE(SUM(total), 0) AS total FROM ${totals} WHERE ${column} = ? AND n = ? AND month BETWEEN ? AND ?`)
            .get(key, n, period.from, period.to) as { total: number }
        ).total || 0,
      );
      const everyoneColumn = period.isAll
        ? "ng.total"
        : "(SELECT SUM(g.count) FROM global_ngram_month g WHERE g.gid = t.gid AND g.month BETWEEN @from AND @to)";
      const rows = this.db
        .prepare(
          `WITH t AS (
             SELECT gid, SUM(count) AS c, ${this.hasSittings ? "SUM(sittings)" : "NULL"} AS sittings FROM ${table}
             WHERE ${column} = @key AND n = @n AND month BETWEEN @from AND @to
             GROUP BY gid HAVING c >= @minCount
           )
           SELECT ng.text AS ngram, t.c AS count, t.sittings AS sittings, ng.total AS corpus, ${everyoneColumn} AS everyone
           FROM t JOIN ngrams ng ON ng.gid = t.gid`,
        )
        .all({ key, n, from: period.from, to: period.to, minCount: MIN_COUNT }) as Array<{
        ngram: string;
        count: number;
        sittings: number | null;
        corpus: number;
        everyone: number;
      }>;
      rows.sort((a, b) => b.count - a.count || (a.ngram < b.ngram ? -1 : 1));
      common[String(n)] = rows.slice(0, TOP_PHRASES).map((row) => ({ ngram: row.ngram, count: Number(row.count) }));

      const prior = this.priorFor(n);
      const target = new Map<string, number>();
      const everyone = new Map<string, number>();
      const priors = new Map<string, number>();
      const sittings = new Map<string, number | null>();
      for (const row of rows) {
        everyone.set(row.ngram, Number(row.everyone || row.count));
        sittings.set(row.ngram, row.sittings === null ? null : Number(row.sittings));
        if (row.sittings !== null && Number(row.sittings) < MIN_SITTINGS) {
          continue;
        }
        target.set(row.ngram, Number(row.count));
        priors.set(row.ngram, prior(Number(row.corpus)));
      }
      const scored: LogOddsRow[] = dirichletLogOdds(target, targetTotal, everyone, this.globalTotal(n, period), priors, {
        alpha0: this.meta.alpha0,
      });
      distinctive[String(n)] = scored.slice(0, TOP_PHRASES).map((row) => {
        const rest = Math.max((everyone.get(row.ngram) ?? row.count) - row.count, 0);
        const stable = row.count >= RATIO_MIN_COUNT && rest >= RATIO_MIN_REST;
        return {
          ngram: row.ngram,
          count: row.count,
          rest,
          sittings: sittings.get(row.ngram) ?? null,
          ratio: stable ? Number(row.ratio.toFixed(3)) : null,
          z: Number(row.z.toFixed(3)),
        };
      });
    }
    return { common, distinctive };
  }

  // -- shared pieces --------------------------------------------------------

  private activityByPolitician(period: Period): Map<number, { speeches: number; words: number }> {
    return this.cached(`activity:${period.from}:${period.to}`, () => {
      const rows = this.db
        .prepare(
          `SELECT pid, COUNT(*) AS speeches, SUM(words) AS words
           FROM speeches WHERE date BETWEEN ? AND ? GROUP BY pid`,
        )
        .all(period.firstDay, period.lastDay) as Array<{ pid: number; speeches: number; words: number }>;
      return new Map(rows.map((row) => [row.pid, { speeches: Number(row.speeches), words: Number(row.words || 0) }]));
    });
  }

  private deputyPids(): Map<number, { id: string; name: string; party: string }> {
    return this.cached("deputies", () => {
      const rows = this.db.prepare("SELECT pid, id, name, party FROM politicians").all() as Array<{
        pid: number;
        id: string;
        name: string;
        party: string;
      }>;
      return new Map(rows.map((row) => [row.pid, { id: row.id, name: row.name, party: row.party }]));
    });
  }

  private excerpts(where: string, params: SQLInputValue[], themeIds: string[], limit = EXCERPT_LIMIT, diverseParties = false) {
    const themeClause = themeIds.length
      ? `AND (ta.theme IN (${themeIds.map(() => "?").join(",")}) OR ta.domain IN (${themeIds.map(() => "?").join(",")}))`
      : "";
    const rows = this.db
      .prepare(
        `SELECT s.speech_id AS speechId, s.date, s.session_uid AS sessionUid, ${this.anchorOf("speeches", "s")} AS anchor,
                s.debate_title AS debate,
                s.party, p.id AS politicianId, p.name AS speaker, ta.theme, ta.excerpt, ta.method,
                ta.dossier_title AS dossier
         FROM theme_attributions ta
         JOIN speeches s ON s.sid = ta.sid
         JOIN politicians p ON p.pid = s.pid
         WHERE ${where} AND ta.method != 'domain' AND length(ta.excerpt) >= 80 ${themeClause}
         ORDER BY (ta.method = 'debate') DESC, s.date DESC
         LIMIT 400`,
      )
      .all(...params, ...themeIds, ...themeIds) as Array<Record<string, string>>;
    const seen = new Set<string>();
    const parties = new Set<string>();
    const picked: Array<Record<string, string>> = [];
    // First one excerpt per group, then fill with the next best ones.
    for (const pass of diverseParties ? ["diverse", "fill"] : ["fill"]) {
      for (const row of rows) {
        if (picked.length >= limit) {
          break;
        }
        if (seen.has(row.speechId) || (pass === "diverse" && parties.has(row.party))) {
          continue;
        }
        seen.add(row.speechId);
        parties.add(row.party);
        picked.push(row);
      }
    }
    picked.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return picked.map((row) => ({
      politicianId: row.politicianId,
      speaker: row.speaker,
      party: row.party,
      date: row.date,
      debate: row.debate || row.dossier,
      theme: row.theme,
      method: row.method,
      snippet: row.excerpt,
      url: reportUrl(row.sessionUid, row.anchor),
    }));
  }

  // -- texts --------------------------------------------------------------

  // The debate gauge of every text over the legislature (debate.ts, R20): days
  // of sitting, speeches and public votes, whatever the period shown.
  private debateOf(tid: number) {
    if (!this.textDebates) {
      const rows = this.db
        .prepare(
          `SELECT t.tid, (SELECT COUNT(*) FROM text_days d WHERE d.tid = t.tid) AS days, t.speeches,
                  (SELECT COUNT(*) FROM text_votes v WHERE v.tid = t.tid) AS votes
           FROM texts t`,
        )
        .all() as Array<{ tid: number; days: number; speeches: number; votes: number }>;
      const scores = debateScores(rows);
      this.textDebates = new Map(
        rows.map((row) => [row.tid, { score: scores.get(row.tid) ?? null, days: row.days, speeches: row.speeches, votes: row.votes }]),
      );
    }
    return this.textDebates.get(tid) || null;
  }

  // The « Textes » tab: the legislative texts debated in the chamber during the
  // period, the most debated first. A description (what the text provides, the
  // questions the debate raised) comes only once a person has read it, unless
  // the server is told to show the others too. A theme keeps the texts filed
  // under it the same way the « Votes » tab files votes: the dossier's domain,
  // the themes of the votes on the text, and the themes its title names.
  texts(period: Period, options: { showUnreviewed?: boolean; theme?: string } = {}) {
    const theme = options.theme || "";
    if (!this.hasTexts) {
      return { available: false, theme: theme || null, total: 0, described: 0, texts: [] };
    }
    const themeClauses = theme
      ? [
          "t.domain = ?",
          "t.tid IN (SELECT tv.tid FROM text_votes tv JOIN vote_themes vt ON vt.vid = tv.vid WHERE vt.theme = ?)",
          ...(this.hasTextThemes ? ["t.tid IN (SELECT tid FROM text_themes WHERE theme = ?)"] : []),
        ]
      : [];
    const themeWhere = themeClauses.length ? `AND (${themeClauses.join(" OR ")})` : "";
    const rows = this.db
      .prepare(
        `SELECT t.tid, t.uid, t.title, t.procedure, t.committee, t.domain, t.bill_numbers AS billNumbers, t.url,
                t.first_date AS firstDate, t.last_date AS lastDate, t.final_vid AS finalVid,
                SUM(d.speeches) AS speeches, SUM(d.words) AS words, COUNT(*) AS days,
                MIN(d.date) AS fromDay, MAX(d.date) AS toDay
         FROM texts t JOIN text_days d ON d.tid = t.tid
         WHERE d.date BETWEEN ? AND ? ${themeWhere}
         GROUP BY t.tid
         ORDER BY words DESC, t.title`,
      )
      .all(period.firstDay, period.lastDay, ...themeClauses.map(() => theme)) as Array<{
      tid: number;
      uid: string;
      title: string;
      procedure: string;
      committee: string;
      domain: string;
      billNumbers: string;
      url: string;
      firstDate: string;
      lastDate: string;
      finalVid: number;
      speeches: number;
      words: number;
      days: number;
      fromDay: string;
      toDay: string;
    }>;
    const votesInPeriod = new Map(
      (
        this.db
          .prepare(
            `SELECT tv.tid, COUNT(*) AS n FROM text_votes tv JOIN votes v ON v.vid = tv.vid
             WHERE v.date BETWEEN ? AND ? GROUP BY tv.tid`,
          )
          .all(period.firstDay, period.lastDay) as Array<{ tid: number; n: number }>
      ).map((row) => [row.tid, row.n]),
    );
    const describe = this.hasDescriptions
      ? this.db.prepare(
          `SELECT provides, questions, ${this.hasGroupPositions ? "groups" : "'[]' AS groups"}, model,
                  prompt_version AS promptVersion, generated_on AS generatedOn, review
           FROM text_descriptions WHERE tid = ?`,
        )
      : null;
    let described = 0;
    const texts = rows.map((row) => {
      const found = describe?.get(row.tid) as
        | { provides: string; questions: string; groups: string; model: string; promptVersion: string; generatedOn: string; review: string }
        | undefined;
      const visible = found && (found.review === "approved" || options.showUnreviewed);
      if (visible) {
        described += 1;
      }
      const final = row.finalVid
        ? (this.db.prepare("SELECT * FROM votes WHERE vid = ?").get(row.finalVid) as VoteRow | undefined)
        : undefined;
      const domain = row.domain ? this.themeIds.get(row.domain) : undefined;
      return {
        uid: row.uid,
        hasPage: this.hasDossier(row.uid),
        title: row.title,
        procedure: row.procedure,
        committee: row.committee,
        domain: domain ? { id: domain.id, label: domain.label } : null,
        billNumbers: row.billNumbers ? row.billNumbers.split(",") : [],
        url: row.url,
        firstDate: row.firstDate,
        lastDate: row.lastDate,
        inPeriod: {
          from: row.fromDay,
          to: row.toDay,
          days: row.days,
          speeches: row.speeches,
          words: row.words,
          votes: votesInPeriod.get(row.tid) || 0,
        },
        finalVote: final ? this.voteSummary(final) : null,
        debate: this.debateOf(row.tid),
        budget: isBudgetText(row),
        description:
          found && visible
            ? {
                provides: parseJson<unknown[]>(found.provides, []),
                questions: parseJson<unknown[]>(found.questions, []),
                groups: parseJson<unknown[]>(found.groups, []),
                model: found.model,
                promptVersion: found.promptVersion,
                generatedOn: found.generatedOn,
                reviewed: found.review === "approved",
              }
            : null,
      };
    });
    // The most debated first (debate gauge), then by volume of words.
    texts.sort((a, b) => (b.debate?.score ?? -1) - (a.debate?.score ?? -1));
    return { available: true, theme: theme || null, total: texts.length, described, debateMethodVersion: DEBATE_METHOD_VERSION, texts };
  }

  // -- votes --------------------------------------------------------------

  private voteSummary(vote: VoteRow) {
    const { majority, counts } = this.groupsOf(vote);
    const groups: Record<string, string> = {};
    for (const party of Object.keys(majority)) {
      groups[party] = this.groupPosition(vote, party);
    }
    return {
      number: vote.number,
      date: vote.date,
      title: vote.title,
      adopted: Boolean(vote.adopted),
      type: vote.vote_type,
      isKey: Boolean(vote.is_key),
      dossier: vote.dossier_title,
      // The text whose page is the vote's home (votePath), null when it has none.
      home: vote.dossier_uid && this.hasDossier(vote.dossier_uid) ? vote.dossier_uid : null,
      total: counts._total || null,
      balance: balanceOf(counts._total, vote.vote_type),
      groups,
      url: voteUrl(vote.number),
    };
  }

  // The « Votes » tab: public votes, newest first (or oldest first, or by
  // balance between pour and contre, see balance.ts), by theme, key votes only
  // or matching words of their title or text. The balance sorts leave out the
  // votes with fewer than BALANCE_MIN_VOTERS voters unless allVoters is set.
  voteList(
    options: { theme?: string; keyOnly?: boolean; query?: string; sort?: VoteSort; allVoters?: boolean; offset?: number; limit?: number } = {},
  ) {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (options.keyOnly) {
      where.push("is_key = 1");
    }
    if (options.theme) {
      where.push("vid IN (SELECT vid FROM vote_themes WHERE theme = ?)");
      params.push(options.theme);
    }
    for (const word of (options.query || "").trim().split(/\s+/).filter((item) => item.length >= 2).slice(0, 6)) {
      where.push("(title LIKE ? OR dossier_title LIKE ?)");
      params.push(`%${word}%`, `%${word}%`);
    }
    const sort = options.sort || "recents";
    const byBalance = sort === "serres" || sort === "consensuels";
    const minVoters = byBalance && !options.allVoters ? BALANCE_MIN_VOTERS : 0;
    if (minVoters) {
      where.push(`${votersSql} >= ?`);
      params.push(minVoters);
    }
    const order = byBalance
      ? `${balanceOrderSql(sort)}, date DESC, number DESC`
      : sort === "anciens"
        ? "date ASC, number ASC"
        : "date DESC, number DESC";
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const limit = Math.min(Math.max(options.limit || 30, 1), 100);
    const offset = Math.max(options.offset || 0, 0);
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM votes ${clause}`).get(...params) as { n: number }).n;
    const rows = this.db
      .prepare(`SELECT * FROM votes ${clause} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as VoteRow[];
    return { total, offset, minVoters, votes: rows.map((vote) => ({ ...this.voteSummary(vote), themes: this.voteThemes(vote.vid) })) };
  }

  // The home page's "latest key vote": the newest vote on a whole text or
  // solemn vote. Motions of censure are left out, as everywhere key votes are
  // compared: their tally only lists the votes for.
  latestKeyVote() {
    const vote = this.db
      .prepare("SELECT * FROM votes WHERE is_key = 1 AND vote_type != 'MOC' ORDER BY date DESC, number DESC LIMIT 1")
      .get() as VoteRow | undefined;
    return vote ? { ...this.voteSummary(vote), themes: this.voteThemes(vote.vid) } : null;
  }

  // One public vote: the summary, each group's tally and every listed deputy's
  // position. Deputies the vote does not list did not take part in it.
  vote(number: number) {
    const vote = this.db.prepare("SELECT * FROM votes WHERE number = ?").get(number) as VoteRow | undefined;
    if (!vote) {
      return null;
    }
    const positions: Record<string, string> = {};
    const groupsAtVote: Record<string, string> = {};
    for (const row of this.db
      .prepare("SELECT p.id, vp.position, vp.party FROM vote_positions vp JOIN politicians p ON p.pid = vp.pid WHERE vp.vid = ?")
      .all(vote.vid) as Array<{ id: string; position: string; party: string }>) {
      positions[row.id] = row.position;
      groupsAtVote[row.id] = row.party;
    }
    const { counts } = this.groupsOf(vote);
    return {
      ...this.voteSummary(vote), themes: this.voteThemes(vote.vid), counts, positions, groupsAtVote, amendment: this.amendmentOfVote(vote),
    };
  }

  // R16. The amendment a vote is about: same dossier, the number of its title
  // (or « I-n », « II-n », as a finance bill numbers its parts), filed by the
  // day of the vote and decided that very day. One decided another day belongs
  // to another reading and is never shown; an unknown day of decision (or a
  // database built before decided_on) falls back on the latest one filed.
  // The same rule for every author and group.
  amendmentOfVote(vote: Pick<VoteRow, "title" | "dossier_uid" | "date"> & { vid?: number }): VoteAmendment | null {
    const number = amendmentNumber(vote.title);
    if (!number || !vote.dossier_uid) return null;
    const decided = this.hasDecidedOn
      ? { where: "AND decided_on IN ('', ?)", order: "decided_on = ? DESC,", params: [vote.date] }
      : { where: "", order: "", params: [] };
    const row = this.db
      .prepare(
        `SELECT aid, uid, summary, status, pid, party, ${this.hasDispositif ? "dispositif" : "'' AS dispositif"} FROM amendments
         WHERE dossier_uid = ? AND number IN (?, ?, ?) AND substr(filed_on, 1, 10) <= ? ${decided.where}
         ORDER BY ${decided.order} filed_on DESC, aid DESC LIMIT 1`,
      )
      .get(vote.dossier_uid, number, `I-${number}`, `II-${number}`, vote.date, ...decided.params, ...decided.params) as
      | { aid: number; uid: string; summary: string; status: string; pid: number | null; party: string; dispositif: string }
      | undefined;
    if (!row) return null;
    const atVote = row.pid !== null && vote.vid
      ? (this.db.prepare("SELECT party FROM vote_positions WHERE vid = ? AND pid = ?").get(vote.vid, row.pid) as { party: string } | undefined)
      : undefined;
    const moves = !this.hasMoves ? [] : (
      this.db.prepare("SELECT label, cp FROM amendment_programmes WHERE aid = ? AND cp != 0 ORDER BY position").all(row.aid) as Array<{ label: string; cp: number }>
    ).map((move) => ({ programme: move.label, cp: Number(move.cp) }));
    return {
      url: `${AMENDMENT_URL}${encodeURIComponent(row.uid)}`, target: amendmentTarget(vote.title), summary: authorSummary(row.summary, 500), status: row.status,
      dispositif: moves.length ? "" : row.dispositif || "",
      party: atVote?.party || row.party || "",
      moves,
    };
  }

  // The data of a vote's page: tally, majority threshold, each group's tally and
  // position, one entry per seat of the chamber, and the dossier it belongs to.
  // Groups follow partyOrder (the dashboard's order), then the others
  // alphabetically, then "NI". vote_positions lists only the deputies who voted:
  // the other members of a group are named from its current members, then padded
  // with anonymous absentees, and the chamber is padded to 577 with vacant seats.
  votePage(number: number, partyOrder: string[] = []): VotePage | null {
    return lru(this.votePageCache, VOTE_PAGE_CACHE_LIMIT, `${number}:${partyOrder.join(",")}`, () => this.buildVotePage(number, partyOrder));
  }

  private buildVotePage(number: number, partyOrder: string[]): VotePage | null {
    const vote = this.db.prepare("SELECT * FROM votes WHERE number = ?").get(number) as VoteRow | undefined;
    if (!vote) {
      return null;
    }
    const { counts: tallies } = this.groupsOf(vote);
    const total = tallies._total || { pour: 0, contre: 0, abstention: 0 };
    type Candidate = { id: string; name: string; party: string; seat: number | null; position: VotePosition };
    const voters = new Set<number>();
    const voted = this.db
      .prepare(
        `SELECT p.pid, p.id, p.name, vp.party, vp.position, ps.seat FROM vote_positions vp
         JOIN politicians p ON p.pid = vp.pid LEFT JOIN politician_seats ps ON ps.pid = p.pid WHERE vp.vid = ?`,
      )
      .all(vote.vid) as Array<{ pid: number; id: string; name: string; party: string; position: string; seat: number | null }>;
    // A voter whose party has no tally still gets a group entry, built from the named voters.
    const groupTallies: Record<string, { pour?: number; contre?: number; abstention?: number; members?: number }> = {};
    for (const party of Object.keys(tallies)) {
      if (party !== "_total" && !NON_DEPUTY_PARTIES.has(party)) groupTallies[party] = tallies[party];
    }
    const extra: Record<string, { pour: number; contre: number; abstention: number; members: number }> = {};
    for (const row of voted) {
      if (!row.party || row.party in groupTallies || NON_DEPUTY_PARTIES.has(row.party)) continue;
      const entry = (extra[row.party] ||= { pour: 0, contre: 0, abstention: 0, members: 0 });
      entry.members++;
      if (row.position === "pour" || row.position === "contre" || row.position === "abstention") entry[row.position]++;
    }
    Object.assign(groupTallies, extra);
    const rank = (party: string) => {
      const index = partyOrder.indexOf(party);
      return party === "NI" ? 2 : index >= 0 ? 0 : 1;
    };
    const parties = Object.keys(groupTallies).sort(
      (a, b) => rank(a) - rank(b) || (rank(a) === 0 ? partyOrder.indexOf(a) - partyOrder.indexOf(b) : a.localeCompare(b, "fr")),
    );

    const byParty = new Map<string, Candidate[]>(parties.map((party) => [party, []]));
    for (const row of voted) {
      voters.add(row.pid);
      const list = byParty.get(row.party);
      if (list) {
        const position: VotePosition = row.position === "pour" || row.position === "contre" || row.position === "abstention" ? row.position : "nv";
        list.push({ id: row.id, name: row.name, party: row.party, seat: row.seat ?? null, position });
      }
    }
    const members = this.db
      .prepare(
        `SELECT p.pid, p.id, p.name, p.party, ps.seat FROM politicians p LEFT JOIN politician_seats ps ON ps.pid = p.pid
         WHERE p.${AS_DEPUTY} ORDER BY p.pid`,
      )
      .all() as Array<{ pid: number; id: string; name: string; party: string; seat: number | null }>;

    const groups: VotePage["groups"] = [];
    const seats: VotePage["seats"] = [];
    let seated = 0;
    for (const party of parties) {
      const tally = groupTallies[party];
      const list = byParty.get(party)!;
      // The official tallies are authoritative: top up each position with
      // anonymous marks until the group's tally is reached.
      for (const position of ["pour", "contre", "abstention"] as const) {
        const named = list.filter((mark) => mark.position === position).length;
        for (let index = named; index < Number(tally[position] || 0); index++) {
          list.push({ id: "", name: "", party, seat: null, position });
        }
      }
      const slots = Math.max(Number(tally.members || 0), list.length);
      for (const member of members) {
        if (list.length >= slots) break;
        if (member.party === party && !voters.has(member.pid)) {
          list.push({ id: member.id, name: member.name, party, seat: member.seat ?? null, position: "nv" });
        }
      }
      list.sort((a, b) => (b.seat ?? 0) - (a.seat ?? 0) || a.name.localeCompare(b.name, "fr"));
      while (list.length < slots) {
        list.push({ id: "", name: "", party, seat: null, position: "nv" });
      }
      const pour = Number(tally.pour || 0);
      const contre = Number(tally.contre || 0);
      const abstention = Number(tally.abstention || 0);
      const position = this.groupPosition(vote, party);
      groups.push({
        party,
        pour,
        contre,
        abstention,
        nonVotants: Math.max(slots - pour - contre - abstention, 0),
        position: position === "pour" || position === "contre" || position === "abstention" || position === "aucun" ? position : "",
      });
      seats.push(...list);
      seated += list.length;
    }
    for (let index = seated; index < CHAMBER_SEATS; index++) {
      seats.push({ id: "", name: "", party: "", seat: null, position: "vac" });
    }

    const pour = Number(total.pour || 0);
    const contre = Number(total.contre || 0);
    const abstention = Number(total.abstention || 0);
    const counts: VoteCounts = {
      pour,
      contre,
      abstention,
      nonVotants: Math.max(seated - (pour + contre + abstention), 0),
      exprimes: pour + contre,
    };

    let dossier: VotePage["dossier"] = null;
    let dossierUrl: string | null = null;
    let home: string | null = null;
    let sameDay: VotePage["sameDay"] = [];
    if (vote.dossier_uid) {
      const row = this.db.prepare("SELECT title, url, promulgated FROM dossiers WHERE uid = ?").get(vote.dossier_uid) as
        | { title: string; url: string; promulgated: string }
        | undefined;
      dossier = {
        uid: vote.dossier_uid,
        title: row?.title || vote.dossier_title,
        reading: this.readingOfDay(vote.dossier_uid, vote.date),
        promulgated: row?.promulgated || "",
        votes: Number((this.db.prepare("SELECT COUNT(*) AS n FROM votes WHERE dossier_uid = ?").get(vote.dossier_uid) as { n: number }).n),
      };
      if (row) home = vote.dossier_uid;
      dossierUrl = row?.url || null;
      sameDay = (
        this.db
          .prepare("SELECT * FROM votes WHERE dossier_uid = ? AND date = ? AND vid != ? ORDER BY number")
          .all(vote.dossier_uid, vote.date, vote.vid) as VoteRow[]
      ).map((other) => {
        const tally = this.groupsOf(other).counts._total;
        return {
          number: other.number,
          label: voteLabel(other.title),
          adopted: Boolean(other.adopted),
          pour: Number(tally?.pour || 0),
          contre: Number(tally?.contre || 0),
          abstention: Number(tally?.abstention || 0),
          amendment: this.amendmentOfVote(other),
        };
      });
    }

    return {
      number: vote.number,
      date: vote.date,
      title: vote.title,
      label: voteLabel(vote.title),
      adopted: Boolean(vote.adopted),
      type: vote.vote_type,
      url: voteUrl(vote.number),
      themes: this.voteThemes(vote.vid),
      counts,
      // A censure motion needs the absolute majority of the seats (art. 49 of the Constitution): only votes for it count.
      threshold: vote.vote_type === "MOC" ? CENSURE_THRESHOLD : majorityThreshold(counts.exprimes),
      groups,
      seats,
      dossier,
      home,
      sameDay,
      dossierUrl,
      amendment: this.amendmentOfVote(vote),
      indexable: ENSEMBLE.test(vote.title.trim()) || vote.vote_type === "MOC" || vote.is_key === 1,
    };
  }

  // Whether /texte/<uid> has a page: one indexed lookup, for lists that link many
  // dossiers (the agenda, the texts tab) without building each page.
  hasDossier(uid: string): boolean {
    return Boolean(uid) && Boolean(this.db.prepare("SELECT 1 FROM dossiers WHERE uid = ?").get(uid));
  }

  // The title of a dossier, for labels that do not need its page (error reports).
  dossierTitle(uid: string): string | null {
    const row = this.db.prepare("SELECT title FROM dossiers WHERE uid = ?").get(uid) as { title: string } | undefined;
    return row?.title || null;
  }

  // The exposé des motifs of a dossier (case R5), or null when the database has none for it.
  private motivesOf(uid: string): DossierPage["motives"] {
    if (!this.hasMotives) return null;
    const row = this.db.prepare("SELECT author_kind, url, excerpt FROM dossier_motives WHERE dossier_uid = ?").get(uid) as
      | { author_kind: string; url: string; excerpt: string }
      | undefined;
    if (!row) return null;
    const paragraphs = (JSON.parse(row.excerpt) as unknown[]).filter((item): item is string => typeof item === "string" && item.trim() !== "");
    if (!paragraphs.length) return null;
    return { author: row.author_kind === "government" ? "government" : "author", url: row.url, paragraphs };
  }

  // The page of a legislative dossier: its journey between the chambers, who filed it,
  // the votes of each reading and, once written, the description of its debates. A dossier
  // nobody debated still has a page (filing and steps only); a text row only adds debates.
  dossier(uid: string, options: { showUnreviewed: boolean; today?: string }): DossierPage | null {
    const today = options.today || new Date().toISOString().slice(0, 10);
    return this.cachedFiche(`dossier:${uid}:${options.showUnreviewed}:${today}`, () => this.buildDossier(uid, options.showUnreviewed, today));
  }

  private buildDossier(uid: string, showUnreviewed: boolean, today: string): DossierPage | null {
    const row = this.db.prepare("SELECT * FROM dossiers WHERE uid = ?").get(uid) as
      | {
          uid: string;
          title: string;
          kind: string;
          procedure: string;
          url: string;
          cc_referral: string;
          cc_decision: string;
          cc_decision_label: string;
          promulgated: string;
        }
      | undefined;
    if (!row) {
      return null;
    }
    const text = this.hasTexts
      ? (this.db.prepare("SELECT tid, domain, speakers FROM texts WHERE uid = ?").get(uid) as
          | { tid: number; domain: string; speakers: number }
          | undefined)
      : undefined;
    const voteRows = (
      text
        ? this.db
            .prepare("SELECT * FROM votes WHERE dossier_uid = ? OR vid IN (SELECT vid FROM text_votes WHERE tid = ?) ORDER BY date, number")
            .all(uid, text.tid)
        : this.db.prepare("SELECT * FROM votes WHERE dossier_uid = ? ORDER BY date, number").all(uid)
    ) as VoteRow[];
    const tally = (vote: VoteRow) => {
      const total = this.groupsOf(vote).counts._total;
      return { pour: Number(total?.pour || 0), contre: Number(total?.contre || 0), abstention: Number(total?.abstention || 0) };
    };

    // Authors: the people who spoke are named, the others (senators, ministers) only counted.
    const people = this.db
      .prepare(
        `SELECT da.role, p.id, p.name, p.party FROM dossier_authors da LEFT JOIN politicians p ON p.pid = da.pid
         WHERE da.dossier_uid = ? ORDER BY da.acteur_id`,
      )
      .all(uid) as Array<{ role: string; id: string | null; name: string | null; party: string | null }>;
    const main = people
      .filter((person) => person.role === "author" && person.id && person.name)
      // A minister or anyone without a deputy page is named without a link.
      .map((person) => ({
        id: this.hasDeputyPage(person.id as string) ? person.id : null,
        name: (person.name as string).replace(CIVILITY, "").trim(),
        party: person.party || "",
        seat: "",
      }));
    const cosigners = people.filter((person) => person.role === "cosigner");
    const byParty = new Map<string, number>();
    for (const person of cosigners) {
      if (person.party) byParty.set(person.party, (byParty.get(person.party) || 0) + 1);
    }
    const byGroup = [...byParty].map(([party, count]) => ({ party, count })).sort((a, b) => b.count - a.count || a.party.localeCompare(b.party, "fr"));

    // Steps, one per dated phase. Headings of a reading (codes with no date) are ignored.
    const stepRows = (
      this.db.prepare("SELECT code, chamber, date FROM dossier_steps WHERE dossier_uid = ? AND date != '' ORDER BY position").all(uid) as Array<{
        code: string;
        chamber: string;
        date: string;
      }>
    ).map((step) => {
      const [prefix, ...rest] = step.code.split("-");
      return { ...step, prefix, kind: rest.join("-") };
    });
    // The data tell what happened up to the day they were built (or today, if the clock is behind):
    // a later date is only on the agenda.
    const asOf = [this.meta.builtOn || today, today].sort()[0];
    const range = (dates: string[]) => {
      const sorted = [...dates].sort();
      return { date: sorted[0], end: sorted[sorted.length - 1] !== sorted[0] ? sorted[sorted.length - 1] : "" };
    };
    const chamberOf = (value: string): "AN" | "SN" => (value === "SN" ? "SN" : "AN");
    type Phase = "depot" | "commission" | "seance" | "cmp" | "cc" | "promulgation";
    const PHASE_RANK: Record<Phase, number> = { depot: 0, commission: 1, seance: 2, cmp: 3, cc: 4, promulgation: 5 };
    type Built = DossierStep & { phase: Phase; reading: string };
    const built: Built[] = [];
    const names = main.map((person) => person.name).join(", ");

    const filing = stepRows.filter((step) => step.kind === "DEPOT").sort((a, b) => a.date.localeCompare(b.date))[0];
    if (filing) {
      const others = cosigners.length ? `${cosigners.length} cosignataire${cosigners.length > 1 ? "s" : ""}` : "";
      built.push({
        chamber: chamberOf(filing.chamber), date: filing.date, end: "", title: "Dépôt",
        detail: names ? `Par ${names}${others ? ` et ${others}` : ""}` : "", voteNumber: null, current: false, planned: false, phase: "depot", reading: "",
      });
    }
    const meetingsOf = new Map<string, typeof stepRows>();
    for (const step of stepRows.filter((item) => item.kind === "COM-FOND-REUNION")) {
      meetingsOf.set(step.prefix, [...(meetingsOf.get(step.prefix) || []), step]);
    }
    for (const [prefix, meetings] of meetingsOf) {
      const report = stepRows.filter((item) => item.prefix === prefix && item.kind === "COM-FOND-RAPPORT").map((item) => item.date).sort().pop();
      const days = `${meetings.length} réunion${meetings.length > 1 ? "s" : ""}`;
      built.push({
        chamber: chamberOf(meetings[0].chamber), ...range(meetings.map((meeting) => meeting.date)), title: "Commission",
        detail: report ? `${days}, rapport déposé le ${frenchDate(report)}` : days, voteNumber: null, current: false, planned: false, phase: "commission", reading: "",
      });
    }
    const sittings = new Map<string, { chamber: "AN" | "SN"; prefix: string; dates: string[] }>();
    const cmpDays = new Set<string>();
    const cmpDates: string[] = [];
    for (const step of stepRows) {
      const joint = step.code.match(/^CMP-DEBATS-(AN|SN)-SEANCE$/);
      if (joint || step.kind === "DEBATS-SEANCE") {
        const chamber = joint ? chamberOf(joint[1]) : chamberOf(step.chamber);
        const key = `${step.prefix}|${chamber}`;
        const sitting = sittings.get(key) || { chamber, prefix: step.prefix, dates: [] };
        sitting.dates.push(step.date);
        sittings.set(key, sitting);
        if (joint) cmpDays.add(step.date);
      } else if (step.prefix === "CMP") {
        cmpDates.push(step.date);
      }
    }
    for (const sitting of sittings.values()) {
      const { date, end } = range(sitting.dates);
      const reading = sitting.prefix === "CMP" ? CMP_READING : READINGS[sitting.prefix] || "";
      const decisive = voteRows.filter((vote) => ENSEMBLE.test(vote.title.trim()) && vote.date >= date && vote.date <= (end || date)).pop();
      const place = sitting.chamber === "AN" ? "en séance" : "au Sénat";
      const result = decisive ? tally(decisive) : null;
      built.push({
        chamber: sitting.chamber, date, end, title: reading ? `${reading} ${place}` : sitting.chamber === "AN" ? "Séance" : "Séance au Sénat",
        detail: decisive && result ? `${decisive.adopted ? "Adopté" : "Rejeté"}, ${result.pour} voix pour, ${result.contre} contre` : "",
        voteNumber: decisive ? decisive.number : null, current: false, planned: false, phase: "seance", reading,
      });
    }
    if (cmpDates.length) {
      built.push({
        chamber: "CMP", ...range(cmpDates), title: "Commission mixte paritaire", detail: "", voteNumber: null, current: false, planned: false, phase: "cmp", reading: "",
      });
    }
    if (row.cc_referral || row.cc_decision) {
      const start = row.cc_referral || row.cc_decision;
      built.push({
        chamber: "CC", date: start, end: row.cc_decision && row.cc_decision !== start ? row.cc_decision : "",
        title: "Conseil constitutionnel", detail: row.cc_decision_label, voteNumber: null, current: false, planned: false, phase: "cc", reading: "",
      });
    }
    if (row.promulgated) {
      built.push({
        chamber: "CC", date: row.promulgated, end: "", title: "Promulgation", detail: "", voteNumber: null, current: false, planned: false, phase: "promulgation", reading: "",
      });
    }
    built.sort((a, b) => a.date.localeCompare(b.date) || PHASE_RANK[a.phase] - PHASE_RANK[b.phase]);
    for (const step of built) step.planned = step.date > asOf;
    const held = built.filter((step) => !step.planned);
    if (held.length) held[held.length - 1].current = true;
    const last = built[built.length - 1];
    const coming = built.find((step) => step.planned);
    const steps: DossierStep[] = built.map(({ phase: _phase, reading: _reading, ...step }) => step);

    // Where it stands, and what comes next.
    const house = (step: Built) => (step.chamber === "SN" ? "le Sénat" : "l'Assemblée");
    const inReading = (step: Built) => {
      if (!step.reading) return "";
      if (step.reading === CMP_READING) return " sur les conclusions de la CMP";
      return ` en ${step.reading.charAt(0).toLowerCase()}${step.reading.slice(1)}`;
    };
    let status: DossierPage["status"] = { label: "Dossier ouvert", date: "", isLaw: false, rejected: false };
    let next: DossierPage["next"] = null;
    if (row.promulgated) {
      status = { label: "Promulgué", date: row.promulgated, isLaw: true, rejected: false };
    } else if (last) {
      // A step still under way on the data day is dated by its first day, never by a day to come.
      const when = last.end && last.end > asOf ? last.date : last.end || last.date;
      if (last.phase === "cc") {
        status = row.cc_decision
          ? { label: "Examiné par le Conseil constitutionnel", date: row.cc_decision, isLaw: false, rejected: false }
          : { label: "Soumis au Conseil constitutionnel", date: when, isLaw: false, rejected: false };
        next = row.cc_decision
          ? { title: "Promulgation", detail: "Le texte est promulgué après la décision du Conseil constitutionnel." }
          : { title: "Décision du Conseil constitutionnel", detail: "Il examine la conformité du texte à la Constitution." };
      } else if (last.phase === "cmp") {
        status = { label: "Commission mixte paritaire réunie", date: when, isLaw: false, rejected: false };
        next = { title: "Lecture des conclusions de la commission mixte paritaire", detail: "Les deux assemblées votent le texte commun." };
      } else if (last.phase === "seance") {
        const rejected = Boolean(last.voteNumber) && !last.detail.startsWith("Adopté");
        const verb = last.voteNumber ? (rejected ? "Rejeté par" : "Adopté par") : "Examiné par";
        status = { label: `${verb} ${house(last)}${inReading(last)}`, date: when, isLaw: false, rejected };
        // After a rejection, what follows depends on the procedure and on the Government: no step is announced.
        next = rejected
          ? null
          : last.reading === "Lecture définitive"
            ? { title: "Promulgation", detail: "Le texte est définitivement adopté." }
            : { title: last.chamber === "SN" ? "Retour à l'Assemblée ou promulgation" : "Retour au Sénat ou promulgation", detail: "Selon qu'il reste ou non des différences" };
      } else if (last.phase === "commission") {
        status = { label: `En commission ${last.chamber === "SN" ? "au Sénat" : "à l'Assemblée"}`, date: when, isLaw: false, rejected: false };
        next = { title: "Examen en séance", detail: "Le texte n'a pas encore été discuté en séance." };
      } else {
        status = { label: `Déposé ${last.chamber === "SN" ? "au Sénat" : "à l'Assemblée"}`, date: when, isLaw: false, rejected: false };
        next = { title: "Examen en commission", detail: "Une commission l'examine avant la séance." };
      }
      // A step on the agenda is where the text stands: told as planned, on the day it is set for.
      if (coming) {
        const place = coming.chamber === "SN" ? "au Sénat" : "à l'Assemblée";
        const label =
          coming.phase === "seance"
            ? `Examen prévu ${place}${inReading(coming)}`
            : coming.phase === "commission"
              ? `Examen prévu en commission ${place}`
              : coming.phase === "cmp"
                ? "Réunion prévue de la commission mixte paritaire"
                : `Étape prévue : ${coming.title}`;
        status = { label, date: coming.date, isLaw: false, rejected: false };
      }
    }

    // Votes grouped by the reading of their sitting, newest reading first.
    const readingOfDate = new Map<string, string>();
    const groups = new Map<string, { label: string; date: string; votes: Array<{ vote: VoteRow; summary: ReadingVote }> }>();
    for (const vote of voteRows) {
      let label = readingOfDate.get(vote.date);
      if (label === undefined) {
        label = this.readingOfDay(uid, vote.date) || (cmpDays.has(vote.date) ? CMP_READING : "Autres scrutins");
        readingOfDate.set(vote.date, label);
      }
      const group = groups.get(label) || { label, date: vote.date, votes: [] };
      group.date = vote.date > group.date ? vote.date : group.date;
      group.votes.push({
        vote,
        summary: {
          number: vote.number, label: voteLabel(vote.title), kind: voteKind(vote.title), adopted: Boolean(vote.adopted), ...tally(vote),
          amendment: this.amendmentOfVote(vote), groups: this.groupPositionsOf(vote),
          home: vote.dossier_uid && this.hasDossier(vote.dossier_uid) ? vote.dossier_uid : null,
        },
      });
      groups.set(label, group);
    }
    const readings: DossierPage["readings"] = [...groups.values()]
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((group) => {
        const decisive = group.votes.filter((item) => ENSEMBLE.test(item.vote.title.trim())).pop();
        return {
          label: group.label,
          date: group.date,
          final: decisive
            ? { number: decisive.summary.number, adopted: decisive.summary.adopted, pour: decisive.summary.pour, contre: decisive.summary.contre, abstention: decisive.summary.abstention }
            : null,
          votes: group.votes.map((item) => item.summary).sort((a, b) => a.number - b.number),
        };
      });

    // The description follows the visibility rule of the « Textes » tab.
    let description: DossierPage["description"] = null;
    if (text && this.hasDescriptions) {
      const found = this.db
        .prepare(
          `SELECT provides, questions, ${this.hasGroupPositions ? "groups" : "'[]' AS groups"}, generated_on AS generatedOn, review
           FROM text_descriptions WHERE tid = ?`,
        )
        .get(text.tid) as { provides: string; questions: string; groups: string; generatedOn: string; review: string } | undefined;
      if (found && (found.review === "approved" || showUnreviewed)) {
        const lookup = this.db.prepare(
          `SELECT session_uid AS sessionUid, ${this.anchorOf("speeches")} AS anchor FROM speeches WHERE speech_id = ?`,
        );
        const urlOf = (speechId: unknown) => {
          const speech = speechId ? (lookup.get(String(speechId)) as { sessionUid: string; anchor: string } | undefined) : undefined;
          return speech ? reportUrl(speech.sessionUid, speech.anchor) : "";
        };
        type Item = Record<string, unknown>;
        const str = (value: unknown) => (typeof value === "string" ? value : "");
        const quoted = (item: Item): Quote => ({ quote: str(item.quote), author: str(item.author), date: str(item.date), url: urlOf(item.speech_id) });
        const list = (value: unknown): Item[] => (Array.isArray(value) ? (value as Item[]) : []);
        description = {
          provides: parseJson<Item[]>(found.provides, []).map((item) => ({
            text: str(item.text), author: str(item.author), role: str(item.role), date: str(item.date), url: urlOf(item.speech_id),
          })),
          questions: parseJson<Item[]>(found.questions, []).map((item) => ({
            question: str(item.question),
            positions: list(item.positions).map((position) => ({ group: str(position.group), ...quoted(position) })),
          })),
          groups: parseJson<Item[]>(found.groups, []).map((item) => ({
            group: str(item.group), these: list(item.these).map(quoted), arguments: list(item.arguments).map(quoted), mesures: list(item.mesures).map(quoted),
          })),
          generatedOn: found.generatedOn,
        };
      }
    }

    const filedOn = filing ? filing.date : "";
    const domain = text?.domain ? this.themeIds.get(text.domain) : undefined;
    return {
      uid: row.uid,
      title: row.title,
      kind: row.kind,
      procedure: row.procedure,
      url: row.url,
      domain: domain ? { id: domain.id, label: domain.label } : null,
      status,
      figures: { sinceFiled: sinceLabel(filedOn, today), publicVotes: voteRows.length, speakers: text?.speakers || 0 },
      authors: { main, cosigners: cosigners.length, byGroup },
      steps,
      next,
      description,
      motives: this.motivesOf(row.uid),
      // A description is keyed by text, so today it implies a texts row; kept for descriptions that may exist without a debate.
      indexable: Boolean(text) || voteRows.length > 0 || description !== null,
      filedOn,
      readings,
    };
  }

  // The data of a deputy's page, over the whole legislature: the same three markers for
  // everyone (speeches, votes with the group, final votes), topics, final votes, final votes
  // against the group, the latest dossier they filed and their latest debates.
  // Members of the Government, unlabeled speakers, rows with no real acteur id and anyone
  // with no public vote and no speech have no deputy page.
  deputyPage(id: string): DeputyPage | null {
    if (!this.isValidId(id)) {
      return null;
    }
    return this.cachedFiche(`deputy-page:${id}`, () => this.buildDeputyPage(id));
  }

  // Whether /depute/<id> has a page, without building it: every deputy page is indexable,
  // so this is the deputies list of indexableFiches(), the same rule as deputyPage().
  hasDeputyPage(id: string): boolean {
    return this.cachedFiche("deputy-ids", () => new Set(this.indexableFiches().deputes)).has(id);
  }

  // The fiches whose page is indexed, for the sitemap: the same rules as the `indexable` flag of
  // votePage(), dossier() and deputyPage(), in SQL so that the sitemap never builds 10,000 pages.
  // A test compares both over the whole fixture.
  indexableFiches(): { deputes: string[]; textes: string[]; scrutins: Array<{ number: number; home: string | null }> } {
    return this.cachedFiche("indexable-fiches", () => {
      const period = this.period();
      // deputyPage(): a real deputy (not GOUV or UNLABELED, a real acteur id) with a public
      // vote or a speech over the legislature; such a page is always indexable.
      const deputes = (
        this.db
          .prepare(
            `SELECT DISTINCT p.id FROM politicians p
             WHERE p.${AS_DEPUTY} AND p.acteur_id IS NOT NULL AND p.acteur_id NOT IN ('', 'PA0')
               AND (p.pid IN (SELECT vp.pid FROM vote_positions vp JOIN votes v ON v.vid = vp.vid WHERE v.date BETWEEN ? AND ?)
                    OR EXISTS (SELECT 1 FROM speeches s WHERE s.pid = p.pid AND s.date BETWEEN ? AND ?))
             ORDER BY p.id`,
          )
          .all(period.firstDay, period.lastDay, period.firstDay, period.lastDay) as Array<{ id: string }>
      )
        .map((row) => row.id)
        .filter((id) => this.isValidId(id));
      // dossier(): a texts row (debated in the sitting) or a vote. A visible description is
      // keyed by text, so it implies a texts row and adds no dossier.
      // Uncorrelated IN: neither texts.uid nor votes.dossier_uid is indexed.
      const debated = this.hasTexts ? "d.uid IN (SELECT uid FROM texts) OR " : "";
      const textes = (
        this.db
          .prepare(`SELECT d.uid FROM dossiers d WHERE ${debated}d.uid IN (SELECT dossier_uid FROM votes) ORDER BY d.uid`)
          .all() as Array<{ uid: string }>
      ).map((row) => row.uid);
      // votePage(): a vote on the whole text, a censure motion or a key vote.
      const scrutins = (
        this.db
          .prepare(
            `SELECT v.number, d.uid AS home FROM votes v LEFT JOIN dossiers d ON d.uid = v.dossier_uid AND v.dossier_uid != ''
             WHERE v.vote_type = 'MOC' OR v.is_key = 1 OR ${ENSEMBLE_SQL.replaceAll("title", "v.title")} ORDER BY v.number`,
          )
          .all() as Array<{ number: number; home: string | null }>
      ).map((row) => ({ number: Number(row.number), home: row.home || null }));
      return { deputes, textes, scrutins };
    });
  }

  // The theme pages of the deputies (/depute/<id>/theme/<theme>) that are indexed: a deputy
  // with a page who spoke at least `min` times on the theme over the legislature, counted as
  // the deputy page's topics are (Analytics.politician, speakingProfile).
  deputyThemePages(min: number): Array<{ id: string; theme: string }> {
    return this.cachedFiche(`deputy-theme-pages:${min}`, () => {
      const period = this.period();
      const deputies = new Set(this.indexableFiches().deputes);
      const rows = this.db
        .prepare(
          `SELECT p.id AS id, ta.theme AS theme, COUNT(*) AS n
           FROM theme_attributions ta JOIN speeches s ON s.sid = ta.sid JOIN politicians p ON p.pid = s.pid
           WHERE s.date BETWEEN ? AND ?
           GROUP BY p.id, ta.theme HAVING n >= ? ORDER BY p.id, ta.theme`,
        )
        .all(period.firstDay, period.lastDay, min) as Array<{ id: string; theme: string }>;
      return rows.filter((row) => deputies.has(row.id) && this.themeIds.has(row.theme)).map((row) => ({ id: row.id, theme: row.theme }));
    });
  }

  private buildDeputyPage(id: string): DeputyPage | null {
    const person = this.db
      .prepare(
        "SELECT p.pid, p.id, p.name, p.party, p.acteur_id, ps.seat FROM politicians p LEFT JOIN politician_seats ps ON ps.pid = p.pid WHERE p.id = ?",
      )
      .get(id) as { pid: number; id: string; name: string; party: string; acteur_id: string | null; seat: number | null } | undefined;
    // A speaker row with no real acteur id (« plusieurs députés du groupe... ») is not a person.
    if (!person || NON_DEPUTY_PARTIES.has(person.party) || !person.acteur_id || person.acteur_id === "PA0") {
      return null;
    }
    const period = this.period();
    // Computed here rather than through politician(), so that a crawl of deputy pages never
    // fills the shared LRU of the activity views.
    const profile = this.speakingProfile(person, period);
    const { positioned, entries, comparable, withGroup } = this.votesWithGroup(person.pid, period);
    // No public vote and no speech: nothing to show, the same rule for everyone.
    if (!positioned.length && !profile.activity.speeches) {
      return null;
    }
    const asPosition = (value: string): VotePosition => (value === "pour" || value === "contre" || value === "abstention" ? value : "nv");
    // Final votes are the key votes of /hemicycle (votes on a whole text, solemn votes, votes on
    // a declaration of the Government) plus any vote on « l'ensemble »; a censure motion only
    // lists the votes for, so it is left out, as in « key votes held ».
    const isFinal = (vote: VoteRow) => vote.vote_type !== "MOC" && (vote.is_key === 1 || ENSEMBLE.test(vote.title.trim()));
    const dossierTitles = new Map<string, string>();
    const dossierTitle = (vote: VoteRow) => {
      if (vote.dossier_uid && !dossierTitles.has(vote.dossier_uid)) {
        const row = this.db.prepare("SELECT title FROM dossiers WHERE uid = ?").get(vote.dossier_uid) as { title: string } | undefined;
        dossierTitles.set(vote.dossier_uid, row?.title || "");
      }
      return (vote.dossier_uid && dossierTitles.get(vote.dossier_uid)) || vote.dossier_title || "";
    };
    // A final vote takes the title of its dossier, completed by its own label when it bears on a
    // part of the text (« La première partie » of a budget, « Article unique » of a resolution).
    // Without a dossier, a vote on the whole text names the text from its own title, and any
    // other final vote (a declaration of the Government) keeps its label.
    const titleOf = (vote: VoteRow) => {
      const label = voteLabel(vote.title);
      const whole = ENSEMBLE.test(vote.title.trim());
      const text = dossierTitle(vote);
      if (!text) {
        if (!whole) return label;
        const named = vote.title.trim().replace(/^l['’]ensemble\s+(?:du|des|de la|de l['’])\s*/, "").replace(/\.$/, "");
        return named ? `${named.charAt(0).toUpperCase()}${named.slice(1)}` : label;
      }
      if (!whole && /\s(?:de la proposition|du projet|de la résolution)\b/.test(vote.title)) {
        return `${text}, ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
      }
      return text;
    };
    const finals = entries.filter((entry) => isFinal(entry.vote));
    const asVote = (entry: (typeof entries)[number]): DeputyVote => ({
      number: entry.vote.number,
      label: titleOf(entry.vote),
      date: entry.vote.date,
      position: asPosition(entry.position),
      group: entry.groupPosition,
    });

    // Last seen: the newest public vote or speech. Final votes held count from the first
    // vote to the last one, or to the newest data while the mandate goes on.
    const newestVote = (this.db.prepare("SELECT MAX(date) AS date FROM votes").get() as { date: string | null }).date || "";
    const newest = [newestVote, this.meta.lastDate].sort().pop() || "";
    const lastVote = positioned.length ? positioned[0].date : "";
    const lastSeen = [lastVote, profile.activity.lastDate || ""].sort().pop() || "";
    const cutoff = newest ? new Date(Date.parse(`${newest}T00:00:00Z`) - CURRENT_WINDOW_DAYS * 86400000).toISOString().slice(0, 10) : "";
    const current = Boolean(lastSeen) && lastSeen >= cutoff;
    const since = positioned.length ? positioned[positioned.length - 1].date : "";
    const until = current ? newest : lastVote;
    let held = 0;
    if (since) {
      for (const vote of this.allVotes().values()) {
        if (vote.date >= since && vote.date <= until && isFinal(vote)) held += 1;
      }
    }

    const topics = profile.themes
      .filter((theme) => this.themeIds.has(theme.id))
      .slice(0, DEPUTY_TOPICS)
      .map((theme) => ({ id: theme.id, label: this.themeIds.get(theme.id)!.label, speeches: theme.speechCount, share: theme.share }));

    // The latest dossier they filed, by filing day; its status is the one of its own page.
    const filed = this.db
      .prepare(
        `SELECT da.dossier_uid AS uid, MIN(ds.date) AS filed FROM dossier_authors da
         LEFT JOIN dossier_steps ds ON ds.dossier_uid = da.dossier_uid AND ds.code LIKE '%-DEPOT' AND ds.date != ''
         WHERE da.pid = ? AND da.role = 'author' GROUP BY da.dossier_uid ORDER BY filed IS NULL, filed DESC, uid DESC LIMIT 1`,
      )
      .get(person.pid) as { uid: string; filed: string | null } | undefined;
    const dossier = filed ? this.dossier(filed.uid, { showUnreviewed: false }) : null;
    const deposited = dossier
      ? { uid: dossier.uid, title: dossier.title, filed: dossier.filedOn, cosigners: dossier.authors.cosigners, status: dossier.status.label }
      : null;

    // One debate per title and day; its link opens the report of the latest sitting,
    // at the deputy's first speech in it.
    const firstSpeech = this.db.prepare(
      `SELECT ${this.anchorOf("speeches")} AS anchor FROM speeches
       WHERE pid = ? AND date = ? AND debate_title = ? AND session_uid = ? ORDER BY sid LIMIT 1`,
    );
    const debates = (
      this.db
        .prepare(
          `SELECT date, debate_title AS title, COUNT(*) AS speeches, COALESCE(SUM(words), 0) AS words,
                  COUNT(DISTINCT session_uid) AS sittings, MAX(session_uid) AS sessionUid
           FROM speeches WHERE pid = ? AND date BETWEEN ? AND ?
           GROUP BY date, debate_title ORDER BY date DESC, MAX(sid) DESC LIMIT ?`,
        )
        .all(person.pid, period.firstDay, period.lastDay, DEPUTY_DEBATES) as Array<{
        date: string;
        title: string;
        speeches: number;
        words: number;
        sittings: number;
        sessionUid: string;
      }>
    ).map((row) => ({
      date: row.date,
      title: row.title,
      speeches: Number(row.speeches),
      words: Number(row.words),
      sittings: Number(row.sittings),
      url: reportUrl(
        row.sessionUid || "",
        (firstSpeech.get(person.pid, row.date, row.title, row.sessionUid || "") as { anchor: string } | undefined)?.anchor || "",
      ),
    }));

    return {
      id: person.id,
      name: person.name,
      party: person.party,
      acteurId: person.acteur_id,
      current,
      seat: person.seat ?? null,
      activity: {
        speeches: Number(profile.activity.speeches),
        sittings: Number(profile.activity.sittings),
        moreActiveThan: profile.moreActiveThan,
        votes: positioned.length,
        withGroup: comparable ? { comparable, share: withGroup / comparable } : null,
        finals: { took: finals.length, held, since },
      },
      topics,
      finalVotes: finals.slice(0, DEPUTY_FINAL_VOTES).map((entry) => ({ ...asVote(entry), adopted: Boolean(entry.vote.adopted) })),
      deviations: {
        count: comparable - withGroup,
        comparable,
        latest: finals.filter((entry) => entry.deviates).slice(0, DEPUTY_DEVIATIONS).map(asVote),
      },
      deposited,
      debates,
      dataDate: this.meta.builtOn,
      indexable: positioned.length > 0 || Number(profile.activity.speeches) > 0,
    };
  }

  // The reading (« Première lecture »...) a dossier's sitting on that day belongs to, "" when it had none.
  private readingOfDay(dossierUid: string, date: string): string {
    const step = this.db
      .prepare("SELECT code FROM dossier_steps WHERE dossier_uid = ? AND date = ? AND code LIKE '%-DEBATS-SEANCE' ORDER BY position LIMIT 1")
      .get(dossierUid, date) as { code: string } | undefined;
    return step ? READINGS[step.code.split("-")[0]] || "" : "";
  }

  private voteThemes(vid: number): Array<{ id: string; label: string }> {
    const ids = (this.db.prepare("SELECT theme FROM vote_themes WHERE vid = ?").all(vid) as Array<{ theme: string }>).map((row) => row.theme);
    const entries = ids.map((id) => this.themeIds.get(id)).filter((entry): entry is ThemeCatalogEntry => Boolean(entry));
    const themes = entries.filter((entry) => entry.type === "theme");
    return (themes.length ? themes : entries).map((entry) => ({ id: entry.id, label: entry.label }));
  }

  // The SQL for a row's report anchor: the column when the table has it, "" otherwise.
  anchorOf(table: string, alias = ""): string {
    return this.anchored.has(table) ? `${alias ? `${alias}.` : ""}anchor` : "''";
  }

  private themeVoteIds(themeId: string): Set<number> {
    return this.cached(`vote-themes:${themeId}`, () => {
      const rows = this.db.prepare("SELECT vid FROM vote_themes WHERE theme = ?").all(themeId) as Array<{ vid: number }>;
      return new Set(rows.map((row) => row.vid));
    });
  }

  private stancesFor(where: string, params: SQLInputValue[]) {
    const rows = this.db
      .prepare(
        `SELECT st.theme, st.stance, st.confidence, st.method, st.quote, s.date, s.debate_title AS debate,
                s.session_uid AS sessionUid, ${this.anchorOf("speeches", "s")} AS anchor, s.party, p.id AS politicianId,
                p.name AS speaker
         FROM stances st JOIN speeches s ON s.sid = st.sid JOIN politicians p ON p.pid = s.pid
         WHERE ${where}
         ORDER BY s.date DESC`,
      )
      .all(...params) as Array<Record<string, string | number>>;
    return rows;
  }

  private aggregateStances(rows: Array<Record<string, string | number>>, key: (row: Record<string, string | number>) => string) {
    const groups = new Map<string, Array<Record<string, string | number>>>();
    for (const row of rows) {
      const k = key(row);
      if (!groups.has(k)) {
        groups.set(k, []);
      }
      groups.get(k)?.push(row);
    }
    return [...groups.entries()].map(([k, items]) => {
      const favorable = items.filter((item) => item.stance === "favorable").length;
      const unfavorable = items.filter((item) => item.stance === "defavorable").length;
      const mixed = items.length - favorable - unfavorable;
      return {
        key: k,
        level: stanceLevel(favorable, unfavorable, mixed),
        favorable,
        unfavorable,
        mixed,
        quotes: items.slice(0, 3).map((item) => ({
          stance: item.stance,
          quote: item.quote,
          date: item.date,
          debate: item.debate,
          speaker: item.speaker,
          politicianId: item.politicianId,
          party: item.party,
          method: item.method,
          url: reportUrl(String(item.sessionUid), String(item.anchor)),
        })),
      };
    });
  }

  private allVotes(): Map<number, VoteRow> {
    return this.cached("votes", () => {
      const votes = new Map<number, VoteRow>();
      for (const row of this.db.prepare("SELECT * FROM votes").iterate() as Iterable<VoteRow>) {
        // groupsOf() keeps the parsed tallies: the JSON they come from would double their weight.
        this.groupsOf(row);
        votes.set(row.vid, { ...row, group_majority: "", group_counts: "" });
      }
      return votes;
    });
  }

  // Each group's position on a vote, from its tally, the same way for every group.
  private groupPositionsOf(vote: VoteRow): Array<{ party: string; position: GroupPosition }> {
    return Object.keys(this.groupsOf(vote).counts)
      .filter((party) => party !== "_total")
      .map((party) => {
        const position = this.groupPosition(vote, party);
        return { party, position: position === "pour" || position === "contre" || position === "abstention" || position === "aucun" ? position : "" };
      });
  }

  private groupsOf(vote: VoteRow) {
    let groups = this.voteGroups.get(vote.vid);
    if (!groups) {
      groups = {
        majority: parseJson<Record<string, string>>(vote.group_majority, {}),
        counts: parseJson<Record<string, GroupCounts>>(vote.group_counts, {}),
      };
      this.voteGroups.set(vote.vid, groups);
    }
    return groups;
  }

  // Computed from the group's tally, never from "positionMajoritaire" (see
  // reference_data.majority_position). A motion of censure only records the
  // deputies who vote for it: a group supports it when most members signed.
  private groupPosition(vote: VoteRow, party: string): string {
    const { majority, counts } = this.groupsOf(vote);
    const group = counts[party];
    if (!group) {
      return majority[party] || "";
    }
    if (vote.vote_type === "MOC") {
      return group.members ? (group.pour * 2 > group.members ? "pour" : "contre") : "";
    }
    const ranked = (["pour", "contre", "abstention"] as const)
      .map((key) => [Number(group[key] || 0), key] as const)
      .sort((a, b) => b[0] - a[0]);
    if (ranked[0][0] === 0) {
      return "aucun";
    }
    if (ranked[0][0] === ranked[1][0]) {
      return "";
    }
    return ranked[0][1];
  }

  // -- views ----------------------------------------------------------------

  // What a politician said over the period: speeches, words and sittings, their rank among
  // deputies by speeches, their roles and their themes. Not cached: politician() caches it in
  // the shared LRU, the deputy page in its fiche cache, so a crawl of deputy pages leaves the
  // shared cache alone.
  private speakingProfile(person: { pid: number; party: string }, period: Period) {
    const range = [person.pid, period.firstDay, period.lastDay];
    const activity = this.db
      .prepare(
        `SELECT COUNT(*) AS speeches, COALESCE(SUM(words), 0) AS words, COUNT(DISTINCT session_uid) AS sittings,
                MIN(date) AS firstDate, MAX(date) AS lastDate
         FROM speeches WHERE pid = ? AND date BETWEEN ? AND ?`,
      )
      .get(...range) as { speeches: number; words: number; sittings: number; firstDate: string | null; lastDate: string | null };
    const roles = this.db
      .prepare("SELECT party, COUNT(*) AS speeches FROM speeches WHERE pid = ? AND date BETWEEN ? AND ? GROUP BY party ORDER BY speeches DESC")
      .all(...range) as Array<{ party: string; speeches: number }>;

    const everyone = this.activityByPolitician(period);
    const deputies = this.deputyPids();
    let deputyCount = 0;
    let quieter = 0;
    for (const [pid, info] of deputies) {
      if (NON_DEPUTY_PARTIES.has(info.party)) {
        continue;
      }
      deputyCount += 1;
      if ((everyone.get(pid)?.speeches || 0) < activity.speeches) {
        quieter += 1;
      }
    }

    const themes = (
      this.db
        .prepare(
          `SELECT ta.theme AS id, COUNT(*) AS speechCount
           FROM theme_attributions ta JOIN speeches s ON s.sid = ta.sid
           WHERE s.pid = ? AND s.date BETWEEN ? AND ?
           GROUP BY ta.theme ORDER BY speechCount DESC, ta.theme`,
        )
        .all(...range) as Array<{ id: string; speechCount: number }>
    ).map((row) => ({
      id: row.id,
      speechCount: Number(row.speechCount),
      share: activity.speeches ? Number(row.speechCount) / activity.speeches : 0,
    }));
    const moreActiveThan = deputyCount && !NON_DEPUTY_PARTIES.has(person.party) ? quieter / deputyCount : null;
    return { activity, moreActiveThan, roles, themes };
  }

  politician(id: string, period: Period, themeId = "") {
    if (!this.isValidId(id)) {
      return null;
    }
    const themeIds = themeId ? this.themeFilter(themeId) : [];
    return this.cached(`politician:${id}:${period.from}:${period.to}:${themeIds.join(",")}`, () => {
      const person = this.db.prepare("SELECT pid, id, name, party, acteur_id FROM politicians WHERE id = ?").get(id) as
        | { pid: number; id: string; name: string; party: string; acteur_id: string }
        | undefined;
      if (!person) {
        return null;
      }
      const range = [person.pid, period.firstDay, period.lastDay];
      const { activity, moreActiveThan, roles, themes } = this.speakingProfile(person, period);
      const words = activity.speeches ? this.phrases("person", person.pid, period) : { common: {}, distinctive: {} };

      return {
        id: person.id,
        name: person.name,
        party: person.party,
        acteurId: person.acteur_id,
        period: { from: period.from, to: period.to },
        theme: themeIds[0] || null,
        activity: {
          speeches: Number(activity.speeches),
          words: Number(activity.words),
          sittings: Number(activity.sittings),
          firstDate: activity.firstDate,
          lastDate: activity.lastDate,
          moreActiveThan,
        },
        roles,
        themes,
        words,
        excerpts: this.excerpts("s.pid = ? AND s.date BETWEEN ? AND ?", range, themeIds),
        votes: this.politicianVotes(person.pid, period, themeIds[0] || ""),
        stances: this.aggregateStances(
          this.stancesFor(
            `s.pid = ? AND s.date BETWEEN ? AND ?${themeIds.length ? " AND st.theme = ?" : ""}`,
            themeIds.length ? [...range, themeIds[0]] : range,
          ),
          (row) => String(row.theme),
        ).map(({ key, ...rest }) => ({ theme: key, ...rest })),
        flavor: this.personFlavor(person.pid, period, /^(mme|mlle)\b/i.test(person.name.trim()) ? "elle" : "il"),
      };
    });
  }

  // What a politician said and voted after `afterDay` (exclusive), up to the
  // end of the corpus: the content of a « Suivre mon député » alert. Not
  // cached, since the views above key their cache on months.
  digest(id: string, afterDay: string) {
    if (!this.isValidId(id) || !DAY_RE.test(afterDay)) {
      return null;
    }
    const person = this.db.prepare("SELECT pid, id, name, party FROM politicians WHERE id = ?").get(id) as
      | { pid: number; id: string; name: string; party: string }
      | undefined;
    if (!person) {
      return null;
    }
    const firstDay = new Date(Date.parse(`${afterDay}T00:00:00Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const lastDay = this.meta.lastDate;
    const range = [person.pid, firstDay, lastDay];
    const activity = this.db
      .prepare(
        `SELECT COUNT(*) AS speeches, COALESCE(SUM(words), 0) AS words, COUNT(DISTINCT session_uid) AS sittings
         FROM speeches WHERE pid = ? AND date BETWEEN ? AND ?`,
      )
      .get(...range) as { speeches: number; words: number; sittings: number };
    const themes = (
      this.db
        .prepare(
          `SELECT ta.theme AS id, COUNT(*) AS speechCount
           FROM theme_attributions ta JOIN speeches s ON s.sid = ta.sid
           WHERE s.pid = ? AND s.date BETWEEN ? AND ?
           GROUP BY ta.theme ORDER BY speechCount DESC, ta.theme`,
        )
        .all(...range) as Array<{ id: string; speechCount: number }>
    )
      .filter((row) => this.themeIds.get(row.id)?.type === "theme")
      .slice(0, 3)
      .map((row) => ({ id: row.id, label: this.themeIds.get(row.id)?.label || row.id, speechCount: Number(row.speechCount) }));
    const period: Period = { from: firstDay.slice(0, 7), to: lastDay.slice(0, 7), firstDay, lastDay, isAll: false };
    const votes = firstDay <= lastDay ? this.politicianVotes(person.pid, period, "") : null;
    return {
      id: person.id,
      name: person.name,
      party: person.party,
      from: firstDay,
      through: lastDay,
      speeches: Number(activity.speeches),
      words: Number(activity.words),
      sittings: Number(activity.sittings),
      themes,
      excerpts: activity.speeches ? this.excerpts("s.pid = ? AND s.date BETWEEN ? AND ?", range, [], 2) : [],
      votes: votes ? { cast: votes.cast, keyVotes: votes.list.slice(0, 3), deviations: votes.deviations.slice(0, 3) } : { cast: 0, keyVotes: [], deviations: [] },
    };
  }

  // A politician's public votes in the period, newest first, each compared with the
  // position of their group that day. A censure motion, a group with a tie and a
  // « non-votant » are not comparable, so never counted as a deviation.
  private votesWithGroup(pid: number, period: Period) {
    const positioned = this.db
      .prepare(
        `SELECT v.*, vp.position, vp.party AS voteParty
         FROM vote_positions vp JOIN votes v ON v.vid = vp.vid
         WHERE vp.pid = ? AND v.date BETWEEN ? AND ?
         ORDER BY v.date DESC, v.number DESC`,
      )
      .all(pid, period.firstDay, period.lastDay) as Array<VoteRow & { position: string; voteParty: string }>;
    let comparable = 0;
    let withGroup = 0;
    const entries = positioned.map((vote) => {
      const group = this.groupPosition(vote, vote.voteParty);
      const counted = vote.vote_type !== "MOC" && ["pour", "contre", "abstention"].includes(vote.position) && ["pour", "contre", "abstention"].includes(group);
      if (counted) {
        comparable += 1;
        if (group === vote.position) {
          withGroup += 1;
        }
      }
      return { vote, position: vote.position, party: vote.voteParty, groupPosition: group, deviates: counted && group !== vote.position };
    });
    return { positioned, entries, comparable, withGroup };
  }

  private politicianVotes(pid: number, period: Period, themeId: string) {
    const { positioned, entries: compared, comparable, withGroup } = this.votesWithGroup(pid, period);
    if (!positioned.length) {
      return { cast: 0, withGroup: 0, comparable: 0, list: [], deviations: [], absentKey: 0, keyVotesHeld: 0, missed: [], themeVotes: 0 };
    }
    const themeVids = themeId ? this.themeVoteIds(themeId) : null;
    const entries = compared.map(({ vote, ...rest }) => ({ ...this.voteSummary(vote), ...rest, vid: vote.vid }));
    const onTheme = themeVids ? entries.filter((entry) => themeVids.has(entry.vid)) : entries;
    const keyVotes = onTheme.filter((entry) => entry.isKey);
    const list = (themeVids ? [...keyVotes, ...onTheme.filter((entry) => !entry.isKey)] : keyVotes).slice(0, 15);

    // Key votes they missed while holding a seat (between their first and last
    // recorded vote in the period); ministers are not deputies and are skipped.
    // Not signing a censure motion is a position, not an absence.
    const first = positioned[positioned.length - 1].date;
    const last = positioned[0].date;
    const cast = new Set(positioned.map((vote) => vote.vid));
    const held = (
      this.db
        .prepare("SELECT * FROM votes WHERE is_key = 1 AND vote_type != 'MOC' AND date BETWEEN ? AND ? ORDER BY date DESC")
        .all(first, last) as VoteRow[]
    ).filter((vote) => !themeVids || themeVids.has(vote.vid));
    const missed = held.filter((vote) => !cast.has(vote.vid));

    const strip = ({ vid: _vid, ...rest }: (typeof entries)[number]) => rest;
    return {
      cast: positioned.length,
      comparable,
      withGroup,
      themeVotes: themeVids ? onTheme.length : null,
      list: list.map(strip),
      deviations: onTheme.filter((entry) => entry.deviates).slice(0, 5).map(strip),
      absentKey: missed.length,
      keyVotesHeld: held.length,
      missed: missed.slice(0, 5).map((vote) => ({ ...this.voteSummary(vote), position: "absent" })),
    };
  }

  party(partyId: string, period: Period) {
    if (!this.isValidId(partyId)) {
      return null;
    }
    return this.cached(`party:${partyId}:${period.from}:${period.to}`, () => {
      const stats = this.db
        .prepare(
          `SELECT COUNT(*) AS speeches, COALESCE(SUM(words), 0) AS words, COUNT(DISTINCT pid) AS speakers
           FROM speeches WHERE party = ? AND date BETWEEN ? AND ?`,
        )
        .get(partyId, period.firstDay, period.lastDay) as { speeches: number; words: number; speakers: number };
      const members = (this.db.prepare("SELECT COUNT(*) AS n FROM politicians WHERE party = ?").get(partyId) as { n: number }).n;
      if (!stats.speeches && !members) {
        return null;
      }
      const themes = (
        this.db
          .prepare(
            `SELECT ta.theme AS id, COUNT(*) AS speechCount
             FROM theme_attributions ta JOIN speeches s ON s.sid = ta.sid
             WHERE s.party = ? AND s.date BETWEEN ? AND ?
             GROUP BY ta.theme ORDER BY speechCount DESC`,
          )
          .all(partyId, period.firstDay, period.lastDay) as Array<{ id: string; speechCount: number }>
      ).map((row) => ({
        id: row.id,
        speechCount: Number(row.speechCount),
        share: stats.speeches ? Number(row.speechCount) / stats.speeches : 0,
      }));
      const speakers = this.db
        .prepare(
          `SELECT p.id, p.name, COUNT(*) AS speeches, COALESCE(SUM(s.words), 0) AS words
           FROM speeches s JOIN politicians p ON p.pid = s.pid
           WHERE s.party = ? AND s.date BETWEEN ? AND ?
           GROUP BY s.pid ORDER BY speeches DESC LIMIT 10`,
        )
        .all(partyId, period.firstDay, period.lastDay);

      const positions = this.db
        .prepare(
          `SELECT vp.vid, vp.position, COUNT(*) AS n FROM vote_positions vp JOIN votes v ON v.vid = vp.vid
           WHERE vp.party = ? AND v.date BETWEEN ? AND ? AND v.vote_type != 'MOC'
           GROUP BY vp.vid, vp.position`,
        )
        .all(partyId, period.firstDay, period.lastDay) as Array<{ vid: number; position: string; n: number }>;
      const votesById = this.allVotes();
      let comparable = 0;
      let withGroup = 0;
      for (const row of positions) {
        const vote = votesById.get(row.vid);
        const group = vote ? this.groupPosition(vote, partyId) : "";
        if (["pour", "contre", "abstention"].includes(group) && ["pour", "contre", "abstention"].includes(row.position)) {
          comparable += Number(row.n);
          if (group === row.position) {
            withGroup += Number(row.n);
          }
        }
      }
      const keyVotes = (
        this.db
          .prepare("SELECT * FROM votes WHERE is_key = 1 AND date BETWEEN ? AND ? ORDER BY date DESC, number DESC LIMIT 15")
          .all(period.firstDay, period.lastDay) as VoteRow[]
      ).map((vote) => ({ ...this.voteSummary(vote), groupPosition: this.groupPosition(vote, partyId) }));

      return {
        id: partyId,
        period: { from: period.from, to: period.to },
        stats: { speeches: Number(stats.speeches), words: Number(stats.words), speakers: Number(stats.speakers), members },
        cohesion: comparable ? { comparable, withGroup, share: withGroup / comparable } : null,
        themes,
        speakers,
        words: stats.speeches ? this.phrases("party", partyId, period) : { common: {}, distinctive: {} },
        keyVotes,
        stances: this.aggregateStances(this.stancesFor("s.party = ? AND s.date BETWEEN ? AND ?", [partyId, period.firstDay, period.lastDay]), (row) =>
          String(row.theme),
        ).map(({ key, ...rest }) => ({ theme: key, ...rest })),
        flavor: this.partyFlavor(partyId, period),
      };
    });
  }

  theme(themeId: string, period: Period) {
    const theme = this.themeIds.get(themeId);
    if (!theme) {
      return null;
    }
    return this.cached(`theme:${themeId}:${period.from}:${period.to}`, () => {
      const range = [themeId, period.firstDay, period.lastDay];
      const perPolitician = this.db
        .prepare(
          `SELECT s.pid, COUNT(*) AS speechCount, MIN(s.date) AS firstDate
           FROM theme_attributions ta JOIN speeches s ON s.sid = ta.sid
           WHERE ta.theme = ? AND s.date BETWEEN ? AND ?
           GROUP BY s.pid`,
        )
        .all(...range) as Array<{ pid: number; speechCount: number; firstDate: string }>;
      const perParty = this.db
        .prepare(
          `SELECT s.party, COUNT(*) AS speechCount, MIN(s.date) AS firstDate
           FROM theme_attributions ta JOIN speeches s ON s.sid = ta.sid
           WHERE ta.theme = ? AND s.date BETWEEN ? AND ?
           GROUP BY s.party`,
        )
        .all(...range) as Array<{ party: string; speechCount: number; firstDate: string }>;
      const partyTotals = new Map(
        (
          this.db
            .prepare("SELECT party, COUNT(*) AS speeches FROM speeches WHERE date BETWEEN ? AND ? GROUP BY party")
            .all(period.firstDay, period.lastDay) as Array<{ party: string; speeches: number }>
        ).map((row) => [row.party, Number(row.speeches)]),
      );
      const allSpeeches = [...partyTotals.values()].reduce((sum, value) => sum + value, 0);
      const themeSpeeches = perParty.reduce((sum, row) => sum + Number(row.speechCount), 0);
      const overallShare = allSpeeches ? themeSpeeches / allSpeeches : 0;
      const ownership = perParty
        .map((row) => {
          const total = partyTotals.get(row.party) || 0;
          const share = total ? Number(row.speechCount) / total : 0;
          return {
            party: row.party,
            speechCount: Number(row.speechCount),
            share,
            lift: overallShare ? share / overallShare : 0,
            firstDate: row.firstDate,
          };
        })
        .sort((a, b) => b.lift - a.lift);

      const activity = this.activityByPolitician(period);
      const deputies = this.deputyPids();
      const politicianScores: Record<string, { speechCount: number; share: number; firstDate: string }> = {};
      for (const row of perPolitician) {
        const info = deputies.get(row.pid);
        if (!info) {
          continue;
        }
        const total = activity.get(row.pid)?.speeches || 0;
        politicianScores[info.id] = {
          speechCount: Number(row.speechCount),
          share: total ? Number(row.speechCount) / total : 0,
          firstDate: row.firstDate,
        };
      }
      const speakers = this.db
        .prepare(
          `SELECT p.id, p.name, s.party, COUNT(*) AS speechCount
           FROM theme_attributions ta JOIN speeches s ON s.sid = ta.sid JOIN politicians p ON p.pid = s.pid
           WHERE ta.theme = ? AND s.date BETWEEN ? AND ?
           GROUP BY s.pid ORDER BY speechCount DESC LIMIT 10`,
        )
        .all(...range);

      const monthly = this.db
        .prepare(
          `SELECT s.month, s.party, COUNT(*) AS speechCount
           FROM theme_attributions ta JOIN speeches s ON s.sid = ta.sid
           WHERE ta.theme = ? AND s.date BETWEEN ? AND ?
           GROUP BY s.month, s.party`,
        )
        .all(...range) as Array<{ month: string; party: string; speechCount: number }>;
      const monthTotals = this.db
        .prepare("SELECT month, party, COUNT(*) AS speeches FROM speeches WHERE date BETWEEN ? AND ? GROUP BY month, party")
        .all(period.firstDay, period.lastDay) as Array<{ month: string; party: string; speeches: number }>;
      const totalsByKey = new Map(monthTotals.map((row) => [`${row.month}|${row.party}`, Number(row.speeches)]));
      const series: Record<string, Array<{ month: string; speechCount: number; share: number }>> = {};
      for (const row of monthly) {
        const total = totalsByKey.get(`${row.month}|${row.party}`) || 0;
        (series[row.party] ||= []).push({
          month: row.month,
          speechCount: Number(row.speechCount),
          share: total ? Number(row.speechCount) / total : 0,
        });
      }
      const months = this.meta.months.filter((month) => month >= period.from && month <= period.to);

      const themeVids = this.themeVoteIds(themeId);
      const periodVotes = (
        this.db.prepare("SELECT * FROM votes WHERE date BETWEEN ? AND ? ORDER BY date DESC, number DESC").all(period.firstDay, period.lastDay) as VoteRow[]
      ).filter((vote) => themeVids.has(vote.vid));
      const keyVotes = periodVotes.filter((vote) => vote.is_key).slice(0, 12).map((vote) => this.voteSummary(vote));

      const debates = this.db
        .prepare(
          `SELECT COUNT(DISTINCT s.debate_title) AS n FROM theme_attributions ta JOIN speeches s ON s.sid = ta.sid
           WHERE ta.theme = ? AND s.date BETWEEN ? AND ? AND ta.method = 'debate'`,
        )
        .get(...range) as { n: number };

      return {
        id: theme.id,
        label: theme.label,
        type: theme.type,
        parent: theme.parent,
        committee: theme.committee,
        period: { from: period.from, to: period.to },
        stats: {
          speeches: themeSpeeches,
          politicians: Object.keys(politicianScores).length,
          debates: Number(debates.n || 0),
          shareOfAll: overallShare,
          votes: periodVotes.length,
          firstDate: perParty.reduce((min, row) => (!min || row.firstDate < min ? row.firstDate : min), ""),
        },
        ownership,
        politicianScores,
        speakers,
        months,
        series,
        keyVotes,
        excerpts: this.excerpts("s.date BETWEEN ? AND ?", [period.firstDay, period.lastDay], [themeId], EXCERPT_LIMIT, true),
        stances: this.aggregateStances(this.stancesFor("st.theme = ? AND s.date BETWEEN ? AND ?", range), (row) => String(row.party)).map(
          ({ key, ...rest }) => ({ party: key, ...rest }),
        ),
      };
    });
  }

  assembly(period: Period) {
    return this.cached(`assembly:${period.from}:${period.to}`, () => {
      const activity = this.activityByPolitician(period);
      const deputies = this.deputyPids();
      const chamber: Record<string, [number, number]> = {};
      for (const [pid, info] of deputies) {
        const row = activity.get(pid);
        chamber[info.id] = [row?.speeches || 0, row?.words || 0];
      }
      const parties = (
        this.db
          .prepare(
            `SELECT party, COUNT(*) AS speeches, COALESCE(SUM(words), 0) AS words, COUNT(DISTINCT pid) AS speakers
             FROM speeches WHERE date BETWEEN ? AND ? GROUP BY party ORDER BY words DESC`,
          )
          .all(period.firstDay, period.lastDay) as Array<{ party: string; speeches: number; words: number; speakers: number }>
      ).map((row) => ({ ...row, speeches: Number(row.speeches), words: Number(row.words), speakers: Number(row.speakers) }));
      const totals = parties.reduce(
        (sum, row) => ({ speeches: sum.speeches + row.speeches, words: sum.words + row.words }),
        { speeches: 0, words: 0 },
      );
      const sittings = (
        this.db.prepare("SELECT COUNT(DISTINCT session_uid) AS n FROM speeches WHERE date BETWEEN ? AND ?").get(period.firstDay, period.lastDay) as {
          n: number;
        }
      ).n;
      const themes = (
        this.db
          .prepare(
            `SELECT ta.theme AS id, COUNT(*) AS speechCount, COUNT(DISTINCT s.pid) AS politicianCount
             FROM theme_attributions ta JOIN speeches s ON s.sid = ta.sid
             WHERE s.date BETWEEN ? AND ?
             GROUP BY ta.theme ORDER BY speechCount DESC`,
          )
          .all(period.firstDay, period.lastDay) as Array<{ id: string; speechCount: number; politicianCount: number }>
      ).map((row) => ({ id: row.id, speechCount: Number(row.speechCount), politicianCount: Number(row.politicianCount) }));
      const common: PhrasesBySize = {};
      for (const n of NGRAM_SIZES) {
        common[String(n)] = this.commonGlobal(n, period);
      }
      const votes = this.db
        .prepare("SELECT COUNT(*) AS n, SUM(is_key) AS keyVotes FROM votes WHERE date BETWEEN ? AND ?")
        .get(period.firstDay, period.lastDay) as { n: number; keyVotes: number | null };
      return {
        period: { from: period.from, to: period.to },
        totals: { ...totals, sittings: Number(sittings), votes: Number(votes.n), keyVotes: Number(votes.keyVotes || 0) },
        chamber,
        parties,
        themes,
        words: { common },
        rising: this.rising(period),
        palmares: this.palmares(period),
      };
    });
  }

  // « Palmarès de l'hémicycle »: the deputies ranked by the chamber() counts
  // (present in RANK_MIN_SITTINGS sittings, as deputies), and the groups by
  // the applause they give.
  private palmares(period: Period) {
    if (!this.hasFlavor) {
      return null;
    }
    const chamber = this.chamber(period);
    const deputies = this.deputyPids();
    type Field = "interruptions" | "applause" | "ownApplause" | "protests";
    const ranked = [...chamber.ranked].flatMap((pid) => {
      const row = chamber.people.get(pid);
      return row ? [{ pid, row }] : [];
    });
    const contenders = (field: Field, pool = ranked) => pool.map(({ pid, row }) => ({ pid, sittings: row.sittings, count: row[field] }));
    const show = (leader: Leader) => {
      const info = deputies.get(leader.pid);
      return {
        id: info?.id || "",
        name: info?.name || "",
        party: info?.party || "",
        count: leader.count,
        sittings: leader.sittings,
        perSitting: leader.perSitting,
      };
    };
    const named = (list: Leaders) => ({ perSitting: list.perSitting.map(show), total: list.total.map(show) });
    let crossCamp = null;
    let ownCamp = null;
    let givers = null;
    if (this.hasApplause) {
      crossCamp = CAMP_ORDER.map((camp) => ({
        camp,
        ...named(leaders(contenders("applause", ranked.filter(({ pid }) => CAMPS[deputies.get(pid)?.party || ""] === camp)), CAMP_LEADERS)),
      }));
      ownCamp = named(leaders(contenders("ownApplause")));
      const cells = this.db
        .prepare(
          `SELECT groups, party, COUNT(*) AS n FROM reactions
           WHERE ${APPLAUSE} AND groups != '' AND ${AS_DEPUTY} AND date BETWEEN ? AND ?
           GROUP BY groups, party`,
        )
        .all(period.firstDay, period.lastDay) as ApplauseCell[];
      givers = applauseGivers(cells.map((cell) => ({ groups: String(cell.groups), party: String(cell.party), n: Number(cell.n) })));
    }
    return {
      deputies: chamber.ranked.size,
      minSittings: RANK_MIN_SITTINGS,
      interruptions: named(leaders(contenders("interruptions"))),
      crossCamp,
      ownCamp,
      protests: this.hasProtests ? named(leaders(contenders("protests"))) : null,
      givers,
    };
  }

  // What one figure of the palmarès or of a deputy page counts, newest first:
  // the same rows as chamber(), COUNTED_PAGE_SIZE at a time. Null when the
  // deputy is unknown or the database lacks that list; page 0 past the end.
  countedOccurrences(list: CountedList, id: string, period: Period, page: number) {
    const available = list === "interruptions" ? this.hasFlavor : list === "protestations" ? this.hasProtests : this.hasApplause;
    if (!available || !this.isValidId(id)) {
      return null;
    }
    const person = this.db.prepare("SELECT pid, name FROM politicians WHERE id = ?").get(id) as { pid: number; name: string } | undefined;
    if (!person) {
      return null;
    }
    const { table, where } = COUNTED_LISTS[list];
    const filter = `FROM ${table} WHERE ${where} AND pid = ? AND ${AS_DEPUTY} AND date BETWEEN ? AND ?`;
    const params = [person.pid, period.firstDay, period.lastDay];
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n ${filter}`).get(...params) as { n: number }).n);
    const pages = Math.max(1, Math.ceil(total / COUNTED_PAGE_SIZE));
    if (page < 1 || page > pages) {
      return { outOfRange: true as const };
    }
    const key = table === "interruptions" ? "iid" : "rid";
    const detail = table === "interruptions" ? "''" : "detail";
    const rows = this.db
      .prepare(
        `SELECT date, quote, ${detail} AS detail, debate_title AS debate, session_uid AS sessionUid, ${this.anchorOf(table)} AS anchor
         ${filter} ORDER BY date DESC, ${key} DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, COUNTED_PAGE_SIZE, (page - 1) * COUNTED_PAGE_SIZE) as Array<{
      date: string;
      quote: string;
      detail: string;
      debate: string;
      sessionUid: string;
      anchor: string;
    }>;
    return {
      list,
      id,
      name: person.name,
      period: { from: period.from, to: period.to },
      total,
      page,
      pages,
      items: rows.map((row) => ({
        date: row.date,
        quote: row.quote,
        detail: row.detail,
        debate: row.debate,
        url: reportUrl(row.sessionUid, row.anchor),
      })),
    };
  }

  // -- interruptions, applause, wording, rising words -----------------------

  private emptyStyle(): StyleCounts {
    return { words: 0, negation: 0, obligation: 0, possibility: 0, je: 0, nous: 0, vous: 0 };
  }

  private styleSums(table: "person_style_month" | "party_style_month" | "global_style_month", where: string, params: SQLInputValue[]): StyleCounts {
    if (!this.hasFlavor) {
      return this.emptyStyle();
    }
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(words), 0) AS words, COALESCE(SUM(negation), 0) AS negation,
                COALESCE(SUM(obligation), 0) AS obligation, COALESCE(SUM(possibility), 0) AS possibility,
                COALESCE(SUM(je), 0) AS je, COALESCE(SUM(nous), 0) AS nous, COALESCE(SUM(vous), 0) AS vous
         FROM ${table} WHERE ${where}`,
      )
      .get(...params) as StyleCounts;
    return this.styleOf(row);
  }

  private styleOf(row: StyleCounts): StyleCounts {
    return {
      words: Number(row.words),
      negation: Number(row.negation),
      obligation: Number(row.obligation),
      possibility: Number(row.possibility),
      je: Number(row.je),
      nous: Number(row.nous),
      vous: Number(row.vous),
    };
  }

  private wordingView(style: StyleCounts, chamber: StyleCounts, subject: WordingSubject, pools: Record<WordingKey, number[]> | null) {
    return {
      words: style.words,
      sentence: wordingSentence(style, chamber, subject),
      standouts: wordingStandouts(style, chamber, pools),
    };
  }

  // Every deputy and group over the period, so that one can be placed among
  // the others. Deputies are ranked once present in RANK_MIN_SITTINGS sittings
  // (a sitting where they spoke or interrupted: attendance itself is not public).
  private chamber(period: Period): Chamber {
    return this.cached(`chamber:${period.from}:${period.to}`, () => {
      const days = [period.firstDay, period.lastDay];
      const deputies = new Set(
        (this.db.prepare("SELECT pid, party FROM politicians").all() as Array<{ pid: number; party: string }>)
          .filter((row) => !NON_DEPUTY_PARTIES.has(row.party))
          .map((row) => Number(row.pid)),
      );
      const people = new Map<number, ChamberEntry>();
      const entry = (pid: number) => {
        let found = people.get(pid);
        if (!found) {
          found = { sittings: 0, interruptions: 0, applause: 0, ownApplause: 0, protests: 0, style: this.emptyStyle() };
          people.set(pid, found);
        }
        return found;
      };
      const counts = (sql: string, params: SQLInputValue[]) => this.db.prepare(sql).all(...params) as Array<{ key: number | string; n: number }>;
      for (const row of counts(
        `SELECT pid AS key, COUNT(DISTINCT session_uid) AS n FROM (
           SELECT pid, session_uid FROM speeches WHERE ${AS_DEPUTY} AND date BETWEEN ? AND ?
           UNION ALL
           SELECT pid, session_uid FROM interruptions WHERE pid IS NOT NULL AND ${AS_DEPUTY} AND date BETWEEN ? AND ?
         ) GROUP BY pid`,
        [...days, ...days],
      )) {
        entry(Number(row.key)).sittings = Number(row.n);
      }
      for (const row of counts(
        `SELECT pid AS key, COUNT(*) AS n FROM interruptions WHERE ${COUNTED_LISTS.interruptions.where} AND ${AS_DEPUTY} AND date BETWEEN ? AND ? GROUP BY pid`,
        days,
      )) {
        entry(Number(row.key)).interruptions = Number(row.n);
      }
      if (this.hasApplause) {
        // The same filters as the lists of occurrences (countedOccurrences).
        const reactionCounts = (list: CountedList) =>
          counts(
            `SELECT pid AS key, COUNT(*) AS n FROM reactions WHERE ${COUNTED_LISTS[list].where} AND ${AS_DEPUTY} AND date BETWEEN ? AND ? GROUP BY pid`,
            days,
          );
        for (const row of reactionCounts("applaudissements")) {
          entry(Number(row.key)).applause = Number(row.n);
        }
        // Applause from named groups, all of the speaker's camp.
        for (const row of reactionCounts("applaudissements-camp")) {
          entry(Number(row.key)).ownApplause = Number(row.n);
        }
        for (const row of reactionCounts("protestations")) {
          entry(Number(row.key)).protests = Number(row.n);
        }
      }
      const styles = this.db
        .prepare(
          `SELECT pid, SUM(words) AS words, SUM(negation) AS negation, SUM(obligation) AS obligation, SUM(possibility) AS possibility,
                  SUM(je) AS je, SUM(nous) AS nous, SUM(vous) AS vous
           FROM person_style_month WHERE month BETWEEN ? AND ? GROUP BY pid`,
        )
        .all(period.from, period.to) as Array<StyleCounts & { pid: number }>;
      for (const row of styles) {
        entry(Number(row.pid)).style = this.styleOf(row);
      }

      const ranked = new Set<number>();
      const interruptionRates: number[] = [];
      const applauseRates: number[] = [];
      const wordingPools = Object.fromEntries(WORDING_KEYS.map((key) => [key, [] as number[]])) as Record<WordingKey, number[]>;
      for (const [pid, row] of people) {
        if (!deputies.has(pid)) {
          continue;
        }
        if (row.sittings >= RANK_MIN_SITTINGS) {
          ranked.add(pid);
          interruptionRates.push(row.interruptions / row.sittings);
          applauseRates.push(row.applause / row.sittings);
        }
        if (row.style.words >= WORDING_MIN_WORDS) {
          for (const key of WORDING_KEYS) {
            wordingPools[key].push(perThousand(row.style[key], row.style.words));
          }
        }
      }

      const groups = new Map<string, GroupEntry>();
      const group = (party: string) => {
        let found = groups.get(party);
        if (!found) {
          found = { members: 0, interruptions: 0, applause: 0 };
          groups.set(party, found);
        }
        return found;
      };
      for (const row of counts(
        `SELECT party AS key, COUNT(DISTINCT pid) AS n FROM (
           SELECT party, pid FROM speeches WHERE date BETWEEN ? AND ?
           UNION
           SELECT party, pid FROM interruptions WHERE pid IS NOT NULL AND date BETWEEN ? AND ?
         ) GROUP BY party`,
        [...days, ...days],
      )) {
        group(String(row.key)).members = Number(row.n);
      }
      for (const row of counts("SELECT party AS key, COUNT(*) AS n FROM interruptions WHERE date BETWEEN ? AND ? GROUP BY party", days)) {
        group(String(row.key)).interruptions = Number(row.n);
      }
      if (this.hasApplause) {
        for (const row of counts(`SELECT party AS key, COUNT(*) AS n FROM reactions WHERE ${APPLAUSE} AND other_camps >= 1 AND date BETWEEN ? AND ? GROUP BY party`, days)) {
          group(String(row.key)).applause = Number(row.n);
        }
      }
      for (const party of [...groups.keys()]) {
        if (!party || NON_DEPUTY_PARTIES.has(party) || !groups.get(party)?.members) {
          groups.delete(party);
        }
      }
      return { people, ranked, interruptionRates, applauseRates, wordingPools, groups };
    });
  }

  private personRate(chamber: Chamber, pid: number, count: number, pool: number[]) {
    const sittings = chamber.people.get(pid)?.sittings || 0;
    const perSitting = sittings ? count / sittings : null;
    return {
      count,
      sittings,
      perSitting,
      median: median(pool),
      rank: perSitting !== null && chamber.ranked.has(pid) ? rankAmong(perSitting, pool) : null,
    };
  }

  private groupRate(chamber: Chamber, party: string, field: "interruptions" | "applause") {
    const own = chamber.groups.get(party);
    const count = own ? own[field] : 0;
    const share = own ? perMember(count, own.members) : null;
    // Non-inscrits are not a group: they are not ranked among the groups.
    const pool = [...chamber.groups].filter(([code]) => code !== NON_INSCRITS).map(([, row]) => row[field] / row.members);
    return {
      count,
      perMember: share,
      rank: share !== null && party !== NON_INSCRITS ? rankAmong(share, pool) : null,
    };
  }

  private favoriteLines(where: string, params: SQLInputValue[], restWhere: string, restParams: SQLInputValue[]) {
    const rows = this.db
      .prepare(
        `SELECT norm, quote, date, session_uid AS sessionUid, ${this.anchorOf("interruptions")} AS anchor, debate_title AS debate
         FROM interruptions WHERE keep = 1 AND ${where}`,
      )
      .all(...params) as Array<{ norm: string; quote: string; date: string; sessionUid: string; anchor: string; debate: string }>;
    const grouped = new Map<string, CountedLine & { anchor: string; sessions: Set<string> }>();
    for (const row of rows) {
      const current = grouped.get(row.norm);
      if (!current) {
        grouped.set(row.norm, {
          norm: row.norm,
          quote: row.quote,
          count: 1,
          sittings: 0,
          rest: 0,
          date: row.date,
          sessionUid: row.sessionUid,
          anchor: row.anchor,
          debate: row.debate,
          sessions: new Set([row.sessionUid]),
        });
        continue;
      }
      current.count += 1;
      current.sessions.add(row.sessionUid);
      if (row.date >= current.date) {
        current.date = row.date;
        current.quote = row.quote;
        current.sessionUid = row.sessionUid;
        current.anchor = row.anchor;
        current.debate = row.debate;
      }
    }
    if (!rows.length) {
      return [];
    }
    // Only the lines they said themselves: the whole chamber has some 50,000 distinct ones,
    // too many objects to build for each page.
    const restRows = this.db
      .prepare(
        `SELECT norm, COUNT(*) AS n FROM interruptions WHERE keep = 1 AND ${restWhere}
          AND norm IN (SELECT norm FROM interruptions WHERE keep = 1 AND ${where}) GROUP BY norm`,
      )
      .all(...restParams, ...params) as Array<{ norm: string; n: number }>;
    const rest = new Map(restRows.map((row) => [row.norm, Number(row.n)]));
    const restTotal = Number(
      (this.db.prepare(`SELECT COUNT(*) AS n FROM interruptions WHERE keep = 1 AND ${restWhere}`).get(...restParams) as { n: number }).n,
    );
    const lines = [...grouped.values()].map((line) => ({ ...line, sittings: line.sessions.size, rest: rest.get(line.norm) || 0 }));
    const ownTotal = lines.reduce((sum, line) => sum + line.count, 0);
    return selectFavorites(lines, ownTotal, restTotal).map((line) => ({
      quote: line.quote,
      count: line.count,
      sittings: line.sittings,
      rest: line.rest,
      date: line.date,
      debate: line.debate,
      url: reportUrl(line.sessionUid, line.anchor),
    }));
  }

  // Applauded sentences, the applause coming from the most camps first.
  private applauseMoments(where: string, params: SQLInputValue[], period: Period, withNames: boolean) {
    if (!this.hasApplause) {
      return [];
    }
    const rows = this.db
      .prepare(
        `SELECT r.quote, r.norm, r.detail, r.date, r.session_uid AS sessionUid, ${this.anchorOf("reactions", "r")} AS anchor,
                r.debate_title AS debate, p.id, p.name
         FROM reactions r JOIN politicians p ON p.pid = r.pid
         WHERE r.kind = 'applaudissement' AND r.other_camps >= 1 AND ${where} AND r.date BETWEEN ? AND ?
         ORDER BY r.other_camps DESC, r.date DESC
         LIMIT 60`,
      )
      .all(...params, period.firstDay, period.lastDay) as Array<{
      quote: string;
      norm: string;
      detail: string;
      date: string;
      sessionUid: string;
      anchor: string;
      debate: string;
      id: string;
      name: string;
    }>;
    return selectMoments(rows).map((row) => ({
      quote: row.quote,
      detail: row.detail,
      date: row.date,
      debate: row.debate,
      url: reportUrl(row.sessionUid, row.anchor),
      ...(withNames ? { id: row.id, name: row.name } : {}),
    }));
  }

  private namedPeople(pid: number, period: Period) {
    const rows = this.db
      .prepare(
        `SELECT p.pid AS target, p.id AS id, p.name AS name, COUNT(*) AS count, COUNT(DISTINCT m.session_uid) AS sittings
         FROM mentions m JOIN politicians p ON p.pid = m.target_pid
         WHERE m.pid = ? AND m.date BETWEEN ? AND ?
         GROUP BY m.target_pid
         HAVING count >= ? AND sittings >= ?
         ORDER BY count DESC, name
         LIMIT 5`,
      )
      .all(pid, period.firstDay, period.lastDay, MENTION_MIN_COUNT, MENTION_MIN_SITTINGS) as Array<{
      target: number;
      id: string;
      name: string;
      count: number;
      sittings: number;
    }>;
    const quoteOf = this.db.prepare(
      `SELECT quote, date, session_uid AS sessionUid, ${this.anchorOf("mentions")} AS anchor FROM mentions
       WHERE pid = ? AND target_pid = ? AND date BETWEEN ? AND ? ORDER BY date DESC LIMIT 1`,
    );
    return rows.map((row) => {
      const sample = quoteOf.get(pid, row.target, period.firstDay, period.lastDay) as
        | { quote: string; date: string; sessionUid: string; anchor: string }
        | undefined;
      return {
        id: row.id,
        name: row.name,
        count: Number(row.count),
        sittings: Number(row.sittings),
        quote: sample?.quote || "",
        date: sample?.date || "",
        url: reportUrl(sample?.sessionUid || "", sample?.anchor || ""),
      };
    });
  }

  private personFlavor(pid: number, period: Period, subject: WordingSubject) {
    if (!this.hasFlavor) {
      return null;
    }
    const chamber = this.chamber(period);
    const own = chamber.people.get(pid);
    const days = [period.firstDay, period.lastDay];
    return {
      interruptions: {
        ...this.personRate(chamber, pid, own?.interruptions || 0, chamber.interruptionRates),
        favorites: this.favoriteLines("pid = ? AND date BETWEEN ? AND ?", [pid, ...days], "IFNULL(pid, -1) != ? AND date BETWEEN ? AND ?", [pid, ...days]),
      },
      applause: this.hasApplause
        ? {
            ...this.personRate(chamber, pid, own?.applause || 0, chamber.applauseRates),
            moments: this.applauseMoments("r.pid = ?", [pid], period, false),
          }
        : null,
      wording: this.wordingView(
        own?.style || this.emptyStyle(),
        this.styleSums("global_style_month", "month BETWEEN ? AND ?", [period.from, period.to]),
        subject,
        chamber.wordingPools,
      ),
      named: this.namedPeople(pid, period),
    };
  }

  private partyFlavor(party: string, period: Period) {
    if (!this.hasFlavor) {
      return null;
    }
    const chamber = this.chamber(period);
    const days = [period.firstDay, period.lastDay];
    return {
      interruptions: {
        ...this.groupRate(chamber, party, "interruptions"),
        favorites: this.favoriteLines("party = ? AND date BETWEEN ? AND ?", [party, ...days], "party != ? AND date BETWEEN ? AND ?", [party, ...days]),
      },
      applause: this.hasApplause
        ? {
            ...this.groupRate(chamber, party, "applause"),
            moments: this.applauseMoments("r.party = ?", [party], period, true),
          }
        : null,
      wording: this.wordingView(
        this.styleSums("party_style_month", "party = ? AND month BETWEEN ? AND ?", [party, period.from, period.to]),
        this.styleSums("global_style_month", "month BETWEEN ? AND ?", [period.from, period.to]),
        "groupe",
        null,
      ),
    };
  }

  private rising(period: Period) {
    const firstMonth = (this.meta.firstDate || period.from).slice(0, 7);
    const window = previousWindow(period.from, period.to, firstMonth);
    if (!window) {
      return { available: false, previous: null, phrases: [] as Array<{ ngram: string; now: number; previous: number; lift: number }> };
    }
    const totalOf = (from: string, to: string) =>
      Number(
        (this.db.prepare("SELECT COALESCE(SUM(total), 0) AS n FROM global_totals WHERE n = 2 AND month BETWEEN ? AND ?").get(from, to) as { n: number }).n,
      );
    const rows = this.db
      .prepare(
        `SELECT ng.text AS ngram,
                SUM(CASE WHEN g.month BETWEEN ? AND ? THEN g.count ELSE 0 END) AS now,
                SUM(CASE WHEN g.month BETWEEN ? AND ? THEN g.count ELSE 0 END) AS previous
         FROM ngrams ng JOIN global_ngram_month g ON g.gid = ng.gid
         WHERE ng.n = 2 AND g.month BETWEEN ? AND ?
         GROUP BY ng.gid
         HAVING now >= ?`,
      )
      .all(period.from, period.to, window.from, window.to, window.from, period.to, MIN_RISE_COUNT) as Array<{ ngram: string; now: number; previous: number }>;
    return {
      available: true,
      previous: window,
      phrases: risingPhrases(
        rows.map((row) => ({ ngram: row.ngram, now: Number(row.now), previous: Number(row.previous) })),
        totalOf(period.from, period.to),
        totalOf(window.from, window.to),
      ),
    };
  }
}

let shared: { path: string; mtimeMs: number; gates: string; analytics: Analytics } | null = null;

// Reopens the database when build_analytics_db.py replaces the file.
export function openAnalytics(path: string): Analytics | null {
  if (!existsSync(path)) {
    return null;
  }
  const mtimeMs = statSync(path).mtimeMs;
  // The publication switches are read at each call, so that a changed environment (a test) gets a fresh instance.
  const gates = `${courtRecommendationsPublished()}:${courtCitationsPublished()}`;
  if (shared && shared.path === path && shared.mtimeMs === mtimeMs && shared.gates === gates) {
    return shared.analytics;
  }
  shared?.analytics.close();
  shared = { path, mtimeMs, gates, analytics: new Analytics(path) };
  return shared.analytics;
}
