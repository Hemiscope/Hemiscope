import type { DeputyPage, DeputyVote } from "./analytics.ts";
import type { DashboardBundle } from "./data.ts";
import {
  breadcrumbLd, frenchDate, groupPositionLabel, hemicycleSpots, hemicycleSvg, icon, iconSprite, notFoundPage, pageHead, sourcesSection, voteSprite,
  type Seat, type VotePosition,
} from "./fiche-parts.ts";
import type { CourtMention } from "./budget-data.ts";
import { escapeHtml } from "./mailer.ts";
import { ANALYSIS_SELECTOR, analysisSections, DEPUTY_THEME_MIN, themeSection, themeShare, type DeputyAnalysis, type ThemeInfo } from "./deputy-analysis.ts";
import { COURT_METHOD, courtQuote } from "./text-page.ts";
import { chamberMembers, constituencies, constituencyLabel, groupDot, inWords, mark, partiesOf, partyOf, type Party } from "./vote-page.ts";

// Server-rendered deputy page (/depute/<id>), faithful to the « fiches v2 »
// mockup: who she or he is and where she or he sits, three markers of activity
// in the chamber computed the same way for everyone, the topics, the votes on
// whole texts, the votes against the group, the latest filed text and the
// latest speeches. A section whose data is missing is not rendered. The page
// is the same for every visitor: the follow state is read by fiches.js.

export const DEPUTY_PAGE = "depute.html";
const HEAD_SLOT = "<!-- head -->";
const FICHE_SLOT = "<!-- fiche -->";
const CHAMBER_SEATS = 577;
const ICONS = ["chev", "ext", "pin", "bell", "check", "info", "arrow"];
const HONORIFICS = new Set(["m", "mme", "mlle", "mr", "dr"]);
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
// Geometry of the mockup's hemicycle; the deputy's own seat is drawn larger.
const HEMI = { rows: 14, r0: 0.3, size: 0.042 };
const OWN_SEAT_SCALE = 1.7;

const POSITION_LABEL: Record<VotePosition, string> = {
  pour: "Pour",
  contre: "Contre",
  abstention: "Abstention",
  nv: "N'a pas voté",
  vac: "Siège vacant",
};

// Agreement follows the civility of the official name, and only it.
export type Voice = { subject: string; pronoun: string; deputy: string; former: string; object: string };

export function voiceOf(name: string): Voice {
  const first = (name.trim().split(/\s+/)[0] || "").toLowerCase().replace(/\./g, "");
  if (first === "mme" || first === "mlle") {
    return { subject: "Elle", pronoun: "elle", deputy: "députée", former: "Ancienne députée", object: "la" };
  }
  if (first === "m") {
    return { subject: "Il", pronoun: "il", deputy: "député", former: "Ancien député", object: "le" };
  }
  return { subject: "Elle ou il", pronoun: "elle ou il", deputy: "député·e", former: "Ancien·ne député·e", object: "la ou le" };
}

// Same rule as nameParts() in app.js: the name without its civility.
export function displayName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  let index = 0;
  while (index < parts.length && HONORIFICS.has(parts[index].toLowerCase().replace(/\./g, ""))) index++;
  return parts.slice(index).join(" ") || name.trim();
}

// Same wording as pageTitle() in app.js for a deputy.
export function deputyTitle(page: Pick<DeputyPage, "name">): string {
  return `Ce que dit ${displayName(page.name)} à l'Assemblée nationale`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count > 1 ? many : one}`;
}

export function percent(share: number): number {
  return Math.max(0, Math.min(100, Math.round(share * 100)));
}

export function monthYear(day: string): string {
  const [year, month] = day.split("-").map(Number);
  return year && month ? `${MONTHS[month - 1]} ${year}` : "";
}

function time(day: string, text: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `<time datetime="${day}">${escapeHtml(text)}</time>` : escapeHtml(text);
}

export function officialUrl(page: DeputyPage): string {
  return `https://www.assemblee-nationale.fr/dyn/deputes/${encodeURIComponent(page.acteurId)}`;
}

export type Bundled = { current: boolean; place: number | null; constituency: string };

