import { readFileSync } from "node:fs";
import path from "node:path";
import { C, type Format, SIZES, T, type Theme, type ThemeName, THEMES } from "./brand.ts";
import { MissingGlyphError, OverflowError, Refusal, SafeZoneError } from "./errors.ts";
import { assertDrawable, metrics, type Weight } from "./fonts.ts";

// Layout of the social cards: SVG drawn on a Canvas that knows its format and
// theme. Every text, figure and logo records its box; toSvg() refuses the card
// when one leaves the safe zone. Text never shrinks below the allowed sizes and
// is never cut (an agenda title is the one exception): the card is refused.

export { MissingGlyphError, OverflowError, Refusal, SafeZoneError };

const NBSP = " ";
// Vertical extent of a line around its baseline, in em (accents included).
const ASCENT = 0.8;
const DESCENT = 0.22;

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const round = (value: number) => Math.round(value * 100) / 100;

// French typography: no-break space before : ; ? ! and » and after «.
export function frSpace(text: string): string {
  return text.replace(/ ([:;?!»])/g, `${NBSP}$1`).replace(/« /g, `«${NBSP}`);
}

// Greedy wrapping on ordinary spaces only, so a no-break space holds its two
// words together. Null when the text needs more than maxLines lines.
function wrap(weight: Weight, text: string, size: number, width: number, maxLines: number): string[] | null {
  const font = metrics[weight];
  const words = text.split(/[ \t\r\n]+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.width(candidate, size) <= width) {
      line = candidate;
      continue;
    }
    if (font.width(word, size) > width) return null;
    if (line) lines.push(line);
    line = word;
  }
  if (line) lines.push(line);
  return lines.length <= maxLines ? lines : null;
}

export type Fit = { size: number; lines: string[]; cut?: boolean };

// The largest of `sizes` at which the text fits, else a refusal. Only an agenda
// title (allowEllipsis) may instead end with "…" at the smallest size.
export function fit(
  text: string,
  { weight = 800, sizes, width, lines: maxLines, allowEllipsis = false, field = "texte" }: { weight?: Weight; sizes: number[]; width: number; lines: number; allowEllipsis?: boolean; field?: string },
): Fit {
  const spaced = frSpace(text);
  for (const size of sizes) {
    const lines = wrap(weight, spaced, size, width, maxLines);
    if (lines) return { size, lines };
  }
  if (!allowEllipsis) throw new OverflowError(`${field} trop long (${[...text].length} car.) : « ${text.slice(0, 60)}… »`);
  const size = sizes[sizes.length - 1];
  const words = spaced.split(/[ \t\r\n]+/).filter(Boolean);
  while (words.length > 1) {
    words.pop();
    const lines = wrap(weight, `${words.join(" ")}…`, size, width, maxLines);
    if (lines) return { size, lines, cut: true };
  }
  throw new OverflowError(`${field} : même le premier mot ne tient pas`);
}

// `[[…]]` marks the highlighted words of a title: 2 to 5 words, once.
export function parseHighlight(text: string): { plain: string; highlight: string | null } {
  const opened = (text.match(/\[\[/g) || []).length;
  const closed = (text.match(/\]\]/g) || []).length;
  if (opened !== closed) throw new OverflowError("surligneur : [[ … ]] mal fermé");
  if (opened > 1) throw new OverflowError("surligneur : un seul par titre");
  const match = text.match(/\[\[(.+?)\]\]/);
  if (!match) return { plain: text, highlight: null };
  const highlight = match[1].trim();
  const words = highlight.split(/\s+/).length;
  if (words < 2 || words > 5) throw new OverflowError(`surligneur : ${words} ${words > 1 ? "mots" : "mot"}, il en faut 2 à 5`);
  return { plain: text.replace(match[0], highlight), highlight };
}

type Box = { x0: number; y0: number; x1: number; y1: number; label: string };
type Anchor = "start" | "middle" | "end";

const LOGO_DIR = path.resolve(import.meta.dirname, "..", "..", "..", "dashboard", "assets");
const logoFiles = new Map<string, string>();
function logoSvg(color: "glace" | "nuit"): string {
  if (!logoFiles.has(color)) logoFiles.set(color, readFileSync(path.join(LOGO_DIR, `hemiscope-logo-${color}.svg`), "utf8"));
  return logoFiles.get(color)!;
}
// The horizontal logo is 476.8 × 51.6; its symbol is the square at its left.
const LOGO_RATIO = 476.8 / 51.6;
const LOGO_VIEWBOX = 'viewBox="10.6 7.2 119.2 12.9"';
const SYMBOL_VIEWBOX = 'viewBox="11.4 7.97 11.4 11.4"';

