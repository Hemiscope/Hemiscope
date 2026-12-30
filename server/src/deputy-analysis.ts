import type { Analytics } from "./analytics.ts";
import { frenchDate, groupPositionLabel, icon, voteLabel, votePath, type VotePosition } from "./fiche-parts.ts";
import { escapeHtml } from "./mailer.ts";
import { mark } from "./vote-page.ts";

// The tool's analyses of a deputy, on the deputy's own page (2026-12-17: the
// page is the deputy's home). They come from Analytics.politician(), the same
// function as the tool's deputy view, over the whole legislature, so both show
// the same figures. Each section carries `fsec--analyse`: the HTML holds all of
// it for every visitor and crawler, fiches.js meters it in the browser, and the
// page's JSON-LD declares it (isAccessibleForFree: false) as Google asks.

export type DeputyAnalysis = NonNullable<ReturnType<Analytics["politician"]>>;
export type ThemeInfo = { id: string; label: string };
type Voice = { subject: string; pronoun: string };

export const ANALYSIS_SELECTOR = ".fsec--analyse";
// A theme page is indexed from this many speeches on the theme.
export const DEPUTY_THEME_MIN = 5;
const WORDS_SHOWN = 12;

export const STANCE_METHOD = "Estimation automatique : nous repérons dans le compte rendu les annonces de vote explicites (« nous voterons ce texte », « je voterai contre ») ; les phrases conditionnelles, les souhaits et les questions sont écartés. Sur un échantillon vérifié à la main, 98 % des annonces retenues sont correctes. Lisez toujours la citation.";
export const ABSENCE_CAVEAT = "Une absence n'est pas forcément un manque d'assiduité : travaux en commission, mission, délégation de vote non utilisée, congé. Seul le vote exprimé est public.";
export const SESSION_METHOD = "Interruptions : les apartés notés comme tels au compte rendu, rapportés aux séances où la personne a parlé ou interrompu, et comparés aux député·es présent·es dans au moins 10 séances. Une réplique revient au moins 3 fois, dans 3 séances. Applaudissements : ceux que le compte rendu attribue à des groupes d'un autre camp ; les camps sont les alliances électorales de juin 2024. « Qui il nomme » : « monsieur », « madame » ou le prénom, suivis du nom d'un autre député. Formulation : taux pour 1 000 mots, affichés quand ils sont parmi les 10 % les plus hauts ou les plus bas ; ils décrivent une façon de parler, pas un caractère.";
export const WORDS_METHOD = "Expressions employées nettement plus que par le reste de l'Assemblée, au moins 3 fois et dans au moins 3 séances, classées par nombre d'emplois. Le badge ×N dit combien de fois plus souvent, en proportion du temps de parole.";

const STANCE_LEVELS: Record<string, string> = {
  favorable: "Pour",
  "plutot-favorable": "Plutôt pour",
  partage: "Partagé",
  "plutot-defavorable": "Plutôt contre",
  defavorable: "Contre",
  "non-exprime": "Non exprimé",
};
const WORDING_LABELS: Record<string, string> = {
  negation: "Négations (« ne … pas »)",
  obligation: "Obligations (« doit », « il faut »)",
  possibility: "Possibilités (« peut »)",
  je: "« je »",
  nous: "« nous »",
  vous: "« vous »",
};

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString("fr-FR")} ${count > 1 ? many : one}`;
}

function pct(share: number): string {
  return `${Math.round(share * 100)} %`;
}

function fixed(value: number): string {
  return value >= 10 ? Math.round(value).toLocaleString("fr-FR") : value.toLocaleString("fr-FR", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
}

function when(day: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(day || "") ? `<time datetime="${day}">${frenchDate(day)}</time>` : "";
}

function sitting(row: { date?: string; url?: string; debate?: string }): string {
  const date = when(row.date || "");
  const label = date ? `séance du ${date}` : "compte rendu";
  const link = row.url ? `<a href="${escapeHtml(row.url)}" target="_blank" rel="noopener">${label}</a>` : label;
  return `${link}${row.debate ? `, débat « ${escapeHtml(row.debate)} »` : ""}`;
}

function cite(quote: string, caption: string): string {
  return `<figure class="cite"><blockquote>${escapeHtml(quote)}</blockquote><figcaption>${caption}</figcaption></figure>`;
}

// The first `shown` items, the rest folded (still in the HTML, for crawlers): the page stays short on a phone.
function folded(items: string[], shown: number, what: string): string {
  if (items.length <= shown) return `<div class="debate__list">${items.join("")}</div>`;
  const rest = items.length - shown;
  return `<div class="debate__list">${items.slice(0, shown).join("")}</div>`
    + `<details class="fold"><summary>Voir ${rest > 1 ? `les ${rest} autres ${what}` : `l'autre`}</summary><div class="debate__list">${items.slice(shown).join("")}</div></details>`;
}

function section(id: string, title: string, lead: string, body: string, opts: { lock?: string; method?: string } = {}): string {
  const method = opts.method ? `<details class="how"><summary>Comment c'est compté</summary><p>${escapeHtml(opts.method)}</p></details>` : "";
  return `<section class="fsec fsec--analyse" aria-labelledby="${id}">
    <div class="wrap two">
      <div class="fsec__head stick">
        <h2 class="h2" id="${id}">${title}</h2>
        ${lead ? `<p class="lead">${lead}</p>` : ""}
        ${method}
      </div>
      <div class="analyse__body">${opts.lock || ""}${body}</div>
    </div>
  </section>`;
}