// The bundle's official mandate decides whether the deputy still sits; the
// analytics view's own guess is only used when the bundle says nothing.
export function bundled(page: DeputyPage, bundle: DashboardBundle | null): Bundled {
  type Person = { id: string; place?: number | null; seat?: { current?: boolean } | null };
  const person = ((bundle?.politicians || []) as Person[]).find((item) => item.id === page.id);
  const current = typeof person?.seat?.current === "boolean" ? person.seat.current : page.current;
  const place = typeof person?.place === "number" && person.place > 0 ? person.place : null;
  return { current, place, constituency: constituencyLabel(constituencies(bundle).get(page.id)) };
}

// ---------- Hero ----------

function thirdOf(angle: number): string {
  if (angle > (2 * Math.PI) / 3) return "à gauche";
  if (angle < Math.PI / 3) return "à droite";
  return "au centre";
}

// The hemicycle of the deputy page: seats to draw, decoration over the own
// seat, caption (trusted HTML) and the plain-text description of the seat.
export function seatLayout(
  page: DeputyPage, bundle: DashboardBundle | null, parties: Map<string, Party>, voice: Voice, mandate: Bundled,
): { drawn: Seat[]; extra: string; caption: string; label: string } | null {
  const name = displayName(page.name);
  const own = partyOf(parties, page.party);
  const chamber = chamberMembers(bundle, mandate.current ? [page.id] : []);
  const seats: Seat[] = [];
  let mine = -1;
  for (const group of chamber) {
    const party = partyOf(parties, group.party);
    for (const member of group.members) {
      if (member.id === page.id) {
        mine = seats.length;
        seats.push({ position: "pour", party: group.party, title: `${name} (${party.label})`, highlight: true, scale: OWN_SEAT_SCALE });
      } else {
        seats.push({ position: "seat", party: group.party, title: `${displayName(member.name)} (${party.label})`, cls: group.party === page.party ? "is-group" : "" });
      }
    }
  }
  if (!seats.length) return null;
  while (seats.length < CHAMBER_SEATS) seats.push({ position: "vac", party: "", title: "Siège vacant" });
  const drawn = seats.slice(0, CHAMBER_SEATS);

  let caption: string;
  let label: string;
  let extra = "";
  if (mine >= 0 && mine < CHAMBER_SEATS) {
    const spots = hemicycleSpots(CHAMBER_SEATS, HEMI);
    const spot = spots[mine];
    // The sparks point at the seat, as in the mockup (placed in SVG units: no style attribute).
    const side = HEMI.size * OWN_SEAT_SCALE;
    // A nested viewport in pixel-like units: Chrome rasterises an <image> at its user-space size.
    extra = `<svg class="seat__fx" x="${(spot.x - side / 2 - 0.118).toFixed(4)}" y="${(spot.y - side / 2 - 0.139).toFixed(4)}" width="0.14" height="0.14" viewBox="0 0 40 40" aria-hidden="true"><image href="/assets/exclamation.svg" width="40" height="40"/></svg>`;
    if (mandate.place !== null) {
      const third = thirdOf(spot.a);
      caption = `<i aria-hidden="true"></i>Sa place, avec son groupe, ${third} de l'hémicycle`;
      label = `Sa place dans l'hémicycle : ${voice.pronoun} siège avec le groupe ${own.label}, ${third}.`;
    } else {
      caption = `<i aria-hidden="true"></i>Son siège, en fin de son groupe : son numéro de place n'est pas publié`;
      label = `Hémicycle : ${voice.pronoun} siège avec le groupe ${own.label}, son numéro de place n'est pas publié.`;
    }
  } else {
    const inChamber = chamber.some((group) => group.party === page.party);
    caption = inChamber
      ? `${capitalise(voice.pronoun)} ne siège plus. Son ancien groupe, ${escapeHtml(own.label)}, en lavande`
      : `${capitalise(voice.pronoun)} ne siège plus à l'Assemblée`;
    label = `Hémicycle actuel. ${capitalise(voice.pronoun)} ne siège plus à l'Assemblée.`;
  }
  return { drawn, extra, caption, label };
}

function seatFigure(page: DeputyPage, bundle: DashboardBundle | null, parties: Map<string, Party>, voice: Voice, mandate: Bundled): string {
  const layout = seatLayout(page, bundle, parties, voice, mandate);
  if (!layout) return "";
  return `<figure class="seat">
        ${hemicycleSvg(layout.drawn, { ...HEMI, label: layout.label, extra: layout.extra })}
        <figcaption class="seat__cap">${layout.caption}</figcaption>
      </figure>`;
}

