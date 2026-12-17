import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { assertSemantic, ORIGIN, startTestApp } from "./helpers.ts";

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALICE = "m-alice-0--lfi-nfp";

// The fixture bundle with official seat numbers (as build_dashboard_data.py
// writes them in `place`): Alice i sits at 100 + i, Bob at 5. `without` lists
// the deputies left with no seat number.
function bundleWithPlaces(without: string[] = []): string {
  const bundle = JSON.parse(readFileSync(path.join(SERVER_DIR, "fixtures", "dashboard-data.json"), "utf8"));
  for (const person of bundle.politicians) {
    const alice = /^m-alice-(\d+)--lfi-nfp$/.exec(person.id);
    if (without.includes(person.id)) continue;
    if (alice) person.place = 100 + Number(alice[1]);
    if (person.id === "m-bob--rn") person.place = 5;
  }
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "deputy-bundle-")), "dashboard-data.json");
  writeFileSync(file, JSON.stringify(bundle));
  return file;
}

async function page(id: string, bundlePath?: string) {
  const { request } = await startTestApp({}, bundlePath ? { DASHBOARD_DATA_PATH: bundlePath } : {});
  const response = await request(`/depute/${id}`);
  return { response, html: await response.text() };
}

function hemicycle(html: string): string {
  const start = html.indexOf('<figure class="seat"');
  assert.ok(start >= 0, "seat figure");
  return html.slice(start, html.indexOf("</figure>", start));
}

function seatsOf(html: string): Array<{ party: string; highlight: boolean; title: string }> {
  return [...hemicycle(html).matchAll(/<use href="#v-[a-z]+"([^>]*)><title>([^<]*)<\/title><\/use>/g)].map((match) => ({
    party: (/data-party="([^"]*)"/.exec(match[1]) || ["", ""])[1],
    highlight: /seat-hl/.test(match[1]),
    title: match[2],
  }));
}

