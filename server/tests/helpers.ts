import { copyFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { loadConfig, type AppConfig } from "../src/config.ts";
import { createApp } from "../src/app.ts";
import { ALICES, buildAnalyticsFixture } from "./analytics-fixture.ts";

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const ORIGIN = "http://127.0.0.1:8000";
export const POLITICIANS = ALICES;

let analyticsPath: string | null = null;

export function analyticsFixturePath(): string {
  analyticsPath ||= buildAnalyticsFixture();
  return analyticsPath;
}

export function testConfig(overrides: Partial<AppConfig> = {}, env: Record<string, string> = {}): AppConfig {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "hemiscope-auth-"));
  return {
    ...loadConfig({
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-32-abcdef",
      BETTER_AUTH_URL: ORIGIN,
      TRUST_PROXY: "1",
      FREE_REQUEST_LIMIT: "10",
      DATA_DIR: dataDir,
      DASHBOARD_DIR: path.join(SERVER_DIR, "..", "dashboard"),
      DASHBOARD_DATA_PATH: path.join(SERVER_DIR, "fixtures", "dashboard-data.json"),
      COMMUNES_PATH: path.join(SERVER_DIR, "fixtures", "communes.json"),
      ANALYTICS_DB_PATH: analyticsFixturePath(),
      HOST: "127.0.0.1",
      PORT: "8000",
      ...env,
    }),
    ...overrides,
  };
}

export class CookieJar {
  cookies = new Map<string, string>();

  store(response: Response): void {
    const setCookies =
      typeof response.headers.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : response.headers.get("set-cookie")
          ? [response.headers.get("set-cookie") as string]
          : [];
    for (const raw of setCookies) {
      const pair = raw.split(";", 1)[0];
      const eq = pair.indexOf("=");
      if (eq > 0) {
        const name = pair.slice(0, eq);
        const value = pair.slice(eq + 1);
        if (!value || /max-age=0/i.test(raw)) {
          this.cookies.delete(name);
        } else {
          this.cookies.set(name, value);
        }
      }
    }
  }

  header(): string {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }
}

export async function startTestApp(overrides: Partial<AppConfig> = {}, env: Record<string, string> = {}) {
  const config = testConfig(overrides, env);
  const started = await createApp(config);

  // One browser: its own cookies, headers sent with every request (for
  // instance the address a trusted proxy forwards) and its socket address.
  function client(defaultHeaders: Record<string, string> = {}, socketIp?: string) {
    const env = socketIp ? { incoming: { socket: { remoteAddress: socketIp } } } : undefined;
    const jar = new CookieJar();

    async function request(path: string, init: RequestInit = {}) {
      const headers = new Headers(init.headers);
      for (const [name, value] of Object.entries(defaultHeaders)) {
        if (!headers.has(name)) {
          headers.set(name, value);
        }
      }
      if (!headers.has("cookie") && jar.header()) {
        headers.set("cookie", jar.header());
      }
      const response = await started.app.request(new Request(`${ORIGIN}${path}`, { ...init, headers }), undefined, env);
      jar.store(response);
      return response;
    }

    async function register(email: string, extra: Record<string, unknown> = {}) {
      return request("/api/register", {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ email, ...extra }),
      });
    }

    // Follows the emailed link the way a browser would.
    async function verify(link: string) {
      const url = new URL(link);
      return request(`${url.pathname}${url.search}`, { redirect: "manual" });
    }

    async function signIn(email: string) {
      const payload = await (await register(email)).json();
      if (!payload.devLink) {
        throw new Error(`No magic link for ${email}: ${JSON.stringify(payload)}`);
      }
      const response = await verify(payload.devLink);
      const location = response.headers.get("location") || "";
      if (response.status !== 302 || location.includes("error=")) {
        throw new Error(`Sign-in failed for ${email}: ${response.status} ${location}`);
      }
      return response;
    }

    return { jar, request, register, verify, signIn };
  }

  return { ...started, config, ...client(), client };
}

// Structural checks shared by the server-rendered fiche pages (SEO and AI reading):
// one h1, no skipped heading level, a breadcrumb, dated <time> elements and real
// content in the HTML itself (not behind JavaScript).
export function assertSemantic(html: string): void {
  const fail = (message: string): never => {
    throw new Error(`assertSemantic: ${message}`);
  };
  const h1s = html.match(/<h1[\s>]/g) || [];
  if (h1s.length !== 1) fail(`expected exactly one <h1>, found ${h1s.length}`);
  let previous = 0;
  for (const match of html.matchAll(/<h([1-6])[\s>]/g)) {
    const level = Number(match[1]);
    if (previous && level > previous + 1) fail(`heading level jumps from h${previous} to h${level}`);
    previous = level;
  }
  if (!/<nav[^>]*aria-label="Fil d'Ariane"/.test(html)) fail(`missing <nav aria-label="Fil d'Ariane">`);
  for (const match of html.matchAll(/<time\b[^>]*>/g)) {
    if (!/datetime="\d{4}-\d{2}-\d{2}"/.test(match[0])) fail(`<time> without a valid datetime: ${match[0]}`);
  }
  const main = (html.match(/<main[\s\S]*?<\/main>/) || [html])[0];
  const text = main.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (text.length <= 500) fail(`<main> text is only ${text.length} characters`);
}

