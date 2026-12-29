// Markdown variants of the fiches (/scrutin/<n>.md, /texte/<uid>.md,
// /depute/<id>.md), for agents and AI readers. Same facts, same section
// titles and same sources as the HTML page, which stays the reference (the
// variant is served noindex). The hemicycle becomes a table of the groups.
// Every link is absolute; every value that comes from data is escaped so it
// cannot open a heading, a list, a link or a table cell.
import type { DeputyPage, DeputyVote, DossierPage, VotePage } from "./analytics.ts";
import type { CourtMention } from "./budget-data.ts";
import type { DashboardBundle } from "./data.ts";
import { analysisMarkdown, themeLead, type DeputyAnalysis, type ThemeInfo } from "./deputy-analysis.ts";
import {
  ACTIVITY_LEAD, activityTexts, bundled, DEPUTY_COURT_TITLE, DEPUTY_QUESTIONS, deputyCourtLead, deviationsLead, hasDeputyCourt, type DeputyCourt, displayName, groupPosition, officialUrl, percent, seatLayout,
  talkTexts, voiceOf,
} from "./deputy-page.ts";
import { CUT_NOTE, moveText, MOVES_LEAD } from "./amendment-parts.ts";
import { siglesIn, sourceLabel, termOf, textTerms } from "./glossary.ts";
import { agree, authorSummary, frenchDate, groupPositionLabel, homeOf, votePath, type VotePosition } from "./fiche-parts.ts";
import {
  BRIEF_MORE, BRIEF_TITLE, briefAttribution, chamberGroups, COURT_METHOD, COURT_TITLE, CRTC_LABEL, courtLead, cosignersLine, debateLead, hasCourtSection, hasMissionsSection, MISSIONS_INDEX,
  MISSIONS_LEAD, MISSIONS_TITLE, type TextExtras, debateQuestions, debateTitle, finalReading, GOVERNMENT_AUTHOR, laneLabel, nextLane, PATH_LEAD,
  PATH_TITLE, personName, WORDS_TITLE, providesLead, quotedDays, statusNote, textFigures, textLede, textType, votesLead,
} from "./text-page.ts";
import {
  beforeLead, constituencies, constituencyLabel, explainQuestions, groupedLabelText, groupsLead, partiesOf, partyOf, POSITION_TEXT, resultSentence,
  amendmentOutcome, LISTED_SUMMARY, SAME_DAY_SHOWN, voteHeading, voteKind, type Party,
} from "./vote-page.ts";

export type MarkdownContext = { baseURL: string; bundle: DashboardBundle | null };

// ---------- Escaping ----------

// Plain text from data, on one line, with every character that could start
// Markdown structure escaped.
export function markdownText(value: string): string {
  let text = String(value ?? "").replace(/\s+/g, " ").trim();
  text = text.replace(/[\\`*_[\]<>|~]/g, "\\$&").replace(/&(?=#?\w+;)/g, "\\&");
  if (/^[#+=-]/.test(text)) return `\\${text}`;
  return text.replace(/^(\d+)([.)])/, "$1\\$2");
}

function markdownUrl(url: string): string {
  return url.replace(/[\s()<>]/g, (char) => (char === " " ? "%20" : `%${char.charCodeAt(0).toString(16).toUpperCase()}`));
}

function link(label: string, url: string): string {
  return `[${markdownText(label)}](${markdownUrl(url)})`;
}

function table(headers: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count > 1 ? many : one}`;
}

function isDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day);
}

function document(blocks: Array<string | false | null | undefined>): string {
  return `${blocks.filter((block): block is string => Boolean(block)).join("\n\n")}\n`;
}

function aiNotice(baseURL: string, generatedOn: string): string {
  return `Écrit par une IA à partir des débats, non relu. Chaque phrase cite sa source. Généré le ${frenchDate(generatedOn)}. [Notre méthode](${baseURL}/methode)`;
}

function aiQuotesNotice(baseURL: string): string {
  return `Citations choisies par une IA dans le compte rendu, non relues. Les sigles et le vote du groupe viennent de l'Assemblée. [Notre méthode](${baseURL}/methode)`;
}

function reference(canonical: string): string {
  return `Version Markdown de la fiche ${link(canonical, canonical)}, qui fait référence.`;
}

function sources(lines: string[], canonical: string): string {
  return [
    "## Sources",
    lines.filter(Boolean).map((line) => `- ${line}`).join("\n"),
    `Une erreur ? Signalez-la depuis ${link("la fiche", canonical)}, nous corrigeons et datons chaque correction.`,
  ].join("\n\n");
}

