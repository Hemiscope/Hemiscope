// Rendering blocks shared by the server-rendered fiche pages (scrutin, texte,
// député·e): vote marks, hemicycle, result bar, AI notices, sources, <head>.
// Class names match dashboard/fiches.css; colours only come from CSS variables.
import { escapeHtml } from "./mailer.ts";

export type VotePosition = "pour" | "contre" | "abstention" | "nv" | "vac";
export type VoteCounts = { pour: number; contre: number; abstention: number; nonVotants: number; exprimes: number };
export type Seat = { position: VotePosition | "seat"; party: string; title: string; highlight?: boolean; cls?: string; scale?: number };

const POSITION_LABEL: Record<VotePosition, string> = {
  pour: "Pour",
  contre: "Contre",
  abstention: "Abstention",
  nv: "N'a pas voté",
  vac: "Siège vacant",
};

// A group's position on a vote: the majority of its members who voted, "aucun"
// when none of them voted, "" when no position comes first (a tie).
export type GroupPosition = "pour" | "contre" | "abstention" | "aucun" | "";

export function groupPositionLabel(position: string): string {
  if (position === "pour" || position === "contre" || position === "abstention") return POSITION_LABEL[position];
  return position === "aucun" ? "Aucun vote" : "Partagé";
}

export function voteMark(position: VotePosition, label?: string): string {
  // Fixed labels hold no markup; only a caller's label needs escaping.
  const text = label === undefined ? POSITION_LABEL[position] : escapeHtml(label);
  return `<svg class="vote-mark vote-${position}" role="img" aria-label="${text}"><use href="#v-${position}"/></svg>`;
}

// Symbols ported from the mockup's hemi.js. Put once per page. The site's
// security policy forbids style attributes: the colours of every symbol come
// from fiches.css (rules on #v-* and #hatch), tokens only.
export function voteSprite(): string {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" class="sprite" aria-hidden="true"><defs>'
    + '<pattern id="hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
    + '<rect width="3" height="3"/><path d="M0 0v3" stroke-width="1.2"/></pattern>'
    + '<symbol id="v-pour" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.6" stroke-width="1.5"/></symbol>'
    + '<symbol id="v-contre" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.6" stroke-width="1.5"/><path d="M4.2 11.8 11.8 4.2" stroke-width="1.6"/></symbol>'
    + '<symbol id="v-abstention" viewBox="0 0 16 16"><path d="M8 1.4a6.6 6.6 0 0 1 0 13.2z" fill="url(#hatch)"/><circle cx="8" cy="8" r="6.6" fill="none" stroke-width="1.5"/></symbol>'
    + '<symbol id="v-nv" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.6" fill="none" stroke-width="1.5"/></symbol>'
    + '<symbol id="v-vac" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2"/></symbol>'
    + '<symbol id="v-seat" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.6"/></symbol>'
    + '<symbol id="i-sparkle" viewBox="0 0 24 24"><path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" fill="currentColor"/></symbol>'
    + "</defs></svg>";
}

// Half the votes cast, plus one. Abstentions are not votes cast.
export function majorityThreshold(exprimes: number): number {
  return Math.floor(exprimes / 2) + 1;
}

export type BarSegment = { kind: "p" | "c" | "a" | "n"; count: number };

// Segments of a vote bar as an inline SVG: widths are attributes (no style
// attribute), the abstention hatching is the sprite's #hatch pattern. The
// wrapper (.bar or .rbar) clips the rounded ends and draws the single outline
// on top; a thin rule (.sep) separates two neighbouring segments.
export function barSegments(segments: BarSegment[]): string {
  const total = segments.reduce((sum, segment) => sum + segment.count, 0);
  const rects: string[] = [];
  const rules: string[] = [];
  let x = 0;
  for (const segment of segments) {
    if (total <= 0 || segment.count <= 0) continue;
    const width = Number(((segment.count / total) * 100).toFixed(1));
    const start = Number(x.toFixed(1));
    if (rects.length) rules.push(`<line class="sep" x1="${start}%" x2="${start}%" y1="0" y2="100%"/>`);
    const hatch = segment.kind === "a" ? ' fill="url(#hatch)"' : "";
    rects.push(`<rect class="${segment.kind}" x="${start}%" width="${width}%" height="100%"${hatch}/>`);
    x += width;
  }
  return `<svg aria-hidden="true">${rects.join("")}${rules.join("")}</svg>`;
}

