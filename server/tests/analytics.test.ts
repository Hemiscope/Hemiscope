import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Analytics, PeriodError, reportUrl, VOTE_PAGE_CACHE_LIMIT, voteKind } from "../src/analytics.ts";
import { median, rankAmong, wordingStandouts, WORDING_KEYS } from "../src/flavor.ts";
import { ALICES, BOB, CARLA } from "./analytics-fixture.ts";
import { analyticsFixturePath, phantomDeputiesFixture, PLANNED, plannedDossierFixture, REJECTED, rejectedDossierFixture } from "./helpers.ts";

const analytics = new Analytics(analyticsFixturePath());

test("periods default to the whole corpus and clamp to it", () => {
  assert.deepEqual(analytics.period(), {
    from: "2025-01",
    to: "2025-06",
    firstDay: "2025-01-01",
    lastDay: "2025-06-31",
    isAll: true,
  });
  const clamped = analytics.period("2024-01", "2025-02");
  assert.equal(clamped.from, "2025-01");
  assert.equal(clamped.isAll, false);
  assert.throws(() => analytics.period("2025-1", "2025-02"), PeriodError);
  assert.throws(() => analytics.period("2025-05", "2025-02"), PeriodError);
  assert.throws(() => analytics.period("2030-01", "2030-02"), PeriodError);
});

test("distinctive phrases come with the counts behind them", () => {
  const person = analytics.politician(ALICES[0], analytics.period());
  assert.ok(person);
  const distinctive = person.words.distinctive["2"];
  assert.deepEqual(
    { ...distinctive[0], z: undefined },
    { ngram: "justice fiscale", count: 12, rest: 1, sittings: 3, ratio: null, z: undefined },
    "said once elsewhere: no ratio, one use more or less would change it entirely",
  );
  assert.ok((distinctive[0].z ?? 0) > 0);
  assert.ok(!distinctive.some((row) => row.ngram === "projet loi"), "a phrase everyone says is not distinctive");
});

test("a phrase said in fewer than three sittings is not distinctive", () => {
  const unigrams = (from?: string, to?: string) =>
    (analytics.politician(BOB, analytics.period(from, to))?.words.distinctive["1"] || []).map((row) => row.ngram);
  assert.ok(unigrams().includes("sécurité"), "three sittings over the legislature");
  assert.ok(!unigrams("2025-02", "2025-02").includes("sécurité"), "two sittings in February");
});

