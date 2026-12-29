import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseReport } from "../src/reports.ts";

// The « Palmarès de l'hémicycle » block of the Assemblée tab says who each
// list counts, where its data comes from, and how to report an error.

const DASHBOARD = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dashboard");
const app = readFileSync(path.join(DASHBOARD, "app.js"), "utf8");

function palmaresBlock(): string {
  const start = app.indexOf("function palmaresBlock(");
  const end = app.indexOf("\n}\n", start);
  assert.ok(start > 0 && end > start, "palmaresBlock exists");
  return app.slice(start, end);
}

test("under each list of the palmarès, who is counted", () => {
  const block = palmaresBlock();
  const counted = [...block.matchAll(/countedNote\("([^"]+)"\)/g)].map((match) => match[1]);
  assert.deepEqual(counted, [
    "Compté : le député qui interrompt, depuis les bancs.",
    "Compté : l’orateur applaudi, qui avait la parole.",
    "Compté : l’orateur visé, qui avait la parole.",
    "Compté : l’orateur applaudi, qui avait la parole.",
    "Compté : le groupe qui applaudit.",
  ]);
  // Each note sits right after its list, in the order of the lists.
  const order = ["Ceux qui interrompent le plus", "Les plus applaudis par un autre camp", "Les plus chahutés", "Les plus applaudis par leur seul camp", "Les groupes qui applaudissent"];
  const positions = order.map((title) => block.indexOf(title));
  assert.ok(positions.every((position, index) => position > 0 && (index === 0 || position > positions[index - 1])));
});

test("the palmarès links to the deputies' data section and to the method", () => {
  const block = palmaresBlock();
  assert.match(block, /href="\/conditions#donnees-deputes"/);
  assert.match(block, /href="\$\{METHOD_URL\}#qui-est-compte"/);
  const method = readFileSync(path.join(DASHBOARD, "methode.html"), "utf8");
  assert.match(method, /id="qui-est-compte"/);
  const terms = readFileSync(path.join(DASHBOARD, "conditions.html"), "utf8");
  assert.match(terms, /id="donnees-deputes"/);
});

test("the palmarès has its own « Signaler une erreur », prefilled with the period", () => {
  const block = palmaresBlock();
  assert.match(block, /reportLine\(false, "palmares"\)/);
  assert.match(app, /subject: "palmares",\s+label: `Le palmarès de l'hémicycle, \$\{periodLabel\(\)\}`/);
  assert.match(app, /prefill: `Palmarès de l'hémicycle, \$\{periodLabel\(\)\}\. Liste et député concernés : `/);
  const report = parseReport({ subject: "palmares", message: "La liste des interruptions compte mal M. X." });
  assert.ok(!("error" in report), "the server accepts the palmarès as a subject");
});
