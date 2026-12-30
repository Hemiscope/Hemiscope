import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { copyFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { siteFooter, siteHeader, sitePageOf } from "../src/site-chrome.ts";
import { analyticsFixturePath, ORIGIN, startTestApp } from "./helpers.ts";

const DASHBOARD = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dashboard");

// Public page -> the link the header (or footer) marks as the current page.
const PAGES: Record<string, string> = {
  "/": 'href="/"',
  "/hemicycle": 'href="/hemicycle?onglet=depute"',
  "/hemicycle?onglet=votes": 'href="/hemicycle?onglet=votes"',
  "/agenda": 'href="/agenda"',
  "/methode": 'href="/methode"',
  "/a-propos": 'href="/a-propos"',
  "/conditions": 'href="/conditions"',
  "/mentions-legales": 'href="/mentions-legales"',
};

const NAV_LINKS = [
  ["/hemicycle?onglet=depute", "Député·es"],
  ["/hemicycle?onglet=votes", "Votes"],
  ["/agenda", "Agenda"],
  ["/methode", "Méthode"],
  ["/a-propos", "À propos"],
];

function mainNav(html: string): string {
  const nav = html.match(/<nav class="site-nav"[^>]*>[\s\S]*?<\/nav>/)?.[0];
  assert.ok(nav, "the page has the site navigation");
  return nav;
}

function count(html: string, pattern: RegExp): number {
  return (html.match(pattern) || []).length;
}

test("every public page gets the same header and footer from the server", async () => {
  const { request } = await startTestApp();
  const navs = new Set<string>();
  for (const [url, current] of Object.entries(PAGES)) {
    const response = await request(url);
    assert.equal(response.status, 200, url);
    const html = await response.text();
    assert.doesNotMatch(html, /<!-- site-(header|footer) -->/, url);
    assert.equal(count(html, /<header class="site-top[" ]/g), 1, url);
    assert.equal(count(html, /<footer class="site-foot[" ]/g), 1, url);

    const nav = mainNav(html);
    for (const [href, label] of NAV_LINKS) {
      assert.match(nav, new RegExp(`<a href="${href.replace(/[?]/g, "\\?")}"[^>]*>${label}</a>`), `${url} ${label}`);
    }
    navs.add(nav.replace(/ aria-current="page"/g, ""));

    assert.equal(count(html, /aria-current="page"/g), 1, url);
    assert.match(html, new RegExp(`<a [^>]*${current.replace(/[?]/g, "\\?")}[^>]*aria-current="page"`), url);

    assert.match(html, /<a class="skip-link" href="#contenu">Aller au contenu<\/a>/, url);
    assert.equal(count(html, /id="contenu"/g), 1, url);
    assert.match(html, /aria-controls="siteNav" aria-expanded="false"/, url);
    assert.match(html, /<script src="\/site-menu\.js\?v=[\w-]+"><\/script>/, url);
    assert.match(html, /src="\/assets\/hemiscope-logo-glace\.svg"/, url);

    assert.match(html, /Source des données : [^<]*Assemblée nationale/, url);
    assert.match(html, /Le compte rendu officiel fait foi\./, url);
    assert.match(html, /href="https:\/\/github\.com\/Hemiscope\/Hemiscope"/, url);
  }
  assert.equal(navs.size, 1, "the navigation is the same on every page");
});

test("the header never links to a page that does not exist", async () => {
  const { request } = await startTestApp();
  const nav = mainNav(await (await request("/methode")).text());
  for (const href of nav.match(/href="[^"]+"/g) || []) {
    const url = href.slice(6, -1);
    assert.equal((await request(url)).status, 200, url);
  }
  assert.doesNotMatch(nav, /Textes de loi|Thématiques/);
});

test("the photo credits appear where the photos are shown", async () => {
  const { request } = await startTestApp();
  const home = await (await request("/")).text();
  assert.match(home, /palais-bourbon-face\.webp/);
  assert.match(home, /hemicycle-deputes\.webp/);
  const credits = home.match(/<p class="site-foot-credits">[\s\S]*?<\/p>/)?.[0] || "";
  assert.match(credits, /détourées et mises en couleur/);
  assert.match(credits, /Palais Bourbon, ZeusUpsistos/);
  assert.match(credits, /CC BY-SA 4\.0/);
  assert.match(credits, /commons\.wikimedia\.org\/wiki\/Special:Redirect\/page\/141130271/);
  assert.match(credits, /Ministère de l’Enseignement supérieur et de la Recherche/);
  assert.match(credits, /CC BY-SA 2\.0/);
  assert.match(credits, /flickr\.com\/photos\/ministere-enseignementsup-recherche/);
  assert.doesNotMatch(credits, /Richard Ying|CC BY-SA 3\.0/, "the old hemicycle photo is gone");
  assert.equal((await request("/assets/hemicycle.jpg")).status, 404);
  assert.equal((await request("/assets/palais-bourbon.jpg")).status, 404);
});