test("a politician's view is limited to the period", () => {
  const march = analytics.politician(ALICES[0], analytics.period("2025-03", "2025-03"));
  assert.ok(march);
  assert.equal(march.activity.speeches, 3);
  assert.deepEqual(
    march.themes.map((theme) => [theme.id, theme.share]),
    [
      ["fin-de-vie", 1],
      ["social", 1],
    ],
  );
  assert.equal(march.excerpts.length, 3);
  assert.match(march.excerpts[0].url, /comptes-rendus\/seance\//);
  const june = analytics.politician(ALICES[0], analytics.period("2025-06", "2025-06"));
  assert.equal(june?.activity.speeches, 0);
  assert.deepEqual(june?.excerpts, []);
});

test("activity rank compares deputies only", () => {
  const top = analytics.politician(ALICES[0], analytics.period());
  assert.ok((top?.activity.moreActiveThan || 0) > 0.8);
  const minister = analytics.politician(CARLA, analytics.period());
  assert.equal(minister?.activity.moreActiveThan, null);
  assert.equal(minister?.roles[0].party, "GOUV");
});

test("group positions come from the tallies and deviations are flagged", () => {
  const rebel = analytics.politician(ALICES[11], analytics.period());
  assert.ok(rebel);
  const key = rebel.votes.list.find((vote) => vote.number === 101);
  assert.ok(key);
  assert.equal(key.groupPosition, "pour", "the declared 'contre' contradicts 11 votes for");
  assert.equal(key.position, "contre");
  assert.equal(key.deviates, true);
  assert.equal(rebel.votes.deviations[0].number, 101);
  assert.match(key.url, /\/scrutins\/101$/);

  const loyal = analytics.politician(ALICES[1], analytics.period());
  assert.equal(loyal?.votes.withGroup, loyal?.votes.comparable);
});

test("censure motions: a group supports it when most members sign", () => {
  const signer = analytics.politician(ALICES[0], analytics.period());
  const censure = signer?.votes.list.find((vote) => vote.number === 102);
  assert.equal(censure?.groupPosition, "pour");
  assert.equal(censure?.deviates, false);
  const bob = analytics.politician(BOB, analytics.period());
  assert.equal(bob?.votes.list.find((vote) => vote.number === 101)?.groups.RN, "contre");
  assert.equal(bob?.votes.absentKey, 0, "not signing a censure motion is not an absence");
  assert.equal(bob?.votes.keyVotesHeld, 1, "censure motions are not counted among the key votes held");
  const nonSigner = analytics.politician(ALICES[8], analytics.period());
  assert.ok(!nonSigner?.votes.list.some((vote) => vote.number === 102));
});

test("theme filter narrows votes and excerpts", () => {
  const person = analytics.politician(ALICES[0], analytics.period(), "securite");
  assert.ok(person);
  assert.equal(person.votes.themeVotes, 1);
  assert.deepEqual(
    person.votes.list.map((vote) => vote.number),
    [103],
  );
  assert.equal(person.votes.deviations[0].number, 103);
  assert.deepEqual(person.excerpts, []);
});

test("theme view: who talks about it, key votes, stances", () => {
  const theme = analytics.theme("fin-de-vie", analytics.period());
  assert.ok(theme);
  assert.equal(theme.stats.speeches, 3);
  assert.equal(theme.ownership[0].party, "LFI_NFP");
  assert.ok(theme.ownership[0].lift > 1);
  assert.deepEqual(Object.keys(theme.politicianScores), [ALICES[0]]);
  assert.equal(theme.keyVotes[0].groups.LFI_NFP, "pour");
  assert.equal(theme.stances[0].party, "LFI_NFP");
  assert.equal(theme.stances[0].level, "favorable");
  assert.equal(analytics.theme("unknown", analytics.period()), null);
});

test("party view: cohesion and distinctive phrases", () => {
  const party = analytics.party("LFI_NFP", analytics.period());
  assert.ok(party);
  assert.equal(party.stats.members, 12);
  assert.ok(party.cohesion && party.cohesion.share > 0.9 && party.cohesion.share < 1);
  assert.ok(Object.values(party.words.distinctive).flat().every((row) => (row.z || 0) >= 1.96));
  assert.equal(analytics.party("RN", analytics.period())?.words.distinctive["1"][0]?.ngram, "sécurité");
  assert.equal(analytics.party("NOPE", analytics.period()), null);
});

test("assembly view: chamber sizes follow the period", () => {
  const all = analytics.assembly(analytics.period());
  const june = analytics.assembly(analytics.period("2025-06", "2025-06"));
  assert.deepEqual(all.chamber[BOB], [3, 360]);
  assert.deepEqual(june.chamber[BOB], [1, 120]);
  assert.deepEqual(june.chamber[ALICES[0]], [0, 0]);
  assert.equal(all.totals.speeches, 19);
  assert.equal(all.words.common["2"][0].ngram, "projet loi");
  assert.equal(june.words.common["1"][0].ngram, "sécurité");
});

test("interruptions, applause and wording stay counts, placed among the others", () => {
  const person = analytics.politician(ALICES[0], analytics.period());
  assert.ok(person?.flavor);
  const interruptions = person.flavor.interruptions;
  assert.equal(interruptions.count, 10);
  // 4 sittings with a speech, 10 with an interruption.
  assert.equal(interruptions.sittings, 14);
  assert.equal(interruptions.perSitting, 10 / 14);
  // Bob interrupts 10 times in 13 sittings: more often than Alice.
  assert.deepEqual(interruptions.rank, { higher: 1, lower: 0, pool: 2 });
  assert.equal(interruptions.favorites[0].quote, "C'est une blague !");
  assert.equal(interruptions.favorites[0].count, 4);
  assert.equal(interruptions.favorites[0].sittings, 4);

  const applause = person.flavor.applause;
  assert.ok(applause);
  // Applause from an ally (SOC) is not counted; "Bravo !" is counted, not quoted.
  assert.equal(applause.count, 3);
  assert.deepEqual(applause.rank, { higher: 0, lower: 1, pool: 2 });
  assert.deepEqual(
    applause.moments.map((row) => row.quote),
    ["Nous tiendrons bon jusqu'au bout.", "Nous refusons ce texte injuste et brutal."],
  );
  assert.equal(applause.moments[0].detail, "Applaudissements sur tous les bancs.");
  assert.equal("name" in applause.moments[0], false);

  assert.equal(person.flavor.named[0].id, BOB);
  assert.equal(person.flavor.named[0].count, 3);
  assert.match(person.flavor.wording.sentence, /obligations/);
  // One deputy with enough words is no basis for a comparison.
  assert.deepEqual(person.flavor.wording.standouts, []);
  assert.equal(analytics.politician(ALICES[0], analytics.period("2025-01", "2025-01"))?.flavor?.interruptions.favorites.length, 0);
  // Carla is in the government: never ranked.
  assert.equal(analytics.politician(CARLA, analytics.period())?.flavor?.interruptions.rank, null);

  const party = analytics.party("LFI_NFP", analytics.period());
  assert.equal(party?.flavor?.interruptions.count, 10);
  assert.equal(party?.flavor?.interruptions.perMember, 10 / 12);
  assert.deepEqual(party?.flavor?.interruptions.rank, { higher: 1, lower: 0, pool: 2 });
  assert.equal(party?.flavor?.interruptions.favorites[0].quote, "C'est une blague !");
  assert.equal(party?.flavor?.applause?.count, 3);
  assert.equal(party?.flavor?.applause?.moments[0].name, "M. Alice 0");
  assert.deepEqual(
    party?.flavor?.wording.standouts.map((row) => row.key),
    ["obligation", "nous", "possibility"],
  );
});

test("palmarès: deputies ranked per sitting and in all, as deputies only", () => {
  const palmares = analytics.assembly(analytics.period()).palmares;
  assert.ok(palmares);
  // Only Alice 0 and Bob are present in 10 sittings.
  assert.equal(palmares.deputies, 2);
  const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id);
  // Bob interrupted once more as a minister: not counted, nor that sitting.
  const bob = palmares.interruptions.total.find((row) => row.id === BOB);
  assert.deepEqual([bob?.count, bob?.sittings], [10, 13]);
  assert.deepEqual(ids(palmares.interruptions.perSitting), [BOB, ALICES[0]]);
  assert.equal(palmares.interruptions.perSitting[1].perSitting, 10 / 14);
  // Applause from another camp, camp by camp; a camp with no applause is empty.
  assert.deepEqual(
    palmares.crossCamp?.map((row) => [row.camp, ids(row.total)]),
    [["NFP", [ALICES[0]]], ["LIOT", []], ["Ensemble", []], ["DR", []], ["RN-UDR", []]],
  );
  assert.equal(palmares.crossCamp?.[0].total[0].count, 3);
  // Applauded by their own camp only: Bob twice, Alice once (by SOC).
  assert.deepEqual(palmares.ownCamp?.total.map((row) => [row.id, row.count]), [[BOB, 2], [ALICES[0], 1]]);
  // Protests from another camp; the RN's own exclamations are not counted.
  assert.deepEqual(palmares.protests?.total.map((row) => [row.id, row.count]), [[BOB, 2], [ALICES[0], 1]]);
  // Protest rows never count as applause.
  assert.equal(analytics.politician(ALICES[0], analytics.period())?.flavor?.applause?.count, 3);
  // No group gave enough applause to be ranked in this small corpus.
  assert.deepEqual(palmares.givers, []);
});

