import type { PublicMoney } from "../budget-data.ts";
import { REVENUE_TEXT } from "../budget-page.ts";
import { C, type Format, type ThemeName } from "./brand.ts";
import { OverflowError, Refusal } from "./errors.ts";
import { metrics } from "./fonts.ts";
import { type Drawing, drawing } from "./illustrations.ts";
import { Canvas, fit } from "./layout.ts";

// Illustrated budget carousel: where 1 000 € of public money come from, as on
// hemiscope.fr/budget (Insee national accounts). A ring is allowed here: it
// splits one total of 1 000 €. Labels and descriptions are the page's own
// words; the parts keep the page's order and are never sorted.

const NBSP = " ";
const SITE = "hemiscope.fr/budget";

// Fixed colour and drawing for each kind of revenue, the same on every slide.
// Borrowing has no fill: it is the gap that borrowing closes, not a revenue.
export const PART_STYLE: Record<string, { fill: string | null; drawing: Drawing }> = {
  taxes: { fill: C.indigo, drawing: "caddie" },
  contributions: { fill: C.nuit, drawing: "paie" },
  sales: { fill: C.lavande, drawing: "cantine" },
  property: { fill: C.surligneur, drawing: "immeuble" },
  transfers: { fill: "#8C93B8", drawing: "enveloppe" },
  borrowing: { fill: null, drawing: "emprunt" },
};

export type BudgetPart = { kind: string; per1000: number; label: string; description: string; fill: string | null; drawing: Drawing };

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const sentence = (text: string) => (/[.…]$/.test(text) ? text : `${text}.`);
const euros = (value: number) => `${value}${NBSP}€`;

export function revenueParts(money: PublicMoney): BudgetPart[] {
  const rows = money.revenue;
  if (rows.length < 3 || rows.length > 8) throw new Refusal(`anneau : ${rows.length} parts, il faut de 3 à 8 parts`);
  const parts = rows.map((row) => {
    const text = REVENUE_TEXT[row.kind];
    const style = PART_STYLE[row.kind];
    if (!text || !style) throw new Refusal(`anneau : part « ${row.kind} » sans libellé ni dessin`);
    if (!Number.isInteger(row.per1000) || row.per1000 < 0) throw new Refusal(`anneau : part « ${row.kind} » de ${row.per1000} €`);
    return { kind: row.kind, per1000: row.per1000, label: text[0], description: sentence(capital(text[1])), ...style };
  });
  const total = parts.reduce((sum, part) => sum + part.per1000, 0);
  if (total !== 1000) throw new Refusal(`anneau : la somme fait ${total} €, il faut 1 000 €`);
  return parts;
}

// "511 € d'impôts et taxes", "89 € empruntés, c'est le déficit".
function spelled(part: BudgetPart): string {
  if (part.kind === "borrowing") return `${part.per1000} € empruntés, c'est le déficit`;
  const words = lower(part.label);
  return `${part.per1000} € ${/^[aeiouyhéèêàâîôû]/i.test(words) ? "d'" : "de "}${words}`;
}

const source = (money: PublicMoney) => `Insee, comptes nationaux ${money.year}, via ${SITE}`;

export function budgetAlt(money: PublicMoney): string {
  const parts = revenueParts(money);
  return `Anneau illustré. Sur 1 000 € dépensés en ${money.year} : ${parts.map(spelled).join(", ")}. Total : 1 000 €. Source : ${source(money)}.`;
}

// ---------------------------------------------------------------- ring

// Draws a contour when the fill would melt into the background.
function needsContour(fill: string, theme: ThemeName): boolean {
  return (theme === "glace" && (fill === C.surligneur || fill === C.lavande)) || (theme === "nuit" && fill === C.nuit) || (theme === "lavande" && fill === C.lavande);
}

