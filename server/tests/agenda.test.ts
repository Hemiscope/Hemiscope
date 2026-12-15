import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { addDays, Agenda, agendaView, downloadAgenda, hearingList, openAgenda, parisToday } from "../src/agenda.ts";
import { renderAgenda, renderAgendaTeaser } from "../src/agenda-page.ts";
import { escapeHtml } from "../src/mailer.ts";
import { openAnalytics } from "../src/analytics.ts";
import { loadConfig } from "../src/config.ts";
import { loadDashboardData } from "../src/data.ts";
import { analyticsFixturePath, startTestApp } from "./helpers.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCHEMA = readFileSync(path.join(ROOT, "agenda_schema.sql"), "utf8");
const BUNDLE = path.join(ROOT, "server", "fixtures", "dashboard-data.json");

// Dates relative to today, since the pages read the agenda from today on.
function buildAgendaFixture(today: string): string {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-agenda-")), "agenda.sqlite");
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  const tomorrow = addDays(today, 1);
  const later = addDays(today, 2);
  const meta = {
    built_at: "2026-11-17T05:40:00Z",
    last_confirmed_sitting: tomorrow,
    counts: { sittings: 3, committee_meetings: 2 },
  };
  const insertMeta = db.prepare("INSERT INTO meta VALUES (?, ?)");
  for (const [key, value] of Object.entries(meta)) {
    insertMeta.run(key, JSON.stringify(value));
  }
  const meeting = db.prepare(`INSERT INTO meetings VALUES (${Array(16).fill("?").join(", ")})`);
  const sitting = (uid: string, day: string, organType = "ASSEMBLEE") =>
    meeting.run(uid, "seance", "confirme", day, `${day}T15:00:00+01:00`, "", "PO1", "Assemblée nationale", "AN", organType, "", "", "50", 1, 1, "[]");
  sitting("RUANR5L17S2026IDS1", tomorrow);
  sitting("RUANR5L17S2026IDS0", addDays(today, -1));
  sitting("RUSNR5L17S2026IDS9", tomorrow, "SENAT");
  // A later, unconfirmed sitting that comes back to a text already on the agenda.
  meeting.run("RUANR5L17S2026IDS2", "seance", "eventuel", later, `${later}T21:30:00+01:00`, "", "PO1", "Assemblée nationale", "AN", "ASSEMBLEE", "", "", "50", 0, 1, "[]");
  const topics = JSON.stringify(["– Audition du directeur", "Examen du rapport", "Nomination", "Questions diverses"]);
  meeting.run("RUANR5L17S2026IDC1", "commission", "confirme", later, `${later}T09:30:00+01:00`, "", "PO2", "Commission des affaires sociales", "Affaires sociales", "COMPER", "", "", "", 0, 1, topics);
  meeting.run("RUANR5L17S2026IDC2", "commission", "annule", later, `${later}T11:00:00+01:00`, "", "PO2", "Commission des affaires sociales", "Affaires sociales", "COMPER", "", "", "", 0, 0, "[]");
  meeting.run("RUANR5L17S2026IDC3", "commission", "confirme", later, `${later}T13:00:00+01:00`, "", "PO3", "Groupe d'amitié France-Italie", "Italie", "GA", "", "", "", 0, 0, "[\"Déjeuner\"]");

  const yesterday = addDays(today, -1);
  meeting.run("RUANR5L17S2026IDC4", "commission", "confirme", yesterday, `${yesterday}T16:30:00+01:00`, "", "PO4",
    "Commission d’enquête sur les effets psychologiques de TikTok sur les mineurs", "TikTok", "CNPE", "", "CRCANR5L17S2026PO4N012", "", 1, 0, "[]");
  const hearing = db.prepare("INSERT INTO hearings VALUES (?, ?, ?, ?)");
  const hearingTheme = db.prepare("INSERT INTO hearing_themes VALUES (?, ?)");
  hearing.run("RUANR5L17S2026IDC1", JSON.stringify(["Audition du directeur"]), JSON.stringify([{ id: "sante", label: "Santé" }]), "objet");
  hearingTheme.run("sante", "RUANR5L17S2026IDC1");
  hearing.run("RUANR5L17S2026IDC2", JSON.stringify(["Audition annulée"]), "[]", "");
  hearing.run("RUANR5L17S2026IDC4", JSON.stringify(["Table ronde <b>plateformes</b> :", "M. Un, directeur"]),
    JSON.stringify([{ id: "famille-enfance", label: "Famille et enfance" }]), "organe");
  hearingTheme.run("famille-enfance", "RUANR5L17S2026IDC4");
  const before = addDays(today, -3);
  meeting.run("RUANR5L17S2026IDC5", "commission", "confirme", before, `${before}T10:00:00+01:00`, "", "PO9", "", "", "", "", "", "", 0, 0, "[]");
  hearing.run("RUANR5L17S2026IDC5", JSON.stringify(["Audition de M. Sans Sujet"]), "[]", "");

  const item = db.prepare("INSERT INTO agenda_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  item.run("PT1", "RUANR5L17S2026IDS1", 1, "confirme", "Questions au Gouvernement", "Questions au Gouvernement", "", "", "");
  item.run("PT2", "RUANR5L17S2026IDS1", 2, "confirme", "Suite de la discussion", "Suite de la discussion de la proposition de loi <b>fin de vie</b>", "", "ODJPR", "");
  item.run("PT3", "RUANR5L17S2026IDS1", 3, "eventuel", "Vote solennel", "Vote solennel sur le projet de loi nouveau", "procédure d'examen simplifiée-Article 103", "", "");
  item.run("PT4", "RUANR5L17S2026IDS1", 4, "supprime", "Discussion", "Point retiré", "", "", "");
  item.run("PT0", "RUANR5L17S2026IDS0", 1, "confirme", "Discussion", "Hier", "", "", "");
  item.run("PT5", "RUANR5L17S2026IDS2", 1, "confirme", "Suite de la discussion", "Suite de la discussion de la proposition de loi relative à la fin de vie", "", "", "");
  const link = db.prepare("INSERT INTO agenda_item_dossiers VALUES (?, ?, ?)");
  link.run("PT2", "DLR1", "Fin de vie");
  link.run("PT3", "DLR2", "Texte nouveau");
  link.run("PT0", "DLR3", "Hier");
  link.run("PT5", "DLR1", "Fin de vie");
  const dossier = db.prepare(`INSERT INTO dossiers VALUES (${Array(13).fill("?").join(", ")})`);
  dossier.run("DLR1", "Fin de vie", "proposition", "assemblee", "Proposition de loi ordinaire", "2025-03-04", "PO2", "Affaires sociales",
    "PA10", "Mme Anne Exemple", "LFI_NFP", 2, JSON.stringify([{ id: "fin-de-vie", label: "Fin de vie" }]));
  dossier.run("DLR2", "Texte nouveau", "projet", "senat", "Projet de loi ordinaire", "2025-10-01", "", "", "", "", "", 0, "[]");
  db.close();
  return file;
}

describe("agenda view", () => {
  const today = "2026-11-17";
  const agenda = openAgenda(buildAgendaFixture(today));
  const analytics = openAnalytics(analyticsFixturePath());
  assert.ok(agenda && analytics);
  const view = agendaView(agenda, analytics, today);

  test("keeps the Assembly's announced sittings and confirmed committee meetings", () => {
    assert.deepEqual(view.days.map((day) => day.date), ["2026-11-18", "2026-11-19"]);
    const [sittingDay, committeeDay] = view.days;
    assert.equal(sittingDay.sittings.length, 1);
    assert.deepEqual(sittingDay.sittings[0].items.map((entry) => entry.uid), ["PT1", "PT2", "PT3"]);
    assert.equal(sittingDay.sittings[0].items[2].state, "eventuel");
    assert.deepEqual(committeeDay.committees.map((entry) => entry.uid), ["RUANR5L17S2026IDC1"]);
    assert.equal(committeeDay.committees[0].topics.length, 4);
  });

  test("describes each text once, with what Hemiscope already holds on it", () => {
    assert.deepEqual(view.dossiers.map((card) => card.uid), ["DLR1", "DLR2"]);
    const [known, fresh] = view.dossiers;
    assert.equal(known.author?.name, "Mme Anne Exemple");
    assert.equal(known.memory?.speeches, 3);
    assert.equal(known.memory?.votes, 3);
    assert.deepEqual(known.memory?.keyVotes.map((vote) => vote.number), [101]);
    assert.deepEqual(known.themes, [{ id: "fin-de-vie", label: "Fin de vie", speeches: 3, keyVotes: 1 }]);
    assert.deepEqual(fresh.memory, { speeches: 0, sittings: 0, lastDate: "", votes: 0, keyVotes: [] });
    assert.equal(view.memorySince, analytics.meta.firstDate);
  });

  test("renders facts only, escaped", () => {
    const html = renderAgenda(view, loadDashboardData(BUNDLE));
    assert.match(html, /Suite de la discussion de la proposition de loi &lt;b&gt;fin de vie&lt;\/b&gt;/);
    assert.match(html, /Inscription éventuelle/);
    assert.match(html, /<span class="tag tag-lavande">Vote solennel<\/span>/);
    assert.match(html, /<span class="tag tag-line">Procédure d&#39;examen simplifiée \(article 103\)<\/span>/);
    assert.match(html, /Proposition de loi de Mme Anne Exemple \(<abbr title="[^"]+">LFI-NFP<\/abbr>\) et 2 autres auteurs, déposée le 4 mars 2025/);
    assert.match(html, /Projet de loi du Gouvernement, examiné d’abord par le Sénat, déposé le 1er octobre 2025/);
    assert.match(html, /3 interventions sur ce texte/);
    assert.match(html, /scrutin n° 101/);
    assert.match(html, /Aucune intervention ni aucun scrutin en séance rattachés à ce texte/);
    assert.match(html, /<strong title="Commission des affaires sociales">Affaires sociales<\/strong>/);
    assert.match(html, /et 1 autre point/);
    assert.doesNotMatch(html, /Point retiré|Hier/);
  });

  test("puts the day first, then each point with its time, short title and official title", () => {
    const html = renderAgenda(view, loadDashboardData(BUNDLE));
    const tomorrow = '<section class="agenda-day" id="jour-2026-11-18"';
    assert.ok(html.includes(tomorrow), "one block per day, with its anchor");
    assert.match(html, /<h3 class="agenda-day-title"[^>]*>Mercredi 18 novembre<\/h3>/);
    assert.match(html, /<a href="#jour-2026-11-18">Mercredi 18 novembre<\/a>/, "a list of the days leads to each one");
    assert.match(html, /<p class="agenda-time">15 h<\/p>/);
    // The short title (the dossier's) above the official one, kept whole in the page.
    assert.match(html, /<p class="agenda-item-short">Fin de vie<\/p>\s*<p class="agenda-item-subject">Suite de la discussion de la proposition de loi &lt;b&gt;fin de vie&lt;\/b&gt;<\/p>/);
    // Status in words, as tags.
    assert.match(html, /<span class="tag tag-line">Séance éventuelle<\/span>/);
    assert.match(html, /<span class="tag tag-line">Retransmise<\/span>/);
  });

  test("links each text once, the first time it comes up; later mentions name it", () => {
    const html = renderAgenda(view, loadDashboardData(BUNDLE));
    const count = (pattern: RegExp) => (html.match(pattern) || []).length;
    assert.equal(count(/Le texte et ce qui en a déjà été dit/g), 2, "once for each of the two texts");
    assert.equal(count(/<a [^>]*href="#texte-DLR1"[^>]*>Le texte et ce qui en a déjà été dit<\/a>/g), 1);
    assert.match(html, /<a class="agenda-item-short" href="#texte-DLR1">Fin de vie<\/a>/, "the second mention links its short title");
    assert.ok(html.indexOf(">Le texte et ce qui en a déjà été dit<") < html.indexOf('class="agenda-item-short" href="#texte-DLR1"'));
  });

  test("keeps the source and update date on top, and the warning at the foot of the sittings", () => {
    const html = renderAgenda(view, loadDashboardData(BUNDLE));
    assert.match(html, /Ordre du jour publié par l’Assemblée nationale, mis à jour le 17 novembre 2026 à 6 h 40\. Les séances sont annoncées jusqu’au 18 novembre 2026\./);
    const warning = html.indexOf("peut changer jusqu’à la séance : un point « éventuel » n’est pas encore confirmé");
    assert.ok(warning > html.indexOf('id="jour-2026-11-19"'), "after the last day");
    assert.ok(warning < html.indexOf("Les textes au programme"), "still within the sittings block");
    assert.ok(html.indexOf("Ordre du jour publié") < html.indexOf('id="jour-2026-11-18"'));
  });
});

describe("hearings", () => {
  const today = "2026-11-17";
  const agenda = openAgenda(buildAgendaFixture(today));
  assert.ok(agenda);

  test("lists held and announced hearings, newest first, with their source", () => {
    const list = hearingList(agenda, today);
    assert.ok(list);
    assert.equal(list.total, 3);
    assert.deepEqual(list.hearings.map((entry) => entry.uid), ["RUANR5L17S2026IDC1", "RUANR5L17S2026IDC4", "RUANR5L17S2026IDC5"]);
    const [coming, held, unnamed] = list.hearings;
    // An organ the Assembly does not publish: a committee working group.
    assert.equal(unnamed.organ, "");
    assert.equal(unnamed.organKind, "Groupe de travail de commission (nom non publié)");
    assert.equal(coming.upcoming, true);
    assert.equal(coming.reportUrl, "");
    assert.equal(coming.sourceUrl, "https://www.assemblee-nationale.fr/dyn/opendata/RUANR5L17S2026IDC1.json");
    assert.deepEqual(coming.themes, [{ id: "sante", label: "Santé" }]);
    assert.equal(held.upcoming, false);
    assert.equal(held.organ, "Commission d’enquête sur les effets psychologiques de TikTok sur les mineurs");
    assert.equal(held.organKind, "Commission d’enquête");
    assert.equal(held.themeSource, "organe");
    assert.equal(held.video, true);
    assert.equal(held.reportUrl, "https://www.assemblee-nationale.fr/dyn/opendata/CRCANR5L17S2026PO4N012.html");
    assert.deepEqual(held.lines, ["Table ronde <b>plateformes</b> :", "M. Un, directeur"]);
  });

  test("filters by theme and by words, and pages", () => {
    assert.deepEqual(hearingList(agenda, today, { theme: "famille-enfance" })?.hearings.map((entry) => entry.uid), ["RUANR5L17S2026IDC4"]);
    assert.equal(hearingList(agenda, today, { theme: "energie" })?.total, 0);
    // « Sans thème »: the hearings whose lines and organ name no theme.
    assert.deepEqual(hearingList(agenda, today, { noTheme: true })?.hearings.map((entry) => entry.uid), ["RUANR5L17S2026IDC5"]);
    assert.deepEqual(hearingList(agenda, today, { query: "TikTok" })?.hearings.map((entry) => entry.uid), ["RUANR5L17S2026IDC4"]);
    assert.deepEqual(hearingList(agenda, today, { query: "directeur plateformes" })?.hearings.map((entry) => entry.uid), ["RUANR5L17S2026IDC4"]);
    const page = hearingList(agenda, today, { offset: 1, limit: 1 });
    assert.equal(page?.total, 3);
    assert.deepEqual(page?.hearings.map((entry) => entry.uid), ["RUANR5L17S2026IDC4"]);
  });

  test("an agenda built before hearings has none to list", () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-agenda-old-")), "agenda.sqlite");
    const db = new DatabaseSync(file);
    db.exec(SCHEMA.replace(/CREATE TABLE hearings[\s\S]*$/, ""));
    db.prepare("INSERT INTO meta VALUES ('built_at', '\"x\"')").run();
    db.close();
    const old = openAgenda(file);
    assert.ok(old);
    assert.equal(hearingList(old, today), null);
  });
});

describe("agenda download", () => {
  const source = buildAgendaFixture("2026-11-17");
  const respond = (body: Uint8Array, status = 200) => async () => new Response(body, { status });

  test("replaces the file once the download reads back as an agenda", async () => {
    const dest = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-agenda-dl-")), "agenda.sqlite");
    await downloadAgenda("https://example.org/agenda.sqlite.gz", dest, respond(gzipSync(readFileSync(source))));
    assert.equal(openAgenda(dest)?.meta.builtAt, "2026-11-17T05:40:00Z");
  });

  test("creates the cache directory on a fresh instance", async () => {
    const dest = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-agenda-dl-")), "cache", "agenda.sqlite");
    await downloadAgenda("https://example.org/agenda.sqlite.gz", dest, respond(gzipSync(readFileSync(source))));
    assert.equal(openAgenda(dest)?.meta.builtAt, "2026-11-17T05:40:00Z");
  });

  test("keeps the current file when the download is not an agenda", async () => {
    const dest = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-agenda-dl-")), "agenda.sqlite");
    writeFileSync(dest, readFileSync(source));
    const before = statSync(dest).size;
    await assert.rejects(downloadAgenda("https://example.org/a.gz", dest, respond(gzipSync(Buffer.from("not a database")))));
    await assert.rejects(downloadAgenda("https://example.org/a.gz", dest, respond(new Uint8Array(), 503)), /HTTP 503/);
    assert.equal(statSync(dest).size, before);
    assert.equal(existsSync(`${dest}.download`), false);
  });
});

describe("agenda configuration", () => {
  test("downloads only from https, and into the instance cache, never the data disk", () => {
    const base = {
      NODE_ENV: "test",
      DATA_DIR: mkdtempSync(path.join(os.tmpdir(), "hemiscope-cfg-")),
      CACHE_DIR: mkdtempSync(path.join(os.tmpdir(), "hemiscope-cache-")),
    };
    assert.equal(loadConfig(base).agendaUrl, "");
    const config = loadConfig({ ...base, AGENDA_DB_URL: "https://example.org/agenda.sqlite.gz" });
    assert.equal(config.agendaPath, path.join(base.CACHE_DIR, "agenda.sqlite"));
    assert.equal(config.geoipPath, path.join(base.CACHE_DIR, "geoip.mmdb"));
    assert.equal(config.cacheDir, base.CACHE_DIR);
    assert.equal(loadConfig({ ...base, AGENDA_DB_URL: "off" }).agendaUrl, "");
    assert.throws(() => loadConfig({ ...base, AGENDA_DB_URL: "http://example.org/a.gz" }), /https/);
  });

  test("the instance cache defaults to server/cache, apart from the data directory", () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "hemiscope-cfg-"));
    const config = loadConfig({ NODE_ENV: "test", DATA_DIR: dataDir, AGENDA_DB_URL: "https://example.org/a.gz" });
    assert.equal(config.cacheDir, path.join(ROOT, "server", "cache"));
    assert.equal(config.agendaPath, path.join(ROOT, "server", "cache", "agenda.sqlite"));
    assert.equal(config.geoipPath, path.join(ROOT, "server", "cache", "geoip.mmdb"));
    assert.equal(config.sqlitePath, path.join(dataDir, "auth.sqlite"));
  });
});

