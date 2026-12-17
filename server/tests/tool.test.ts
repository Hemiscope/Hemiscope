import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startTestApp } from "./helpers.ts";

// The tool at /hemicycle, mobile first: search and tabs come before the
// hemicycle, the filters sit in one collapsible panel, the tabs are a real
// tablist.

const DASHBOARD = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dashboard");

async function toolPage(): Promise<string> {
  const { request } = await startTestApp();
  const response = await request("/hemicycle");
  assert.equal(response.status, 200);
  return response.text();
}

function scriptIds(file: string): string[] {
  const js = readFileSync(path.join(DASHBOARD, file), "utf8");
  const ids = [...js.matchAll(/(?:\$|getElementById)\("([\w-]+)"\)/g)].map((match) => match[1]);
  return [...new Set(ids)];
}

test("the tool page still holds every element the scripts look up by id", async () => {
  const html = await toolPage();
  for (const file of ["app.js", "quota-gate.js"]) {
    for (const id of scriptIds(file)) {
      assert.match(html, new RegExp(`id="${id}"`), `${file}: #${id}`);
    }
  }
});

test("on the tool page, the search and the tabs come before the hemicycle", async () => {
  const html = await toolPage();
  const search = html.indexOf('id="searchInput"');
  const tabs = html.indexOf('id="analysisTabs"');
  const chamber = html.indexOf('id="chamberSvg"');
  assert.ok(search > 0 && tabs > 0 && chamber > 0);
  assert.ok(search < tabs, "the search comes before the tabs");
  assert.ok(tabs < chamber, "the tabs come before the hemicycle");
});

test("the filters sit in one collapsible panel that works without JavaScript", async () => {
  const html = await toolPage();
  const panel = html.match(/<details class="filters" id="filtersPanel">[\s\S]*?<\/details>/)?.[0];
  assert.ok(panel, "the page has the filters panel");
  assert.match(panel, /<summary[^>]*>[\s\S]*Filtrer[\s\S]*?<\/summary>/);
  for (const id of ["partyFilter", "themeSearch", "seatSizeGroup", "showOthers", "periodSelect", "periodFrom", "periodTo"]) {
    assert.match(panel, new RegExp(`id="${id}"`), id);
  }
  assert.match(panel, /data-audience-mode="citizen"/);
  assert.match(panel, /Inclure le gouvernement et les autres intervenant·es/);
  assert.doesNotMatch(html, /Afficher le gouvernement et les autres intervenants/);
  assert.match(html, /Chercher un·e député·e/);
});

test("the analysis tabs are a tablist that drives one tab panel", async () => {
  const html = await toolPage();
  const list = html.match(/<div class="tabs" id="analysisTabs" role="tablist"[^>]*>([\s\S]*?)<\/div>/)?.[1];
  assert.ok(list, "the tabs are a tablist");
  const tabs = list.match(/<button[^>]*>/g) || [];
  assert.equal(tabs.length, 8);
  for (const tab of tabs) {
    assert.match(tab, /role="tab"/, tab);
    assert.match(tab, /aria-controls="analysisContent"/, tab);
    assert.match(tab, /id="tab-[a-z]+"/, tab);
    assert.match(tab, /aria-selected="(true|false)"/, tab);
  }
  assert.match(html, /<div id="analysisContent" role="tabpanel" aria-labelledby="tab-themes" tabindex="0">/);

  // Arrow keys, Home and End move between the tabs (WAI-ARIA tabs pattern).
  const app = readFileSync(path.join(DASHBOARD, "app.js"), "utf8");
  const keys = app.match(/const TAB_KEYS = \{[^}]*\}/)?.[0] || "";
  for (const key of ["ArrowRight", "ArrowLeft", "Home", "End"]) {
    assert.match(keys, new RegExp(`\\b${key}\\b`), key);
  }
});

test("the tool's vote cards, text cards and deputy detail lead to their fiches", () => {
  const app = readFileSync(path.join(DASHBOARD, "app.js"), "utf8");
  const voteCard = app.match(/function voteCard\(vote\) \{[\s\S]*?\n\}/)?.[0] || "";
  // The fiche is a button (the share-button pill), the official link stays a text link.
  assert.match(voteCard, /<a class="share-button fiche-link" href="\/scrutin\/\$\{vote\.number\}">Voir la fiche du scrutin<\/a>/);
  assert.match(voteCard, /<a href="\$\{escapeHtml\(vote\.url\)\}" target="_blank" rel="noopener">Scrutin n° \$\{vote\.number\} ↗<\/a>/);
  const textCard = app.match(/function textCard\(text\) \{[\s\S]*?\n\}/)?.[0] || "";
  assert.match(textCard, /text\.hasPage/, "only a text whose dossier has a page");
  assert.match(textCard, /<a class="share-button fiche-link" href="\/texte\/\$\{encodeURIComponent\(text\.uid\)\}">Voir la fiche du texte<\/a>/);
  assert.match(app, /function deputyFicheLink\(person\) \{/);
  assert.match(app, /href="\$\{deputyFichePath\(person\)\}">Voir la fiche<\/a>/);
  // Choosing a deputy in the tool opens the deputy's page (on the chosen theme, if any).
  assert.match(app, /const base = `\/depute\/\$\{encodeURIComponent\(person\.id\)\}`;/);
  assert.match(app, /\$\{base\}\/theme\/\$\{encodeURIComponent\(themeId\)\}/);
  assert.match(app, /if \(hasDeputyFiche\(person\)\) \{\n    window\.location\.href = deputyFichePath\(person\);/);
  assert.match(app, /<div class="title-actions">\$\{followButton\(person\)\}\$\{deputyFicheLink\(person\)\}/);
  // Shared links keep working.
  assert.match(app, /params\.get\("scrutin"\)/);
  assert.match(app, /params\.get\("depute"\)/);
});
