import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { FontMetrics } from "../font.ts";
import { MissingGlyphError, Refusal } from "./errors.ts";

// Fonts of the social cards: Manrope as static files (resvg ignores the weight
// axis of a variable font) and Bitcount Single, drawn at its default instance.
// resvg gets these four files and nothing else: no system font, no fallback.

const FONT_DIR = path.resolve(import.meta.dirname, "..", "..", "assets", "fonts");

export const FONT_FILES = {
  500: "Manrope-Medium.ttf",
  700: "Manrope-Bold.ttf",
  800: "Manrope-ExtraBold.ttf",
  dot: "BitcountSingle.ttf",
} as const;

export type Weight = keyof typeof FONT_FILES;

const buffers = Object.fromEntries(
  Object.entries(FONT_FILES).map(([weight, file]) => [weight, readFileSync(path.join(FONT_DIR, file))]),
) as Record<Weight, Buffer>;

export const metrics = Object.fromEntries(
  Object.entries(buffers).map(([weight, buffer]) => [weight, new FontMetrics(buffer)]),
) as Record<Weight, FontMetrics>;

// Characters that only shape the layout and are never drawn as glyphs.
const LAYOUT_ONLY = new Set([0x0a]);

// Arrows are drawn by Canvas.arrow(), never typed, whatever the font holds.
const TYPED_ARROW = /[\u2190-\u21ff\u27f5-\u27ff\u2b05-\u2b07]/u;

export function assertDrawable(text: string, weight: Weight): void {
  const arrow = text.match(TYPED_ARROW);
  if (arrow) throw new Refusal(`flèche « ${arrow[0]} » tapée dans un texte : elle se dessine (Canvas.arrow)`);
  const font = metrics[weight];
  for (const char of text) {
    const codePoint = char.codePointAt(0)!;
    if (LAYOUT_ONLY.has(codePoint) || font.has(codePoint)) continue;
    const name = `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
    const family = weight === "dot" ? "Bitcount Single" : `Manrope ${weight}`;
    throw new MissingGlyphError(`caractère « ${char} » (${name}) absent de ${family} : « ${text.slice(0, 60)} »`);
  }
}

let ready: Promise<void> | null = null;

export async function render(svg: string): Promise<Uint8Array> {
  ready ||= (async () => {
    const require = createRequire(import.meta.url);
    try {
      await initWasm(readFileSync(require.resolve("@resvg/resvg-wasm/index_bg.wasm")));
    } catch (error) {
      // The share cards (share.ts) may have loaded the same module first.
      if (!String(error).includes("Already initialized")) throw error;
    }
  })();
  await ready;
  const resvg = new Resvg(svg, {
    font: { fontBuffers: Object.values(buffers), defaultFontFamily: "Manrope", loadSystemFonts: false },
    fitTo: { mode: "original" },
  });
  return resvg.render().asPng();
}
