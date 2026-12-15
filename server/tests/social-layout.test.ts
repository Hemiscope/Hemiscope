import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { FontMetrics } from "../src/font.ts";
import { FONT_FILES, metrics, render } from "../src/social/fonts.ts";
import {
  Canvas,
  fit,
  frSpace,
  MissingGlyphError,
  OverflowError,
  parseHighlight,
  Refusal,
  SafeZoneError,
} from "../src/social/layout.ts";
import { HEMICYCLE_ORDER, SIZES, sortByHemicycle, THEMES, utmLink } from "../src/social/brand.ts";

const FONT_DIR = path.resolve(import.meta.dirname, "..", "assets", "fonts");

// Width and height from the IHDR chunk of a PNG.
function pngSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.equal(String.fromCharCode(...png.subarray(12, 16)), "IHDR");
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

test("every social font file loads, measures text and ships with its licence", () => {
  for (const file of Object.values(FONT_FILES)) {
    const font = new FontMetrics(readFileSync(path.join(FONT_DIR, file)));
    assert.ok(font.width("Hemiscope 1 000 €", 40) > 100, file);
  }
  for (const licence of ["Manrope-LICENSE.txt", "BitcountSingle-LICENSE.txt"]) {
    assert.match(readFileSync(path.join(FONT_DIR, licence), "utf8"), /SIL Open Font License, Version 1\.1/);
  }
  // resvg draws nothing with a variable font here: every file is a static instance.
  for (const file of Object.values(FONT_FILES)) {
    const data = readFileSync(path.join(FONT_DIR, file));
    const tables = Array.from({ length: data.readUInt16BE(4) }, (_, index) => data.toString("latin1", 12 + index * 16, 16 + index * 16));
    assert.ok(!tables.includes("fvar"), `${file} is a variable font`);
  }
  // Static weights: the bolder the file, the wider the same text.
  assert.ok(metrics[500].width("Budget", 40) < metrics[800].width("Budget", 40));
});

test("FontMetrics.has tells whether a font draws a character", () => {
  assert.equal(metrics[500].has("a".codePointAt(0)!), true);
  assert.equal(metrics[500].has(0xa0), true);
  assert.equal(metrics[500].has("✓".codePointAt(0)!), false);
  assert.equal(metrics[500].has(0x202f), false, "no narrow no-break space: French spacing uses U+00A0");
  assert.equal(metrics.dot.has("€".codePointAt(0)!), true);
});

test("a character the font cannot draw refuses the card, never a fallback font", () => {
  const canvas = new Canvas("post", "glace");
  assert.throws(() => canvas.text({ x: 100, y: 300, text: "Adopté ✓", size: 30 }), MissingGlyphError);
  assert.throws(() => canvas.text({ x: 100, y: 300, text: "1\u202f000 €", size: 30 }), MissingGlyphError);
  assert.throws(() => canvas.text({ x: 100, y: 300, text: "Bravo 🎉", size: 30 }), MissingGlyphError);
  assert.throws(() => canvas.text({ x: 100, y: 300, text: "Budget ↗", size: 30, weight: "dot" }), Refusal, "MissingGlyphError is a Refusal");
  canvas.text({ x: 100, y: 300, text: "Voir le budget", size: 30 });
});

test("French spacing puts no-break spaces before : ; ? ! and inside guillemets", () => {
  assert.equal(frSpace("D'où viennent-ils ? « Oui » : non ; si !"), "D'où viennent-ils ? « Oui » : non ; si !");
});

test("fit tries the sizes in order, then refuses with a readable reason", () => {
  const short = fit("Recettes publiques 2025", { weight: 700, sizes: [80, 56], width: 1000, lines: 1 });
  assert.equal(short.size, 80);
  assert.deepEqual(short.lines, ["Recettes publiques 2025"]);

  const longer = fit("Recettes publiques de l'année 2025", { weight: 700, sizes: [80, 56], width: 1000, lines: 1 });
  assert.equal(longer.size, 56);

  assert.throws(
    () => fit("Un fait beaucoup trop long pour tenir sur une seule ligne de cette carte", { sizes: [80, 56], width: 600, lines: 1, field: "titre" }),
    (error: unknown) => error instanceof OverflowError && /^titre trop long/.test(error.message),
  );
});

