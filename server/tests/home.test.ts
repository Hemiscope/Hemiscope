import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Analytics } from "../src/analytics.ts";
import { edgeMaxAge } from "../src/edge-cache.ts";
import { renderLatestVote } from "../src/home.ts";
import { analyticsFixturePath, startTestApp } from "./helpers.ts";

function section(html: string, feature: string): string {
  const match = html.match(new RegExp(`<section[^>]*data-feature="${feature}"[\\s\\S]*?</section>`));
  return match?.[0] || "";
}

function mainOf(html: string): string {
  const main = html.match(/<main[\s\S]*<\/main>/)?.[0];
  assert.ok(main, "the page has a main element");
  return main;
}

test("the latest key vote leaves out motions of censure", () => {
  const analytics = new Analytics(analyticsFixturePath());
  const vote = analytics.latestKeyVote();
  assert.ok(vote);
  assert.equal(vote.number, 101);
  assert.equal(vote.adopted, true);
  assert.deepEqual(vote.total, { pour: 11, contre: 2, abstention: 0 });
  assert.equal(vote.url, "https://www.assemblee-nationale.fr/dyn/17/scrutins/101");

  // A later motion of censure does not count: its tally only lists the votes for.
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-home-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.prepare("INSERT INTO votes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    9,
    "VTANR5L17V9",
    109,
    "2025-06-20",
    "la motion de censure déposée en application de l'article 49, alinéa 3",
    0,
    "MOC",
    1,
    "",
    "{}",
    JSON.stringify({ _total: { pour: 200, contre: 0, abstention: 0 } }),
    "",
  );
  db.close();
  assert.equal(new Analytics(copy).latestKeyVote()?.number, 101);
});