// The fixture agenda with DLR1 renamed to a dossier the analytics fixture holds.
function agendaWithKnownDossier(today: string): string {
  const file = buildAgendaFixture(today);
  const db = new DatabaseSync(file);
  db.prepare("UPDATE agenda_item_dossiers SET dossier_uid = 'DLR5L17N1' WHERE dossier_uid = 'DLR1'").run();
  db.prepare("UPDATE dossiers SET uid = 'DLR5L17N1' WHERE uid = 'DLR1'").run();
  db.close();
  return file;
}

describe("links to the text pages", () => {
  const today = "2026-11-17";
  // Its own handle: openAgenda keeps a single one, which the other suites use.
  const agenda = new Agenda(agendaWithKnownDossier(today));
  const analytics = openAnalytics(analyticsFixturePath());
  assert.ok(analytics);
  const view = agendaView(agenda, analytics, today);
  const bundle = loadDashboardData(BUNDLE);

  test("a text has a page only when its dossier is in the analytics base", () => {
    assert.deepEqual(view.dossiers.map((card) => [card.uid, card.hasPage]), [["DLR5L17N1", true], ["DLR2", false]]);
    const alone = agendaView(agenda, null, today);
    assert.ok(alone.dossiers.every((card) => !card.hasPage), "no analytics, no page");
  });

  test("the agenda leads to the text page when there is one, to its card otherwise", () => {
    const html = renderAgenda(view, bundle);
    assert.match(html, /<a class="agenda-item-link" href="\/texte\/DLR5L17N1">Le texte et ce qui en a déjà été dit<\/a>/);
    assert.match(html, /<a class="agenda-item-short" href="\/texte\/DLR5L17N1">Fin de vie<\/a>/);
    assert.match(html, /<h3><a href="\/texte\/DLR5L17N1">Fin de vie<\/a><\/h3>/, "the card's title leads to the page");
    assert.match(html, /<a class="agenda-item-link" href="#texte-DLR2">/);
    assert.match(html, /<h3>Texte nouveau<\/h3>/);
    assert.doesNotMatch(html, /\/texte\/DLR2/);
  });

  test("the home page leads to the text page when there is one, to the agenda otherwise", () => {
    const week = renderAgendaTeaser(view, bundle);
    assert.match(week, /<h3[^>]*><a href="\/texte\/DLR5L17N1">Fin de vie<\/a><\/h3>/);
    assert.match(week, /<h3[^>]*><a href="\/agenda#texte-DLR2">Texte nouveau<\/a><\/h3>/);
  });
});