function sector(cx: number, cy: number, R: number, r: number, a0: number, a1: number): string {
  const at = (radius: number, angle: number) => [cx + radius * Math.cos(((angle - 90) * Math.PI) / 180), cy + radius * Math.sin(((angle - 90) * Math.PI) / 180)].map((v) => v.toFixed(1));
  const large = a1 - a0 > 180 ? 1 : 0;
  const [x0, y0] = at(R, a0);
  const [x1, y1] = at(R, a1);
  const [x2, y2] = at(r, a1);
  const [x3, y3] = at(r, a0);
  return `M${x0} ${y0} A${R} ${R} 0 ${large} 1 ${x1} ${y1} L${x2} ${y2} A${r} ${r} 0 ${large} 0 ${x3} ${y3} Z`;
}

// The parts of `focus` in colour, the others greyed out.
function ring(canvas: Canvas, { cx, cy, R, r, parts, focus = null, gap = 1.6 }: { cx: number; cy: number; R: number; r: number; parts: BudgetPart[]; focus?: string[] | null; gap?: number }): void {
  const { th, theme } = canvas;
  let angle = 0;
  let svg = "";
  for (const part of parts) {
    const span = (part.per1000 / 1000) * 360;
    if (span > 0) {
      const d = sector(cx, cy, R, r, angle + gap / 2, angle + Math.max(span - gap / 2, gap / 2 + 1.2));
      if (focus && !focus.includes(part.kind)) svg += `<path d="${d}" fill="${th.border}"/>`;
      else if (!part.fill) svg += `<path d="${d}" fill="none" stroke="${th.text}" stroke-width="${Math.max(2, R / 70).toFixed(1)}" stroke-dasharray="${(R / 30).toFixed(1)} ${(R / 40).toFixed(1)}"/>`;
      else svg += `<path d="${d}" fill="${part.fill}"${needsContour(part.fill, theme) ? ` stroke="${th.contour}" stroke-width="${Math.max(1.5, R / 120).toFixed(1)}"` : ""}/>`;
    }
    angle += span;
  }
  canvas.addShape(svg, { x0: cx - R, y0: cy - R, x1: cx + R, y1: cy + R }, "anneau");
}

function swatch(canvas: Canvas, part: BudgetPart, x: number, y: number, s: number): void {
  const { th, theme } = canvas;
  const svg = part.fill
    ? `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${s * 0.3}" fill="${part.fill}"${needsContour(part.fill, theme) ? ` stroke="${th.contour}" stroke-width="2"` : ""}/>`
    : `<rect x="${x + 1.5}" y="${y + 1.5}" width="${s - 3}" height="${s - 3}" rx="${s * 0.3}" fill="none" stroke="${th.text}" stroke-width="3" stroke-dasharray="4 4"/>`;
  canvas.addShape(svg, { x0: x, y0: y, x1: x + s, y1: y + s }, `pastille ${part.label}`);
}

function art(canvas: Canvas, part: BudgetPart, x: number, y: number, size: number, paper = canvas.th.surface): void {
  canvas.addShape(drawing(part.drawing, x, y, size, canvas.th.text, paper), { x0: x, y0: y, x1: x + size, y1: y + size }, `dessin ${part.label}`);
}

function centre(canvas: Canvas, cx: number, cy: number, R: number): void {
  const size = R * 0.36;
  canvas.dotText({ x: cx, y: cy + size * 0.2, text: "1 000 €", size, anchor: "middle" });
  canvas.text({ x: cx, y: cy + size * 0.2 + R * 0.24, text: "dépensés", size: R * 0.14, fill: canvas.th.muted, anchor: "middle" });
}

// ---------------------------------------------------------------- cards

export type BudgetCard = { name: string; format: Format; theme: ThemeName; focus: string[]; svg: string; alt: string };

type Slide = { theme: ThemeName; focus: BudgetPart[]; title: string; text?: string; cta?: string };

const COVER_TITLE = "D'où viennent [[1 000 € publics]] ?";
const COVER_KICKER = (year: number) => `D'où vient l'argent · ${year}`;
const CTA = "Voir le budget";

