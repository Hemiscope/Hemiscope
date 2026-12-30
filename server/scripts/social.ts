import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openAnalytics } from "../src/analytics.ts";
import { loadConfig } from "../src/config.ts";
import { loadDotEnv } from "../src/load-env.ts";
import { utmLink } from "../src/social/brand.ts";
import { budgetCards } from "../src/social/budget.ts";
import { Refusal } from "../src/social/errors.ts";
import { render } from "../src/social/fonts.ts";
import { checkQuestion, type QuestionCard, questionCards } from "../src/social/question.ts";

// npm run social -- budget
// npm run social -- question <card.json>
//   outreach/reseaux/<template>/… one PNG per card, with its alt text
//   (.alt.txt) and the tracked links to post with it (liens.txt). A refused
//   card writes nothing and prints the reason. Drafts only: this script
//   never posts anything.
//
// card.json (keep it under outreach/, which git ignores): the fields of
// QuestionCard (src/social/question.ts), `aiWritten` included, and `anchor`, the CSS selector of
// the block that answers on the page.

type Card = { name: string; format: string; theme: string; svg: string; alt: string };

const TEMPLATES = ["budget", "question"] as const;
const template = process.argv[2] as (typeof TEMPLATES)[number];
if (!TEMPLATES.includes(template)) {
  console.error("Usage: npm run social -- budget | question <card.json>");
  process.exit(2);
}

async function budget(): Promise<{ cards: Card[]; page: string }> {
  loadDotEnv();
  const config = loadConfig();
  const analytics = openAnalytics(config.analyticsPath);
  if (!analytics) throw new Error(`Analytics database missing: ${config.analyticsPath}`);
  const money = analytics.publicMoney();
  if (!money) throw new Refusal("aucun chiffre de dépense publique dans la base");
  const { slides, wide } = budgetCards(money);
  return { cards: [...slides, wide], page: "https://hemiscope.fr/budget" };
}

async function question(file: string | undefined): Promise<{ cards: Card[]; page: string }> {
  if (!file) throw new Error("Usage: npm run social -- question <card.json>");
  const card = JSON.parse(readFileSync(file, "utf8")) as QuestionCard & { anchor: string };
  // Before the browser opens anything: aiWritten given, page on hemiscope.fr.
  checkQuestion(card);
  // Loaded here only: the browser stays out of the server and the tests.
  const { capturePage } = await import("./capture.ts");
  return { cards: questionCards(card, await capturePage(card.url, card.anchor)), page: card.url };
}

let result: { cards: Card[]; page: string };
try {
  result = template === "budget" ? await budget() : await question(process.argv[3]);
} catch (error) {
  if (error instanceof Refusal) {
    console.error(`Carte refusée : ${error.message}`);
    process.exit(1);
  }
  throw error;
}

const outDir = path.join(path.resolve(import.meta.dirname, "..", ".."), "outreach", "reseaux", template);
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const card of result.cards) {
  writeFileSync(path.join(outDir, `${card.name}.png`), await render(card.svg));
  writeFileSync(path.join(outDir, `${card.name}.alt.txt`), `${card.alt}\n`);
  console.log(`${card.name}.png  ${card.format} ${card.theme}`);
}
const links = (["instagram", "x", "bluesky"] as const).map((network) => `${network}: ${utmLink(result.page, network, template)}`);
writeFileSync(path.join(outDir, "liens.txt"), `${links.join("\n")}\n`);
console.log(`${result.cards.length} cards in ${outDir}.`);
