import { addDays, agendaView, type Agenda, type AgendaView, type CommitteeMeeting, type DossierCard } from "./agenda.ts";
import type { Analytics } from "./analytics.ts";
import type { DashboardBundle } from "./data.ts";
import { escapeHtml } from "./mailer.ts";
import { fmtDay, plural } from "./outreach.ts";

// Server-rendered, so the agenda reads without JavaScript and can be indexed.
// Every sentence is a fact from the Assembly's data or from analytics.sqlite;
// nothing here ranks or qualifies a text.

export const AGENDA_PAGE = "agenda.html";
const AGENDA_SLOT = "<!-- agenda -->";
const TEASER_SLOT = "<!-- agenda-accueil -->";
const TEASER_DAYS = 7;
const TEASER_TEXTS = 3;
const TOPICS_SHOWN = 3;
const TOPIC_CHARS = 240;
const ASSEMBLY_URL = "https://www.assemblee-nationale.fr/";

type Parties = Map<string, { label: string; name: string }>;

function partiesOf(bundle: DashboardBundle | null): Parties {
  const parties: Parties = new Map();
  for (const party of (bundle?.parties || []) as Array<{ id?: string; label?: string; name?: string }>) {
    if (party.id) {
      parties.set(party.id, { label: party.label || party.id, name: party.name || party.label || party.id });
    }
  }
  return parties;
}

function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

function dayLabel(date: string, today: string): string {
  const options: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" };
  if (date.slice(0, 4) !== today.slice(0, 4)) {
    options.year = "numeric";
  }
  const label = new Intl.DateTimeFormat("fr-FR", options).format(new Date(`${date}T12:00:00Z`));
  return capitalize(label.replace(/^(\S+) 1 /, "$1 1er "));
}

function timeLabel(startsAt: string): string {
  const [hours, minutes] = startsAt.slice(11, 16).split(":");
  if (!hours) {
    return "";
  }
  return minutes && minutes !== "00" ? `${Number(hours)} h ${minutes}` : `${Number(hours)} h`;
}

function builtAtLabel(builtAt: string): string {
  const date = new Date(builtAt);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Europe/Paris",
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value || "";
  return `${fmtDay(`${value("year")}-${value("month")}-${value("day")}`)} à ${Number(value("hour"))} h ${value("minute")}`;
}

function monthLabel(day: string): string {
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day.slice(0, 7)}-15T12:00:00Z`));
}

function procedureLabel(procedure: string): string {
  return capitalize(procedure.replace(/-Article\s*(\S+)/i, " (article $1)"));
}

function groupLabel(group: string, parties: Parties): string {
  const party = parties.get(group);
  if (!party) {
    return group ? escapeHtml(group) : "";
  }
  return `<abbr title="${escapeHtml(party.name)}">${escapeHtml(party.label)}</abbr>`;
}

function coauthorsText(count: number): string {
  return count > 0 ? ` et ${plural(count, "autre auteur", "autres auteurs")}` : "";
}

function depositText(card: DossierCard, feminine: boolean): string {
  return card.depositedOn ? `, ${feminine ? "déposée" : "déposé"} le ${fmtDay(card.depositedOn)}` : "";
}

// "Proposition de loi de Mme X (SOC) et 2 autres auteurs, déposée le 4 mars 2025".
export function originLine(card: DossierCard, parties: Parties): string {
  const author = card.author;
  const name = author ? escapeHtml(author.name) : "";
  const group = author?.group ? ` (${groupLabel(author.group, parties)})` : "";
  const others = author ? coauthorsText(author.coauthors) : "";
  if (card.kind === "projet") {
    const senate = card.origin === "senat" ? ", examiné d’abord par le Sénat" : "";
    return `Projet de loi du Gouvernement${senate}${depositText(card, false)}`;
  }
  if (card.kind === "proposition") {
    if (card.origin === "senat") {
      return `Proposition de loi sénatoriale${name ? `, déposée par ${name}${others}` : ""}${card.depositedOn ? ` le ${fmtDay(card.depositedOn)}` : ""}`;
    }
    return `Proposition de loi${name ? ` de ${name}${group}${others}` : ""}${depositText(card, true)}`;
  }
  if (card.kind === "resolution") {
    return `Proposition de résolution${name ? ` de ${name}${group}${others}` : ""}${depositText(card, true)}`;
  }
  return escapeHtml(card.procedure);
}

function cardTitle(card: DossierCard): string {
  return escapeHtml(card.title || card.subject || card.uid);
}

// The text page when the analytics base holds the dossier; otherwise its card
// on the agenda page (`onAgenda`: the link is written in that page).
function textHref(card: DossierCard, onAgenda: boolean): string {
  if (card.hasPage) {
    return `/texte/${encodeURIComponent(card.uid)}`;
  }
  return `${onAgenda ? "" : "/agenda"}#texte-${escapeHtml(card.uid)}`;
}

