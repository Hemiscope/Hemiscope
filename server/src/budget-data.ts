import type { DatabaseSync, SQLInputValue } from "node:sqlite";

// Data views of the budget pages: what each mission of the general budget is given, the objectives it
// sets itself, the Cour des comptes' notes, the amendments filed on it, and where the Cour is cited.
// Everything here is read, counted and quoted: no score, no ranking.

export const AMENDMENT_URL = "https://www.assemblee-nationale.fr/dyn/17/amendements/";
// Mission pages count the amendments of the budget's état B (credits by mission) only: the other
// divisions (état G, état D, articles) keep their mission in the database but are not shown here.
const ETAT_B = "(article LIKE 'ÉTAT B%' OR article LIKE 'ETAT B%')";
const DEFAULT_LIMIT = 20;
// A mission page shows at most this many amendments per budget (the most recent); counts stay complete.
export const AMENDMENTS_SHOWN = 50;
const STAGE_ORDER: Record<string, number> = { plf: 0, lfi: 1, executed: 2 };
const INDICATOR_STATUSES = ["reached", "improved", "not_improved", "missing"] as const;

// Precision gate (ruling R9): the recommendations of a note are cited only once the method page
// publishes a measured precision of at least 85 % for their extraction. Off by default; set
// COURT_RECOMMENDATIONS_PUBLISHED=1 once that page says so.
export function courtRecommendationsPublished(env: Record<string, string | undefined> = process.env): boolean {
  return env.COURT_RECOMMENDATIONS_PUBLISHED === "1";
}

// Same gate for the sentences of the debates and the amendment summaries that name the Cour (ruling R16):
// a rule picks them, so they are shown on text and deputy pages only once the method page publishes a
// measured precision of at least 85 %. Off by default; set COURT_CITATIONS_PUBLISHED=1 once it does.
// The mission of an amendment is not gated: it is the Assemblée's own declared field (missionVisee).
export function courtCitationsPublished(env: Record<string, string | undefined> = process.env): boolean {
  return env.COURT_CITATIONS_PUBLISHED === "1";
}

// Single source of truth for "this text names the Cour des comptes": court_citations.py (COUR_RE, CRTC_RE and
// AMENDMENT_SQL_PREFILTER). The three below are a faithful port, to keep in step with that file: the SQL
// prefilter keeps a superset of the amendments and mentionsCourt applies the exact rule.
const E = "[eéèêë]";
const OVERSEAS_PLACE = `\\s+de\\s+(?:la\\s+)?(?:polyn${E}sie|nouvelle[\\s-]+cal${E}donie)(?![\\p{L}\\p{N}_])`;
const START = "(?<![\\p{L}\\p{N}_])";
const END = "(?![\\p{L}\\p{N}_])";
const COUR_RE = new RegExp(
  `${START}cour\\s+des\\s+comptes${END}(?!\\s+europ${E}enne|\\s+de\\s+l['’]\\s*(?:union|ue)${END}|${OVERSEAS_PLACE})`,
  "iu",
);
const CRTC_RE = new RegExp(
  `${START}chambres?\\s+(?:r${E}gionales?|territoriales?)(?:\\s+et\\s+(?:r${E}gionales?|territoriales?))?\\s+des\\s+comptes${END}` +
    `|${START}CRTC${END}` +
    `|${START}cour\\s+des\\s+comptes${OVERSEAS_PLACE}`,
  "iu",
);
const AMENDMENT_SQL_PREFILTER =
  "(summary LIKE '%cour%des%comptes%' OR summary LIKE '%chambre%des%comptes%' OR summary LIKE '%CRTC%')";

export function mentionsCourt(text: string): boolean {
  return COUR_RE.test(text) || CRTC_RE.test(text);
}

