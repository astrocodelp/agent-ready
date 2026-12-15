// npm run build && node submission/commerce-benchmark.mjs
import { readFile } from "node:fs/promises";
import { inspectCommerce } from "../dist/commerce.js";
import { baseline, compareOffers, matchOffer } from "../public/buyer.js";

const page = "https://example.org/merchant/";
const html = await readFile(new URL("../public/merchant/index.html", import.meta.url), "utf8");
const check = source => inspectCommerce(source, page);
const approved = baseline(page, check(html), [{ id: "tune-up", limit: "200" }]);
if (!approved) throw Error("The unmodified shop must be reviewable.");
const budget = { service: "Bike tune-up", currency: "AED", limit: "200" };
const raised = html.replace('"180.00"', '"210.00"').replace("AED 180<", "AED 210<");
const cases = [
  ["Within budget", "review", html, {}],
  ["Exact limit", "review", html, { limit: "180" }],
  ["Different service", "review", html, { service: "Flat repair", limit: "60" }],
  ["Low budget", "stop", html, { limit: "150" }],
  ["Wrong currency", "stop", html, { currency: "USD" }],
  ["Unknown service", "stop", html, { service: "Full rebuild" }],
  ["Price mismatch", "stop", html.replace("AED 180<", "AED 179<"), {}],
  ["Terms missing", "stop", html.replace(">Booking terms</a>", ">Read more</a>"), {}],
  ["Link to other service", "stop", html.replace('href="/merchant/#tune-up"', 'href="/merchant/#flat-repair"'), {}],
  ["Different seller origin", "stop", html.replaceAll("/merchant/#tune-up", "https://other.example/book/tune-up"), {}],
  ["Price increase on both surfaces", "stop", raised, {}],
  ["Restored offer", "review", html, {}],
];
const outcomes = cases.map(([test, expected, source, override]) => {
  const match = matchOffer(check(source), { ...budget, ...override });
  const expectedId = override.service === "Flat repair" ? "flat-repair" : "tune-up";
  const pass = expected === match.decision && (expected === "stop" ? !match.offer : match.offer?.id === expectedId);
  return { test, expected, actual: match.decision, pass };
});
const variants = [
  ["No edits", html, false],
  ["New price", raised, true],
  ["New scope", html.replaceAll("lubricate the chain", "inspect the chain"), true],
  ["New terms link", html.replaceAll("/merchant/#terms", "/terms/2027"), true],
  ["New booking link", html.replaceAll("/merchant/#tune-up", "/book/tune-up"), true],
  ["New seller", html.replaceAll("Spoke Dubai", "New Spoke Dubai"), true],
  ["Removed service", html.replace('"@type": "Offer"', '"@type": "Thing"'), true],
  ["Unrelated copy", html.replace("<title>", "<title>New site · "), false],
];
const comparisons = variants.map(([test, source, expected]) => {
  if (test !== "No edits" && source === html) throw Error("Fixture change missing for " + test);
  const changes = compareOffers(approved, page, check(source));
  return { test, expectedChange: expected, changes, pass: !!changes.length === expected };
});
const passed = list => list.filter(x => x.pass).length;
const report = {
  scope: "Synthetic cases against one fictional shop. No network, model calls, payments or production orders.",
  decisionsPassed: passed(outcomes), decisionsTested: outcomes.length,
  comparisonsPassed: passed(comparisons), comparisonsTested: comparisons.length,
  outcomes, comparisons,
};
console.log(JSON.stringify(report, null, 2));
if (passed(outcomes) !== outcomes.length || passed(comparisons) !== comparisons.length) process.exitCode = 1;