function cover(format: Format, theme: ThemeName, money: PublicMoney, parts: BudgetPart[], counter: string | null): string {
  const canvas = new Canvas(format, theme);
  const { S, t, th } = canvas;
  const wide = format === "wide";
  const src = source(money);
  canvas.header(counter ? { counter, symbolOnly: true } : { eyebrow: "Budget" });
  let y = S.top + (wide ? 104 : 120);
  canvas.text({ x: S.m, y, text: COVER_KICKER(money.year), size: t.label, weight: 700, fill: th.accent });
  y += t.label + 22;
  const title = canvas.title({ x: S.m, y, text: COVER_TITLE, sizes: wide ? [t.h1, t.h2] : [t.h1, t.h1 - 8, t.h2], width: wide ? 640 : canvas.width, maxLines: wide ? 3 : 2 });
  y += title.height + (wide ? 24 : 40);
  const footerTop = canvas.footerTop(src, SITE);
  if (!wide) {
    const rows = Math.ceil(parts.length / 2);
    const R = Math.min(250, (footerTop - 40 - (rows * 92 + 40) - y) / 2);
    if (R < 170) throw new OverflowError("anneau : pas assez de hauteur sous le titre");
    const cx = S.W / 2;
    const cy = y + R;
    ring(canvas, { cx, cy, R, r: R * 0.6, parts });
    centre(canvas, cx, cy, R * 0.62);
    y = cy + R + 44;
    const colW = canvas.width / 2;
    parts.forEach((part, index) => {
      const x = S.m + Math.floor(index / rows) * colW;
      const ry = y + (index % rows) * 92;
      swatch(canvas, part, x, ry + 6, 26);
      art(canvas, part, x + 42, ry - 6, 52);
      canvas.text({ x: x + 110, y: ry + 24, text: euros(part.per1000), size: t.body, weight: 800 });
      const label = fit(part.label, { weight: 500, sizes: [t.small, t.small - 2], width: colW - 124, lines: 2, field: "libellé de part" });
      canvas.lines({ x: x + 110, y: ry + 24 + label.size * 1.25, lines: label.lines, size: label.size, fill: th.muted, lh: 1.15 });
    });
  } else {
    // 1600×900: title and ring on the left, illustrated legend on the right.
    const R = Math.min(220, (footerTop - 36 - y) / 2);
    if (R < 150) throw new OverflowError("anneau : pas assez de hauteur sous le titre");
    const cx = S.m + R + 10;
    const cy = y + R;
    ring(canvas, { cx, cy, R, r: R * 0.6, parts });
    centre(canvas, cx, cy, R * 0.62);
    const lx = 760;
    const top = S.top + 70;
    const rowH = Math.min(96, (footerTop - 30 - top) / parts.length);
    parts.forEach((part, index) => {
      const ry = top + index * rowH;
      swatch(canvas, part, lx, ry + rowH / 2 - 13, 26);
      art(canvas, part, lx + 44, ry + rowH / 2 - 30, 60);
      canvas.text({ x: lx + 124, y: ry + rowH / 2 + t.body * 0.36, text: euros(part.per1000), size: t.body + 4, weight: 800 });
      const label = fit(part.label, { weight: 500, sizes: [t.small, t.small - 2], width: S.W - S.m - lx - 250, lines: 2, field: "libellé de part" });
      canvas.lines({ x: lx + 250, y: ry + rowH / 2 - (label.lines.length - 1) * label.size * 0.6 + label.size * 0.34, lines: label.lines, size: label.size, lh: 1.2 });
      if (index < parts.length - 1) canvas.addRaw(`<rect x="${lx}" y="${ry + rowH - 1}" width="${S.W - S.m - lx}" height="1.5" fill="${th.border}"/>`);
    });
  }
  canvas.footer({ source: src, link: SITE });
  return canvas.toSvg();
}