export type MissionPage = {
  slug: string;
  code: string;
  label: string;
  indexable: boolean;
  purpose: { text: string; year: number } | null;
  charges: Array<{ year: number; amount: number }>;
  credits: Array<{ year: number; stage: "plf" | "lfi" | "executed"; ae: number; cp: number; sourceUrl: string }>;
  indicators: Array<{
    year: number;
    counts: Record<"reached" | "improved" | "not_improved" | "missing", number>;
    items: Array<{
      programme: string;
      objective: string;
      indicator: string;
      subIndicator: string;
      unit: string;
      target: number | null;
      // null with an official status: the administration published no figure (shown as "résultat non chiffré").
      actual: number | null;
      status: string;
    }>;
  }>;
  notes: Array<{
    title: string;
    kind: string;
    exercise: number;
    // The date printed on the Cour's publication page, not the date the note was written.
    publishedOn: string;
    pdfUrl: string;
    // Word for word as the Cour prints them; empty while COURT_RECOMMENDATIONS_PUBLISHED is off.
    recommendations: Array<{ number: number; text: string; page: number; status: string | null; addressee: string | null }>;
  }>;
  budgets: Array<{
    dossierUid: string;
    title: string;
    year: number;
    // The Assemblée's page of the dossier, where every amendment can be read.
    dossierUrl: string;
    // Counts of every filing, by group: what is shown is capped, these are not.
    byGroup: Array<{ party: string; filed: number; adopted: number }>;
    // Distinct amendments not shown: only the AMENDMENTS_SHOWN most recent are.
    hidden: number;
    amendments: Array<{
      uid: string;
      number: string;
      authors: Array<{ name: string; party: string }>;
      summary: string;
      status: string;
      creditsMoved: number;
      // Payment credits taken from (negative) or given to (positive) each programme, largest first.
      moves: Array<{ label: string; cp: number }>;
      url: string;
    }>;
  }>;
};

// A report of the Cour des comptes on the State budget as a whole (court_notes rows without a mission):
// its title, date and links only, never text extracted from it, so no precision gate applies.
export type CourtReport = { title: string; kind: string; exercise: number; publishedOn: string; pageUrl: string; pdfUrl: string };
// The reports shown on /budget, one of each kind (court_notes.py KINDS, the mission notes excepted).
const COURT_REPORT_KINDS = ["budget_etat", "certification", "finances_publiques"];

export type CourtMention = { date: string; author: string; party: string; quote: string; body: "cour" | "crtc"; url: string };

export type BudgetShares = {
  year: number;
  stage: "plf" | "lfi";
  totalCp: number;
  sourceUrl: string;
  items: Array<{ slug: string; label: string; plain: string; cp: number; per1000: number }>;
};

// Public money as a whole (Insee national accounts, public_finance.py): for one year, where it comes from and
// where it goes, for every public body together. per1000 values are shares of 1,000 euros of spending, whole
// euros by the largest remainder method so each list adds up to exactly 1,000.
export type PublicMoney = {
  year: number;
  spending: number;
  // Total revenue of the year (Insee's own total; the five kinds add up to it).
  received: number;
  spendingUrl: string;
  revenueUrl: string;
  // taxes, contributions, sales, property, transfers, borrowing: the six add up to the spending.
  revenue: Array<{ kind: string; amount: number; per1000: number }>;
  taxes: Array<{ label: string; amount: number }>;
  // COFOG functions, largest first; groups in code order; sectors: who spends it (central, local, social_security).
  functions: Array<{
    code: string;
    label: string;
    amount: number;
    per1000: number;
    groups: Array<{ code: string; label: string; amount: number }>;
    sectors: Array<{ sector: string; amount: number }>;
  }>;
};