function groupName(party: Party): string {
  return party.name && party.name !== party.label ? `${markdownText(party.label)} (${markdownText(party.name)})` : markdownText(party.label);
}

function outcome(adopted: boolean): string {
  return adopted ? "Adopté" : "Rejeté";
}

function voteLine(baseURL: string, vote: { number: number; label: string; adopted: boolean; pour: number; contre: number; abstention: number }, home: string | null = null): string {
  return `- ${link(vote.label, `${baseURL}${votePath(vote.number, home)}`)} : ${outcome(vote.adopted)}, ${vote.pour} pour, ${vote.contre} contre, ${vote.abstention} abst.`;
}

// ---------- Vote ----------

const POSITIONS: VotePosition[] = ["pour", "contre", "abstention", "nv"];

function whoVoted(page: VotePage, parties: Map<string, Party>, baseURL: string): string[] {
  const blocks: string[] = [];
  for (const group of page.groups) {
    const seats = page.seats.filter((seat) => seat.party === group.party && seat.id && seat.name && seat.position !== "vac");
    if (!seats.length) continue;
    const lines = POSITIONS.map((position) => {
      const names = seats
        .filter((seat) => seat.position === position)
        .map((seat) => ({ id: seat.id, name: displayName(seat.name) }))
        .sort((a, b) => a.name.localeCompare(b.name, "fr"));
      if (!names.length) return "";
      const people = names.map((person) => link(person.name, `${baseURL}/depute/${encodeURIComponent(person.id)}`)).join(", ");
      return `- ${capitalise(POSITION_TEXT[position])} (${names.length}) : ${people}`;
    }).filter(Boolean);
    blocks.push(`### ${groupName(partyOf(parties, group.party))}\n\n${lines.join("\n")}`);
  }
  return blocks;
}

