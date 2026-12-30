import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { NEWSLETTER_CONSENT_TEXT } from "../src/newsletter.ts";
import { newsletterBlock, withNewsletter } from "../src/newsletter-block.ts";
import { startTestApp } from "./helpers.ts";

const ALICE = "m-alice-0--lfi-nfp";

function blocks(html: string): string[] {
  return [...html.matchAll(/data-newsletter="([a-z]+)"/g)].map((match) => match[1]);
}

test("the block shows the consent text and the « M'abonner » button, and nothing about the visitor", () => {
  const html = newsletterBlock("accueil", "");
  assert.ok(html.includes(NEWSLETTER_CONSENT_TEXT));
  assert.match(html, />M’abonner</);
  assert.match(html, /data-feature="lettre"/);
  assert.match(html, /href="\/conditions#lettre"/);
  assert.doesNotMatch(html, /<dialog|checked/, "no window over the page, nothing ticked in advance");
  assert.doesNotMatch(html, /data-turnstile-sitekey/);
  assert.match(newsletterBlock("fiche", "site-key"), /data-turnstile-sitekey="site-key"/);
  assert.match(newsletterBlock("compte", ""), /<h3/, "a heading level that fits the account box");
});

test("slots name their source; an unknown one is left alone", () => {
  const html = withNewsletter("<p>a</p><!-- lettre:fiche --><!-- lettre:depute -->", "");
  assert.deepEqual(blocks(html), ["fiche"]);
  assert.ok(html.includes("<!-- lettre:depute -->"));
});

test("the home page, the fiches, the theme view and « Votre compte » offer the newsletter", async () => {
  const { request } = await startTestApp();
  assert.deepEqual(blocks(await (await request("/")).text()), ["accueil"]);
  assert.deepEqual(blocks(await (await request(`/depute/${ALICE}`)).text()), ["fiche"]);
  assert.deepEqual(blocks(await (await request("/texte/DLR5L17N1")).text()), ["fiche"]);
  const vote = await request("/scrutin/1");
  const votePage = vote.status === 301 ? await request(vote.headers.get("location") || "") : vote;
  assert.deepEqual(blocks(await votePage.text()), ["fiche"]);
  const tool = await (await request("/hemicycle")).text();
  assert.deepEqual(blocks(tool).sort(), ["compte", "theme"]);
  assert.match(tool, /<template id="newsletterTheme">/);
  assert.deepEqual(blocks(await (await request("/conditions")).text()), ["compte"]);
  for (const page of ["/", "/hemicycle", "/conditions", `/depute/${ALICE}`]) {
    assert.match(await (await request(page)).text(), /<script src="\/newsletter\.js\?v=[^"]+" defer><\/script>/, page);
  }
});

test("the terms no longer promise « no newsletter » and explain the newsletter", async () => {
  const { request } = await startTestApp();
  const terms = await (await request("/conditions")).text();
  assert.doesNotMatch(terms, /ni lettre d’information|Aucune lettre d’information/);
  assert.match(terms, /<li><a href="#lettre">La lettre d’Hemiscope<\/a><\/li>/);
  const section = terms.match(/<section class="page-card" id="lettre">[\s\S]*?<\/section>/)?.[0] || "";
  assert.match(section, /<h2>4\. La lettre d’Hemiscope<\/h2>/);
  assert.match(section, /aucun pixel\s+de suivi, aucun lien personnalisé/);
  assert.match(section, /du 21 février au 2 mai 2027/);
  assert.match(terms, /La lettre d’information repose sur votre consentement \(article 6\.1\.a\)/);
  assert.match(terms, /3 ans après le désabonnement, sous forme d’empreinte chiffrée/);
  assert.match(terms, /Mis à jour le <time datetime="\d{4}-\d{2}-\d{2}">/);
});

