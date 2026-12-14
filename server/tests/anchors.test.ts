import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Every link to a section of a page (href="/methode#textes", href="#sources")
// must land on an id that page has: a renamed section otherwise leaves the
// link on the top of the page, silently (plan uxui § 4, row 10).

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DASHBOARD = path.join(ROOT, "dashboard");
const SERVER_SRC = path.join(ROOT, "server", "src");

const PAGES = readdirSync(DASHBOARD).filter((name) => name.endsWith(".html"));
const SOURCES = [
  ...PAGES.map((name) => path.join(DASHBOARD, name)),
  path.join(DASHBOARD, "app.js"),
  ...readdirSync(SERVER_SRC)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => path.join(SERVER_SRC, name)),
];

// Public path -> the files whose ids make up the served page (the agenda's
// body is written by agenda-page.ts into agenda.html).
const TARGETS: Record<string, string[]> = {
  "/methode": ["dashboard/methode.html"],
  "/a-propos": ["dashboard/a-propos.html"],
  "/conditions": ["dashboard/conditions.html"],
  "/mentions-legales": ["dashboard/mentions-legales.html"],
  "/agenda": ["dashboard/agenda.html", "server/src/agenda-page.ts"],
  "/": ["dashboard/accueil.html"],
  "/hemicycle": ["dashboard/index.html"],
};

function read(file: string): string {
  return readFileSync(path.isAbsolute(file) ? file : path.join(ROOT, file), "utf8");
}

// Static ids only: an id built from data (id="texte-${uid}") is checked by the
// page's own tests.
function idsOf(files: string[]): Set<string> {
  const ids = new Set<string>();
  for (const file of files) {
    for (const match of read(file).matchAll(/\bid="([^"$]+)"/g)) {
      ids.add(match[1]);
    }
  }
  return ids;
}

// String constants a script uses in its links: const METHOD_URL = "/methode".
function constantsOf(text: string): Map<string, string> {
  return new Map([...text.matchAll(/const (\w+) = "(\/[\w-]*)"/g)].map((match) => [match[1], match[2]]));
}

type Link = { file: string; page: string; anchor: string };

function linksOf(file: string): Link[] {
  const text = read(file);
  const constants = constantsOf(text);
  const links: Link[] = [];
  for (const match of text.matchAll(/href="(\/[\w-]*|\$\{(\w+)\})?#([^"]*)"/g)) {
    const anchor = match[3];
    if (!anchor || anchor.includes("${")) {
      continue;
    }
    const page = match[2] ? constants.get(match[2]) : match[1];
    if (match[2] && !page) {
      continue;
    }
    links.push({ file: path.relative(ROOT, file), page: page ?? "", anchor });
  }
  return links;
}

const SHELL_PAGES = PAGES.filter((name) => read(path.join(DASHBOARD, name)).includes("<!-- site-header -->"));

test("every link to a section of a page points to an id that page has", () => {
  const links = SOURCES.flatMap(linksOf);
  assert.ok(links.some((link) => link.page === "/methode"), "the site links to sections of the method");
  assert.ok(links.some((link) => link.file === "dashboard/methode.html" && !link.page), "the method has a table of contents");
  for (const link of links) {
    let files: string[];
    if (link.page) {
      files = TARGETS[link.page];
      assert.ok(files, `${link.file}: no page known for ${link.page}#${link.anchor}`);
    } else if (link.file === "server/src/site-chrome.ts") {
      // The shared header links into every page that carries it.
      for (const name of SHELL_PAGES) {
        assert.ok(idsOf([path.join(DASHBOARD, name)]).has(link.anchor), `site-chrome.ts: #${link.anchor} missing in ${name}`);
      }
      continue;
    } else {
      files = [link.file];
    }
    assert.ok(idsOf(files).has(link.anchor), `${link.file}: ${link.page}#${link.anchor} points to no id of ${files.join(", ")}`);
  }
});

test("each table of contents lists every section of its page", () => {
  for (const name of ["methode.html", "a-propos.html", "conditions.html", "mentions-legales.html"]) {
    const html = read(path.join(DASHBOARD, name));
    const toc = html.match(/<details class="page-toc">[\s\S]*?<\/details>/)?.[0] || "";
    assert.match(toc, /<summary>Sommaire<\/summary>/, name);
    const listed = [...toc.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
    const sections = [...html.matchAll(/<section[^>]*\bid="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(listed, sections, name);
  }
});

test("each « how we count » link of a fiche lands on its own section of the method", () => {
  const cited = new Map<string, string>([
    ["vote-page.ts", "seuil"],
    ["deputy-page.ts", "comparables"],
  ]);
  for (const [file, anchor] of cited) {
    const links = linksOf(path.join(SERVER_SRC, file)).filter((link) => link.page === "/methode");
    assert.ok(links.some((link) => link.anchor === anchor), `${file} links to /methode#${anchor}`);
  }
  const deputy = linksOf(path.join(SERVER_SRC, "deputy-page.ts"));
  assert.ok(deputy.some((link) => link.page === "/methode" && link.anchor === "themes-discours"), "deputy-page.ts links to /methode#themes-discours");
  const method = idsOf(["dashboard/methode.html"]);
  for (const anchor of ["seuil", "comparables", "themes-discours"]) {
    assert.ok(method.has(anchor), `methode.html has #${anchor}`);
  }
});