function hero(page: DeputyPage, bundle: DashboardBundle | null, parties: Map<string, Party>, voice: Voice, mandate: Bundled, theme: ThemeInfo | null = null): string {
  const name = displayName(page.name);
  const party = partyOf(parties, page.party);
  const former = mandate.current ? "" : `<div class="fhero__tags"><span class="tag tag--line">${voice.former}</span></div>`;
  const place = mandate.constituency
    ? `<span class="dhero__place">${icon("pin")}${escapeHtml(mandate.constituency)}</span>`
    : "";
  const off = "Suivre son activité";
  const on = `Vous ${voice.object} suivez`;
  // A former deputy no longer speaks nor votes: nothing to follow.
  const follow = mandate.current
    ? `<button class="follow" type="button" data-follow="${escapeHtml(page.id)}" aria-pressed="false" data-label-on="${escapeHtml(on)}" data-label-off="${off}">${icon("bell")}<span>${off}</span></button>`
    : "";
  const followNote = mandate.current
    ? `<p class="dhero__note">Un e-mail quand ${voice.pronoun} prend la parole ou vote. Il suffit d'un compte gratuit, désinscription en un clic.</p>
        <p class="dhero__note follow__msg" role="status" data-follow-message hidden></p>`
    : "";
  return `<section class="fhero fhero--nuit dhero" data-theme="nuit" aria-labelledby="h-dep">
    <div class="wrap fhero__in dhero__grid">
      <div>
        <nav class="crumb" aria-label="Fil d'Ariane"><a href="/">Accueil</a>${icon("chev")}<a href="/hemicycle?onglet=depute">Député·es</a>${icon("chev")}${theme
          ? `<a href="/depute/${encodeURIComponent(page.id)}">${escapeHtml(name)}</a>${icon("chev")}<span class="crumb__x" aria-current="page">${escapeHtml(theme.label)}</span>`
          : `<span class="crumb__x" aria-current="page">${escapeHtml(name)}</span>`}</nav>
        ${former}
        <h1 id="h-dep">${escapeHtml(name)}</h1>
        <div class="dhero__who">
          <span>${groupDot(party)} <span class="muted">${escapeHtml(party.name)}</span></span>
          ${place}
        </div>
        <div class="fhero__actions">
          ${follow}
          <a class="btn btn--glace" href="${escapeHtml(officialUrl(page))}" target="_blank" rel="noopener">Sa fiche à l'Assemblée${icon("ext")}</a>
        </div>
        ${followNote}
      </div>
      ${seatFigure(page, bundle, parties, voice, mandate)}
    </div>
  </section>`;
}

// ---------- Three markers ----------

function meter(share: number): string {
  return `<div class="meter" aria-hidden="true"><svg><rect width="${percent(share)}%" height="100%" rx="4"/></svg></div>`;
}

// The three markers in plain text: section title and one sentence each.
export function activityTexts(page: DeputyPage, voice: Voice, firstDate: string): { title: string; spoke: string; group: string; held: string } {
  const { speeches, sittings, moreActiveThan, withGroup, finals } = page.activity;
  const since = monthYear(firstDate);
  const spoke = speeches
    ? `en ${plural(sittings, "séance", "séances")}.${moreActiveThan !== null ? ` ${voice.subject} a pris la parole plus souvent que ${Math.floor(moreActiveThan * 100)} % des député·es.` : ""}`
    : `${voice.subject} n'a pas pris la parole en séance.`;
  const group = withGroup
    ? `${voice.subject} a voté comme la majorité de son groupe dans ${percent(withGroup.share)} % des cas comparables.`
    : "Aucun de ses votes n'est comparable à celui de son groupe.";
  const first = monthYear(finals.since);
  const from = first ? `depuis son premier vote, en ${first}` : "depuis son premier vote";
  const held = finals.held > 1
    ? `${voice.subject} a pris part à ${finals.took} des ${finals.held} votes finaux tenus ${from}.`
    : finals.held === 1
      ? `${voice.subject} ${finals.took ? "a pris part au" : "n'a pas pris part au"} seul vote final tenu ${from}.`
      : `Aucun vote final n'a été tenu ${from}.`;
  return { title: `Son activité en séance${since ? `, depuis ${since}` : ""}`, spoke, group, held };
}

export const ACTIVITY_LEAD = "Trois repères, calculés de la même façon pour les 577 député·es. Ils ne disent rien du travail en commission ni en circonscription.";

