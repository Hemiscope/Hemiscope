import type { VoteAmendment, VotePage } from "./analytics.ts";
import type { DashboardBundle } from "./data.ts";
import {
  agree, authorSummary, barSegments, groupPositionLabel, breadcrumbLd, frenchDate, hemicycleSvg, highlightTail, icon, iconSprite, notFoundPage, pageHead, resultBar,
  amendmentOutcomeText, sourcesSection, votePath, voteSprite, withAuthorGroup, type VotePosition,
} from "./fiche-parts.ts";
import { amendmentBody } from "./amendment-parts.ts";
import { termButton } from "./glossary.ts";
import { escapeHtml } from "./mailer.ts";

// Server-rendered vote page (/scrutin/<numéro>), faithful to the « fiches v2 »
// mockup. Every figure comes from the official vote and links to it; the
// whole page is in the HTML, the browser only adds the deputy lookup.

export const VOTE_PAGE = "scrutin.html";
const HEAD_SLOT = "<!-- head -->";
const FICHE_SLOT = "<!-- fiche -->";
export const SAME_DAY_SHOWN = 5;
// Length of an amendment's summary in the list of the day's other votes.
export const LISTED_SUMMARY = 200;
const ICONS = ["arrow", "chev", "check", "x", "cal", "ext", "landmark", "info", "search"];

export type Party = { label: string; name: string; color: string };

export function partiesOf(bundle: DashboardBundle | null): Map<string, Party> {
  const parties = new Map<string, Party>();
  for (const party of (bundle?.parties || []) as Array<{ id?: string; label?: string; name?: string; color?: string }>) {
    if (party.id) {
      parties.set(party.id, {
        label: party.label || party.id,
        name: party.name || party.label || party.id,
        color: /^#[0-9a-fA-F]{3,8}$/.test(party.color || "") ? String(party.color) : "",
      });
    }
  }
  return parties;
}

export function partyOf(parties: Map<string, Party>, id: string): Party {
  return parties.get(id) || { label: id === "NI" ? "NI" : id, name: id === "NI" ? "Non-inscrit·es" : id, color: "" };
}

// Group colour is data: a small dot only. The colour is a checked hex (partiesOf)
// written as an SVG attribute, since the security policy forbids style
// attributes; without one, fiches.css paints the dot in a neutral token.
export function groupDot(party: Party): string {
  const fill = party.color ? ` fill="${party.color}"` : "";
  return `<span class="grp"><svg class="grp__dot" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="5"${fill}/></svg>${escapeHtml(party.label)}</span>`;
}

// A vote label with the author's group after the author's name, as an <abbr> naming the group.
export function groupedLabel(label: string, amendment: VoteAmendment | null, parties: Map<string, Party>): string {
  if (!amendment?.party) return escapeHtml(label);
  const party = partyOf(parties, amendment.party);
  const marker = "\u0000";
  return escapeHtml(withAuthorGroup(label, marker)).replace(
    `(${marker})`,
    `(<abbr title="${escapeHtml(party.name)}">${escapeHtml(party.label)}</abbr>)`,
  );
}

// The same label in plain text, for Markdown and attributes.
export function groupedLabelText(label: string, amendment: VoteAmendment | null, parties: Map<string, Party>): string {
  return amendment?.party ? withAuthorGroup(label, partyOf(parties, amendment.party).label) : label;
}

export function mark(position: VotePosition, large = false): string {
  return `<svg class="mk${large ? " mk--lg" : ""}" aria-hidden="true"><use href="#v-${position}"/></svg>`;
}

const NUMBERS = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze",
  "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf", "vingt"];

