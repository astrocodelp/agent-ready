// Shared by A2A, the browser and the CLI. This code never follows a merchant link.
const amount = /^(0|[1-9]\d{0,11})(?:\.(\d{1,3}))?$/;
const money = (s) => {
  const match = typeof s === "string" && amount.exec(s);
  return match ? BigInt(match[1]) * 1000n + BigInt((match[2] ?? "").padEnd(3, "0")) : null;
};
const canonical = (s) => s.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
export function parseBuyer(text) {
  const m = /^(?:match|recheck ([a-f0-9]{64})) ([A-Z]{3}) (\S+) (https:\/\/\S+) ([^\p{C}]{1,120})$/iu.exec(text);
  if (!m || money(m[3]) === null || !m[5].trim()) return null;
  return { fingerprint: m[1]?.toLowerCase(), currency: m[2].toUpperCase(), limit: m[3], url: m[4], service: m[5].trim() };
}

export function matchOffer(commerce, request) {
  const stop = reason => ({ decision: "stop", reason });
  if (!commerce?.company || commerce.blockers.length)
    return stop("Resolve the company or catalog checks first.");
  const found = commerce.offers.filter(o => canonical(o.name) === canonical(request.service));
  if (!found.length) return stop("No exact service match. Check the published name.");
  if (found.length !== 1) return stop("Several services share that name. Ask the seller to distinguish them.");
  const offer = found[0];
  if (offer.blockers.length || !offer.terms || !offer.action || !offer.url)
    return stop("The offer is incomplete or conflicts with the page. Check its price, terms and link.");
  if (offer.action === "quote") return stop("Request a firm quote before comparing a budget.");
  const price = money(offer.price), limit = money(request.limit);
  if (price === null || limit === null) return stop("A fixed price and a valid spending limit are required.");
  if (offer.currency !== request.currency) return stop("The currencies differ. No conversion was assumed.");
  if (price > limit) return stop("The published price exceeds the spending limit.");
  return {
    decision: "review", reason: "The published offer fits the budget. Confirm the seller, terms and final total before continuing.",
    offer: { id: offer.id, name: offer.name, description: offer.description, currency: offer.currency, price: offer.price,
      action: offer.action, terms: offer.terms, termsHash: offer.termsHash, url: offer.url },
  };
}

const keys = ["id", "name", "description", "currency", "price", "action", "url", "terms", "termsHash"];
export function budgetCase(commerce, id, limit) {
  const offer = commerce?.offers.find(o => o.id === id);
  if (!offer?.currency || !offer.price || money(limit) === null || !offer.url || offer.action === "quote") return null;
  const { decision } = matchOffer(commerce, { service: offer.name, currency: offer.currency, limit });
  return { id, limit, currency: offer.currency, decision };
}
export function baseline(url, commerce, budgets = []) {
  if (!commerce?.company || commerce.blockers.length || !commerce.offers.length ||
      commerce.offers.some(o => o.blockers.length || !o.id || !o.url || !o.action || !o.terms) ||
      new Set(commerce.offers.map(o => o.id)).size !== commerce.offers.length) return null;
  const tests = budgets.map(test => budgetCase(commerce, test.id, test.limit));
  if (tests.length > 50 || tests.some(test => !test)) return null;
  return {
    budgets: tests,
    format: "agent-ready/offers-v1", url, company: commerce.company,
    offers: commerce.offers.map(o => Object.fromEntries(keys.map(k => [k, o[k]]))),
  };
}

// A file is a reference for comparison only. Never fetch, render markup or follow links from it.
export function compareOffers(saved, url, commerce) {
  if (!saved || saved.format !== "agent-ready/offers-v1" || saved.url !== url ||
      typeof saved.company !== "string" || !saved.company || !Array.isArray(saved.offers) ||
      !saved.offers.length || saved.offers.length > 100 ||
      saved.offers.some(o => !o || !o.id || !keys.every(k => typeof o[k] === "string" ||
        (o[k] === null && ["currency", "price", "termsHash"].includes(k)))) ||
      new Set(saved.offers.map(o => o.id)).size !== saved.offers.length)
    throw new Error("Choose a valid Agent Ready baseline for this exact page.");
  const budgets = saved.budgets === undefined ? [] : saved.budgets;
  if (!Array.isArray(budgets) || budgets.length > 50 || budgets.some(test => !test ||
      typeof test.id !== "string" || money(test.limit) === null || !["review", "stop"].includes(test.decision) ||
      !saved.offers.some(o => o.id === test.id && o.currency === test.currency && /^[A-Z]{3}$/.test(test.currency))))
    throw new Error("This baseline contains an invalid budget test.");
  if (!commerce) return ["The page could not be checked. Pause for review."];
  const changes = [];
  if (saved.company !== commerce.company) changes.push("Company changed. Confirm the seller.");
  const active = new Map(commerce.offers.map(o => [o.id, o]));
  if (!baseline(url, commerce)) changes.push("The page no longer passes the offer checks.");
  for (const before of saved.offers) {
    const after = active.get(before.id);
    if (!after) changes.push(before.name + " was removed or its identifier changed.");
    else {
      for (const k of keys) {
        if (k === "termsHash") {
          if (before[k] !== after[k] && before.terms === after.terms)
            changes.push(before.name + " · On-page terms changed. Read the current terms.");
        }
        else if (before[k] !== after[k]) {
          const label = { url: "destination", terms: "terms link" }[k] ?? k;
          const oldValue = before[k] ?? "missing", newValue = after[k] ?? "missing";
          changes.push(before.name + " · " + label + " changed from " + oldValue + " to " + newValue + (newValue.endsWith(".") ? "" : "."));
        }
      }
      active.delete(before.id);
    }
  }
  for (const o of active.values()) changes.push("New offer · " + o.name + ".");
  for (const test of budgets) {
    const current = budgetCase(commerce, test.id, test.limit);
    const result = current?.currency === test.currency ? current.decision : "unavailable";
    if (result !== test.decision)
      changes.push(test.id + " · For " + test.currency + " " + test.limit + ", the buyer decision changed from " + test.decision + " to " + result + ".");
  }
  return changes;
}
