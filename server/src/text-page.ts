import type { DossierPage, DossierStep, PetitionList, ProcedureFacts, ReadingVote, VoteKind, VotePage } from "./analytics.ts";
import { amendmentListed } from "./amendment-parts.ts";
import type { DashboardBundle } from "./data.ts";
import {
  agree, aiNotice, aiQuotesNotice, authorSummary, breadcrumbLd, frenchDate, groupPositionLabel, hemicycleSvg, icon, iconSprite, notFoundPage, pageHead, resultBar,
  homeOf, sourcesSection, votePath, voteSprite, type Seat,
} from "./fiche-parts.ts";
import type { CourtMention } from "./budget-data.ts";
import { petitionsSection } from "./petitions.ts";
import { factHtml, termButton, textTerms, withSigles } from "./glossary.ts";
import { escapeHtml } from "./mailer.ts";
import {
  chamberMembers, constituencies, constituencyLabel, groupDot, groupedLabel, highlightedTitle, inWords, LISTED_SUMMARY, mark, partiesOf, partyOf, type Party,
} from "./vote-page.ts";

// The proposed change of an amendment, in the list of a text's votes: shortened, the vote page has it whole.
const DISPOSITIF_LISTED = 300;
// Beyond this many votes in a reading, the list leaves the proposed change to each vote's page.
const LONG_READING = 150;

// Server-rendered text page (/texte/<uid>), faithful to the « fiches v2 »
// mockup: where the text stands, who filed it, its shuttle between the two
// chambers, what it provides (AI-written, cited), its votes and what each
// group said. A section whose data is missing is not rendered. Everything is
// in the HTML; fiches.js only adds the group picker and draws the path line.

export const TEXT_PAGE = "texte.html";
const HEAD_SLOT = "<!-- head -->";
const FICHE_SLOT = "<!-- fiche -->";
const CHAMBER_SEATS = 577;
const ICONS = ["arrow", "chev", "check", "x", "ext", "info", "doc", "quote", "mic", "down"];
const CIVILITY = /^(m\.|mme|mlle)\s+/i;
const OTHER_VOTES = "Autres scrutins";

type Quote = { quote: string; author: string; date: string; url: string };
type GroupVote = { date: string; positions: Map<string, VotePage["groups"][number]["position"]> };

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count > 1 ? many : one}`;
}

function time(day: string, options: { short?: boolean } = {}): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `<time datetime="${day}">${escapeHtml(frenchDate(day, options))}</time>` : "";
}

export function personName(name: string): string {
  return name.replace(CIVILITY, "").trim();
}

function quoteSource(item: { author: string; date: string; url: string }): string {
  const name = escapeHtml(personName(item.author));
  const who = item.url ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${name}</a>` : name;
  const when = time(item.date);
  return when ? `${who}, séance du ${when}` : who;
}

// « Proposition de loi », « Projet de loi de finances de l'année »... from the dossier's kind and procedure.
export function textType(page: Pick<DossierPage, "kind" | "procedure">): string {
  const procedure = page.procedure || "";
  const head = page.kind === "projet" ? "Projet" : "Proposition";
  if (/constitutionnelle/i.test(procedure)) return `${head} de loi constitutionnelle`;
  if (/organique/i.test(procedure)) return `${head} de loi organique`;
  if (page.kind === "proposition") return "Proposition de loi";
  if (page.kind === "projet") return /^Projet de loi\b/.test(procedure) ? procedure.replace(/ ordinaire$/, "") : "Projet de loi";
  if (page.kind === "resolution") return "Proposition de résolution";
  return procedure || "Dossier législatif";
}

// The lede: the first sentence of what the text provides, when a description is visible.
export function textLede(page: DossierPage): string {
  const first = page.description?.provides[0]?.text.trim() || "";
  const sentence = first.match(/^.*?[.!?](?=\s|$)/);
  return sentence ? sentence[0] : first;
}

const DEFAULT_DESCRIPTION = "Le parcours, les votes et les débats de ce texte à l'Assemblée nationale.";

function domId(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "-");
}

// ---------- Hero ----------

// « Le texte en bref »: the first paragraphs of the exposé des motifs, quoted as they are and
// attributed like an amendment's « Selon son auteur ». The same block for every text, bill or
// proposition, whatever the author's group; no exposé, no block.
export const BRIEF_TITLE = "Le texte en bref";
export const BRIEF_MORE = "Lire l'exposé des motifs en entier";

export function briefAttribution(motives: NonNullable<DossierPage["motives"]>): string {
  return motives.author === "government" ? "Selon le Gouvernement (exposé des motifs)" : "Selon l'auteur du texte (exposé des motifs)";
}