test("a question mark never starts a line", () => {
  const { lines } = fit("D'où viennent ces recettes ?", { weight: 800, sizes: [80], width: metrics[800].width("D'où viennent ces recettes", 80) + 4, lines: 2 });
  assert.deepEqual(lines, ["D'où viennent ces", "recettes ?"]);
});

test("only an agenda title may end with an ellipsis", () => {
  const text = "Projet de loi relatif à la simplification de la vie économique et à la modernisation des procédures";
  assert.throws(() => fit(text, { sizes: [40], width: 600, lines: 1 }), OverflowError);
  const cut = fit(text, { sizes: [40], width: 600, lines: 1, allowEllipsis: true });
  assert.equal(cut.cut, true);
  assert.match(cut.lines[0], /…$/);
  assert.ok(metrics[800].width(cut.lines[0], 40) <= 600);
});

test("the highlighter takes 2 to 5 words, once, on one line", () => {
  assert.deepEqual(parseHighlight("D'où viennent [[1 000 € publics]] ?"), { plain: "D'où viennent 1 000 € publics ?", highlight: "1 000 € publics" });
  assert.deepEqual(parseHighlight("Le vote"), { plain: "Le vote", highlight: null });
  assert.throws(() => parseHighlight("Le [[vote]]"), /1 mot/);
  assert.throws(() => parseHighlight("[[un deux trois quatre cinq six]] mots"), /6 mots/);
  assert.throws(() => parseHighlight("[[deux mots]] et [[deux autres]]"), /un seul/);
  assert.throws(() => parseHighlight("Un [[surlignage pas fermé"), /fermé/);

  const canvas = new Canvas("post", "glace");
  // A highlight wider than the text column would need two lines: refused.
  assert.throws(
    () => canvas.title({ x: 80, y: 200, text: "Le [[surlignage beaucoup trop long ici]]", sizes: [104], width: 700, maxLines: 3 }),
    OverflowError,
  );
  const drawn = canvas.title({ x: 80, y: 200, text: "D'où viennent [[1 000 € publics]] ?", sizes: [80, 72, 56], width: 920, maxLines: 2 });
  assert.equal(drawn.size, 80);
  assert.equal(drawn.lines, 2);
});

test("text outside the safe zone refuses the card", () => {
  const story = new Canvas("story", "nuit");
  // 1080×1920: the top 250 px belong to the Instagram interface.
  story.text({ x: 80, y: 200, text: "Trop haut", size: 40, weight: 700 });
  assert.throws(() => story.toSvg(), (error: unknown) => error instanceof SafeZoneError && /Trop haut/.test(error.message));

  const wide = new Canvas("wide", "glace");
  wide.text({ x: 1600 - 96, y: 400, text: "Déborde à droite", size: 30, anchor: "start" });
  assert.throws(() => wide.toSvg(), SafeZoneError);

  const fine = new Canvas("post", "glace");
  fine.header({ eyebrow: "Budget" });
  fine.text({ x: 80, y: 400, text: "Dans la zone", size: 40 });
  fine.footer({ source: "Insee, comptes nationaux 2025", link: "hemiscope.fr/budget" });
  assert.match(fine.toSvg(), /^<svg /);
});

test("the arrow is drawn, the pill carries it, the counter uses Bitcount", () => {
  const typed = new Canvas("post", "lavande");
  assert.throws(() => typed.text({ x: 100, y: 300, text: "Voir le budget →", size: 30 }), (error: unknown) => error instanceof Refusal && /flèche/.test(error.message));
  const canvas = new Canvas("post", "lavande");
  canvas.header({ counter: "2/5" });
  const pill = canvas.pill({ x: 80, y: 1000, label: "Voir le budget", size: 28, variant: "primary" });
  assert.ok(pill.w > metrics[700].width("Voir le budget", 28));
  const svg = canvas.toSvg();
  assert.match(svg, /<path d="M5 12h14"\/>/);
  assert.doesNotMatch(svg, /→/);
  assert.match(svg, /font-family="Bitcount Single"[^>]*>2\/5</);
  assert.match(svg, /fill="#C7C7FF"/);
});