// Shown by fiches.js once the free analyses are used up; hidden in the cached HTML.
export function lockPanel(id: string, theme: string): string {
  const back = `?connexion=1&depute=${encodeURIComponent(id)}${theme ? `&theme=${encodeURIComponent(theme)}` : ""}`;
  return `<aside class="lock" data-meter-lock hidden data-depute="${escapeHtml(id)}" data-theme="${escapeHtml(theme)}">
        <p class="lock__t">Vous avez lu vos analyses gratuites.</p>
        <p>Créez un compte pour continuer : ses annonces de vote, ses interventions, sa façon de débattre. C'est gratuit, sans publicité, et un e-mail suffit.</p>
        <a class="btn btn--nuit" href="/hemicycle${escapeHtml(back)}">Créer mon compte gratuit</a>
      </aside>`;
}

// ---------- Announced and cast votes ----------

type StanceQuote = { stance: string; quote: string; date: string; debate: string; url?: string };
type Stance = { theme: string; level: string; favorable: number; unfavorable: number; mixed: number; quotes: StanceQuote[] };
type ListedVote = { number: number; date: string; title: string; adopted: boolean; home?: string | null; position: string; groupPosition?: string };

function stanceCounts(stance: Stance): string {
  const parts: string[] = [];
  if (stance.favorable) parts.push(plural(stance.favorable, "annonce pour", "annonces pour"));
  if (stance.unfavorable) parts.push(plural(stance.unfavorable, "annonce contre", "annonces contre"));
  if (stance.mixed) parts.push(plural(stance.mixed, "abstention", "abstentions"));
  return parts.join(", ");
}

function stanceItem(stance: Stance, themeLabel: (id: string) => string): string {
  const quote = stance.quotes[0];
  const head = `<span class="tag tag--line">${escapeHtml(STANCE_LEVELS[stance.level] || stance.level)}</span> <b>${escapeHtml(themeLabel(stance.theme))}</b> · ${escapeHtml(stanceCounts(stance))}`;
  if (!quote) return `<p class="stance">${head}</p>`;
  return `<div class="stance"><p class="stance__h">${head}</p>${cite(quote.quote, sitting(quote))}</div>`;
}

const LISTED_POSITION: Record<string, [VotePosition, string]> = {
  pour: ["pour", "Pour"],
  contre: ["contre", "Contre"],
  abstention: ["abstention", "Abstention"],
  "non-votant": ["nv", "Non-votant·e"],
};

function listedVote(vote: ListedVote): string {
  const [shape, label] = LISTED_POSITION[vote.position] || ["nv", "N'a pas voté"];
  const group = vote.groupPosition ? `<span>groupe : ${escapeHtml(groupPositionLabel(vote.groupPosition).toLowerCase())}</span>` : "";
  return `<li class="vrow">${mark(shape)}<p class="vrow__t"><a href="${votePath(vote.number, vote.home || null)}">${escapeHtml(voteLabel(vote.title))}</a></p>`
    + `<p class="vrow__m"><span class="vrow__pos">${label}</span>${group}<span>${when(vote.date)}, ${vote.adopted ? "adopté" : "rejeté"}</span></p></li>`;
}