function briefBlock(page: DossierPage): string {
  const motives = page.motives;
  if (!motives?.paragraphs.length) return "";
  const seen = new Set<string>();
  const url = escapeHtml(motives.url);
  return `<div class="brief" role="group" aria-labelledby="h-bref">
        <h2 class="brief__k" id="h-bref">${BRIEF_TITLE}</h2>
        <p class="brief__who">${escapeHtml(briefAttribution(motives))} :</p>
        <blockquote class="brief__q" cite="${url}">${motives.paragraphs.map((text) => `<p>${withSigles(text, "bref", seen)}</p>`).join("")}</blockquote>
        <p class="brief__more"><a href="${url}" target="_blank" rel="noopener">${escapeHtml(BRIEF_MORE)}</a></p>
      </div>`;
}

export function statusNote(page: DossierPage): string {
  if (page.status.isLaw) return "C'est une loi : elle a été publiée au Journal officiel.";
  if (page.status.rejected) return "Ce n'est pas une loi : le texte a été rejeté lors de son dernier vote sur l'ensemble.";
  if (page.next?.title === "Promulgation") return "Ce n'est pas encore une loi : il reste à la promulguer.";
  return "Ce n'est pas encore une loi : l'Assemblée et le Sénat doivent l'adopter dans les mêmes termes.";
}

// The hero's figures, as [number, label] in plain text.
export function textFigures(page: DossierPage): Array<[string, string]> {
  return [
    page.figures.sinceFiled ? [page.figures.sinceFiled, "depuis le dépôt"] : null,
    page.figures.publicVotes ? [String(page.figures.publicVotes), page.figures.publicVotes > 1 ? "votes publics" : "vote public"] : null,
    page.figures.speakers ? [String(page.figures.speakers), page.figures.speakers > 1 ? "orateur·ices en séance" : "orateur·ice en séance"] : null,
  ].filter((item): item is [string, string] => item !== null);
}

function hero(page: DossierPage): string {
  const theme = page.domain ? `<span class="tag tag--line">${escapeHtml(page.domain.label)}</span>` : "";
  const lede = textLede(page);
  const when = time(page.status.date);
  const figures = textFigures(page);
  const figs = figures.length
    ? `<div class="figs" role="group" aria-label="En chiffres">${figures.map(([n, label]) => `<div><b>${escapeHtml(n)}</b><span>${label}</span></div>`).join("")}</div>`
    : "";
  return `<section class="fhero fhero--nuit thero" data-theme="nuit" aria-labelledby="h-texte">
    <div class="thero__moon" aria-hidden="true"></div>
    <img class="thero__sparks" src="/assets/exclamation.svg" alt="" aria-hidden="true" />
    <div class="wrap fhero__in">
      <nav class="crumb" aria-label="Fil d'Ariane"><a href="/">Accueil</a>${icon("chev")}<a href="/hemicycle?onglet=textes">Textes de loi</a>${icon("chev")}<span class="crumb__x" aria-current="page" title="${escapeHtml(page.title)}">${escapeHtml(page.title)}</span></nav>
      <div class="fhero__tags"><span class="tag tag-lavande">${escapeHtml(textType(page))}</span>${theme}</div>
      <h1 id="h-texte" class="u-mt-4">${highlightedTitle(page.title)}</h1>
      ${lede ? `<p class="fhero__lede">${withSigles(lede, "lede", new Set())}</p>` : ""}
      ${briefBlock(page)}
      <div class="status">
        <span class="status__k">Où en est-il</span>
        <p>${escapeHtml(page.status.label)}${when ? `, le ${when}` : ""}.</p>
        <small>${statusNote(page)}</small>
      </div>
      ${figs}
    </div>
  </section>`;
}

// ---------- Who filed it ----------

// « MR » for Mereana Reid Arbelot: the first letters of the first two words.
export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word.charAt(0)).join("").toUpperCase();
}

export const GOVERNMENT_AUTHOR = "Un projet de loi est déposé par le Gouvernement.";

// « 12 cosignataires, de trois groupes »
export function cosignersLine(page: DossierPage): string {
  const { cosigners, byGroup } = page.authors;
  const groups = byGroup.length ? `, ${byGroup.length === 1 ? "d'un groupe" : `de ${inWords(byGroup.length)} groupes`}` : "";
  return `${plural(cosigners, "cosignataire", "cosignataires")}${groups}`;
}

function authorsSection(page: DossierPage, bundle: DashboardBundle | null, parties: Map<string, Party>): string {
  const seats = constituencies(bundle);
  const people = page.authors.main.map((author) => {
    const seat = author.seat || (author.id ? constituencyLabel(seats.get(author.id)) : "");
    const name = escapeHtml(author.name);
    const link = author.id ? `<a href="/depute/${encodeURIComponent(author.id)}">${name}</a>` : `<b>${name}</b>`;
    const group = author.party ? groupDot(partyOf(parties, author.party)) : "";
    const place = seat ? ` <span class="author__seat">${escapeHtml(seat)}</span>` : "";
    return `<div class="author u-mt-4"><span class="author__av" aria-hidden="true">${escapeHtml(initials(author.name))}</span><div>${link}<br />${group}${place}</div></div>`;
  });
  if (!people.length && page.kind === "projet") {
    people.push(`<div class="author u-mt-4"><span class="author__av" aria-hidden="true">G</span><div><b>Le Gouvernement</b><br /><span class="author__seat">${GOVERNMENT_AUTHOR}</span></div></div>`);
  }
  const { cosigners, byGroup } = page.authors;
  if (!people.length && !cosigners) return "";
  const cos = cosigners
    ? `<div>
          <p class="cos__n">${cosignersLine(page)}</p>
          ${byGroup.length ? `<p class="cos u-mt-4">${byGroup.map((item) => `<span>${groupDot(partyOf(parties, item.party))} ${item.count}</span>`).join("")}</p>` : ""}
        </div>`
    : "";
  return `<section class="fsec authors-sec" aria-labelledby="h-authors">
    <div class="wrap">
      <div class="panel authors">
        <div>
          <h2 class="h3" id="h-authors">Qui l'a déposé</h2>
          ${people.join("")}
        </div>
        ${cos}
      </div>
    </div>
  </section>`;
}

