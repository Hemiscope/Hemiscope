import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { addDays, openAgenda } from "../src/agenda.ts";
import { openAnalytics } from "../src/analytics.ts";
import { unsubscribeToken } from "../src/follows.ts";
import type { OutgoingEmail } from "../src/mailer.ts";
import { openStore } from "../src/store.ts";
import { claimDailyRun, sendThemeAlerts, THEME_CONSENT_TEXT, THEME_CONSENT_VERSION, themeEvents } from "../src/theme-alerts.ts";
import { analyticsFixturePath, ORIGIN, startTestApp } from "./helpers.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCHEMA = readFileSync(path.join(ROOT, "agenda_schema.sql"), "utf8");
const JSON_POST = { origin: ORIGIN, "content-type": "application/json" };
// The analytics fixture holds vote 101 on « Fin de vie », on 2025-03-12.
const TODAY = "2025-03-14";
const FIN_DE_VIE = "DLR5L17N1";

let lastOctet = 120;
function ownIp() {
  lastOctet += 1;
  return { "x-forwarded-for": `203.0.113.${lastOctet}` };
}

function buildAgenda(today: string): string {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-theme-agenda-")), "agenda.sqlite");
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  db.prepare("INSERT INTO meta VALUES (?, ?)").run("built_at", JSON.stringify(`${today}T05:00:00Z`));
  const meeting = db.prepare(`INSERT INTO meetings VALUES (${Array(16).fill("?").join(", ")})`);
  const sitting = (uid: string, day: string, state = "confirme") =>
    meeting.run(uid, "seance", state, day, `${day}T15:00:00+01:00`, "", "PO1", "Assemblée nationale", "AN", "ASSEMBLEE", "", "", "1", 1, 1, "[]");
  sitting("S-TOMORROW", addDays(today, 1));
  sitting("S-YESTERDAY", addDays(today, -1));
  sitting("S-OLD", addDays(today, -10));
  sitting("S-CANCELLED", addDays(today, 2), "annule");
  meeting.run("C-HEARING", "commission", "confirme", addDays(today, 1), `${addDays(today, 1)}T09:30:00+01:00`, "", "PO2",
    "Commission des affaires sociales", "Affaires sociales", "COMPER", "", "", "", 0, 1, "[]");
  const item = db.prepare("INSERT INTO agenda_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const link = db.prepare("INSERT INTO agenda_item_dossiers VALUES (?, ?, ?)");
  const onAgenda = (uid: string, meetingUid: string, subject: string, dossier: string) => {
    item.run(uid, meetingUid, 1, "confirme", "Discussion", subject, "", "", "");
    link.run(uid, dossier, "");
  };
  onAgenda("I-NEXT", "S-TOMORROW", "Suite de la discussion de la proposition de loi <b>fin de vie</b>", FIN_DE_VIE);
  onAgenda("I-HELD", "S-YESTERDAY", "Discussion de la proposition de loi fin de vie", FIN_DE_VIE);
  onAgenda("I-OLD", "S-OLD", "Discussion ancienne", FIN_DE_VIE);
  onAgenda("I-CANCELLED", "S-CANCELLED", "Séance annulée", FIN_DE_VIE);
  onAgenda("I-OTHER", "S-TOMORROW", "Sécurité dans les transports", "DLR-SECU");
  const dossier = db.prepare(`INSERT INTO dossiers VALUES (${Array(13).fill("?").join(", ")})`);
  dossier.run(FIN_DE_VIE, "Fin de vie", "proposition", "assemblee", "", "", "", "", "", "", "", 0, JSON.stringify([{ id: "fin-de-vie", label: "Fin de vie" }]));
  dossier.run("DLR-SECU", "Sécurité", "projet", "assemblee", "", "", "", "", "", "", "", 0, JSON.stringify([{ id: "securite", label: "Sécurité et police" }]));
  db.prepare("INSERT INTO hearings VALUES (?, ?, ?, ?)").run(
    "C-HEARING",
    JSON.stringify(["– Audition de Mme Une, présidente du comité d'éthique"]),
    JSON.stringify([{ id: "fin-de-vie", label: "Fin de vie" }]),
    "classifieur",
  );
  db.prepare("INSERT INTO hearing_themes VALUES (?, ?)").run("fin-de-vie", "C-HEARING");
  // Votes of the Scrutins download: one already in analytics.sqlite, one too
  // recent for it.
  const vote = db.prepare("INSERT INTO key_votes VALUES (?, ?, ?, ?, ?, ?, ?)");
  vote.run("VTANR5L17V1", 101, "2025-03-12", "l'ensemble de la proposition de loi relative au droit à l'aide à mourir", 1, FIN_DE_VIE, "Fin de vie");
  vote.run("VTANR5L17V9", 109, addDays(today, -1), "l'ensemble de la proposition de loi relative aux soins palliatifs", 0, "", "");
  db.prepare("INSERT INTO key_vote_themes VALUES (?, ?)").run("fin-de-vie", "VTANR5L17V1");
  db.prepare("INSERT INTO key_vote_themes VALUES (?, ?)").run("fin-de-vie", "VTANR5L17V9");
  db.close();
  return file;
}

function subscribe(request: (path: string, init?: RequestInit) => Promise<Response>, theme: string, consent: unknown = true) {
  return request("/api/theme-follows", { method: "POST", headers: JSON_POST, body: JSON.stringify({ theme, consent }) });
}

test("subscribing to a theme needs an account, a real theme and an explicit consent", async () => {
  const { request, signIn } = (await startTestApp()).client(ownIp());
  assert.equal((await request("/api/theme-follows")).status, 401);
  assert.equal((await subscribe(request, "fin-de-vie")).status, 401);
  await signIn("themes@example.org");
  assert.equal((await subscribe(request, "inconnu")).status, 404);
  assert.equal((await subscribe(request, "social")).status, 404, "a domain is not a theme");
  const refused = await subscribe(request, "fin-de-vie", false);
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).error, "consent_required");

  const added = await (await subscribe(request, "fin-de-vie")).json();
  assert.equal(added.added, true);
  assert.deepEqual(added.themes.map((theme: { id: string; label: string }) => [theme.id, theme.label]), [["fin-de-vie", "Fin de vie"]]);
  assert.equal((await (await subscribe(request, "fin-de-vie")).json()).added, false);
  const removed = await (await request("/api/theme-follows/fin-de-vie", { method: "DELETE", headers: { origin: ORIGIN } })).json();
  assert.deepEqual(removed.themes, []);
});