export function voteMarkdown(page: VotePage, context: MarkdownContext): string {
  const { baseURL, bundle } = context;
  const parties = partiesOf(bundle);
  const canonical = `${baseURL}${votePath(page.number, page.home)}`;
  const { pour, contre, abstention, nonVotants, exprimes } = page.counts;
  const tags = [voteKind(page), page.themes[0]?.label, outcome(page.adopted)].filter((tag): tag is string => Boolean(tag));
  const when = isDay(page.date) ? `${capitalise(frenchDate(page.date, { weekday: true }))}, séance publique` : "Séance publique";

  const absent = nonVotants
    ? `**${nonVotants === 1 ? "1 député·e n'a pas pris part au vote." : `${nonVotants} député·es n'ont pas pris part au vote.`}** C'est courant : une partie siège en commission ou en circonscription. La présence en séance ne mesure pas tout le travail d'un·e député·e.`
    : "";
  const result = [
    "## Le résultat en dix secondes",
    table(["Pour", "Contre", "Abstentions", "Suffrages exprimés", "N'ont pas pris part au vote"], [[pour, contre, abstention, exprimes, nonVotants].map(String)]),
    page.type === "MOC"
      ? `**Il fallait ${page.threshold} voix pour l'adopter.** Une motion de censure doit réunir la majorité absolue des 577 sièges, quel que soit le nombre de présents. Seules les voix pour sont comptées. ${glossaryLinks(["motion-de-censure", "majorite-absolue"], baseURL)}`
      : `**Il fallait ${page.threshold} voix pour l'adopter.** C'est la moitié des ${exprimes} suffrages exprimés (les votes pour et contre), plus une. Les abstentions ne comptent pas : elles ne font ni gagner ni perdre un texte. [Comment nous comptons](${baseURL}/methode#seuil) ${glossaryLinks(["suffrages-exprimes"], baseURL)}`,
    absent,
    `Source : ${link(`Scrutin public n° ${page.number}, Assemblée nationale`, page.url)}`,
  ].filter(Boolean).join("\n\n");

  const groups = [
    "## Le vote de chaque groupe",
    groupsLead(page),
    table(
      ["Groupe", "Position du groupe", "Pour", "Contre", "Abstentions", "N'ont pas voté"],
      page.groups.map((group) => [
        groupName(partyOf(parties, group.party)),
        groupPositionLabel(group.position),
        String(group.pour), String(group.contre), String(group.abstention), String(group.nonVotants),
      ]),
    ),
    `Le groupe est celui de chaque député·e le jour du vote. [Comment nous comptons](${baseURL}/methode#votes)`,
  ].join("\n\n");

  let before = "";
  if (page.dossier) {
    const textUrl = `${baseURL}/texte/${encodeURIComponent(page.dossier.uid)}`;
    const rows = page.sameDay.slice(0, SAME_DAY_SHOWN).map((vote) => {
      const summary = authorSummary(vote.amendment?.summary || "", LISTED_SUMMARY);
      return voteLine(baseURL, { ...vote, label: groupedLabelText(vote.label, vote.amendment, parties) }, page.home) + (summary ? `\n  Selon son auteur : « ${markdownText(summary)} »` : "");
    });
    before = [
      "## Ce qui s'est joué avant ce vote",
      beforeLead(page),
      rows.join("\n"),
      link("Voir la fiche du texte", textUrl),
    ].filter(Boolean).join("\n\n");
  }

  let amendment = "";
  if (page.amendment) {
    const summary = authorSummary(page.amendment.summary, 500);
    const lines = page.amendment.dispositif.split("\n").filter(Boolean);
    const moves = page.amendment.moves.map((move) => `- ${moveText(move, markdownText(move.programme))}`);
    amendment = [
      "## Ce que proposait l'amendement",
      `**${markdownText(groupedLabelText(page.label, page.amendment, parties))}**`,
      page.amendment.target ? markdownText(page.amendment.target) : "",
      summary ? `Selon son auteur : « ${markdownText(summary)} »` : "",
      lines.length ? `Modification proposée :\n\n${lines.map((line) => `> ${markdownText(line)}`).join("\n>\n")}` : "",
      lines.length && page.amendment.dispositif.endsWith("…") ? CUT_NOTE : "",
      moves.length ? `${MOVES_LEAD}\n\n${moves.join("\n")}` : "",
      markdownText(amendmentOutcome(page.amendment.status)),
      link("Lire l'amendement sur le site de l'Assemblée nationale", page.amendment.url),
    ].filter(Boolean).join("\n\n");
  }

  const who = [
    "## Et votre député·e, qu'a-t-il ou elle voté ?",
    "Le vote de chaque député·e est public : il est publié par l'Assemblée le soir même. Les groupes sont dans l'ordre de l'hémicycle.",
    ...whoVoted(page, parties, baseURL),
    link("Voir le vote de chaque député·e dans l'outil Hémicycle", `${baseURL}/hemicycle?onglet=votes&scrutin=${page.number}`),
  ].join("\n\n");

  const questions = explainQuestions(page);
  const explain = questions.length
    ? ["## Ce vote, et après ?", ...questions.map(([question, answer]) => `### ${question}\n\n${answer}`)].join("\n\n")
    : "";

  const text = page.home && page.dossier ? `${baseURL}/texte/${encodeURIComponent(page.home)}` : "";
  const room = text && page.dossier
    ? `Un vote du texte ${link(page.dossier.title, `${text}#v-${page.number}`)} : ${link("Le texte", `${text}#h-clear`)} · ${link(`Les votes (${page.dossier.votes})`, `${text}#h-votes`)} · ${link("Ce qu'en disent les groupes", `${text}#h-groups`)}`
    : "";

  return document([
    `# ${markdownText(voteHeading(page))}`,
    reference(canonical),
    room,
    `Scrutin n° ${page.number} · ${tags.map(markdownText).join(" · ")} · ${when}`,
    markdownText(resultSentence(page)),
    amendment,
    result,
    groups,
    before,
    who,
    explain,
    sources([
      `Résultat et votes nominatifs : ${link(`scrutin public n° ${page.number}`, page.url)}, Assemblée nationale, vote du ${frenchDate(page.date)}.`,
      page.amendment ? `Objet de l'amendement, sort et exposé sommaire de son auteur : ${link("amendement", page.amendment.url)}, Assemblée nationale.` : "",
      page.dossierUrl ? `Parcours du texte : ${link("dossier législatif", page.dossierUrl)}. Le compte rendu officiel fait foi.` : "Le compte rendu officiel fait foi.",
    ], canonical),
  ]);
}

// ---------- Text ----------

type Quote = { quote: string; author: string; date: string; url: string };

function quoteSource(item: { author: string; date: string; url: string }, role = ""): string {
  const name = personName(item.author);
  const who = item.url ? link(name, item.url) : markdownText(name);
  const what = role ? `${who}, ${markdownText(role)}` : who;
  return isDay(item.date) ? `${what}, séance du ${frenchDate(item.date)}` : what;
}

function quoteBlock(item: Quote, prefix = ""): string {
  return `> ${markdownText(item.quote)}\n>\n> ${prefix}${quoteSource(item)}`;
}

