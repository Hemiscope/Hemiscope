import { AMENDMENTS_SHOWN, type BudgetShares, type CourtReport, type MissionPage, type PublicMoney } from "./budget-data.ts";
import type { DashboardBundle } from "./data.ts";
import { breadcrumbLd, frenchDate, icon, iconSprite, notFoundPage, pageHead, sourcesSection } from "./fiche-parts.ts";
import { escapeHtml } from "./mailer.ts";
import { isFinanceBill } from "./text-page.ts";
import { groupDot, partiesOf, partyOf, type Party } from "./vote-page.ts";

// Server-rendered budget pages: /budget, where 1,000 euros of the State's spending go, and
// /budget/<slug>, one page per mission of the budget (what Parliament voted, what the State's
// accounts record, the objectives it set itself, what the Cour des comptes found, what deputies
// proposed). Everything is read, counted or quoted: no score, no ranking, no gap shown as a
// fault. A section without data is not rendered. Class names match dashboard/budget.css.

export const BUDGET_PAGE = "budget.html";
const HEAD_SLOT = "<!-- head -->";
const FICHE_SLOT = "<!-- fiche -->";
const ICONS = ["chev", "ext", "arrow", "down", "doc", "quote"];
const SUMMARY_MAX = 420;
const LICENSE = "https://creativecommons.org/licenses/by-sa/4.0/";
// The data.economie.gouv.fr datasets the accounts and indicators come from (scripts/collect_state_accounts.py).
const DATASET = "https://data.economie.gouv.fr/explore/dataset/";
export const ACCOUNTS_URL = `${DATASET}balances_des_comptes_etat/`;
export const PERFORMANCE_URLS = [
  `${DATASET}performance-execution-et-atteinte-de-la-cible-du-budget-de-l-etat-jusqu-au-niveau-sous-indicateur/`,
  `${DATASET}performance-de-la-depense-rap-2025/`,
];

// Mission share as the route finds it in budgetShares(): absent for a mission outside the general budget.
export type MissionShare = { per1000: number; plain: string; year: number; stage: "plf" | "lfi" };

// Two missions are not spending on a public service: the index says so in one sentence each.
const NOT_SERVICES: Array<[string, string]> = [
  ["Remboursements et dégrèvements", "des impôts rendus ou annulés (trop-perçus, crédits d'impôt, dégrèvements)"],
  ["Engagements financiers de l'État", "surtout les intérêts de la dette de l'État"],
];

const STAGE_LABEL: Record<"plf" | "lfi" | "executed", string> = {
  plf: "Proposé par le Gouvernement",
  lfi: "Voté par le Parlement",
  executed: "Payé",
};

// Official performance statuses (projets et rapports annuels de performances), with their agreement.
const STATUS_LABEL: Record<string, [string, string]> = {
  reached: ["cible atteinte", "cibles atteintes"],
  improved: ["en amélioration", "en amélioration"],
  not_improved: ["sans amélioration", "sans amélioration"],
  missing: ["non renseigné", "non renseignés"],
};

// ---------- Numbers in French ----------

const NUMBER = new Intl.NumberFormat("fr-FR");

// French grouping uses a narrow no-break space (U+202F), the unit follows a no-break space.
export function euros(value: number): string {
  const amount = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  const decimal = (scaled: number) => scaled.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
  if (amount >= 1e9) return `${sign}${decimal(amount / 1e9)} Md€`;
  if (amount >= 1e6) return `${sign}${decimal(amount / 1e6)} M€`;
  return `${sign}${NUMBER.format(Math.round(amount))} €`;
}

function wholeEuros(value: number): string {
  return `${NUMBER.format(value)} €`;
}

const THOUSAND = wholeEuros(1000);

function figure(value: number, unit: string): string {
  const shown = value.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  if (!unit || unit === "nombre") return shown;
  if (unit === "%") return `${shown} %`;
  return `${shown} ${unit}`;
}

function time(day: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `<time datetime="${day}">${escapeHtml(frenchDate(day))}</time>` : "";
}

function link(url: string, label: string): string {
  return /^https?:\/\//.test(url) ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${label}</a>` : label;
}