function stancesSection(a: DeputyAnalysis, voice: Voice, theme: ThemeInfo | null, themeLabel: (id: string) => string, lock: string): string {
  const stances = (a.stances || []) as Stance[];
  const votes = a.votes as { cast: number; keyVotesHeld?: number; absentKey?: number; themeVotes?: number | null; list?: ListedVote[] };
  const parts: string[] = [];
  parts.push(stances.length
    ? folded(stances.map((stance) => stanceItem(stance, themeLabel)), 3, "annonces")
    : `<p>Aucune annonce de vote explicite repérée${theme ? " sur ce thème" : ""}.</p>`);
  if (theme) {
    const list = votes.list || [];
    parts.push(`<h3 class="h3 u-mt-8">Ses votes sur des textes du thème</h3>`);
    parts.push(list.length
      ? `<p class="u-mt-4">${escapeHtml(plural(votes.themeVotes ?? list.length, "vote", "votes"))} sur des textes du thème ; les plus récents :</p><ol class="vlist panel u-mt-4">${list.slice(0, 8).map(listedVote).join("")}</ol>`
      : "<p class=\"u-mt-4\">Aucun vote public sur un texte de ce thème.</p>");
  } else if (votes.keyVotesHeld) {
    parts.push(`<h3 class="h3 u-mt-8">Les votes clés</h3>
        <p class="u-mt-4">${voice.subject} n'a pas pris part à ${votes.absentKey ?? 0} des ${votes.keyVotesHeld} votes clés tenus pendant son mandat, hors motions de censure.</p>
        <p class="src u-mt-4">${escapeHtml(ABSENCE_CAVEAT)}</p>`);
  }
  const title = `Ce qu'${voice.pronoun} a annoncé${theme ? " et voté sur ce thème" : " en séance"}`;
  return section("h-stances", escapeHtml(title), "Les annonces de vote faites dans l'hémicycle, avec la phrase exacte.", parts.join("\n"), { lock, method: STANCE_METHOD });
}

// ---------- Whole paragraphs ----------

type Excerpt = { date: string; debate: string; theme?: string; snippet: string; url?: string };

function excerptsSection(a: DeputyAnalysis, theme: ThemeInfo | null, themeLabel: (id: string) => string): string {
  const excerpts = (a.excerpts || []) as Excerpt[];
  if (!excerpts.length) return "";
  const items = excerpts.map((row) => {
    const tag = row.theme && !theme ? `<span class="tag tag--line">${escapeHtml(themeLabel(row.theme))}</span> ` : "";
    return cite(row.snippet, `${tag}${sitting(row)}`);
  });
  return section(
    "h-excerpts",
    theme ? "Ses interventions sur ce thème" : "Ses interventions",
    "Des paragraphes entiers, tels qu'ils figurent au compte rendu officiel, avec le débat d'origine.",
    folded(items, 2, "interventions"),
  );
}

// ---------- In the chamber ----------

type Rank = { higher: number; lower: number; pool: number } | null;
type Flavor = {
  interruptions?: { count: number; sittings: number; perSitting: number; median: number | null; rank: Rank; favorites: Array<{ quote: string; count: number; sittings: number; date: string; debate?: string; url?: string }> };
  applause?: { count: number; sittings: number; rank: Rank; moments: Array<{ quote: string; detail?: string; date: string; debate?: string; url?: string }> } | null;
  named?: Array<{ id: string; name: string; count: number; sittings: number; quote: string; date: string; url?: string }>;
  wording?: { sentence: string; standouts: Array<{ key: string; rate: number; chamber: number; ratio: number }> } | null;
};

function rankShare(rank: Rank, more: string, less: string): string {
  if (!rank?.pool) return "";
  return rank.lower >= rank.higher
    ? `${more} ${pct(rank.lower / rank.pool)} des député·es`
    : `${less} ${pct(rank.higher / rank.pool)} des député·es`;
}