// The form of a word that follows a count: French takes the singular for 0 and 1.
export function agree(count: number, singular: string, pluralForm: string): string {
  return count > 1 ? pluralForm : singular;
}

export function resultBar(counts: VoteCounts): string {
  const total = counts.pour + counts.contre + counts.abstention;
  const label = `${total} ${agree(total, "votant", "votants")} : ${counts.pour} pour, ${counts.contre} contre, ${counts.abstention} ${agree(counts.abstention, "abstention", "abstentions")}`;
  return `<div class="rbar" role="img" aria-label="${escapeHtml(label)}">`
    + barSegments([{ kind: "p", count: counts.pour }, { kind: "c", count: counts.contre }, { kind: "a", count: counts.abstention }])
    + "</div>";
}

// Line icons (2 px stroke, Lucide family), from the mockup's chrome.js. Put
// once per page, with the names the page uses; icon(name) draws one.
const ICONS: Record<string, string> = {
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  landmark: '<path d="M3 21h18M4 10h16M12 3l9 7H3zM6 10v8M10 10v8M14 10v8M18 10v8"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-5-6.7"/>',
  quote: '<path d="M7 7h4v6c0 2-1.5 3.5-4 4M14 7h4v6c0 2-1.5 3.5-4 4"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
};

export function iconSprite(names: string[]): string {
  const symbols = names.filter((name) => ICONS[name]).map((name) => `<symbol id="i-${name}" viewBox="0 0 24 24">${ICONS[name]}</symbol>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" class="sprite" aria-hidden="true">${symbols.join("")}</svg>`;
}

export function icon(name: string): string {
  return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

export type HemicycleSpot = { a: number; r: number; x: number; y: number };

// Seat positions in concentric rows, same geometry as drawHemicycle in the
// mockup's hemi.js, sorted from left to right: spot k is drawn for seat k.
// The angle a runs from pi (far left) to 0 (far right).
export function hemicycleSpots(total: number, options: { rows?: number; r0?: number } = {}): HemicycleSpot[] {
  const rows = options.rows || 12;
  const r0 = options.r0 || 0.36;
  const radii: number[] = [];
  let sum = 0;
  for (let i = 0; i < rows; i++) {
    const r = r0 + ((1 - r0) * i) / (rows - 1);
    radii.push(r);
    sum += r;
  }
  const counts = radii.map((r) => Math.round((total * r) / sum));
  counts[rows - 1] += total - counts.reduce((a, b) => a + b, 0);
  const spots: HemicycleSpot[] = [];
  radii.forEach((r, row) => {
    const n = counts[row];
    for (let j = 0; j < n; j++) {
      const a = Math.PI - (Math.PI * (j + 0.5)) / n;
      spots.push({ a, r, x: r * Math.cos(a), y: -r * Math.sin(a) });
    }
  });
  spots.sort((p, q) => q.a - p.a || p.r - q.r);
  return spots;
}

// One mark per seat. A seat may carry a class (cls) and a scale; `extra` is
// trusted SVG drawn over the seats (decoration placed by the caller).
export function hemicycleSvg(seats: Seat[], options: { rows?: number; r0?: number; size?: number; label: string; extra?: string }): string {
  const size = options.size || 0.05;
  const spots = hemicycleSpots(seats.length, options);
  const marks = seats.map((seat, k) => {
    const p = spots[k];
    const classes = [seat.highlight ? "seat-hl" : "", seat.cls || ""].filter(Boolean).join(" ");
    const cls = classes ? ` class="${escapeHtml(classes)}"` : "";
    const side = Number((size * (seat.scale || 1)).toFixed(4));
    return `<use href="#v-${seat.position}"${cls} data-party="${escapeHtml(seat.party)}" x="${(p.x - side / 2).toFixed(4)}" y="${(p.y - side / 2).toFixed(4)}" width="${side}" height="${side}"><title>${escapeHtml(seat.title)}</title></use>`;
  });
  return `<svg viewBox="-1.04 -1.04 2.08 1.08" role="img" aria-label="${escapeHtml(options.label)}">${marks.join("")}${options.extra || ""}</svg>`;
}

// Highlights the last two words of a title (at least four words), nothing otherwise.
export function highlightTail(title: string): string {
  const words = title.trim().split(/\s+/);
  if (words.length < 4) return escapeHtml(title);
  const head = words.slice(0, -2).map(escapeHtml).join(" ");
  const tail = words.slice(-2).map(escapeHtml).join(" ");
  return `${head} <span class="hl">${tail}</span>`;
}

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

export function frenchDate(day: string, options: { weekday?: boolean; short?: boolean } = {}): string {
  const [year, month, date] = day.slice(0, 10).split("-").map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()];
  const text = `${date === 1 ? "1er" : date} ${(options.short ? MONTHS_SHORT : MONTHS)[month - 1]} ${year}`;
  return options.weekday ? `${weekday} ${text}` : text;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Short label of an official vote title ("l'amendement n° 4 ... de la proposition de loi ...").
export function voteLabel(title: string): string {
  const core = title
    .trim()
    .replace(/\s+(?:de la proposition|du projet|de la résolution)\b.*$/s, "")
    .replace(/\.$/, "");
  const amendment = core.match(/^l['’]amendement (n° \S+(?: \([^)]*\))?) (.+?) (à l['’]article .+|après l['’]article .+)$/);
  if (amendment) {
    const place = amendment[3].replace(/^à l['’]article/, "article").replace(/^après l['’]article/, "après l'article");
    return `Amendement ${amendment[1]} ${amendment[2]}, ${place}`;
  }
  const article = core.match(/^l['’]article (.+)$/);
  if (article) return `Article ${article[1]}`;
  if (/^l['’]ensemble$/.test(core)) return "Ensemble du texte";
  return capitalise(core);
}

// R16. The number of the amendment an official vote title puts to the chamber
// (« l'amendement n° 4 de… », « l'amendement de suppression n° 828… », « le
// sous-amendement n° 1203… »), "" for any other vote. The source's typos
// (« l'amendemement ») are read too.
// « Amendement n° 4 de M. Tivoli (RN), article premier »: the group of the author named in the
// label, after the name. Only a label on an amendment, and only when the group is known.
export function withAuthorGroup(label: string, group: string): string {
  const match = group ? label.match(/^(Amendement .+? de .+?)(, .*)?$/) : null;
  return match ? `${match[1]} (${group})${match[2] || ""}` : label;
}

// The outcome of an amendment as published, in a sentence ("" when unknown).
// Where a vote's page lives: under its text when the text has a page (the text is the home,
// the vote one of its rooms), else on its own.
export function votePath(number: number, home: string | null): string {
  return home ? `/texte/${encodeURIComponent(home)}/scrutin/${number}` : `/scrutin/${number}`;
}

// The home of one of a text's votes, read from the text's lists (null when not listed).
export function homeOf(page: { readings: Array<{ votes: Array<{ number: number; home: string | null }> }> }, number: number): string | null {
  for (const reading of page.readings) {
    const vote = reading.votes.find((item) => item.number === number);
    if (vote) return vote.home;
  }
  return null;
}

export function amendmentOutcomeText(status: string): string {
  return status ? `Sort de l'amendement : ${status.toLowerCase()}.` : "";
}

export function amendmentNumber(title: string): string {
  const match = title.trim().match(/^(?:l['’]|le )(?:sous-)?amen\S* (?:de suppression )?n°\s*(\d+)/);
  return match ? match[1] : "";
}

const ARTICLE_NAME = /l['’]article ((?:premier|liminaire|unique|\d+(?:er)?(?:-\d+)*)(?: (?:bis|ter|quater|quinquies|sexies|septies|octies|nonies|decies|[A-Z]{1,2}))*)/;

// The article an amendment aims at, in a plain sentence read from the vote
// title: suppressed, added before or after one, or amended. "" when the title
// names no article (a sub-amendment aims at an amendment).
export function amendmentTarget(title: string): string {
  const core = title.trim();
  if (!amendmentNumber(core) || /^le sous-amendement\b/.test(core)) return "";
  const removed = core.match(new RegExp(`de suppression\\b.*?(?:de |à )${ARTICLE_NAME.source}`));
  if (removed) return `Il propose de supprimer l'article ${removed[1]}.`;
  const placed = core.match(new RegExp(` (à|après|avant) ${ARTICLE_NAME.source}`));
  if (!placed) return "";
  if (placed[1] === "à") return `Il porte sur l'article ${placed[2]}.`;
  return `Il propose d'ajouter un article ${placed[1]} l'article ${placed[2]}.`;
}

// An author's text shown on a page: at most `limit` characters, cut on a
// sentence end when one comes late enough, else on a word, and marked « … »
// whenever it stops mid-sentence (amendments.py may store a cut paragraph).
export function authorSummary(text: string, limit: number): string {
  let summary = text.replace(/\s+/g, " ").trim();
  if (summary.length > limit) {
    const head = summary.slice(0, limit + 1);
    const sentence = Math.max(...[". ", "? ", "! "].map((end) => head.lastIndexOf(end)));
    summary = sentence >= limit * 0.4 ? head.slice(0, sentence + 1) : head.slice(0, Math.max(head.lastIndexOf(" "), 1));
  }
  if (summary && !/[.!?…»)]$/.test(summary)) summary = `${summary.replace(/[\s:;,–-]+$/, "")}…`;
  return summary;
}

export function aiNotice(generatedOn: string): string {
  return `<p class="ai u-mt-4"><svg class="icon" aria-hidden="true"><use href="#i-sparkle"/></svg><span>Écrit par une IA à partir des débats, non relu. Chaque phrase cite sa source. Généré le ${escapeHtml(frenchDate(generatedOn))}. <a href="/methode">Notre méthode</a></span></p>`;
}

export function aiQuotesNotice(): string {
  return `<p class="ai-note u-mt-4"><svg class="icon" aria-hidden="true"><use href="#i-sparkle"/></svg><span>Citations choisies par une IA dans le compte rendu, non relues. Les sigles et le vote du groupe viennent de l'Assemblée. <a href="/methode">Notre méthode</a></span></p>`;
}

// Lines are trusted HTML built by the caller (links already escaped).
export function sourcesSection(lines: string[], reportSubject: string): string {
  const body = lines.map((line) => `<p>${line}</p>`).join("");
  return `<section class="fsec" aria-labelledby="h-src"><div class="wrap"><h2 class="h3" id="h-src">Sources</h2>`
    + `<div class="sources u-mt-4">${body}`
    + `<p>Une erreur ? <button type="button" class="linklike" data-report-subject="${escapeHtml(reportSubject)}">Signalez-la</button>, nous corrigeons et datons chaque correction.</p>`
    + "</div></div></section>";
}

// image: absolute URL of the page's 1200×630 share card (share.ts).
export type PageMeta = { title: string; description: string; canonical: string; index: boolean; jsonLd: object[]; markdown?: string; image?: string };

export function pageHead(meta: PageMeta): string {
  const title = `${meta.title} · Hemiscope`;
  const tags = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`,
    `<link rel="canonical" href="${escapeHtml(meta.canonical)}" />`,
    `<meta name="robots" content="${meta.index ? "index, follow" : "noindex, follow"}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="Hemiscope" />',
    '<meta property="og:locale" content="fr_FR" />',
    `<meta property="og:title" content="${escapeHtml(meta.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(meta.canonical)}" />`,
  ];
  if (meta.image) {
    tags.push(
      `<meta property="og:image" content="${escapeHtml(meta.image)}" />`,
      '<meta property="og:image:type" content="image/png" />',
      '<meta property="og:image:width" content="1200" />',
      '<meta property="og:image:height" content="630" />',
      `<meta property="og:image:alt" content="${escapeHtml(meta.title)}" />`,
      '<meta name="twitter:card" content="summary_large_image" />',
      `<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`,
      `<meta name="twitter:description" content="${escapeHtml(meta.description)}" />`,
      `<meta name="twitter:image" content="${escapeHtml(meta.image)}" />`,
    );
  }
  for (const data of meta.jsonLd) {
    tags.push(`<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`);
  }
  if (meta.markdown) tags.push(`<link rel="alternate" type="text/markdown" href="${escapeHtml(meta.markdown)}" />`);
  return tags.join("\n    ");
}

export function breadcrumbLd(items: Array<[string, string]>): object {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map(([name, path], index) => ({ "@type": "ListItem", position: index + 1, name, item: path })),
  };
}

export function notFoundPage(): string {
  return '<section class="fsec"><div class="wrap"><h1 class="h2">Cette fiche n\'existe pas</h1>'
    + '<p class="u-mt-4">L\'adresse est peut-être erronée, ou la fiche n\'est pas encore publiée.</p>'
    + '<p class="u-mt-4"><a href="/">Retour à l\'accueil</a> · <a href="/hemicycle">Explorer l\'hémicycle</a></p></div></section>';
}