// Compared without case, accents or spaces: the official files vary on all three.
function fold(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function shorten(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= SUMMARY_MAX) return clean;
  const cut = clean.slice(0, SUMMARY_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), SUMMARY_MAX - 40))}…`;
}

function stageText(stage: "plf" | "lfi", year: number): string {
  return stage === "lfi"
    ? `crédits votés par le Parlement dans la loi de finances pour ${year}`
    : `crédits proposés par le Gouvernement dans le projet de loi de finances pour ${year}, déposé en octobre ${year - 1}`;
}

// ---------- /budget ----------

// Bar widths: the track stands for 1,000 euros, so a bar is as long as its share of the total, with
// a minimum visible width. Drawn by attributes, since the site's security policy forbids style attributes.
const BAR_MIN_PERCENT = 0.5;
export function shareBar(per1000: number): string {
  const width = Math.max(BAR_MIN_PERCENT, Math.round(per1000 / 10 * 10) / 10);
  return `<svg class="bshare__bar" aria-hidden="true" focusable="false"><rect width="${width}%" height="100%" rx="4"/></svg>`;
}

function stateRows(shares: BudgetShares): string {
  return shares.items.map((item) => {
    const plain = item.plain.trim();
    const what = plain
      ? `<span class="bshare__plain">${escapeHtml(plain)}</span><span class="bshare__label">${escapeHtml(item.label)}</span>`
      : `<span class="bshare__plain">${escapeHtml(item.label)}</span>`;
    return `<li><a class="bshare" href="/budget/${encodeURIComponent(item.slug)}">`
      + `<span class="bshare__n">${wholeEuros(item.per1000)}</span><span class="bshare__what">${what}</span>`
      + `${shareBar(item.per1000)}${icon("chev")}</a></li>`;
  }).join("");
}

// The notes, the missions and the source of the State budget: the whole /budget page without Insee's
// tables, its last section with them.
function stateBody(shares: BudgetShares): string {
  const present = NOT_SERVICES.filter(([label]) => shares.items.some((item) => item.label === label));
  const notes = present.map(([label, sentence]) => `<li>« ${escapeHtml(label)} » : ${escapeHtml(sentence)}.</li>`);
  const year = shares.year;
  const source = link(shares.sourceUrl, "fichier publié sur budget.gouv.fr");
  return `<div class="bnote">
        ${notes.length ? `<p><b>${notes.length > 1 ? "Deux lignes ne financent pas un service public" : "Une ligne ne finance pas un service public"} :</b></p><ul>${notes.join("")}</ul>` : ""}
        <p>Les retraites n'y figurent presque pas. Celles des salarié·es du privé, des indépendant·es et de la plupart des régimes sont versées par la Sécurité sociale, qui a son propre budget, voté chaque année dans la loi de financement de la sécurité sociale. Celles des fonctionnaires de l'État passent par un compte à part, le compte d'affectation spéciale « Pensions », hors du budget général : chaque mission y verse des cotisations, comprises dans ses montants. La ligne « Régimes sociaux et de retraite » ne porte que les subventions de l'État à quelques régimes spéciaux.</p>
        <p>Ces montants ne suivent pas l'argent de chaque contribuable : l'impôt d'une personne ne finance pas une mission en particulier, il va au budget de l'État dans son ensemble.</p>
      </div>
      <ol class="bshares">${stateRows(shares)}</ol>
      <div class="bfoot u-mt-6">
        <p>Total : ${euros(shares.totalCp)} de crédits de paiement. Source : ${source}, ${shares.stage === "lfi" ? `loi de finances initiale pour ${year}` : `projet de loi de finances pour ${year}`}.</p>
        <p>Budget général seulement, hors budgets annexes et comptes spéciaux.</p>
        <p>Une erreur ? <button type="button" class="linklike" data-report-subject="budget">Signalez-la</button>, nous corrigeons et datons chaque correction.</p>
      </div>`;
}

export function renderMissionsIndex(shares: BudgetShares, reports: CourtReport[] = []): string {
  const year = shares.year;
  return [
    iconSprite(ICONS),
    `<section class="bhero" aria-labelledby="h-budget">
    <div class="wrap">
      <nav class="crumb" aria-label="Fil d'Ariane"><a href="/">Accueil</a>${icon("chev")}<span aria-current="page">Budget de l'État</span></nav>
      <h1 id="h-budget" class="bhero__t">Où vont ${THOUSAND} de <span class="hl">dépenses de l'État</span></h1>
      <p class="lead">Sur ${THOUSAND} que l'État prévoit de dépenser en ${year}, voici où ils vont.</p>
      <p class="bhero__meta">Montants arrondis à l'euro : ${escapeHtml(stageText(shares.stage, year))}. Chaque ligne mène à la page de la mission.</p>
    </div>
  </section>`,
    `<section class="fsec bsec" aria-labelledby="h-shares">
    <div class="wrap">
      <h2 class="visually-hidden" id="h-shares">Les missions du budget général, du plus gros montant au plus petit</h2>
      ${stateBody(shares)}
    </div>
  </section>`,
    courtReportsSection(reports),
  ].join("\n");
}

// The Cour des comptes' latest reports on the State budget: title, date and links, nothing quoted from them.
function reportBlock(report: CourtReport): string {
  const online = report.publishedOn ? `, mis en ligne le ${time(report.publishedOn)}` : "";
  const pdf = /^https?:\/\//.test(report.pdfUrl) ? `<a class="more" href="${escapeHtml(report.pdfUrl)}" target="_blank" rel="noopener">Lire le rapport (PDF)${icon("arrow")}</a>` : "";
  const page = /^https?:\/\//.test(report.pageUrl) ? link(report.pageUrl, "Sa page sur ccomptes.fr") : "";
  const links = [pdf, page].filter(Boolean).join(" ");
  return `<article class="panel bcourt">
        <p class="bcourt__when">« ${escapeHtml(report.title || "Publication de la Cour des comptes")} », Cour des comptes${online}. Exercice ${report.exercise}.</p>
        ${links ? `<p class="u-mt-4">${links}</p>` : ""}
      </article>`;
}

function courtReportsSection(reports: CourtReport[]): string {
  if (!reports.length) return "";
  return section("h-cour", "Ce que la Cour des comptes a constaté",
    "Chaque année, la Cour des comptes publie ses rapports sur le budget et les comptes de l'État. Voici les plus récents. Chaque page mission renvoie aussi à la note de la Cour sur cette mission.",
    `<div class="u-mt-6">${reports.map(reportBlock).join("")}</div>`);
}

// ---------- /budget with Insee's tables: public money as a whole ----------

// What each revenue kind is, in plain words (public_finance.REVENUE_KINDS).
export const REVENUE_TEXT: Record<string, [string, string]> = {
  taxes: ["Impôts et taxes", "TVA, CSG, impôt sur le revenu, impôt sur les sociétés, taxe foncière…"],
  contributions: ["Cotisations sociales", "prélevées sur les salaires et les revenus d'activité, elles financent surtout la Sécurité sociale"],
  sales: ["Ventes de biens et de services", "ce que paient les usagers : cantines, transports, part des soins restant à la charge des patients…"],
  property: ["Revenus du patrimoine", "dividendes des entreprises publiques, intérêts reçus, loyers"],
  transfers: ["Autres recettes", "amendes, fonds européens et autres versements reçus"],
  borrowing: ["Emprunt", "le déficit : ce que les recettes de l'année ne couvrent pas"],
};

// The ten functions of the COFOG classification, in plain words: a title and what it pays for.
const FUNCTION_TEXT: Record<string, [string, string]> = {
  "01": ["Fonctionnement des pouvoirs publics", "institutions, collecte des impôts, versements entre administrations, intérêts de la dette"],
  "02": ["Défense", "armées et équipement militaire"],
  "03": ["Sécurité et justice", "police, gendarmerie, pompiers, tribunaux, prisons"],
  "04": ["Économie, transports et emploi", "aides aux entreprises, routes, rail, énergie, agriculture, politique de l'emploi"],
  "05": ["Environnement", "déchets, eaux usées, lutte contre la pollution, protection de la nature"],
  "06": ["Logement et équipements collectifs", "construction de logements, urbanisme, eau potable, éclairage public"],
  "07": ["Santé", "hôpitaux, consultations, médicaments remboursés"],
  "08": ["Sport, culture et loisirs", "équipements sportifs, culture, audiovisuel public"],
  "09": ["Éducation", "écoles, collèges, lycées, universités"],
  "10": ["Protection sociale", "retraites, famille, chômage, handicap, minima sociaux, aides au logement"],
};

// A few COFOG groups whose official label hides what they pay for.
const GROUP_HINT: Record<string, string> = {
  "10.1": "indemnités journalières, pensions d'invalidité",
  "10.2": "retraites",
  "10.3": "pensions de réversion",
  "10.6": "aides au logement",
  "01.7": "intérêts",
};

// "n.c.a." (non classé ailleurs) is the classification's own jargon.
function groupLabel(code: string, label: string): string {
  const clean = label.replace(/\s*n\.c\.a\.$/, " : autres dépenses");
  return GROUP_HINT[code] ? `${clean} (${GROUP_HINT[code]})` : clean;
}

const SECTOR_LABEL: Record<string, string> = {
  central: "l'État et ses agences",
  local: "les collectivités locales",
  social_security: "la Sécurité sociale",
};

const INSEE_SPENDING = "tableau 3.307 de l'Insee, dépenses des administrations publiques par fonction";
const INSEE_REVENUE = "tableau 3.201 de l'Insee, dépenses et recettes des administrations publiques";
const INSEE_TAXES = "tableau 3.217 de l'Insee, principaux impôts par catégorie";

function percent(part: number, whole: number): string {
  return `${whole > 0 ? Math.round((part / whole) * 100) : 0} %`;
}

function plainOf(code: string, label: string): [string, string] {
  return FUNCTION_TEXT[code] || [label, ""];
}

function staticShare(per1000: number, title: string, detail: string, extra = ""): string {
  return `<div class="bshare bshare--static${extra}"><span class="bshare__n">${wholeEuros(per1000)}</span>`
    + `<span class="bshare__what"><span class="bshare__plain">${escapeHtml(title)}</span>${detail ? `<span class="bshare__label">${escapeHtml(detail)}</span>` : ""}</span>`
    + `${shareBar(per1000)}</div>`;
}

function revenueSection(money: PublicMoney): string {
  const of = (kind: string) => money.revenue.find((row) => row.kind === kind);
  const taxes = of("taxes");
  const contributions = of("contributions");
  const borrowing = of("borrowing");
  const rows = money.revenue.map((row) => {
    const [title, detail] = REVENUE_TEXT[row.kind] || [row.kind, ""];
    return `<li>${staticShare(row.per1000, title, detail, row.kind === "borrowing" ? " bshare--debt" : "")}</li>`;
  });
  const received = money.received || money.revenue.filter((row) => row.kind !== "borrowing").reduce((sum, row) => sum + row.amount, 0);
  const lead = taxes && contributions && borrowing
    ? `Sur ${THOUSAND} dépensés en ${money.year}, ${wholeEuros(taxes.per1000)} viennent des impôts, ${wholeEuros(contributions.per1000)} des cotisations sociales, et <b>${wholeEuros(borrowing.per1000)} ont été empruntés</b>.`
    : "";
  const deficit = borrowing && borrowing.amount > 0
    ? `<div class="bnote u-mt-6"><p><b>Le déficit, c'est la part empruntée.</b> En ${money.year}, les recettes (${link(money.revenueUrl, euros(received))}) n'ont pas couvert les dépenses (${link(money.revenueUrl, euros(money.spending))}). L'écart, ${link(money.revenueUrl, euros(borrowing.amount))}, est le déficit public : il a été emprunté, surtout en émettant des titres de dette auprès des investisseurs. Il s'ajoute à la dette publique, dont les intérêts sont eux-mêmes une dépense, comptée plus bas dans « Fonctionnement des pouvoirs publics ».</p></div>`
    : "";
  const taxRows = money.taxes.map((row) => `<tr><th scope="row">${escapeHtml(row.label)}</th><td>${link(money.revenueUrl, euros(row.amount))}</td></tr>`);
  const taxTable = taxRows.length
    ? `<details class="bmore u-mt-6"><summary>Les principaux impôts en ${money.year}</summary>
        <table class="btable btable--two u-mt-4">
          <caption class="visually-hidden">Principaux impôts, en ${money.year}</caption>
          <thead><tr><th scope="col">Impôt</th><th scope="col">Montant</th></tr></thead>
          <tbody>${taxRows.join("")}</tbody>
        </table>
        <p class="bkind">La CSG compte parmi les impôts dans les comptes nationaux, même si elle finance la Sécurité sociale. L'impôt sur le revenu et l'impôt sur les sociétés sont comptés avant crédits d'impôt.</p>
      </details>`
    : "";
  const body = `<ol class="bshares u-mt-6">${rows.join("")}</ol>
      ${deficit}
      ${taxTable}
      <p class="src u-mt-4">${icon("ext")}<span>Source : ${link(money.revenueUrl, escapeHtml(INSEE_REVENUE))}${taxRows.length ? ` et ${link(money.revenueUrl, escapeHtml(INSEE_TAXES))}` : ""}, comptes nationaux.</span></p>`;
  return section("h-recettes", "D'où vient l'argent", lead, body);
}

function functionsSection(money: PublicMoney): string {
  const rows = money.functions.map((row) => {
    const [title, detail] = plainOf(row.code, row.label);
    const groups = row.groups.map((group) => `<tr><th scope="row">${escapeHtml(groupLabel(group.code, group.label))}</th><td>${link(money.spendingUrl, euros(group.amount))}</td></tr>`);
    const sectors = row.sectors.map((item) => `${escapeHtml(SECTOR_LABEL[item.sector] || item.sector)} ${percent(item.amount, row.amount)} (${link(money.spendingUrl, euros(item.amount))})`);
    return `<li><details class="bfn"><summary class="bshare">`
      + `<span class="bshare__n">${wholeEuros(row.per1000)}</span>`
      + `<span class="bshare__what"><span class="bshare__plain">${escapeHtml(title)}</span><span class="bshare__label">${escapeHtml(detail || row.label)}</span></span>`
      + `${shareBar(row.per1000)}${icon("down")}</summary>
          <div class="bfn__body">
            <p>${escapeHtml(row.label)} : ${link(money.spendingUrl, euros(row.amount))} en ${money.year}.</p>
            ${sectors.length ? `<p>Qui dépense : ${sectors.join(", ")}.</p>` : ""}
            ${groups.length ? `<table class="btable btable--two"><caption class="visually-hidden">Détail : ${escapeHtml(row.label)}</caption><thead><tr><th scope="col">Poste</th><th scope="col">Montant</th></tr></thead><tbody>${groups.join("")}</tbody></table>` : ""}
          </div></details></li>`;
  });
  const debt = money.functions.find((row) => row.code === "01")?.groups.find((group) => group.code === "01.7");
  const lead = `Les mêmes ${THOUSAND}, classés par grande fonction selon la nomenclature internationale des dépenses publiques. Chaque ligne se déplie : le détail, et la part payée par l'État, les collectivités locales et la Sécurité sociale.`;
  const body = `<ol class="bshares u-mt-6">${rows.join("")}</ol>
      ${debt ? `<div class="bnote u-mt-6"><p><b>Les intérêts de la dette</b> ont coûté ${link(money.spendingUrl, euros(debt.amount))} en ${money.year}, comptés dans « Fonctionnement des pouvoirs publics ».</p></div>` : ""}
      <p class="src u-mt-4">${icon("ext")}<span>Source : ${link(money.spendingUrl, escapeHtml(INSEE_SPENDING))}, comptes nationaux. Un euro versé par une administration à une autre n'est compté qu'une fois, chez celle qui le dépense.</span></p>`;
  return section("h-depenses", "Où va l'argent", lead, body);
}