test("a wording rate stands out only at the edges of the chamber", () => {
  const chamber = { words: 100000, negation: 1000, obligation: 300, possibility: 300, je: 500, nous: 500, vous: 800 };
  const pools = Object.fromEntries(
    WORDING_KEYS.map((key) => [key, Array.from({ length: 30 }, (_, index) => 5 + index * 0.2)]),
  ) as Record<(typeof WORDING_KEYS)[number], number[]>;
  // 12 négations per 1 000 words is above the pool's top decile; 5 « vous » is at its bottom.
  const style = { words: 2000, negation: 24, obligation: 14, possibility: 14, je: 14, nous: 14, vous: 10 };
  assert.deepEqual(
    wordingStandouts(style, chamber, pools).map((row) => row.key),
    ["vous", "negation"],
  );
  assert.deepEqual(wordingStandouts({ ...style, words: 900 }, chamber, pools), []);
  assert.deepEqual(rankAmong(2, [1, 2, 3, 4]), { higher: 2, lower: 1, pool: 4 });
  assert.equal(rankAmong(2, [2]), null);
  assert.equal(median([3, 1, 2, 10]), 2.5);
});

test("a rising phrase needs a full previous window", () => {
  const march = analytics.assembly(analytics.period("2025-03", "2025-03"));
  assert.equal(march.rising.available, true);
  assert.equal(march.rising.previous?.from, "2025-02");
  assert.equal(march.rising.phrases[0].ngram, "pouvoir achat");
  assert.ok(march.rising.phrases[0].lift > 1.5);
  assert.equal(analytics.assembly(analytics.period()).rising.available, false);
});

test("votePage returns the counts, the threshold and one seat per seat of the chamber", () => {
  const page = analytics.votePage(101, ["RN", "LFI_NFP"]);
  assert.ok(page);
  assert.equal(page.number, 101);
  assert.equal(page.url, "https://www.assemblee-nationale.fr/dyn/17/scrutins/101");
  assert.deepEqual(page.counts, { pour: 11, contre: 2, abstention: 0, nonVotants: 0, exprimes: 13 });
  assert.equal(page.threshold, Math.floor(page.counts.exprimes / 2) + 1);
  assert.equal(page.seats.length, 577);
  assert.equal(page.seats.filter((seat) => seat.position === "vac").length, 577 - 13);
  assert.ok(!page.seats.some((seat) => seat.party === "GOUV"));
  assert.deepEqual(page.groups.map((group) => group.party), ["RN", "LFI_NFP"]);
  const alices = page.seats.filter((seat) => seat.party === "LFI_NFP");
  assert.equal(alices.length, 12);
  assert.equal(alices[0].id, ALICES[10], "highest official seat first");
  assert.equal(alices[alices.length - 1].id, ALICES[11], "no seat: last of the group");
  assert.equal(alices[alices.length - 1].position, "contre");
  assert.equal(page.seats[0].id, BOB, "groups follow the given order");
  assert.deepEqual(page.themes.map((theme) => theme.id).sort(), ["fin-de-vie"]);
});

test("votePage fills the members who did not vote and falls back to the default group order", () => {
  const page = analytics.votePage(102);
  assert.ok(page);
  assert.deepEqual(page.groups.map((group) => group.party), ["LFI_NFP", "RN"]);
  assert.equal(page.counts.nonVotants, 13 - 7);
  assert.equal(page.seats.filter((seat) => seat.position === "nv").length, 6);
  const bob = page.seats.find((seat) => seat.id === BOB);
  assert.equal(bob?.position, "nv");
});

test("votePage lists the other votes of the same dossier that day", () => {
  const page = analytics.votePage(101);
  assert.ok(page);
  assert.deepEqual(page.sameDay, [
    { number: 104, label: page.sameDay[0].label, adopted: false, pour: 6, contre: 6, abstention: 0, amendment: page.sameDay[0].amendment },
  ]);
  assert.ok(page.sameDay[0].amendment, "104 is a vote on amendment 7 (see vote-amendment.test.ts)");
  assert.deepEqual(page.dossier, { uid: "DLR5L17N1", title: "Fin de vie", reading: "Première lecture", promulgated: "", votes: 3 });
  assert.equal(page.home, "DLR5L17N1");
  assert.equal(page.dossierUrl, "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n1");
  const other = analytics.votePage(104);
  assert.deepEqual(other?.sameDay.map((vote) => vote.number), [101]);
});

test("groups with a tie get no position", () => {
  const page = analytics.votePage(104);
  assert.ok(page);
  assert.equal(page.groups.find((group) => group.party === "LFI_NFP")?.position, "");
  assert.equal(analytics.votePage(101)?.groups.find((group) => group.party === "LFI_NFP")?.position, "pour");
});