test("the dashboard keeps its sign-in, account and quota controls", async () => {
  const { request } = await startTestApp();
  for (const url of ["/hemicycle", "/?depute=x&suivre=y"]) {
    const html = await (await request(url)).text();
    for (const id of ["signInButton", "accountButton", "quotaChip", "summaryStrip", "periodSelect", "appTitle"]) {
      assert.equal(count(html, new RegExp(`id="${id}"`, "g")), 1, `${url} ${id}`);
    }
    const header = html.match(/<header class="site-top[" ][\s\S]*?<\/header>/)?.[0] || "";
    assert.match(header, /id="signInButton"/, "sign-in sits in the site header");
    assert.match(header, /id="accountButton"/, "the account sits in the site header");
    assert.doesNotMatch(header, /id="quotaChip"/, "the quota no longer crowds the logo row");
  }
  const home = await (await request("/")).text();
  assert.match(home, /<a class="site-signin" href="\/hemicycle\?connexion=1" data-site-account>Se connecter<\/a>/);
});

test("simple server pages get the site header and footer", async () => {
  const { request } = await startTestApp();
  const html = await (await request("/desabonnement")).text();
  assert.match(html, /<header class="site-top[" ]/);
  assert.match(html, /<footer class="site-foot[" ]/);
  assert.match(html, /<a class="skip-link" href="#contenu">/);
  assert.match(html, /id="contenu"/);
  assert.doesNotMatch(html, /Retour à l’hémicycle/);
});

test("public page files hold the header and footer slots, not their own copies", () => {
  for (const page of readdirSync(DASHBOARD).filter((name) => name.endsWith(".html") && name !== "admin.html")) {
    const html = readFileSync(path.join(DASHBOARD, page), "utf8");
    assert.equal(count(html, /<!-- site-header -->/g), 1, page);
    assert.equal(count(html, /<!-- site-footer -->/g), 1, page);
    assert.doesNotMatch(html, /landing-nav|page-logo|page-back|app-footer|page-footer|<footer/, page);
  }
});

test("the menu script is served and cached like the other scripts", async () => {
  const { request } = await startTestApp();
  const response = await request("/site-menu.js");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.match(await response.text(), /aria-expanded/);
});

test("each fiche marks the menu entry it belongs to", async () => {
  const none = new URLSearchParams();
  assert.equal(sitePageOf("scrutin.html", none), "votes");
  assert.equal(sitePageOf("depute.html", none), "deputes");
  // No « Textes » entry in the menu yet: the text page marks none.
  assert.equal(sitePageOf("texte.html", none), "none");
  const { request } = await startTestApp();
  const vote = mainNav(await (await request("/texte/DLR5L17N1/scrutin/101")).text());
  assert.match(vote, /href="\/hemicycle\?onglet=votes" aria-current="page"/);
  const deputy = mainNav(await (await request("/depute/m-alice-0--lfi-nfp")).text());
  assert.match(deputy, /href="\/hemicycle\?onglet=depute" aria-current="page"/);
  const text = mainNav(await (await request("/texte/DLR5L17N1")).text());
  assert.doesNotMatch(text, /aria-current/);
});

test("the header spans the full width on the tool and stays centred on editorial pages", async () => {
  const { request } = await startTestApp();
  const wide = /<header class="site-top site-top--app"/;
  for (const url of ["/hemicycle", "/hemicycle?onglet=votes"]) {
    assert.match(await (await request(url)).text(), wide, url);
  }
  for (const url of ["/", "/agenda", "/methode", "/a-propos", "/conditions"]) {
    const html = await (await request(url)).text();
    assert.match(html, /<header class="site-top"/, url);
    assert.doesNotMatch(html, wide, url);
  }
  // A fiche marks a tool entry as current but is an editorial page.
  assert.doesNotMatch(siteHeader("votes", true), wide);
  assert.doesNotMatch(siteHeader("deputes", true), wide);
});

