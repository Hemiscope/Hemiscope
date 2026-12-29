import type { Agenda } from "./agenda.ts";
import { addDays, parisToday } from "./agenda.ts";
import type { Analytics } from "./analytics.ts";
import type { AppConfig } from "./config.ts";
import { unsubscribeUrl } from "./follows.ts";
import { escapeHtml, sendEmail, type OutgoingEmail } from "./mailer.ts";
import type { Store } from "./store.ts";

// « S'abonner à un thème »: a signed-in visitor gets one email a day, only when
// something new happened on a theme he or she follows: a text of the theme put
// on the order of business, the sitting that debated it, a committee hearing
// on the theme, a vote on a whole text of the theme.
//
// A theme followed can reveal a political opinion (GDPR article 9): the list
// stays private, is never published nor crossed with anything, and is only
// recorded on an explicit consent (the API refuses a follow without it).

// The proof of that consent (GDPR article 7.1): each follow records the version
// of the text shown in the dialog (dashboard/index.html, #themeFollowDialog).
// Bump the version whenever the text changes. Follows recorded before
// 2026-12-29 have no version (NULL): none is made up for them.
export const THEME_CONSENT_VERSION = "2026-12-29";
export const THEME_CONSENT_TEXT =
  "Les thèmes que vous suivez peuvent révéler vos opinions : Hemiscope les garde pour vous seul·e, ne les publie jamais, ne les croise avec rien et les efface avec votre compte. En confirmant, vous acceptez ce traitement (article 9 du RGPD). Un lien dans chaque email arrête l'abonnement.";

export type ThemeFollow = { theme: string; createdAt: string };

export type ThemeEvent = {
  // Unique per account: an event is never sent twice, even when it carries two
  // followed themes.
  key: string;
  kind: "ordre" | "debat" | "audition" | "scrutin";
  date: string;
  // The published start ("2025-03-15T09:30:00+01:00"), for the order; '' for a vote.
  startsAt: string;
  time: string;
  title: string;
  detail: string;
  url: string;
};

export type ThemeRecipient = {
  userId: string;
  email: string;
  sections: Array<{ theme: string; label: string; events: ThemeEvent[]; more: number }>;
  // Every new event, the ones past the six shown included: all are marked sent.
  keys: string[];
};

export type ThemeAlertRun = {
  day: string;
  recipients: number;
  sent: number;
  failed: number;
  preview: Array<{ email: string; subject: string; themes: string[] }>;
};

const SEND_INTERVAL_MS = 600;
const PREVIEW_LIMIT = 20;
const EVENTS_PER_THEME = 6;
// Past events are reported only this far back: a new follow, or a day the job
// did not run, never brings up old news.
const PAST_DAYS = 7;
// Votes come the day after from agenda.sqlite (key_votes), else with the
// daily analytics rebuild.
const VOTE_DAYS = 14;
const NOTICE_KEEP_DAYS = 60;
const SHOWN_STATES = ["confirme", "eventuel"];
const OPEN_DATA_URL = "https://www.assemblee-nationale.fr/dyn/opendata/";
const DOSSIER_URL = "https://www.assemblee-nationale.fr/dyn/17/dossiers/";
const AN_VOTE_URL = "https://www.assemblee-nationale.fr/dyn/17/scrutins/";
const DATE = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const KIND_LABELS: Record<ThemeEvent["kind"], string> = {
  ordre: "À l'ordre du jour",
  debat: "Débattu en séance",
  audition: "En commission",
  scrutin: "Voté",
};

export function listThemeFollows(db: Store, userId: string): ThemeFollow[] {
  return (
    db
      .prepare("SELECT theme, created_at AS createdAt FROM theme_follows WHERE user_id = ? ORDER BY created_at, theme")
      .all(userId) as ThemeFollow[]
  ).map((row) => ({ ...row }));
}

export function addThemeFollow(db: Store, userId: string, theme: string, now = new Date()): boolean {
  return (
    Number(
      db
        .prepare("INSERT OR IGNORE INTO theme_follows (user_id, theme, created_at, consent_version) VALUES (?, ?, ?, ?)")
        .run(userId, theme, now.toISOString(), THEME_CONSENT_VERSION).changes,
    ) > 0
  );
}