// Taxes are not earmarked: the only honest split is in proportion to spending, said as such.
function taxSection(money: PublicMoney): string {
  const taxes = money.revenue.find((row) => row.kind === "taxes");
  if (!taxes || !money.functions.length) return "";
  const items = money.functions.map((row) => `<li><b>${wholeEuros(row.per1000)}</b> ${escapeHtml(plainOf(row.code, row.label)[0].toLowerCase())}</li>`);
  const body = `<div class="bnote u-mt-6">
        <p>L'impôt n'est pas affecté : un euro de TVA ou d'impôt sur le revenu ne paie pas une dépense précise. Il rejoint la caisse commune de l'État, d'une collectivité ou de la Sécurité sociale. On peut seulement le répartir à proportion de ce qui est dépensé.</p>
        <p>Les impôts paient ${wholeEuros(taxes.per1000)} sur ${THOUSAND} de dépense publique. Les cotisations sociales, les autres recettes et l'emprunt paient le reste.</p>
      </div>
      <p class="u-mt-6"><b>Sur ${THOUSAND} d'impôts, répartis à proportion de la dépense en ${money.year} :</b></p>
      <ul class="btax u-mt-4">${items.join("")}</ul>`;
  return section("h-impot", "Comment l'impôt est dépensé", "", body);
}

