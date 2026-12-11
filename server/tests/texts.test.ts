import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAnalyticsFixture } from "./analytics-fixture.ts";
import { startTestApp } from "./helpers.ts";

type TextRow = {
  uid: string;
  title: string;
  domain: { id: string; label: string } | null;
  billNumbers: string[];
  url: string;
  inPeriod: { from: string; to: string; days: number; speeches: number; words: number; votes: number };
  finalVote: { number: number; adopted: boolean; groups: Record<string, string> } | null;
  description: { provides: Array<{ text: string }>; questions: unknown[]; groups: unknown[]; reviewed: boolean } | null;
};

test("the texts of a period are the ones debated in it, with their figures", async () => {
  const app = await startTestApp();
  const all = await (await app.request("/api/texts")).json();
  assert.equal(all.available, true);
  assert.equal(all.total, 2);
  const fin = (all.texts as TextRow[]).find((text) => text.uid === "DLR5L17N1")!;
  assert.equal(fin.title, "Fin de vie");
  assert.deepEqual(fin.domain, { id: "social", label: "Santé, travail et solidarités" });
  assert.deepEqual(fin.billNumbers, ["100", "1364"]);
  assert.equal(fin.inPeriod.days, 3);
  assert.equal(fin.inPeriod.words, 360);
  assert.equal(fin.inPeriod.votes, 2);

  const june = await (await app.request("/api/texts?from=2025-06&to=2025-06")).json();
  assert.deepEqual(
    (june.texts as TextRow[]).map((text) => [text.uid, text.inPeriod.days, text.inPeriod.votes]),
    [["DLR5L17N2", 1, 1]],
    "only the days of the period count",
  );
  assert.equal((await app.request("/api/texts?from=2025-06&to=2025-01")).status, 400);
});

test("each text carries its debate gauge over the legislature, the most debated first", async () => {
  const app = await startTestApp();
  const all = await (await app.request("/api/texts")).json();
  // Same days and speeches; « Fin de vie » had two public votes, the transport bill one.
  assert.deepEqual(
    all.texts.map((text: { uid: string; debate: unknown; budget: boolean }) => [text.uid, text.debate, text.budget]),
    [
      ["DLR5L17N1", { score: 67, days: 3, speeches: 3, votes: 2 }, false],
      ["DLR5L17N2", { score: 33, days: 3, speeches: 3, votes: 1 }, false],
    ],
  );
  assert.equal(all.debateMethodVersion, 1);
  // The gauge does not depend on the period: it ranks the texts of the legislature.
  const june = await (await app.request("/api/texts?from=2025-06&to=2025-06")).json();
  assert.deepEqual(june.texts[0].debate, { score: 33, days: 3, speeches: 3, votes: 1 });
});

test("the final vote of a text shows each group's position", async () => {
  const app = await startTestApp();
  const { texts } = await (await app.request("/api/texts")).json();
  const fin = (texts as TextRow[]).find((text) => text.uid === "DLR5L17N1")!;
  assert.equal(fin.finalVote?.number, 101);
  assert.equal(fin.finalVote?.adopted, true);
  assert.deepEqual(Object.keys(fin.finalVote?.groups || {}).sort(), ["LFI_NFP", "RN"]);
  const transport = (texts as TextRow[]).find((text) => text.uid === "DLR5L17N2")!;
  assert.equal(transport.finalVote, null);
  assert.equal(transport.url, "");
});

test("descriptions are published without a human read, unless the server is told to hide them", async () => {
  const hidden = await startTestApp({}, { TEXTS_SHOW_UNREVIEWED: "0" });
  const body = await (await hidden.request("/api/texts")).json();
  const rows = body.texts as TextRow[];
  assert.equal(rows.find((text) => text.uid === "DLR5L17N1")!.description?.reviewed, true);
  assert.equal(rows.find((text) => text.uid === "DLR5L17N2")!.description, null);
  assert.equal(body.described, 1);

  const open = await startTestApp();
  const shown = await (await open.request("/api/texts")).json();
  const pending = (shown.texts as TextRow[]).find((text) => text.uid === "DLR5L17N2")!;
  assert.equal(pending.description?.reviewed, false);
  assert.equal(pending.description?.provides[0].text, "Le texte crée un droit à l'aide à mourir.");
  assert.deepEqual(
    (pending.description?.groups as Array<{ group: string; these: Array<{ quote: string }> }>).map((g) => [g.group, g.these[0].quote]),
    [["RN", "une clause de conscience pour les soignants"]],
  );
  assert.equal(shown.described, 2);
});

test("looking up texts is not metered", async () => {
  const app = await startTestApp();
  for (let index = 0; index < 15; index += 1) {
    assert.equal((await app.request("/api/texts")).status, 200);
  }
  const quota = await (await app.request("/api/quota")).json();
  assert.equal(quota.quota.used, 0);
});

test("a theme keeps the texts of its domain, of its votes or of its title", async () => {
  const app = await startTestApp();
  const uids = async (query: string) =>
    ((await (await app.request(`/api/texts?${query}`)).json()).texts as TextRow[]).map((text) => text.uid);
  assert.deepEqual(await uids("theme=social"), ["DLR5L17N1"], "the dossier's domain");
  assert.deepEqual(await uids("theme=fin-de-vie"), ["DLR5L17N1"], "a vote on the text carries the theme");
  assert.deepEqual(await uids("theme=securite"), ["DLR5L17N2"]);
  assert.deepEqual(await uids("theme=securite&from=2025-03&to=2025-03"), [], "the period still applies");
  const body = await (await app.request("/api/texts?theme=lois")).json();
  assert.equal(body.total, 1);
  assert.equal(body.theme, "lois");
  assert.equal((await app.request("/api/texts?theme=nope")).status, 400);

  const titled = await startTestApp({ analyticsPath: buildAnalyticsFixture({ textThemes: [[2, "fin-de-vie"]] }) });
  const both = await (await titled.request("/api/texts?theme=fin-de-vie")).json();
  assert.deepEqual((both.texts as TextRow[]).map((text) => text.uid).sort(), ["DLR5L17N1", "DLR5L17N2"], "a theme named by the title");
});

test("a database built before text themes still filters by domain and votes", async () => {
  const app = await startTestApp({ analyticsPath: buildAnalyticsFixture({ withoutTextThemes: true }) });
  const body = await (await app.request("/api/texts?theme=fin-de-vie")).json();
  assert.deepEqual((body.texts as TextRow[]).map((text) => text.uid), ["DLR5L17N1"]);
});
