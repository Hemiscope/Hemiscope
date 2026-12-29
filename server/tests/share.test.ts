import assert from "node:assert/strict";
import test from "node:test";
import { normalizeQuery } from "../src/communes.ts";
import { buildCard, phraseNote, renderCard, signaturePhrase } from "../src/share.ts";
import { Analytics } from "../src/analytics.ts";
import { ALICES, BOB } from "./analytics-fixture.ts";
import { analyticsFixturePath, startTestApp } from "./helpers.ts";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

function metaContent(html: string, key: string): string {
  const match = html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`));
  return match ? match[1] : "";
}

test("commune search matches names, postcodes and the abroad constituencies", async () => {
  const { request } = await startTestApp();
  const search = async (q: string) => (await (await request(`/api/communes?q=${encodeURIComponent(q)}`)).json()).results;

  const [bordeaux] = await search("bordeaux");
  assert.deepEqual(bordeaux, {
    code: "33063",
    name: "Bordeaux",
    dept: "33",
    deptName: "Gironde",
    postcodes: ["33000", "33100", "33200", "33300", "33800"],
    circos: [1, 2, 3],
  });
  assert.equal((await search("33600"))[0].name, "Pessac");
  assert.deepEqual(
    (await search("75011")).map((row: { name: string }) => row.name),
    ["Paris 11e arrondissement", "Paris"],
    "the arrondissement comes before the whole city",
  );
  assert.equal((await search("st etienne"))[0].name, "Saint-Étienne");
  assert.equal((await search("taillan"))[0].name, "Le Taillan-Médoc", "matches the start of a later word");
  assert.equal((await search("étranger"))[0].dept, "099");
  assert.deepEqual(await search("x"), []);
  assert.deepEqual(await search(""), []);
});

test("commune search is free but refuses other sites", async () => {
  const { request } = await startTestApp();
  await request("/api/bootstrap");
  for (let index = 0; index < 15; index += 1) {
    assert.equal((await request("/api/communes?q=paris")).status, 200);
  }
  assert.equal((await (await request("/api/quota")).json()).quota.remaining, 10);
  const foreign = await request("/api/communes?q=paris", { headers: { origin: "https://evil.example" } });
  assert.equal(foreign.status, 403);
});

test("commune search answers 503 without its data file", async () => {
  const { request } = await startTestApp({ communesPath: "/nonexistent/communes.json" });
  assert.equal((await request("/api/communes?q=paris")).status, 503);
});

test("normalizeQuery folds accents, punctuation and saint abbreviations", () => {
  assert.equal(normalizeQuery("  Ste-Marie-aux-Chênes "), "sainte marie aux chenes");
  assert.equal(normalizeQuery("St Étienne"), "saint etienne");
  assert.equal(normalizeQuery("L'Haÿ-les-Roses"), "l hay les roses");
});

test("share cards are cacheable PNGs that other sites may embed", async () => {
  const { request } = await startTestApp();
  for (const path of [`/og/depute/${BOB}.png`, "/og/groupe/RN.png", "/og/theme/fin-de-vie.png", "/og/accueil.png"]) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("cache-control"), "public, max-age=86400");
    assert.equal(response.headers.get("cross-origin-resource-policy"), "cross-origin");
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 4)], PNG_SIGNATURE, path);
  }
  const missing = await request("/og/depute/personne.png");
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "no-store");
  assert.equal((await request("/og/inconnu/RN.png")).status, 404);
});

test("the dashboard page describes the deputy, group or theme of a shared link", async () => {
  const { request } = await startTestApp();
  // A plain deputy link moves to the deputy's page; during a follow, the tool describes the deputy.
  const moved = await request(`/?depute=${BOB}&onglet=depute`, { redirect: "manual" });
  assert.equal(moved.headers.get("location"), `/depute/${BOB}`);
  const deputy = await (await request(`/?depute=${BOB}&suivre=${BOB}`)).text();
  assert.match(deputy, /<title>Ce que dit Bob à l&#39;Assemblée nationale · Hemiscope<\/title>/);
  assert.equal(metaContent(deputy, "og:title"), "Ce que dit Bob à l&#39;Assemblée nationale");
  assert.match(metaContent(deputy, "og:description"), /Gironde, 4e circonscription/);
  assert.equal(metaContent(deputy, "og:url"), `http://127.0.0.1:8000/?depute=${BOB}`);
  assert.match(metaContent(deputy, "og:image"), new RegExp(`^http://127\\.0\\.0\\.1:8000/og/depute/${BOB}\\.png\\?v=`));
  assert.equal(metaContent(deputy, "twitter:card"), "summary_large_image");
  assert.equal((deputy.match(/<title>/g) || []).length, 1);

  const party = await (await request("/?groupe=RN")).text();
  assert.match(metaContent(party, "og:title"), /groupe RN/);
  const theme = await (await request("/?theme=fin-de-vie")).text();
  assert.match(metaContent(theme, "og:image"), /\/og\/theme\/fin-de-vie\.png/);

  const unknown = await (await request(`/?depute=${encodeURIComponent('"><script>alert(1)</script>')}`)).text();
  assert.doesNotMatch(unknown, /<script>alert/);
  assert.match(metaContent(unknown, "og:image"), /\/og\/accueil\.png/);
});