function embed(svg: string, x: number, y: number, w: number, h: number): string {
  return `<image href="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}" x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}"/>`;
}

export class Canvas {
  readonly S: (typeof SIZES)[Format];
  readonly t: (typeof T)[Format];
  readonly th: Theme;
  private readonly decor: string[] = [];
  private readonly body: string[] = [];
  private readonly boxes: Box[] = [];
  private ids = 0;
  readonly format: Format;
  readonly theme: ThemeName;

  constructor(format: Format, theme: ThemeName) {
    this.format = format;
    this.theme = theme;
    this.S = SIZES[format];
    this.t = T[format];
    this.th = THEMES[theme];
  }

  // Width of the column between the side margins.
  get width(): number {
    return this.S.W - 2 * this.S.m;
  }

  id(prefix: string): string {
    this.ids += 1;
    return `${prefix}${this.ids}`;
  }

  // Decoration: may leave the safe zone, drawn under everything else.
  addDecor(svg: string): void {
    this.decor.push(svg);
  }

  // A shape that carries no text but must stay in the safe zone.
  addShape(svg: string, box: Omit<Box, "label">, label: string): void {
    this.body.push(svg);
    this.boxes.push({ ...box, label });
  }

  // Raw SVG with no box (backgrounds of cards, rings drawn inside a checked area).
  addRaw(svg: string): void {
    this.body.push(svg);
  }

  // One line of text; y is its baseline. Returns its width.
  text({ x, y, text, size, weight = 500, fill = this.th.text, anchor = "start", tracking = 0 }: { x: number; y: number; text: string; size: number; weight?: Weight; fill?: string; anchor?: Anchor; tracking?: number }): number {
    assertDrawable(text, weight);
    const spacing = tracking * size;
    const width = metrics[weight].width(text, size) + spacing * [...text].length;
    const family = weight === "dot" ? `font-family="Bitcount Single"` : `font-family="Manrope" font-weight="${weight}"`;
    const letter = spacing ? ` letter-spacing="${round(spacing)}"` : "";
    const align = anchor === "start" ? "" : ` text-anchor="${anchor}"`;
    this.body.push(`<text x="${round(x)}" y="${round(y)}" ${family} font-size="${size}" fill="${fill}"${align}${letter}>${esc(text)}</text>`);
    const x0 = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
    this.boxes.push({ x0, x1: x0 + width, y0: y - ASCENT * size, y1: y + DESCENT * size, label: text });
    return width;
  }

  // Several lines; y is the baseline of the first. Returns the block height.
  lines({ x, y, lines, size, weight = 500, fill = this.th.text, lh = 1.2, anchor = "start" }: { x: number; y: number; lines: string[]; size: number; weight?: Weight; fill?: string; lh?: number; anchor?: Anchor }): number {
    lines.forEach((line, index) => this.text({ x, y: y + index * size * lh, text: line, size, weight, fill, anchor }));
    return lines.length * size * lh;
  }

  // Title in Manrope 800 with its highlighted words; y is the top of the block.
  title({ x, y, text, sizes, width, maxLines, lh = 1.08, field = "titre" }: { x: number; y: number; text: string; sizes: number[]; width: number; maxLines: number; lh?: number; field?: string }): { height: number; size: number; lines: number } {
    const { plain, highlight } = parseHighlight(text);
    const held = highlight ? highlight.replace(/ /g, NBSP) : null;
    const flat = frSpace(held ? plain.replace(highlight!, held) : plain);
    let chosen: { size: number; lines: string[] } | null = null;
    for (const size of sizes) {
      const pad = highlight ? size * 0.14 : 0;
      const lines = wrap(800, flat, size, width - 2 * pad, maxLines);
      if (lines) {
        chosen = { size, lines };
        break;
      }
    }
    if (!chosen) throw new OverflowError(`${field} trop long : « ${plain.slice(0, 60)}… »`);
    const { size } = chosen;
    const tracking = -0.02;
    const tr = tracking * size;
    const measure = (part: string) => (part ? metrics[800].width(part, size) + tr * [...part].length : 0);
    chosen.lines.forEach((line, index) => {
      const baseline = y + size * 0.92 + index * size * lh;
      const at = held ? line.indexOf(held) : -1;
      if (at < 0) {
        this.text({ x, y: baseline, text: line, size, weight: 800, tracking });
        return;
      }
      assertDrawable(line, 800);
      const before = line.slice(0, at);
      const after = line.slice(at + held!.length);
      const pad = size * 0.14;
      const hx = x + measure(before) + pad;
      const hw = measure(held!);
      let svg = `<rect x="${round(hx - pad)}" y="${round(baseline - size * 0.86)}" width="${round(hw + 2 * pad)}" height="${round(size * 1.12)}" rx="6" fill="${C.surligneur}"/>`;
      svg += `<text font-family="Manrope" font-weight="800" font-size="${size}" letter-spacing="${round(tr)}" y="${round(baseline)}">`;
      if (before) svg += `<tspan x="${round(x)}" fill="${this.th.text}">${esc(before)}</tspan>`;
      svg += `<tspan x="${round(hx)}" fill="${C.nuit}">${esc(held!)}</tspan>`;
      if (after) svg += `<tspan x="${round(hx + hw)}" fill="${this.th.text}">${esc(after)}</tspan>`;
      svg += "</text>";
      const end = Math.max(hx + hw + pad, hx + hw + measure(after));
      this.addShape(svg, { x0: x, x1: end, y0: baseline - size * 0.86, y1: baseline + size * 0.26 }, line);
    });
    return { height: chosen.lines.length * size * lh, size, lines: chosen.lines.length };
  }