// Scrutin 104: no RN member voted (0 pour, 0 contre, 0 abstention).
test("a group none of whose members voted has no vote, not a split", () => {
  const page = analytics.votePage(104);
  assert.equal(page?.groups.find((group) => group.party === "RN")?.position, "aucun");
  const summary = analytics.vote(104);
  assert.equal(summary?.groups.RN, "aucun");
  assert.equal(summary?.groups.LFI_NFP, "");
});

test("votePage returns null for an unknown number", () => {
  assert.equal(analytics.votePage(999999), null);
});

test("a vote that belongs to no dossier has no dossier and no same-day list", () => {
  const page = analytics.votePage(102);
  assert.ok(page);
  assert.equal(page.dossier, null);
  assert.equal(page.dossierUrl, null);
  assert.deepEqual(page.sameDay, []);
});

test("only a vote on the whole text, a motion or a key vote is indexable", () => {
  assert.equal(analytics.votePage(101)?.indexable, true);
  assert.equal(analytics.votePage(102)?.indexable, true);
  assert.equal(analytics.votePage(103)?.indexable, false);
  assert.equal(analytics.votePage(104)?.indexable, false);
});

test("votePage is cached by number", () => {
  assert.equal(analytics.votePage(101), analytics.votePage(101));
});

test("the hemicycle marks match the official tallies of every group", () => {
  const page = analytics.votePage(101, ["RN", "LFI_NFP"]);
  assert.ok(page);
  for (const group of page.groups) {
    const marks = page.seats.filter((seat) => seat.party === group.party);
    for (const position of ["pour", "contre", "abstention"] as const) {
      assert.equal(marks.filter((seat) => seat.position === position).length, group[position], `${group.party} ${position}`);
    }
  }
  assert.equal(page.seats.filter((seat) => seat.position === "pour").length, page.counts.pour);
});

test("anonymous marks complete a group whose tally exceeds its named voters, and an unlisted party keeps its voters", () => {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-vote-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.prepare("UPDATE votes SET group_counts = ? WHERE number = 101").run(
    JSON.stringify({
      _total: { pour: 14, contre: 3, abstention: 2 },
      LFI_NFP: { pour: 14, contre: 3, abstention: 2, members: 12 },
    }),
  );
  db.close();
  const local = new Analytics(copy);
  const page = local.votePage(101, ["LFI_NFP"]);
  assert.ok(page);
  const lfi = page.seats.filter((seat) => seat.party === "LFI_NFP");
  assert.equal(lfi.filter((seat) => seat.position === "pour").length, 14);
  assert.equal(lfi.filter((seat) => seat.position === "contre").length, 3);
  assert.equal(lfi.filter((seat) => seat.position === "abstention").length, 2);
  assert.equal(lfi.length, 19);
  // RN is no longer in group_counts but its voter (Bob) is not dropped.
  const bob = page.seats.find((seat) => seat.id === BOB);
  assert.ok(bob, "the voter of an unlisted party keeps a seat");
  assert.equal(bob.party, "RN");
  assert.ok(page.groups.some((group) => group.party === "RN"));
  assert.equal(page.seats.length, 577);
});

test("the vote page cache depends on the party order", () => {
  const first = analytics.votePage(101, ["RN", "LFI_NFP"]);
  const second = analytics.votePage(101, ["LFI_NFP", "RN"]);
  assert.notEqual(first, second);
  assert.equal(first?.groups[0].party, "RN");
  assert.equal(second?.groups[0].party, "LFI_NFP");
  assert.equal(analytics.votePage(101, ["RN", "LFI_NFP"]), first);
});

test("dossier builds the shuttle between the two chambers", () => {
  const page = analytics.dossier("DLR5L17N1", { showUnreviewed: true, today: "2026-03-12" });
  assert.ok(page);
  assert.equal(page.title, "Fin de vie");
  assert.deepEqual(page.steps.map((step) => step.chamber), ["AN", "AN", "AN", "SN", "AN"]);
  assert.deepEqual(page.steps.map((step) => step.title), [
    "Dépôt",
    "Commission",
    "Première lecture en séance",
    "Première lecture au Sénat",
    "Deuxième lecture en séance",
  ]);
  assert.deepEqual(page.steps.map((step) => step.current), [false, false, false, false, true]);
  const filing = page.steps[0];
  assert.equal(filing.date, "2025-02-03");
  assert.equal(filing.detail, "Par Alice 0 et 2 cosignataires");
  const committee = page.steps[1];
  assert.deepEqual([committee.date, committee.end], ["2025-02-20", "2025-02-27"]);
  assert.equal(committee.detail, "2 réunions, rapport déposé le 5 mars 2025");
  const first = page.steps[2];
  assert.equal(first.detail, "Adopté, 11 voix pour, 2 contre");
  assert.equal(first.voteNumber, 101);
  assert.equal(page.steps[3].detail, "");
  assert.equal(page.steps[3].voteNumber, null);
  assert.equal(page.steps[4].voteNumber, 105);
  assert.equal(page.filedOn, "2025-02-03");
  assert.deepEqual(page.status, { label: "Adopté par l'Assemblée en deuxième lecture", date: "2025-06-10", isLaw: false, rejected: false });
  assert.deepEqual(page.next, { title: "Retour au Sénat ou promulgation", detail: "Selon qu'il reste ou non des différences" });
  assert.equal(page.url, "https://www.assemblee-nationale.fr/dyn/17/dossiers/dlr5l17n1");
  assert.deepEqual(page.domain && page.domain.id, "social");
  assert.equal(page.figures.sinceFiled, "1 an");
  assert.equal(page.figures.publicVotes, 3);
  assert.equal(page.figures.speakers, 1);
});