export function renderPublicMoney(money: PublicMoney, shares: BudgetShares | null, reports: CourtReport[] = []): string {
  const jumps: Array<[string, string]> = [
    ["h-recettes", "D'où vient l'argent"],
    ["h-depenses", "Où il va"],
    ["h-impot", "Comment l'impôt est dépensé"],
    ...(shares ? ([["h-etat", "Ce que le Parlement vote"]] as Array<[string, string]>) : []),
    ...(reports.length ? ([["h-cour", "Ce que la Cour a constaté"]] as Array<[string, string]>) : []),
  ];
  const state = shares
    ? section(
      "h-etat",
      "Ce que le Parlement vote : le budget de l'État",
      `Le Parlement vote chaque année le budget de l'État, mission par mission. Il ne couvre qu'une partie de la dépense publique : les collectivités locales votent leur propre budget et la Sécurité sociale a sa loi de financement. Voici comment se répartissent ${THOUSAND} du budget général de l'État (${escapeHtml(stageText(shares.stage, shares.year))}).`,
      `<div class="u-mt-6">${stateBody(shares)}</div>`,
    )
    : "";
  return [
    iconSprite(ICONS),
    `<section class="bhero" aria-labelledby="h-budget">
    <div class="wrap">
      <nav class="crumb" aria-label="Fil d'Ariane"><a href="/">Accueil</a>${icon("chev")}<span aria-current="page">Budget</span></nav>
      <h1 id="h-budget" class="bhero__t">Où vont ${THOUSAND} <span class="hl">d'argent public</span></h1>
      <p class="lead">En ${money.year}, l'État, les collectivités locales et la Sécurité sociale ont dépensé ensemble ${link(money.spendingUrl, euros(money.spending))}. Ramenés à ${THOUSAND}, voici d'où vient cet argent, où il va, et ce que paie l'impôt.</p>
      <p class="bhero__meta">Chiffres de l'Insee (comptes nationaux), arrondis à l'euro. Le détail de chaque ligne se déplie, chaque montant renvoie à sa source.</p>
      <ul class="bjump u-mt-4">${jumps.map(([id, label]) => `<li><a href="#${id}">${label}</a></li>`).join("")}</ul>
    </div>
  </section>`,
    revenueSection(money),
    functionsSection(money),
    taxSection(money),
    state,
    courtReportsSection(reports),
    shares ? "" : `<section class="fsec bsec"><div class="wrap"><div class="bfoot"><p>Une erreur ? <button type="button" class="linklike" data-report-subject="budget">Signalez-la</button>, nous corrigeons et datons chaque correction.</p></div></div></section>`,
  ].join("\n");
}

// ---------- /budget/<slug> ----------

function hero(page: MissionPage, share: MissionShare | null): string {
  const lede = share
    ? `<p class="lead">Sur ${THOUSAND} de dépenses de l'État, ${share.stage === "lfi" ? "le budget voté par le Parlement prévoit" : "le projet du Gouvernement prévoit"} d'en consacrer <b class="bhero__n">${wholeEuros(share.per1000)}</b> à ${share.plain.trim() ? escapeHtml(share.plain.trim()) : "cette mission"}, en ${share.year}.</p>`
    : "";
  return `<section class="bhero" aria-labelledby="h-mission">
    <div class="wrap">
      <nav class="crumb" aria-label="Fil d'Ariane"><a href="/">Accueil</a>${icon("chev")}<a href="/budget">Budget de l'État</a>${icon("chev")}<span class="crumb__x" aria-current="page" title="${escapeHtml(page.label)}">${escapeHtml(page.label)}</span></nav>
      <div class="fhero__tags"><span class="tag tag-lavande">Mission du budget</span></div>
      <h1 id="h-mission" class="bhero__t u-mt-4">${escapeHtml(page.label)}</h1>
      ${lede}
    </div>
  </section>`;
}