// « voir les N »: opens the occurrences a figure counts (counted.js), the
// whole legislature like the page. Without JavaScript, the link shows the
// list as the API returns it.
function countedLink(a: DeputyAnalysis, list: "interruptions" | "applaudissements", count: number): string {
  if (!count) return "";
  const href = `/api/palmares/${list}/${encodeURIComponent(a.id)}`;
  const label = count === 1 ? "voir l'occurrence" : `voir les ${count}`;
  return ` <a class="counted-link" href="${escapeHtml(href)}" rel="nofollow" data-counted-list="${list}" data-counted-id="${escapeHtml(a.id)}" data-counted-name="${escapeHtml(a.name)}" data-counted-count="${count}">${escapeHtml(label)}</a>`;
}

function sessionSection(a: DeputyAnalysis, voice: Voice): string {
  const flavor = (a.flavor || {}) as Flavor;
  const parts: string[] = [];
  const interruptions = flavor.interruptions;
  if (interruptions?.sittings) {
    const unit = interruptions.perSitting >= 2 ? "interruptions" : "interruption";
    const rank = rankShare(interruptions.rank, "plus que", "moins que");
    const median = interruptions.median != null ? ` (médiane : ${fixed(interruptions.median)})` : "";
    parts.push(`<h3 class="h3">Ses interruptions</h3><p class="u-mt-4"><b>${fixed(interruptions.perSitting)}</b> ${unit} par séance${rank ? ` : ${rank}${median}` : ""}.${countedLink(a, "interruptions", interruptions.count)}</p>`);
    if (interruptions.favorites.length) {
      parts.push(`<div class="u-mt-4">${folded(interruptions.favorites.map((row) => cite(row.quote, `${plural(row.count, "fois", "fois")} en ${plural(row.sittings, "séance", "séances")}, la dernière : ${sitting(row)}`)), 2, "répliques")}</div>`);
    }
  }
  const applause = flavor.applause;
  if (applause?.sittings) {
    const title = voice.pronoun === "elle" ? "Applaudie au-delà de son camp" : voice.pronoun === "il" ? "Applaudi au-delà de son camp" : "Applaudi·e au-delà de son camp";
    const rank = rankShare(applause.rank, "plus souvent que", "moins souvent que");
    const line = applause.count
      ? `<b>${plural(applause.count, "fois", "fois")}</b> sur la législature${rank ? ` : ${rank}` : ""}.${countedLink(a, "applaudissements", applause.count)}`
      : "Aucun applaudissement venu d'un autre camp sur la législature.";
    parts.push(`<h3 class="h3 u-mt-8">${title}</h3><p class="u-mt-4">${line}</p>`);
    if (applause.moments.length) {
      parts.push(`<div class="u-mt-4">${folded(applause.moments.map((row) => cite(row.quote, `${row.detail ? `${escapeHtml(row.detail)} ` : ""}${sitting(row)}`)), 1, "moments")}</div>`);
    }
  }
  const named = flavor.named || [];
  if (named.length) {
    const title = voice.pronoun === "elle" ? "Qui elle nomme" : voice.pronoun === "il" ? "Qui il nomme" : "Qui elle ou il nomme";
    parts.push(`<h3 class="h3 u-mt-8">${title}</h3><div class="u-mt-4">${folded(named.map((row) => {
      const who = `<a href="/depute/${encodeURIComponent(row.id)}">${escapeHtml(row.name)}</a>`;
      return cite(row.quote, `${who}, ${plural(row.count, "fois", "fois")} en ${plural(row.sittings, "séance", "séances")}, dernier exemple : ${sitting(row)}`);
    }), 2, "collègues")}</div>`);
  }
  const wording = flavor.wording;
  if (wording && (wording.sentence || wording.standouts.length)) {
    const title = voice.pronoun === "elle" ? "Comment elle formule" : voice.pronoun === "il" ? "Comment il formule" : "Comment elle ou il formule";
    const items = wording.standouts.map((row) => {
      const more = row.ratio > 1;
      return `<li><b>${escapeHtml(WORDING_LABELS[row.key] || row.key)}</b> : ${fixed(row.rate)} pour 1 000 mots, parmi les 10 % de député·es qui en emploient le ${more ? "plus" : "moins"} (hémicycle : ${fixed(row.chamber)}).</li>`;
    });
    parts.push(`<h3 class="h3 u-mt-8">${title}</h3>${wording.sentence ? `<p class="u-mt-4">${escapeHtml(wording.sentence)}</p>` : ""}${items.length ? `<ul class="wording u-mt-4">${items.join("")}</ul>` : ""}`);
  }
  if (!parts.length) return "";
  return section("h-session", "En séance", "Ce que le compte rendu note de sa façon de débattre : interruptions, applaudissements, collègues interpellé·es.", parts.join("\n"), { method: SESSION_METHOD });
}