test("a theme follow records the version of the consent text accepted (GDPR art. 7.1)", async () => {
  const app = await startTestApp();
  const { request, signIn } = app.client(ownIp());
  await signIn("theme-consent@example.org");
  assert.equal((await subscribe(request, "fin-de-vie")).status, 200);
  const row = app.db.prepare("SELECT consent_version FROM theme_follows WHERE theme = ?").get("fin-de-vie") as { consent_version: string | null };
  assert.equal(row.consent_version, THEME_CONSENT_VERSION);
  // The version names the text shown in the dialog.
  const page = readFileSync(path.join(ROOT, "dashboard", "index.html"), "utf8").replace(/\s+/g, " ");
  assert.ok(page.includes(THEME_CONSENT_TEXT), "the dialog shows THEME_CONSENT_TEXT");
});

test("follows recorded before the consent version keep an empty version", () => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-theme-store-")), "store.sqlite");
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE "user" (id TEXT PRIMARY KEY);
    INSERT INTO "user" VALUES ('u1');
    CREATE TABLE theme_follows (
      user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      theme TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, theme)
    );
    INSERT INTO theme_follows VALUES ('u1', 'fin-de-vie', '2026-12-01T10:00:00.000Z');
  `);
  old.close();
  const db = openStore(file);
  assert.deepEqual({ ...(db.prepare("SELECT theme, created_at, consent_version FROM theme_follows").get() as object) }, {
    theme: "fin-de-vie",
    created_at: "2026-12-01T10:00:00.000Z",
    consent_version: null,
  });
});

test("a theme's events: on the agenda, debated, a hearing, a vote, never older than a week", () => {
  const agenda = openAgenda(buildAgenda(TODAY));
  const started = openAnalytics(analyticsFixturePath());
  const events = themeEvents(agenda, started, "fin-de-vie", "2025-03-01", TODAY);
  assert.deepEqual(
    events.map((event) => [event.kind, event.key, event.date]),
    [
      ["scrutin", "scrutin:VTANR5L17V1", "2025-03-12"],
      ["scrutin", "scrutin:VTANR5L17V9", "2025-03-13"],
      ["debat", "debat:I-HELD", "2025-03-13"],
      ["audition", "audition:C-HEARING", "2025-03-15"],
      ["ordre", "ordre:I-NEXT", "2025-03-15"],
    ],
  );
  const [vote, fresh, , hearing, next] = events;
  assert.equal(vote.url, "/scrutin/101", "a vote in both databases once, with its Hemiscope page");
  assert.equal(fresh.url, "https://www.assemblee-nationale.fr/dyn/17/scrutins/109", "not rebuilt yet: the Assembly's page");
  assert.match(fresh.detail, /soins palliatifs : rejeté$/);
  assert.match(vote.detail, /adopté$/);
  assert.equal(hearing.title, "Audition de Mme Une, présidente du comité d'éthique");
  assert.equal(hearing.detail, "Commission des affaires sociales");
  assert.equal(next.url, `/texte/${FIN_DE_VIE}`);
  assert.equal(next.detail, "Suite de la discussion de la proposition de loi fin de vie", "tags are stripped");
  assert.equal(next.time, "15 h");
  // A follow made today hears only of what comes next.
  assert.deepEqual(themeEvents(agenda, started, "fin-de-vie", TODAY, TODAY).map((event) => event.kind), ["audition", "ordre"]);
});

test("one email a day groups the followed themes, then never repeats an event", async () => {
  const started = await startTestApp();
  const me = started.client(ownIp());
  await me.signIn("digest@example.org");
  await subscribe(me.request, "fin-de-vie");
  await subscribe(me.request, "securite");
  started.db.prepare("UPDATE theme_follows SET created_at = '2025-03-01T08:00:00.000Z'").run();
  const agenda = openAgenda(buildAgenda(TODAY));
  const analytics = openAnalytics(started.config.analyticsPath);
  const sent: OutgoingEmail[] = [];
  const send = async (_config: unknown, email: OutgoingEmail) => {
    sent.push(email);
  };

  const preview = await sendThemeAlerts(started.config, started.db, agenda, analytics, { today: TODAY, dryRun: true, send, intervalMs: 0 });
  assert.equal(preview.recipients, 1);
  assert.equal(sent.length, 0, "a dry run sends nothing");

  const run = await sendThemeAlerts(started.config, started.db, agenda, analytics, { today: TODAY, send, intervalMs: 0 });
  assert.equal(run.sent, 1);
  const [email] = sent;
  assert.equal(email.to, "digest@example.org");
  assert.equal(email.subject, "Du nouveau sur 2 thèmes que vous suivez");
  assert.match(email.html, /<h2[^>]*>Fin de vie<\/h2>/);
  assert.match(email.html, /<h2[^>]*>Sécurité et police<\/h2>/);
  assert.match(email.html, /À l&#39;ordre du jour<\/strong> · samedi 15 mars, 15 h/);
  assert.match(email.html, /En commission/);
  assert.match(email.text || "", /Débattu en séance · jeudi 13 mars, 15 h/);
  assert.ok(email.html.includes(`${started.config.baseURL}/texte/${FIN_DE_VIE}`));
  assert.ok(email.html.includes(`${started.config.baseURL}/?theme=fin-de-vie`));
  const userId = (started.db.prepare("SELECT user_id AS id FROM theme_follows LIMIT 1").get() as { id: string }).id;
  const token = unsubscribeToken(started.config.secret, userId, "theme:fin-de-vie");
  assert.ok(email.html.includes(`p=theme%3Afin-de-vie&amp;t=${token}`), "one link stops this theme");
  assert.ok(email.headers?.["List-Unsubscribe"]);

  const again = await sendThemeAlerts(started.config, started.db, agenda, analytics, { today: TODAY, send, intervalMs: 0 });
  assert.equal(again.recipients, 0, "nothing new: no email");

  // The link of one theme stops that theme only; the account-wide one stops all.
  const stop = await me.request(`/desabonnement?u=${userId}&p=theme%3Afin-de-vie&t=${token}`, { method: "POST" });
  assert.equal(stop.status, 200);
  assert.match(await stop.text(), /thème « Fin de vie »/);
  assert.deepEqual((await (await me.request("/api/theme-follows")).json()).themes.map((theme: { id: string }) => theme.id), ["securite"]);
  const all = unsubscribeToken(started.config.secret, userId);
  await me.request(`/desabonnement?u=${userId}&t=${all}`, { method: "POST" });
  assert.deepEqual((await (await me.request("/api/theme-follows")).json()).themes, []);
});

test("the daily run is claimed once a day, from 9 a.m. in Paris", async () => {
  const { db } = await startTestApp();
  assert.equal(claimDailyRun(db, "job", new Date("2026-12-17T07:30:00Z")), null, "8:30 in Paris: too early");
  assert.equal(claimDailyRun(db, "job", new Date("2026-12-17T08:05:00Z")), "2026-12-17");
  assert.equal(claimDailyRun(db, "job", new Date("2026-12-17T15:00:00Z")), null, "already sent today");
  assert.equal(claimDailyRun(db, "job", new Date("2026-12-18T08:30:00Z")), "2026-12-18");
});
