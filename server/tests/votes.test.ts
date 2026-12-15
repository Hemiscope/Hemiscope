import assert from "node:assert/strict";
import { test } from "node:test";
import { ALICES, BOB } from "./analytics-fixture.ts";
import { startTestApp } from "./helpers.ts";

test("the vote catalogue lists public votes, newest first, by theme, key votes or words", async () => {
  const app = await startTestApp();
  const all = await (await app.request("/api/votes")).json();
  assert.equal(all.total, 5);
  assert.deepEqual(all.votes.map((vote: { number: number }) => vote.number), [105, 103, 104, 101, 102]);

  const key = await (await app.request("/api/votes?cles=1")).json();
  assert.deepEqual(key.votes.map((vote: { number: number }) => vote.number), [101, 102]);

  const theme = await (await app.request("/api/votes?theme=fin-de-vie")).json();
  assert.equal(theme.total, 1);
  // A theme is preferred to its domain.
  assert.deepEqual(theme.votes[0].themes, [{ id: "fin-de-vie", label: "Fin de vie" }]);

  const words = await (await app.request("/api/votes?q=transports")).json();
  assert.deepEqual(words.votes.map((vote: { number: number }) => vote.number), [103]);

  assert.equal((await app.request("/api/votes?theme=inconnu")).status, 400);
});

test("the vote catalogue sorts by balance between pour and contre, or by date", async () => {
  const app = await startTestApp();
  const numbers = async (query: string) =>
    ((await (await app.request(`/api/votes?${query}`)).json()).votes as Array<{ number: number }>).map((vote) => vote.number);

  const all = await (await app.request("/api/votes?tri=serres&tous=1")).json();
  assert.equal(all.total, 5);
  // 6-6, then 9-3, 11-2 and 12-0; the motion of censure has no index and comes last.
  assert.deepEqual(all.votes.map((vote: { number: number }) => vote.number), [104, 105, 101, 103, 102]);
  assert.deepEqual(all.votes[0].balance, { index: 1, abstention: 0, voters: 12 });
  assert.equal(all.votes[1].balance.index, 0.33);
  assert.equal(all.votes[4].balance, null);

  assert.deepEqual(await numbers("tri=consensuels&tous=1"), [103, 101, 105, 104, 102]);
  assert.deepEqual(await numbers("tri=anciens"), [102, 101, 104, 103, 105]);
  assert.deepEqual(await numbers("tri=recents"), [105, 103, 104, 101, 102]);
  // Combined with the other filters.
  assert.deepEqual(await numbers("tri=serres&tous=1&q=mourir"), [104, 105, 101]);
  assert.deepEqual(await numbers("tri=serres&tous=1&cles=1"), [101, 102]);

  // By default the balance sorts leave out the votes with fewer than 30 voters:
  // none of the fixture's.
  const closest = await (await app.request("/api/votes?tri=serres")).json();
  assert.equal(closest.total, 0);
  assert.equal(closest.minVoters, 30);
  assert.equal((await (await app.request("/api/votes?tri=recents")).json()).minVoters, 0);

  assert.equal((await app.request("/api/votes?tri=pires")).status, 400);
});

test("a vote gives every listed deputy's position and each group's tally", async () => {
  const app = await startTestApp();
  const vote = await (await app.request("/api/vote/101")).json();
  assert.equal(vote.number, 101);
  assert.equal(vote.adopted, true);
  assert.equal(vote.positions[ALICES[0]], "pour");
  assert.equal(vote.positions[ALICES[11]], "contre");
  assert.equal(vote.positions[BOB], "contre");
  assert.equal(Object.keys(vote.positions).length, 13);
  assert.equal(vote.groupsAtVote[BOB], "RN");
  assert.equal(vote.counts.LFI_NFP.pour, 11);
  assert.equal((await app.request("/api/vote/999")).status, 404);
});

test("looking up votes is not metered", async () => {
  const app = await startTestApp();
  for (let index = 0; index < 12; index += 1) {
    assert.equal((await app.request(`/api/vote/10${index % 3 + 1}`)).status, 200);
  }
  const quota = await (await app.request("/api/quota")).json();
  assert.equal(quota.quota.used, 0);
});