function section(id: string, title: string, lead: string, body: string): string {
  return `<section class="fsec bsec" aria-labelledby="${id}">
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h2" id="${id}">${title}</h2>
        ${lead ? `<p class="lead">${lead}</p>` : ""}
      </div>
      ${body}
    </div>
  </section>`;
}

function purposeSection(page: MissionPage): string {
  if (!page.purpose?.text.trim()) return "";
  return section("h-but", "À quoi sert cette mission", "", `<figure class="cite panel u-mt-6"><blockquote>${escapeHtml(page.purpose.text.trim())}</blockquote>`
    + `<figcaption>Présentation de la mission dans le compte général de l'État, ${page.purpose.year}.</figcaption></figure>`);
}

// Proposed, voted and spent payment credits by year, each linked to its file. No difference is computed.
function creditsSection(page: MissionPage): string {
  if (!page.credits.length) return "";
  const years = [...new Set(page.credits.map((row) => row.year))].sort((a, b) => b - a);
  const cell = (year: number, stage: "plf" | "lfi" | "executed") => {
    const row = page.credits.find((item) => item.year === year && item.stage === stage);
    if (!row) return '<td><span aria-hidden="true">—</span><span class="visually-hidden">non disponible</span></td>';
    return `<td>${link(row.sourceUrl, euros(row.cp))}</td>`;
  };
  const rows = years.map((year) => `<tr><th scope="row">${year}</th>${cell(year, "plf")}${cell(year, "lfi")}${cell(year, "executed")}</tr>`);
  const body = `<div class="btable-wrap u-mt-6"><table class="btable">
        <caption class="visually-hidden">Crédits de paiement de la mission, par année</caption>
        <thead><tr><th scope="col">Année</th>${(["plf", "lfi", "executed"] as const).map((stage) => `<th scope="col">${STAGE_LABEL[stage]}</th>`).join("")}</tr></thead>
        <tbody>${rows.join("")}</tbody>
      </table></div>
      <p class="src u-mt-4">${icon("ext")}<span>Crédits de paiement, en euros courants. Chaque montant renvoie à son fichier sur budget.gouv.fr.</span></p>`;
  return section("h-vote", "Ce que le Parlement a voté", "Pour chaque année : ce que le Gouvernement a proposé, ce que le Parlement a voté, puis ce que l'État a réellement payé.", body);
}

// A "nice" top for the vertical axis: 1, 2, 2.5 or 5 times a power of ten, at or above the largest value.
function niceTop(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 2.5, 5, 10].find((step) => step * power >= value) || 10) * power;
}

// General-accounting charges: a column chart (decorative, the table carries the numbers for screen
// readers) with years on the horizontal axis and euros on the vertical one, each bar labelled.
function chargesSection(page: MissionPage): string {
  if (!page.charges.length) return "";
  const rows = [...page.charges].sort((a, b) => a.year - b.year);
  const top = niceTop(Math.max(...rows.map((row) => row.amount), 0));
  const columns = rows.map((row) => {
    const height = Math.max(0, Math.min(100, (row.amount / top) * 100));
    return `<div class="bchart__c"><span class="bchart__v">${euros(row.amount)}</span>`
      + `<svg class="bchart__bar" focusable="false"><rect x="18%" y="${(100 - height).toFixed(2)}%" width="64%" height="${height.toFixed(2)}%" rx="3"/></svg>`
      + `<span class="bchart__x">${row.year}</span></div>`;
  });
  const body = `<div class="bcharges u-mt-6">
        <div class="bchart" aria-hidden="true">
          <div class="bchart__y"><span>${euros(top)}</span><span>${euros(top / 2)}</span><span>0</span></div>
          <div class="bchart__plot">${columns.join("")}</div>
        </div>
        <table class="btable btable--two visually-hidden">
          <caption>Charges de la mission dans les comptes de l'État, par année</caption>
          <thead><tr><th scope="col">Année</th><th scope="col">Charges</th></tr></thead>
          <tbody>${rows.map((row) => `<tr><th scope="row">${row.year}</th><td>${euros(row.amount)}</td></tr>`).join("")}</tbody>
        </table>
      </div>
      <p class="src u-mt-4">${icon("doc")}<span>Comptes de l'État, certifiés par la Cour des comptes : ${link(ACCOUNTS_URL, "balances des comptes de l'État")} sur data.economie.gouv.fr. En euros courants, par année. <a href="/methode">Notre méthode</a></span></p>`;
  return section("h-comptes", "Ce que les comptes de l'État enregistrent",
    "La comptabilité de l'État compte ce que l'État a consommé pendant l'année, même s'il paie plus tard : salaires dus, factures reçues, provisions. Ces charges ne se comparent pas aux crédits payés du tableau précédent, qui ne comptent que l'argent sorti des caisses.", body);
}

function statusCounts(counts: MissionPage["indicators"][number]["counts"]): string {
  return (["reached", "improved", "not_improved", "missing"] as const).map((status) => {
    const [one, many] = STATUS_LABEL[status];
    return `<li class="bcount bcount--${status}"><b>${counts[status]}</b> ${counts[status] > 1 ? many : one}</li>`;
  }).join("");
}

function indicatorResult(item: MissionPage["indicators"][number]["items"][number]): string {
  if (item.actual !== null) return figure(item.actual, item.unit);
  return item.status === "missing" ? "non renseigné" : "résultat non chiffré";
}

function performanceLinks(): string {
  return `jeux de données ${link(PERFORMANCE_URLS[0], "jusqu'au sous-indicateur")} et ${link(PERFORMANCE_URLS[1], "RAP 2025")} sur data.economie.gouv.fr`;
}