test("the card phrase is the first one the deputy page lists", () => {
  const phrase = signaturePhrase({
    "2": [
      { ngram: "finances publiques", count: 10, ratio: 4 },
      { ngram: "justice fiscale", count: 8, ratio: 6 },
    ],
    "4": [{ ngram: "direction générale finances publiques", count: 6, ratio: 12 }],
  });
  assert.equal(phrase?.ngram, "direction générale finances publiques");
  assert.equal(signaturePhrase({}), null);
});

test("the card phrase can be stated plainly", () => {
  const rows = (rest: number, ratio: number | null) => ({ "2": [{ ngram: "justice fiscale", count: 8, rest, ratio }, { ngram: "érosion côtière", count: 5, rest: 2, ratio: null }] });
  assert.equal(signaturePhrase(rows(461, null))?.ngram, "érosion côtière", "8 uses against 461 elsewhere is no signature");
  assert.equal(signaturePhrase(rows(461, 12))?.ngram, "justice fiscale", "unless the ratio is stable");
  assert.equal(signaturePhrase(rows(40, null))?.ngram, "justice fiscale", "everyone else combined said it 5 times as often at most");
  assert.equal(phraseNote({ ngram: "x", count: 17, rest: 19, ratio: null }), "17 fois, contre 19 pour tous les autres orateurs réunis");
  assert.equal(phraseNote({ ngram: "x", count: 11, rest: 47, ratio: 482 }), "11 fois, contre 47 pour tous les autres orateurs réunis", "counts beat a huge ratio");
  assert.equal(phraseNote({ ngram: "x", count: 17, rest: 126, ratio: 1061 }), "17 fois, contre 126 pour tous les autres orateurs réunis", "a ratio above 100 reads as a bug");
  assert.equal(phraseNote({ ngram: "x", count: 5, rest: 0, ratio: null }), "5 fois, et par aucun autre orateur");
  assert.equal(phraseNote({ ngram: "x", count: 12, rest: 606, ratio: 32 }), "32 fois plus souvent que le reste de l'Assemblée");
});

test("the share card prefers a recurring interruption", () => {
  const analytics = new Analytics(analyticsFixturePath());
  const card = buildCard("depute", ALICES[0], analytics, null);
  assert.match(card?.quote?.text || "", /blague/);
  assert.match(card?.quote?.label || "", /interruption/i);
  assert.match(card?.quote?.note || "", /4 fois/);
  analytics.close();
});

test("text, vote and budget pages each name their own share card", async () => {
  const { request } = await startTestApp();
  const pages: Array<[string, RegExp]> = [
    ["/texte/DLR5L17N1", /^http:\/\/127\.0\.0\.1:8000\/og\/texte\/DLR5L17N1\.png$/],
    ["/texte/DLR5L17N1/scrutin/101", /^http:\/\/127\.0\.0\.1:8000\/og\/scrutin\/101\.png$/],
    ["/budget", /^http:\/\/127\.0\.0\.1:8000\/og\/budget\.png$/],
    ["/depute/m-alice-0--lfi-nfp", /^http:\/\/127\.0\.0\.1:8000\/og\/depute\/m-alice-0--lfi-nfp\.png$/],
  ];
  for (const [path, image] of pages) {
    const html = await (await request(path)).text();
    assert.match(metaContent(html, "og:image"), image, path);
    assert.equal(metaContent(html, "twitter:image"), metaContent(html, "og:image"), path);
    assert.equal(metaContent(html, "twitter:card"), "summary_large_image", path);
    assert.equal(metaContent(html, "og:image:width"), "1200", path);
    assert.equal(metaContent(html, "og:image:height"), "630", path);
    assert.ok(metaContent(html, "og:image:alt"), path);
    assert.equal(metaContent(html, "twitter:title"), metaContent(html, "og:title"), path);
    assert.equal(metaContent(html, "twitter:description"), metaContent(html, "og:description"), path);
    assert.equal((html.match(/property="og:image"/g) || []).length, 1, path);
  }
  const missing = await (await request("/texte/DLR5L17N999")).text();
  assert.doesNotMatch(missing, /og:image/);
});