function themesLine(card: DossierCard, view: AgendaView): string {
  if (!card.themes.length) {
    return "";
  }
  const since = view.memorySince ? ` depuis ${monthLabel(view.memorySince)}` : "";
  const themes = card.themes.map((theme) => {
    const link = `<a href="/hemicycle?theme=${encodeURIComponent(theme.id)}">${escapeHtml(theme.label)}</a>`;
    if (!view.memorySince) {
      return link;
    }
    return `${link} : ${plural(theme.speeches, "intervention", "interventions")} et ${plural(theme.keyVotes, "vote clé", "votes clés")}${since}`;
  });
  return `<p class="agenda-text-line"><span class="agenda-label">${card.themes.length > 1 ? "Thèmes" : "Thème"}</span> ${themes.join(" ; ")}</p>`;
}

function memoryBlock(card: DossierCard, view: AgendaView): string {
  const memory = card.memory;
  if (!memory) {
    return "";
  }
  if (!memory.speeches && !memory.votes) {
    return `<p class="agenda-memory agenda-memory-empty">Aucune intervention ni aucun scrutin en séance rattachés à ce texte depuis ${monthLabel(view.memorySince)} dans nos données.</p>`;
  }
  const lines: string[] = [];
  if (memory.speeches) {
    const last = memory.lastDate ? ` ; la dernière le ${fmtDay(memory.lastDate)}` : "";
    const sittings = memory.sittings === 1 ? "en une séance" : `au cours de ${plural(memory.sittings, "séance", "séances")}`;
    lines.push(`<p>${plural(memory.speeches, "intervention", "interventions")} sur ce texte, ${sittings}${last}.</p>`);
  }
  if (memory.votes) {
    lines.push(`<p>${plural(memory.votes, "scrutin public", "scrutins publics")} sur ce texte.</p>`);
  }
  if (memory.keyVotes.length) {
    const votes = memory.keyVotes
      .map(
        (vote) =>
          `<li>${fmtDay(vote.date)} : ${escapeHtml(vote.title)}, <strong>${vote.adopted ? "adopté" : "rejeté"}</strong> (<a href="${escapeHtml(vote.url)}" target="_blank" rel="noopener">scrutin n° ${vote.number}</a>)</li>`,
      )
      .join("");
    lines.push(`<ul class="agenda-votes">${votes}</ul>`);
  }
  return `<div class="agenda-memory"><h4>Déjà en séance</h4>${lines.join("")}</div>`;
}

function dossierCard(card: DossierCard, view: AgendaView, parties: Parties): string {
  const origin = originLine(card, parties);
  const committee = card.committee
    ? `<p class="agenda-text-line"><span class="agenda-label">Commission saisie au fond</span> ${escapeHtml(card.committee)}</p>`
    : "";
  return `<article class="agenda-text" id="texte-${escapeHtml(card.uid)}">
  <h3>${card.hasPage ? `<a href="${textHref(card, true)}">${cardTitle(card)}</a>` : cardTitle(card)}</h3>
  ${origin ? `<p class="agenda-text-origin">${origin}</p>` : ""}
  ${committee}
  ${themesLine(card, view)}
  ${memoryBlock(card, view)}
  <p class="agenda-text-link"><a href="${escapeHtml(card.url)}" target="_blank" rel="noopener">Le dossier sur le site de l’Assemblée nationale</a></p>
</article>`;
}

// A dossier title short enough to stand above the official wording of the
// point; longer ones only repeat it.
const SHORT_TITLE_CHARS = 110;
// Official wordings past these lengths get a « full title » toggle: the
// stylesheet clamps them to three lines (the whole text stays in the page),
// which hold about 140 characters on a phone and 240 on a wide screen.
const LONG_SUBJECT_CHARS = 140;
const VERY_LONG_SUBJECT_CHARS = 240;

