// Run from the repository root with Node 22.22+ after npm ci.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { JSDOM } from "jsdom";
import { fixtures, prepare } from "../public/workshop/core.js";

const page = new JSDOM("");
globalThis.document = page.window.document;
const keys = ["palm", "fix"];
const run = key => prepare({ key, ...fixtures[key] });
const rows = [];
for (const key of keys) {
  const result = await run(key);
  for (const test of result.tests) {
    const passes = n => test.expected === "at least 1" ? n >= 1 : n === test.expected;
    rows.push({ key, ...test, baselinePass: passes(test.before), finalPass: passes(test.after) });
  }
}
assert.equal(rows.length, 9);
assert.equal(rows.filter(row => row.baselinePass).length, 6);
assert.ok(rows.every(row => row.finalPass));
const changed = await run("bad");
assert.equal(changed.card.status, "rejected");
assert.equal("a2a-reference.json" in changed.files, false);
const timings = [];
for (let round = 0; round < 30; round++) {
  for (const key of keys) {
    const start = performance.now();
    await run(key);
    timings.push(performance.now() - start);
  }
}
timings.sort((a, b) => a - b);
console.log(JSON.stringify({
  runtime: process.version,
  scope: "Two fictional pages. Query counts only. Card change is a separate control.",
  rows, changedCard: changed.card.status,
  timing: {
    repetitions: timings.length,
    localMedianMs: Number(((timings[29] + timings[30]) / 2).toFixed(2)),
    localP95Ms: Number(timings[56].toFixed(2)),
  },
}, null, 2));
page.window.close();
