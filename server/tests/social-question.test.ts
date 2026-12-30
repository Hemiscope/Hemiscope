import assert from "node:assert/strict";
import test from "node:test";
import { checkCapture, type PageCapture } from "../src/social/capture.ts";
import { OverflowError, Refusal } from "../src/social/errors.ts";
import { render } from "../src/social/fonts.ts";
import { AI_NOTICE, checkQuestion, questionAlt, questionCards, type QuestionCard } from "../src/social/question.ts";

// A stand-in for a browser capture (1 280 px window at density 2): a light
// page with one block, the block that answers the question.
const FOCUS = { x: 160, y: 120, width: 2000, height: 180 };
const fakePage = await render(
  `<svg xmlns="http://www.w3.org/2000/svg" width="2560" height="2400"><rect width="2560" height="2400" fill="#F4F7FF"/>`
    + `<rect x="${FOCUS.x}" y="${FOCUS.y}" width="${FOCUS.width}" height="${FOCUS.height}" fill="#0B122A"/></svg>`,
);
const capture: PageCapture = { png: fakePage, width: 2560, height: 2400, focus: FOCUS };

const card: QuestionCard = {
  question: "Qui a déposé [[ce texte de loi]] ?",
  answer: "Son auteur est en tête de la fiche.",
  pageTitle: "Sur la fiche, [[tout en haut]]",
  url: "https://hemiscope.fr/texte/DLR5L17N54445",
  cta: "Ouvrir la fiche",
  aiWritten: true,
  source: "fiche texte d'Hemiscope, consultée le 15 décembre 2026",
};

function pngSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

test("no card when the page does not answer 200 or the anchor is missing", () => {
  const page = "https://hemiscope.fr/texte/DLR5L17N54445";
  assert.throws(() => checkCapture(404, FOCUS, page), (error: unknown) => error instanceof Refusal && /404/.test(error.message));
  assert.throws(() => checkCapture(500, FOCUS, page), Refusal);
  assert.throws(() => checkCapture(200, null, page), (error: unknown) => error instanceof Refusal && /ancre/.test(error.message));
  assert.throws(() => checkCapture(200, { x: 0, y: 0, width: 0, height: 40 }, page), Refusal);
  checkCapture(200, FOCUS, page);
});

test("no card when the page was redirected off hemiscope.fr", () => {
  assert.throws(() => checkCapture(200, FOCUS, "https://example.org/texte"), (error: unknown) => error instanceof Refusal && /hemiscope\.fr/.test(error.message));
  assert.throws(() => checkCapture(200, FOCUS, "http://hemiscope.fr/texte/DLR5L17N54445"), Refusal);
});

test("the card is checked before any page is opened", () => {
  checkQuestion(card);
  assert.throws(() => checkQuestion({ ...card, url: "https://example.org/texte" }), Refusal);
  const { aiWritten: _, ...missing } = card;
  assert.throws(() => checkQuestion(missing as unknown as QuestionCard), (error: unknown) => error instanceof Refusal && /aiWritten/.test(error.message));
  assert.throws(() => checkQuestion({ ...card, aiWritten: "oui" } as unknown as QuestionCard), Refusal);
  assert.throws(() => questionCards(missing as unknown as QuestionCard, capture), Refusal);
});

test("an answer written by an AI says so on every image and in the alt text", () => {
  assert.equal(AI_NOTICE, "Texte écrit par une IA à partir des débats, non relu.");
  const cards = questionCards(card, capture);
  for (const item of cards) {
    assert.ok(item.svg.includes(`>${AI_NOTICE}<`), item.name);
    assert.ok(item.alt.includes(AI_NOTICE), item.name);
  }
  for (const item of questionCards({ ...card, aiWritten: false }, capture)) {
    assert.ok(!item.svg.includes(AI_NOTICE), item.name);
    assert.ok(!item.alt.includes(AI_NOTICE), item.name);
  }
});

test("a question, a page: two slides, a story and a wide image, at their sizes", async () => {
  const cards = questionCards(card, capture);
  assert.deepEqual(cards.map((item) => [item.name, item.format, item.theme]), [
    ["question-1", "post", "nuit"],
    ["question-2", "post", "glace"],
    ["question-story", "story", "nuit"],
    ["question-wide", "wide", "glace"],
  ]);
  const sizes = { post: [1080, 1350], story: [1080, 1920], wide: [1600, 900] };
  for (const item of cards) {
    const [width, height] = sizes[item.format];
    assert.deepEqual(pngSize(await render(item.svg)), { width, height }, item.name);
  }
  const [first, second, story, wide] = cards.map((item) => item.svg);
  assert.match(first, />1\/2</);
  assert.match(second, />2\/2</);
  assert.match(second, />Ouvrir la fiche</);
  assert.match(first, />Une question, une page</);
  // The real capture, in a browser frame showing the exact address.
  for (const svg of [second, story, wide]) {
    assert.match(svg, /href="data:image\/png;base64,/);
    assert.match(svg, />hemiscope\.fr\/texte\/DLR5L17N54445</);
    const contour = svg.match(/fill="none" stroke="#E9F86B" stroke-width="([\d.]+)"/);
    assert.ok(contour, "the answering block is outlined in Surligneur");
    assert.ok(Number(contour[1]) >= 4 && Number(contour[1]) <= 7, `contour of ${contour[1]} px`);
  }
  assert.doesNotMatch(first, /data:image\/png/);
});

test("the alt text says the question, the answer, the page and the source", () => {
  assert.equal(
    questionAlt(card),
    "Une question, une page. Question : Qui a déposé ce texte de loi ? Réponse : Son auteur est en tête de la fiche. Capture de la page hemiscope.fr/texte/DLR5L17N54445, le bloc qui répond entouré. Texte écrit par une IA à partir des débats, non relu. Source : fiche texte d'Hemiscope, consultée le 15 décembre 2026.",
  );
  for (const item of questionCards(card, capture)) assert.equal(item.alt, questionAlt(card));
});

test("a question longer than 4 lines is refused", () => {
  const long = { ...card, question: "Qui a déposé ce texte, qui l'a voté, qui l'a amendé, qui en a parlé en séance et en commission, et [[que dit-il vraiment]] ?" };
  assert.throws(() => questionCards(long, capture), OverflowError);
});

test("an answer longer than one line is refused", () => {
  const long = { ...card, answer: "Son auteur, ses cosignataires et leurs groupes sont tous en tête de la fiche, avant le résumé." };
  assert.throws(() => questionCards(long, capture), (error: unknown) => error instanceof OverflowError && /réponse/.test(error.message));
});

test("a block that would not show in the frame is refused", () => {
  const low = { ...capture, focus: { ...FOCUS, y: 2200 } };
  assert.throws(() => questionCards(card, low), (error: unknown) => error instanceof OverflowError && /bloc/.test(error.message));
});

test("only a hemiscope.fr page can be shown", () => {
  assert.throws(() => questionCards({ ...card, url: "https://example.org/texte" }, capture), Refusal);
  assert.throws(() => questionCards({ ...card, url: "http://hemiscope.fr/texte/DLR5L17N54445" }, capture), Refusal);
});