// ---------- Shuttle path ----------

// Two lanes: the Assemblée on top, the Sénat below. The joint committee sits
// with the Sénat lane, the Conseil constitutionnel and the promulgation with
// the Assemblée lane; their own label says where they happen.
function laneOf(chamber: DossierStep["chamber"]): "an" | "sn" {
  return chamber === "SN" || chamber === "CMP" ? "sn" : "an";
}

export function laneLabel(step: { chamber: DossierStep["chamber"]; title: string }): string {
  if (step.chamber === "SN") return "Sénat";
  if (step.chamber === "CMP") return "Assemblée et Sénat";
  if (step.chamber === "CC") return step.title === "Promulgation" ? "Journal officiel" : "Conseil constitutionnel";
  return "Assemblée";
}

function stepHtml(step: DossierStep, column: number, page: DossierPage): string {
  const range = step.end ? `${time(step.date, { short: true })} au ${time(step.end, { short: true })}` : time(step.date, { short: true });
  const when = step.current ? `${range}, vous êtes ici` : step.planned ? `${range}, à venir` : range;
  const vote = step.voteNumber ? `${step.detail ? ". " : ""}<a href="${votePath(step.voteNumber, homeOf(page, step.voteNumber))}">Le vote</a>` : "";
  const result = step.detail || vote ? `<span class="stp__res">${escapeHtml(step.detail)}${vote}</span>` : "";
  const state = step.current ? " stp--now" : step.planned ? " stp--planned" : "";
  return `<div class="stp lane-${laneOf(step.chamber)} stp--c${column}${state}"><span class="stp__dot"></span>`
    + `<span class="stp__lane">${laneLabel(step)}</span><span class="stp__when">${when}</span>`
    + `<span class="stp__what">${escapeHtml(step.title)}</span>${result}</div>`;
}

