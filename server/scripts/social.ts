import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openAnalytics } from "../src/analytics.ts";
import { loadConfig } from "../src/config.ts";
import { loadDotEnv } from "../src/load-env.ts";
import { utmLink } from "../src/social/brand.ts";
import { budgetCards } from "../src/social/budget.ts";
import { Refusal } from "../src/social/errors.ts";
import { render } from "../src/social/fonts.ts";

// npm run social -- budget
//   outreach/reseaux/budget/budget-1.png … one PNG per card, with its alt
//   text (.alt.txt) and the tracked links to post with it (liens.txt).
//   A refused card writes nothing and prints the reason. Drafts only: this
//   script never posts anything.

const TEMPLATES = ["budget"] as const;
const template = process.argv[2];
if (!TEMPLATES.includes(template as (typeof TEMPLATES)[number])) {
  console.error(`Usage: npm run social -- <${TEMPLATES.join("|")}>`);
  process.exit(2);
}

loadDotEnv();
const config = loadConfig();
const analytics = openAnalytics(config.analyticsPath);
if (!analytics) {
  console.error("Analytics database missing:", config.analyticsPath);
  process.exit(1);
}
const money = analytics.publicMoney();
if (!money) {
  console.error("No public money figures in the analytics database: no card.");
  process.exit(1);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const outDir = path.join(repoRoot, "outreach", "reseaux", template);

let cards;
try {
  const { slides, wide } = budgetCards(money);
  cards = [...slides, wide];
} catch (error) {
  if (error instanceof Refusal) {
    console.error(`Carte refusée : ${error.message}`);
    process.exit(1);
  }
  throw error;
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const card of cards) {
  writeFileSync(path.join(outDir, `${card.name}.png`), await render(card.svg));
  writeFileSync(path.join(outDir, `${card.name}.alt.txt`), `${card.alt}\n`);
  console.log(`${card.name}.png  ${card.format} ${card.theme}`);
}
const page = "https://hemiscope.fr/budget";
const links = (["instagram", "x", "bluesky"] as const).map((network) => `${network}: ${utmLink(page, network, "budget")}`);
writeFileSync(path.join(outDir, "liens.txt"), `${links.join("\n")}\n`);
console.log(`${cards.length} cards in ${outDir}.`);