test("cards render to PNG at the three sizes, with the logo and the grain", async () => {
  for (const [format, theme] of [["post", "glace"], ["story", "nuit"], ["wide", "lavande"]] as const) {
    const canvas = new Canvas(format, theme);
    canvas.header({ eyebrow: "Budget" });
    canvas.title({ x: SIZES[format].m, y: SIZES[format].top + 120, text: "D'où viennent [[1 000 € publics]] ?", sizes: [80, 56], width: SIZES[format].W - 2 * SIZES[format].m, maxLines: 2 });
    canvas.dotText({ x: SIZES[format].m, y: SIZES[format].top + 500, text: "1 000 €", size: 120 });
    canvas.tag({ x: SIZES[format].m, y: SIZES[format].top + 560, label: "LIOT" });
    canvas.footer({ source: "Insee, comptes nationaux 2025, via hemiscope.fr/budget", link: "hemiscope.fr/budget" });
    const svg = canvas.toSvg();
    assert.match(svg, /feTurbulence/);
    assert.match(svg, /data:image\/svg\+xml;base64,/);
    assert.match(svg, new RegExp(`fill="${THEMES[theme].bg}"`));
    const png = await render(svg);
    assert.deepEqual(pngSize(png), { width: SIZES[format].W, height: SIZES[format].H });
  }
});

test("a carousel slide shows the symbol alone, never the full logo", () => {
  const slide = new Canvas("post", "nuit");
  slide.header({ counter: "1/5", symbolOnly: true });
  const cover = new Canvas("post", "nuit");
  cover.header({ eyebrow: "Budget" });
  const decode = (svg: string) => Buffer.from(svg.match(/base64,([^"]+)"/)![1], "base64").toString("utf8");
  const symbol = decode(slide.toSvg());
  assert.match(symbol, /viewBox="11\.4 7\.97 11\.4 11\.4"/);
  assert.doesNotMatch(symbol, /<path/, "the wordmark is dropped");
  assert.equal((symbol.match(/<circle/g) || []).length, 2);
  assert.match(decode(cover.toSvg()), /viewBox="10\.6 7\.2 119\.2 12\.9"/);
});

test("groups follow the order of the hemicycle, left to right", () => {
  assert.deepEqual(HEMICYCLE_ORDER, ["LFI-NFP", "GDR", "EcoS", "SOC", "LIOT", "Dem", "EPR", "HOR", "DR", "UDR", "RN", "NI"]);
  const rows = [{ group: "RN" }, { group: "EPR" }, { group: "NI" }, { group: "LFI-NFP" }, { group: "LIOT" }];
  assert.deepEqual(sortByHemicycle(rows, (row) => row.group).map((row) => row.group), ["LFI-NFP", "LIOT", "EPR", "RN", "NI"]);
  assert.throws(() => sortByHemicycle([{ group: "XYZ" }], (row) => row.group), Refusal);
});

test("utmLink tags the link with the network and the template", () => {
  assert.equal(
    utmLink("https://hemiscope.fr/budget", "instagram", "budget"),
    "https://hemiscope.fr/budget?utm_source=instagram&utm_medium=social&utm_campaign=budget",
  );
  assert.equal(
    utmLink("https://hemiscope.fr/texte/DLR5L17N54445#resume", "bluesky", "question-page"),
    "https://hemiscope.fr/texte/DLR5L17N54445?utm_source=bluesky&utm_medium=social&utm_campaign=question-page#resume",
  );
  assert.throws(() => utmLink("https://hemiscope.fr/", "facebook" as "x", "budget"));
  assert.throws(() => utmLink("https://example.org/", "x", "budget"));
  assert.throws(() => utmLink("https://hemiscope.fr/", "x", "Budget 2025"));
});
