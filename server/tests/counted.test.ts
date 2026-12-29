import assert from "node:assert/strict";
import { test } from "node:test";
import { edgeMaxAge, EDGE_CACHE_HEADER } from "../src/edge-cache.ts";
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