test("serves the deputy page with three markers and no ranking word", async () => {
  const { response, html } = await page(ALICE);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "max-age=86400");
  assert.match(html, /<title>Ce que dit Alice 0 à l(?:'|&#39;)Assemblée nationale · Hemiscope<\/title>/);
  assert.match(html, /<h1 id="h-dep"[^>]*>Alice 0<\/h1>/);
  // The three markers, in order.
  const markers = ["Prises de parole", "Votes publics", "Votes sur l'ensemble d'un texte"];
  const positions = markers.map((marker) => html.indexOf(`<span class="num__k">${marker}</span>`));
  positions.forEach((position, index) => assert.ok(position > 0, markers[index]));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  assert.match(html, /<span class="num__v">4<\/span>/);
  assert.match(html, /<span class="num__v">1 <small>sur 2<\/small><\/span>/);
  assert.match(html, /Il a voté comme la majorité de son groupe dans 50 % des cas comparables\./);
  // The sections of the mockup, in order.
  const titles = ["Son activité en séance, depuis", "Les sujets dont il", "Ses votes sur les textes importants",
    "Quand il a voté autrement que son groupe", "Texte déposé", "Ses dernières prises de parole", "Lire ces chiffres sans se tromper", "Sources"];
  const order = titles.map((title) => html.indexOf(title));
  order.forEach((position, index) => assert.ok(position > 0, titles[index]));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  // The three questions, word for word.
  assert.match(html, /<h3>Un vote manqué, est-ce une absence \?<\/h3><p>Pas forcément\. Les député·es siègent aussi en commission, en délégation ou dans leur circonscription pendant les séances\. Seuls les votes publics sont nominatifs\.<\/p>/);
  assert.match(html, /<h3>Que veut dire « comme son groupe » \?<\/h3><p>Son vote est comparé à celui de la majorité des membres de son groupe qui ont voté ce jour-là\. Un vote à main levée n(?:'|&#39;)est pas compté\.<\/p>/);
  assert.match(html, /<h3>Pourquoi aucun classement \?<\/h3><p>Parler souvent ne veut pas dire mieux travailler\. Hemiscope donne des repères, jamais une note\.<\/p>/);
  const main = (html.match(/<main[\s\S]*?<\/main>/) || [""])[0].replace("Pourquoi aucun classement", "");
  assert.doesNotMatch(main, /meilleur|pire|classement/i);
  // Links: the official page, the filed text, the votes, the report subject.
  assert.match(html, /href="https:\/\/www\.assemblee-nationale\.fr\/dyn\/deputes\/PA1"/);
  assert.match(html, /href="\/texte\/DLR5L17N1"/);
  assert.match(html, /href="\/scrutin\/101"/);
  assert.match(html, /<time datetime="2025-03-12">/);
  assert.match(html, /data-report-subject="depute:m-alice-0--lfi-nfp"/);
  assert.match(html, /<button class="follow" type="button" data-follow="m-alice-0--lfi-nfp" aria-pressed="false"/);
  assert.match(html, /Gironde, 1re circonscription/);
});

test("the deputy's seat is the only highlighted seat", async () => {
  const { html } = await page(ALICE, bundleWithPlaces());
  const seats = seatsOf(html);
  assert.equal(seats.length, 577);
  const highlighted = seats.filter((seat) => seat.highlight);
  assert.equal(highlighted.length, 1);
  assert.match(highlighted[0].title, /Alice 0/);
  assert.equal((html.match(/seat-hl/g) || []).length, 1);
  // Her group in Lavande (a class), the others neutral; groups in hemicycle order.
  const parties = seats.map((seat) => seat.party).filter(Boolean);
  assert.deepEqual([...new Set(parties)], ["LFI_NFP", "RN"]);
  assert.match(html, /Sa place, avec son groupe, à gauche de l(?:'|&#39;)hémicycle/);
  assert.doesNotMatch(html, / style="/);
});

test("a deputy without a seat number is still drawn, last of the group", async () => {
  const id = "m-alice-1--lfi-nfp";
  const { html } = await page(id, bundleWithPlaces([id]));
  const seats = seatsOf(html);
  const group = seats.filter((seat) => seat.party === "LFI_NFP");
  assert.ok(group.length >= 2);
  assert.ok(group[group.length - 1].highlight, "last seat of the group");
  assert.match(group[group.length - 1].title, /Alice 1/);
  assert.equal(seats.filter((seat) => seat.highlight).length, 1);
  // With no seat number, no sentence about where the seat is.
  assert.doesNotMatch(html, /Sa place, avec son groupe, à/);
});

test("a former deputy is shown as such, without a highlighted seat", async () => {
  // The bundle's official mandate says Alice 11 no longer sits, whatever her last activity.
  const { response, html } = await page("m-alice-11--lfi-nfp", bundleWithPlaces());
  assert.equal(response.status, 200);
  assert.match(html, /Ancien député/);
  assert.doesNotMatch(html, /seat-hl/);
  assert.doesNotMatch(html, /Sa place, avec son groupe, à/);
  assert.ok(seatsOf(html).every((seat) => !/Alice 11/.test(seat.title)));
  assert.match(html, /Gironde, 3e circonscription/);
  const person = [...html.matchAll(/<script type="application\/ld\+json">([^]*?)<\/script>/g)]
    .map((match) => JSON.parse(match[1]))
    .find((block) => block["@type"] === "Person");
  assert.equal(person?.jobTitle, "Ancien député", "the JSON-LD agrees with the page header");
});

test("a former deputy is not offered a follow", async () => {
  const { html } = await page("m-alice-11--lfi-nfp", bundleWithPlaces());
  assert.doesNotMatch(html, /data-follow=/);
  assert.doesNotMatch(html, /Suivre son activité/);
  assert.doesNotMatch(html, /Un e-mail quand/);
  assert.doesNotMatch(html, /data-follow-message/);
  // A sitting deputy keeps both.
  const current = await page(ALICE, bundleWithPlaces());
  assert.match(current.html, /data-follow="m-alice-0--lfi-nfp"/);
  assert.match(current.html, /Un e-mail quand/);
});

test("answers 404 for a government member, an unknown id or a malformed id", async () => {
  const { request } = await startTestApp();
  for (const url of ["/depute/mme-carla--gouv", "/depute/inconnu", "/depute/%3Cscript%3E", "/depute/M-ALICE-0--LFI-NFP", "/depute/ab", "/depute/", "/depute"]) {
    const response = await request(url);
    assert.equal(response.status, 404, url);
    const html = await response.text();
    assert.match(html, /Cette fiche n'existe pas/, url);
    assert.match(html, /<meta name="robots" content="noindex/, url);
    assert.doesNotMatch(html, /<script>|inconnu|ALICE|carla/i, url);
    assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), null, url);
  }
});

test("the cached page holds no personal data", async () => {
  const app = await startTestApp();
  const email = "suit-alice@example.org";
  await app.signIn(email);
  const followed = await app.request("/api/follows", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ politicianId: ALICE }),
  });
  assert.equal(followed.status, 200);
  assert.ok((await (await app.request("/api/follows")).json()).follows.some((item: { id: string }) => item.id === ALICE));

  const signedIn = await app.request(`/depute/${ALICE}`);
  const anonymous = await app.client().request(`/depute/${ALICE}`);
  const [mine, theirs] = [await signedIn.text(), await anonymous.text()];
  assert.equal(mine, theirs);
  assert.match(mine, /data-follow="m-alice-0--lfi-nfp" aria-pressed="false"/);
  assert.doesNotMatch(mine, /suit-alice|example\.org|aria-pressed="true"/);
  for (const response of [signedIn, anonymous]) {
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "max-age=86400");
  }
});

test("one highlight per page", async () => {
  for (const id of [ALICE, "m-bob--rn"]) {
    const { html } = await page(id);
    assert.equal((html.match(/class="hl"/g) || []).length, 1, id);
    assert.match(html, /<h2 class="h2" id="h-topics">Les sujets dont il <span class="hl">parle le plus<\/span><\/h2>/);
  }
  // Without topics there is no topics section and no highlight at all.
  const { html } = await page("m-alice-1--lfi-nfp");
  assert.doesNotMatch(html, /id="h-topics"/);
  assert.ok((html.match(/class="hl"/g) || []).length <= 1);
});

test("the deputy page passes assertSemantic and carries a Person JSON-LD", async () => {
  for (const id of [ALICE, "m-alice-1--lfi-nfp", "m-alice-11--lfi-nfp"]) {
    const { html } = await page(id);
    assertSemantic(html);
  }
  const { html } = await page(ALICE);
  assert.match(html, /<link rel="canonical" href="[^"]*\/depute\/m-alice-0--lfi-nfp" \/>/);
  assert.match(html, /<meta name="robots" content="index, follow" \/>/);
  assert.match(html, /<meta property="og:image" content="[^"]*\/og\/depute\/m-alice-0--lfi-nfp\.png" \/>/);
  assert.match(html, /<nav class="crumb" aria-label="Fil d'Ariane"><a href="\/">Accueil<\/a>[^]*?Député·es[^]*?<span class="crumb__x" aria-current="page">Alice 0<\/span><\/nav>/);
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([^]*?)<\/script>/g)].map((match) => JSON.parse(match[1]));
  assert.ok(blocks.some((block) => block["@type"] === "BreadcrumbList"));
  const person = blocks.find((block) => block["@type"] === "Person");
  assert.ok(person, "Person block");
  assert.equal(person.name, "Alice 0");
  assert.equal(person.jobTitle, "Député·e");
  assert.equal(person.sameAs, "https://www.assemblee-nationale.fr/dyn/deputes/PA1");
  assert.match(person.url, /\/depute\/m-alice-0--lfi-nfp$/);
  const members = (person.memberOf as Array<{ name: string }>).map((item) => item.name);
  assert.ok(members.includes("Assemblée nationale"));
  assert.ok(members.includes("La France insoumise - Nouveau Front populaire"), members.join(", "));
});