test("text, vote and budget cards are PNGs; unknown ones are not found", async () => {
  const { request } = await startTestApp();
  for (const path of ["/og/texte/DLR5L17N1.png", "/og/scrutin/101.png", "/og/budget.png"]) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("cache-control"), "public, max-age=86400");
    assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "max-age=86400", path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 4)], PNG_SIGNATURE, path);
  }
  for (const path of ["/og/texte/DLR5L17N999.png", "/og/scrutin/999999.png", "/og/texte/pas-un-texte.png", "/og/scrutin/abc.png"]) {
    assert.equal((await request(path)).status, 404, path);
  }
});

test("a text or vote card shows the official title, the date and the result only", () => {
  const analytics = new Analytics(analyticsFixturePath());
  const vote = buildCard("scrutin", "101", analytics, null);
  const page = analytics.votePage(101, []);
  assert.ok(vote && page);
  assert.equal(vote.kicker, "Scrutin n° 101");
  assert.equal(vote.title, page.dossier?.title || page.label);
  assert.equal(vote.quote?.text, page.adopted ? "Adopté" : "Rejeté");
  assert.match(vote.quote?.note || "", new RegExp(`^${page.counts.pour} pour, ${page.counts.contre} contre`));
  assert.match(vote.stats.join(" "), /\d{4}$/);
  if (page.counts.abstention === 0) {
    assert.match(vote.quote?.note || "", /aucune abstention$/);
  }

  const text = buildCard("texte", "DLR5L17N1", analytics, null);
  assert.ok(text);
  assert.equal(text.title, "Fin de vie");
  assert.match(text.quote?.note || "", /scrutin n° 105/);
  assert.equal(text.stats.length, 1);

  assert.equal(buildCard("texte", "DLR5L17N999", analytics, null), null);
  assert.equal(buildCard("scrutin", "999999", analytics, null), null);
  const budget = buildCard("budget", "", analytics, null);
  assert.ok(budget);
  assert.match(budget.title, /Où vont 1\s000\s€/);
});

test("a footer line too long for the card is cut, never drawn under the address", async () => {
  const { loadEngine, cardSvg } = await import("../src/share.ts");
  const { regular, bold } = await loadEngine();
  const long = "Examiné par le Conseil constitutionnel, saisi par plus de soixante députés, le mercredi 12 mars 2025";
  const svg = cardSvg({ accent: "#5544F0", kicker: "Proposition de loi", title: "Fin de vie", stats: [long] }, "hemiscope.fr", { regular, bold });
  const footer = [...svg.matchAll(/<text x="80" y="572"[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]);
  assert.equal(footer.length, 1);
  assert.ok(footer[0].endsWith("…"), footer[0]);
});

// WebAssembly memory only grows: each card must give back its fonts and pixels at once,
// not when the garbage collector gets to it (a crawl of the cards took the server past 512 MB).
test("rendering many share cards does not grow the memory", async () => {
  const card = { accent: "#5544F0", kicker: "Scrutin", title: "", stats: [] };
  await renderCard({ ...card, title: "Mise en route" }, "hemiscope.fr", "memory:warm-up");
  const before = process.memoryUsage().external;
  for (let index = 0; index < 40; index += 1) {
    await renderCard({ ...card, title: `Scrutin ${index}` }, "hemiscope.fr", `memory:${index}`);
  }
  const grownMb = (process.memoryUsage().external - before) / 1024 / 1024;
  assert.ok(grownMb < 30, `external memory grew by ${Math.round(grownMb)} MB`);
});
