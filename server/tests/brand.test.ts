import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { edgeMaxAge } from "../src/edge-cache.ts";
import { startTestApp } from "./helpers.ts";

const DASHBOARD = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dashboard");
const PAGES = readdirSync(DASHBOARD).filter((name) => name.endsWith(".html"));

test("every color of the site stylesheets comes from the Hemiscope tokens", () => {
  for (const file of ["styles.css", "fiches.css"]) {
    const css = readFileSync(path.join(DASHBOARD, file), "utf8");
    const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    const rgb = css.match(/rgba?\(/g) || [];
    assert.deepEqual(hex, [], `${file}: hex colors belong in tokens.css`);
    assert.deepEqual(rgb, [], `${file}: rgb() colors belong in tokens.css`);
  }
});

test("budget.css uses only token variables", () => {
  const css = readFileSync(path.join(DASHBOARD, "budget.css"), "utf8");
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) || [], [], "hex colors belong in tokens.css");
  assert.deepEqual(css.match(/rgba?\(|hsla?\(/g) || [], [], "rgb() colors belong in tokens.css");
  // Every colour property reads a variable or a keyword.
  for (const match of css.matchAll(/(?:^|[;{\s])(color|background(?:-color)?|fill|stroke|border(?:-[a-z]+)?-color|outline-color)\s*:\s*([^;}]+)/g)) {
    assert.match(match[2].trim(), /^(?:var\(--|transparent|currentColor|inherit|none)/, `${match[1]}: ${match[2]}`);
  }
  const html = readFileSync(path.join(DASHBOARD, "budget.html"), "utf8");
  assert.match(html, /<link rel="stylesheet" href="\/budget\.css\?v=[\w-]+" \/>/);
});

test("the glace theme can be set explicitly", () => {
  const tokens = readFileSync(path.join(DASHBOARD, "tokens.css"), "utf8");
  assert.match(tokens, /\[data-theme="glace"\]/);
});

test("every page loads the tokens, the Hemiscope logo and favicon", () => {
  for (const page of PAGES) {
    const html = readFileSync(path.join(DASHBOARD, page), "utf8");
    assert.match(html, /<link rel="stylesheet" href="\/tokens\.css\?v=[\w-]+" \/>/, page);
    assert.match(html, /<link rel="icon" href="\/assets\/hemiscope-symbole-nuit\.svg" type="image\/svg\+xml" \/>/, page);
    // Public pages get the logo from the shared header (<!-- site-header -->).
    assert.match(html, /<!-- site-header -->|src="\/assets\/hemiscope-logo-nuit\.svg" alt="Hemiscope"/, page);
  }
});

test("the tokens, fonts and logos are served with their types and cached at the edge", async () => {
  const { request } = await startTestApp();
  {
    const expected: Record<string, string> = {
      "/tokens.css": "text/css; charset=utf-8",
      "/fiches.css": "text/css; charset=utf-8",
      "/assets/manrope.woff2": "font/woff2",
      "/assets/bitcount-single.woff2": "font/woff2",
      "/assets/hemiscope-logo-nuit.svg": "image/svg+xml",
      "/assets/hemiscope-logo-glace.svg": "image/svg+xml",
      "/assets/hemiscope-symbole-nuit.svg": "image/svg+xml",
    };
    for (const [url, type] of Object.entries(expected)) {
      const response = await request(url);
      assert.equal(response.status, 200, url);
      assert.equal(response.headers.get("content-type"), type, url);
      assert.ok(edgeMaxAge(url, new URLSearchParams()) > 0, url);
    }
    assert.equal(edgeMaxAge("/fiches.css", new URLSearchParams()), 86400);
  }
});

test("the former name of the project appears nowhere in the repository", () => {
  const root = path.join(DASHBOARD, "..");
  // Spelled in two parts so that this file does not match itself.
  const former = new RegExp(["poli", "titia"].join(""), "i");
  const files = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  const hits = files.filter((file) => {
    if (/\.(png|jpe?g|webp|woff2?|ttf|gz|sqlite)$/i.test(file)) {
      return false;
    }
    return former.test(file) || former.test(readFileSync(path.join(root, file), "utf8"));
  });
  assert.deepEqual(hits, []);
});

test("the e-mail signature images stay at /signature/img/, readable from any mail client", async () => {
  const { request } = await startTestApp();
  for (const name of ["symbole-72", "symbole-40", "instagram-24", "x-24", "facebook-24"]) {
    const url = `/signature/img/${name}.png`;
    const response = await request(url);
    assert.equal(response.status, 200, url);
    assert.equal(response.headers.get("content-type"), "image/png", url);
    assert.equal(response.headers.get("Cross-Origin-Resource-Policy"), "cross-origin", url);
    assert.ok(edgeMaxAge(url, new URLSearchParams()) > 0, url);
  }
  assert.equal((await request("/signature/img/inconnu.png")).status, 404);
});
