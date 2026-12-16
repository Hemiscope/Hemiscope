import assert from "node:assert/strict";
import { test } from "node:test";
import { startTestApp } from "./helpers.ts";

// Links that leave Hemiscope (Assemblée nationale, Cour des comptes...) open in a
// new tab, so that the reader keeps the page they were reading.
export function outboundWithoutNewTab(html: string): string[] {
  return [...html.matchAll(/<a\b[^>]*\bhref="https?:\/\/(?!hemiscope\.fr)[^"]*"[^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => !/\btarget="_blank"/.test(tag) || !/\brel="[^"]*noopener/.test(tag));
}

test("every outbound link of the server pages opens in a new tab", async () => {
  const { request } = await startTestApp();
  for (const url of ["/", "/texte/DLR5L17N1/scrutin/101", "/scrutin/102", "/texte/DLR5L17N1", "/depute/m-alice-11--lfi-nfp", "/budget"]) {
    const response = await request(url);
    assert.equal(response.status, 200, url);
    const html = await response.text();
    assert.ok(/href="https:\/\/www\.assemblee-nationale\.fr|href="https:\/\/data\.assemblee-nationale\.fr|href="https:\/\/www\.insee/.test(html), `${url} has an outbound link`);
    assert.deepEqual(outboundWithoutNewTab(html), [], url);
  }
});