// ---------- Words ----------

type Phrase = { ngram: string; count: number; ratio: number | null; rest?: number };

export function distinctivePhrases(a: DeputyAnalysis, limit = WORDS_SHOWN): Phrase[] {
  const groups = ((a.words as { distinctive?: Record<string, Phrase[]> })?.distinctive) || {};
  return Object.values(groups).flat()
    .sort((x, y) => y.count - x.count || x.ngram.localeCompare(y.ngram, "fr"))
    .slice(0, limit);
}

function wordsSection(a: DeputyAnalysis, voice: Voice): string {
  const phrases = distinctivePhrases(a);
  if (!phrases.length) return "";
  const items = phrases.map((row) => {
    const badge = row.ratio ? `×${fixed(row.ratio)}` : `${plural(row.rest ?? 0, "fois", "fois")} ailleurs`;
    return `<li><b>${escapeHtml(row.ngram)}</b><span>${plural(row.count, "emploi", "emplois")}</span><small>${badge}</small></li>`;
  });
  return section("h-words", "Ses mots", `Les expressions qui ${voice.pronoun === "elle ou il" ? "la ou le" : voice.pronoun === "elle" ? "la" : "le"} distinguent du reste de l'hémicycle.`, `<ul class="words">${items.join("")}</ul>`, { method: WORDS_METHOD });
}

// ---------- Theme summary (theme page only, not metered: a plain aggregate) ----------

export function themeShare(a: DeputyAnalysis, themeId: string): { speeches: number; share: number } {
  const row = ((a.themes || []) as Array<{ id: string; speechCount: number; share: number }>).find((item) => item.id === themeId);
  return { speeches: row?.speechCount || 0, share: row?.share || 0 };
}

export function themeLead(a: DeputyAnalysis, theme: ThemeInfo, voice: Voice): string {
  const { speeches, share } = themeShare(a, theme.id);
  return speeches
    ? `${plural(speeches, "intervention", "interventions")} sur ce thème, soit ${pct(share)} de sa parole en séance.`
    : `${voice.subject} n'a pas pris la parole sur ce thème.`;
}

export function themeSection(a: DeputyAnalysis, theme: ThemeInfo, voice: Voice, deputyId: string): string {
  return `<section class="fsec" aria-labelledby="h-theme">
    <div class="wrap">
      <div class="fsec__head">
        <h2 class="h2" id="h-theme">Sur « <span class="hl">${escapeHtml(theme.label)}</span> »</h2>
        <p class="lead">${escapeHtml(themeLead(a, theme, voice))}</p>
      </div>
      <p class="u-mt-6"><a class="more" href="/depute/${encodeURIComponent(deputyId)}">Toute sa fiche${icon("arrow")}</a></p>
      <p class="u-mt-4"><a class="more" href="/methode#themes-discours">Comment un discours est rattaché à un thème${icon("arrow")}</a></p>
    </div>
  </section>`;
}

export function analysisSections(a: DeputyAnalysis, voice: Voice, theme: ThemeInfo | null, themeLabel: (id: string) => string, deputyId: string): string {
  const lock = lockPanel(deputyId, theme?.id || "");
  const sections = [
    stancesSection(a, voice, theme, themeLabel, lock),
    excerptsSection(a, theme, themeLabel),
    theme ? "" : sessionSection(a, voice),
    theme ? "" : wordsSection(a, voice),
  ];
  return sections.filter(Boolean).join("\n");
}

// ---------- Markdown: the same facts, for language models ----------