// D-064: a box of its own, unticked, never needed to follow, in the « Suivre »
// window of a deputy (the address form) and the « S'abonner » window of a theme.
test("the follow windows carry a separate, unticked newsletter box", async () => {
  const { request } = await startTestApp();
  const tool = await (await request("/hemicycle")).text();
  for (const [dialog, id] of [["accessGate", "gateNewsletter"], ["themeFollowDialog", "themeFollowNewsletter"]]) {
    const html = tool.match(new RegExp(`<dialog id="${dialog}"[\\s\\S]*?</dialog>`))?.[0] || "";
    const box = html.match(new RegExp(`<label[^>]*data-newsletter-box[^>]*>[\\s\\S]*?</label>`))?.[0] || "";
    assert.ok(box, `${dialog}: the box`);
    assert.match(box, new RegExp(`<input type="checkbox" id="${id}"`), dialog);
    assert.doesNotMatch(box, /checked|required/, `${dialog}: unticked and optional`);
    assert.ok(box.includes(NEWSLETTER_CONSENT_TEXT), `${dialog}: the consent text, word for word`);
    assert.match(box, /\shidden[\s>]/, `${dialog}: hidden until the script knows it is worth showing`);
  }
  // In the theme window, the article 9 consent keeps its own wording, apart.
  const theme = tool.match(/<dialog id="themeFollowDialog"[\s\S]*?<\/dialog>/)?.[0] || "";
  assert.ok(theme.indexOf("article 9 du RGPD") < theme.indexOf("data-newsletter-box"));
  assert.doesNotMatch(theme.match(/<label[^>]*data-newsletter-box[\s\S]*?<\/label>/)?.[0] || "", /article 9|thème/);
});

test("the box subscribes with the source « suivi » only, never the deputy or the theme", () => {
  const script = readFileSync(new URL("../../dashboard/newsletter.js", import.meta.url), "utf8");
  assert.match(script, /source: "suivi"/);
  assert.doesNotMatch(script.slice(script.indexOf("function followBox")), /politicianId|themeId|theme:/);
});

test("every script a page loads is served, newsletter.js included", async () => {
  const { request } = await startTestApp();
  for (const path of ["/", `/depute/${ALICE}`, "/texte/DLR5L17N1", "/hemicycle", "/conditions"]) {
    const html = await (await request(path)).text();
    for (const [, src] of html.matchAll(/<script src="(\/[^"?]+)/g)) {
      const response = await request(src);
      assert.equal(response.status, 200, `${src} (loaded by ${path})`);
      assert.match(response.headers.get("content-type") ?? "", /javascript/);
    }
  }
});

// Polo, 29 December 2026: a centred banner, as wide as the page's content,
// with an image. The account box keeps its compact block, without an image.
test("outside « Votre compte », the block is a banner with a brand image", async () => {
  for (const source of ["accueil", "fiche", "theme"] as const) {
    const html = newsletterBlock(source, "");
    assert.match(html, /class="newsletter newsletter--banner"/, source);
    assert.match(html, /<img class="newsletter-art[^"]*" src="\/assets\/[a-z-]+\.(webp|svg)"[^>]* alt=""/, `${source}: a decorative image`);
  }
  assert.doesNotMatch(newsletterBlock("compte", ""), /newsletter--banner|<img/);
  const { request } = await startTestApp();
  for (const [, src] of newsletterBlock("accueil", "").matchAll(/<img[^>]* src="([^"]+)"/g)) {
    assert.equal((await request(src)).status, 200, src);
  }
  // On a fiche, the banner sits in the same column as the sections above it.
  const fiche = await (await request("/texte/DLR5L17N1")).text();
  assert.match(fiche, /<div class="wrap newsletter-wrap">\s*<section class="newsletter newsletter--banner"/);
});

// HEM-141: a signed-in reader sees which address gets the newsletter, under
// the button. newsletter.js runs here against a minimal stand-in for the DOM.
type FakeNode = {
  hidden: boolean;
  disabled: boolean;
  textContent: string;
  value: string;
  dataset: Record<string, string>;
  classList: { toggle: () => void };
  addEventListener: () => void;
  focus: () => void;
};

function fakeNode(hidden = false): FakeNode {
  return { hidden, disabled: false, textContent: "", value: "", dataset: {}, classList: { toggle() {} }, addEventListener() {}, focus() {} };
}

