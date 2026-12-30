import { C, type Format, type ThemeName } from "./brand.ts";
import { browserFrame, type PageCapture, pageAddress } from "./capture.ts";
import { OverflowError, Refusal } from "./errors.ts";
import { Canvas, fit, parseHighlight } from "./layout.ts";

// "A question, a page": a question the public asks, and the page of the site
// that answers it, shown as a real capture. Instagram gets a two-slide
// carousel and a story; X and Bluesky one 1600×900 image.

export type QuestionCard = {
  // Title with its [[highlight]] at the end of the question; 4 lines at most.
  question: string;
  // One line, never more.
  answer: string;
  // Title of the second slide, above the capture.
  pageTitle: string;
  // The page that answers, on hemiscope.fr.
  url: string;
  cta: string;
  // Required: true when the page shows text written by an AI (a summary,
  // a lede). Every image and the alt text then carry AI_NOTICE.
  aiWritten: boolean;
  source: string;
};

export type QuestionImage = { name: string; format: Format; theme: ThemeName; svg: string; alt: string };

const TAG = "Une question, une page";

// Fixed wording, never typed by hand in the card.
export const AI_NOTICE = "Texte écrit par une IA à partir des débats, non relu.";

// Run before any page is opened: the card says whether the page shows AI
// text, and the page is on hemiscope.fr.
export function checkQuestion(card: QuestionCard): void {
  if (typeof card.aiWritten !== "boolean") throw new Refusal("carte : le champ aiWritten (true ou false) est requis");
  pageAddress(card.url);
}

export function questionAlt(card: QuestionCard): string {
  const note = card.aiWritten ? `${AI_NOTICE} ` : "";
  return `${TAG}. Question : ${parseHighlight(card.question).plain} Réponse : ${card.answer} Capture de la page ${pageAddress(card.url)}, le bloc qui répond entouré. ${note}Source : ${card.source}.`;
}

// Hemicycle of dots: decoration only, never a split of seats.
function dotArc({ cx, cy, r0, rows, pitch, dot, color, from, to, opacity }: { cx: number; cy: number; r0: number; rows: number; pitch: number; dot: number; color: string; from: number; to: number; opacity: number }): string {
  let svg = `<g fill="${color}" opacity="${opacity}">`;
  for (let row = 0; row < rows; row += 1) {
    const r = r0 + row * pitch;
    const n = Math.max(2, Math.round((Math.PI * r * (to - from)) / 180 / pitch));
    for (let j = 0; j <= n; j += 1) {
      const a = ((from + ((to - from) * j) / n) * Math.PI) / 180;
      svg += `<circle cx="${(cx + r * Math.cos(a)).toFixed(1)}" cy="${(cy + r * Math.sin(a)).toFixed(1)}" r="${dot}"/>`;
    }
  }
  return `${svg}</g>`;
}

// The answer on one line, after a Surligneur disc carrying the drawn arrow.
function answer(canvas: Canvas, card: QuestionCard, x: number, y: number, width: number, sizes: number[]): number {
  const disc = (size: number) => size * 1.5;
  const f = fit(card.answer, { weight: 700, sizes, width: width - disc(sizes[sizes.length - 1]) - 20, lines: 1, field: "réponse (une ligne)" });
  const d = disc(f.size);
  canvas.addShape(`<rect x="${x}" y="${y + f.size * 0.1}" width="${d}" height="${d}" rx="${d / 2}" fill="${C.surligneur}"/>`, { x0: x, y0: y, x1: x + d, y1: y + d }, "pastille de réponse");
  canvas.arrow(x + f.size * 0.2, y + f.size * 0.3, f.size * 1.1, C.nuit);
  canvas.text({ x: x + d + 20, y: y + f.size * 1.15, text: f.lines[0], size: f.size, weight: 700 });
  return f.size * 1.6;
}

function note(canvas: Canvas, card: QuestionCard, x: number, y: number, width: number, size: number): number {
  if (!card.aiWritten) return 0;
  const f = fit(AI_NOTICE, { weight: 500, sizes: [size], width, lines: 2, field: "mention" });
  return canvas.lines({ x, y: y + f.size, lines: f.lines, size: f.size, fill: canvas.th.muted, lh: 1.3 });
}

