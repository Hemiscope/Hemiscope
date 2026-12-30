import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { edgeMaxAge, EDGE_CACHE_HEADER } from "../src/edge-cache.ts";
import { parseReport } from "../src/reports.ts";
import { ALICES, BOB } from "./analytics-fixture.ts";
import { startTestApp } from "./helpers.ts";

const DAY = 24 * 60 * 60;

type Counted = {
  list: string;
  id: string;
  name: string;
  period: { from: string; to: string };
  total: number;
  page: number;
  pages: number;
  items: Array<{ date: string; quote: string; detail: string; debate: string; url: string }>;
};

// The palmarès field each list of the route counts.
const LISTS = {
  interruptions: "interruptions",
  applaudissements: "crossCamp",
  "applaudissements-camp": "ownCamp",
  protestations: "protests",
} as const;

test("each list of the palmarès opens exactly the occurrences its figure counts", async () => {
  const app = await startTestApp();
  const checked = new Set<string>();
  for (const query of ["", "?from=2025-02&to=2025-02", "?from=2025-03&to=2025-03"]) {
    const assembly = await (await app.request(`/api/assembly${query}`)).json();
    const palmares = assembly.palmares;
    for (const [list, field] of Object.entries(LISTS)) {
      const rows =
        field === "crossCamp"
          ? (palmares.crossCamp as Array<{ total: Array<{ id: string; count: number }> }>).flatMap((camp) => camp.total)
          : (palmares[field].total as Array<{ id: string; count: number }>);
      for (const row of rows) {
        const response = await app.request(`/api/palmares/${list}/${row.id}${query}`);
        assert.equal(response.status, 200, `${list} ${row.id} ${query}`);
        const body = (await response.json()) as Counted;
        assert.equal(body.total, row.count, `${list} ${row.id} ${query}`);
        assert.equal(body.items.length, row.count, `${list} ${row.id} ${query}`);
        checked.add(list);
      }
    }
    // The palmarès ranks deputies present in enough sittings: a short period may rank no one.
    if (!query) {
      assert.deepEqual([...checked].sort(), Object.keys(LISTS).sort());
    }
  }
});

