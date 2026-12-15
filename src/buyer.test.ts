import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { baseline, compareOffers, matchOffer } from "../public/buyer.js";
import { offerHtml } from "../public/offers.js";
import { inspectCommerce } from "./commerce.js";

const url = "https://example.org/merchant/";
const html = readFileSync(new URL("../public/merchant/index.html", import.meta.url), "utf8");
const shop = inspectCommerce(html, url);
const saved = baseline(url, shop);

describe("owner evidence", () => {
  it("compares by offer ID and treats any missing or newly untrusted offer as a change", () => {
    const reordered = { ...shop, offers: shop.offers.toReversed() };
    expect(compareOffers(saved, url, reordered)).toEqual([]);
    const broken = inspectCommerce(html.replace("AED 180<", "AED 210<"), url);
    expect(baseline(url, broken)).toBeNull();
    expect(compareOffers(saved, url, broken).join(" ")).toContain("no longer passes");
    expect(compareOffers(saved, url, null)).toHaveLength(1);
    expect(compareOffers(saved, url, { ...shop, offers: shop.offers.slice(1) })[0]).toContain("removed");
  });

  it.each(["per hour · 2 hours minimum", "/month", "deposit only", "plus VAT", "per person", "a year", "/hr"])(
    "stops when a published price is qualified as %s", suffix => {
      const rate = inspectCommerce(html.replace("AED 180<", "AED 180 " + suffix + "<"), url);
      expect(matchOffer(rate, { service: "Bike tune-up", currency: "AED", limit: "200" }).decision).toBe("stop");
      expect(compareOffers(saved, url, rate).length).toBeGreaterThan(0);
    });

  it("flags a change in the text of terms on this page even when the link is unchanged", () => {
    const changed = inspectCommerce(html.replace("Cancel free", "Cancellation fee applies"), url);
    expect(compareOffers(saved, url, changed).join(" ")).toContain("On-page terms changed");
  });

  it("reruns both buyer decisions on a new release, and rejects corrupt tests", () => {
    const snapshot = baseline(url, shop, [{ id: "tune-up", limit: "150" }, { id: "tune-up", limit: "200" }]);
    expect(snapshot.budgets.map(b => b.decision)).toEqual(["stop", "review"]);
    expect(compareOffers(snapshot, url, shop)).toEqual([]);
    const raised = inspectCommerce(html.replaceAll("180", "210"), url);
    const changes = compareOffers(snapshot, url, raised);
    expect(changes).toHaveLength(2);
    expect(changes[1]).toContain("AED 200, the buyer decision changed from review to stop");
    expect(() => compareOffers({ ...snapshot, budgets: [{ limit: "-1" }] }, url, shop)).toThrow("invalid budget");
  });

  it("rejects malformed, ambiguous or different-page baselines", () => {
    for (const file of [null, {}, 2, "string", { ...saved, offers: [] }, { ...saved, offers: [null] },
      { ...saved, offers: [saved.offers[0], saved.offers[0]] }, { ...saved, url: url + "other" }]) {
      expect(() => compareOffers(file, url, shop)).toThrow("valid Agent Ready baseline");
    }
  });

  it("refuses a budget match without a unique fixed price", () => {
    const request = { currency: "AED", service: "Bike tune-up", limit: "180" };
    for (const offers of [[...shop.offers, shop.offers[0]], [{ ...shop.offers[0], action: "quote" }],
      [{ ...shop.offers[0], price: null }], [{ ...shop.offers[0], terms: null }]]) {
      expect(matchOffer({ ...shop, offers }, request).decision).toBe("stop");
    }
    expect(matchOffer(shop, request).decision).toBe("review");
    expect(matchOffer(shop, { ...request, limit: "179.999" }).decision).toBe("stop");
  });

  it("does not turn a pasted URL or markup into active content", () => {
    const fields = { id: "local", company: "Local & Co", name: "Tune-up", description: "Clean brakes",
      price: "180", currency: "aed", action: "buy", terms: "/terms", url: "/buy/local" };
    for (const patch of [{ company: "</script>" }, { id: '"></article>' }, { url: "javascript:alert(1)" },
      { terms: "https://unrelated.example/terms" }, { url: "/checkout?token=ABC" }, { url: "/terms" }]) {
      expect(() => offerHtml(url, { ...fields, ...patch })).toThrow();
    }
    expect(offerHtml(url, fields)).toContain("Local &amp; Co");
    const verified = inspectCommerce(offerHtml(url, fields), url);
    expect(verified.offers[0]).toMatchObject({ action: "buy", currency: "AED", blockers: [] });
  });
});
