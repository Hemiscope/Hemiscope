import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openAnalytics } from "../src/analytics.ts";
import { loadDashboardData } from "../src/data.ts";
import { markdownText, voteMarkdown } from "../src/fiche-markdown.ts";
import { analyticsFixturePath, ORIGIN, startTestApp } from "./helpers.ts";

const BUNDLE = loadDashboardData(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "dashboard-data.json"));

// One of each kind of fiche, with and without their optional sections.
const FICHES = [
  "/texte/DLR5L17N1/scrutin/101",
  "/scrutin/102",
  "/scrutin/103",
  "/texte/DLR5L17N1",
  "/texte/DLR5L17N2",
  "/texte/DLR5L17N3",
  "/texte/DLR5L17N10",
  "/depute/m-alice-0--lfi-nfp",
  "/depute/m-bob--rn",
  "/depute/m-bob--rn/theme/securite",
  "/depute/m-alice-0--lfi-nfp/theme/fin-de-vie",
];

function decodeHtml(text: string): string {
  return text
    .replaceAll("&nbsp;", " ")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function normalise(text: string): string {
  return text.replace(/[\s ]+/g, " ").trim();
}

function mainOf(html: string): string {
  return (html.match(/<main[\s\S]*?<\/main>/) || [""])[0];
}

function htmlHeadings(html: string, level: number): string[] {
  const pattern = new RegExp(`<h${level}[^>]*>([\\s\\S]*?)<\\/h${level}>`, "g");
  // The newsletter block is not part of the fiche, and is not in its Markdown.
  const main = mainOf(html).replace(/<section class="newsletter[^"]*"[\s\S]*?<\/section>/g, "");
  return [...main.matchAll(pattern)].map((match) => normalise(decodeHtml(match[1].replace(/<[^>]+>/g, ""))));
}

function unescapeMarkdown(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

function markdownHeadings(markdown: string, level: number): string[] {
  const prefix = `${"#".repeat(level)} `;
  return markdown.split("\n").filter((line) => line.startsWith(prefix)).map((line) => normalise(unescapeMarkdown(line.slice(prefix.length))));
}

// Absolute links of the fiche: official sources, and the site's own fiches made absolute.
function htmlLinks(html: string): string[] {
  const links = new Set<string>();
  for (const match of mainOf(html).matchAll(/href="([^"]+)"/g)) {
    const href = decodeHtml(match[1]);
    if (/^https?:\/\//.test(href)) links.add(href);
    else if (/^\/(?:scrutin|texte|depute)\//.test(href)) links.add(`${ORIGIN}${href}`);
  }
  return [...links];
}

async function both(fiche: string) {
  const { request } = await startTestApp();
  const html = await (await request(fiche)).text();
  const response = await request(`${fiche}.md`);
  return { html, response, markdown: await response.text() };
}

test("the markdown fiche has the same sections and sources as the HTML", async () => {
  for (const fiche of FICHES) {
    const { html, response, markdown } = await both(fiche);
    assert.equal(response.status, 200, fiche);
    assert.deepEqual(markdownHeadings(markdown, 1), htmlHeadings(html, 1), `${fiche}: h1`);
    assert.deepEqual(markdownHeadings(markdown, 2), htmlHeadings(html, 2), `${fiche}: h2`);
    const links = htmlLinks(html);
    assert.ok(links.length > 0, `${fiche}: links`);
    for (const link of links) {
      assert.ok(markdown.includes(`(${link.replaceAll("(", "%28").replaceAll(")", "%29").replaceAll(" ", "%20")})`), `${fiche}: ${link}`);
    }
    // Links are absolute: no Markdown link to a bare path.
    assert.doesNotMatch(markdown, /\]\(\//, fiche);
    // Same page, so the same canonical address.
    assert.ok(markdown.includes(`${ORIGIN}${fiche}`), fiche);
  }
});

test("the markdown fiche carries the AI notice word for word, never a model", async () => {
  const { html, markdown } = await both("/texte/DLR5L17N2");
  const date = (html.match(/Généré le ([^.<]+)\./) || ["", ""])[1];
  assert.ok(date, "HTML notice date");
  assert.ok(
    markdown.includes(`Écrit par une IA à partir des débats, non relu. Chaque phrase cite sa source. Généré le ${date}. [Notre méthode](${ORIGIN}/methode)`),
    markdown,
  );
  assert.match(markdown, /Citations choisies par une IA dans le compte rendu, non relues\./);
  assert.doesNotMatch(markdown, /deepseek|mistral|openrouter|gpt|claude|llama/i);
  // Without a visible description, no AI-written section.
  const { request } = await startTestApp({ showUnreviewedTexts: false });
  const hidden = await (await request("/texte/DLR5L17N2.md")).text();
  assert.doesNotMatch(hidden, /Écrit par une IA|Citations choisies|Ce que prévoit le texte/);
});

test("the markdown fiche is noindex", async () => {
  const { request } = await startTestApp();
  for (const fiche of FICHES) {
    const response = await request(`${fiche}.md`);
    assert.equal(response.status, 200, fiche);
    assert.equal(response.headers.get("content-type"), "text/markdown; charset=utf-8", fiche);
    assert.equal(response.headers.get("x-robots-tag"), "noindex", fiche);
    assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), "max-age=86400", fiche);
  }
  for (const url of [
    "/scrutin/0.md", "/scrutin/9999999.md", "/scrutin/999999.md", "/scrutin/abc.md",
    "/texte/DLINCONNU.md", "/texte/%3Cscript%3E.md", "/texte/dlr5l17n1.md",
    "/depute/inconnu.md", "/depute/mme-carla--gouv.md", "/depute/%3Cscript%3E.md", "/depute/ab.md",
  ]) {
    const response = await request(url);
    assert.equal(response.status, 404, url);
    const body = await response.text();
    assert.doesNotMatch(body, /<script>|INCONNU|inconnu|carla|abc/i, url);
    assert.equal(response.headers.get("Cloudflare-CDN-Cache-Control"), null, url);
  }
});

test("the HTML fiche links its markdown alternate", async () => {
  const { request } = await startTestApp();
  for (const fiche of FICHES) {
    const html = await (await request(fiche)).text();
    assert.match(html, new RegExp(`<link rel="alternate" type="text/markdown" href="${ORIGIN}${fiche}\\.md" />`), fiche);
  }
  // A missing fiche has no variant to point to.
  const missing = await (await request("/scrutin/9999")).text();
  assert.doesNotMatch(missing, /text\/markdown/);
});

// Scrutin 104: no RN member voted, LFI_NFP split 6 for, 6 against.
test("the markdown fiche tells a group with no voter from a split group", () => {
  const analytics = openAnalytics(analyticsFixturePath());
  const page = analytics?.votePage(104, BUNDLE.partyOrder || []);
  assert.ok(page);
  const markdown = voteMarkdown(page, { baseURL: ORIGIN, bundle: BUNDLE });
  assert.match(markdown, /^\| [^|]*Rassemblement national[^|]* \| Aucun vote \|/m);
  assert.match(markdown, /^\| [^|]*France insoumise[^|]* \| Partagé \|/m);
});

test("data cannot break the markdown structure", () => {
  assert.equal(markdownText("# Titre | avec [lien](x) et *gras*"), "\\# Titre \\| avec \\[lien\\](x) et \\*gras\\*");
  assert.equal(markdownText("- pas une liste\nni deux lignes"), "\\- pas une liste ni deux lignes");
  const analytics = openAnalytics(analyticsFixturePath());
  assert.ok(analytics);
  const page = analytics.votePage(101, BUNDLE.partyOrder || []);
  assert.ok(page?.dossier);
  const hostile = { ...page, dossier: { ...page.dossier, title: "# Faux titre | colonne [lien](javascript:x)\n## Fausse section" } };
  const markdown = voteMarkdown(hostile, { baseURL: ORIGIN, bundle: BUNDLE });
  assert.equal(markdown.split("\n").filter((line) => line.startsWith("# ")).length, 1);
  assert.doesNotMatch(markdown, /^## Fausse section/m);
  assert.doesNotMatch(markdown, /(?<!\\)\[lien(?<!\\)\]/);
  // Every table row keeps its column count.
  for (const table of markdown.split("\n\n").filter((block) => block.startsWith("|"))) {
    const widths = table.split("\n").map((row) => row.replace(/\\\|/g, "").split("|").length);
    assert.ok(widths.every((width) => width === widths[0]), table);
  }
});

test("the markdown vote page says what the amendment changes, with its author's group", () => {
  const analytics = openAnalytics(analyticsFixturePath());
  const page = analytics?.votePage(104, BUNDLE.partyOrder || []);
  assert.ok(page?.amendment);
  const markdown = voteMarkdown(page, { baseURL: ORIGIN, bundle: BUNDLE });
  const section = markdown.slice(markdown.indexOf("## Ce que proposait"));
  assert.match(section, /Amendement n° 7 de Mme Alice \(LFI-NFP\), article 2/);
  assert.ok(section.indexOf("Selon son auteur") < section.indexOf("Modification proposée :"));
  assert.match(section, /^> À l'alinéa 2, après le mot/m);
  assert.match(section, /^> En conséquence, compléter l'alinéa 3\.$/m);
  const cut = voteMarkdown({ ...page, amendment: { ...page.amendment, dispositif: "Rédiger ainsi l'article :\n« Le début…" } }, { baseURL: ORIGIN, bundle: BUNDLE });
  assert.match(cut, /La suite est sur le site de l'Assemblée/);
  const budget = voteMarkdown({ ...page, amendment: { ...page.amendment, dispositif: "", moves: [{ programme: "Paysages, eau et biodiversité", cp: -300_000 }, { programme: "Prévention des risques", cp: 500_000 }] } }, { baseURL: ORIGIN, bundle: BUNDLE });
  assert.match(budget, /Crédits déplacés, en crédits de paiement :/);
  assert.match(budget, /^- Pris à Paysages, eau et biodiversité : 300\s000 €$/m);
  assert.match(budget, /^- Donné à Prévention des risques : 500\s000 €$/m);
  assert.doesNotMatch(budget, /Modification proposée/);
});

test("the markdown text page gives each group's position on each vote", async () => {
  const { request } = await startTestApp();
  const markdown = await (await request("/texte/DLR5L17N1.md")).text();
  const votes = markdown.slice(markdown.indexOf("## Les votes sur ce texte"));
  assert.match(votes, /^ {2}Position des groupes : /m);
});