function indicatorsSection(page: MissionPage): string {
  const latest = page.indicators[0];
  if (!latest || !latest.items.length) return "";
  const items = latest.items.map((item) => {
    const sub = item.subIndicator?.trim() || "";
    // The official files often repeat the indicator as its own sub-indicator: written once.
    const name = sub && fold(sub) !== fold(item.indicator) ? `${item.indicator}, ${sub}` : item.indicator;
    const status = STATUS_LABEL[item.status] ? item.status : "missing";
    const [label] = STATUS_LABEL[status];
    const target = item.target !== null ? figure(item.target, item.unit) : "non fixée";
    return `<li class="bind"><p class="bind__o">${escapeHtml(item.objective)}${item.programme ? ` <small>programme ${escapeHtml(item.programme)}</small>` : ""}</p>`
      + `<p class="bind__i">${escapeHtml(name)}</p>`
      + `<p class="bind__m"><span>Cible : <b>${escapeHtml(target)}</b></span><span>Résultat : <b>${escapeHtml(indicatorResult(item))}</b></span><span class="tag bstat bstat--${status}">${escapeHtml(label)}</span></p></li>`;
  });
  const total = latest.items.length;
  const body = `<div class="panel u-mt-6">
        <h3 class="h3">Résultats ${latest.year}</h3>
        <ul class="bcounts u-mt-4">${statusCounts(latest.counts)}</ul>
        <details class="acc u-mt-4">
          <summary><span>Voir les ${total} indicateurs</span>${icon("down")}</summary>
          <ul class="acc__body binds">${items.join("")}</ul>
        </details>
      </div>
      <p class="src u-mt-4">${icon("ext")}<span>Statuts tels que l'administration les déclare dans ses rapports annuels de performances (${performanceLinks()}). Hemiscope ne les note pas et ne compare pas les missions entre elles.</span></p>`;
  return section("h-objectifs", "Les objectifs que l'État s'est fixés",
    "Ce sont les indicateurs choisis par l'administration dans ses projets annuels de performance, et les résultats qu'elle déclare.", body);
}

function noteHeading(note: MissionPage["notes"][number]): string {
  return note.kind === "note_execution" ? `Note sur l'exécution ${note.exercise}` : `${note.title || "Publication de la Cour des comptes"} (exercice ${note.exercise})`;
}

function recommendation(note: MissionPage["notes"][number], item: MissionPage["notes"][number]["recommendations"][number]): string {
  const url = note.pdfUrl ? `${note.pdfUrl}#page=${item.page}` : "";
  const labels = [item.status, item.addressee].filter((value): value is string => Boolean(value && value.trim()))
    .map((value) => `<span class="tag tag--line">${escapeHtml(value.trim())}</span>`).join("");
  const where = `Recommandation n° ${item.number}, page ${item.page}`;
  return `<li><figure class="cite"><blockquote${url ? ` cite="${escapeHtml(url)}"` : ""}>${escapeHtml(item.text)}</blockquote>`
    + `<figcaption>${url ? link(url, where) : where}${labels ? ` <span class="brec__tags">${labels}</span>` : ""}</figcaption></figure></li>`;
}

function noteBlock(note: MissionPage["notes"][number]): string {
  const online = note.publishedOn ? `, mise en ligne le ${time(note.publishedOn)}` : "";
  const recommendations = note.recommendations.length
    ? `<h4 class="bcourt__k u-mt-4">Ses recommandations</h4><ol class="brecs u-mt-4">${note.recommendations.map((item) => recommendation(note, item)).join("")}</ol>`
    : "";
  const full = /^https?:\/\//.test(note.pdfUrl) ? `<p class="u-mt-4"><a class="more" href="${escapeHtml(note.pdfUrl)}" target="_blank" rel="noopener">Lire la note complète (PDF)${icon("arrow")}</a></p>` : "";
  return `<article class="panel bcourt">
        <h3 class="h3">${escapeHtml(noteHeading(note))}</h3>
        <p class="bcourt__when">${note.title ? `« ${escapeHtml(note.title)} », ` : ""}Cour des comptes${online}. ${note.kind === "note_execution" ? `Elle porte sur le budget de ${note.exercise} tel qu'il a été exécuté, pas sur le budget en discussion.` : `Elle porte sur l'exercice ${note.exercise}.`}</p>
        ${recommendations}
        ${full}
      </article>`;
}

function courtSection(page: MissionPage): string {
  if (!page.notes.length) return "";
  const [latest, ...older] = page.notes;
  const rest = older.length
    ? `<details class="acc u-mt-6"><summary><span>Les notes des années précédentes (${older.length})</span>${icon("down")}</summary><div class="acc__body">${older.map(noteBlock).join("")}</div></details>`
    : "";
  return section("h-cour", "Ce que la Cour des comptes a constaté",
    `Chaque année, la Cour des comptes analyse l'exécution du budget de chaque mission.${page.notes.some((note) => note.recommendations.length) ? " Ses recommandations sont citées mot pour mot." : ""}`,
    `<div class="u-mt-6">${noteBlock(latest)}</div>${rest}`);
}

// Up to this many authors, every name is listed; beyond, the authors are summed up by group.
const AUTHORS_LISTED = 4;
const GOVERNMENT = "GOUV";

// "le Gouvernement, LFI (12 député·es) et RN (1 député·e)": the Government and other authors without a
// group first, then the groups in the order of their codes, never by count.
function authorsByGroup(authors: Array<{ name: string; party: string }>, parties: Map<string, Party>): string {
  const counts = new Map<string, number>();
  const others: string[] = [];
  for (const author of authors) {
    // Ministers sit in the Government's group (GOUV): the Government is one author, never "député·es".
    const name = author.party === GOVERNMENT ? "Gouvernement" : author.name;
    if (author.party && author.party !== GOVERNMENT) counts.set(author.party, (counts.get(author.party) || 0) + 1);
    else if (!others.includes(name)) others.push(name);
  }
  const parts = [
    ...others.map((name) => (name === "Gouvernement" ? "le Gouvernement" : name === "Commission" ? "la commission" : escapeHtml(name))),
    ...[...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([party, count]) => `${groupDot(partyOf(parties, party))} (${count} ${count > 1 ? "député·es" : "député·e"})`),
  ];
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} et ${parts[parts.length - 1]}` : parts[0] || "";
  return `Déposé par ${list}`;
}

// What kind of law a budget is, in one plain sentence, from its official title.
function budgetKind(title: string, year: number): string {
  const lower = title.toLowerCase();
  if (/fin de gestion/.test(lower)) return `Une loi pour ajuster en fin d'année ${year} les crédits de l'année en cours à ce qui sera réellement dépensé.`;
  if (/rectificative/.test(lower)) return `Une loi qui modifie en cours d'année le budget ${year} déjà voté.`;
  if (/spéciale/.test(lower)) return `Une loi d'urgence qui permet à l'État de continuer à fonctionner en attendant le budget ${year}.`;
  if (/^projet de loi de finances pour/.test(lower)) return `Le budget de l'année ${year}, proposé par le Gouvernement à l'automne ${year - 1} et débattu par le Parlement.`;
  return "";
}