export function nextLane(page: DossierPage): "an" | "sn" {
  const title = page.next?.title || "";
  if (/^Retour au Sénat/.test(title)) return "sn";
  if (/^Retour à l'Assemblée/.test(title)) return "an";
  const last = page.steps[page.steps.length - 1];
  return last ? laneOf(last.chamber) : "an";
}

export const PATH_TITLE = "Son parcours, de l'Assemblée au Sénat";
export const PATH_LEAD = "Un texte fait des allers-retours entre les deux chambres jusqu'à ce qu'elles l'adoptent dans les mêmes termes. On appelle ça la navette.";

function pathSection(page: DossierPage): string {
  if (!page.steps.length) return "";
  const steps = page.steps.map((step, index) => stepHtml(step, index + 2, page));
  if (page.next) {
    const lane = nextLane(page);
    steps.push(`<div class="stp lane-${lane} stp--c${page.steps.length + 2} stp--next"><span class="stp__dot"></span>`
      + `<span class="stp__lane">${lane === "sn" ? "Sénat" : "Assemblée"}</span><span class="stp__when">À venir</span>`
      + `<span class="stp__what">${escapeHtml(page.next.title)}</span><span class="stp__res">${escapeHtml(page.next.detail)}</span></div>`);
  }
  const source = page.url
    ? `<p class="src u-mt-4">${icon("ext")}<span>Étapes tirées du <a href="${escapeHtml(page.url)}" target="_blank" rel="noopener">dossier législatif de l'Assemblée</a>.</span></p>`
    : "";
  return `<section class="fsec" aria-labelledby="h-parcours">
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h2" id="h-parcours">${PATH_TITLE}</h2>
        <p class="lead">${PATH_LEAD}</p>
      </div>
      <div class="track" data-track>
        <svg class="path" aria-hidden="true"></svg>
        <span class="track__lane lane-row-an" aria-hidden="true">Assemblée</span>
        <span class="track__lane lane-row-sn" aria-hidden="true">Sénat</span>
        ${steps.join("\n        ")}
      </div>
      ${source}
    </div>
  </section>`;
}

// ---------- What the text provides (AI-written, every sentence cited) ----------

export function providesLead(count: number): string {
  return count === 1
    ? "Une mesure, tirée d'une phrase prononcée en séance. Cliquez sur la source pour lire le passage dans le compte rendu officiel."
    : `${capitalise(inWords(count).replace(/^un$/, "une"))} mesures, chacune tirée d'une phrase prononcée en séance. Cliquez sur la source pour lire le passage dans le compte rendu officiel.`;
}

// ---------- The words of the procedure (glossary, R14) ----------

export const WORDS_TITLE = "Les mots de la procédure";
export const WORDS_LEAD = "Touchez un mot : sa définition, et ce qui s'est passé pour ce texte.";

function wordsSection(page: DossierPage, procedure: TextExtras["procedure"]): string {
  if (!procedure) return "";
  const terms = textTerms(procedure);
  if (!terms.length) return "";
  const buttons = terms.map((item) => termButton(item.term.id, item.term.label, "texte", item.facts.map(factHtml)));
  return `<section class="fsec fsec--words" aria-labelledby="h-mots">
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h3" id="h-mots">${WORDS_TITLE}</h2>
        <p class="lead">${WORDS_LEAD}</p>
      </div>
      <p class="gterms">${buttons.join(" ")}</p>
    </div>
  </section>`;
}

function providesSection(page: DossierPage): string {
  const description = page.description;
  if (!description?.provides.length) return "";
  const lead = providesLead(description.provides.length);
  const seen = new Set<string>();
  const items = description.provides.map((item) => {
    const role = item.role ? `, ${escapeHtml(item.role)}` : "";
    const name = escapeHtml(personName(item.author));
    const who = item.url ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${name}</a>` : name;
    const when = time(item.date);
    return `<li class="prov">${icon("check")}<p>${withSigles(item.text, "prevoit", seen)}</p><p class="src">${who}${role}${when ? `, séance du ${when}` : ""}</p></li>`;
  });
  return `<section class="fsec" aria-labelledby="h-clear">
    <div class="wrap clear">
      <div class="fsec__head stick">
        <h2 class="h2" id="h-clear">Ce que prévoit le texte</h2>
        <p class="lead">${lead}</p>
        ${aiNotice(description.generatedOn)}
      </div>
      <ul class="provides panel">${items.join("")}</ul>
    </div>
  </section>`;
}

// ---------- Votes ----------

// Each group's position on the vote, by position, groups in the order of the hemicycle. Sigles
// only: a list of several hundred votes must stay light (the vote page has the colours).
function positionsLine(vote: ReadingVote, parties: Map<string, Party>): string {
  const order = [...parties.keys()];
  const rank = (party: string) => (order.indexOf(party) === -1 ? order.length : order.indexOf(party));
  const parts = (["pour", "contre", "abstention", ""] as const).map((position) => {
    const groups = vote.groups.filter((group) => group.position === position).sort((a, b) => rank(a.party) - rank(b.party));
    if (!groups.length) return "";
    return `<span><b>${groupPositionLabel(position)}</b> ${groups.map((group) => escapeHtml(partyOf(parties, group.party).label)).join(", ")}</span>`;
  }).filter(Boolean);
  return parts.length ? `<p class="vdet__g"><span class="src">Position des groupes :</span> ${parts.join(" ; ")}</p>` : "";
}

// A vote of the list: one line to read, unfolding into what it was about (R16) and each
// group's position, with a link to the page of the vote for each deputy's vote.
function voteRow(vote: ReadingVote, parties: Map<string, Party>, long: boolean): string {
  const body = vote.amendment
    ? amendmentListed(vote.amendment, authorSummary(vote.amendment.summary, LISTED_SUMMARY), long ? 0 : DISPOSITIF_LISTED)
    : "";
  return `<li class="vrow vrow--d" id="v-${vote.number}"><details class="vdet"><summary>${mark(vote.adopted ? "pour" : "contre")}<span class="vrow__t">${groupedLabel(vote.label, vote.amendment, parties)}</span>`
    + `<span class="vrow__m"><span class="issue issue--sm">${vote.adopted ? "Adopté" : "Rejeté"}</span><span><b>${vote.pour}</b> pour, <b>${vote.contre}</b> contre, <b>${vote.abstention}</b> abst.</span></span>${icon("down")}</summary>`
    + `<div class="vdet__b">${body}${positionsLine(vote, parties)}`
    + `<p class="u-mt-4"><a class="more" href="${votePath(vote.number, vote.home)}">Qui a voté quoi au scrutin n° ${vote.number}${icon("arrow")}</a></p></div></details></li>`;
}

export function finalReading(page: DossierPage) {
  return page.readings.find((reading) => reading.final !== null) || null;
}

// The kinds of vote held, in the order of a reading. A vote that fits none of them
// (a request for a suspension, a part of a budget) drops the list rather than leave it incomplete.
function voteKindsClause(page: DossierPage): string {
  const counts = new Map<VoteKind, number>();
  for (const vote of page.readings.flatMap((reading) => reading.votes)) {
    counts.set(vote.kind, (counts.get(vote.kind) || 0) + 1);
  }
  if (!counts.size || counts.has("autre")) return "";
  const named = (kind: VoteKind, one: string, many: string) => {
    const count = counts.get(kind) || 0;
    return count === 0 ? "" : count === 1 ? one : many;
  };
  const parts = [
    named("article", "un article", "les articles"),
    named("amendement", "un amendement", "les amendements"),
    named("motion", "une motion", "des motions"),
  ].filter(Boolean);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} et ${parts[parts.length - 1]}` : parts[0] || "";
  const whole = counts.has("ensemble") ? "l'ensemble du texte" : "";
  if (list && whole) return ` : sur ${list}, puis sur ${whole}`;
  return ` : sur ${list || whole}`;
}

export function votesLead(page: DossierPage): string {
  const total = page.readings.reduce((sum, reading) => sum + reading.votes.length, 0);
  const lectures = page.readings.filter((reading) => reading.label !== OTHER_VOTES).length;
  return lectures
    ? `${plural(total, "vote public", "votes publics")} en ${lectures === 1 ? "une lecture" : `${inWords(lectures)} lectures`}${voteKindsClause(page)}.`
    : `${plural(total, "vote public", "votes publics")} sur ce texte.`;
}

function votesSection(page: DossierPage, parties: Map<string, Party>): string {
  if (!page.readings.length) return "";
  const lead = votesLead(page);
  const reading = finalReading(page);
  const final = reading?.final;
  const card = reading && final
    ? `<article class="panel final" aria-labelledby="h-final">
          <div class="fhero__tags"><span class="tag tag-lavande">Vote sur l'ensemble du texte</span></div>
          <h3 class="h3" id="h-final">${escapeHtml(reading.label)}, ${time(reading.date)}</h3>
          ${resultBar({ pour: final.pour, contre: final.contre, abstention: final.abstention, nonVotants: 0, exprimes: final.pour + final.contre })}
          <div class="counts">
            <div><b>${mark("pour", true)}${final.pour}</b><span>pour</span></div>
            <div><b>${mark("contre", true)}${final.contre}</b><span>contre</span></div>
            <div><b>${mark("abstention", true)}${final.abstention}</b><span>${agree(final.abstention, "abstention", "abstentions")}</span></div>
          </div>
          <p class="final__foot"><span class="issue outcome">${final.adopted ? `${icon("check")}Adopté` : `${icon("x")}Rejeté`}</span><a class="more" href="${votePath(final.number, homeOf(page, final.number))}">Le vote expliqué, groupe par groupe${icon("arrow")}</a></p>
        </article>`
    : "";
  const lists = page.readings.map((item, index) => `<details class="acc"${index === 0 ? " open" : ""}>
            <summary><span class="h3">${escapeHtml(item.label)}</span>${icon("down")}<span class="acc__sub">${time(item.date)}, ${plural(item.votes.length, "vote", "votes")}</span></summary>
            <ol class="vlist acc__body">${item.votes.map((vote) => voteRow(vote, parties, item.votes.length > LONG_READING)).join("")}</ol>
          </details>`);
  return `<section class="fsec" aria-labelledby="h-votes">
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h2" id="h-votes">Les votes sur ce texte</h2>
        <p class="lead">${lead}</p>
      </div>
      <div class="votes u-mt-8">
        ${card}
        <div>${lists.join("")}</div>
      </div>
    </div>
  </section>`;
}

// ---------- What each group said (AI-chosen quotes) ----------

// The chamber's groups in the order of the hemicycle, with their current seats.
export function chamberGroups(bundle: DashboardBundle | null): Array<{ party: string; seats: number }> {
  return chamberMembers(bundle).map((group) => ({ party: group.party, seats: group.members.length }));
}

function quoteFigure(item: Quote, cls: string): string {
  return `<figure class="${cls}"><blockquote>${escapeHtml(item.quote)}</blockquote><figcaption>${quoteSource(item)}</figcaption></figure>`;
}

function groupVote(party: string, vote: GroupVote | null): string {
  if (!vote || !vote.positions.has(party)) return "";
  const position = vote.positions.get(party) || "";
  const label = `${position && position !== "aucun" ? mark(position) : ""}<b>${groupPositionLabel(position)}</b>`;
  return `<span class="gvote">Vote le ${escapeHtml(frenchDate(vote.date, { short: true }))}&nbsp;: ${label}</span>`;
}

function groupPanel(party: Party, id: string, said: { these: Quote[]; arguments: Quote[]; mesures: Quote[] } | undefined, vote: GroupVote | null): string {
  const key = domId(id);
  const head = `<div class="gpanel__head"><h3 id="gh-${key}">${groupDot(party)}<small>${escapeHtml(party.name)}</small></h3>${groupVote(id, vote)}</div>`;
  const these = said?.these || [];
  const args = said?.arguments || [];
  const asks = said?.mesures || [];
  let body: string;
  if (!these.length && !args.length && !asks.length) {
    const known = vote?.positions.has(id) ? " Seul son vote est connu." : "";
    body = `<p class="gnone">Aucune citation de ce groupe n'a été retenue dans les débats de ce texte.${known}</p>`;
  } else {
    const position = these.length
      ? `<div><p class="gk">${icon("quote")}Sa position</p>${these.map((item) => quoteFigure(item, "gpos")).join("")}</div>`
      : "";
    const argued = args.length ? `<p class="gk">${icon("mic")}Ses arguments</p>${args.map((item) => quoteFigure(item, "garg")).join("")}` : "";
    const asked = asks.length
      ? `<p class="gk${args.length ? " u-mt-4" : ""}">${icon("doc")}Ce qu'il demande</p>${asks.map((item) => quoteFigure(item, "garg gask")).join("")}`
      : "";
    const right = argued || asked ? `<div class="gargs">${argued}${asked}</div>` : "";
    body = `<div class="gpanel__body">${position}${right}</div>`;
  }
  return `<article class="gpanel" data-theme="glace" id="gp-${key}" data-party="${escapeHtml(id)}" aria-labelledby="gh-${key}">${head}${body}</article>`;
}

function groupsSection(page: DossierPage, bundle: DashboardBundle | null, parties: Map<string, Party>, vote: GroupVote | null): string {
  const said = page.description?.groups || [];
  if (!said.length) return "";
  const byGroup = new Map(said.map((item) => [item.group, item]));
  const chamber = chamberGroups(bundle);
  const ids = chamber.map((group) => group.party);
  for (const item of said) if (!ids.includes(item.group)) ids.push(item.group);

  const seats: Seat[] = [];
  for (const group of chamber) {
    const party = partyOf(parties, group.party);
    for (let k = 0; k < group.seats; k++) seats.push({ position: "seat", party: group.party, title: `${party.label}, ${plural(group.seats, "député·e", "député·es")}` });
  }
  while (seats.length < CHAMBER_SEATS) seats.push({ position: "vac", party: "", title: "Siège vacant" });
  const hemi = chamber.length
    ? `<figure class="gpick__hemi">
          ${hemicycleSvg(seats.slice(0, CHAMBER_SEATS), { rows: 12, r0: 0.34, size: 0.05, label: "Hémicycle : un point par siège, les groupes rangés de gauche à droite." })}
          <figcaption class="gpick__cap" data-picker-only hidden>Touchez un groupe dans l'hémicycle ou dans la liste</figcaption>
        </figure>`
    : "";
  const buttons = ids.map((id) => `<button type="button" class="gtab" aria-pressed="false" data-party="${escapeHtml(id)}" aria-controls="gp-${domId(id)}">${groupDot(partyOf(parties, id))}</button>`);
  const voteNote = vote ? `, à côté du vote du groupe le ${escapeHtml(frenchDate(vote.date))}` : "";
  return `<section class="fsec fsec--band nuit noisy groupsec" data-theme="nuit" aria-labelledby="h-groups">
    <img class="fx gbubble" src="/assets/bulle.webp" alt="" aria-hidden="true" />
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h2" id="h-groups">Ce que chaque groupe en a dit</h2>
        <p class="lead">La même grille pour tous : sa position, ses arguments, ce qu'il demande. Uniquement des citations exactes du compte rendu des débats${voteNote}.</p>
      </div>
      <div class="gpick" data-group-picker>
        ${hemi}
        <div class="gtabs" role="group" aria-label="Choisir un groupe" data-picker-only hidden>${buttons.join("")}</div>
        <div class="gpanels">${ids.map((id) => groupPanel(partyOf(parties, id), id, byGroup.get(id), vote)).join("")}</div>
      </div>
      ${aiQuotesNotice()}
    </div>
  </section>`;
}

// ---------- The question that divided the chamber ----------

export function debateQuestions(page: DossierPage) {
  return (page.description?.questions || []).filter((item) => item.question && item.positions.length);
}

export function debateTitle(count: number): string {
  return count > 1 ? "Les questions qui ont partagé l'hémicycle" : "La question qui a partagé l'hémicycle";
}

export function debateLead(item: { positions: Array<{ group: string }> }): string {
  const groups = new Set(item.positions.map((position) => position.group)).size;
  return groups === 1
    ? "Un groupe y répond. Nous ne résumons pas : lisez-le."
    : `${capitalise(inWords(groups))} groupes y répondent différemment. Nous ne résumons pas : lisez-les.`;
}

function debateSection(page: DossierPage, parties: Map<string, Party>): string {
  const questions = debateQuestions(page);
  if (!questions.length) return "";
  const blocks = questions.map((item, index) => {
    const lead = debateLead(item);
    const cites = item.positions.map((position) =>
      `<figure class="cite"><blockquote>${escapeHtml(position.quote)}</blockquote><figcaption>${groupDot(partyOf(parties, position.group))}${quoteSource(position)}</figcaption></figure>`);
    const title = index === 0
      ? `<h2 class="h2" id="h-debate">${debateTitle(questions.length)}</h2>`
      : "";
    return `<div class="debate${index ? " u-mt-8" : ""}">
        <div class="fsec__head stick">
          ${title}
          <h3 class="debate__q">${escapeHtml(item.question)}</h3>
          <p class="lead">${lead}</p>
        </div>
        <div class="debate__list">${cites.join("")}</div>
      </div>`;
  });
  return `<section class="fsec fsec--band" aria-labelledby="h-debate">
    <div class="wrap">
      ${blocks.join("\n      ")}
      ${aiQuotesNotice()}
    </div>
  </section>`;
}

// ---------- Budget: the missions of a finance bill, the Cour des comptes in the debate ----------

export type TextExtras = {
  procedure?: ProcedureFacts | null;
  court?: { total: number; items: CourtMention[]; amendments: number } | null;
  missions?: Array<{ slug: string; label: string }> | null;
  // The petitions filed with the committee of the text's domain (petitions.ts), once published.
  petitions?: PetitionList | null;
};

// An initial finance bill (not an amending, end-of-management, approval or social security bill) votes the credits of the budget's missions.
export function isFinanceBill(page: Pick<DossierPage, "procedure" | "title">): boolean {
  return /^projet de loi de finances pour\b/i.test((page.title || "").trim());
}

export const MISSIONS_TITLE = "Les missions de ce budget";
export const MISSIONS_LEAD = "Le budget général de l'État se découpe en missions. Pour chacune : ce que le Parlement a voté, ce que les comptes de l'État enregistrent, ce que la Cour des comptes a constaté et les amendements déposés.";
export const MISSIONS_INDEX = "Où vont 1 000 € de dépenses de l'État";

export function hasMissionsSection(page: Pick<DossierPage, "procedure" | "title">, missions: TextExtras["missions"]): missions is Array<{ slug: string; label: string }> {
  return isFinanceBill(page) && Boolean(missions?.length);
}

function missionsSection(page: DossierPage, missions: TextExtras["missions"]): string {
  if (!hasMissionsSection(page, missions)) return "";
  const items = missions.map((mission) => `<li><a href="/budget/${encodeURIComponent(mission.slug)}">${escapeHtml(mission.label)}</a></li>`);
  return `<section class="fsec" aria-labelledby="h-missions">
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h2" id="h-missions">${MISSIONS_TITLE}</h2>
        <p class="lead">${MISSIONS_LEAD}</p>
      </div>
      <ul class="missions panel u-mt-6">${items.join("")}</ul>
      <p class="u-mt-4"><a class="more" href="/budget">${MISSIONS_INDEX}${icon("arrow")}</a></p>
    </div>
  </section>`;
}

// The tag of a sentence naming a regional or territorial chamber of accounts (or an overseas court of accounts).
export const CRTC_LABEL = "Juridiction financière régionale ou territoriale";

// One quoted sentence naming the Cour (or a regional chamber), with its speaker and sitting.
export function courtQuote(item: CourtMention, parties: Map<string, Party> | null): string {
  const chamber = item.body === "crtc" ? `<span class="tag tag--line">${CRTC_LABEL}</span> ` : "";
  const group = parties && item.party ? `${groupDot(partyOf(parties, item.party))} ` : "";
  const who = item.author ? `${group}${escapeHtml(personName(item.author))}, ` : "";
  const when = time(item.date);
  const sitting = when ? `séance du ${when}` : "séance";
  const source = item.url ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${sitting}</a>` : sitting;
  return `<figure class="cite"><blockquote>${escapeHtml(item.quote)}</blockquote><figcaption>${chamber}${who}${source}</figcaption></figure>`;
}

export const COURT_TITLE = "La Cour des comptes dans ce débat";
export const COURT_METHOD = "Phrases repérées automatiquement dans le compte rendu, citées telles quelles.";

// Plain text: how many sentences of the debate and how many amendments name the Cour.
export function courtLead(court: { total: number; items: unknown[]; amendments: number }): string {
  const said = court.total
    ? `${plural(court.total, "phrase des débats en séance cite", "phrases des débats en séance citent")} la Cour des comptes ou une chambre régionale des comptes`
    : "Aucune phrase des débats en séance ne cite la Cour des comptes";
  const amendments = court.amendments === 1 ? "d'un amendement" : `de ${court.amendments} amendements`;
  const filed = court.amendments
    ? (court.total ? `, comme l'exposé ${amendments}` : `, mais l'exposé ${amendments} la cite`)
    : "";
  const shown = court.items.length < court.total ? ` Les ${court.items.length} plus récentes :` : "";
  return `${said}${filed}.${shown}`;
}

export function hasCourtSection(court: TextExtras["court"]): court is NonNullable<TextExtras["court"]> {
  return Boolean(court && (court.total || court.amendments));
}

function courtSection(court: TextExtras["court"], parties: Map<string, Party>): string {
  if (!hasCourtSection(court)) return "";
  return `<section class="fsec" aria-labelledby="h-cour">
    <div class="wrap two">
      <div class="fsec__head stick">
        <h2 class="h2" id="h-cour">${COURT_TITLE}</h2>
        <p class="lead">${escapeHtml(courtLead(court))}</p>
        <p class="src">${COURT_METHOD} <a href="/methode">Notre méthode</a></p>
      </div>
      ${court.items.length ? `<div class="debate__list">${court.items.map((item) => courtQuote(item, parties)).join("")}</div>` : ""}
    </div>
  </section>`;
}

// ---------- Sources ----------

// Days of the sittings the AI-chosen passages come from, oldest first.
export function quotedDays(page: DossierPage): string[] {
  const description = page.description;
  if (!description) return [];
  const dates = new Set<string>();
  for (const item of description.provides) dates.add(item.date);
  for (const question of description.questions) for (const position of question.positions) dates.add(position.date);
  for (const group of description.groups) for (const item of [...group.these, ...group.arguments, ...group.mesures]) dates.add(item.date);
  return [...dates].filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)).sort();
}

function sources(page: DossierPage): string {
  const dossier = page.url ? `<a href="${escapeHtml(page.url)}" target="_blank" rel="noopener">dossier législatif</a> et scrutins publics de l'Assemblée nationale` : "scrutins publics de l'Assemblée nationale";
  const lines = [`Parcours, auteurs et votes : ${dossier}.`];
  if (page.motives) lines.push(`Le texte en bref : <a href="${escapeHtml(page.motives.url)}" target="_blank" rel="noopener">exposé des motifs</a> du texte déposé, cité mot pour mot.`);
  const description = page.description;
  if (description) {
    const days = quotedDays(page).map((day) => time(day));
    const list = days.length > 1 ? `${days.slice(0, -1).join(", ")} et du ${days[days.length - 1]}` : days[0];
    lines.push(days.length
      ? `Citations : comptes rendus ${days.length > 1 ? "des séances" : "de la séance"} du ${list}. Le compte rendu officiel fait foi.`
      : "Citations : comptes rendus des séances. Le compte rendu officiel fait foi.");
  } else {
    lines.push("Le compte rendu officiel fait foi.");
  }
  return sourcesSection(lines, `texte:${page.uid}`);
}

function groupVoteOf(vote: VotePage | null): GroupVote | null {
  if (!vote) return null;
  return { date: vote.date, positions: new Map(vote.groups.map((group) => [group.party, group.position])) };
}

// finalVote: the vote on the whole text of the latest reading, for each group's position.
export function renderTextPage(page: DossierPage, bundle: DashboardBundle | null, finalVote: VotePage | null = null, extras: TextExtras = {}): string {
  const parties = partiesOf(bundle);
  const vote = groupVoteOf(finalVote);
  return [
    voteSprite(),
    iconSprite(ICONS),
    hero(page),
    authorsSection(page, bundle, parties),
    pathSection(page),
    wordsSection(page, extras.procedure),
    providesSection(page),
    votesSection(page, parties),
    missionsSection(page, extras.missions),
    groupsSection(page, bundle, parties, vote),
    debateSection(page, parties),
    courtSection(extras.court, parties),
    petitionsSection(extras.petitions ?? null),
    sources(page),
  ].filter(Boolean).join("\n");
}

// The vote whose group positions the page shows, if any.
export function finalVoteNumber(page: DossierPage): number | null {
  return finalReading(page)?.final?.number ?? null;
}

function isAdopted(page: DossierPage): boolean {
  return page.status.isLaw || page.readings.some((reading) => reading.final?.adopted);
}

export function withTextPage(
  html: string, page: DossierPage | null, bundle: DashboardBundle | null, baseURL: string, finalVote: VotePage | null = null,
  extras: TextExtras = {},
): string {
  if (!page) {
    const head = '<title>Fiche introuvable · Hemiscope</title>\n    <meta name="robots" content="noindex" />';
    return html.replace(HEAD_SLOT, head).replace(FICHE_SLOT, notFoundPage());
  }
  const canonical = `${baseURL}/texte/${encodeURIComponent(page.uid)}`;
  const description = textLede(page) || DEFAULT_DESCRIPTION;
  const law: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Legislation",
    name: page.title,
    url: canonical,
    legislationIdentifier: page.uid,
    legislationType: textType(page),
    inLanguage: "fr",
  };
  if (page.filedOn) law.legislationDate = page.filedOn;
  if (isAdopted(page)) law.legislationPassedBy = { "@type": "Organization", name: "Assemblée nationale" };
  if (page.url) law.sameAs = page.url;
  const head = pageHead({
    title: page.title,
    description,
    canonical,
    index: page.indexable,
    markdown: `${canonical}.md`,
    image: `${baseURL}/og/texte/${encodeURIComponent(page.uid)}.png`,
    jsonLd: [
      breadcrumbLd([
        ["Accueil", `${baseURL}/`],
        ["Textes de loi", `${baseURL}/hemicycle?onglet=textes`],
        [page.title, canonical],
      ]),
      law,
    ],
  });
  return html.replace(HEAD_SLOT, head).replace(FICHE_SLOT, renderTextPage(page, bundle, finalVote, extras));
}