// One part on its own: drawing on a disc, amount in Bitcount, title, the
// page's description. Drawn twice: once to measure, once centred.
function solo(canvas: Canvas, slide: Slide, top: number, footerTop: number): number {
  const { S, t, th, theme } = canvas;
  const part = slide.focus[0];
  let y = top;
  canvas.addShape(`<circle cx="${S.m + 150}" cy="${y + 140}" r="150" fill="${th.surface}"/>`, { x0: S.m, y0: y - 10, x1: S.m + 300, y1: y + 290 }, "disque");
  art(canvas, part, S.m + 30, y + 20, 240, theme === "nuit" ? "#1E2650" : "#FFFFFF");
  y += 330;
  canvas.dotText({ x: S.m, y: y + t.hero * 0.62, text: `${part.per1000} €`, size: t.hero * 0.8, fill: theme === "nuit" ? C.surligneur : th.text });
  y += t.hero * 0.8 + 10;
  const title = canvas.title({ x: S.m, y, text: slide.title, sizes: [t.h2, t.h3 + 6], width: canvas.width, maxLines: 2, field: "titre de part" });
  y += title.height + 28;
  const text = fit(slide.text!, { weight: 500, sizes: [t.bodyLg, t.body], width: canvas.width, lines: 4, field: "explication" });
  if (y + text.lines.length * text.size * 1.4 > footerTop - (slide.cta ? 140 : 20)) throw new OverflowError("explication : ne tient pas au-dessus du pied");
  canvas.lines({ x: S.m, y: y + text.size, lines: text.lines, size: text.size, fill: th.muted, lh: 1.4 });
  return y + text.lines.length * text.size * 1.4 + 40;
}

function partSlide(money: PublicMoney, parts: BudgetPart[], slide: Slide, n: number, total: number): string {
  const canvas = new Canvas("post", slide.theme);
  const { S, t, th } = canvas;
  const src = source(money);
  canvas.header({ counter: `${n}/${total}`, symbolOnly: true });
  const footerTop = canvas.footerTop(src, SITE);
  const top = S.top + 120;
  const mr = 92;
  ring(canvas, { cx: S.W - S.m - mr, cy: top + mr - 10, R: mr, r: mr * 0.58, parts, focus: slide.focus.map((part) => part.kind), gap: 3 });
  const pillH = (t.label + 2) * 2.6;
  let y: number;
  if (slide.focus.length === 1) {
    const end = solo(new Canvas("post", slide.theme), slide, top, footerTop);
    const room = footerTop - (slide.cta ? pillH + 80 : 40) - end;
    const dy = Math.max(0, room / 2);
    y = solo(canvas, slide, top + dy, footerTop);
  } else {
    const title = canvas.title({ x: S.m, y: top, text: slide.title, sizes: [t.h1, t.h2], width: canvas.width - 2 * mr - 40, maxLines: 3, field: "titre de part" });
    y = Math.max(top + title.height, top + 2 * mr) + 48;
    const rowH = Math.min(230, (footerTop - 30 - y - (slide.cta ? 120 : 0)) / slide.focus.length);
    if (rowH < 170) throw new OverflowError("petites parts : pas assez de hauteur pour des cartes égales");
    slide.focus.forEach((part, index) => {
      const ry = y + index * rowH;
      canvas.addShape(`<rect x="${S.m}" y="${ry}" width="${canvas.width}" height="${rowH - 22}" rx="24" fill="${th.surface}"/>`, { x0: S.m, y0: ry, x1: S.W - S.m, y1: ry + rowH - 22 }, "carte");
      art(canvas, part, S.m + 24, ry + (rowH - 22) / 2 - 60, 120, slide.theme === "nuit" ? "#1E2650" : "#FFFFFF");
      swatch(canvas, part, S.m + 176, ry + 34, 24);
      const amount = euros(part.per1000);
      canvas.text({ x: S.m + 214, y: ry + 56, text: amount, size: t.h3, weight: 800 });
      canvas.text({ x: S.m + 214 + metrics[800].width(amount, t.h3) + 14, y: ry + 56, text: part.label, size: t.small, weight: 700 });
      const description = fit(part.description, { weight: 500, sizes: [t.small, t.small - 2], width: canvas.width - 200, lines: 2, field: "description de part" });
      canvas.lines({ x: S.m + 176, y: ry + 56 + 22 + description.size, lines: description.lines, size: description.size, fill: th.muted, lh: 1.3 });
    });
    y += slide.focus.length * rowH + 10;
  }
  if (slide.cta) canvas.pill({ x: S.m, y: Math.min(y, footerTop - pillH - 40), label: slide.cta, size: t.label + 2, variant: "primary" });
  canvas.footer({ source: src, link: SITE });
  return canvas.toSvg();
}