function groupTable(budget: MissionPage["budgets"][number], parties: Map<string, Party>): string {
  if (!budget.byGroup.length) return "";
  const rate = (row: { filed: number; adopted: number }) => `${row.filed ? Math.round((row.adopted / row.filed) * 100) : 0} %`;
  const rows = budget.byGroup.map((row) => `<tr><th scope="row">${groupDot(partyOf(parties, row.party))}</th><td>${row.filed}</td><td>${row.adopted}</td><td>${rate(row)}</td></tr>`);
  const items = budget.byGroup.map((row) => `<li>${groupDot(partyOf(parties, row.party))}<span>${row.filed} ${row.filed > 1 ? "déposés" : "déposé"}, ${row.adopted} ${row.adopted > 1 ? "adoptés" : "adopté"} (${rate(row)})</span></li>`);
  return `<table class="bgroups btable u-mt-4">
          <caption class="visually-hidden">Amendements par groupe</caption>
          <thead><tr><th scope="col">Groupe</th><th scope="col">Déposés</th><th scope="col">Adoptés</th><th scope="col">Taux d'adoption</th></tr></thead>
          <tbody>${rows.join("")}</tbody>
        </table>
        <ul class="bgroups-list u-mt-4">${items.join("")}</ul>`;
}

function amendmentRow(amendment: MissionPage["budgets"][number]["amendments"][number], scale: number | null, parties: Map<string, Party>): string {
  const names = amendment.authors.map((author) => {
    const name = escapeHtml(author.name.replace(/^(m\.|mme|mlle)\s+/i, ""));
    return author.party ? `${name} ${groupDot(partyOf(parties, author.party))}` : name;
  }).join(", ");
  const authors = amendment.authors.length > AUTHORS_LISTED
    ? `<p class="bam__a">${authorsByGroup(amendment.authors, parties)}</p>
            <details class="bam__names"><summary>Voir les ${amendment.authors.length} noms</summary><p class="bam__a">${names}</p></details>`
    : names ? `<p class="bam__a">${names}</p>` : "";
  const moved = amendment.creditsMoved
    ? `<p class="bam__scale">${scale ? `Cet amendement propose de déplacer ${euros(amendment.creditsMoved)} sur les ${euros(scale)} de crédits de la mission dans le projet.` : `Cet amendement propose de déplacer ${euros(amendment.creditsMoved)}.`}</p>`
    : "";
  const side = (title: string, items: Array<{ label: string; cp: number }>) =>
    items.length
      ? `<div class="bmoves__side"><p class="bmoves__h">${title}</p><ul>${items
          .map((move) => `<li><span>${escapeHtml(move.label)}</span> <b>${move.cp > 0 ? "+" : ""}${euros(move.cp)}</b></li>`)
          .join("")}</ul></div>`
      : "";
  const taken = amendment.moves.filter((move) => move.cp < 0);
  const given = amendment.moves.filter((move) => move.cp > 0);
  const moves = taken.length || given.length ? `<div class="bmoves">${side("Pris à", taken)}${side("Donné à", given)}</div>` : "";
  const status = amendment.status.trim();
  const fate = status
    ? `<span class="issue issue--sm bam__st${/^adopt/i.test(status) ? " bam__st--adopted" : ""}">${escapeHtml(capitalise(status))}</span>`
    : '<span class="issue issue--sm bam__st bam__st--unknown">Sort pas encore connu</span>';
  return `<li class="bam">
            <p class="bam__t">${link(amendment.url, `Amendement n° ${escapeHtml(amendment.number)}`)} ${fate}</p>
            ${amendment.summary.trim() ? `<p class="bam__s">${escapeHtml(shorten(amendment.summary))}</p>` : ""}
            ${moved}
            ${moves}
            ${authors}
          </li>`;
}

function amendmentsSection(page: MissionPage, parties: Map<string, Party>): string {
  if (!page.budgets.length) return "";
  const blocks = page.budgets.map((budget, index) => {
    // The scale is the initial bill's credits: a rectifying bill moves credits of another law.
    const scale = isFinanceBill({ procedure: "", title: budget.title })
      ? page.credits.find((row) => row.year === budget.year && row.stage === "plf")?.cp || null
      : null;
    const title = budget.title || `Budget ${budget.year}`;
    const count = budget.amendments.length;
    const summary = budget.hidden > 0
      ? `Les ${count} amendements les plus récents`
      : count > 1 ? `Les ${count} amendements` : "L'amendement";
    const more = budget.hidden > 0
      ? `<p class="u-mt-4">${budget.hidden} ${budget.hidden > 1 ? "autres amendements" : "autre amendement"} sur cette mission ${budget.hidden > 1 ? "ne sont pas affichés" : "n'est pas affiché"} ici${budget.dossierUrl ? ` : ${link(budget.dossierUrl, "dossier législatif sur le site de l'Assemblée nationale")}` : ""}. Les comptes par groupe les incluent.</p>`
      : "";
    return `<article class="panel${index ? " u-mt-6" : ""}">
        <h3 class="h3"><a href="/texte/${encodeURIComponent(budget.dossierUid)}">${escapeHtml(title)}</a></h3>
        ${budgetKind(title, budget.year) ? `<p class="bkind">${budgetKind(title, budget.year)}</p>` : ""}
        ${groupTable(budget, parties)}
        <details class="acc u-mt-4"${index === 0 ? " open" : ""}>
          <summary><span>${summary}</span>${icon("down")}</summary>
          <ol class="acc__body bams">${budget.amendments.map((amendment) => amendmentRow(amendment, scale, parties)).join("")}</ol>
        </details>
        ${more}
      </article>`;
  });
  return section("h-amendements", "Ce que les député·es ont proposé",
    `Les amendements qui modifient les crédits de cette mission (état B du projet de loi de finances), le budget le plus récent d'abord. Les groupes sont rangés par sigle ; les amendements, du plus récent au plus ancien (au plus ${AMENDMENTS_SHOWN} par budget), les amendements identiques montrés une fois avec tous leurs auteur·rices.`,
    `<div class="bnote u-mt-6"><p><b>Déplacer des crédits, qu'est-ce que c'est ?</b> Un·e député·e ne peut pas augmenter les crédits d'une mission (article 40 de la Constitution). Pour financer une idée, son amendement retire de l'argent à un ou plusieurs programmes de la mission pour le donner à d'autres. Le montant indiqué est la somme déplacée, pas une dépense nouvelle.</p></div>
      <div class="u-mt-6">${blocks.join("")}</div>`);
}