describe("agenda pages", () => {
  test("/agenda and the home page show the coming texts, without metering", async () => {
    const app = await startTestApp({}, { AGENDA_DB_PATH: buildAgendaFixture(parisToday()) });
    const page = await app.request("/agenda");
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /Les textes au programme/);
    assert.match(html, /id="texte-DLR1"/);
    const home = await (await app.request("/")).text();
    const week = home.match(/<section[^>]*data-feature="agenda"[\s\S]*?<\/section>/)?.[0] || "";
    assert.match(week, /Ce qu’il se passe à l’Assemblée cette semaine/);
    assert.match(week, /<h3[^>]*><a href="\/agenda#texte-DLR1">Fin de vie<\/a><\/h3>/);
    assert.match(week, /<span class="home-tag">Proposition de loi<\/span>/);
    assert.match(week, /<span class="home-tag home-tag-line">Fin de vie<\/span>/);
    assert.match(week, /Mme Anne Exemple/);
    assert.match(week, /<time datetime="\d{4}-\d{2}-\d{2}">/);
    assert.match(week, /2 textes sont inscrits/);
    assert.match(week, /href="\/agenda"/);
    const quota = await (await app.request("/api/quota")).json();
    assert.equal(quota.quota.used, 0);
  });

  test("/api/auditions lists hearings without metering, and refuses a malformed theme", async () => {
    const app = await startTestApp({}, { AGENDA_DB_PATH: buildAgendaFixture(parisToday()) });
    const response = await app.request("/api/auditions?theme=sante");
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.total, 1);
    assert.equal(payload.hearings[0].uid, "RUANR5L17S2026IDC1");
    assert.equal((await app.request("/api/auditions?theme=../x")).status, 400);
    const none = await (await app.request("/api/auditions?theme=sans-theme")).json();
    assert.deepEqual(none.hearings.map((entry: { uid: string }) => entry.uid), ["RUANR5L17S2026IDC5"]);
    const quota = await (await app.request("/api/quota")).json();
    assert.equal(quota.quota.used, 0);
  });

  test("/api/auditions says so when the agenda is missing", async () => {
    const app = await startTestApp({}, { AGENDA_DB_PATH: path.join(os.tmpdir(), "hemiscope-no-agenda.sqlite") });
    assert.equal((await app.request("/api/auditions")).status, 503);
  });

  test("say so when the agenda is missing", async () => {
    const app = await startTestApp({}, { AGENDA_DB_PATH: path.join(os.tmpdir(), "hemiscope-no-agenda.sqlite") });
    assert.match(await (await app.request("/agenda")).text(), /L’agenda n’est pas disponible/);
    assert.doesNotMatch(await (await app.request("/")).text(), /data-feature="agenda"/);
  });

  test("the home page says so when no text is on the agenda this week", async () => {
    const empty = buildAgendaFixture("2020-01-01");
    const app = await startTestApp({}, { AGENDA_DB_PATH: empty });
    const home = await (await app.request("/")).text();
    const week = home.match(/<section[^>]*data-feature="agenda"[\s\S]*?<\/section>/)?.[0] || "";
    assert.match(week, /Aucun texte n’est inscrit en séance publique/);
    assert.match(week, /href="\/agenda"/);
  });

  test("long official titles stay whole for screen readers, the clamp is visual only", () => {
    const today = "2026-11-17";
    const agenda = openAgenda(buildAgendaFixture(today));
    assert.ok(agenda);
    const view = agendaView(agenda, null, today, { days: 7, committeeDays: 0 });
    const long = "Projet de loi autorisant l’approbation de l’avenant à la convention entre le Gouvernement de la République française et un autre Gouvernement ".repeat(3).trim();
    view.dossiers[1] = { ...view.dossiers[1], title: long };
    const html = renderAgendaTeaser(view, null);
    assert.ok(html.includes(`>${escapeHtml(long)}</a>`), "the link carries the full title");
    assert.match(html, /class="home-bill-title"/);
  });
});