export function inWords(n: number): string {
  return n >= 0 && n < NUMBERS.length ? NUMBERS[n] : String(n);
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const POSITION_TEXT: Record<VotePosition, string> = {
  pour: "pour",
  contre: "contre",
  abstention: "abstention",
  nv: "n'a pas voté",
  vac: "siège vacant",
};

export function isWholeText(page: VotePage): boolean {
  return /^l['’]ensemble\b/.test(page.title.trim());
}

export function voteKind(page: VotePage): string {
  const title = page.title.trim();
  if (page.type === "MOC") return "Motion de censure";
  if (isWholeText(page)) return page.type === "SPS" ? "Vote solennel sur l'ensemble du texte" : "Vote sur l'ensemble du texte";
  if (/^(?:l['’]|les )amendements?\b|^le sous-amendement\b/.test(title)) return "Vote sur un amendement";
  if (/^l['’]article\b/.test(title)) return "Vote sur un article";
  if (/^la motion\b/.test(title)) return "Vote sur une motion";
  return "Scrutin public";
}

// The path to the vote: under its text when the text is its home, else under the votes.
function voteCrumb(page: VotePage): string {
  const here = `<span aria-current="page">Scrutin n° ${page.number}</span>`;
  if (page.home && page.dossier) {
    const text = `/texte/${encodeURIComponent(page.home)}`;
    return `<nav class="crumb" aria-label="Fil d'Ariane"><a href="/">Accueil</a>${icon("chev")}<a href="/hemicycle?onglet=textes">Textes de loi</a>${icon("chev")}<a class="crumb__x" href="${text}#v-${page.number}" title="${escapeHtml(page.dossier.title)}" data-back>${escapeHtml(page.dossier.title)}</a>${icon("chev")}${here}</nav>`;
  }
  return `<nav class="crumb" aria-label="Fil d'Ariane"><a href="/">Accueil</a>${icon("chev")}<a href="/hemicycle?onglet=votes">Votes</a>${icon("chev")}${here}</nav>`;
}

// The vote is one room of its text: the text's sections are one tap away.
function textNav(page: VotePage): string {
  if (!page.home || !page.dossier) return "";
  const text = `/texte/${encodeURIComponent(page.home)}`;
  return `<nav class="tnav" aria-label="${escapeHtml(page.dossier.title)}"><div class="wrap">`
    + `<p class="tnav__t"><a href="${text}">${escapeHtml(page.dossier.title)}</a>${page.dossier.reading ? ` <span>${escapeHtml(page.dossier.reading)}</span>` : ""}</p>`
    + `<p class="tnav__l"><a href="${text}#h-clear">Le texte</a><a href="${text}#h-votes">Les votes (${page.dossier.votes})</a><a href="${text}#h-groups">Ce qu'en disent les groupes</a></p>`
    + "</div></nav>";
}

export function voteHeading(page: VotePage): string {
  return page.dossier?.title || page.label;
}

// Exactly one highlight per page, on the h1: highlightTail marks the last two
// words of a title of four words or more; a title of two or three words is
// highlighted whole; a single word gets none.
export function highlightedTitle(title: string): string {
  const html = highlightTail(title);
  const words = title.trim().split(/\s+/).length;
  if (!html.includes('class="hl"') && words >= 2 && words <= 3) {
    return `<span class="hl">${escapeHtml(title.trim())}</span>`;
  }
  return html;
}

function tally(page: VotePage): string {
  const { pour, contre, abstention } = page.counts;
  const against = contre ? String(contre) : "aucune";
  const abstentions = abstention ? `${abstention} abstention${abstention > 1 ? "s" : ""}` : "aucune abstention";
  return `${pour} voix pour, ${against} contre et ${abstentions}`;
}

// The result sentence: also the page's meta description.
export function resultSentence(page: VotePage): string {
  if (isWholeText(page) && page.dossier) {
    const reading = page.dossier.reading ? `, en ${page.dossier.reading.toLowerCase()}` : "";
    return `Le vote sur l'ensemble du texte${reading}. L'Assemblée l'a ${page.adopted ? "adopté" : "rejeté"} par ${tally(page)}.`;
  }
  const subject = page.title.trim().replace(/\.$/, "");
  return `Le scrutin porte sur ${subject}. Résultat : ${tally(page)}.`;
}

function hero(page: VotePage, parties: Map<string, Party>): string {
  const theme = page.themes[0] ? `<span class="tag tag--line">${escapeHtml(page.themes[0].label)}</span>` : "";
  const outcome = page.adopted ? `${icon("check")}Adopté` : `${icon("x")}Rejeté`;
  const vacant = page.seats.filter((seat) => seat.position === "vac").length;
  const { pour, contre, abstention, nonVotants } = page.counts;
  const label = `Hémicycle : ${pour} ${agree(pour, "député·e", "député·es")} pour, ${contre} contre, ${abstention} ${agree(abstention, "abstention", "abstentions")}, ${nonVotants} ${agree(nonVotants, "n'a", "n'ont")} pas pris part au vote${
    vacant ? `, ${vacant} siège${vacant > 1 ? "s" : ""} vacant${vacant > 1 ? "s" : ""}` : ""
  }. Groupes rangés de gauche à droite.`;
  const seats = page.seats.map((seat) => {
    if (seat.position === "vac") return { position: seat.position, party: "", title: "Siège vacant" };
    const group = partyOf(parties, seat.party).label;
    const who = seat.name ? `${seat.name} (${group})` : group;
    return { position: seat.position, party: seat.party, title: `${who} : ${POSITION_TEXT[seat.position]}` };
  });
  return `<section class="fhero shero" aria-labelledby="h-vote">
    <div class="shero__blob" aria-hidden="true"></div>
    <div class="wrap fhero__in shero__grid">
      ${voteCrumb(page)}
      <div>
        <div class="fhero__tags"><span class="tag tag-lavande">${voteKind(page)}</span>${theme}</div>
        <h1 id="h-vote" class="u-mt-4">${highlightedTitle(voteHeading(page))}</h1>
        <p class="fhero__lede">${escapeHtml(resultSentence(page))}</p>
        <div class="shero__when">
          <span class="issue outcome">${outcome}</span>
          <p class="meta"><span>${icon("cal")}<time datetime="${escapeHtml(page.date)}">${capitalise(frenchDate(page.date, { weekday: true }))}</time></span><span>${icon("landmark")}Séance publique</span></p>
        </div>
      </div>
      <figure class="hemi">
        <img class="hemi__sparks" src="/assets/exclamation-nuit.svg" alt="" aria-hidden="true" />
        ${hemicycleSvg(seats, { rows: 14, r0: 0.3, size: 0.045, label })}
        <figcaption class="hemi__cap">Un point par siège, groupes rangés de gauche à droite</figcaption>
        <p class="legend" aria-hidden="true"><span>${mark("pour")}Pour</span><span>${mark("contre")}Contre</span><span>${mark("abstention")}Abstention</span><span>${mark("nv")}N'a pas voté</span></p>
      </figure>
    </div>
  </section>`;
}

const CHAMBER_SEATS = 577;

function result(page: VotePage): string {
  const { pour, contre, abstention, nonVotants, exprimes } = page.counts;
  const threshold = page.threshold;
  // A censure motion is measured against the seats, any other vote against the votes cast.
  const scale = page.type === "MOC" ? CHAMBER_SEATS : exprimes;
  const percent = (n: number) => `${scale > 0 ? Number(Math.min(100, (n / scale) * 100).toFixed(1)) : 0}%`;
  const absent = nonVotants
    ? `<p class="absent-note">${mark("nv")}<span><b>${nonVotants === 1 ? "1 député·e n'a pas pris part au vote." : `${nonVotants} député·es n'ont pas pris part au vote.`}</b> C'est courant : une partie siège en commission ou en circonscription. La présence en séance ne mesure pas tout le travail d'un·e député·e.</span></p>`
    : "";
  return `<section class="result" aria-labelledby="h-res">
    <div class="wrap">
      <div class="result__card">
        <div class="result__top">
          <h2 class="h3" id="h-res">Le résultat en dix secondes</h2>
          <p class="src">${icon("ext")}<a href="${escapeHtml(page.url)}" target="_blank" rel="noopener">Scrutin public n° ${page.number}, Assemblée nationale</a></p>
        </div>
        <div>
          ${resultBar(page.counts)}
          <div class="counts">
            <div><b>${mark("pour", true)}${pour}</b><span>pour</span></div>
            <div><b>${mark("contre", true)}${contre}</b><span>contre</span></div>
            <div><b>${mark("abstention", true)}${abstention}</b><span>${agree(abstention, "abstention", "abstentions")}</span></div>
          </div>
        </div>
        <div class="seuil">
          <span class="seuil__n" aria-hidden="true">${threshold}</span>
          <div>
            ${page.type === "MOC"
              ? `<b>Il fallait ${threshold} voix pour l'adopter.</b> Une ${termButton("motion-de-censure", "motion de censure", "seuil")} doit réunir la ${termButton("majorite-absolue", "majorité absolue", "seuil")} des 577 sièges, quel que soit le nombre de présents. Seules les voix pour sont comptées.`
              : `<b>Il fallait ${threshold} voix pour l'adopter.</b> C'est la moitié des ${exprimes} ${termButton("suffrages-exprimes", "suffrages exprimés", "seuil")}, plus une. Les abstentions ne comptent pas : elles ne font ni gagner ni perdre un texte. <a href="/methode#seuil">Comment nous comptons</a>`}
            <div class="gauge" aria-hidden="true"><svg><rect class="gauge__fill" x="0" y="0" width="${percent(pour)}" height="100%" rx="4.25"/><line class="gauge__thr" x1="${percent(threshold)}" x2="${percent(threshold)}" y1="-6.75" y2="15.25"/></svg></div>
            <div class="gauge-lbl" aria-hidden="true"><span>0</span><span>seuil : ${threshold}</span><span>${pour} pour</span></div>
          </div>
        </div>
        ${absent}
      </div>
    </div>
  </section>`;
}

// R16. What the voted amendment proposed: the article it aims at, its
// author's own summary, attributed as such, its outcome and its source. The
// same block for every author and group; no summary, no quote.
export function amendmentOutcome(status: string): string {
  return amendmentOutcomeText(status);
}

function amendmentSection(page: VotePage, parties: Map<string, Party>): string {
  const amendment = page.amendment;
  if (!amendment) return "";
  const target = `<p class="h3">${groupedLabel(page.label, amendment, parties)}</p>${amendment.target ? `<p class="lead">${escapeHtml(amendment.target)}</p>` : ""}`;
  return `<section class="fsec" aria-labelledby="h-amdt">
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h2" id="h-amdt">Ce que proposait l'amendement</h2>
        ${target}
      </div>
      <div class="panel">
        ${amendmentBody({ ...amendment, summary: authorSummary(amendment.summary, 500) })}
      </div>
    </div>
  </section>`;
}

function groupRow(group: VotePage["groups"][number], parties: Map<string, Party>): string {
  const party = partyOf(parties, group.party);
  const total = group.pour + group.contre + group.abstention + group.nonVotants;
  const position = `${group.position && group.position !== "aucun" ? mark(group.position) : ""}${groupPositionLabel(group.position)}`;
  return `<div class="grow"><p class="grow__id">${groupDot(party)}<span class="grow__pos">${position}</span><small>${escapeHtml(party.name)}</small></p>`
    + `<div class="bar" role="img" aria-label="${group.pour} pour, ${group.contre} contre, ${group.abstention} ${agree(group.abstention, "abstention", "abstentions")}, ${group.nonVotants} ${agree(group.nonVotants, "n'a", "n'ont")} pas voté">`
    + barSegments([
      { kind: "p", count: group.pour }, { kind: "c", count: group.contre },
      { kind: "a", count: group.abstention }, { kind: "n", count: group.nonVotants },
    ])
    + "</div>"
    + `<p class="grow__n"><b>${group.pour}</b> pour, <b>${group.contre}</b> contre, <b>${group.abstention}</b> abst., ${group.nonVotants} sur ${total} ${agree(group.nonVotants, "n'a", "n'ont")} pas voté</p></div>`;
}

export function groupsLead(page: VotePage): string {
  const named = page.groups.filter((group) => group.party !== "NI").length;
  const hasNI = page.groups.some((group) => group.party === "NI");
  const who = `${capitalise(named === 1 ? "le groupe" : `les ${inWords(named)} groupes`)}${hasNI ? " et les non-inscrit·es" : ""}`;
  return `${who}, dans l'ordre de l'hémicycle. La position du groupe est celle de la majorité de ses votant·es ; elle est calculée de la même façon pour tous.`;
}

function groupsSection(page: VotePage, parties: Map<string, Party>): string {
  return `<section class="fsec" aria-labelledby="h-groups">
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h2" id="h-groups">Le vote de chaque groupe</h2>
        <p class="lead">${groupsLead(page)}</p>
      </div>
      <div class="groups">${page.groups.map((group) => groupRow(group, parties)).join("")}</div>
      <p class="src u-mt-6">${icon("info")}Le groupe est celui de chaque député·e le jour du vote. <a href="/methode#votes">Comment nous comptons</a></p>
    </div>
  </section>`;
}

export function beforeLead(page: VotePage): string {
  const others = page.sameDay.length;
  if (!others) return "Ce jour-là, c'est le seul scrutin public de l'Assemblée sur ce texte.";
  const shown =
    others === 1
      ? "Voici l'autre vote."
      : others <= SAME_DAY_SHOWN
        ? `Voici les ${inWords(others)} autres votes, dans l'ordre de la séance.`
        : `Voici les ${inWords(SAME_DAY_SHOWN)} premiers autres votes, dans l'ordre de la séance.`;
  return `Le même jour, l'Assemblée a voté ${inWords(others + 1)} fois sur ce texte, ce scrutin compris. ${shown}`;
}

function listedSummary(amendment: VoteAmendment | null): string {
  const summary = authorSummary(amendment?.summary || "", LISTED_SUMMARY);
  return summary ? `<p class="vrow__x">Selon son auteur : « ${escapeHtml(summary)} »</p>` : "";
}

function beforeSection(page: VotePage, parties: Map<string, Party>): string {
  if (!page.dossier) return "";
  const textUrl = `/texte/${encodeURIComponent(page.dossier.uid)}`;
  const count = page.sameDay.length + 1;
  const lead = beforeLead(page);
  const rows = page.sameDay.slice(0, SAME_DAY_SHOWN).map((vote) =>
    `<li class="vrow">${mark(vote.adopted ? "pour" : "contre")}<p class="vrow__t"><a href="${votePath(vote.number, page.home)}">${groupedLabel(vote.label, vote.amendment, parties)}</a></p>`
    + `<p class="vrow__m"><span class="issue issue--sm">${vote.adopted ? "Adopté" : "Rejeté"}</span><span><b>${vote.pour}</b> pour, <b>${vote.contre}</b> contre, <b>${vote.abstention}</b> abst.</span></p>`
    + listedSummary(vote.amendment)
    + "</li>");
  const panel = rows.length
    ? `<div class="panel">
        <ol class="vlist">${rows.join("")}</ol>
        <p class="u-mt-4"><a class="more" href="${textUrl}">Voir les ${inWords(count)} votes${icon("chev")}</a></p>
        <p class="src u-mt-4">La marque à gauche indique l'issue : disque plein pour un vote adopté, disque barré pour un vote rejeté.</p>
      </div>`
    : "";
  return `<section class="fsec" aria-labelledby="h-before">
    <div class="wrap before">
      <div class="fsec__head stick">
        <h2 class="h2" id="h-before">Ce qui s'est joué avant ce vote</h2>
        <p class="lead">${lead}</p>
        <p class="u-mt-4"><a class="btn btn--nuit" href="${textUrl}">Voir la fiche du texte${icon("arrow")}</a></p>
      </div>
      ${panel}
    </div>
  </section>`;
}

// Arc of dots behind the lookup, as in the mockup.
function arc(): string {
  const dots: string[] = [];
  [70, 100, 130, 160].forEach((r, row) => {
    const n = 7 + row * 3;
    for (let i = 0; i <= n; i++) {
      const a = Math.PI - (Math.PI * i) / n;
      dots.push(`<circle cx="${(160 + r * Math.cos(a)).toFixed(1)}" cy="${(190 - r * Math.sin(a)).toFixed(1)}" r="5"/>`);
    }
  });
  return `<svg class="who__arc fx" viewBox="0 0 320 200" aria-hidden="true"><g class="who__dots">${dots.join("")}</g></svg>`;
}

export type Constituency = { place: string; circo: string; number: number };

// Official constituency of each deputy, from the bundle: department name,
// "dept-circo" key (as /api/communes gives it) and constituency number.
export function constituencies(bundle: DashboardBundle | null): Map<string, Constituency> {
  const seats = new Map<string, Constituency>();
  for (const person of (bundle?.politicians || []) as Array<{ id: string; seat?: { dept?: string; deptName?: string; circo?: number } | null }>) {
    if (person.seat?.dept) {
      seats.set(person.id, { place: person.seat.deptName || "", circo: `${person.seat.dept}-${person.seat.circo}`, number: Number(person.seat.circo) || 0 });
    }
  }
  return seats;
}

// « Gironde, 1re circonscription »
export function constituencyLabel(seat: Constituency | undefined): string {
  if (!seat?.place) return "";
  if (!seat.number) return seat.place;
  return `${seat.place}, ${seat.number === 1 ? "1re" : `${seat.number}e`} circonscription`;
}

// Parties of the bundle that are not groups of the chamber.
export const NOT_GROUPS = new Set(["GOUV", "UNLABELED"]);

export type ChamberMember = { id: string; name: string; place: number | null };

// The sitting chamber, from the bundle's official mandates (seat.current):
// groups in the order of the hemicycle (partyOrder, then any other group),
// members of a group by seat number, highest first as on the vote page, a
// member with no seat number last of the group. `include` adds people the
// bundle gives no mandate for (a deputy page's own deputy, judged current).
export function chamberMembers(bundle: DashboardBundle | null, include: string[] = []): Array<{ party: string; members: ChamberMember[] }> {
  const byParty = new Map<string, ChamberMember[]>();
  type Person = { id: string; name: string; party: string; place?: number | null; seat?: { current?: boolean } | null };
  for (const person of (bundle?.politicians || []) as Person[]) {
    if (!(person.seat?.current || (typeof person.seat?.current !== "boolean" && include.includes(person.id))) || NOT_GROUPS.has(person.party)) continue;
    const list = byParty.get(person.party) || [];
    list.push({ id: person.id, name: person.name, place: typeof person.place === "number" && person.place > 0 ? person.place : null });
    byParty.set(person.party, list);
  }
  const order = [...(bundle?.partyOrder || [])];
  for (const party of byParty.keys()) if (!order.includes(party)) order.push(party);
  return order.filter((party) => byParty.has(party)).map((party) => ({
    party,
    members: byParty.get(party)!.sort((a, b) => (b.place ?? 0) - (a.place ?? 0) || a.name.localeCompare(b.name, "fr")),
  }));
}

function whoSection(page: VotePage, bundle: DashboardBundle | null, parties: Map<string, Party>): string {
  const seats = constituencies(bundle);
  const positions = page.seats
    .filter((seat) => seat.id && seat.name)
    .map((seat) => ({
      id: seat.id,
      name: seat.name,
      party: seat.party,
      place: seats.get(seat.id)?.place || "",
      circo: seats.get(seat.id)?.circo || "",
      position: seat.position,
    }));
  const groups: Record<string, { label: string; color: string }> = {};
  for (const group of page.groups) {
    const party = partyOf(parties, group.party);
    groups[group.party] = { label: party.label, color: party.color };
  }
  const json = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");
  const fallback = `/hemicycle?onglet=votes&scrutin=${page.number}`;
  return `<section class="fsec" aria-labelledby="h-who">
    <div class="wrap">
      <div class="who" data-theme="nuit" data-deputy-lookup>
        ${arc()}
        <div>
          <h2 class="h2" id="h-who">Et votre député·e, qu'a-t-il ou elle voté ?</h2>
          <p class="lead">Tapez un nom ou votre commune. Le vote de chaque député·e est public : il est publié par l'Assemblée le soir même.</p>
        </div>
        <div class="who__tool">
          <p class="who__fallback"><a href="${escapeHtml(fallback)}">Voir le vote de chaque député·e dans l'outil Hémicycle</a></p>
          <form class="search" role="search" action="/hemicycle" data-theme="glace" hidden>
            ${icon("search")}
            <label class="visually-hidden" for="q-dep">Nom ou commune</label>
            <input id="q-dep" type="search" autocomplete="off" placeholder="Un nom, une commune, un code postal…" />
          </form>
          <ul class="who__res" aria-live="polite" aria-label="Résultats"></ul>
        </div>
        <script type="application/json" id="vote-positions">${json(positions)}</script>
        <script type="application/json" id="vote-groups">${json(groups)}</script>
      </div>
    </div>
  </section>`;
}

// Questions and answers of « Ce vote, et après ? »: plain text, none for a vote
// that is not on a whole text of a known dossier.
export function explainQuestions(page: VotePage): Array<[string, string]> {
  if (!page.dossier || !isWholeText(page)) return [];
  const questions: Array<[string, string]> = [];
  if (/^deuxième lecture$/i.test(page.dossier.reading)) {
    questions.push([
      "Pourquoi une deuxième lecture ?",
      "L'Assemblée a déjà voté ce texte une première fois, puis le Sénat l'a modifié. Il revient à l'Assemblée pour les articles encore en désaccord.",
    ]);
  } else {
    questions.push([
      "Que veut dire un vote sur l'ensemble ?",
      "Après les amendements et les articles, l'Assemblée vote une dernière fois sur le texte entier, tel que la séance l'a modifié. C'est ce vote qui décide de son sort à cette étape.",
    ]);
  }
  if (page.dossier.promulgated) {
    questions.push(["Est-ce déjà une loi ?", "Oui. Le texte a été voté dans les mêmes termes par l'Assemblée et le Sénat, puis publié au Journal officiel."]);
    questions.push([
      "Que se passe-t-il ensuite ?",
      `La loi a été promulguée le ${frenchDate(page.dossier.promulgated)}. Elle s'applique, parfois après la publication de décrets.`,
    ]);
  } else if (!page.adopted) {
    questions.push(["Est-ce déjà une loi ?", "Non. L'Assemblée a rejeté ce texte lors de ce vote."]);
    questions.push([
      "Que se passe-t-il ensuite ?",
      "Le texte n'est pas adopté à cette étape. La suite dépend de la procédure : cette fiche l'indiquera dès que l'Assemblée publie l'étape.",
    ]);
  } else {
    questions.push(["Est-ce déjà une loi ?", "Pas encore. Une loi doit être votée dans les mêmes termes par l'Assemblée et le Sénat, puis publiée au Journal officiel."]);
    questions.push([
      "Que se passe-t-il ensuite ?",
      "Le texte repart au Sénat s'il reste des différences, sinon il est promulgué. Cette fiche l'indiquera dès que l'Assemblée publie l'étape.",
    ]);
  }
  return questions;
}

function explainSection(page: VotePage): string {
  const questions = explainQuestions(page);
  if (!questions.length) return "";
  const cards = questions.map(([question, answer], index) =>
    `<div class="qa"><span class="dot-eyebrow">${index + 1} / ${questions.length}</span><h3>${question}</h3><p>${answer}</p></div>`);
  return `<section class="fsec fsec--band explain" aria-labelledby="h-explain">
    <img class="explain__wave" src="/assets/vague.webp" alt="" aria-hidden="true" />
    <div class="wrap explain__in">
      <h2 class="h2" id="h-explain">Ce vote, et après ?</h2>
      <div class="explain__grid">${cards.join("")}</div>
    </div>
  </section>`;
}

function sources(page: VotePage): string {
  const lines = [
    `Résultat et votes nominatifs : <a href="${escapeHtml(page.url)}" target="_blank" rel="noopener">scrutin public n° ${page.number}</a>, Assemblée nationale, vote du ${escapeHtml(frenchDate(page.date))}.`,
    page.dossierUrl
      ? `Parcours du texte : <a href="${escapeHtml(page.dossierUrl)}" target="_blank" rel="noopener">dossier législatif</a>. Le compte rendu officiel fait foi.`
      : "Le compte rendu officiel fait foi.",
  ];
  if (page.amendment) {
    lines.splice(1, 0, `Objet de l'amendement, sort et exposé sommaire de son auteur : <a href="${escapeHtml(page.amendment.url)}" target="_blank" rel="noopener">amendement</a>, Assemblée nationale.`);
  }
  return sourcesSection(lines, `scrutin:${page.number}`);
}

export function renderVotePage(page: VotePage, bundle: DashboardBundle | null): string {
  const parties = partiesOf(bundle);
  return [
    voteSprite(),
    iconSprite(ICONS),
    textNav(page),
    hero(page, parties),
    amendmentSection(page, parties),
    result(page),
    groupsSection(page, parties),
    beforeSection(page, parties),
    whoSection(page, bundle, parties),
    explainSection(page),
    sources(page),
  ].filter(Boolean).join("\n");
}

export function voteTitle(number: number): string {
  return `Qui a voté quoi au scrutin n° ${number}`;
}

export function withVotePage(html: string, page: VotePage | null, bundle: DashboardBundle | null, baseURL: string): string {
  if (!page) {
    const head = '<title>Fiche introuvable · Hemiscope</title>\n    <meta name="robots" content="noindex" />';
    return html.replace(HEAD_SLOT, head).replace(FICHE_SLOT, notFoundPage());
  }
  const canonical = `${baseURL}${votePath(page.number, page.home)}`;
  const description = resultSentence(page);
  const webPage: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: voteTitle(page.number),
    url: canonical,
    description,
    inLanguage: "fr",
    datePublished: page.date,
  };
  if (page.dossier) {
    webPage.about = { "@type": "Legislation", name: page.dossier.title, url: `${baseURL}/texte/${encodeURIComponent(page.dossier.uid)}` };
  }
  const head = pageHead({
    title: voteTitle(page.number),
    description,
    canonical,
    index: page.indexable,
    markdown: `${canonical}.md`,
    image: `${baseURL}/og/scrutin/${page.number}.png`,
    jsonLd: [
      breadcrumbLd(
        page.home && page.dossier
          ? [
              ["Accueil", `${baseURL}/`],
              ["Textes de loi", `${baseURL}/hemicycle?onglet=textes`],
              [page.dossier.title, `${baseURL}/texte/${encodeURIComponent(page.home)}`],
              [`Scrutin n° ${page.number}`, canonical],
            ]
          : [
              ["Accueil", `${baseURL}/`],
              ["Votes", `${baseURL}/hemicycle?onglet=votes`],
              [`Scrutin n° ${page.number}`, canonical],
            ],
      ),
      webPage,
    ],
  });
  return html.replace(HEAD_SLOT, head).replace(FICHE_SLOT, renderVotePage(page, bundle));
}
