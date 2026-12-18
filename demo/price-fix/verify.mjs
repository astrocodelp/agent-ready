import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeSite } from "../../dist/site-evidence.js";

const url = "https://shop.example/products/kit";
const scan = (stage) => analyzeSite([{
  url,
  html: readFileSync(new URL(`./${stage}.html`, import.meta.url), "utf8"),
}]);
const before = scan("before");
const after = scan("after");
const beforePrice = before.findings.find((finding) => finding.id === "price");
const afterOffer = after.summaries[0]?.offers[0];
assert.ok(beforePrice, "Expected a price finding in the before page");
assert.ok(!after.findings.some((finding) => ["price", "price-conflict"].includes(finding.id)),
  "The price finding should clear after publishing the same amount and currency twice");
assert.equal(afterOffer?.currency, "EUR");
assert.equal(Number(afterOffer?.price), 25);

console.log("LOCAL FIXTURE · No network, model call, or purchase");
console.log("BEFORE:", beforePrice.title);
console.log("AFTER: ", afterOffer.currency, afterOffer.price, "· price finding cleared");
