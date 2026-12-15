import { baseline, compareOffers, matchOffer } from "/buyer.js";
const $ = id => document.getElementById(id);
let saved, page;
const format = amount => "AED " + Number(amount);
function render() {
  const { commerce, url } = page;
  const offer = commerce.offers.find(o => o.id === "tune-up");
  const result = matchOffer(commerce, { service: "Bike tune-up", currency: "AED", limit: "200" });
  const changes = saved ? compareOffers(saved, url, commerce) : [];
  const stopped = result.decision === "stop";
  $("outcome").classList.toggle("stopped", stopped);
  $("previous").textContent = saved ? format(saved.offers.find(o => o.id === "tune-up").price) : "Pending";
  $("latest").textContent = offer?.price ? format(offer.price) : "Unverified";
  $("test-decision").textContent = stopped ? "Buyer stopped" : "Within budget · Ready for human review";
  $("difference").textContent = changes.length ? changes[0] + " " + result.reason :
    (saved ? "All approved offer fields match. " : "") + result.reason;
  $("save-price").hidden = !!saved;
  $("save-price").disabled = !baseline(url, commerce) || stopped;
  $("raise-price").hidden = !saved || !!changes.length;
  $("restore-price").hidden = !changes.length;
}
async function inspect(scenario) {
  $("raise-price").disabled = $("restore-price").disabled = true;
  try {
    const response = await fetch("/api/example?scenario=" + scenario, { cache: "no-store" });
    if (!response.ok) throw Error();
    page = await response.json();
    render();
  } catch {
    $("test-decision").textContent = "Couldn’t read the example";
    $("difference").textContent = "Reload this page to start again.";
  } finally { $("raise-price").disabled = $("restore-price").disabled = false; }
}
$("save-price").addEventListener("click", () => {
  saved = baseline(page.url, page.commerce, [{ id: "tune-up", limit: "200" }]);
  render();
  $("raise-price").focus();
});
$("raise-price").addEventListener("click", () => inspect("increase"));
$("restore-price").addEventListener("click", () => inspect("original"));
inspect("original");