function tag(text: string, kind: "lavande" | "line"): string {
  return `<span class="tag tag-${kind}">${escapeHtml(text)}</span>`;
}

function itemTags(item: { state: string; type: string; procedure: string }): string {
  const tags: string[] = [];
  if (/vote/i.test(item.type)) {
    tags.push(tag(item.type, "lavande"));
  }
  if (item.state === "eventuel") {
    tags.push(tag("Inscription éventuelle", "line"));
  }
  if (item.procedure) {
    tags.push(tag(procedureLabel(item.procedure), "line"));
  }
  return tags.length ? `<p class="tag-row agenda-item-tags">${tags.join("")}</p>` : "";
}

// One point of the order of business. Each text is linked once, the first
// time it comes up on the page (« Le texte et ce qui en a déjà été dit »);
// later points name it by its short title, linked to the same place: the
// text page when there is one, its card further down otherwise.
function agendaItem(
  item: { state: string; type: string; subject: string; procedure: string; dossiers: string[] },
  cards: Map<string, DossierCard>,
  linked: Set<string>,
): string {
  const texts = item.dossiers.map((uid) => cards.get(uid)).filter((card): card is DossierCard => Boolean(card));
  const shorts: string[] = [];
  const links: string[] = [];
  for (const card of texts) {
    const short = card.title && card.title.length <= SHORT_TITLE_CHARS && card.title !== item.subject ? cardTitle(card) : "";
    const anchor = textHref(card, true);
    if (!linked.has(card.uid)) {
      linked.add(card.uid);
      if (short) {
        shorts.push(`<p class="agenda-item-short">${short}</p>`);
      }
      links.push(`<a class="agenda-item-link" href="${anchor}">Le texte et ce qui en a déjà été dit</a>`);
    } else if (short) {
      shorts.push(`<a class="agenda-item-short" href="${anchor}">${short}</a>`);
    } else {
      links.push(`<a class="agenda-item-link" href="${anchor}">Le texte, présenté plus bas</a>`);
    }
  }
  const long = item.subject.length > LONG_SUBJECT_CHARS;
  const size = long ? ` is-long${item.subject.length > VERY_LONG_SUBJECT_CHARS ? " is-very-long" : ""}` : "";
  const toggle = long
    ? `<details class="agenda-item-full"><summary><span class="when-closed">Lire l’intitulé complet</span><span class="when-open">Réduire l’intitulé</span></summary></details>`
    : "";
  const linksLine = links.length ? `<p class="agenda-item-links">${links.join("")}</p>` : "";
  return `<li class="agenda-item${size}">${shorts.join("")}
          <p class="agenda-item-subject">${escapeHtml(item.subject)}</p>${toggle}${itemTags(item)}${linksLine}</li>`;
}

function committeeItem(meeting: CommitteeMeeting): string {
  const flags = [meeting.openToPress ? "ouverte à la presse" : "", meeting.video ? "retransmise" : ""].filter(Boolean);
  const topics = meeting.topics.slice(0, TOPICS_SHOWN).map((topic) => {
    const text = topic.replace(/^[\s–—-]+/, "");
    return `<li>${escapeHtml(text.length > TOPIC_CHARS ? `${text.slice(0, TOPIC_CHARS - 1).trimEnd()}…` : text)}</li>`;
  });
  const more = meeting.topics.length > TOPICS_SHOWN ? `<li class="agenda-more">et ${plural(meeting.topics.length - TOPICS_SHOWN, "autre point", "autres points")}</li>` : "";
  const organ = meeting.organ
    ? `<strong${meeting.organName && meeting.organName !== meeting.organ ? ` title="${escapeHtml(meeting.organName)}"` : ""}>${escapeHtml(meeting.organ)}</strong>`
    : "<strong>Réunion</strong>";
  return `<li><span class="agenda-time">${timeLabel(meeting.startsAt)}</span> ${organ}${flags.length ? ` <span class="agenda-flags">(${flags.join(", ")})</span>` : ""}${topics.length || more ? `<ul class="agenda-topics">${topics.join("")}${more}</ul>` : ""}</li>`;
}