/**
 * A copy of the analytics fixture with three speaker rows that must never get a fiche:
 * a silent deputy (valid acteur id, no vote, no speech), the "PA0" placeholder and a
 * row without acteur id (both with a public vote, so only the acteur id keeps them out).
 */
export function phantomDeputiesFixture(): { path: string; ids: { silent: string; pa0: string; noActeur: string } } {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-deputy-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  const insert = db.prepare("INSERT INTO politicians VALUES (?, ?, ?, ?, ?)");
  insert.run(20, "m-silent--lfi-nfp", "M. Silent", "LFI_NFP", "PA20");
  insert.run(21, "plusieurs-deputes--lfi-nfp", "Plusieurs députés", "LFI_NFP", "PA0");
  insert.run(22, "m-sans-acteur--rn", "M. Sans acteur", "RN", "");
  db.prepare("INSERT INTO vote_positions VALUES (1, 21, 'LFI_NFP', 'pour')").run();
  db.prepare("INSERT INTO vote_positions VALUES (1, 22, 'RN', 'pour')").run();
  db.close();
  return { path: copy, ids: { silent: "m-silent--lfi-nfp", pa0: "plusieurs-deputes--lfi-nfp", noActeur: "m-sans-acteur--rn" } };
}

// A copy of the analytics fixture with a bill the Assemblée rejected on the whole text, at its
// first reading, and nothing after: its fiches must not promise an adoption to come.
export const REJECTED = { uid: "DLR5L17N6", number: 106 };
export function rejectedDossierFixture(): string {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-rejected-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.prepare("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    REJECTED.uid, "Statut de l'élu local", "projet", "Projet de loi ordinaire", "CION_LOIS",
    "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n6", 0, 0, "", "", "", "",
  );
  const step = db.prepare("INSERT INTO dossier_steps VALUES (?, ?, ?, ?, ?, ?, ?)");
  step.run(REJECTED.uid, 1, "AN1-DEPOT", "AN", "2025-04-01", "1er dépôt d'une initiative.", "PO838901");
  step.run(REJECTED.uid, 2, "AN1-DEBATS-SEANCE", "AN", "2025-04-10", "Discussion en séance publique", "PO838901");
  db.prepare("INSERT INTO votes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    6, "VTANR5L17V6", REJECTED.number, "2025-04-10", "l'ensemble du projet de loi relatif au statut de l'élu local", 0, "SPO", 0,
    "Statut de l'élu local", JSON.stringify({ LFI_NFP: "contre", RN: "pour" }),
    JSON.stringify({ _total: { pour: 1, contre: 12, abstention: 0 }, LFI_NFP: { pour: 0, contre: 12, abstention: 0, members: 12 }, RN: { pour: 1, contre: 0, abstention: 0, members: 1 } }),
    REJECTED.uid,
  );
  db.close();
  return copy;
}

// A copy of the analytics fixture (data built on 2025-07-01) with a bill whose reading of the
// joint committee's conclusions is on the agenda of a later day: its fiches must not tell it in the past.
export const PLANNED = { uid: "DLR5L17N7", sitting: "2025-07-14" };
export function plannedDossierFixture(): string {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-planned-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.prepare("INSERT INTO dossiers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    PLANNED.uid, "Titre-restaurant", "proposition", "Proposition de loi ordinaire", "CION_ECO",
    "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n7", 0, 0, "", "", "", "",
  );
  const step = db.prepare("INSERT INTO dossier_steps VALUES (?, ?, ?, ?, ?, ?, ?)");
  step.run(PLANNED.uid, 1, "AN1-DEPOT", "AN", "2025-03-01", "1er dépôt d'une initiative.", "PO838901");
  step.run(PLANNED.uid, 2, "AN1-DEBATS-SEANCE", "AN", "2025-04-10", "Discussion en séance publique", "PO838901");
  step.run(PLANNED.uid, 3, "CMP-DEC", "AN", "2025-06-25", "Décision de la CMP", "PO838901");
  step.run(PLANNED.uid, 4, "CMP-DEBATS-AN-SEANCE", "AN", PLANNED.sitting, "Discussion en séance publique", "PO838901");
  db.close();
  return copy;
}