test("the deputy page needs no style attribute and fiches.js follows without one", async () => {
  for (const id of [ALICE, "m-alice-11--lfi-nfp", "inconnu"]) {
    const { html } = await page(id);
    assert.doesNotMatch(html, / style="/, id);
  }
  const { request } = await startTestApp();
  const js = await (await request("/fiches.js")).text();
  assert.match(js, /function initFollow/);
  assert.match(js, /initFollow: initFollow/);
  assert.match(js, /\/api\/follows/);
  assert.doesNotMatch(js, /style=|\.style\b/);
});

test("a signed-out follow goes to the dashboard's follow dialog, which comes back and finishes it", async () => {
  const { request } = await startTestApp();
  const js = await (await request("/fiches.js")).text();
  // ?suivre= without ?connexion=: app.js opens askToFollow, whose emailed link keeps ?suivre=.
  assert.match(js, /"\/hemicycle\?depute=" \+ encodeURIComponent\(id\) \+ "&suivre=" \+ encodeURIComponent\(id\)/);
  assert.doesNotMatch(js, /suivre=[^\n]*connexion=1/);
  const app = await (await request("/app.js")).text();
  assert.match(app, /if \(pendingFollow && !Gate\.state\.session && politiciansById\.has\(pendingFollow\)\) \{\s*askToFollow\(pendingFollow\);/);
});

async function withCitations<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const before = process.env.COURT_CITATIONS_PUBLISHED;
  if (value === undefined) delete process.env.COURT_CITATIONS_PUBLISHED;
  else process.env.COURT_CITATIONS_PUBLISHED = value;
  try {
    return await run();
  } finally {
    if (before === undefined) delete process.env.COURT_CITATIONS_PUBLISHED;
    else process.env.COURT_CITATIONS_PUBLISHED = before;
  }
}

test("deputy page shows no Cour block while the citations are not published", () => withCitations(undefined, async () => {
  const { html } = await page("m-bob--rn");
  assert.doesNotMatch(html, /Ses références à la Cour des comptes|id="h-cour"/);
  const { request } = await startTestApp();
  const markdown = await (await request("/depute/m-bob--rn.md")).text();
  assert.doesNotMatch(markdown, /Ses références à la Cour des comptes/);
}));

test("deputy page shows mentions without any rank", () => withCitations("1", async () => {
  const { html } = await page("m-bob--rn");
  const start = html.lastIndexOf("<section", html.indexOf('id="h-cour"'));
  assert.ok(start > 0, "court section");
  const section = html.slice(start, html.indexOf("</section>", start));
  assert.match(section, /<h2[^>]*>Ses références à la Cour des comptes<\/h2>/);
  assert.match(section, /3 phrases/);
  const quotes = ["Je cite la Cour des comptes une seconde fois", "Et encore la Cour des comptes", "La Cour des comptes l"];
  const positions = quotes.map((quote) => section.indexOf(quote));
  positions.forEach((position, index) => assert.ok(position > 0, quotes[index]));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, "newest first");
  assert.match(section, /<time datetime="2025-06-02">/);
  assert.match(section, /href="https:\/\/www\.assemblee-nationale\.fr\/dyn\/17\/comptes-rendus\/seance\/CRSANR5L17S2025O1N118#9018"/);
  assert.doesNotMatch(section, /classement|rang|le plus|la plus|meilleur|pire|record/i);
  assertSemantic(html);
  const alice = await page(ALICE);
  assert.doesNotMatch(alice.html, /Ses références à la Cour des comptes/);
  const { request } = await startTestApp();
  assert.match(await (await request("/depute/m-bob--rn.md")).text(), /## Ses références à la Cour des comptes/);
}));