async function renderedFor(reply: { status: number; body?: unknown }) {
  const nodes: Record<string, FakeNode> = {
    form: fakeNode(),
    "[data-newsletter-email]": fakeNode(true),
    "[data-newsletter-email] input": fakeNode(),
    'input[name="website"]': fakeNode(),
    "[data-newsletter-submit]": fakeNode(),
    "[data-newsletter-status]": fakeNode(true),
    ".newsletter-consent": fakeNode(),
    "[data-newsletter-turnstile]": fakeNode(true),
    "[data-newsletter-address]": fakeNode(true),
  };
  const block = {
    dataset: {} as Record<string, string>,
    isConnected: true,
    matches: (selector: string) => selector === "[data-newsletter]",
    querySelector: (selector: string) => nodes[selector] || null,
    getAttribute: (name: string) => (name === "data-newsletter" ? "accueil" : null),
  };
  const window: { HemiscopeLettre?: { refresh: () => Promise<unknown> } } = {};
  const context = {
    window,
    document: { readyState: "complete", querySelectorAll: () => [block] },
    fetch: async () => ({ status: reply.status, ok: reply.status < 300, json: async () => reply.body }),
  };
  vm.runInNewContext(readFileSync(new URL("../../dashboard/newsletter.js", import.meta.url), "utf8"), context);
  await window.HemiscopeLettre?.refresh();
  const address = nodes["[data-newsletter-address]"];
  return {
    button: nodes["[data-newsletter-submit]"].textContent,
    emailField: !nodes["[data-newsletter-email]"].hidden,
    address: address.hidden ? "" : address.textContent,
  };
}

test("the block says which address gets the newsletter, to a signed-in reader only", async () => {
  assert.match(newsletterBlock("accueil", ""), /<p class="newsletter-address" data-newsletter-address hidden><\/p>/);
  assert.match(newsletterBlock("compte", ""), /data-newsletter-address hidden/);

  const signedIn = await renderedFor({ status: 200, body: { subscribed: false, email: "lectrice@example.org" } });
  assert.deepEqual(signedIn, {
    button: "M’abonner",
    emailField: false,
    address: "Vous êtes connecté·e avec lectrice@example.org. La lettre sera envoyée à cette adresse.",
  });

  const subscribed = await renderedFor({ status: 200, body: { subscribed: true, email: "lectrice@example.org" } });
  assert.deepEqual(subscribed, { button: "Me désabonner", emailField: false, address: "La lettre sera envoyée à lectrice@example.org." });

  const anonymous = await renderedFor({ status: 401, body: { error: "not_signed_in" } });
  assert.deepEqual(anonymous, { button: "M’abonner", emailField: true, address: "" });
});

// Polo, 30 December 2026 (HEM-141): the moon slid under the bubble and over
// the title. The banner keeps the bubble and the symbol only.
test("the banner has no moon, in the markup or in the stylesheet", () => {
  for (const source of ["accueil", "fiche", "theme"] as const) {
    const html = newsletterBlock(source, "");
    assert.doesNotMatch(html, /lune\.webp|newsletter-art--moon/, source);
    assert.match(html, /newsletter-art--bubble/, source);
    assert.match(html, /newsletter-art--symbol/, source);
  }
  const css = readFileSync(new URL("../../dashboard/styles.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /newsletter-art--moon/);
});

// HEM-144: the header reuses the block's answer instead of asking again.
test("the header can reuse the block's answer, and only when a block asked", async () => {
  const run = (withBlock: boolean) => {
    let calls = 0;
    const window: { HemiscopeLettre?: { session: () => Promise<unknown> | null } } = {};
    const block = {
      dataset: {} as Record<string, string>,
      isConnected: true,
      matches: () => true,
      querySelector: () => null,
      getAttribute: () => "accueil",
    };
    vm.runInNewContext(readFileSync(new URL("../../dashboard/newsletter.js", import.meta.url), "utf8"), {
      window,
      document: { readyState: "complete", querySelectorAll: () => (withBlock ? [block] : []) },
      fetch: async () => {
        calls += 1;
        return { status: 200, ok: true, json: async () => ({ subscribed: false, email: "lectrice@example.org" }) };
      },
    });
    return { session: window.HemiscopeLettre?.session(), calls: () => calls };
  };
  const none = run(false);
  assert.equal(none.session, null, "no block: the header asks by itself");
  const page = run(true);
  assert.deepEqual(JSON.parse(JSON.stringify(await page.session)), { signedIn: true, subscribed: false, email: "lectrice@example.org" });
  assert.equal(page.calls(), 1);
});