function questionSlide(card: QuestionCard): string {
  const canvas = new Canvas("post", "nuit");
  const { S, t } = canvas;
  const footerTop = canvas.footerTop(card.source, pageAddress(card.url));
  canvas.header({ counter: "1/2", symbolOnly: true });
  canvas.addDecor(dotArc({ cx: S.W + 20, cy: footerTop - 40, r0: 160, rows: 6, pitch: 32, dot: 5.5, color: C.lavande, from: 180, to: 270, opacity: 0.45 }));
  let y = S.top + 330;
  canvas.tag({ x: S.m, y: y - 110, label: TAG, size: t.small, variant: "lavande" });
  y += canvas.title({ x: S.m, y, text: card.question, sizes: [t.display, t.display - 12, t.h1], width: canvas.width, maxLines: 4, field: "question" }).height + 56;
  y += answer(canvas, card, S.m, y, canvas.width, [t.h3, t.h3 - 4, t.bodyLg]) + 20;
  note(canvas, card, S.m, y, canvas.width, t.small);
  canvas.footer({ source: card.source, link: pageAddress(card.url) });
  return canvas.toSvg();
}

function pageSlide(card: QuestionCard, capture: PageCapture): string {
  const canvas = new Canvas("post", "glace");
  const { S, t } = canvas;
  const footerTop = canvas.footerTop(card.source, pageAddress(card.url));
  canvas.header({ counter: "2/2", symbolOnly: true });
  let y = S.top + 120;
  y += canvas.title({ x: S.m, y, text: card.pageTitle, sizes: [t.h2, t.h3 + 6], width: canvas.width, maxLines: 2, field: "titre de la diapositive 2" }).height + 36;
  const written = note(canvas, card, S.m, y - 12, canvas.width, t.small);
  if (written) y += written + 12;
  const pillH = (t.label + 2) * 2.6;
  const h = footerTop - 40 - pillH - 36 - y;
  browserFrame(canvas, { x: S.m, y, w: canvas.width, h, capture, url: card.url });
  canvas.pill({ x: S.m, y: y + h + 36, label: card.cta, size: t.label + 2, variant: "primary" });
  canvas.footer({ source: card.source, link: pageAddress(card.url) });
  return canvas.toSvg();
}

function storyImage(card: QuestionCard, capture: PageCapture): string {
  const canvas = new Canvas("story", "nuit");
  const { S, t } = canvas;
  const footerTop = canvas.footerTop(card.source, pageAddress(card.url));
  canvas.header({});
  let y = S.top + 200;
  canvas.tag({ x: S.m, y: y - 70, label: TAG, size: t.small, variant: "lavande" });
  y += canvas.title({ x: S.m, y, text: card.question, sizes: [t.h1, t.h1 - 8, t.h2], width: canvas.width, maxLines: 4, field: "question" }).height + 36;
  y += answer(canvas, card, S.m, y, canvas.width, [t.h3 - 4, t.bodyLg, t.body]) + 16;
  const written = note(canvas, card, S.m, y, canvas.width, t.small - 2);
  y += (written ? written + 12 : 0) + 24;
  const h = footerTop - 40 - y;
  if (h < 560) throw new OverflowError("question trop longue : la capture n'a plus la place");
  browserFrame(canvas, { x: S.m, y, w: canvas.width, h, capture, url: card.url });
  canvas.footer({ source: card.source, link: pageAddress(card.url) });
  return canvas.toSvg();
}

// 1600×900: question and answer on the left, the capture on the right.
function wideImage(card: QuestionCard, capture: PageCapture): string {
  const canvas = new Canvas("wide", "glace");
  const { S, t } = canvas;
  const footerTop = canvas.footerTop(card.source, pageAddress(card.url));
  canvas.header({});
  const column = 640;
  let y = S.top + 160;
  canvas.tag({ x: S.m, y: y - 64, label: TAG, size: t.small, variant: "lavande" });
  y += canvas.title({ x: S.m, y, text: card.question, sizes: [t.h1, t.h2, t.h3 + 6], width: column, maxLines: 4, field: "question" }).height + 32;
  y += answer(canvas, card, S.m, y, column, [t.body, t.small + 2]) + 16;
  note(canvas, card, S.m, y, column, t.small - 2);
  const cx = S.m + column + 64;
  browserFrame(canvas, { x: cx, y: S.top + 40, w: S.W - S.m - cx, h: footerTop - 36 - S.top - 40, capture, url: card.url });
  canvas.footer({ source: card.source, link: pageAddress(card.url) });
  return canvas.toSvg();
}

export function questionCards(card: QuestionCard, capture: PageCapture): QuestionImage[] {
  checkQuestion(card);
  const alt = questionAlt(card);
  return [
    { name: "question-1", format: "post", theme: "nuit", svg: questionSlide(card), alt },
    { name: "question-2", format: "post", theme: "glace", svg: pageSlide(card, capture), alt },
    { name: "question-story", format: "story", theme: "nuit", svg: storyImage(card, capture), alt },
    { name: "question-wide", format: "wide", theme: "glace", svg: wideImage(card, capture), alt },
  ];
}