  // Figures in Bitcount, with the gaps between digit groups tightened.
  dotText({ x, y, text, size, fill = this.th.text, anchor = "start" }: { x: number; y: number; text: string; size: number; fill?: string; anchor?: Anchor }): number {
    assertDrawable(text, "dot");
    const parts = text.split(" ");
    const gap = size * 0.21;
    const widths = parts.map((part) => metrics.dot.width(part, size));
    const total = widths.reduce((a, b) => a + b, 0) + gap * (parts.length - 1);
    let cx = anchor === "end" ? x - total : anchor === "middle" ? x - total / 2 : x;
    const x0 = cx;
    let svg = "";
    parts.forEach((part, index) => {
      svg += `<text x="${round(cx)}" y="${round(y)}" font-family="Bitcount Single" font-size="${size}" fill="${fill}">${esc(part)}</text>`;
      cx += widths[index] + gap;
    });
    this.addShape(svg, { x0, x1: x0 + total, y0: y - ASCENT * size, y1: y + DESCENT * size }, text);
    return total;
  }

  // Eyebrow or counter: Bitcount capitals, right-aligned by default.
  eyebrow(text: string, x: number, y: number, size: number, fill = this.th.accent, anchor: Anchor = "end"): number {
    return this.text({ x, y, text: text.toUpperCase(), size, weight: "dot", fill, anchor, tracking: 0.06 });
  }

  // The arrow is always drawn (Lucide style), never typed as a character.
  arrow(x: number, y: number, s: number, color: string): void {
    const k = s / 24;
    this.addShape(
      `<g transform="translate(${round(x)},${round(y)}) scale(${round(k * 1000) / 1000})" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></g>`,
      { x0: x, y0: y, x1: x + s, y1: y + s },
      "flèche",
    );
  }

  // Call to action: a pill with its label and the drawn arrow.
  pill({ x, y, label, size, variant = "highlight" }: { x: number; y: number; label: string; size: number; variant?: "highlight" | "primary" | "outline" }): { w: number; h: number } {
    const w = metrics[700].width(label, size) + size * 3.6;
    const h = size * 2.6;
    const th = this.th;
    const bg = variant === "highlight" ? C.surligneur : variant === "primary" ? th.text : "none";
    const fg = variant === "highlight" ? C.nuit : variant === "primary" ? th.bg : th.text;
    const stroke = variant === "outline" ? ` stroke="${th.text}" stroke-width="2"` : "";
    this.addShape(`<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="${round(h / 2)}" fill="${bg}"${stroke}/>`, { x0: x, y0: y, x1: x + w, y1: y + h }, `bouton « ${label} »`);
    this.text({ x: x + size * 1.2, y: y + h / 2 + size * 0.36, text: label, size, weight: 700, fill: fg });
    this.arrow(x + w - size * 2.3, y + h / 2 - size * 0.55, size * 1.1, fg);
    return { w, h };
  }

  // Tag: a group's acronym, a type of text, a state. Never a party colour.
  tag({ x, y, label, size = this.t.label, variant = "outline" }: { x: number; y: number; label: string; size?: number; variant?: "outline" | "lavande" | "surligneur" }): { w: number; h: number } {
    const w = metrics[700].width(label, size) + size * 1.3;
    const h = size * 1.75;
    const bg = variant === "lavande" ? C.lavande : variant === "surligneur" ? C.surligneur : "none";
    const fg = variant === "outline" ? this.th.text : C.nuit;
    const stroke = variant === "outline" ? ` stroke="${this.th.control}" stroke-width="2"` : "";
    this.addShape(`<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="${round(h / 2)}" fill="${bg}"${stroke}/>`, { x0: x, y0: y, x1: x + w, y1: y + h }, `tag « ${label} »`);
    this.text({ x: x + size * 0.65, y: y + h / 2 + size * 0.36, text: label, size, weight: 700, fill: fg });
    return { w, h };
  }