const AGENDA_WARNING =
  "L’ordre du jour est fixé par la Conférence des présidents et peut changer jusqu’à la séance : un point « éventuel » n’est pas encore confirmé.";

export function renderAgenda(view: AgendaView, bundle: DashboardBundle | null): string {
  const parties = partiesOf(bundle);
  const cards = new Map(view.dossiers.map((card) => [card.uid, card]));
  const linked = new Set<string>();
  const updated = builtAtLabel(view.builtAt);
  const until = view.lastConfirmedSitting ? ` Les séances sont annoncées jusqu’au ${fmtDay(view.lastConfirmedSitting)}.` : "";
  const source = `<p class="agenda-source">Ordre du jour publié par l’Assemblée nationale${updated ? `, mis à jour le ${updated}` : ""}.${until}</p>`;

  const sittingDays = view.days.filter((day) => day.sittings.length);
  const committeeDays = view.days.filter((day) => day.committees.length);
  const jumps = [
    ...sittingDays.map((day) => `<li><a href="#jour-${day.date}">${dayLabel(day.date, view.today)}</a></li>`),
    view.dossiers.length ? `<li><a href="#agendaTexts">Les textes</a></li>` : "",
    committeeDays.length ? `<li><a href="#agendaCommittees">En commission</a></li>` : "",
  ].join("");
  const jump = jumps ? `<nav class="agenda-jump" aria-label="Aller à un jour"><ul>${jumps}</ul></nav>` : "";

  const sittings = sittingDays.length
    ? sittingDays
        .map((day) => {
          const blocks = day.sittings
            .map((sitting) => {
              const items = sitting.items.length
                ? `<ol class="agenda-items">${sitting.items.map((item) => agendaItem(item, cards, linked)).join("")}</ol>`
                : `<p class="agenda-empty">Ordre du jour pas encore publié.</p>`;
              const flags = [sitting.state === "eventuel" ? tag("Séance éventuelle", "line") : "", sitting.video ? tag("Retransmise", "line") : ""].filter(Boolean);
              return `<div class="agenda-sitting">
        <div class="agenda-sitting-head"><p class="agenda-time">${timeLabel(sitting.startsAt)}</p>${flags.length ? `<p class="tag-row">${flags.join("")}</p>` : ""}</div>
        ${items}
      </div>`;
            })
            .join("");
          return `<section class="agenda-day" id="jour-${day.date}" aria-labelledby="jour-${day.date}-titre">
      <h3 class="agenda-day-title" id="jour-${day.date}-titre">${dayLabel(day.date, view.today)}</h3>
      ${blocks}
    </section>`;
        })
        .join("")
    : `<p class="agenda-empty">Aucune séance publique n’est annoncée pour le moment.</p>`;

  const texts = view.dossiers.length
    ? `<section class="agenda-block agenda-texts" aria-labelledby="agendaTexts">
  <h2 class="page-h2" id="agendaTexts">Les textes au programme</h2>
  <p class="agenda-note">Pour chaque texte : qui l’a déposé, la commission qui l’a examiné, son thème et ce qu’Hemiscope a déjà relevé en séance publique.</p>
  <div class="agenda-text-list">${view.dossiers.map((card) => dossierCard(card, view, parties)).join("")}</div>
</section>`
    : "";

  const committees = committeeDays.length
    ? `<section class="agenda-block agenda-committees" aria-labelledby="agendaCommittees">
  <h2 class="page-h2" id="agendaCommittees">En commission cette semaine</h2>
  <div class="page-card agenda-committee-list">
  ${committeeDays
    .map(
      (day) =>
        `<details class="agenda-committee-day"><summary>${dayLabel(day.date, view.today)} · ${plural(day.committees.length, "réunion", "réunions")}</summary><ul>${day.committees
          .map(committeeItem)
          .join("")}</ul></details>`,
    )
    .join("")}
  </div>
</section>`
    : "";

  return `${source}
${jump}
<section class="agenda-block agenda-sittings" aria-labelledby="agendaSittings">
  <h2 class="page-h2" id="agendaSittings">En séance publique</h2>
  <div class="page-card agenda-sitting-list">
    ${sittings}
    <p class="agenda-warning">${AGENDA_WARNING}</p>
  </div>
</section>
${texts}
${committees}`;
}

