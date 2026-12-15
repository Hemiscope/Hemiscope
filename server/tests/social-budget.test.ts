import assert from "node:assert/strict";
import test from "node:test";
import { Analytics } from "../src/analytics.ts";
import type { PublicMoney } from "../src/budget-data.ts";
import { REVENUE_TEXT } from "../src/budget-page.ts";
import { budgetAlt, budgetCards, PART_STYLE, revenueParts } from "../src/social/budget.ts";
import { Refusal } from "../src/social/errors.ts";
import { render } from "../src/social/fonts.ts";
import { analyticsFixturePath } from "./helpers.ts";

// Public money 2025 as the fixture database holds it: the figures of
// hemiscope.fr/budget (Insee national accounts), 511 + 291 + 76 + 13 + 20 + 89.
const money = new Analytics(analyticsFixturePath()).publicMoney()!;

function pngSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  assert.equal(String.fromCharCode(...png.subarray(12, 16)), "IHDR");
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function withShares(per1000: number[], kinds = ["taxes", "contributions", "sales", "property", "transfers", "borrowing"]): PublicMoney {
  return { ...money, revenue: kinds.map((kind, index) => ({ kind, amount: per1000[index] * 1e9, per1000: per1000[index] })) };
}

test("the parts follow the budget page: its order, its words, a capital letter added", () => {
  const parts = revenueParts(money);
  assert.deepEqual(parts.map((part) => [part.kind, part.per1000]), [
    ["taxes", 511], ["contributions", 291], ["sales", 76], ["property", 13], ["transfers", 20], ["borrowing", 89],
  ]);
  assert.deepEqual(parts.map((part) => part.label), ["Impôts et taxes", "Cotisations sociales", "Ventes de biens et de services", "Revenus du patrimoine", "Autres recettes", "Emprunt"]);
  assert.equal(parts[2].description, "Ce que paient les usagers : cantines, transports, part des soins restant à la charge des patients…");
  assert.equal(parts[5].description, "Le déficit : ce que les recettes de l'année ne couvrent pas.");
  for (const part of parts) {
    const [label, detail] = REVENUE_TEXT[part.kind];
    assert.equal(part.label, label);
    assert.equal(part.description.slice(1).replace(/\.$/, ""), detail.slice(1));
  }
});

test("each part keeps its colour and drawing; borrowing is dotted, never filled", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(PART_STYLE).map(([kind, style]) => [kind, [style.fill, style.drawing]])),
    {
      taxes: ["#6B5BFF", "caddie"],
      contributions: ["#0B122A", "paie"],
      sales: ["#C7C7FF", "cantine"],
      property: ["#E9F86B", "immeuble"],
      transfers: ["#8C93B8", "enveloppe"],
      borrowing: [null, "emprunt"],
    },
  );
  const cover = budgetCards(money).slides[0].svg;
  assert.match(cover, /stroke-dasharray/);
  for (const fill of ["#6B5BFF", "#0B122A", "#C7C7FF", "#E9F86B", "#8C93B8"]) assert.match(cover, new RegExp(`<path d="M[^"]+Z" fill="${fill}"`));
});

test("the cover's alt text spells out every figure and the source", () => {
  assert.equal(
    budgetAlt(money),
    "Anneau illustré. Sur 1 000 € dépensés en 2025 : 511 € d'impôts et taxes, 291 € de cotisations sociales, 76 € de ventes de biens et de services, 13 € de revenus du patrimoine, 20 € d'autres recettes, 89 € empruntés, c'est le déficit. Total : 1 000 €. Source : Insee, comptes nationaux 2025, via hemiscope.fr/budget.",
  );
});

test("a ring that does not add up to 1 000 € is refused", () => {
  assert.throws(() => budgetCards(withShares([511, 291, 76, 13, 20, 88])), (error: unknown) => error instanceof Refusal && /999 €/.test(error.message));
  assert.throws(() => revenueParts(withShares([511, 291, 76, 13, 20])), Refusal);
});

test("3 to 8 parts, all known, none negative", () => {
  assert.throws(() => revenueParts(withShares([600, 400], ["taxes", "borrowing"])), /3 à 8 parts/);
  assert.throws(() => revenueParts(withShares([500, 300, 100, 50, 20, 10, 10, 5, 5], Array(9).fill("taxes"))), /3 à 8 parts/);
  assert.throws(() => revenueParts(withShares([500, 300, 200], ["taxes", "contributions", "lottery"])), /lottery/);
  assert.throws(() => revenueParts(withShares([600, 500, -100], ["taxes", "contributions", "borrowing"])), Refusal);
});

test("the carousel: cover, the two large parts, the small ones together, then borrowing", () => {
  const { slides } = budgetCards(money);
  assert.deepEqual(slides.map((slide) => [slide.name, slide.format, slide.theme]), [
    ["budget-1", "post", "glace"],
    ["budget-2", "post", "lavande"],
    ["budget-3", "post", "glace"],
    ["budget-4", "post", "nuit"],
    ["budget-5", "post", "lavande"],
  ]);
  slides.forEach((slide, index) => assert.match(slide.svg, new RegExp(`>${index + 1}/5<`)));
  assert.match(slides[1].svg, />511</);
  assert.match(slides[1].svg, /impôts\u00a0et\u00a0taxes/);
  assert.match(slides[3].svg, />Et les</);
  assert.match(slides[3].svg, />109\u00a0€\u00a0restants</);
  assert.doesNotMatch(slides.map((slide) => slide.svg).join(""), /recettes diverses/);
  assert.match(slides[4].svg, />Voir le budget</);
  assert.doesNotMatch(slides.slice(0, 4).map((slide) => slide.svg).join(""), /Voir le budget/);
  // The Nuit part is never shown on a Nuit slide.
  for (const slide of slides) if (slide.theme === "nuit") assert.ok(!slide.focus.includes("contributions"));
  // The 1 000 € are spending (borrowing is not a revenue).
  assert.match(slides[0].svg, />D'où vient l'argent · 2025</);
  assert.match(slides[0].svg, />dépensés</);
  assert.doesNotMatch(slides.map((slide) => slide.svg + slide.alt).join(""), /de recettes|recettes publiques/);
  assert.equal(
    slides[4].alt,
    "Sur 1 000 € dépensés en 2025 : 89 € empruntés. Le déficit : ce que les recettes de l'année ne couvrent pas. Source : Insee, comptes nationaux 2025, via hemiscope.fr/budget.",
  );
  for (const slide of [...slides]) assert.match(slide.alt, /Source : Insee, comptes nationaux 2025, via hemiscope\.fr\/budget\.$/);
});

test("the cards render at their sizes: five 1080×1350 slides and one 1600×900 image", async () => {
  const { slides, wide } = budgetCards(money);
  for (const slide of slides) assert.deepEqual(pngSize(await render(slide.svg)), { width: 1080, height: 1350 }, slide.name);
  assert.equal(wide.theme, "glace");
  assert.equal(wide.alt, budgetAlt(money));
  assert.deepEqual(pngSize(await render(wide.svg)), { width: 1600, height: 900 });
});