  logo(x: number, y: number, h: number): number {
    const w = h * LOGO_RATIO;
    this.addShape(embed(logoSvg(this.th.logo), x, y, w, h), { x0: x, y0: y, x1: x + w, y1: y + h }, "logo");
    return w;
  }

  symbol(x: number, y: number, size: number): void {
    // The logo is the symbol (a polygon and two dots) and the wordmark (one
    // path): drop the path and frame the symbol.
    const logo = logoSvg(this.th.logo);
    const svg = logo
      .replace(`width="476.8" height="51.6" ${LOGO_VIEWBOX}`, `width="256" height="256" ${SYMBOL_VIEWBOX}`)
      .replace(/<path\b[^>]*>(?:<\/path>)?/g, "");
    if (!svg.includes(SYMBOL_VIEWBOX) || svg.length === logo.length) throw new Error("Unexpected logo file: cannot crop the symbol.");
    this.addShape(embed(svg, x, y, size, size), { x0: x, y0: y, x1: x + size, y1: y + size }, "symbole");
  }

  // Header: full logo and eyebrow on a single card; symbol and n/N counter on
  // a carousel slide.
  header({ eyebrow, counter, symbolOnly = false }: { eyebrow?: string; counter?: string; symbolOnly?: boolean }): void {
    const { S, t } = this;
    const logoH = this.format === "wide" ? 34 : 38;
    if (symbolOnly) this.symbol(S.m, S.top, 64);
    else this.logo(S.m, S.top, logoH);
    const right = counter || eyebrow;
    if (right) this.eyebrow(right, S.W - S.m, S.top + logoH * 0.82, t.eyebrow);
  }

  private sourceFit(source: string, link?: string): Fit {
    const { t } = this;
    const linkWidth = link ? metrics[700].width(link, t.label) + 24 : 0;
    return fit(`Source : ${source}`, { weight: 500, sizes: [t.small, t.small - 2, t.small - 4], width: this.width - linkWidth - 24, lines: 2, field: "source" });
  }

  // Top of the footer rule: the body must end above it.
  footerTop(source: string, link?: string, credit?: string): number {
    const f = this.sourceFit(source, link);
    return this.S.H - this.S.bottom - f.lines.length * f.size * 1.3 - (credit ? this.t.small * 1.2 : 0) - 28;
  }

  // Footer: rule, "Source : …" on two lines at most, link on the right, and a
  // photo credit when a photo is shown.
  footer({ source, link, credit }: { source: string; link?: string; credit?: string }): void {
    const { S, t, th } = this;
    if (!source.trim()) throw new Refusal("source manquante");
    const f = this.sourceFit(source, link);
    const y0 = S.H - S.bottom - f.lines.length * f.size * 1.3 - (credit ? t.small * 1.2 : 0);
    this.addRaw(`<rect x="${S.m}" y="${round(y0 - 28)}" width="${this.width}" height="2" fill="${th.border}"/>`);
    this.lines({ x: S.m, y: y0 + f.size * 0.9, lines: f.lines, size: f.size, fill: th.muted, lh: 1.3 });
    if (link) this.text({ x: S.W - S.m, y: y0 + t.label * 0.9, text: link, size: t.label, weight: 700, anchor: "end" });
    if (credit) this.text({ x: S.m, y: S.H - S.bottom - DESCENT * (t.small - 6), text: credit, size: t.small - 6, fill: th.muted });
  }

  // Film grain over the whole background.
  private grain(): string {
    const { W, H } = this.S;
    const id = this.id("grain");
    return `<filter id="${id}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 .78  0 0 0 0 .78  0 0 0 0 1  0 0 0 .22 -.08"/></filter><rect width="${W}" height="${H}" filter="url(#${id})" opacity="${this.th.grain}"/>`;
  }

  toSvg(): string {
    const { W, H, m, top, bottom } = this.S;
    const slack = 0.5;
    for (const box of this.boxes) {
      if (box.x0 < m - slack || box.x1 > W - m + slack || box.y0 < top - slack || box.y1 > H - bottom + slack) {
        throw new SafeZoneError(`hors de la zone sûre (${Math.round(box.x0)}, ${Math.round(box.y0)}) – (${Math.round(box.x1)}, ${Math.round(box.y1)}) : « ${box.label.slice(0, 60)} »`);
      }
    }
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
      `<rect width="${W}" height="${H}" fill="${this.th.bg}"/>` +
      this.grain() +
      this.decor.join("") +
      this.body.join("") +
      "</svg>"
    );
  }
}