function unavailable(): string {
  return `<section class="page-card"><p>L’agenda n’est pas disponible pour le moment. L’ordre du jour officiel est publié sur le
  <a href="${ASSEMBLY_URL}">site de l’Assemblée nationale</a>.</p></section>`;
}

export function withAgenda(
  html: string,
  agenda: Agenda | null,
  analytics: Analytics | null,
  bundle: DashboardBundle | null,
  today: string,
): string {
  let body = unavailable();
  if (agenda) {
    try {
      body = renderAgenda(agendaView(agenda, analytics, today), bundle);
    } catch (error) {
      console.error("Agenda page failed:", error);
    }
  }
  return html.replace(AGENDA_SLOT, body);
}

// Home page: the texts coming up in the next days, as cards. Official titles
// can run to five lines: the stylesheet clamps them, the link keeps them whole.
const KIND_LABELS: Record<string, string> = {
  projet: "Projet de loi",
  proposition: "Proposition de loi",
  resolution: "Proposition de résolution",
};

function teaserCard(card: DossierCard, view: AgendaView, parties: Parties): string {
  const kind = KIND_LABELS[card.kind];
  const tags = [
    kind ? `<span class="home-tag">${kind}</span>` : "",
    card.themes[0] ? `<span class="home-tag home-tag-line">${escapeHtml(card.themes[0].label)}</span>` : "",
  ].join("");
  return `<li class="home-bill">
        ${tags ? `<p class="home-bill-meta">${tags}</p>` : ""}
        <h3 class="home-bill-title"><a href="${textHref(card, false)}">${cardTitle(card)}</a></h3>
        <p class="home-bill-origin">${originLine({ ...card, depositedOn: "" }, parties)}</p>
        <p class="home-bill-when">${CALENDAR_ICON}<span>En séance publique le <time datetime="${card.firstDate}">${dayLabel(card.firstDate, view.today).replace(/^./, (c) => c.toLowerCase())}</time></span></p>
      </li>`;
}

const CALENDAR_ICON =
  '<svg class="home-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
const ARROW_ICON = '<svg class="home-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';

export function renderAgendaTeaser(view: AgendaView, bundle: DashboardBundle | null): string {
  const parties = partiesOf(bundle);
  const until = addDays(view.today, TEASER_DAYS - 1);
  const coming = view.dossiers.filter((card) => card.firstDate <= until);
  const cards = coming.slice(0, TEASER_TEXTS);
  const updated = builtAtLabel(view.builtAt);
  const lead = cards.length
    ? `${coming.length > 1 ? `${coming.length} textes sont inscrits` : "Un texte est inscrit"} à l’ordre du jour de la séance publique d’ici au ${fmtDay(until)}${
        coming.length > cards.length ? `. Voici les ${cards.length} premiers` : ""
      }.`
    : `Aucun texte n’est inscrit en séance publique d’ici au ${fmtDay(until)}. L’ordre du jour, fixé chaque semaine par la Conférence des présidents, peut encore s’enrichir.`;
  const list = cards.length ? `<ul class="home-week-list">${cards.map((card) => teaserCard(card, view, parties)).join("")}</ul>` : "";
  return `<section class="home-section home-week" data-feature="agenda" aria-labelledby="homeWeekTitle">
  <div class="home-wrap">
    <div class="home-week-head">
      <div>
        <h2 class="home-h2" id="homeWeekTitle">Ce qu’il se passe à l’Assemblée cette semaine</h2>
        <p class="home-lead">${lead}</p>
      </div>
      ${updated ? `<p class="home-week-updated">Ordre du jour officiel mis à jour le ${updated}</p>` : ""}
    </div>
    ${list}
    <p class="home-week-more"><a class="home-more" href="/agenda">Tout l’agenda de la semaine, commissions comprises${ARROW_ICON}</a></p>
  </div>
</section>`;
}

export function withAgendaTeaser(
  html: string,
  agenda: Agenda | null,
  analytics: Analytics | null,
  bundle: DashboardBundle | null,
  today: string,
): string {
  let teaser = "";
  if (agenda) {
    try {
      teaser = renderAgendaTeaser(agendaView(agenda, analytics, today, { days: TEASER_DAYS, committeeDays: 0 }), bundle);
    } catch (error) {
      console.error("Agenda teaser failed:", error);
    }
  }
  return html.replace(TEASER_SLOT, teaser);
}
