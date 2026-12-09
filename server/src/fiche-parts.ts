// Rendering blocks shared by the server-rendered fiche pages (scrutin, texte,
// député·e): vote marks, hemicycle, result bar, AI notices, sources, <head>.
// Class names match dashboard/fiches.css; colours only come from CSS variables.
import { escapeHtml } from "./mailer.ts";

export type VotePosition = "pour" | "contre" | "abstention" | "nv" | "vac";
export type VoteCounts = { pour: number; contre: number; abstention: number; nonVotants: number; exprimes: number };
export type Seat = { position: VotePosition | "seat"; party: string; title: string; highlight?: boolean };

const POSITION_LABEL: Record<VotePosition, string> = {
  pour: "Pour",
  contre: "Contre",
  abstention: "Abstention",
  nv: "N'a pas voté",
  vac: "Siège vacant",
};

export function voteMark(position: VotePosition, label?: string): string {
  // Fixed labels hold no markup; only a caller's label needs escaping.
  const text = label === undefined ? POSITION_LABEL[position] : escapeHtml(label);
  return `<svg class="vote-mark vote-${position}" role="img" aria-label="${text}"><use href="#v-${position}"/></svg>`;
}

// Symbols ported from the mockup's hemi.js. Put once per page.
export function voteSprite(): string {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>'
    + '<pattern id="hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
    + '<rect width="3" height="3" style="fill:var(--vote-abstention)"/><path d="M0 0v3" style="stroke:var(--vote-contour)" stroke-width="1.2"/></pattern>'
    + '<symbol id="v-pour" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.6" style="fill:var(--vote-pour);stroke:var(--vote-contour)" stroke-width="1.5"/></symbol>'
    + '<symbol id="v-contre" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.6" style="fill:var(--vote-contre);stroke:var(--vote-contour)" stroke-width="1.5"/><path d="M4.2 11.8 11.8 4.2" style="stroke:var(--brand-glace)" stroke-width="1.6"/></symbol>'
    + '<symbol id="v-abstention" viewBox="0 0 16 16"><path d="M8 1.4a6.6 6.6 0 0 1 0 13.2z" fill="url(#hatch)"/><circle cx="8" cy="8" r="6.6" fill="none" style="stroke:var(--vote-contour)" stroke-width="1.5"/></symbol>'
    + '<symbol id="v-nv" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.6" fill="none" style="stroke:var(--border-control)" stroke-width="1.5"/></symbol>'
    + '<symbol id="v-vac" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2" style="fill:var(--border-subtle)"/></symbol>'
    + '<symbol id="v-seat" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.6" style="fill:var(--seat, var(--border-subtle))"/></symbol>'
    + '<symbol id="i-sparkle" viewBox="0 0 24 24"><path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" fill="currentColor"/></symbol>'
    + "</defs></svg>";
}

// Half the votes cast, plus one. Abstentions are not votes cast.
export function majorityThreshold(exprimes: number): number {
  return Math.floor(exprimes / 2) + 1;
}

export function resultBar(counts: VoteCounts): string {
  const total = counts.pour + counts.contre + counts.abstention;
  const width = (n: number) => `${total > 0 ? Number(((n / total) * 100).toFixed(1)) : 0}%`;
  const threshold = majorityThreshold(counts.exprimes);
  const label = `${total} votants : ${counts.pour} pour, ${counts.contre} contre, ${counts.abstention} abstentions`;
  const tick = total > 0 ? `<i class="thr" aria-hidden="true" style="left:${Number(Math.min(100, (threshold / total) * 100).toFixed(1))}%"></i>` : "";
  return `<div class="rbar" role="img" aria-label="${escapeHtml(label)}">`
    + `<span class="p" style="width:${width(counts.pour)}"></span>`
    + `<span class="c" style="width:${width(counts.contre)}"></span>`
    + `<span class="a" style="width:${width(counts.abstention)}"></span>${tick}</div>`
    + `<p class="rbar__thr">seuil : ${threshold}</p>`;
}

// Concentric rows, same geometry as drawHemicycle in the mockup's hemi.js.
export function hemicycleSvg(seats: Seat[], options: { rows?: number; label: string }): string {
  const total = seats.length;
  const rows = options.rows || 12;
  const r0 = 0.36;
  const size = 0.05;
  const radii: number[] = [];
  let sum = 0;
  for (let i = 0; i < rows; i++) {
    const r = r0 + ((1 - r0) * i) / (rows - 1);
    radii.push(r);
    sum += r;
  }
  const counts = radii.map((r) => Math.round((total * r) / sum));
  counts[rows - 1] += total - counts.reduce((a, b) => a + b, 0);
  const spots: Array<{ a: number; r: number; x: number; y: number }> = [];
  radii.forEach((r, row) => {
    const n = counts[row];
    for (let j = 0; j < n; j++) {
      const a = Math.PI - (Math.PI * (j + 0.5)) / n;
      spots.push({ a, r, x: r * Math.cos(a), y: -r * Math.sin(a) });
    }
  });
  spots.sort((p, q) => q.a - p.a || p.r - q.r);
  const marks = seats.map((seat, k) => {
    const p = spots[k];
    const cls = seat.highlight ? ' class="seat-hl"' : "";
    return `<use href="#v-${seat.position}"${cls} data-party="${escapeHtml(seat.party)}" x="${(p.x - size / 2).toFixed(4)}" y="${(p.y - size / 2).toFixed(4)}" width="${size}" height="${size}"><title>${escapeHtml(seat.title)}</title></use>`;
  });
  return `<svg viewBox="-1.04 -1.04 2.08 1.08" role="img" aria-label="${escapeHtml(options.label)}">${marks.join("")}</svg>`;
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

export type PageMeta = { title: string; description: string; canonical: string; index: boolean; jsonLd: object[]; markdown?: string };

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