function mdQuote(text: string): string {
  return `> ${text.replace(/\s+/g, " ").trim()}`;
}

function mdSitting(row: { date?: string; url?: string; debate?: string }): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(row.date || "") ? frenchDate(row.date || "") : "";
  const label = day ? `séance du ${day}` : "compte rendu";
  return `${row.url ? `[${label}](${row.url})` : label}${row.debate ? `, débat « ${row.debate} »` : ""}`;
}

export function analysisMarkdown(a: DeputyAnalysis, voice: Voice, theme: ThemeInfo | null, themeLabel: (id: string) => string, baseURL = ""): string[] {
  const lines: string[] = [];
  const stances = (a.stances || []) as Stance[];
  lines.push(`## Ce qu'${voice.pronoun} a annoncé${theme ? " et voté sur ce thème" : " en séance"}`, "");
  if (!stances.length) lines.push("Aucune annonce de vote explicite repérée.", "");
  for (const stance of stances) {
    lines.push(`- ${STANCE_LEVELS[stance.level] || stance.level}, ${themeLabel(stance.theme)} (${stanceCounts(stance)})`);
    const quote = stance.quotes[0];
    if (quote) lines.push(`  ${mdQuote(quote.quote)}`, `  ${mdSitting(quote)}`);
  }
  lines.push("", STANCE_METHOD, "");
  const votes = a.votes as { keyVotesHeld?: number; absentKey?: number; list?: ListedVote[] };
  if (theme) {
    lines.push("### Ses votes sur des textes du thème", "");
    for (const vote of (votes.list || []).slice(0, 8)) {
      const [, label] = LISTED_POSITION[vote.position] || ["nv", "N'a pas voté"];
      lines.push(`- ${label} : [${voteLabel(vote.title)}](${baseURL}${votePath(vote.number, vote.home || null)}), ${frenchDate(vote.date)}, ${vote.adopted ? "adopté" : "rejeté"}`);
    }
    lines.push("");
  }
  if (!theme && votes.keyVotesHeld) {
    lines.push(`${voice.subject} n'a pas pris part à ${votes.absentKey ?? 0} des ${votes.keyVotesHeld} votes clés tenus pendant son mandat, hors motions de censure. ${ABSENCE_CAVEAT}`, "");
  }
  const excerpts = (a.excerpts || []) as Excerpt[];
  if (excerpts.length) {
    lines.push(theme ? "## Ses interventions sur ce thème" : "## Ses interventions", "");
    for (const row of excerpts) lines.push(mdQuote(row.snippet), "", mdSitting(row), "");
  }
  if (!theme) {
    const flavor = (a.flavor || {}) as Flavor;
    const session: string[] = [];
    if (flavor.interruptions?.sittings) {
      session.push(`- Interruptions : ${fixed(flavor.interruptions.perSitting)} par séance${flavor.interruptions.median != null ? ` (médiane : ${fixed(flavor.interruptions.median)})` : ""}.`);
      for (const row of flavor.interruptions.favorites) session.push(`  ${mdQuote(row.quote)}`, `  ${row.count} fois, la dernière : ${mdSitting(row)}`);
    }
    if (flavor.applause?.sittings) {
      session.push(`- Applaudissements venus d'un autre camp : ${flavor.applause.count}.`);
      for (const row of flavor.applause.moments) session.push(`  ${mdQuote(row.quote)}`, `  ${row.detail ? `${row.detail} ` : ""}${mdSitting(row)}`);
    }
    for (const row of flavor.named || []) {
      session.push(`- Nomme [${row.name}](${baseURL}/depute/${encodeURIComponent(row.id)}) : ${row.count} fois.`, `  ${mdQuote(row.quote)}`, `  ${mdSitting(row)}`);
    }
    if (session.length) lines.push("## En séance", "", ...session, "", SESSION_METHOD, "");
    const phrases = distinctivePhrases(a);
    if (phrases.length) {
      lines.push("## Ses mots", "", ...phrases.map((row) => `- ${row.ngram} : ${row.count} emplois${row.ratio ? `, ×${fixed(row.ratio)}` : ""}`), "", WORDS_METHOD, "");
    }
  }
  return lines;
}