test("the occurrences carry their date, sentence and link to the report, newest first", async () => {
  const app = await startTestApp();
  const interruptions = (await (await app.request(`/api/palmares/interruptions/${ALICES[0]}`)).json()) as Counted;
  assert.equal(interruptions.name, "M. Alice 0");
  assert.equal(interruptions.total, 10);
  assert.deepEqual(
    interruptions.items.map((item) => item.date),
    [...interruptions.items.map((item) => item.date)].sort().reverse(),
  );
  const anchored = interruptions.items.find((item) => item.date === "2025-03-12");
  assert.equal(anchored?.quote, "C'est une blague !");
  assert.match(anchored?.url || "", /^https:\/\/www\.assemblee-nationale\.fr\/.+#6003$/);

  const protests = (await (await app.request(`/api/palmares/protestations/${BOB}`)).json()) as Counted;
  // Bob's own group booing him is not from another camp: not counted.
  assert.deepEqual(protests.items.map((item) => item.detail).sort(), [
    "Exclamations sur les bancs du groupe LFI-NFP.",
    "Protestations sur les bancs du groupe LFI-NFP.",
  ]);
  assert.equal(protests.items[0].quote, "La sécurité d'abord.");
});

test("a long list comes 100 at a time", async () => {
  const app = await startTestApp();
  const first = (await (await app.request(`/api/palmares/interruptions/${BOB}`)).json()) as Counted;
  assert.equal(first.page, 1);
  assert.equal(first.pages, 1);
  assert.equal((await app.request(`/api/palmares/interruptions/${BOB}?page=1`)).status, 200);
  // Past the last page, or a page that is not a number: refused, never an empty 200.
  for (const page of ["2", "0", "-1", "1.5", "abc", "123456"]) {
    assert.equal((await app.request(`/api/palmares/interruptions/${BOB}?page=${page}`)).status, 400, page);
  }
});

test("only the four lists, known deputies and well-formed periods are answered", async () => {
  const app = await startTestApp();
  assert.equal((await app.request(`/api/palmares/classement/${BOB}`)).status, 404);
  assert.equal((await app.request("/api/palmares/interruptions/m-personne--rn")).status, 404);
  for (const query of ["?from=2025", "?from=2025-13", "?from=2025-03&to=2025-01", "?to=1999-01-01", "?x=1", "?from=2025-01&from=2025-02", "?from="]) {
    const response = await app.request(`/api/palmares/interruptions/${BOB}${query}`);
    assert.equal(response.status, 400, query);
    assert.equal(response.headers.get(EDGE_CACHE_HEADER), null, query);
  }
});

test("the lists are public records: not metered, no cookie, cached at the edge", async () => {
  const app = await startTestApp({ freeRequestLimit: 1 });
  for (let index = 0; index < 3; index += 1) {
    const response = await app.request(`/api/palmares/interruptions/${BOB}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(response.headers.get(EDGE_CACHE_HEADER), `max-age=${DAY}`);
  }
  const script = await app.request("/counted.js");
  assert.equal(script.status, 200);
  assert.equal(edgeMaxAge("/counted.js", new URLSearchParams()), DAY);
  const query = new URLSearchParams("from=2025-01&to=2025-03");
  for (const list of Object.keys(LISTS)) {
    assert.equal(edgeMaxAge(`/api/palmares/${list}/${BOB}`, query), DAY, list);
  }
  for (const pathname of [
    `/api/palmares/classement/${BOB}`,
    `/api/palmares/interruptions/${BOB}/plus`,
    "/api/palmares/interruptions/A",
    `/api/palmares/interruptions/${BOB.toUpperCase()}`,
  ]) {
    assert.equal(edgeMaxAge(pathname, query), 0, pathname);
  }
});

// « voir les N » on a deputy page: the list, its count, and where it leads.
function countedLinks(html: string): Array<{ list: string; href: string; count: number }> {
  return [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*data-counted-list="([^"]+)"[^>]*data-counted-count="(\d+)"[^>]*>voir (?:les \3|l&#39;occurrence)<\/a>/g)].map((match) => ({
    href: match[1].replaceAll("&amp;", "&"),
    list: match[2],
    count: Number(match[3]),
  }));
}

test("on a deputy page, each figure opens exactly the occurrences it counts", async () => {
  const app = await startTestApp();
  const assembly = await (await app.request("/api/assembly")).json();
  const counts = (id: string) => ({
    interruptions: assembly.palmares.interruptions.total.find((row: { id: string }) => row.id === id)?.count || 0,
    applaudissements:
      assembly.palmares.crossCamp.flatMap((camp: { total: unknown[] }) => camp.total).find((row: { id: string }) => row.id === id)?.count || 0,
  });
  for (const id of [ALICES[0], BOB]) {
    const html = await (await app.request(`/depute/${id}`)).text();
    const links = countedLinks(html);
    const expected = Object.entries(counts(id)).filter(([, count]) => count > 0);
    assert.deepEqual(links.map((link) => [link.list, link.count]), expected, id);
    for (const link of links) {
      assert.equal(link.href, `/api/palmares/${link.list}/${id}`);
      const body = (await (await app.request(link.href)).json()) as Counted;
      assert.equal(body.total, link.count, `${id} ${link.list}`);
      assert.equal(body.items.length, link.count, `${id} ${link.list}`);
    }
    // The count shown next to the applause is the one the button opens.
    const applause = links.find((link) => link.list === "applaudissements");
    if (applause) {
      assert.match(html, new RegExp(`<b>${applause.count} fois</b> sur la législature`));
    }
    assert.match(html, /<script src="\/counted\.js\?v=[\w-]+" defer><\/script>/);
  }
});

const DASHBOARD = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dashboard");

type CountedScript = {
  prefill: (list: string, name: string, period: { from: string; to: string }) => string;
  itemHtml: (item: { date: string; quote: string; detail: string; debate: string; url: string }) => string;
  periodLabel: (period: { from: string; to: string }) => string;
  dayLabel: (date: string) => string;
  LISTS: Record<string, { title: string; counted: string }>;
};

function countedScript(): CountedScript {
  const context = { window: {} as { HemiscopeCounted?: CountedScript } };
  vm.runInNewContext(readFileSync(path.join(DASHBOARD, "counted.js"), "utf8"), context);
  assert.ok(context.window.HemiscopeCounted);
  return context.window.HemiscopeCounted;
}

test("the window lists each occurrence with its date, sentence and report link, escaped", () => {
  const counted = countedScript();
  const html = counted.itemHtml({
    date: "2025-07-01",
    quote: "Vous n'avez <rien> compris !",
    detail: "Protestations sur les bancs du groupe EPR.",
    debate: "Budget",
    url: "https://www.assemblee-nationale.fr/dyn/17/comptes-rendus/seance/CRSANR5L17S2025O1N1#6003",
  });
  assert.match(html, /1er juillet 2025, Budget/);
  assert.match(html, /« Vous n&#39;avez &lt;rien&gt; compris ! »/);
  assert.match(html, /\(Protestations sur les bancs du groupe EPR\.\)/);
  assert.match(html, /<a href="https:\/\/www\.assemblee-nationale\.fr\/[^"]+#6003" target="_blank" rel="noopener">compte rendu<\/a>/);
  assert.equal(counted.dayLabel("2025-03-12"), "12 mars 2025");
});

test("« Signaler une erreur » in the window names the indicator, the deputy and the period", () => {
  const counted = countedScript();
  assert.equal(
    counted.prefill("interruptions", "M. Alice 0", { from: "2024-07", to: "2026-12" }),
    "Interruptions lancées, M. Alice 0, de juillet 2024 à décembre 2026. Occurrence concernée : ",
  );
  assert.equal(counted.periodLabel({ from: "2025-03", to: "2025-03" }), "mars 2025");
  // Reported before the list has loaded: no empty period in the message.
  assert.equal(counted.prefill("applaudissements", "M. Bob", null as never), "Applaudissements venus d'un autre camp, M. Bob. Occurrence concernée : ");
  const report = parseReport({ subject: `depute:${ALICES[0]}`, message: counted.prefill("protestations", "M. Alice 0", { from: "2025-01", to: "2025-03" }) + "la deuxième." });
  assert.ok(!("error" in report), "the server accepts the deputy as a subject");
});

test("the window says who is counted, in the palmarès' words, for the four lists", () => {
  const counted = countedScript();
  assert.deepEqual(Object.keys(counted.LISTS).sort(), Object.keys(LISTS).sort());
  const app = readFileSync(path.join(DASHBOARD, "app.js"), "utf8");
  for (const info of Object.values(counted.LISTS)) {
    assert.ok(app.includes(`countedNote("${info.counted}")`), info.counted);
  }
});

test("the tool's deputy view opens the same lists, over the chosen period", () => {
  const app = readFileSync(path.join(DASHBOARD, "app.js"), "utf8");
  const start = app.indexOf("function sessionBlock(");
  const block = app.slice(start, app.indexOf("\n}\n", start));
  assert.match(block, /countedLink\(view, view\.period, "interruptions", interruptions\.count\)/);
  assert.match(block, /countedLink\(view, view\.period, "applaudissements", applause\.count\)/);
  assert.match(app, /window\.HemiscopeCounted\.onReport = /);
  const index = readFileSync(path.join(DASHBOARD, "index.html"), "utf8");
  assert.ok(index.indexOf("counted.js") > 0 && index.indexOf("counted.js") < index.indexOf("app.js?"), "counted.js loads before app.js");
});