// Large parts (100 € or more) get a slide each; the small ones share one
// slide of 2 to 4 cards; borrowing comes last, with the button to the page.
function plan(money: PublicMoney, parts: BudgetPart[]): Slide[] {
  const revenue = parts.filter((part) => part.kind !== "borrowing");
  const borrowing = parts.find((part) => part.kind === "borrowing" && part.per1000 > 0);
  const large = revenue.filter((part) => part.per1000 >= 100);
  let small = revenue.filter((part) => part.per1000 < 100 && part.per1000 > 0);
  const slides: Array<Omit<Slide, "theme">> = [];
  if (small.length === 1) {
    large.push(small[0]);
    small = [];
  }
  for (const part of revenue.filter((item) => large.includes(item))) {
    const words = part.label.split(/\s+/).length;
    const name = lower(part.label);
    slides.push({ focus: [part], title: `viennent des ${words >= 2 && words <= 5 ? `[[${name}]]` : name}`, text: part.description });
  }
  const chunks = Math.ceil(small.length / 4);
  for (let index = 0; index < chunks; index += 1) {
    const chunk = small.slice(Math.round((index * small.length) / chunks), Math.round(((index + 1) * small.length) / chunks));
    const sum = chunk.reduce((total, part) => total + part.per1000, 0);
    slides.push({ focus: chunk, title: `Et les [[${euros(sum)} restants]]` });
  }
  if (borrowing) slides.push({ focus: [borrowing], title: `ont été [[empruntés en ${money.year}]]`, text: borrowing.description });
  slides[slides.length - 1].cta = CTA;
  // Alternate the themes; the last slide is Lavande; a Nuit slide never
  // carries the Nuit part.
  const cycle: ThemeName[] = ["lavande", "glace", "nuit"];
  return slides.map((slide, index) => {
    let theme = index === slides.length - 1 ? "lavande" : cycle[index % 3];
    if (theme === "nuit" && slide.focus.some((part) => part.fill === C.nuit)) theme = "glace";
    return { ...slide, theme };
  });
}

function slideAlt(money: PublicMoney, slide: Slide): string {
  // A slide that shows a description does not repeat "c'est le déficit".
  const figures = slide.focus.map((part) => (part.kind === "borrowing" ? `${part.per1000} € empruntés` : spelled(part))).join(", ");
  const words = slide.focus.map((part) => (slide.focus.length > 1 ? `${part.label} : ${lower(part.description)}` : part.description)).join(" ");
  return `Sur 1 000 € dépensés en ${money.year} : ${figures}. ${words} Source : ${source(money)}.`;
}

export function budgetCards(money: PublicMoney): { slides: BudgetCard[]; wide: BudgetCard } {
  const parts = revenueParts(money);
  const plans = plan(money, parts);
  const total = plans.length + 1;
  const all = parts.map((part) => part.kind);
  const slides: BudgetCard[] = [
    { name: "budget-1", format: "post", theme: "glace", focus: all, svg: cover("post", "glace", money, parts, `1/${total}`), alt: budgetAlt(money) },
    ...plans.map((slide, index) => ({
      name: `budget-${index + 2}`,
      format: "post" as const,
      theme: slide.theme,
      focus: slide.focus.map((part) => part.kind),
      svg: partSlide(money, parts, slide, index + 2, total),
      alt: slideAlt(money, slide),
    })),
  ];
  const wide: BudgetCard = { name: "budget-wide", format: "wide", theme: "glace", focus: all, svg: cover("wide", "glace", money, parts, null), alt: budgetAlt(money) };
  return { slides, wide };
}