test("the latest vote block gives three counts, a neutral outcome and its sources", () => {
  const html = renderLatestVote({
    number: 4242,
    date: "2026-12-02",
    title: "l'ensemble de la proposition de loi <b>test</b> (première lecture).",
    adopted: false,
    type: "SPS",
    dossier: "Création d’un ordre",
    total: { pour: 40, contre: 60, abstention: 10 },
    url: "https://www.assemblee-nationale.fr/dyn/17/scrutins/4242",
    themes: [{ id: "social", label: "Santé, travail et solidarités" }],
  });
  assert.match(html, /data-feature="dernier-vote"/);
  assert.match(html, /Création d’un ordre/);
  assert.match(html, /&lt;b&gt;test&lt;\/b&gt;/, "the official title is escaped");
  assert.match(html, />Rejeté</);
  assert.doesNotMatch(html, /class="hl/, "no camp is highlighted");
  for (const [count, label] of [["40", "pour"], ["60", "contre"], ["10", "abstentions"]]) {
    assert.match(html, new RegExp(`<strong>${count}</strong>\\s*<span>${label}</span>`), label);
  }
  for (const mark of ["pour", "contre", "abstention"]) {
    assert.match(html, new RegExp(`vote-mark vote-${mark}`), mark);
  }
  assert.match(html, /aria-label="40 pour, 60 contre, 10 abstentions"/);
  assert.match(html, /110 votant·es/);
  assert.match(html, /100 suffrages exprimés/);
  assert.match(html, /href="\/scrutin\/4242"/);
  // No text page: no « Ce que dit le texte ».
  assert.doesNotMatch(html, /Ce que dit le texte/);
  assert.match(html, /href="https:\/\/www\.assemblee-nationale\.fr\/dyn\/17\/scrutins\/4242"/);
  assert.doesNotMatch(html, /style="/, "the CSP forbids inline styles");
});

test("no vote, no block", () => {
  assert.equal(renderLatestVote(null), "");
  assert.equal(
    renderLatestVote({
      number: 1,
      date: "2026-12-02",
      title: "x",
      adopted: true,
      type: "SPO",
      dossier: "",
      total: null,
      url: "https://www.assemblee-nationale.fr/dyn/17/scrutins/1",
      themes: [],
    }),
    "",
    "a vote without its tally is not shown",
  );
});

test("the home page shows the latest key vote, the same for every visitor and unmetered", async () => {
  const { request } = await startTestApp();
  const home = await (await request("/")).text();
  const vote = section(home, "dernier-vote");
  assert.match(vote, /Le dernier grand vote, expliqué/);
  assert.match(vote, /href="\/texte\/DLR5L17N1\/scrutin\/101"/);
  assert.match(vote, /<strong>11<\/strong>\s*<span>pour<\/span>/);
  assert.match(vote, />Adopté</);
  const quota = await (await request("/api/quota")).json();
  assert.equal(quota.quota.used, 0);
  assert.ok(edgeMaxAge("/", new URLSearchParams()) > 0);
});

test("without analytics the home page drops the vote block", async () => {
  const { request } = await startTestApp({}, { ANALYTICS_DB_PATH: path.join(os.tmpdir(), "hemiscope-no-analytics.sqlite") });
  const response = await request("/");
  assert.equal(response.status, 200);
  const home = await response.text();
  assert.doesNotMatch(home, /data-feature="dernier-vote"/);
  assert.doesNotMatch(home, /<!-- dernier-vote -->/);
});

test("every block of the home page names its feature and leads to a live page", async () => {
  const { request } = await startTestApp();
  const home = await (await request("/")).text();
  const main = mainOf(home);
  const blocks = main.match(/<(section|nav)\b[^>]*>/g) || [];
  assert.ok(blocks.length >= 6);
  for (const tag of blocks) {
    assert.match(tag, /data-feature="[a-z-]+"/, tag);
  }
  for (const feature of ["recherche", "acces", "comprendre-vote", "dernier-vote", "recherche-depute", "promesse"]) {
    assert.match(main, new RegExp(`data-feature="${feature}"`), feature);
  }
  const links = new Set((main.match(/href="\/[^"#]*/g) || []).map((href) => href.slice(6)));
  for (const url of links) {
    assert.equal((await request(url)).status, 200, url);
  }
  assert.doesNotMatch(main, /texte\.html|theme\.html|glossaire|comprendre\.html|depute\.html|scrutin\.html/);
});

test("both searches keep the dashboard's GET contract", async () => {
  const { request } = await startTestApp();
  const home = await (await request("/")).text();
  // The newsletter block has its own form, which posts in the browser.
  const forms = (home.match(/<form[\s\S]*?<\/form>/g) || []).filter((form) => !form.includes("newsletter-form"));
  assert.equal(forms.length, 2);
  for (const form of forms) {
    assert.match(form, /action="\/hemicycle"/);
    assert.match(form, /method="get"/);
    assert.match(form, /<input[^>]*name="q"/);
    assert.match(form, /<label[^>]*for="[^"]+"/);
  }
});

test("the hero image loads first and every home image is sized and served", async () => {
  const { request } = await startTestApp();
  const home = await (await request("/")).text();
  const images = home.match(/<img\b[^>]*>/g) || [];
  assert.equal(images.filter((tag) => /fetchpriority="high"/.test(tag)).length, 1);
  assert.match(images.find((tag) => /fetchpriority="high"/.test(tag)) || "", /palais-bourbon-face\.webp/);
  for (const tag of images) {
    assert.match(tag, /\bwidth="\d+"/, tag);
    assert.match(tag, /\bheight="\d+"/, tag);
    assert.match(tag, /\balt="/, tag);
  }
  const css = await (await request("/styles.css")).text();
  const assets = new Set(`${home}${css}`.match(/\/assets\/[\w.-]+/g) || []);
  assets.delete("/assets/manrope.woff2");
  assets.delete("/assets/bitcount-single.woff2");
  assert.ok(assets.has("/assets/grain.svg"), "the hero grain");
  for (const url of assets) {
    const response = await request(url);
    assert.equal(response.status, 200, url);
    assert.match(response.headers.get("content-type") || "", /^image\//, url);
    assert.ok(edgeMaxAge(url, new URLSearchParams()) > 0, url);
  }
});

test("the latest vote leads to its text too", () => {
  const html = renderLatestVote({
    number: 4242, date: "2026-12-02", title: "l'ensemble de la proposition de loi (première lecture).", adopted: true, type: "SPS",
    dossier: "Création d’un ordre", home: "DLR5L17N4242", total: { pour: 60, contre: 40, abstention: 10 },
    url: "https://www.assemblee-nationale.fr/dyn/17/scrutins/4242", themes: [],
  });
  assert.match(html, /<a class="home-btn home-btn-line" href="\/texte\/DLR5L17N4242">Ce que dit le texte/);
  assert.match(html, /<a class="home-btn home-btn-nuit" href="\/texte\/DLR5L17N4242\/scrutin\/4242">Qui a voté quoi/);
  assert.ok(html.indexOf("Ce que dit le texte") < html.indexOf("Qui a voté quoi"));
});
