import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseReport } from "../src/reports.ts";
import { startTestApp } from "./helpers.ts";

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

// The palmarès rows, built by app.js's own functions (the few helpers they
// call outside the block are stubbed).
type Row = { label: string; display: string; link: string; data: Record<string, string> };
type Rows = (list: unknown, counted: string, singular: string, pluralForm: string, period: unknown) => Row[];

function appFunction(name: string): string {
  const start = app.indexOf(`function ${name}(`);
  const end = app.indexOf("\n}\n", start);
  assert.ok(start > 0 && end > start, `${name} exists`);
  return app.slice(start, end + 2);
}

function palmaresScript(allPeriod: boolean) {
  const names = ["escapeHtml", "fmtInt", "fmtFixed", "fmtRate", "plural", "note", "countedLink", "barList", "palmaresRows"];
  const context = {
    state: { palmaresOrder: "perSitting" },
    isAllPeriod: () => allPeriod,
    partyLabel: (party: string) => party,
    partyColor: () => "",
  } as Record<string, unknown>;
  vm.runInNewContext(`${names.map(appFunction).join("\n")}\nthis.palmaresRows = palmaresRows; this.barList = barList;`, context);
  return context as { palmaresRows: Rows; barList: (rows: Row[]) => string; state: { palmaresOrder: string } };
}

function linkOf(row: Row) {
  const match = row.link.match(/<a class="counted-link" href="([^"]+)"[^>]* data-counted-list="([^"]+)" data-counted-id="([^"]+)" data-counted-name="([^"]*)" data-counted-count="(\d+)">([^<]+)<\/a>/);
  assert.ok(match, row.link);
  return { href: match[1].replace(/&amp;/g, "&"), list: match[2], id: match[3], count: Number(match[5]), text: match[6].replace(/&#39;/g, "'") };
}

const FIELDS = {
  interruptions: ["interruptions", "interruption", "interruptions"],
  crossCamp: ["applaudissements", "applaudissement", "applaudissements"],
  ownCamp: ["applaudissements-camp", "applaudissement", "applaudissements"],
  protests: ["protestations", "protestation", "protestations"],
} as const;

test("each row of the four lists opens exactly the occurrences it counts, over the period shown", async () => {
  const server = await startTestApp();
  const checked = new Set<string>();
  for (const query of ["", "?from=2025-02&to=2025-02", "?from=2025-03&to=2025-03"]) {
    const assembly = await (await server.request(`/api/assembly${query}`)).json();
    const script = palmaresScript(!query);
    for (const order of ["perSitting", "total"]) {
      script.state.palmaresOrder = order;
      for (const [field, [counted, singular, pluralForm]] of Object.entries(FIELDS)) {
        const value = assembly.palmares[field];
        const lists = field === "crossCamp" ? value : [value];
        for (const list of lists) {
          const shown = list[order] as Array<{ id: string; name: string; count: number }>;
          const rows = script.palmaresRows(list, counted, singular, pluralForm, assembly.period);
          assert.equal(rows.length, shown.length);
          for (const [index, row] of rows.entries()) {
            const link = linkOf(row);
            assert.equal(link.list, counted);
            assert.equal(link.id, shown[index].id);
            assert.equal(link.count, shown[index].count);
            assert.equal(link.text, shown[index].count === 1 ? "voir l'occurrence" : `voir les ${shown[index].count}`);
            // The rate stays, and the row still opens the deputy.
            assert.equal(row.data["select-politician"], shown[index].id);
            if (order === "perSitting") {
              assert.match(row.display, / \/ séance$/);
            }
            assert.equal(link.href, `/api/palmares/${counted}/${shown[index].id}${query}`);
            const body = await (await server.request(link.href)).json();
            assert.equal(body.total, link.count, `${counted} ${link.id} ${query}`);
            assert.equal(body.items.length, link.count, `${counted} ${link.id} ${query}`);
            checked.add(counted);
          }
        }
      }
    }
    if (!query) {
      assert.deepEqual([...checked].sort(), Object.values(FIELDS).map(([counted]) => counted).sort());
    }
  }
});

test("the « voir les N » link sits next to the rate, outside the button to the deputy", () => {
  const script = palmaresScript(true);
  const rows = script.palmaresRows(
    { perSitting: [{ id: "PA1", name: "M. <Alice>", party: "X", count: 34, sittings: 41, perSitting: 0.8293 }], total: [] },
    "interruptions",
    "interruption",
    "interruptions",
    { from: "2024-07", to: "2026-12" },
  );
  const html = script.barList(rows);
  assert.ok(html.indexOf("</button>") < html.indexOf("counted-link"), html);
  assert.match(html, /<span class="phrase-count">0,83 \/ séance <a class="counted-link" href="\/api\/palmares\/interruptions\/PA1"[^>]*data-counted-name="M\. &lt;Alice&gt;"[^>]*>voir les 34<\/a><\/span>/);
});

test("the palmarès passes the period of the view to its rows", () => {
  assert.ok(app.includes("${palmaresBlock(view.palmares, view.period)}"), "the Assemblée tab passes its period");
  const block = palmaresBlock();
  for (const [counted] of Object.values(FIELDS)) {
    assert.match(block, new RegExp(`palmaresRows\\([^)]*"${counted}", "[^"]+", "[^"]+", period\\)`), counted);
  }
});