test("dossier names its author and counts the cosigners by group", () => {
  const page = analytics.dossier("DLR5L17N1", { showUnreviewed: true });
  assert.ok(page);
  assert.deepEqual(page.authors.main, [{ id: ALICES[0], name: "Alice 0", party: "LFI_NFP", seat: "" }]);
  assert.equal(page.authors.cosigners, 2);
  assert.deepEqual(page.authors.byGroup, [
    { party: "LFI_NFP", count: 1 },
    { party: "RN", count: 1 },
  ]);
});

test("a dossier author without a deputy page is named, not linked", () => {
  const page = analytics.dossier("DLR5L17N2", { showUnreviewed: true });
  assert.ok(page);
  assert.equal(analytics.deputyPage(CARLA), null);
  assert.deepEqual(page.authors.main, [{ id: null, name: "Carla", party: "GOUV", seat: "" }]);
});

test("dossier hides an unreviewed description when asked", () => {
  assert.equal(analytics.dossier("DLR5L17N2", { showUnreviewed: false })?.description, null);
  const shown = analytics.dossier("DLR5L17N2", { showUnreviewed: true })?.description;
  assert.ok(shown);
  assert.equal(shown.generatedOn, "2025-04-01");
  const approved = analytics.dossier("DLR5L17N1", { showUnreviewed: false })?.description;
  assert.ok(approved);
});

