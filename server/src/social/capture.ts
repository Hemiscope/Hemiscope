import { C } from "./brand.ts";
import { OverflowError, Refusal } from "./errors.ts";
import { Canvas, fit } from "./layout.ts";

// A real capture of a hemiscope.fr page, framed as a browser window. The PNG
// comes from scripts/capture.ts (a headless browser, 1 280 px window at
// density 2, cropped around the block that answers); this module never
// loads a browser, so the server and the tests never do either.

export type Rect = { x: number; y: number; width: number; height: number };

// png: the cropped capture; focus: the answering block, in its pixels.
export type PageCapture = { png: Uint8Array; width: number; height: number; focus: Rect };

// No card when the page is in error, was redirected off hemiscope.fr
// (finalUrl: the address the browser ended on), or the anchor cannot be found.
export function checkCapture(status: number, focus: Rect | null, finalUrl: string): void {
  pageAddress(finalUrl);
  if (status !== 200) throw new Refusal(`capture : la page répond ${status}, pas 200`);
  if (!focus || focus.width <= 0 || focus.height <= 0) throw new Refusal("capture : ancre introuvable ou vide sur la page");
}

// A page of hemiscope.fr over https, shown without its scheme.
export function pageAddress(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.hostname !== "hemiscope.fr") throw new Refusal(`capture : pas une page de hemiscope.fr (${url})`);
  return `${parsed.hostname}${parsed.pathname}${parsed.search}`;
}

// The capture in a window with rounded corners and an address bar, scaled
// to the frame's width; the answering block outlined in Surligneur. Refused
// when that block would not show whole inside the frame.
export function browserFrame(canvas: Canvas, { x, y, w, h, capture, url }: { x: number; y: number; w: number; h: number; capture: PageCapture; url: string }): void {
  const address = pageAddress(url);
  const id = canvas.id("capture");
  const bar = Math.max(44, w * 0.075);
  const pill = bar * 0.62;
  const k = w / capture.width;
  const top = y + bar;
  // The outline stands 12 px clear of the block's text.
  const gap = 12;
  const focus = { x: x + capture.focus.x * k - gap, y: top + capture.focus.y * k - gap, width: capture.focus.width * k + 2 * gap, height: capture.focus.height * k + 2 * gap };
  const stroke = 6;
  if (focus.x < x || focus.x + focus.width > x + w || focus.y < top || focus.y + focus.height + stroke > y + h) {
    throw new OverflowError("capture : le bloc qui répond ne tient pas dans le cadre");
  }
  const image = `data:image/png;base64,${Buffer.from(capture.png).toString("base64")}`;
  let svg = `<defs><clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="22"/></clipPath></defs>`;
  svg += `<rect x="${x}" y="${y + 10}" width="${w}" height="${h}" rx="22" fill="${C.nuit}" opacity=".18"/>`;
  svg += `<g clip-path="url(#${id})"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${C.glace}"/>`;
  svg += `<image href="${image}" x="${x}" y="${top}" width="${w}" height="${capture.height * k}" preserveAspectRatio="none"/>`;
  svg += `<rect x="${x}" y="${y}" width="${w}" height="${bar}" fill="#FFFFFF"/><rect x="${x}" y="${top - 1.5}" width="${w}" height="1.5" fill="#D9DEEF"/>`;
  svg += `<rect x="${x + bar * 0.4}" y="${y + (bar - pill) / 2}" width="${w - bar * 0.8}" height="${pill}" rx="${pill / 2}" fill="${C.glace}"/>`;
  svg += `<rect x="${focus.x - stroke / 2}" y="${focus.y - stroke / 2}" width="${focus.width + stroke}" height="${focus.height + stroke}" rx="12" fill="none" stroke="${C.surligneur}" stroke-width="${stroke}"/>`;
  svg += `</g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="22" fill="none" stroke="${canvas.theme === "nuit" ? "#2B3459" : "#C9CFE4"}" stroke-width="2"/>`;
  canvas.addShape(svg, { x0: x, y0: y, x1: x + w, y1: y + h }, "capture");
  const text = fit(address, { weight: 700, sizes: [pill * 0.52, pill * 0.45], width: w - bar * 0.8 - pill * 1.1, lines: 1, field: "adresse de la page" });
  canvas.text({ x: x + bar * 0.4 + pill * 0.55, y: y + bar / 2 + pill * 0.2, text: text.lines[0], size: text.size, weight: 700, fill: C.nuit });
}