function activitySection(page: DeputyPage, voice: Voice, firstDate: string): string {
  const { speeches, moreActiveThan, votes, withGroup, finals } = page.activity;
  const { title, spoke, group, held } = activityTexts(page, voice, firstDate);
  return `<section class="fsec" aria-labelledby="h-nums">
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h2" id="h-nums">${title}</h2>
        <p class="lead">${ACTIVITY_LEAD}</p>
      </div>
      <div class="nums">
        <div class="num">
          <span class="num__k">Prises de parole</span>
          <span class="num__v">${speeches}</span>
          <p>${spoke}</p>
          ${meter(moreActiveThan ?? 0)}
        </div>
        <div class="num">
          <span class="num__k">Votes publics</span>
          <span class="num__v">${votes}</span>
          <p>${group}</p>
          ${meter(withGroup?.share ?? 0)}
        </div>
        <div class="num">
          <span class="num__k">Votes sur l'ensemble d'un texte</span>
          <span class="num__v">${finals.took} <small>sur ${finals.held}</small></span>
          <p>${held}</p>
          ${meter(finals.held ? finals.took / finals.held : 0)}
        </div>
      </div>
      <p class="src u-mt-4">${icon("info")}Ces repères comptent la séance publique seulement. <a href="/methode#comparables">Comment lire ces chiffres</a></p>
    </div>
  </section>`;
}

// ---------- Topics: the page's one highlight ----------

function topicsSection(page: DeputyPage, voice: Voice): string {
  if (!page.topics.length) return "";
  const rows = page.topics.map((topic) =>
    `<div class="tp"><b><a href="${deputyThemePath(page.id, topic.id)}">${escapeHtml(topic.label)}</a></b><span>${plural(topic.speeches, "intervention", "interventions")}, ${percent(topic.share)} %</span>`
    + `<div class="tbar" aria-hidden="true"><svg><rect width="${percent(topic.share)}%" height="100%" rx="7" fill="url(#tgrad)"/></svg></div></div>`);
  return `<section class="fsec" aria-labelledby="h-topics">
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h2" id="h-topics">Les sujets dont ${voice.pronoun} <span class="hl">parle le plus</span></h2>
        <p class="lead">Part de ses ${page.activity.speeches} prises de parole qui touchent chaque thème. Une intervention peut en toucher plusieurs. Chaque thème ouvre ce qu'${voice.pronoun} en a dit et voté.</p>
      </div>
      <div class="topics">${rows.join("")}</div>
      <p class="u-mt-6"><a class="more" href="/methode#themes-discours">Comment un discours est rattaché à un thème${icon("arrow")}</a></p>
    </div>
  </section>`;
}

// ---------- Votes ----------

export function groupPosition(position: string): string {
  return groupPositionLabel(position).toLowerCase();
}

function voteRow(vote: DeputyVote & { adopted?: boolean }): string {
  const day = frenchDate(vote.date, { short: true });
  const outcome = vote.adopted === undefined ? "" : `, ${vote.adopted ? "adopté" : "rejeté"}`;
  return `<li class="vrow">${mark(vote.position)}<p class="vrow__t"><a href="/scrutin/${vote.number}">${escapeHtml(vote.label)}</a></p>`
    + `<p class="vrow__m"><span class="vrow__pos">${POSITION_LABEL[vote.position]}</span><span>groupe : ${groupPosition(vote.group)}</span><span>${time(vote.date, day)}${outcome}</span></p></li>`;
}

function lawCard(page: DeputyPage, first: boolean): string {
  const text = page.deposited;
  if (!text) return "";
  const url = `/texte/${encodeURIComponent(text.uid)}`;
  const cosigners = text.cosigners ? `avec ${plural(text.cosigners, "cosignataire", "cosignataires")}` : "sans cosignataire";
  const filed = text.filed ? `Déposé le ${time(text.filed, frenchDate(text.filed))}, ${cosigners}.` : `Déposé ${cosigners}.`;
  const status = text.status ? ` Où il en est : ${escapeHtml(text.status)}.` : "";
  return `<div class="law-card${first ? "" : " u-mt-8"}" data-theme="nuit">
          <span class="dot-eyebrow law-card__k">Texte déposé</span>
          <h3><a href="${url}">${escapeHtml(text.title)}</a></h3>
          <p>${filed}${status}</p>
          <a class="more" href="${url}">Voir le texte expliqué${icon("arrow")}</a>
        </div>`;
}