test("the full-width header shares the tool's side margins", () => {
  const css = readFileSync(path.join(DASHBOARD, "styles.css"), "utf8");
  assert.match(css, /\.site-top--app \.site-top-in[^{]*\{[^}]*width:\s*calc\(100% - 2 \* var\(--app-gutter\)\)/);
  assert.match(css, /\.app-shell\s*\{[^}]*padding:[^;]*var\(--app-gutter\)/);
});

test("the footer follows the header: full width on the tool, centred elsewhere", async () => {
  const { request } = await startTestApp();
  const wide = /<footer class="site-foot site-foot--app"/;
  for (const url of ["/hemicycle", "/hemicycle?onglet=votes"]) {
    assert.match(await (await request(url)).text(), wide, url);
  }
  for (const url of ["/", "/agenda", "/methode", "/a-propos", "/conditions"]) {
    assert.doesNotMatch(await (await request(url)).text(), wide, url);
  }
  assert.doesNotMatch(siteFooter("votes", true), wide);
  const css = readFileSync(path.join(DASHBOARD, "styles.css"), "utf8");
  assert.match(css, /\.site-foot--app \.site-foot-in[^{]*\{[^}]*width:\s*calc\(100% - 2 \* var\(--app-gutter\)\)/);
});

test("the footer grid keeps four columns, the last one free for now", () => {
  const css = readFileSync(path.join(DASHBOARD, "styles.css"), "utf8");
  assert.match(css, /\.site-foot-grid\s*\{[^}]*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/);
});

test("the Budget link is in the menu only when the data holds missions", async () => {
  const withBudget = mainNav(await (await (await startTestApp()).request("/methode")).text());
  assert.match(withBudget, /<a href="\/budget"[^>]*data-nav="budget">Budget<\/a>/);
  assert.equal((await (await startTestApp()).request("/budget")).status, 200);

  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-nobudget-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.exec("DELETE FROM missions; DELETE FROM public_spending");
  db.close();
  const { request } = await startTestApp({ analyticsPath: copy });
  for (const url of ["/", "/methode", "/hemicycle"]) {
    assert.doesNotMatch(mainNav(await (await request(url)).text()), /Budget/, url);
  }
  // Missions but no budget shares (no credits file yet): /budget is a 404, so no link to it either.
  const noShares = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-noshares-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), noShares);
  const sharesDb = new DatabaseSync(noShares);
  sharesDb.exec("DELETE FROM mission_credits; DELETE FROM public_spending");
  sharesDb.close();
  const withoutShares = await startTestApp({ analyticsPath: noShares });
  assert.equal((await withoutShares.request("/budget")).status, 404);
  for (const url of ["/", "/methode"]) {
    assert.doesNotMatch(mainNav(await (await withoutShares.request(url)).text()), /Budget/, url);
  }
  const llms = await (await withoutShares.request("/llms.txt")).text();
  assert.ok(!llms.includes(`${ORIGIN}/budget)`), "llms.txt does not list /budget without shares");
  // Pure header function: no link unless asked.
  assert.doesNotMatch(siteHeader("methode"), /href="\/budget"/);
  assert.match(siteHeader("budget", false, true), /<a href="\/budget" aria-current="page" data-nav="budget">Budget<\/a>/);
});

// HEM-144: outside the tool, the header link is static (the pages are cached)
// and site-menu.js turns it into the account once it knows the reader.
const ACCOUNT_PAGES = ["/", "/depute/m-alice-0--lfi-nfp", "/texte/DLR5L17N1", "/methode", "/agenda", "/a-propos", "/conditions", "/mentions-legales"];

test("outside the tool, the header link carries the hook the account script looks for", async () => {
  const { request } = await startTestApp();
  for (const url of ACCOUNT_PAGES) {
    const header = (await (await request(url)).text()).match(/<header class="site-top[" ][\s\S]*?<\/header>/)?.[0] || "";
    assert.match(header, /<a class="site-signin" href="\/hemicycle\?connexion=1" data-site-account>Se connecter<\/a>/, url);
  }
  // The tool keeps its own buttons, driven by quota-gate.js.
  assert.doesNotMatch(await (await request("/hemicycle")).text(), /data-site-account/);
});

