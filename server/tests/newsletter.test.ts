import assert from "node:assert/strict";
import test from "node:test";
import { openStore, purgeStale } from "../src/store.ts";
import {
  confirmUrl,
  isSubscribed,
  NEWSLETTER_CONSENT_TEXT,
  NEWSLETTER_CONSENT_VERSION,
  newsletterRecipients,
  readConfirmToken,
  subscribe,
  unsubscribe,
  unsubscribeUrl,
} from "../src/newsletter.ts";
import { ORIGIN, startTestApp } from "./helpers.ts";
import os from "node:os";
import path from "node:path";
import { mkdtempSync } from "node:fs";

const JSON_POST = { origin: ORIGIN, "content-type": "application/json" };
const SECRET = "test-secret-test-secret-test-secret-32-abcdef";
const DAY = 24 * 60 * 60 * 1000;

let lastOctet = 60;
function ownIp() {
  lastOctet += 1;
  return { "x-forwarded-for": `203.0.113.${lastOctet}` };
}

function freshStore() {
  return openStore(path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-letter-")), "app.sqlite"));
}

function rows(db: ReturnType<typeof freshStore>) {
  return (db.prepare("SELECT * FROM newsletter_subscribers ORDER BY email").all() as Array<Record<string, unknown>>).map((row) => ({ ...row }));
}

test("the consent text is the one the legal review asked for", () => {
  assert.equal(
    NEWSLETTER_CONSENT_TEXT,
    "Je veux recevoir la lettre d’Hemiscope : les constats de la semaine à l’Assemblée, au plus une fois par mois, envoyée par l’éditeur du site. Je peux me désabonner en un clic dans chaque lettre.",
  );
  assert.match(NEWSLETTER_CONSENT_VERSION, /^\d{4}-\d{2}-\d{2}$/);
});

test("a subscription keeps the address, the time, the text version and the source, nothing else", () => {
  const db = freshStore();
  const now = new Date("2027-01-04T10:11:12.000Z");
  assert.equal(subscribe(db, SECRET, "Reader@Example.org", "accueil", NEWSLETTER_CONSENT_VERSION, now), "added");
  assert.equal(subscribe(db, SECRET, "reader@example.org", "fiche", NEWSLETTER_CONSENT_VERSION, now), "exists");
  assert.deepEqual(rows(db), [
    { email: "reader@example.org", subscribed_at: now.toISOString(), consent_version: NEWSLETTER_CONSENT_VERSION, source: "accueil" },
  ]);
  assert.equal(isSubscribed(db, "READER@example.org"), true);
  assert.throws(() => subscribe(db, SECRET, "x@example.org", "depute:bob" as never, NEWSLETTER_CONSENT_VERSION, now));
});

test("unsubscribing keeps only a keyed hash of the address, which a new subscription lifts", () => {
  const db = freshStore();
  subscribe(db, SECRET, "reader@example.org", "compte", NEWSLETTER_CONSENT_VERSION);
  subscribe(db, SECRET, "other@example.org", "suivi", NEWSLETTER_CONSENT_VERSION);
  assert.equal(unsubscribe(db, SECRET, "reader@example.org"), true);
  assert.equal(isSubscribed(db, "reader@example.org"), false);
  const optouts = db.prepare("SELECT * FROM newsletter_optouts").all() as Array<Record<string, unknown>>;
  assert.equal(optouts.length, 1);
  assert.doesNotMatch(JSON.stringify(optouts), /reader/);
  assert.deepEqual(newsletterRecipients(db, SECRET), ["other@example.org"]);

  // Even if the address came back by mistake, the exclusion list holds it back.
  db.prepare("INSERT INTO newsletter_subscribers VALUES ('reader@example.org', '2027-01-01T00:00:00.000Z', 'v', 'compte')").run();
  assert.deepEqual(newsletterRecipients(db, SECRET), ["other@example.org"]);
  db.prepare("DELETE FROM newsletter_subscribers WHERE email = 'reader@example.org'").run();

  subscribe(db, SECRET, "reader@example.org", "compte", NEWSLETTER_CONSENT_VERSION);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM newsletter_optouts").get()?.n, 0);
  assert.deepEqual(newsletterRecipients(db, SECRET), ["other@example.org", "reader@example.org"]);
});

test("a subscriber without an account goes after 3 years, an opt-out hash after 3 years", () => {
  const db = freshStore();
  const old = new Date(Date.now() - 3 * 365 * DAY - DAY);
  subscribe(db, SECRET, "old@example.org", "accueil", NEWSLETTER_CONSENT_VERSION, old);
  subscribe(db, SECRET, "recent@example.org", "accueil", NEWSLETTER_CONSENT_VERSION);
  subscribe(db, SECRET, "gone@example.org", "accueil", NEWSLETTER_CONSENT_VERSION);
  unsubscribe(db, SECRET, "gone@example.org", old);
  purgeStale(db);
  assert.deepEqual(rows(db).map((row) => row.email), ["recent@example.org"]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM newsletter_optouts").get()?.n, 0);
});

test("the confirmation link is signed and expires", () => {
  const now = Date.parse("2027-01-04T10:00:00Z");
  const url = new URL(confirmUrl(ORIGIN, SECRET, "reader@example.org", "theme", now));
  assert.equal(url.pathname, "/lettre/confirmer");
  const token = url.searchParams.get("t") || "";
  assert.deepEqual(readConfirmToken(SECRET, token, now + 60_000), {
    email: "reader@example.org",
    source: "theme",
    version: NEWSLETTER_CONSENT_VERSION,
  });
  assert.equal(readConfirmToken(SECRET, token, now + 3 * DAY), null, "expired");
  assert.equal(readConfirmToken("another-secret-another-secret-another-secret", token, now), null);
  const [payload, mac] = token.split(".");
  const forged = Buffer.from(Buffer.from(payload, "base64url").toString().replace("reader", "victim")).toString("base64url");
  assert.equal(readConfirmToken(SECRET, `${forged}.${mac}`, now), null);
});

test("a signed-in reader subscribes in one click and unsubscribes from the account", async () => {
  const { request, signIn } = (await startTestApp()).client(ownIp());
  assert.equal((await request("/api/newsletter")).status, 401);
  assert.equal((await request("/api/newsletter", { method: "POST", headers: JSON_POST, body: "{}" })).status, 401);
  await signIn("reader@example.org");
  assert.deepEqual(await (await request("/api/newsletter")).json(), { subscribed: false, email: "reader@example.org" });
  const foreign = await request("/api/newsletter", {
    method: "POST",
    headers: { ...JSON_POST, origin: "https://evil.example" },
    body: JSON.stringify({ source: "compte" }),
  });
  assert.equal(foreign.status, 403);
  const bad = await request("/api/newsletter", { method: "POST", headers: JSON_POST, body: JSON.stringify({ source: "depute:bob" }) });
  assert.equal(bad.status, 400);
  const added = await request("/api/newsletter", { method: "POST", headers: JSON_POST, body: JSON.stringify({ source: "compte" }) });
  assert.deepEqual(await added.json(), { ok: true, subscribed: true });
  assert.deepEqual(await (await request("/api/newsletter")).json(), { subscribed: true, email: "reader@example.org" });
  const removed = await request("/api/newsletter", { method: "DELETE", headers: { origin: ORIGIN } });
  assert.deepEqual(await removed.json(), { ok: true, subscribed: false });
});

test("a visitor without an account is only recorded after opening the emailed link", async () => {
  const started = await startTestApp();
  const { request } = started.client(ownIp());
  const asked = await request("/api/newsletter/request", {
    method: "POST",
    headers: JSON_POST,
    body: JSON.stringify({ email: "Visitor@Example.org", source: "accueil" }),
  });
  assert.equal(asked.status, 200);
  const payload = await asked.json();
  assert.equal(payload.checkEmail, true);
  assert.equal(rows(started.db).length, 0, "nothing is stored before the click");
  const link = new URL(payload.devLink);

  // Mail scanners open links: GET only asks for confirmation.
  const page = await request(`${link.pathname}${link.search}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<form method="post"/);
  assert.equal(rows(started.db).length, 0);

  const done = await request(`${link.pathname}${link.search}`, { method: "POST" });
  assert.equal(done.status, 200);
  const [row] = rows(started.db);
  assert.equal(row.email, "visitor@example.org");
  assert.equal(row.source, "accueil");
  assert.equal(row.consent_version, NEWSLETTER_CONSENT_VERSION);

  const invalid = await request("/lettre/confirmer?t=abc", { method: "POST" });
  assert.equal(invalid.status, 400);
});

test("asking by email is guarded like the sign-in link", async () => {
  const started = await startTestApp();
  // A fresh address for each ask: the per-address hourly limit is shared with sign-in.
  const request = (path: string, init?: RequestInit) => started.client(ownIp()).request(path, init);
  const ask = (body: Record<string, unknown>) =>
    request("/api/newsletter/request", { method: "POST", headers: JSON_POST, body: JSON.stringify({ source: "fiche", ...body }) });
  assert.equal((await ask({ email: "nope" })).status, 400);
  assert.equal((await ask({ email: "x@yopmail.com" })).status, 400);
  assert.equal((await ask({ email: "x@example.org", source: "theme:sante" })).status, 400);
  const robot = await ask({ email: "robot@example.org", website: "http://spam" });
  assert.equal(robot.status, 200);
  assert.equal((await robot.json()).devLink, undefined, "the honeypot sends nothing");
  assert.equal((await ask({ email: "twice@example.org" })).status, 200);
  assert.equal((await ask({ email: "twice@example.org" })).status, 429, "one link per address per minute");
  const foreign = await request("/api/newsletter/request", {
    method: "POST",
    headers: { ...JSON_POST, origin: "https://evil.example" },
    body: JSON.stringify({ email: "y@example.org", source: "fiche" }),
  });
  assert.equal(foreign.status, 403);
  // An address already on the list gets no new email, and the answer does not tell.
  subscribe(started.db, started.config.secret, "known@example.org", "accueil", NEWSLETTER_CONSENT_VERSION);
  const known = await ask({ email: "known@example.org" });
  assert.equal(known.status, 200);
  const knownPayload = await known.json();
  assert.equal(knownPayload.checkEmail, true);
  assert.equal(knownPayload.devLink, undefined);
});

test("every letter can be stopped in one click, without signing in", async () => {
  const started = await startTestApp();
  const { request } = started.client(ownIp());
  subscribe(started.db, started.config.secret, "reader@example.org", "accueil", NEWSLETTER_CONSENT_VERSION);
  const link = new URL(unsubscribeUrl(ORIGIN, started.config.secret, "reader@example.org"));
  assert.equal(link.pathname, "/lettre/desabonnement");
  const page = await request(`${link.pathname}${link.search}`);
  assert.equal(page.status, 200);
  assert.equal(isSubscribed(started.db, "reader@example.org"), true, "GET only asks");
  const done = await request(`${link.pathname}${link.search}`, { method: "POST" });
  assert.equal(done.status, 200);
  assert.equal(isSubscribed(started.db, "reader@example.org"), false);
  const forged = await request("/lettre/desabonnement?e=other%40example.org&t=" + link.searchParams.get("t"), { method: "POST" });
  assert.equal(forged.status, 400);
});

test("the newsletter and the follows are independent, and deleting the account removes both", async () => {
  const started = await startTestApp();
  const { request, signIn } = started.client(ownIp());
  await signIn("both@example.org");
  await request("/api/newsletter", { method: "POST", headers: JSON_POST, body: JSON.stringify({ source: "suivi" }) });
  const [row] = rows(started.db);
  assert.deepEqual(Object.keys(row).sort(), ["consent_version", "email", "source", "subscribed_at"]);
  assert.equal(row.source, "suivi", "only « fenêtre de suivi », never who or what is followed");

  // Stopping every alert leaves the newsletter alone.
  const userId = (started.db.prepare(`SELECT id FROM "user" WHERE email = 'both@example.org'`).get() as { id: string }).id;
  const { unsubscribeUrl: alertsUnsubscribeUrl } = await import("../src/follows.ts");
  const stopAlerts = new URL(alertsUnsubscribeUrl(ORIGIN, started.config.secret, userId));
  await request(`${stopAlerts.pathname}${stopAlerts.search}`, { method: "POST" });
  assert.equal(isSubscribed(started.db, "both@example.org"), true);

  const deleted = await request("/api/account/delete", { method: "POST", headers: { origin: ORIGIN } });
  assert.equal(deleted.status, 200);
  assert.equal(isSubscribed(started.db, "both@example.org"), false);
});

// HEM-141: a signed-in reader is told which address gets the newsletter. The
// address comes from /api/newsletter only (never cached), never from a page.
test("/api/newsletter gives the account's address to the signed-in reader only", async () => {
  const { request, signIn } = (await startTestApp()).client(ownIp());
  const anonymous = await request("/api/newsletter");
  assert.equal(anonymous.status, 401);
  assert.doesNotMatch(await anonymous.text(), /@/);
  await signIn("reader@example.org");
  const reply = await request("/api/newsletter");
  assert.equal(reply.headers.get("cache-control"), "no-store");
  assert.deepEqual(await reply.json(), { subscribed: false, email: "reader@example.org" });
  await request("/api/newsletter", { method: "POST", headers: JSON_POST, body: JSON.stringify({ source: "accueil" }) });
  assert.deepEqual(await (await request("/api/newsletter")).json(), { subscribed: true, email: "reader@example.org" });
  for (const page of ["/", "/hemicycle", "/conditions"]) {
    assert.doesNotMatch(await (await request(page)).text(), /reader@example\.org/, page);
  }
  const foreign = await request("/api/newsletter", { headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } });
  assert.equal(foreign.status, 403);
});