export function deviationsLead(page: DeputyPage, voice: Voice): string {
  const { count, comparable, latest } = page.deviations;
  return count
    ? `${count} fois sur ${comparable} votes comparables.${latest.length ? " Les plus récents sur l'ensemble d'un texte :" : ""}`
    : `${voice.subject} a voté comme la majorité de son groupe à chacun des ${comparable} votes comparables.`;
}

function votesSection(page: DeputyPage, voice: Voice): string {
  const left = page.finalVotes.length
    ? `<div>
        <h2 class="h2" id="h-votes">Ses votes sur les textes importants</h2>
        <p class="lead">Les derniers votes sur l'ensemble d'un texte, avec la position de son groupe.</p>
        <ol class="vlist panel u-mt-6">${page.finalVotes.map(voteRow).join("")}</ol>
      </div>`
    : "";
  const { comparable, latest } = page.deviations;
  let deviations = "";
  if (comparable) {
    const lead = deviationsLead(page, voice);
    deviations = `<h2 class="h2" id="h-dev">Quand ${voice.pronoun} a voté autrement que son groupe</h2>
        <p class="lead">${lead}</p>
        ${latest.length ? `<ol class="vlist panel u-mt-6">${latest.map(voteRow).join("")}</ol>` : ""}`;
  }
  if (!left && !deviations && !page.deposited) return "";
  // A filed text alone still needs its own heading.
  const lone = !left && !deviations ? '<h2 class="h2" id="h-dev">Son dernier texte déposé</h2>' : "";
  const right = `<div>
        ${deviations}${lone}
        ${lawCard(page, !deviations && !lone)}
      </div>`;
  return `<section class="fsec" aria-labelledby="${left ? "h-votes" : "h-dev"}">
    <div class="wrap two">
      ${left}
      ${right}
    </div>
  </section>`;
}

// ---------- Latest speeches ----------

// Day shown (without the year of the data) and detail of one debate.
export function talkTexts(page: DeputyPage, debate: DeputyPage["debates"][number]): { shown: string; detail: string } {
  const year = page.dataDate.slice(0, 4);
  const day = frenchDate(debate.date, { short: true });
  const shown = debate.date.startsWith(year) ? day.replace(/ \d{4}$/, "") : day;
  const detail = debate.sittings > 1
    ? `${capitalise(inWords(debate.sittings))} séances, ${plural(debate.speeches, "intervention", "interventions")}`
    : `${plural(debate.speeches, "intervention", "interventions")}${debate.words ? `, ${debate.words.toLocaleString("fr-FR")} mots` : ""}`;
  return { shown, detail };
}

function talksSection(page: DeputyPage): string {
  if (!page.debates.length) return "";
  const rows = page.debates.map((debate) => {
    const { shown, detail } = talkTexts(page, debate);
    const title = debate.url ? `<a href="${escapeHtml(debate.url)}" target="_blank" rel="noopener">${escapeHtml(debate.title)}</a>` : `<b>${escapeHtml(debate.title)}</b>`;
    return `<li class="talk">${time(debate.date, shown)}${title}<small>${detail}</small></li>`;
  });
  return `<section class="fsec" aria-labelledby="h-talks">
    <div class="wrap two">
      <div class="fsec__head stick">
        <h2 class="h2" id="h-talks">Ses dernières prises de parole</h2>
        <p class="lead">Chaque ligne mène au passage du compte rendu officiel.</p>
      </div>
      <ol class="talks panel">${rows.join("")}</ol>
    </div>
  </section>`;
}

// ---------- The Cour des comptes in their own words ----------

export type DeputyCourt = { total: number; items: CourtMention[] } | null;

export const DEPUTY_COURT_TITLE = "Ses références à la Cour des comptes";

export function deputyCourtLead(court: NonNullable<DeputyCourt>): string {
  const shown = court.items.length < court.total ? ` Les ${court.items.length} plus récentes :` : "";
  return `${plural(court.total, "phrase de ses interventions en séance cite", "phrases de ses interventions en séance citent")} la Cour des comptes ou une chambre régionale des comptes.${shown}`;
}

export function hasDeputyCourt(court: DeputyCourt): court is NonNullable<DeputyCourt> {
  return Boolean(court && court.total && court.items.length);
}