test("the header is the same for a signed-in reader and a visitor", async () => {
  const app = await startTestApp();
  const reader = app.client();
  await reader.signIn("lectrice@example.org");
  assert.equal((await (await reader.request("/api/newsletter")).json()).email, "lectrice@example.org");
  for (const url of ACCOUNT_PAGES) {
    const header = (html: string) => html.match(/<header class="site-top[" ][\s\S]*?<\/header>/)?.[0] || "";
    const signedIn = await (await reader.request(url)).text();
    const visitor = await (await app.request(url)).text();
    assert.equal(header(signedIn), header(visitor), url);
    assert.doesNotMatch(signedIn, /lectrice@example\.org/, url);
  }
});

type FakeLink = { className: string; textContent: string; href: string; title: string; attrs: Record<string, string>; setAttribute: (name: string, value: string) => void };

// site-menu.js runs against a minimal stand-in for the DOM.
async function headerFor(options: { reply?: { status: number; body?: unknown }; fails?: boolean; lettre?: unknown }) {
  const link: FakeLink = {
    className: "site-signin",
    textContent: "Se connecter",
    href: "/hemicycle?connexion=1",
    title: "",
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; },
  };
  const calls: string[] = [];
  let ready: () => void = () => {};
  const loaded = new Promise<void>((resolve) => { ready = resolve; });
  const context = {
    window: options.lettre ? { HemiscopeLettre: options.lettre } : {},
    document: {
      documentElement: { classList: { add() {} } },
      addEventListener: (_name: string, listener: () => void) => { listener(); ready(); },
      querySelector: (selector: string) => (selector === "[data-site-account]" ? link : null),
      getElementById: () => null,
    },
    fetch: async (url: string, init: { credentials?: string }) => {
      calls.push(`${url} ${init?.credentials}`);
      if (options.fails) throw new Error("offline");
      const reply = options.reply || { status: 500 };
      return { status: reply.status, ok: reply.status < 300, json: async () => reply.body };
    },
  };
  vm.runInNewContext(readFileSync(path.join(DASHBOARD, "site-menu.js"), "utf8"), context);
  await loaded;
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  return { link, calls };
}

test("a signed-in reader sees their address and a link to « Votre compte »; anyone else « Se connecter »", async () => {
  const signedIn = await headerFor({ reply: { status: 200, body: { subscribed: false, email: "lectrice@example.org" } } });
  assert.equal(signedIn.link.textContent, "lectrice@example.org");
  assert.equal(signedIn.link.href, "/hemicycle?compte=1");
  assert.equal(signedIn.link.className, "site-account");
  assert.equal(signedIn.link.title, "Votre compte : lectrice@example.org");
  assert.deepEqual(signedIn.calls, ["/api/newsletter same-origin"]);

  for (const options of [{ reply: { status: 401, body: { error: "not_signed_in" } } }, { reply: { status: 500 } }, { fails: true }]) {
    const { link } = await headerFor(options);
    assert.deepEqual([link.textContent, link.href, link.className], ["Se connecter", "/hemicycle?connexion=1", "site-signin"], JSON.stringify(options));
  }
});

test("with the newsletter block on the page, the header reuses its call", async () => {
  const lettre = { session: () => Promise.resolve({ signedIn: true, subscribed: true, email: "lectrice@example.org" }) };
  const { link, calls } = await headerFor({ lettre });
  assert.equal(link.textContent, "lectrice@example.org");
  assert.deepEqual(calls, [], "no second request");
  const anonymous = await headerFor({ lettre: { session: () => Promise.resolve({ signedIn: false, subscribed: false, email: "" }) } });
  assert.equal(anonymous.link.textContent, "Se connecter");
  assert.deepEqual(anonymous.calls, []);
});

test("/hemicycle?compte=1 opens « Votre compte », or the sign-in for a visitor", () => {
  const script = readFileSync(path.join(DASHBOARD, "quota-gate.js"), "utf8");
  const handler = script.slice(script.indexOf("async function readAccountRequest"), script.indexOf("function readVerificationResult"));
  assert.match(handler, /params\.has\("compte"\)/);
  assert.match(handler, /params\.delete\("compte"\)/);
  assert.match(handler, /openAccount\(\)/);
  assert.match(handler, /showSignIn\(\)/);
  assert.match(script, /readAccountRequest\(\);/);
});