// Whole shares of 1,000 that add up to exactly 1,000 (largest remainder; ties: list order). Integer math:
// amounts in euros times 1,000 stay below 2^53 for sums up to about 9,000 billion euros.
export function per1000Of(amounts: number[]): number[] {
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  if (total <= 0) return amounts.map(() => 0);
  const shares = amounts.map((amount) => Math.floor((amount * 1000) / total));
  let missing = 1000 - shares.reduce((sum, value) => sum + value, 0);
  const byRemainder = amounts
    .map((amount, index) => ({ index, remainder: (amount * 1000) % total }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder) {
    if (missing <= 0) break;
    shares[index] += 1;
    missing -= 1;
  }
  return shares;
}

const REVENUE_ORDER = ["taxes", "contributions", "sales", "property", "transfers", "borrowing"];
const SECTOR_ORDER = ["central", "local", "social_security"];

type MissionRow = { code: string; label: string; slug: string; purpose: string; purposeYear: number; plain: string; generalBudget: number };
type AmendmentRow = {
  aid: number;
  uid: string;
  number: string;
  dossierUid: string;
  authorKind: string;
  pid: number | null;
  party: string;
  status: string;
  filedOn: string;
  summary: string;
  creditsMoved: number;
  name: string | null;
};

// Lower case, accents removed: the order of the finance bill's list.
function foldLabel(label: string): string {
  return label.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

// The amendments table holds no author name: a deputy who never spoke has no politicians row.
function authorLabel(kind: string): string {
  return kind === "government" ? "Gouvernement" : kind === "committee" ? "Commission" : "Député·e";
}

export class BudgetData {
  private readonly db: DatabaseSync;
  private readonly reportUrl: (sessionUid: string, anchor?: string) => string;
  // SQL for the speech's report anchor ("''" on a database built before it).
  private readonly speechAnchor: string;
  private readonly recommendationsPublished: boolean;
  private readonly citationsPublished: boolean;
  // Databases from an older release lack these tables or columns: the views are then empty.
  private readonly hasMissions: boolean;
  private readonly hasCredits: boolean;
  private readonly hasIndicators: boolean;
  private readonly hasNotes: boolean;
  private readonly hasRecommendations: boolean;
  private readonly hasCitations: boolean;
  private readonly hasMissionSlug: boolean;
  private readonly hasDossiers: boolean;
  private readonly hasSpeechDossiers: boolean;
  private readonly hasMoves: boolean;
  private readonly hasPublic: boolean;

  constructor(
    db: DatabaseSync,
    reportUrl: (sessionUid: string, anchor?: string) => string,
    speechAnchor: string,
    gates: { recommendationsPublished: boolean; citationsPublished: boolean },
  ) {
    this.db = db;
    this.reportUrl = reportUrl;
    this.speechAnchor = speechAnchor;
    this.recommendationsPublished = gates.recommendationsPublished;
    this.citationsPublished = gates.citationsPublished;
    const tables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((row) => row.name),
    );
    this.hasMissions = tables.has("missions");
    this.hasCredits = this.hasMissions && tables.has("mission_credits");
    this.hasIndicators = this.hasMissions && tables.has("mission_indicators");
    this.hasNotes = tables.has("court_notes");
    this.hasRecommendations = this.hasNotes && tables.has("court_recommendations");
    this.hasCitations = tables.has("court_citations");
    this.hasDossiers = tables.has("dossiers");
    this.hasSpeechDossiers = tables.has("speech_dossiers");
    this.hasMoves = tables.has("amendment_programmes");
    this.hasPublic = tables.has("public_spending") && tables.has("public_revenue") && tables.has("public_taxes");
    this.hasMissionSlug =
      tables.has("amendments") &&
      (db.prepare("PRAGMA table_info(amendments)").all() as Array<{ name: string }>).some((column) => column.name === "mission_slug");
  }

  private rows<T>(sql: string, ...params: SQLInputValue[]): T[] {
    // Plain objects: node:sqlite rows have a null prototype.
    return (this.db.prepare(sql).all(...params) as T[]).map((row) => ({ ...row }));
  }

  // -- shares ---------------------------------------------------------------

  // The general budget's payment credits of the latest year: the voted ones (lfi) if the year has them,
  // else the Government's proposal (plf). Special accounts and annexed budgets are not part of it.
  // per1000 is the share of 1,000 euros, in whole euros by the largest remainder method so the items add
  // up to exactly 1,000. Items run from the largest to the smallest credit (ties: mission code).
  budgetShares(): BudgetShares | null {
    if (!this.hasCredits) {
      return null;
    }
    const latest = this.rows<{ year: number }>(
      `SELECT MAX(c.year) AS year FROM mission_credits c JOIN missions m ON m.code = c.code
       WHERE m.general_budget = 1 AND c.stage IN ('plf', 'lfi')`,
    )[0];
    if (!latest?.year) {
      return null;
    }
    const voted = this.rows<{ n: number }>(
      `SELECT COUNT(*) AS n FROM mission_credits c JOIN missions m ON m.code = c.code
       WHERE m.general_budget = 1 AND c.year = ? AND c.stage = 'lfi'`,
      latest.year,
    )[0].n;
    const stage = voted > 0 ? "lfi" : "plf";
    const rows = this.rows<{ code: string; slug: string; label: string; plain: string; cp: number; sourceUrl: string }>(
      `SELECT m.code, m.slug, m.label, m.plain, c.cp, c.source_url AS sourceUrl
       FROM mission_credits c JOIN missions m ON m.code = c.code
       WHERE m.general_budget = 1 AND c.year = ? AND c.stage = ? AND c.cp > 0
       ORDER BY c.cp DESC, m.code`,
      latest.year,
      stage,
    );
    const totalCp = rows.reduce((sum, row) => sum + row.cp, 0);
    if (rows.length === 0 || totalCp <= 0) {
      return null;
    }
    // Integer math (cp * 1000 stays far below 2^53): no floating-point rounding in the remainders.
    const per1000 = rows.map((row) => Math.floor((row.cp * 1000) / totalCp));
    let missing = 1000 - per1000.reduce((sum, value) => sum + value, 0);
    const byRemainder = rows
      .map((row, index) => ({ index, remainder: (row.cp * 1000) % totalCp }))
      .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
    for (const { index } of byRemainder) {
      if (missing <= 0) {
        break;
      }
      per1000[index] += 1;
      missing -= 1;
    }
    return {
      year: latest.year,
      stage,
      totalCp,
      sourceUrl: rows.find((row) => row.sourceUrl)?.sourceUrl || "",
      items: rows.map((row, index) => ({ slug: row.slug, label: row.label, plain: row.plain, cp: row.cp, per1000: per1000[index] })),
    };
  }

  // -- public money ---------------------------------------------------------

  // The latest year with both the consolidated spending by function and the revenue; null without one.
  // Borrowing below zero (a surplus) is shown as no borrowing: the shares then cover the revenue only.
  publicMoney(): PublicMoney | null {
    if (!this.hasPublic) {
      return null;
    }
    const latest = this.rows<{ year: number | null }>(
      `SELECT MAX(s.year) AS year FROM public_spending s
       WHERE s.sector = 'all' AND s.code = 'total' AND s.year IN (SELECT year FROM public_revenue WHERE kind = 'borrowing')`,
    )[0];
    if (!latest?.year) {
      return null;
    }
    const year = latest.year;
    const spendingRows = this.rows<{ sector: string; code: string; label: string; amount: number; sourceUrl: string }>(
      `SELECT sector, code, label, amount, source_url AS sourceUrl FROM public_spending WHERE year = ?`,
      year,
    );
    const revenueRows = this.rows<{ kind: string; amount: number; sourceUrl: string }>(
      `SELECT kind, amount, source_url AS sourceUrl FROM public_revenue WHERE year = ?`,
      year,
    );
    const total = spendingRows.find((row) => row.sector === "all" && row.code === "total");
    if (!total || total.amount <= 0) {
      return null;
    }
    const kinds = REVENUE_ORDER.map((kind) => ({
      kind,
      amount: Math.max(0, revenueRows.find((row) => row.kind === kind)?.amount ?? 0),
    }));
    const revenueShares = per1000Of(kinds.map((row) => row.amount));
    const level1 = spendingRows
      .filter((row) => row.sector === "all" && /^\d{2}$/.test(row.code) && row.amount > 0)
      .sort((a, b) => b.amount - a.amount || (a.code < b.code ? -1 : 1));
    const functionShares = per1000Of(level1.map((row) => row.amount));
    const codeOrder = (a: { code: string }, b: { code: string }) => {
      const [, x] = a.code.split(".");
      const [, y] = b.code.split(".");
      return Number(x) - Number(y);
    };
    return {
      year,
      spending: total.amount,
      received: revenueRows.find((row) => row.kind === "revenue")?.amount ?? 0,
      spendingUrl: total.sourceUrl,
      revenueUrl: revenueRows.find((row) => row.sourceUrl)?.sourceUrl || "",
      revenue: kinds.map((row, index) => ({ ...row, per1000: revenueShares[index] })),
      taxes: this.rows<{ label: string; amount: number }>(
        `SELECT label, amount FROM public_taxes WHERE year = ? ORDER BY position`,
        year,
      ),
      functions: level1.map((row, index) => ({
        code: row.code,
        label: row.label,
        amount: row.amount,
        per1000: functionShares[index],
        groups: spendingRows
          .filter((group) => group.sector === "all" && group.code.startsWith(`${row.code}.`) && group.amount > 0)
          .sort(codeOrder)
          .map((group) => ({ code: group.code, label: group.label, amount: group.amount })),
        sectors: SECTOR_ORDER.map((sector) => ({
          sector,
          amount: spendingRows.find((item) => item.sector === sector && item.code === row.code)?.amount ?? 0,
        })).filter((item) => item.amount > 0),
      })),
    };
  }

  // -- the Cour's reports on the State budget -------------------------------

  // The latest report of each kind (highest exercise, then latest date), newest publication first.
  courtReports(): CourtReport[] {
    if (!this.hasNotes) {
      return [];
    }
    const kinds = COURT_REPORT_KINDS.map(() => "?").join(", ");
    const rows = this.rows<{ title: string | null; kind: string; exercise: number; publishedOn: string | null; pageUrl: string | null; pdfUrl: string | null }>(
      `SELECT title, kind, exercise, published_on AS publishedOn, page_url AS pageUrl, pdf_url AS pdfUrl FROM court_notes
       WHERE mission_slug = '' AND kind IN (${kinds}) ORDER BY kind, exercise DESC, published_on DESC, id`,
      ...COURT_REPORT_KINDS,
    );
    const latest = rows.filter((row, index) => index === 0 || rows[index - 1].kind !== row.kind);
    return latest
      .map((row) => ({
        title: row.title || "",
        kind: row.kind,
        exercise: row.exercise,
        publishedOn: row.publishedOn || "",
        pageUrl: row.pageUrl || "",
        pdfUrl: row.pdfUrl || "",
      }))
      .sort((a, b) => b.publishedOn.localeCompare(a.publishedOn) || a.kind.localeCompare(b.kind));
  }

  // -- missions -------------------------------------------------------------

  // The missions of the general budget with what each carries. Order: alphabetical by label, accents
  // folded (the finance bill's état B lists missions alphabetically); never by count.
  missions(): Array<{ slug: string; label: string; amendments: number; notes: number }> {
    if (!this.hasMissions) {
      return [];
    }
    const amendments = new Map<string, number>();
    if (this.hasMissionSlug) {
      for (const row of this.rows<{ slug: string; n: number }>(
        `SELECT mission_slug AS slug, COUNT(*) AS n FROM amendments WHERE mission_slug != '' AND ${ETAT_B} GROUP BY mission_slug`,
      )) {
        amendments.set(row.slug, row.n);
      }
    }
    const notes = new Map<string, number>();
    if (this.hasNotes) {
      for (const row of this.rows<{ slug: string; n: number }>(
        "SELECT mission_slug AS slug, COUNT(*) AS n FROM court_notes WHERE mission_slug != '' GROUP BY mission_slug",
      )) {
        notes.set(row.slug, row.n);
      }
    }
    return this.rows<{ slug: string; label: string }>("SELECT slug, label FROM missions WHERE general_budget = 1 ORDER BY code")
      .sort((a, b) => foldLabel(a.label).localeCompare(foldLabel(b.label), "fr") || a.slug.localeCompare(b.slug))
      .map((row) => ({
      slug: row.slug,
      label: row.label,
      amendments: amendments.get(row.slug) || 0,
      notes: notes.get(row.slug) || 0,
    }));
  }

  missionPage(slug: string): MissionPage | null {
    if (!this.hasMissions) {
      return null;
    }
    const mission = this.rows<MissionRow>(
      "SELECT code, label, slug, purpose, purpose_year AS purposeYear, plain, general_budget AS generalBudget FROM missions WHERE slug = ?",
      slug,
    )[0];
    if (!mission) {
      return null;
    }
    const charges = this.rows<{ year: number; amount: number }>(
      "SELECT year, charges AS amount FROM mission_charges WHERE code = ? ORDER BY year DESC",
      mission.code,
    );
    const credits = this.hasCredits
      ? this.rows<{ year: number; stage: "plf" | "lfi" | "executed"; ae: number; cp: number; sourceUrl: string }>(
          "SELECT year, stage, ae, cp, source_url AS sourceUrl FROM mission_credits WHERE code = ?",
          mission.code,
        ).sort((a, b) => b.year - a.year || (STAGE_ORDER[a.stage] ?? 9) - (STAGE_ORDER[b.stage] ?? 9))
      : [];
    const notes = this.notesOf(mission.slug);
    const budgets = this.budgetsOf(mission.slug);
    return {
      slug: mission.slug,
      code: mission.code,
      label: mission.label,
      // A general-budget mission carries our own aggregates (credits, share per 1,000, charges); any other page needs amendments or notes, else noindex.
      indexable: mission.generalBudget === 1 || budgets.length > 0 || notes.length > 0,
      purpose: mission.purpose ? { text: mission.purpose, year: mission.purposeYear } : null,
      charges,
      credits,
      indicators: this.indicatorsOf(mission.code),
      notes,
      budgets,
    };
  }

  private indicatorsOf(code: string): MissionPage["indicators"] {
    if (!this.hasIndicators) {
      return [];
    }
    const years = new Map<number, MissionPage["indicators"][number]>();
    const rows = this.rows<{
      year: number;
      programme: string;
      objective: string;
      indicator: string;
      subIndicator: string;
      unit: string;
      target: number | null;
      actual: number | null;
      status: string;
    }>(
      `SELECT year, programme, objective, indicator, sub_indicator AS subIndicator, unit, target, actual, status
       FROM mission_indicators WHERE mission_code = ? ORDER BY year DESC, rowid`,
      code,
    );
    for (const row of rows) {
      let entry = years.get(row.year);
      if (!entry) {
        entry = { year: row.year, counts: { reached: 0, improved: 0, not_improved: 0, missing: 0 }, items: [] };
        years.set(row.year, entry);
      }
      const known = (INDICATOR_STATUSES as readonly string[]).includes(row.status);
      entry.counts[known ? (row.status as (typeof INDICATOR_STATUSES)[number]) : "missing"] += 1;
      const { year: _year, ...item } = row;
      entry.items.push(item);
    }
    return [...years.values()];
  }

  private notesOf(slug: string): MissionPage["notes"] {
    if (!this.hasNotes) {
      return [];
    }
    const notes = this.rows<{ id: string; title: string; kind: string; exercise: number; publishedOn: string; pdfUrl: string | null }>(
      `SELECT id, title, kind, exercise, published_on AS publishedOn, pdf_url AS pdfUrl FROM court_notes
       WHERE mission_slug = ? ORDER BY exercise DESC, published_on DESC, id`,
      slug,
    );
    return notes.map((note) => ({
      title: note.title || "",
      kind: note.kind || "",
      exercise: note.exercise,
      publishedOn: note.publishedOn || "",
      pdfUrl: note.pdfUrl || "",
      recommendations:
        this.recommendationsPublished && this.hasRecommendations
          ? this.rows<{ number: number; text: string; page: number; status: string | null; addressee: string | null }>(
              "SELECT number, text, page, status, addressee FROM court_recommendations WHERE note_id = ? ORDER BY number",
              note.id,
            )
          : [],
    }));
  }

  private budgetsOf(slug: string): MissionPage["budgets"] {
    if (!this.hasMissionSlug) {
      return [];
    }
    const rows = this.rows<AmendmentRow>(
      `SELECT a.aid, a.uid, a.number, a.dossier_uid AS dossierUid, a.author_kind AS authorKind, a.pid, a.party, a.status,
              a.filed_on AS filedOn, a.summary, a.credits_moved AS creditsMoved, p.name
       FROM amendments a LEFT JOIN politicians p ON p.pid = a.pid
       WHERE a.mission_slug = ? AND ${ETAT_B.replaceAll("article", "a.article")}
       ORDER BY a.dossier_uid, a.filed_on, CAST(a.number AS INTEGER), a.number, a.aid`,
      slug,
    );
    const cosigners = new Map<number, Array<{ name: string; party: string }>>();
    for (const row of this.rows<{ aid: number; name: string; party: string }>(
      `SELECT c.aid, p.name, c.party FROM amendment_cosigners c JOIN politicians p ON p.pid = c.pid
       WHERE c.aid IN (SELECT aid FROM amendments WHERE mission_slug = ?) ORDER BY c.aid, c.pid`,
      slug,
    )) {
      const list = cosigners.get(row.aid) || [];
      list.push({ name: row.name, party: row.party });
      cosigners.set(row.aid, list);
    }
    const moves = new Map<number, Array<{ label: string; cp: number }>>();
    if (this.hasMoves) {
      for (const row of this.rows<{ aid: number; label: string; cp: number }>(
        `SELECT m.aid, m.label, m.cp FROM amendment_programmes m
         WHERE m.cp != 0 AND m.aid IN (SELECT aid FROM amendments WHERE mission_slug = ?)
         ORDER BY m.aid, ABS(m.cp) DESC, m.position`,
        slug,
      )) {
        moves.set(row.aid, [...(moves.get(row.aid) || []), { label: row.label, cp: row.cp }]);
      }
    }
    const byDossier = new Map<string, AmendmentRow[]>();
    for (const row of rows) {
      byDossier.set(row.dossierUid, [...(byDossier.get(row.dossierUid) || []), row]);
    }
    const budgets: MissionPage["budgets"] = [];
    for (const [dossierUid, filings] of byDossier) {
      const groups = new Map<string, { filed: number; adopted: number }>();
      // Identical amendments (same text and same amount, in the same dossier) are shown once, by their
      // first filing; each filing still counts.
      const shown = new Map<string, AmendmentRow[]>();
      for (const filing of filings) {
        if (filing.party) {
          const entry = groups.get(filing.party) || { filed: 0, adopted: 0 };
          entry.filed += 1;
          entry.adopted += filing.status.toLowerCase().startsWith("adopt") ? 1 : 0;
          groups.set(filing.party, entry);
        }
        const text = filing.summary.trim();
        const key = text ? `t:${filing.creditsMoved}:${text}` : `a:${filing.aid}`;
        shown.set(key, [...(shown.get(key) || []), filing]);
      }
      // Filings come oldest first (filing date, then number), so sets come in the order of their first
      // filing, the one shown: reversed, the most recent come first, and only AMENDMENTS_SHOWN of them.
      const sets = [...shown.values()].reverse();
      const visible = sets.slice(0, AMENDMENTS_SHOWN);
      budgets.push({
        dossierUid,
        ...this.dossierLabel(dossierUid, filings),
        byGroup: [...groups].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([party, counts]) => ({ party, ...counts })),
        hidden: sets.length - visible.length,
        amendments: visible.map((same) => {
          const first = same[0];
          const authors: Array<{ name: string; party: string }> = [];
          const add = (author: { name: string; party: string }) => {
            if (!authors.some((known) => known.name === author.name && known.party === author.party)) {
              authors.push(author);
            }
          };
          for (const filing of same) {
            add({ name: filing.name || authorLabel(filing.authorKind), party: filing.party });
          }
          for (const filing of same) {
            (cosigners.get(filing.aid) || []).forEach(add);
          }
          return {
            uid: first.uid,
            number: first.number,
            authors,
            summary: first.summary,
            // Identical amendments are examined together: adopted if one was, else the first known fate.
            status: (same.find((filing) => /^adopt/i.test(filing.status.trim())) || same.find((filing) => filing.status.trim()) || first).status,
            creditsMoved: first.creditsMoved,
            moves: moves.get(first.aid) || [],
            url: `${AMENDMENT_URL}${encodeURIComponent(first.uid)}`,
          };
        }),
      });
    }
    return budgets.sort((a, b) => b.year - a.year || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  }

  // The dossier's title, and the budget year: the one its title names ("... pour 2026"), else the year of the first filing.
  private dossierLabel(uid: string, filings: AmendmentRow[]): { title: string; year: number; dossierUrl: string } {
    const dossier = this.hasDossiers
      ? this.rows<{ title: string; url: string }>("SELECT title, url FROM dossiers WHERE uid = ?", uid)[0]
      : undefined;
    const title = dossier?.title || "";
    const named = title.match(/\b(20\d{2})\b/);
    return {
      title,
      year: named ? Number(named[1]) : Number(filings[0]?.filedOn.slice(0, 4)) || 0,
      dossierUrl: /^https?:\/\//.test(dossier?.url || "") ? dossier!.url : "",
    };
  }

  // -- the Cour in the debates ----------------------------------------------

  // Sentences of the speeches of a dossier that name the Cour des comptes (or a regional chamber), newest
  // first, and how many of its amendments do. total counts every sentence; items are the first `limit`.
  courtMentionsOfDossier(uid: string, limit = DEFAULT_LIMIT): { total: number; items: CourtMention[]; amendments: number } {
    if (!this.citationsPublished) {
      return { total: 0, items: [], amendments: 0 };
    }
    const amendments = this.countAmendmentsCitingCourt(uid);
    if (!this.hasCitations || !this.hasSpeechDossiers) {
      return { total: 0, items: [], amendments };
    }
    const from = `FROM court_citations c
      JOIN speech_dossiers d ON d.sid = c.sid AND d.dossier_uid = ?
      JOIN speeches s ON s.sid = c.sid
      LEFT JOIN politicians p ON p.pid = s.pid`;
    const total = (this.rows<{ n: number }>(`SELECT COUNT(*) AS n ${from}`, uid)[0]?.n) || 0;
    return { total, items: this.mentions(from, [uid], limit), amendments };
  }

  // The deputy's own sentences that name the Cour des comptes (or a regional chamber), newest first,
  // whatever the text: what they said as a deputy and, if they were in the Government, as a minister.
  courtMentionsOfDeputy(id: string, limit = DEFAULT_LIMIT): { total: number; items: CourtMention[] } {
    if (!this.citationsPublished || !this.hasCitations) {
      return { total: 0, items: [] };
    }
    const from = `FROM court_citations c
      JOIN speeches s ON s.sid = c.sid
      JOIN politicians p ON p.pid = s.pid AND p.id = ?`;
    const total = (this.rows<{ n: number }>(`SELECT COUNT(*) AS n ${from}`, id)[0]?.n) || 0;
    return { total, items: this.mentions(from, [id], limit) };
  }

  private mentions(from: string, params: SQLInputValue[], limit: number): CourtMention[] {
    return this.rows<{
      date: string;
      author: string | null;
      party: string;
      quote: string;
      body: "cour" | "crtc";
      sessionUid: string;
      anchor: string;
    }>(
      `SELECT s.date, p.name AS author, s.party, c.quote, c.body, s.session_uid AS sessionUid, ${this.speechAnchor} AS anchor ${from}
       ORDER BY s.date DESC, c.sid DESC, c.ord LIMIT ?`,
      ...params,
      Math.max(0, Math.floor(limit)),
    ).map((row) => ({
      date: row.date,
      author: row.author || "",
      party: row.party,
      quote: row.quote,
      body: row.body,
      url: this.reportUrl(row.sessionUid, row.anchor),
    }));
  }

  private countAmendmentsCitingCourt(uid: string): number {
    if (!this.rows<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'amendments'").length) {
      return 0;
    }
    return this.rows<{ summary: string }>(
      `SELECT summary FROM amendments WHERE dossier_uid = ? AND ${AMENDMENT_SQL_PREFILTER}`,
      uid,
    ).filter((row) => mentionsCourt(row.summary)).length;
  }
}
