const byId = id => document.getElementById(id);
const links = [...document.querySelectorAll("article .book")];
const ids = links.map(link => link.closest("article").id);
const text = node => node.textContent.trim();
const unavailable = "The offer changed. Reload the shop and review the current price and terms.";

function readOffer(id) {
  const graph = JSON.parse(text(byId("catalog")))["@graph"];
  const company = graph.find(node => node["@type"] === "LocalBusiness");
  const service = graph.find(node => node["@type"] === "Service" && node.offers.identifier === id);
  const offer = service?.offers;
  const card = byId(id);
  const terms = text(document.querySelector("#terms p"));
  if (!offer || !terms || !ids.includes(id) ||
      company.name !== text(byId("merchant")) || service.provider["@id"] !== company["@id"] ||
      service.name !== text(card.querySelector("h2")) ||
      service.description !== text(card.querySelector("p")) ||
      offer.priceCurrency !== "AED" || !/^\d+\.00$/.test(offer.price) ||
      text(card.querySelector("strong")) !== `AED ${Number(offer.price)}` ||
      offer.url !== `/merchant/#${id}` || card.querySelector(".book").getAttribute("href") !== offer.url ||
      service.termsOfService !== "/merchant/#terms" ||
      card.querySelector("a:not(.book)").getAttribute("href") !== service.termsOfService) {
    throw new Error(unavailable);
  }
  return Object.freeze({
    offerId: id, seller: company.name, service: service.name, scope: service.description,
    price: offer.price, currency: offer.priceCurrency, terms, url: offer.url, termsUrl: service.termsOfService,
  });
}

let selected;
let preview;

function showStage(title, message, focus) {
  byId("stage").textContent = title;
  byId("message").textContent = message;
  if (focus) {
    byId("stage").focus({ preventScroll: true });
    byId("order").scrollIntoView?.({ block: "nearest" });
  }
}

function select(id, focus = false) {
  selected = null;
  preview = null;
  byId("quote").hidden = true;
  byId("approve").hidden = byId("review").hidden = byId("cancel").hidden = byId("receipt").hidden = true;
  byId("reference").textContent = "";
  byId("prepare").hidden = false;
  byId("approve").disabled = false;
  for (const link of links) link.removeAttribute("aria-current");
  try {
    selected = readOffer(id);
  } catch {
    showStage("Choose a repair", ids.includes(id) ? unavailable : "Choose one of the two published repairs.", focus);
    return;
  }
  byId(id).querySelector(".book").setAttribute("aria-current", "true");
  byId("seller").textContent = selected.seller;
  byId("service").textContent = selected.service;
  byId("total").textContent = `${selected.currency} ${Number(selected.price)}`;
  byId("quote").hidden = false;
  showStage("Your booking", "The agent will prepare the price and terms for you to review.", focus);
}

function current(quote) {
  try {
    return JSON.stringify(quote) === JSON.stringify(readOffer(quote.offerId)) &&
      text(byId("seller")) === quote.seller && text(byId("service")) === quote.service &&
      text(byId("total")) === `${quote.currency} ${Number(quote.price)}` &&
      (!preview || (text(byId("scope")) === quote.scope && text(byId("conditions")) === quote.terms));
  } catch {
    return false;
  }
}

function invalidate() {
  preview = selected = null;
  byId("quote").hidden = true;
  showStage("Review needed", unavailable, true);
}

function prepare() {
  if (!selected || !current(selected)) {
    invalidate();
    return;
  }
  preview = selected;
  byId("scope").textContent = preview.scope;
  byId("conditions").textContent = preview.terms;
  byId("prepare").hidden = true;
  byId("review").hidden = byId("approve").hidden = byId("cancel").hidden = false;
  showStage("Review booking", "Check the service, price and terms. Only you can approve this sandbox booking.", true);
  return { ...preview, status: "awaiting_approval", sandbox: true };
}

// The same exact quote always yields the same receipt, including after reload.
async function approve(event) {
  if (!event.isTrusted || !preview || byId("approve").disabled) return;
  const pending = preview;
  byId("approve").disabled = true;
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(pending));
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (pending !== preview) return;
    if (!current(pending)) return invalidate();
    const ref = Array.from(hash.slice(0, 6), byte => byte.toString(16).padStart(2, "0")).join("");
    preview = null;
    byId("reference").textContent = "SD-" + ref.toUpperCase();
    byId("approve").hidden = byId("cancel").hidden = true;
    byId("receipt").hidden = false;
    showStage("Sandbox receipt", "You approved this booking. No appointment was made and no money moved.", true);
  } catch {
    if (pending !== preview) return;
    byId("approve").disabled = false;
    showStage("Booking paused", "Open the sandbox over HTTPS to create a local receipt.", true);
  }
}

function choose(id) {
  const path = `/merchant/#${id}`;
  if (window.location.hash !== "#" + id) window.history.pushState(null, "", path);
  select(id, true);
}

for (const link of links) {
  link.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    choose(link.closest("article").id);
  });
}
byId("prepare").addEventListener("click", prepare);
byId("approve").addEventListener("click", approve);
byId("cancel").addEventListener("click", () => select(selected.offerId, true));
window.addEventListener("hashchange", () => {
  const id = window.location.hash.slice(1);
  if (id !== "terms") select(id || ids[0]);
});
const fragment = window.location.hash.slice(1);
select(!fragment || fragment === "terms" ? ids[0] : fragment);

const context = document.modelContext || navigator.modelContext;
if (typeof context?.registerTool === "function") {
  try {
    await context.registerTool({
      name: "prepare_bike_booking",
      description: "Prepare a Spoke Dubai sandbox booking for a person to review. Never approves, reserves or charges.",
      inputSchema: {
        type: "object", properties: { offerId: { type: "string", enum: ids } },
        required: ["offerId"], additionalProperties: false,
      },
      execute: async input => {
        if (!input || Object.keys(input).length !== 1 || !ids.includes(input.offerId)) {
          throw new Error("Provide only a published offerId.");
        }
        if (preview || !byId("receipt").hidden) throw new Error("A booking is already open.");
        choose(input.offerId);
        const result = prepare();
        if (!result) throw new Error(unavailable);
        return result;
      },
    });
  } catch {
    // Browsers without tool registration retain the same manual preview.
  }
}