function courtSection(court: DeputyCourt): string {
  if (!hasDeputyCourt(court)) return "";
  return `<section class="fsec" aria-labelledby="h-cour">
    <div class="wrap two">
      <div class="fsec__head stick">
        <h2 class="h2" id="h-cour">${DEPUTY_COURT_TITLE}</h2>
        <p class="lead">${escapeHtml(deputyCourtLead(court))}</p>
        <p class="src">${COURT_METHOD} <a href="/methode">Notre méthode</a></p>
      </div>
      <div class="debate__list">${court.items.map((item) => courtQuote({ ...item, author: "" }, null)).join("")}</div>
    </div>
  </section>`;
}

// ---------- How to read these figures (word for word from the mockup) ----------

export const DEPUTY_QUESTIONS: Array<[string, string]> = [
  ["Un vote manqué, est-ce une absence ?", "Pas forcément. Les député·es siègent aussi en commission, en délégation ou dans leur circonscription pendant les séances. Seuls les votes publics sont nominatifs."],
  ["Que veut dire « comme son groupe » ?", "Son vote est comparé à celui de la majorité des membres de son groupe qui ont voté ce jour-là. Un vote à main levée n'est pas compté."],
  ["Pourquoi aucun classement ?", "Parler souvent ne veut pas dire mieux travailler. Hemiscope donne des repères, jamais une note."],
];

function explainSection(): string {
  const questions = DEPUTY_QUESTIONS;
  return `<section class="fsec fsec--band explain" aria-labelledby="h-explain">
    <img class="explain__bubble" src="/assets/bulle.webp" alt="" aria-hidden="true" />
    <div class="wrap explain__in">
      <h2 class="h2" id="h-explain">Lire ces chiffres sans se tromper</h2>
      <div class="explain__grid">${questions.map(([question, answer]) => `<div class="qa"><h3>${question}</h3><p>${answer}</p></div>`).join("")}</div>
    </div>
  </section>`;
}

function sources(page: DeputyPage): string {
  const lines = [
    `Votes : scrutins publics de l'Assemblée nationale. Prises de parole : comptes rendus des séances publiques. Mandat et circonscription : <a href="${escapeHtml(officialUrl(page))}" target="_blank" rel="noopener">fiche officielle</a>.`,
  ];
  if (/^\d{4}-\d{2}-\d{2}$/.test(page.dataDate)) lines.push(`Données arrêtées au ${time(page.dataDate, frenchDate(page.dataDate))}.`);
  return sourcesSection(lines, `depute:${page.id}`);
}

// Gradient of the topic bars (Lavande to Indigo): its colours live in fiches.css.
function gradientSprite(): string {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" class="sprite" aria-hidden="true"><defs>'
    + '<linearGradient id="tgrad"><stop class="tgrad__a" offset="0"/><stop class="tgrad__b" offset="1"/></linearGradient>'
    + "</defs></svg>";
}

export function deputyThemePath(id: string, theme: string): string {
  return `/depute/${encodeURIComponent(id)}/theme/${encodeURIComponent(theme)}`;
}

export type DeputyExtras = {
  firstDate?: string;
  court?: DeputyCourt;
  // The tool's analyses over the legislature (Analytics.politician), filtered by `theme` if any.
  analysis?: DeputyAnalysis | null;
  theme?: ThemeInfo | null;
  themeLabel?: (id: string) => string;
};

// firstDate: the first day of the data (analytics meta), for « depuis <mois année> ».
export function renderDeputyPage(page: DeputyPage, bundle: DashboardBundle | null, firstDate = "", court: DeputyCourt = null, extras: DeputyExtras = {}): string {
  const parties = partiesOf(bundle);
  const voice = voiceOf(page.name);
  const mandate = bundled(page, bundle);
  const { analysis = null, theme = null } = extras;
  const label = extras.themeLabel || ((id: string) => id);
  const analyses = analysis ? analysisSections(analysis, voice, theme, label, page.id) : "";
  if (theme && analysis) {
    return [
      voteSprite(),
      iconSprite(ICONS),
      hero(page, bundle, parties, voice, mandate, theme),
      themeSection(analysis, theme, voice, page.id),
      analyses,
      sources(page),
    ].filter(Boolean).join("\n");
  }
  return [
    voteSprite(),
    iconSprite(ICONS),
    gradientSprite(),
    hero(page, bundle, parties, voice, mandate),
    activitySection(page, voice, firstDate),
    topicsSection(page, voice),
    votesSection(page, voice),
    analyses,
    talksSection(page),
    courtSection(court),
    explainSection(),
    sources(page),
  ].filter(Boolean).join("\n");
}