export function removeThemeFollow(db: Store, userId: string, theme: string): boolean {
  return Number(db.prepare("DELETE FROM theme_follows WHERE user_id = ? AND theme = ?").run(userId, theme).changes) > 0;
}

export function removeAllThemeFollows(db: Store, userId: string): number {
  return Number(db.prepare("DELETE FROM theme_follows WHERE user_id = ?").run(userId).changes);
}

// The unsubscribe link of one theme reuses the deputy one, with "theme:<id>".
export const THEME_PREFIX = "theme:";

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

function fmtDay(day: string): string {
  return DATE.format(new Date(`${day}T00:00:00Z`)).replace(/ 1 /, " 1er ");
}

function fmtTime(startsAt: string): string {
  const match = /T(\d{2}):(\d{2})/.exec(startsAt);
  if (!match) {
    return "";
  }
  return match[2] === "00" ? `${Number(match[1])} h` : `${Number(match[1])} h ${match[2]}`;
}

function hasTable(db: { prepare: Store["prepare"] }, name: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

type SittingRow = { itemUid: string; date: string; startsAt: string; subject: string; dossierUid: string; title: string };

// Every event of one theme from `since` on, oldest first.
export function themeEvents(agenda: Agenda | null, analytics: Analytics | null, theme: string, since: string, today: string): ThemeEvent[] {
  const events: ThemeEvent[] = [];
  const pastFrom = [since, addDays(today, -PAST_DAYS)].sort().at(-1) as string;
  const states = SHOWN_STATES.map(() => "?").join(", ");
  if (agenda) {
    // Sittings of the Assembly about a dossier of the theme: announced ones
    // (from today on), then the ones held this week.
    const rows = agenda.db
      .prepare(
        `SELECT i.uid AS itemUid, m.date, m.starts_at AS startsAt, i.subject, d.uid AS dossierUid, d.title
         FROM agenda_items i
         JOIN meetings m ON m.uid = i.meeting_uid
         JOIN agenda_item_dossiers l ON l.item_uid = i.uid
         JOIN dossiers d ON d.uid = l.dossier_uid
         WHERE m.kind = 'seance' AND m.organ_type = 'ASSEMBLEE' AND m.state IN (${states}) AND i.state IN (${states})
           AND m.date >= ?
           AND EXISTS (SELECT 1 FROM json_each(d.themes) WHERE json_extract(value, '$.id') = ?)
         ORDER BY m.starts_at, i.position`,
      )
      .all(...SHOWN_STATES, ...SHOWN_STATES, pastFrom, theme) as SittingRow[];
    for (const row of rows) {
      const held = row.date < today;
      const url = analytics?.hasDossier(row.dossierUid) ? `/texte/${row.dossierUid}` : `${DOSSIER_URL}${row.dossierUid}`;
      events.push({
        key: `${held ? "debat" : "ordre"}:${row.itemUid}`,
        kind: held ? "debat" : "ordre",
        date: row.date,
        startsAt: row.startsAt,
        time: fmtTime(row.startsAt),
        title: row.title || stripTags(row.subject),
        detail: stripTags(row.subject),
        url,
      });
    }
    if (hasTable(agenda.db, "hearing_themes")) {
      const hearings = agenda.db
        .prepare(
          `SELECT m.uid, m.date, m.starts_at AS startsAt, m.organ_name AS organName, m.report_ref AS reportRef, h.items
           FROM hearing_themes t JOIN hearings h ON h.meeting_uid = t.meeting_uid JOIN meetings m ON m.uid = t.meeting_uid
           WHERE t.theme = ? AND m.state IN (${states}) AND m.date >= ?
           ORDER BY m.starts_at, m.uid`,
        )
        .all(theme, ...SHOWN_STATES, pastFrom) as Array<{ uid: string; date: string; startsAt: string; organName: string; reportRef: string; items: string }>;
      for (const row of hearings) {
        let lines: string[] = [];
        try {
          lines = (JSON.parse(row.items) as unknown[]).map((line) => stripTags(String(line)).replace(/^[–-]\s*/, "")).filter(Boolean);
        } catch {
          lines = [];
        }
        events.push({
          key: `audition:${row.uid}`,
          kind: "audition",
          date: row.date,
          startsAt: row.startsAt,
          time: fmtTime(row.startsAt),
          title: lines[0] || "Audition",
          detail: row.organName || "Groupe de travail de commission",
          url: row.reportRef ? `${OPEN_DATA_URL}${encodeURIComponent(row.reportRef)}.html` : row.date >= today ? `/agenda#jour-${row.date}` : `${OPEN_DATA_URL}${encodeURIComponent(row.uid)}.json`,
        });
      }
    }
  }
  type VoteEventRow = { uid: string; number: number; date: string; title: string; adopted: number; dossierTitle: string };
  const voteFrom = [since, addDays(today, -VOTE_DAYS)].sort().at(-1) as string;
  const seenVotes = new Set<string>();
  const voteEvent = (vote: VoteEventRow, url: string): ThemeEvent => ({
    key: `scrutin:${vote.uid}`,
    kind: "scrutin",
    date: vote.date,
    startsAt: "",
    time: "",
    title: vote.dossierTitle || vote.title,
    detail: `${vote.title.charAt(0).toUpperCase()}${vote.title.slice(1)} : ${vote.adopted ? "adopté" : "rejeté"}`,
    url,
  });
  // The day after a vote, from the daily agenda database; its page on
  // Hemiscope only exists after the weekly rebuild, the Assembly's until then.
  if (agenda && hasTable(agenda.db, "key_votes")) {
    const inAnalytics = analytics?.db.prepare("SELECT 1 FROM votes WHERE uid = ?");
    const fresh = agenda.db
      .prepare(
        `SELECT v.uid, v.number, v.date, v.title, v.adopted, v.dossier_title AS dossierTitle
         FROM key_votes v JOIN key_vote_themes t ON t.vote_uid = v.uid
         WHERE t.theme = ? AND v.date >= ? ORDER BY v.date, v.number`,
      )
      .all(theme, voteFrom) as VoteEventRow[];
    for (const vote of fresh) {
      seenVotes.add(vote.uid);
      events.push(voteEvent(vote, inAnalytics?.get(vote.uid) ? `/scrutin/${vote.number}` : `${AN_VOTE_URL}${vote.number}`));
    }
  }
  if (analytics) {
    // Votes on a whole text (is_key), never a motion of censure: those have
    // no theme of their own.
    const votes = analytics.db
      .prepare(
        `SELECT v.uid, v.number, v.date, v.title, v.adopted, v.dossier_title AS dossierTitle, v.dossier_uid AS dossierUid
         FROM votes v JOIN vote_themes t ON t.vid = v.vid
         WHERE t.theme = ? AND v.is_key = 1 AND v.vote_type != 'MOC' AND v.date >= ?
         ORDER BY v.date, v.number`,
      )
      .all(theme, voteFrom) as VoteEventRow[];
    for (const vote of votes.filter((item) => !seenVotes.has(item.uid))) {
      events.push(voteEvent(vote, `/scrutin/${vote.number}`));
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.startsAt.localeCompare(b.startsAt) || a.key.localeCompare(b.key));
}

function themeLabels(analytics: Analytics | null): Map<string, string> {
  return new Map((analytics?.meta.themes || []).map((theme) => [theme.id, theme.label]));
}

export function isFollowableTheme(analytics: Analytics | null, theme: string): boolean {
  return Boolean(analytics?.meta.themes.some((entry) => entry.id === theme && entry.type === "theme"));
}

// Accounts with something new; blocked accounts get nothing.
export function collectThemeAlerts(db: Store, agenda: Agenda | null, analytics: Analytics | null, today: string): ThemeRecipient[] {
  const rows = db
    .prepare(
      `SELECT f.user_id AS userId, u.email, f.theme, f.created_at AS createdAt
       FROM theme_follows f JOIN "user" u ON u.id = f.user_id
       WHERE f.user_id NOT IN (SELECT user_id FROM user_blocks)
       ORDER BY f.user_id, f.created_at, f.theme`,
    )
    .all() as Array<{ userId: string; email: string; theme: string; createdAt: string }>;
  const labels = themeLabels(analytics);
  const cache = new Map<string, ThemeEvent[]>();
  const sent = db.prepare("SELECT 1 FROM theme_notices WHERE user_id = ? AND event = ?");
  const byUser = new Map<string, ThemeRecipient>();
  for (const row of rows) {
    const since = parisToday(new Date(row.createdAt));
    const cacheKey = `${row.theme}:${since}`;
    if (!cache.has(cacheKey)) {
      cache.set(cacheKey, themeEvents(agenda, analytics, row.theme, since, today));
    }
    const recipient = byUser.get(row.userId) || { userId: row.userId, email: row.email, sections: [], keys: [] };
    byUser.set(row.userId, recipient);
    const fresh = (cache.get(cacheKey) || []).filter((event) => !recipient.keys.includes(event.key) && !sent.get(row.userId, event.key));
    recipient.keys.push(...fresh.map((event) => event.key));
    if (fresh.length) {
      recipient.sections.push({
        theme: row.theme,
        label: labels.get(row.theme) || row.theme,
        events: fresh.slice(0, EVENTS_PER_THEME),
        more: Math.max(fresh.length - EVENTS_PER_THEME, 0),
      });
    }
  }
  return [...byUser.values()].filter((recipient) => recipient.sections.length);
}

function subjectFor(recipient: ThemeRecipient): string {
  const count = recipient.sections.reduce((total, section) => total + section.events.length + section.more, 0);
  if (recipient.sections.length > 1) {
    return `Du nouveau sur ${recipient.sections.length} thèmes que vous suivez`;
  }
  const [section] = recipient.sections;
  return count > 1 ? `${section.label} : ${count} nouveautés à l'Assemblée` : `${section.label} : du nouveau à l'Assemblée`;
}

function absolute(baseURL: string, url: string): string {
  return url.startsWith("/") ? `${baseURL}${url}` : url;
}

export function themeAlertEmail(config: AppConfig, recipient: ThemeRecipient): OutgoingEmail {
  const unsubscribeAll = unsubscribeUrl(config.baseURL, config.secret, recipient.userId);
  const html: string[] = [
    `<div style="font-family:Manrope,Arial,sans-serif;color:#0B122A;max-width:640px;line-height:1.5">`,
    `<p style="color:#0B122A;font-weight:800;font-size:16px">Hemiscope</p>`,
  ];
  const text: string[] = ["Hemiscope", ""];
  for (const section of recipient.sections) {
    const page = `${config.baseURL}/?theme=${encodeURIComponent(section.theme)}`;
    const stop = unsubscribeUrl(config.baseURL, config.secret, recipient.userId, `${THEME_PREFIX}${section.theme}`);
    html.push(`<h2 style="margin:24px 0 8px;font-size:20px">${escapeHtml(section.label)}</h2><ul style="margin:0;padding-left:20px">`);
    text.push(section.label);
    for (const event of section.events) {
      const when = [fmtDay(event.date), event.time].filter(Boolean).join(", ");
      const url = absolute(config.baseURL, event.url);
      html.push(
        `<li style="margin:0 0 10px"><strong>${escapeHtml(KIND_LABELS[event.kind])}</strong> · ${escapeHtml(when)}<br>` +
          `<a href="${escapeHtml(url)}" style="color:#0B122A">${escapeHtml(event.title)}</a>` +
          (event.detail && event.detail !== event.title ? `<br><small style="color:#4A5170">${escapeHtml(event.detail)}</small>` : "") +
          `</li>`,
      );
      text.push(`- ${KIND_LABELS[event.kind]} · ${when} : ${event.title}${event.detail && event.detail !== event.title ? ` (${event.detail})` : ""} ${url}`);
    }
    html.push("</ul>");
    if (section.more) {
      html.push(`<p style="margin:4px 0 0">Et ${section.more} autre${section.more > 1 ? "s" : ""} sur la page du thème.</p>`);
      text.push(`Et ${section.more} autre${section.more > 1 ? "s" : ""} sur la page du thème.`);
    }
    html.push(
      `<p style="margin:12px 0 0"><a href="${escapeHtml(page)}" style="display:inline-block;padding:8px 14px;border-radius:999px;background:#0B122A;color:#F4F7FF;text-decoration:none;font-weight:700">Voir le thème</a>` +
        ` <a href="${escapeHtml(stop)}" style="margin-left:12px;color:#4A5170;font-size:13px">Se désabonner de ce thème</a></p>`,
    );
    text.push(`Voir le thème : ${page}`, `Se désabonner de ce thème : ${stop}`, "");
  }
  html.push(
    `<hr style="margin:28px 0 12px;border:0;border-top:1px solid #D9DEEF">`,
    `<p style="color:#4A5170;font-size:12px">Vous recevez cet email parce que vous êtes abonné·e à des thèmes sur Hemiscope. ` +
      `Ordre du jour, auditions et scrutins publiés par l'Assemblée nationale ; thèmes attribués automatiquement (méthode sur hemiscope.fr/methode). ` +
      `<a href="${escapeHtml(unsubscribeAll)}" style="color:#4A5170">Ne plus recevoir aucune alerte</a>.</p></div>`,
  );
  text.push("--", `Vous recevez cet email parce que vous êtes abonné·e à des thèmes sur Hemiscope. Ne plus recevoir aucune alerte : ${unsubscribeAll}`);
  return {
    to: recipient.email,
    subject: subjectFor(recipient),
    html: html.join(""),
    text: text.join("\n"),
    headers: { "List-Unsubscribe": `<${unsubscribeAll}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

type SendOptions = {
  dryRun?: boolean;
  today?: string;
  send?: (config: AppConfig, email: OutgoingEmail) => Promise<void>;
  intervalMs?: number;
};

export async function sendThemeAlerts(
  config: AppConfig,
  db: Store,
  agenda: Agenda | null,
  analytics: Analytics | null,
  { dryRun = false, today = parisToday(), send = sendEmail, intervalMs = SEND_INTERVAL_MS }: SendOptions = {},
): Promise<ThemeAlertRun> {
  const recipients = collectThemeAlerts(db, agenda, analytics, today);
  const run: ThemeAlertRun = { day: today, recipients: recipients.length, sent: 0, failed: 0, preview: [] };
  const remember = db.prepare("INSERT OR IGNORE INTO theme_notices (user_id, event, sent_on) VALUES (?, ?, ?)");
  for (const recipient of recipients) {
    const email = themeAlertEmail(config, recipient);
    if (run.preview.length < PREVIEW_LIMIT) {
      run.preview.push({ email: recipient.email, subject: email.subject, themes: recipient.sections.map((section) => section.label) });
    }
    if (dryRun) {
      continue;
    }
    try {
      await send(config, email);
      for (const key of recipient.keys) {
        remember.run(recipient.userId, key, today);
      }
      run.sent += 1;
    } catch (error) {
      run.failed += 1;
      console.error(`Theme alert to user ${recipient.userId} failed:`, error);
    }
    if (intervalMs) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
  if (!dryRun) {
    db.prepare("DELETE FROM theme_notices WHERE sent_on < ?").run(addDays(today, -NOTICE_KEEP_DAYS));
  }
  return run;
}

const SEND_HOUR = 9;
const CHECK_INTERVAL_MS = 15 * 60 * 1000;

function parisHour(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" }).format(now));
}

// Claims today's run once, from 9 a.m. in Paris (after the morning agenda
// refresh): a restart or a second check the same day sends nothing.
export function claimDailyRun(db: Store, job: string, now = new Date()): string | null {
  if (parisHour(now) < SEND_HOUR) {
    return null;
  }
  const day = parisToday(now);
  const changes = db
    .prepare("INSERT INTO scheduled_runs (job, day) VALUES (?, ?) ON CONFLICT(job) DO UPDATE SET day = excluded.day WHERE day < excluded.day")
    .run(job, day).changes;
  return Number(changes) > 0 ? day : null;
}

export function startThemeAlerts(
  config: AppConfig,
  db: Store,
  open: () => Promise<{ agenda: Agenda | null; analytics: Analytics | null }>,
): void {
  if (!config.hasMailer || config.isTest) {
    return;
  }
  const check = async () => {
    const day = claimDailyRun(db, "theme-alerts");
    if (!day) {
      return;
    }
    try {
      const { agenda, analytics } = await open();
      const run = await sendThemeAlerts(config, db, agenda, analytics, { today: day });
      console.log(`Theme alerts for ${day}: ${run.recipients} account(s), sent ${run.sent}, failed ${run.failed}.`);
    } catch (error) {
      console.error("Theme alerts failed:", (error as Error).message);
    }
  };
  setInterval(() => void check(), CHECK_INTERVAL_MS).unref();
  void check();
}