test("dossier links every quote of its description to the official report", () => {
  const description = analytics.dossier("DLR5L17N1", { showUnreviewed: false })?.description;
  assert.ok(description);
  assert.equal(description.provides.length, 1);
  const [item] = description.provides;
  assert.equal(item.text, "Le texte crée un droit à l'aide à mourir.");
  assert.equal(item.author, "Mme Ministre");
  assert.equal(item.role, "ministre");
  assert.equal(item.date, "2025-03-10");
  assert.match(item.url, /^https:\/\/www\.assemblee-nationale\.fr\//);
  assert.equal(description.questions[0].positions[0].group, "LFI_NFP");
  assert.ok(description.questions[0].positions.every((position) => position.url.startsWith("https://")));
  assert.deepEqual(description.groups.map((group) => group.group), ["RN"]);
  assert.equal(description.groups[0].these[0].quote, "une clause de conscience pour les soignants");
  assert.ok(description.groups[0].these[0].url.startsWith("https://"));
});

test("dossier groups votes by reading, newest first", () => {
  const page = analytics.dossier("DLR5L17N1", { showUnreviewed: true });
  assert.ok(page);
  assert.deepEqual(page.readings.map((reading) => [reading.label, reading.date]), [
    ["Deuxième lecture", "2025-06-10"],
    ["Première lecture", "2025-03-12"],
  ]);
  const [second, first] = page.readings;
  assert.deepEqual(second.final, { number: 105, adopted: true, pour: 9, contre: 3, abstention: 1 });
  assert.deepEqual(second.votes.map((vote) => vote.number), [105]);
  assert.deepEqual(first.final, { number: 101, adopted: true, pour: 11, contre: 2, abstention: 0 });
  assert.deepEqual(first.votes.map((vote) => vote.number), [101, 104]);
  assert.equal(first.votes[1].label, "Amendement n° 7 de Mme Alice, article 2");
  assert.equal(first.votes[1].adopted, false);
  assert.deepEqual(first.votes.map((vote) => vote.kind), ["ensemble", "amendement"]);
});

test("dossier exists without a debated text", () => {
  const page = analytics.dossier("DLR5L17N3", { showUnreviewed: true });
  assert.ok(page);
  assert.deepEqual(page.readings, []);
  assert.equal(page.description, null);
  assert.equal(page.indexable, false);
  assert.equal(page.figures.publicVotes, 0);
  assert.equal(page.figures.speakers, 0);
  assert.deepEqual(page.steps.map((step) => step.title), ["Dépôt"]);
  assert.equal(page.steps[0].current, true);
  assert.equal(page.status.label, "Déposé à l'Assemblée");
  assert.equal(page.domain, null);
});

test("a dossier with a texts row is indexable", () => {
  assert.equal(analytics.dossier("DLR5L17N1", { showUnreviewed: false })?.indexable, true);
  assert.equal(analytics.dossier("DLR5L17N2", { showUnreviewed: false })?.indexable, true);
});

test("the status of a dossier at its CMP reading keeps the acronym and reads naturally", () => {
  const page = analytics.dossier("DLR5L17N4", { showUnreviewed: true });
  assert.equal(page?.status.label, "Examiné par l'Assemblée sur les conclusions de la CMP");
});

test("dossier returns null for an unknown uid", () => {
  assert.equal(analytics.dossier("DLR5L17N999999", { showUnreviewed: true }), null);
  assert.equal(analytics.dossier("<script>", { showUnreviewed: true }), null);
});

test("fiche views are computed once per loaded database", () => {
  assert.equal(analytics.deputyPage(ALICES[0]), analytics.deputyPage(ALICES[0]));
  assert.equal(analytics.votePage(101), analytics.votePage(101));
  assert.equal(analytics.dossier("DLR5L17N1", { showUnreviewed: false }), analytics.dossier("DLR5L17N1", { showUnreviewed: false }));
});

test("vote pages have their own small cache, which never evicts a dossier or a deputy page", () => {
  const fresh = new Analytics(analyticsFixturePath());
  const dossier = fresh.dossier("DLR5L17N1", { showUnreviewed: false });
  const deputy = fresh.deputyPage(ALICES[0]);
  const first = fresh.votePage(101, ["order-0"]);
  assert.equal(fresh.votePage(101, ["order-0"]), first, "not recomputed in quick succession");
  for (let index = 1; index <= VOTE_PAGE_CACHE_LIMIT; index += 1) {
    fresh.votePage(101, [`order-${index}`]);
  }
  assert.notEqual(fresh.votePage(101, ["order-0"]), first, "the oldest vote page left the cache");
  assert.equal(fresh.dossier("DLR5L17N1", { showUnreviewed: false }), dossier);
  assert.equal(fresh.deputyPage(ALICES[0]), deputy);
  assert.ok(VOTE_PAGE_CACHE_LIMIT <= 300, "a vote page weighs about 120 KB");
  fresh.close();
});

test("deputyPage gives the three markers computed for everyone", () => {
  const alice = analytics.deputyPage(ALICES[0]);
  assert.ok(alice);
  assert.equal(alice.id, ALICES[0]);
  assert.equal(alice.name, "M. Alice 0");
  assert.equal(alice.party, "LFI_NFP");
  assert.equal(alice.acteurId, "PA1");
  assert.equal(alice.current, true);
  assert.equal(alice.seat, 100);
  assert.deepEqual(alice.activity, {
    speeches: 4,
    sittings: 4,
    moreActiveThan: 12 / 13,
    votes: 4,
    // The censure motion and the 6-6 amendment are not comparable.
    withGroup: { comparable: 2, share: 0.5 },
    finals: { took: 1, held: 2, since: "2025-02-01" },
  });
  assert.deepEqual(alice.topics, [
    { id: "fin-de-vie", label: "Fin de vie", speeches: 3, share: 0.75 },
    { id: "social", label: "Santé, travail et solidarités", speeches: 3, share: 0.75 },
  ]);
  assert.deepEqual(alice.finalVotes, [
    { number: 101, label: "Fin de vie", date: "2025-03-12", adopted: true, position: "pour", group: "pour" },
  ]);
  assert.deepEqual(alice.debates.map((debate) => [debate.date, debate.title, debate.speeches, debate.words, debate.sittings]), [
    ["2025-03-12", "Droit à l'aide à mourir", 1, 120, 1],
    ["2025-03-11", "Droit à l'aide à mourir", 1, 120, 1],
    ["2025-03-10", "Droit à l'aide à mourir", 1, 120, 1],
    ["2025-01-15", "Droit à l'aide à mourir", 1, 120, 1],
  ]);
  assert.ok(alice.debates.every((debate) => debate.url.startsWith("https://www.assemblee-nationale.fr/dyn/17/comptes-rendus/seance/")));
  assert.equal(alice.dataDate, "2025-07-01");
  assert.equal(alice.indexable, true);

  // Same markers, same rules, for a deputy of another group.
  const bob = analytics.deputyPage(BOB);
  assert.ok(bob);
  assert.equal(bob.seat, 5);
  assert.deepEqual(bob.activity, {
    speeches: 3,
    sittings: 3,
    moreActiveThan: 11 / 13,
    votes: 2,
    withGroup: { comparable: 2, share: 1 },
    finals: { took: 1, held: 2, since: "2025-03-12" },
  });
  assert.deepEqual(bob.finalVotes.map((vote) => [vote.number, vote.position, vote.group]), [[101, "contre", "contre"]]);
  assert.equal(bob.deposited, null, "a cosigner is not an author");
});

test("deputyPage lists the final votes against the group", () => {
  const rebel = analytics.deputyPage(ALICES[11]);
  assert.ok(rebel);
  assert.equal(rebel.seat, null);
  assert.deepEqual(rebel.deviations, {
    count: 1,
    comparable: 2,
    latest: [{ number: 101, label: "Fin de vie", date: "2025-03-12", position: "contre", group: "pour" }],
  });
  // Alice 0 voted against her group on an amendment only: counted, but not listed among final votes.
  const alice = analytics.deputyPage(ALICES[0]);
  assert.deepEqual(alice?.deviations, { count: 1, comparable: 2, latest: [] });
});

test("deputyPage lists the dossier the deputy filed", () => {
  const alice = analytics.deputyPage(ALICES[0]);
  assert.ok(alice);
  assert.deepEqual(alice.deposited, {
    uid: "DLR5L17N1",
    title: "Fin de vie",
    filed: "2025-02-03",
    cosigners: 2,
    status: analytics.dossier("DLR5L17N1", { showUnreviewed: false })?.status.label,
  });
  assert.equal(analytics.deputyPage(ALICES[1])?.deposited, null);
});

test("deputyPage returns null for a government member and an unknown id", () => {
  assert.equal(analytics.deputyPage(CARLA), null);
  assert.equal(analytics.deputyPage("m-inconnu--rn"), null);
  assert.equal(analytics.deputyPage("<script>"), null);
});

test("deputyPage leaves the shared cache of the activity views untouched", () => {
  // A crawl of every deputy page must not evict the /hemicycle, chamber and party views.
  const local = new Analytics(analyticsFixturePath());
  const shared = () => (local as unknown as { cache: Map<string, unknown> }).cache.size;
  local.deputyPage(ALICES[0]);
  const warmed = shared();
  for (const id of [...ALICES.slice(1), BOB]) {
    assert.ok(local.deputyPage(id));
  }
  assert.equal(shared(), warmed);
  // The /hemicycle profile still goes through the shared cache.
  local.politician(BOB, local.period());
  assert.ok(shared() > warmed);
});

test("deputyPage returns null for a speaker row with no public activity or no real acteur id", () => {
  const { path: copy, ids } = phantomDeputiesFixture();
  const local = new Analytics(copy);
  assert.equal(local.deputyPage(ids.silent), null, "no public vote and no speech");
  assert.equal(local.deputyPage(ids.pa0), null, "placeholder acteur id PA0");
  assert.equal(local.deputyPage(ids.noActeur), null, "empty acteur id");
  assert.ok(local.deputyPage(ALICES[0]));
});

test("deputyPage counts the key votes of /hemicycle as final votes and names their text", () => {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-deputy-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.prepare("INSERT INTO votes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    6, "VTANR5L17V6", 106, "2025-06-02", "la première partie du projet de loi relatif à la sûreté dans les transports (première lecture).",
    1, "SPS", 1, "Sûreté dans les transports", "{}",
    JSON.stringify({ _total: { pour: 1, contre: 0, abstention: 0 }, RN: { pour: 1, contre: 0, abstention: 0, members: 1 } }), "DLR5L17N2",
  );
  const solemn = db.prepare("INSERT INTO votes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  solemn.run(7, "VTANR5L17V7", 107, "2025-05-20", "la proposition de loi organique visant à protéger les soignants (première lecture).",
    1, "SPS", 1, "", "{}", "{}", "DLR5L17N1");
  solemn.run(8, "VTANR5L17V8", 108, "2025-05-19", "l'ensemble du projet de loi de fin de gestion pour 2025 (texte de la commission mixte paritaire).",
    1, "SPO", 1, "", "{}", "{}", "");
  db.prepare("INSERT INTO vote_positions VALUES (6, 13, 'RN', 'pour')").run();
  db.prepare("INSERT INTO vote_positions VALUES (7, 13, 'RN', 'pour')").run();
  db.prepare("INSERT INTO vote_positions VALUES (8, 13, 'RN', 'contre')").run();
  db.close();
  const bob = new Analytics(copy).deputyPage(BOB);
  assert.ok(bob);
  assert.deepEqual(bob.finalVotes[0], {
    number: 106, label: "Sûreté dans les transports, la première partie", date: "2025-06-02", adopted: true, position: "pour", group: "pour",
  });
  assert.deepEqual(bob.finalVotes.slice(1, 3).map((vote) => vote.label), [
    "Fin de vie",
    "Projet de loi de fin de gestion pour 2025 (texte de la commission mixte paritaire)",
  ]);
  assert.deepEqual(bob.activity.finals, { took: 4, held: 5, since: "2025-03-12" });
});

test("deputyPage marks a deputy last seen long before the newest data as a former deputy", () => {
  const copy = path.join(mkdtempSync(path.join(os.tmpdir(), "hemiscope-deputy-")), "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), copy);
  const db = new DatabaseSync(copy);
  db.prepare("UPDATE votes SET date = '2025-12-01' WHERE number = 105").run();
  db.close();
  const local = new Analytics(copy);
  const alice = local.deputyPage(ALICES[1]);
  assert.ok(alice);
  assert.equal(alice.current, false, "last seen on 2025-06-02, six months before the newest vote");
  assert.deepEqual(alice.activity.finals, { took: 1, held: 1, since: "2025-02-01" }, "held until the last vote they cast");
  assert.equal(alice.indexable, true);
});

test("hasDossier answers whether a dossier is in the base, without building its page", () => {
  const analytics = new Analytics(analyticsFixturePath());
  assert.equal(analytics.hasDossier("DLR5L17N1"), true);
  assert.equal(analytics.hasDossier("DLR5L17N3"), true);
  assert.equal(analytics.hasDossier("DLR9"), false);
  assert.equal(analytics.hasDossier(""), false);
});

test("each debated text says whether it has a page", () => {
  const analytics = new Analytics(analyticsFixturePath());
  const { texts } = analytics.texts(analytics.period());
  assert.ok(texts.length);
  for (const text of texts) {
    assert.equal(text.hasPage, analytics.hasDossier(text.uid), text.uid);
  }
  assert.ok(texts.some((text) => text.uid === "DLR5L17N1" && text.hasPage));
});

test("voteKind sorts a title by what it puts to the vote, typos included", () => {
  assert.equal(voteKind("l'ensemble de la proposition de loi"), "ensemble");
  assert.equal(voteKind("l'article premier du projet de loi"), "article");
  assert.equal(voteKind("l'aticle 6 du projet de loi"), "article");
  assert.equal(voteKind("l'amendement n° 7 de Mme Alice"), "amendement");
  assert.equal(voteKind("l'amendemement n° 95 de M. Bob"), "amendement");
  assert.equal(voteKind("le sous-amendement n° 196 de M. Bob"), "amendement");
  assert.equal(voteKind("la motion de rejet préalable"), "motion");
  assert.equal(voteKind("la demande de suspension de séance"), "autre");
});

test("a dossier rejected on its latest vote has no next step", () => {
  const rejected = new Analytics(rejectedDossierFixture());
  const page = rejected.dossier(REJECTED.uid, { showUnreviewed: true });
  assert.ok(page);
  assert.deepEqual(page.status, { label: "Rejeté par l'Assemblée en première lecture", date: "2025-04-10", isLaw: false, rejected: true });
  assert.equal(page.next, null);
  rejected.close();
});

test("report links open the speech itself, not the top of the sitting", () => {
  // A sitting often debates several texts: without the paragraph anchor the link
  // lands on the first item of the day (bug seen on hemiscope.fr, 15 Dec 2026).
  const report = "https://www.assemblee-nationale.fr/dyn/17/comptes-rendus/seance/";
  assert.equal(reportUrl("CRSANR5L17S2027O1N095", "4256684"), `${report}CRSANR5L17S2027O1N095#4256684`);
  assert.equal(reportUrl("CRSANR5L17S2027O1N095"), `${report}CRSANR5L17S2027O1N095`);
  assert.equal(reportUrl("CRSANR5L17S2027O1N095", "x\"><script>"), `${report}CRSANR5L17S2027O1N095`);
  assert.equal(reportUrl("", "4256684"), "");

  const description = analytics.dossier("DLR5L17N1", { showUnreviewed: false })?.description;
  assert.equal(description?.provides[0].url, `${report}CRSANR5L17S2025O1N113#9013`);
  assert.ok(description?.groups[0].these[0].url.endsWith("#9016"));

  const person = analytics.politician(ALICES[0], analytics.period());
  assert.ok(person?.flavor);
  assert.equal(person.flavor.interruptions.favorites[0].url, `${report}SES-A3#6003`);
  assert.equal(person.flavor.applause?.moments[0].url, `${report}SES-A2#8002`);
  assert.equal(person.flavor.named[0].url, `${report}SES-M2#7002`);
  assert.ok(person.excerpts.length > 0);
  assert.ok(person.excerpts.every((excerpt) => /#9\d{3}$/.test(excerpt.url)));
  const page = analytics.deputyPage(ALICES[0]);
  assert.ok(page && page.debates.length > 0);
  assert.ok(page.debates.every((debate) => /#9\d{3}$/.test(debate.url)));
});

test("a database built before the anchors still links to the sitting", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hemiscope-no-anchor-"));
  const file = path.join(dir, "analytics.sqlite");
  copyFileSync(analyticsFixturePath(), file);
  const db = new DatabaseSync(file);
  for (const table of ["speeches", "interruptions", "reactions", "mentions"]) {
    db.exec(`ALTER TABLE ${table} DROP COLUMN anchor`);
  }
  db.close();
  const old = new Analytics(file);
  const description = old.dossier("DLR5L17N1", { showUnreviewed: false })?.description;
  assert.equal(description?.provides[0].url, "https://www.assemblee-nationale.fr/dyn/17/comptes-rendus/seance/CRSANR5L17S2025O1N113");
  const person = old.politician(ALICES[0], old.period());
  assert.ok(person?.flavor);
  assert.ok(!person.flavor.interruptions.favorites[0].url.includes("#"));
  assert.ok(old.deputyPage(ALICES[0])?.debates.every((debate) => !debate.url.includes("#")));
});

test("a step dated after the data is told as planned, not as done", () => {
  const planned = new Analytics(plannedDossierFixture());
  // The data were built on 2025-07-01: a later day stays planned, whatever the calendar says.
  for (const today of ["2025-07-02", "2025-07-20"]) {
    const page = planned.dossier(PLANNED.uid, { showUnreviewed: true, today });
    assert.ok(page);
    assert.deepEqual(page.status, {
      label: "Examen prévu à l'Assemblée sur les conclusions de la CMP", date: PLANNED.sitting, isLaw: false, rejected: false,
    });
    assert.deepEqual(page.steps.map((step) => step.title), [
      "Dépôt", "Première lecture en séance", "Commission mixte paritaire", "Conclusions de la CMP en séance",
    ]);
    assert.deepEqual(page.steps.map((step) => step.planned), [false, false, false, true]);
    // « Vous êtes ici » stays on the last step held.
    assert.deepEqual(page.steps.map((step) => step.current), [false, false, true, false]);
  }
  planned.close();
});

test("a sitting still under way on the data day is dated by its first day", () => {
  const copy = plannedDossierFixture();
  const db = new DatabaseSync(copy);
  db.prepare("INSERT INTO dossier_steps VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    PLANNED.uid, 5, "CMP-DEBATS-AN-SEANCE", "AN", "2025-06-30", "Discussion en séance publique", "PO838901",
  );
  db.close();
  const underWay = new Analytics(copy);
  const page = underWay.dossier(PLANNED.uid, { showUnreviewed: true, today: "2025-07-20" });
  assert.ok(page);
  assert.deepEqual(page.status, { label: "Examiné par l'Assemblée sur les conclusions de la CMP", date: "2025-06-30", isLaw: false, rejected: false });
  const sitting = page.steps[page.steps.length - 1];
  assert.deepEqual([sitting.date, sitting.end, sitting.planned, sitting.current], ["2025-06-30", PLANNED.sitting, false, true]);
  underWay.close();
});

test("a step dated on or before the data day is told as done", () => {
  const page = analytics.dossier("DLR5L17N4", { showUnreviewed: true, today: "2025-07-01" });
  assert.ok(page);
  assert.equal(page.status.label, "Examiné par l'Assemblée sur les conclusions de la CMP");
  assert.deepEqual(page.steps.map((step) => [step.planned, step.current]), [[false, true]]);
  // Served before the data day (a rebuilt database, a clock behind), the same step is still to come.
  const early = analytics.dossier("DLR5L17N4", { showUnreviewed: true, today: "2025-06-30" });
  assert.equal(early?.status.label, "Examen prévu à l'Assemblée sur les conclusions de la CMP");
  assert.deepEqual(early?.steps.map((step) => [step.planned, step.current]), [[true, false]]);
});