// The theme page is indexed when the deputy's page is and she or he spoke enough on it.
export function themeIndexable(page: DeputyPage, analysis: DeputyAnalysis, theme: ThemeInfo): boolean {
  return page.indexable && themeShare(analysis, theme.id).speeches >= DEPUTY_THEME_MIN;
}

function description(page: DeputyPage, bundle: DashboardBundle | null, parties: Map<string, Party>): string {
  const voice = voiceOf(page.name);
  const mandate = bundled(page, bundle);
  const party = partyOf(parties, page.party);
  const role = mandate.current ? capitalise(voice.deputy) : voice.former;
  const where = mandate.constituency ? `, ${mandate.constituency}` : "";
  const { speeches, votes } = page.activity;
  return `${displayName(page.name)}. ${role} ${party.label}${where}. ${plural(speeches, "prise de parole", "prises de parole")} en séance et ${plural(votes, "vote public", "votes publics")} : ses sujets, ses votes et ses écarts à son groupe, depuis les données officielles de l'Assemblée nationale.`;
}

export function withDeputyPage(
  html: string, page: DeputyPage | null, bundle: DashboardBundle | null, baseURL: string, firstDate = "", court: DeputyCourt = null, extras: DeputyExtras = {},
): string {
  const { analysis = null, theme = null } = extras;
  if (!page || (theme && !analysis)) {
    const head = '<title>Fiche introuvable · Hemiscope</title>\n    <meta name="robots" content="noindex" />';
    return html.replace(HEAD_SLOT, head).replace(FICHE_SLOT, notFoundPage());
  }
  const parties = partiesOf(bundle);
  const party = partyOf(parties, page.party);
  const name = displayName(page.name);
  const home = `${baseURL}/depute/${encodeURIComponent(page.id)}`;
  const canonical = theme ? `${baseURL}${deputyThemePath(page.id, theme.id)}` : home;
  const person = {
    "@context": "https://schema.org",
    "@type": "Person",
    name,
    url: home,
    // A former deputy is named as on the page header, agreed with the name.
    jobTitle: bundled(page, bundle).current ? "Député·e" : voiceOf(page.name).former,
    memberOf: [
      { "@type": "Organization", name: "Assemblée nationale", url: "https://www.assemblee-nationale.fr" },
      { "@type": "Organization", name: party.name, alternateName: party.label },
    ],
    sameAs: officialUrl(page),
  };
  const title = theme ? `Ce que dit ${name} sur « ${theme.label} » à l'Assemblée nationale` : deputyTitle(page);
  // Metered analyses: in the HTML for everyone, declared as such (Google's
  // structured data for subscription and paywalled content), never cloaked.
  const webPage = analysis
    ? {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: title,
      url: canonical,
      isAccessibleForFree: false,
      hasPart: { "@type": "WebPageElement", isAccessibleForFree: false, cssSelector: ANALYSIS_SELECTOR },
    }
    : null;
  const crumbs: Array<[string, string]> = [
    ["Accueil", `${baseURL}/`],
    ["Député·es", `${baseURL}/hemicycle?onglet=depute`],
    [name, home],
  ];
  if (theme) crumbs.push([theme.label, canonical]);
  const head = pageHead({
    title,
    description: theme && analysis ? themeDescription(page, analysis, theme, party) : description(page, bundle, parties),
    canonical,
    index: theme && analysis ? themeIndexable(page, analysis, theme) : page.indexable,
    markdown: `${canonical}.md`,
    image: `${baseURL}/og/depute/${encodeURIComponent(page.id)}.png`,
    jsonLd: [breadcrumbLd(crumbs), person, ...(webPage ? [webPage] : [])],
  });
  return html.replace(HEAD_SLOT, head).replace(FICHE_SLOT, renderDeputyPage(page, bundle, firstDate, court, extras));
}

function themeDescription(page: DeputyPage, analysis: DeputyAnalysis, theme: ThemeInfo, party: Party): string {
  const { speeches } = themeShare(analysis, theme.id);
  return `${displayName(page.name)} (${party.label}) sur « ${theme.label} » : ${plural(speeches, "intervention", "interventions")} en séance, ses annonces de vote et ses votes sur les textes du thème, depuis les données officielles de l'Assemblée nationale.`;
}