function sources(page: MissionPage): string {
  const lines: string[] = [];
  if (page.credits.length) lines.push("Crédits : fichiers des projets et lois de finances et de leur exécution, publiés sur budget.gouv.fr (chaque montant renvoie à son fichier).");
  if (page.charges.length || page.purpose) lines.push(`Charges et présentation de la mission : compte général de l'État, certifié par la Cour des comptes (${link(ACCOUNTS_URL, "balances des comptes de l'État")}, data.economie.gouv.fr).`);
  if (page.indicators.length) lines.push(`Objectifs et résultats : projets et rapports annuels de performances (${performanceLinks()}).`);
  if (page.notes.length) lines.push('Notes et recommandations : <a href="https://www.ccomptes.fr" target="_blank" rel="noopener">Cour des comptes</a>.');
  if (page.budgets.length) lines.push("Amendements : Assemblée nationale (chaque amendement renvoie à sa page officielle).");
  return sourcesSection(lines, `budget:${page.slug}`);
}

export function renderMissionPage(page: MissionPage, options: { share?: MissionShare | null; bundle?: DashboardBundle | null } = {}): string {
  const parties = partiesOf(options.bundle || null);
  return [
    iconSprite(ICONS),
    hero(page, options.share || null),
    purposeSection(page),
    creditsSection(page),
    chargesSection(page),
    indicatorsSection(page),
    courtSection(page),
    amendmentsSection(page, parties),
    sources(page),
  ].filter(Boolean).join("\n");
}

// ---------- Pages ----------

function notFound(html: string): string {
  const head = '<title>Fiche introuvable · Hemiscope</title>\n    <meta name="robots" content="noindex" />';
  return html.replace(HEAD_SLOT, head).replace(FICHE_SLOT, notFoundPage());
}

export function withMissionsIndex(
  html: string, shares: BudgetShares | null, baseURL: string, money: PublicMoney | null = null, reports: CourtReport[] = [],
): string {
  if (money) {
    const canonical = `${baseURL}/budget`;
    const head = pageHead({
      title: "Où vont 1 000 € d'argent public",
      description: `D'où vient l'argent public et où il va en ${money.year} : recettes, emprunt, dépenses par grande fonction et budget de l'État, d'après l'Insee et budget.gouv.fr.`,
      canonical,
      index: true,
      image: `${baseURL}/og/budget.png`,
      jsonLd: [breadcrumbLd([["Accueil", `${baseURL}/`], ["Budget", canonical]])],
    });
    return html.replace(HEAD_SLOT, head).replace(FICHE_SLOT, renderPublicMoney(money, shares, reports));
  }
  if (!shares) return notFound(html);
  const canonical = `${baseURL}/budget`;
  const head = pageHead({
    title: "Où vont 1 000 € de dépenses de l'État",
    description: `Sur 1 000 € que l'État prévoit de dépenser en ${shares.year}, la part de chaque mission du budget général, d'après les fichiers officiels de budget.gouv.fr.`,
    canonical,
    index: true,
    image: `${baseURL}/og/budget.png`,
    jsonLd: [breadcrumbLd([["Accueil", `${baseURL}/`], ["Budget de l'État", canonical]])],
  });
  return html.replace(HEAD_SLOT, head).replace(FICHE_SLOT, renderMissionsIndex(shares, reports));
}

export function withMissionPage(
  html: string, page: MissionPage | null, baseURL: string, options: { share?: MissionShare | null; bundle?: DashboardBundle | null } = {},
): string {
  if (!page) return notFound(html);
  const canonical = `${baseURL}/budget/${encodeURIComponent(page.slug)}`;
  const description = `${page.label} : ce que le Parlement a voté, ce que les comptes de l'État enregistrent, les objectifs fixés, les constats de la Cour des comptes et les amendements des député·es.`;
  const years = [...page.credits.map((row) => row.year), ...page.charges.map((row) => row.year)];
  const dataset: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: `Budget de la mission ${page.label}`,
    description,
    url: canonical,
    inLanguage: "fr",
    license: LICENSE,
    creator: { "@type": "Organization", name: "Hemiscope" },
    isBasedOn: [
      ...new Set(page.credits.map((row) => row.sourceUrl).filter((url) => /^https?:\/\//.test(url))),
      ...page.notes.map((note) => note.pdfUrl).filter((url) => /^https?:\/\//.test(url)),
    ],
  };
  if (years.length) dataset.temporalCoverage = `${Math.min(...years)}/${Math.max(...years)}`;
  const head = pageHead({
    title: page.label,
    description,
    canonical,
    index: page.indexable,
    jsonLd: [
      breadcrumbLd([["Accueil", `${baseURL}/`], ["Budget de l'État", `${baseURL}/budget`], [page.label, canonical]]),
      dataset,
    ],
  });
  return html.replace(HEAD_SLOT, head).replace(FICHE_SLOT, renderMissionPage(page, options));
}

// The share of a mission among the 1,000 euros, when it is part of the general budget.
export function missionShare(shares: BudgetShares | null, slug: string): MissionShare | null {
  const item = shares?.items.find((entry) => entry.slug === slug);
  return shares && item ? { per1000: item.per1000, plain: item.plain, year: shares.year, stage: shares.stage } : null;
}
