import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { BALANCE_METHOD_VERSION, BALANCE_MIN_VOTERS, balanceOf, balanceOrderSql, balanceSql, votersSql } from "../src/balance.ts";

test("the balance index is min(pour, contre) / max(pour, contre), rounded to the hundredth", () => {
  // The examples of docs/plans/2026-12-03-jauges-et-veille-lobbying.md § 1.1.
  assert.deepEqual(balanceOf({ pour: 280, contre: 270, abstention: 10 }, "SPO"), { index: 0.96, abstention: 10 / 560, voters: 560 });
  assert.equal(balanceOf({ pour: 120, contre: 118, abstention: 300 }, "SPO")?.index, 0.98);
  assert.equal(balanceOf({ pour: 500, contre: 20, abstention: 0 }, "SPO")?.index, 0.04);
  // Adopted or rejected, the same index.
  assert.equal(balanceOf({ pour: 2, contre: 1, abstention: 0 }, "SPO")?.index, 0.5);
  assert.equal(balanceOf({ pour: 1, contre: 2, abstention: 0 }, "SPO")?.index, 0.5);
  // A tie.
  assert.equal(balanceOf({ pour: 6, contre: 6, abstention: 0 }, "SPO")?.index, 1);
  // Half a hundredth rounds up: 1 / 8 = 0.125.
  assert.equal(balanceOf({ pour: 8, contre: 1, abstention: 0 }, "SPO")?.index, 0.13);
});

test("a vote with no pour or no contre is the most one-sided; one with neither has no index", () => {
  assert.equal(balanceOf({ pour: 0, contre: 40, abstention: 3 }, "SPO")?.index, 0);
  assert.equal(balanceOf({ pour: 40, contre: 0, abstention: 0 }, "SPO")?.index, 0);
  assert.equal(balanceOf({ pour: 0, contre: 0, abstention: 12 }, "SPO"), null);
  assert.equal(balanceOf(undefined, "SPO"), null);
  // A motion of censure only records the votes for it: no contre to weigh.
  assert.equal(balanceOf({ pour: 250, contre: 0, abstention: 0 }, "MOC"), null);
});

test("the Méthode page gives the balance formula, its limits and its version, and the Votes tab links to it", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const method = readFileSync(path.join(root, "dashboard", "methode.html"), "utf8");
  const section = method.slice(method.indexOf('id="equilibre"'), method.indexOf("</li>", method.indexOf('id="equilibre"')));
  assert.ok(section.length > 0, "methode.html has an #equilibre item");
  assert.match(section, new RegExp(`version ${BALANCE_METHOD_VERSION}\\b`));
  assert.match(section, /min\(pour, contre\) \/ max\(pour, contre\)/);
  assert.match(section, new RegExp(`${BALANCE_MIN_VOTERS} votants`));
  assert.match(section, /motions? de censure/);
  assert.match(section, /abstention/);
  assert.match(readFileSync(path.join(root, "dashboard", "app.js"), "utf8"), /(\/methode|\$\{METHOD_URL\})#equilibre/);
});

type Row ={ number: number; type?: string; pour: number; contre: number; abstention: number };

function ordered(rows: Row[], direction: "serres" | "consensuels", minVoters = 0): number[] {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE votes (number INTEGER, date TEXT, vote_type TEXT, group_counts TEXT)");
  const insert = db.prepare("INSERT INTO votes VALUES (?, '2025-01-01', ?, ?)");
  for (const row of rows) {
    insert.run(row.number, row.type || "SPO", JSON.stringify({ _total: { pour: row.pour, contre: row.contre, abstention: row.abstention } }));
  }
  const where = minVoters ? `WHERE ${votersSql} >= ${minVoters}` : "";
  const found = db.prepare(`SELECT number FROM votes ${where} ORDER BY ${balanceOrderSql(direction)}, number DESC`).all() as Array<{ number: number }>;
  return found.map((row) => row.number);
}

test("the closest votes come first, ties on the rounded index broken by the smaller share of abstentions", () => {
  const rows: Row[] = [
    { number: 1, pour: 500, contre: 20, abstention: 0 }, // 0.04
    { number: 2, pour: 280, contre: 270, abstention: 10 }, // 0.96, 2 % abstention
    { number: 3, pour: 120, contre: 118, abstention: 300 }, // 0.98, 56 % abstention
    { number: 4, pour: 99, contre: 100, abstention: 0 }, // 0.99, no abstention
    { number: 5, pour: 0, contre: 0, abstention: 9 }, // no index: last
    { number: 6, pour: 198, contre: 200, abstention: 40 }, // 0.99, 9 % abstention
    { number: 7, type: "MOC", pour: 250, contre: 0, abstention: 0 }, // no index: last
    { number: 8, pour: 0, contre: 60, abstention: 0 }, // 0
  ];
  assert.deepEqual(ordered(rows, "serres"), [4, 6, 3, 2, 1, 8, 7, 5]);
  assert.deepEqual(ordered(rows, "consensuels"), [8, 1, 2, 3, 4, 6, 7, 5]);
});

test("the SQL index matches the displayed one, and small votes can be left out", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE votes (number INTEGER, date TEXT, vote_type TEXT, group_counts TEXT)");
  const insert = db.prepare("INSERT INTO votes VALUES (?, '2025-01-01', 'SPO', ?)");
  const tallies = [
    { pour: 8, contre: 1, abstention: 0 },
    { pour: 2, contre: 3, abstention: 0 },
    { pour: 281, contre: 279, abstention: 3 },
    { pour: 1, contre: 199, abstention: 0 },
  ];
  tallies.forEach((total, index) => insert.run(index, JSON.stringify({ _total: total })));
  const found = db.prepare(`SELECT ${balanceSql} AS e FROM votes ORDER BY number`).all() as Array<{ e: number }>;
  assert.deepEqual(
    found.map((row) => row.e / 100),
    tallies.map((total) => balanceOf(total, "SPO")?.index),
  );

  assert.equal(BALANCE_MIN_VOTERS, 30);
  const rows: Row[] = [
    { number: 1, pour: 12, contre: 11, abstention: 0 },
    { number: 2, pour: 200, contre: 150, abstention: 0 },
    { number: 3, pour: 15, contre: 14, abstention: 1 },
  ];
  assert.deepEqual(ordered(rows, "serres", BALANCE_MIN_VOTERS), [3, 2]);
});
