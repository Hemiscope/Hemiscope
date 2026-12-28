import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeEmail } from "./emails.ts";
import { escapeHtml } from "./mailer.ts";
import { hashIdentity } from "./quota.ts";
import type { Store } from "./store.ts";

// « La lettre d'Hemiscope »: one list, the same letter for everyone, with no
// link to the follows (decisions D-063 and D-064). A subscriber is an address,
// the time of the consent, the version of the text accepted and where it was
// given: a kind of page or « fenêtre de suivi », never which deputy or theme
// (that would make the list a file of opinions, GDPR article 9). No IP address.
// Unsubscribed addresses stay on an exclusion list, as keyed hashes only.

// Bump the version whenever the text changes: each consent records the one shown.
export const NEWSLETTER_CONSENT_VERSION = "2026-12-28";
export const NEWSLETTER_CONSENT_TEXT =
  "Je veux recevoir la lettre d’Hemiscope : les constats de la semaine à l’Assemblée, au plus une fois par mois, envoyée par l’éditeur du site. Je peux me désabonner en un clic dans chaque lettre.";

// compte: « Votre compte »; accueil, theme, fiche: the block at the bottom of
// those pages; suivi: the box in a « Suivre » or « S'abonner » dialog.
export const NEWSLETTER_SOURCES = ["compte", "accueil", "theme", "fiche", "suivi"] as const;
export type NewsletterSource = (typeof NEWSLETTER_SOURCES)[number];

// Promised on the /conditions page.
export const NEWSLETTER_RETENTION_DAYS = 3 * 365;
export const NEWSLETTER_OPTOUT_RETENTION_DAYS = 3 * 365;
const CONFIRM_VALID_MS = 48 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isNewsletterSource(value: unknown): value is NewsletterSource {
  return (NEWSLETTER_SOURCES as readonly unknown[]).includes(value);
}

function optoutHash(secret: string, email: string): string {
  return hashIdentity(secret, "newsletter-optout", normalizeEmail(email));
}

export function isSubscribed(db: Store, email: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM newsletter_subscribers WHERE email = ?").get(normalizeEmail(email)));
}

export function subscribe(
  db: Store,
  secret: string,
  email: string,
  source: NewsletterSource,
  version: string,
  now = new Date(),
): "added" | "exists" {
  if (!isNewsletterSource(source)) {
    throw new Error(`Unknown newsletter source: ${String(source)}`);
  }
  const address = normalizeEmail(email);
  // A new, explicit consent lifts an earlier opt-out.
  db.prepare("DELETE FROM newsletter_optouts WHERE email_hash = ?").run(optoutHash(secret, address));
  const result = db
    .prepare("INSERT OR IGNORE INTO newsletter_subscribers (email, subscribed_at, consent_version, source) VALUES (?, ?, ?, ?)")
    .run(address, now.toISOString(), version, source);
  return Number(result.changes) > 0 ? "added" : "exists";
}

export function unsubscribe(db: Store, secret: string, email: string, now = new Date()): boolean {
  const address = normalizeEmail(email);
  const removed = Number(db.prepare("DELETE FROM newsletter_subscribers WHERE email = ?").run(address).changes) > 0;
  db.prepare("INSERT OR REPLACE INTO newsletter_optouts (email_hash, opted_out_at) VALUES (?, ?)").run(
    optoutHash(secret, address),
    now.toISOString(),
  );
  return removed;
}

// The addresses a letter may go to: the exclusion list always wins.
export function newsletterRecipients(db: Store, secret: string): string[] {
  const excluded = new Set(
    (db.prepare("SELECT email_hash FROM newsletter_optouts").all() as Array<{ email_hash: string }>).map((row) => row.email_hash),
  );
  return (db.prepare("SELECT email FROM newsletter_subscribers ORDER BY email").all() as Array<{ email: string }>)
    .map((row) => row.email)
    .filter((email) => !excluded.has(optoutHash(secret, email)));
}

// A subscriber without an account goes 3 years after the consent; an opt-out
// hash 3 years after the opt-out. Account holders stay until they unsubscribe
// or the account goes.
export function purgeNewsletter(db: Store, now = Date.now()): void {
  const cutoff = new Date(now - NEWSLETTER_RETENTION_DAYS * DAY_MS).toISOString();
  const hasUsers = Boolean(db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user'`).get());
  db.prepare(
    `DELETE FROM newsletter_subscribers WHERE subscribed_at < ?${hasUsers ? ` AND email NOT IN (SELECT lower(email) FROM "user")` : ""}`,
  ).run(cutoff);
  db.prepare("DELETE FROM newsletter_optouts WHERE opted_out_at < ?").run(
    new Date(now - NEWSLETTER_OPTOUT_RETENTION_DAYS * DAY_MS).toISOString(),
  );
}

// The confirmation link of a visitor without an account carries everything
// signed, so nothing is stored before the click.
function mac(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(`newsletter-confirm\0${payload}`).digest("base64url");
}

function confirmToken(secret: string, email: string, source: NewsletterSource, now: number): string {
  const payload = Buffer.from(
    JSON.stringify({ e: normalizeEmail(email), s: source, v: NEWSLETTER_CONSENT_VERSION, ts: now }),
  ).toString("base64url");
  return `${payload}.${mac(secret, payload)}`;
}

export function confirmUrl(baseURL: string, secret: string, email: string, source: NewsletterSource, now = Date.now()): string {
  return `${baseURL}/lettre/confirmer?${new URLSearchParams({ t: confirmToken(secret, email, source, now) })}`;
}

export function readConfirmToken(
  secret: string,
  token: string,
  now = Date.now(),
): { email: string; source: NewsletterSource; version: string } | null {
  const [payload = "", given = ""] = String(token || "").split(".");
  const expected = Buffer.from(mac(secret, payload));
  const actual = Buffer.from(given);
  if (!payload || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const age = now - Number(data.ts);
    if (!(age >= 0 && age <= CONFIRM_VALID_MS) || typeof data.e !== "string" || !isNewsletterSource(data.s)) {
      return null;
    }
    return { email: data.e, source: data.s, version: String(data.v) };
  } catch {
    return null;
  }
}

export function confirmEmail(url: string): string {
  const href = escapeHtml(url);
  return [
    "<p>Bonjour,</p>",
    "<p>Vous avez demandé à recevoir la lettre d’Hemiscope : les constats de la semaine à l’Assemblée, au plus une fois par mois, envoyée par l’éditeur du site.</p>",
    `<p><a href="${href}">Confirmer mon abonnement</a></p>`,
    "<p>Ce lien est valable 48 heures. Chaque lettre contient un lien pour vous désabonner en un clic.</p>",
    "<p>Si vous n’êtes pas à l’origine de cette demande, ignorez ce message : rien n’est enregistré.</p>",
  ].join("\n");
}

// Every letter links here (and sends it as List-Unsubscribe): one click, no sign-in.
export function unsubscribeToken(secret: string, email: string): string {
  return hashIdentity(secret, "newsletter-unsubscribe", normalizeEmail(email)).slice(0, 32);
}

export function verifyUnsubscribeToken(secret: string, email: string, token: string): boolean {
  const expected = Buffer.from(unsubscribeToken(secret, email));
  const given = Buffer.from(String(token || ""));
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function unsubscribeUrl(baseURL: string, secret: string, email: string): string {
  const address = normalizeEmail(email);
  return `${baseURL}/lettre/desabonnement?${new URLSearchParams({ e: address, t: unsubscribeToken(secret, address) })}`;
}