function textHead(page: DossierPage, canonical: string): string[] {
  const tags = [textType(page), page.domain?.label].filter((tag): tag is string => Boolean(tag)).map(markdownText).join(" · ");
  const lede = textLede(page);
  const status = `**Où en est-il** : ${markdownText(page.status.label)}${isDay(page.status.date) ? `, le ${frenchDate(page.status.date)}` : ""}. ${statusNote(page)}`;
  const figures = textFigures(page);
  return [
    `# ${markdownText(page.title)}`,
    reference(canonical),
    tags,
    lede ? markdownText(lede) : "",
    briefMarkdown(page),
    status,
    figures.length ? `En chiffres : ${figures.map(([n, label]) => `${markdownText(n)} ${label}`).join(" · ")}.` : "",
  ].filter(Boolean);
}

function briefMarkdown(page: DossierPage): string {
  const motives = page.motives;
  if (!motives?.paragraphs.length) return "";
  return [
    `## ${BRIEF_TITLE}`,
    `${briefAttribution(motives)} :`,
    motives.paragraphs.map((text) => `> ${markdownText(text)}`).join("\n>\n"),
    link(BRIEF_MORE, motives.url),
  ].join("\n\n");
}

// The acronyms the fiche names (its lede, its exposé, what it provides), spelled out and sourced.
function siglesMarkdown(page: DossierPage, baseURL: string): string {
  const texts = [textLede(page), ...(page.motives?.paragraphs || []), ...(page.description?.provides.map((item) => item.text) || [])];
  const terms = siglesIn(texts);
  if (!terms.length) return "";
  const items = terms.map((term) => `- **${markdownText(term.label)}** : ${markdownText(term.definition)} (${link(sourceLabel(term), term.source)}, ${link("le glossaire", `${baseURL}/glossaire#${term.id}`)})`);
  return ["## Les sigles du texte", items.join("\n")].join("\n\n");
}

function authorsMarkdown(page: DossierPage, context: MarkdownContext, parties: Map<string, Party>): string {
  const seats = constituencies(context.bundle);
  const people = page.authors.main.map((author) => {
    const seat = author.seat || (author.id ? constituencyLabel(seats.get(author.id)) : "");
    const name = author.id ? link(author.name, `${context.baseURL}/depute/${encodeURIComponent(author.id)}`) : markdownText(author.name);
    const details = [author.party ? groupName(partyOf(parties, author.party)) : "", seat ? markdownText(seat) : ""].filter(Boolean);
    return `- ${name}${details.length ? `, ${details.join(", ")}` : ""}`;
  });
  if (!people.length && page.kind === "projet") people.push(`- Le Gouvernement. ${GOVERNMENT_AUTHOR}`);
  const { cosigners, byGroup } = page.authors;
  if (!people.length && !cosigners) return "";
  const cos = cosigners
    ? `${cosignersLine(page)}${byGroup.length ? ` : ${byGroup.map((item) => `${markdownText(partyOf(parties, item.party).label)} ${item.count}`).join(", ")}` : ""}.`
    : "";
  return ["## Qui l'a déposé", people.join("\n"), cos].filter(Boolean).join("\n\n");
}

function pathMarkdown(page: DossierPage, baseURL: string): string {
  if (!page.steps.length) return "";
  const steps = page.steps.map((step) => {
    const range = isDay(step.date)
      ? (step.end && isDay(step.end) ? `du ${frenchDate(step.date)} au ${frenchDate(step.end)}` : `le ${frenchDate(step.date)}`)
      : "";
    const when = [range, step.current ? "vous êtes ici" : step.planned ? "à venir" : ""].filter(Boolean).join(", ");
    const detail = [step.detail ? markdownText(step.detail) : "", step.voteNumber ? link("Le vote", `${baseURL}${votePath(step.voteNumber, homeOf(page, step.voteNumber))}`) : ""].filter(Boolean).join(". ");
    return `- **${laneLabel(step)}**${when ? `, ${when}` : ""} : ${markdownText(step.title)}${detail ? `. ${detail}` : ""}`;
  });
  if (page.next) {
    const lane = nextLane(page) === "sn" ? "Sénat" : "Assemblée";
    steps.push(`- **${lane}**, à venir : ${markdownText(page.next.title)}${page.next.detail ? `. ${markdownText(page.next.detail)}` : ""}`);
  }
  return [
    `## ${PATH_TITLE}`,
    PATH_LEAD,
    steps.join("\n"),
    page.url ? `Étapes tirées du ${link("dossier législatif de l'Assemblée", page.url)}.` : "",
  ].filter(Boolean).join("\n\n");
}

// The glossary cards of a page, as links: the official sheet and our glossary.
function glossaryLinks(ids: string[], baseURL: string): string {
  return ids.map((id) => {
    const term = termOf(id);
    return `${markdownText(term.label)} : ${link("fiche de l'Assemblée nationale", term.source)}, ${link("le glossaire", `${baseURL}/glossaire#${term.id}`)}.`;
  }).join(" ");
}

function wordsMarkdown(procedure: TextExtras["procedure"], baseURL: string): string {
  const terms = procedure ? textTerms(procedure) : [];
  if (!terms.length) return "";
  const items = terms.map(({ term, facts }) => {
    const known = facts.map((fact) => `${markdownText(fact.text)}${fact.link ? ` ${link(fact.link.label, `${baseURL}${fact.link.href}`)}` : ""}`).join(" ");
    return `- **${markdownText(term.label)}** : ${markdownText(term.definition)} Sur ce texte : ${known} (${link("fiche de l'Assemblée nationale", term.source)}, ${link("le glossaire", `${baseURL}/glossaire#${term.id}`)})`;
  });
  return [`## ${WORDS_TITLE}`, items.join("\n")].join("\n\n");
}

function providesMarkdown(page: DossierPage, baseURL: string): string {
  const description = page.description;
  if (!description?.provides.length) return "";
  const items = description.provides.map((item) => `- ${markdownText(item.text)} (${quoteSource(item, item.role)})`);
  return ["## Ce que prévoit le texte", providesLead(description.provides.length), aiNotice(baseURL, description.generatedOn), items.join("\n")].join("\n\n");
}

// The same order and words as the unfolded vote of the HTML text page.
function positionsText(vote: DossierPage["readings"][number]["votes"][number], parties: Map<string, Party>): string {
  const order = [...parties.keys()];
  const rank = (party: string) => (order.indexOf(party) === -1 ? order.length : order.indexOf(party));
  const parts = (["pour", "contre", "abstention", ""] as const).map((position) => {
    const groups = vote.groups.filter((group) => group.position === position).sort((a, b) => rank(a.party) - rank(b.party));
    return groups.length ? `${groupPositionLabel(position)} ${groups.map((group) => markdownText(partyOf(parties, group.party).label)).join(", ")}` : "";
  }).filter(Boolean);
  return parts.length ? `Position des groupes : ${parts.join(" ; ")}` : "";
}

function votesMarkdown(page: DossierPage, baseURL: string, parties: Map<string, Party>): string {
  if (!page.readings.length) return "";
  const reading = finalReading(page);
  const final = reading?.final;
  const card = reading && final
    ? [
      `### Vote sur l'ensemble du texte : ${markdownText(reading.label)}${isDay(reading.date) ? `, ${frenchDate(reading.date)}` : ""}`,
      `${outcome(final.adopted)} par ${final.pour} voix pour, ${final.contre} contre et ${final.abstention} ${agree(final.abstention, "abstention", "abstentions")}. ${link("Le vote expliqué, groupe par groupe", `${baseURL}${votePath(final.number, homeOf(page, final.number))}`)}`,
    ].join("\n\n")
    : "";
  const lists = page.readings.map((item) => [
    `### ${markdownText(item.label)}`,
    `${isDay(item.date) ? `${capitalise(frenchDate(item.date))}, ` : ""}${plural(item.votes.length, "vote", "votes")}.`,
    item.votes.map((vote) => {
      const line = voteLine(baseURL, { ...vote, label: groupedLabelText(vote.label, vote.amendment, parties) }, vote.home);
      const positions = positionsText(vote, parties);
      if (!vote.amendment) return positions ? `${line}\n  ${positions}` : line;
      const summary = authorSummary(vote.amendment.summary, LISTED_SUMMARY);
      const change = item.votes.length > 150 ? "" : authorSummary(vote.amendment.dispositif.split("\n").join(" "), 300);
      return [
        line,
        summary ? `  Selon son auteur : « ${markdownText(summary)} »` : "",
        change ? `  Modification proposée : « ${markdownText(change)} »` : "",
        ...vote.amendment.moves.map((move) => `  ${moveText(move, markdownText(move.programme))}`),
        positions ? `  ${positions}` : "",
        `  ${link("L'amendement sur le site de l'Assemblée", vote.amendment.url)}`,
      ].filter(Boolean).join("\n");
    }).join("\n"),
  ].filter(Boolean).join("\n\n"));
  return ["## Les votes sur ce texte", votesLead(page), card, ...lists].filter(Boolean).join("\n\n");
}

function groupsMarkdown(page: DossierPage, context: MarkdownContext, parties: Map<string, Party>, finalVote: VotePage | null): string {
  const said = page.description?.groups || [];
  if (!said.length) return "";
  const byGroup = new Map(said.map((item) => [item.group, item]));
  const chamber = chamberGroups(context.bundle);
  const ids = chamber.map((group) => group.party);
  for (const item of said) if (!ids.includes(item.group)) ids.push(item.group);
  const positions = new Map((finalVote?.groups || []).map((group) => [group.party, group.position]));
  const voteOf = (party: string) => {
    if (!finalVote || !positions.has(party)) return "";
    return groupPositionLabel(positions.get(party) || "");
  };
  const voteNote = finalVote ? `, à côté du vote du groupe le ${frenchDate(finalVote.date)}` : "";
  const headers = ["Groupe", "Sièges", ...(finalVote ? [`Vote du groupe le ${frenchDate(finalVote.date)}`] : [])];
  const seats = chamber.length
    ? table(headers, chamber.map((group) => [groupName(partyOf(parties, group.party)), String(group.seats), ...(finalVote ? [voteOf(group.party) || "Inconnu"] : [])]))
    : "";
  const panels = ids.map((id) => {
    const item = byGroup.get(id);
    const vote = voteOf(id);
    const lines = [`### ${groupName(partyOf(parties, id))}`];
    if (vote && finalVote) lines.push(`Vote le ${frenchDate(finalVote.date)} : ${vote}.`);
    const these = item?.these || [];
    const args = item?.arguments || [];
    const asks = item?.mesures || [];
    if (!these.length && !args.length && !asks.length) {
      lines.push(`Aucune citation de ce groupe n'a été retenue dans les débats de ce texte.${vote ? " Seul son vote est connu." : ""}`);
    } else {
      if (these.length) lines.push("**Sa position**", ...these.map((quote) => quoteBlock(quote)));
      if (args.length) lines.push("**Ses arguments**", ...args.map((quote) => quoteBlock(quote)));
      if (asks.length) lines.push("**Ce qu'il demande**", ...asks.map((quote) => quoteBlock(quote)));
    }
    return lines.join("\n\n");
  });
  return [
    "## Ce que chaque groupe en a dit",
    `La même grille pour tous : sa position, ses arguments, ce qu'il demande. Uniquement des citations exactes du compte rendu des débats${voteNote}.`,
    seats,
    ...panels,
    aiQuotesNotice(context.baseURL),
  ].filter(Boolean).join("\n\n");
}

function debateMarkdown(page: DossierPage, baseURL: string, parties: Map<string, Party>): string {
  const questions = debateQuestions(page);
  if (!questions.length) return "";
  const blocks = questions.map((item) => [
    `### ${markdownText(item.question)}`,
    debateLead(item),
    ...item.positions.map((position) => quoteBlock(position, `${markdownText(partyOf(parties, position.group).label)}, `)),
  ].join("\n\n"));
  return [`## ${debateTitle(questions.length)}`, ...blocks, aiQuotesNotice(baseURL)].join("\n\n");
}

// One sentence naming the Cour, as a quote with its speaker and sitting.
function courtQuoteMarkdown(item: CourtMention, withAuthor: boolean): string {
  const chamber = item.body === "crtc" ? `${CRTC_LABEL} · ` : "";
  const who = withAuthor && item.author ? `${markdownText(personName(item.author))}, ` : "";
  const sitting = isDay(item.date) ? `séance du ${frenchDate(item.date)}` : "séance";
  return `> ${markdownText(item.quote)}\n>\n> ${chamber}${who}${item.url ? link(sitting, item.url) : sitting}`;
}

function missionsMarkdown(page: DossierPage, missions: TextExtras["missions"], baseURL: string): string {
  if (!hasMissionsSection(page, missions)) return "";
  return [
    `## ${MISSIONS_TITLE}`,
    MISSIONS_LEAD,
    missions.map((mission) => `- ${link(mission.label, `${baseURL}/budget/${encodeURIComponent(mission.slug)}`)}`).join("\n"),
    link(MISSIONS_INDEX, `${baseURL}/budget`),
  ].join("\n\n");
}

function courtMarkdown(court: TextExtras["court"], baseURL: string): string {
  if (!hasCourtSection(court)) return "";
  return [`## ${COURT_TITLE}`, courtLead(court), `${COURT_METHOD} [Notre méthode](${baseURL}/methode)`, ...court.items.map((item) => courtQuoteMarkdown(item, true))].join("\n\n");
}

export function textMarkdown(page: DossierPage, context: MarkdownContext & { finalVote?: VotePage | null; extras?: TextExtras }): string {
  const { baseURL, bundle } = context;
  const parties = partiesOf(bundle);
  const canonical = `${baseURL}/texte/${encodeURIComponent(page.uid)}`;
  const dossier = page.url ? `${link("dossier législatif", page.url)} et scrutins publics de l'Assemblée nationale` : "scrutins publics de l'Assemblée nationale";
  const lines = [`Parcours, auteurs et votes : ${dossier}.`];
  if (page.motives) lines.push(`Le texte en bref : ${link("exposé des motifs", page.motives.url)} du texte déposé, cité mot pour mot.`);
  if (page.description) {
    const days = quotedDays(page).map((day) => frenchDate(day));
    const list = days.length > 1 ? `${days.slice(0, -1).join(", ")} et du ${days[days.length - 1]}` : days[0];
    lines.push(days.length
      ? `Citations : comptes rendus ${days.length > 1 ? "des séances" : "de la séance"} du ${list}. Le compte rendu officiel fait foi.`
      : "Citations : comptes rendus des séances. Le compte rendu officiel fait foi.");
  } else {
    lines.push("Le compte rendu officiel fait foi.");
  }
  return document([
    ...textHead(page, canonical),
    authorsMarkdown(page, context, parties),
    pathMarkdown(page, baseURL),
    wordsMarkdown(context.extras?.procedure, baseURL),
    siglesMarkdown(page, baseURL),
    providesMarkdown(page, baseURL),
    votesMarkdown(page, baseURL, parties),
    missionsMarkdown(page, context.extras?.missions, baseURL),
    groupsMarkdown(page, context, parties, context.finalVote || null),
    debateMarkdown(page, baseURL, parties),
    courtMarkdown(context.extras?.court, baseURL),
    sources(lines, canonical),
  ]);
}

// ---------- Deputy ----------

function deputyVoteLine(baseURL: string, vote: DeputyVote & { adopted?: boolean }): string {
  const outcomeText = vote.adopted === undefined ? "" : `, ${vote.adopted ? "adopté" : "rejeté"}`;
  const label = { pour: "Pour", contre: "Contre", abstention: "Abstention", nv: "N'a pas voté", vac: "Siège vacant" }[vote.position];
  return `- ${link(vote.label, `${baseURL}/scrutin/${vote.number}`)} : ${label} ; groupe : ${groupPosition(vote.group)} ; ${isDay(vote.date) ? frenchDate(vote.date) : ""}${outcomeText}`;
}

type DeputyMarkdownContext = MarkdownContext & {
  firstDate?: string;
  court?: DeputyCourt;
  analysis?: DeputyAnalysis | null;
  theme?: ThemeInfo | null;
  themeLabel?: (id: string) => string;
};

export function deputyMarkdown(page: DeputyPage, context: DeputyMarkdownContext): string {
  const { baseURL, bundle } = context;
  const analysis = context.analysis || null;
  const themeLabel = context.themeLabel || ((id: string) => id);
  if (context.theme && analysis) return deputyThemeMarkdown(page, { ...context, analysis, theme: context.theme, themeLabel });
  const parties = partiesOf(bundle);
  const voice = voiceOf(page.name);
  const mandate = bundled(page, bundle);
  const party = partyOf(parties, page.party);
  const name = displayName(page.name);
  const canonical = `${baseURL}/depute/${encodeURIComponent(page.id)}`;
  const layout = seatLayout(page, bundle, parties, voice, mandate);
  const who = [`Groupe : ${groupName(party)}`, mandate.constituency ? markdownText(mandate.constituency) : ""].filter(Boolean).join(" · ");

  const { speeches, votes, finals } = page.activity;
  const activity = activityTexts(page, voice, context.firstDate || "");
  const activitySection = [
    `## ${activity.title}`,
    ACTIVITY_LEAD,
    [
      `- Prises de parole : ${speeches}${speeches ? `, ${activity.spoke}` : `. ${activity.spoke}`}`,
      `- Votes publics : ${votes}. ${activity.group}`,
      `- Votes sur l'ensemble d'un texte : ${finals.took} sur ${finals.held}. ${activity.held}`,
    ].join("\n"),
    `Ces repères comptent la séance publique seulement. [Comment lire ces chiffres](${baseURL}/methode#comparables)`,
  ].join("\n\n");

  const topics = page.topics.length
    ? [
      `## Les sujets dont ${voice.pronoun} parle le plus`,
      `Part de ses ${speeches} prises de parole qui touchent chaque thème. Une intervention peut en toucher plusieurs.`,
      table(["Thème", "Interventions", "Part"], page.topics.map((topic) => [link(topic.label, `${baseURL}/depute/${encodeURIComponent(page.id)}/theme/${encodeURIComponent(topic.id)}`), String(topic.speeches), `${percent(topic.share)} %`])),
      `[Comment un discours est rattaché à un thème](${baseURL}/methode#themes-discours)`,
    ].join("\n\n")
    : "";

  const blocks: string[] = [];
  if (page.finalVotes.length) {
    blocks.push(
      "## Ses votes sur les textes importants",
      "Les derniers votes sur l'ensemble d'un texte, avec la position de son groupe.",
      page.finalVotes.map((vote) => deputyVoteLine(baseURL, vote)).join("\n"),
    );
  }
  if (page.deviations.comparable) {
    blocks.push(`## Quand ${voice.pronoun} a voté autrement que son groupe`, deviationsLead(page, voice));
    if (page.deviations.latest.length) blocks.push(page.deviations.latest.map((vote) => deputyVoteLine(baseURL, vote)).join("\n"));
  }
  const text = page.deposited;
  if (text) {
    if (!blocks.length) blocks.push("## Son dernier texte déposé");
    const url = `${baseURL}/texte/${encodeURIComponent(text.uid)}`;
    const cosigners = text.cosigners ? `avec ${plural(text.cosigners, "cosignataire", "cosignataires")}` : "sans cosignataire";
    const filed = text.filed && isDay(text.filed) ? `Déposé le ${frenchDate(text.filed)}, ${cosigners}.` : `Déposé ${cosigners}.`;
    blocks.push(`### Texte déposé : ${link(text.title, url)}`, `${filed}${text.status ? ` Où il en est : ${markdownText(text.status)}.` : ""}`);
  }

  const talks = page.debates.length
    ? [
      "## Ses dernières prises de parole",
      "Chaque ligne mène au passage du compte rendu officiel.",
      page.debates.map((debate) => {
        // The full date: without the HTML's <time datetime>, a day without its year would be ambiguous.
        const { shown, detail } = talkTexts(page, debate);
        const day = isDay(debate.date) ? frenchDate(debate.date) : shown;
        const title = debate.url ? link(debate.title, debate.url) : markdownText(debate.title);
        return `- ${day} : ${title} (${detail})`;
      }).join("\n"),
    ].join("\n\n")
    : "";

  const lines = [
    `Votes : scrutins publics de l'Assemblée nationale. Prises de parole : comptes rendus des séances publiques. Mandat et circonscription : ${link("fiche officielle", officialUrl(page))}.`,
  ];
  if (isDay(page.dataDate)) lines.push(`Données arrêtées au ${frenchDate(page.dataDate)}.`);

  return document([
    `# ${markdownText(name)}`,
    reference(canonical),
    mandate.current ? "" : voice.former,
    who,
    layout ? markdownText(layout.label) : "",
    link("Sa fiche à l'Assemblée", officialUrl(page)),
    activitySection,
    topics,
    blocks.join("\n\n"),
    analysis ? analysisMarkdown(analysis, voice, null, themeLabel, baseURL).join("\n") : "",
    talks,
    hasDeputyCourt(context.court || null)
      ? [`## ${DEPUTY_COURT_TITLE}`, deputyCourtLead(context.court!), `${COURT_METHOD} [Notre méthode](${baseURL}/methode)`,
        ...context.court!.items.map((item) => courtQuoteMarkdown(item, false))].join("\n\n")
      : "",
    ["## Lire ces chiffres sans se tromper", ...DEPUTY_QUESTIONS.map(([question, answer]) => `### ${question}\n\n${answer}`)].join("\n\n"),
    sources(lines, canonical),
  ]);
}

// The deputy's page on one theme: her or his share of speech, announcements,
// votes and speeches on the theme, as on /depute/<id>/theme/<theme>.
function deputyThemeMarkdown(
  page: DeputyPage,
  context: DeputyMarkdownContext & { analysis: DeputyAnalysis; theme: ThemeInfo; themeLabel: (id: string) => string },
): string {
  const { baseURL, analysis, theme } = context;
  const voice = voiceOf(page.name);
  const name = displayName(page.name);
  const canonical = `${baseURL}/depute/${encodeURIComponent(page.id)}/theme/${encodeURIComponent(theme.id)}`;
  const lines = [
    `Votes : scrutins publics de l'Assemblée nationale. Prises de parole : comptes rendus des séances publiques. Mandat et circonscription : ${link("fiche officielle", officialUrl(page))}.`,
  ];
  if (isDay(page.dataDate)) lines.push(`Données arrêtées au ${frenchDate(page.dataDate)}.`);
  return document([
    `# ${markdownText(name)}`,
    reference(canonical),
    `## Sur « ${markdownText(theme.label)} »`,
    themeLead(analysis, theme, voice),
    link("Sa fiche à l'Assemblée", officialUrl(page)),
    link("Toute sa fiche", `${baseURL}/depute/${encodeURIComponent(page.id)}`),
    link("Comment un discours est rattaché à un thème", `${baseURL}/methode#themes-discours`),
    analysisMarkdown(analysis, voice, theme, context.themeLabel, baseURL).join("\n"),
    sources(lines, canonical),
  ]);
}
