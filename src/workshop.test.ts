import { readFileSync } from "node:fs";
import { crc32 as nodeCrc32 } from "node:zlib";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { examples, makeKit, makeMailto, makeZip, MAILTO_LIMIT, searchOffers } from "../public/workshop/core.js";

const html = readFileSync(new URL("../public/workshop/index.html", import.meta.url), "utf8");
const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
const texts = (id: string) => [...document.querySelectorAll(`#${id} > li`)].map((li) => li.textContent);

async function open(search = "", fetchMock = vi.fn()) {
  const dom = new JSDOM(html, { url: `https://site.example/workshop/${search}` });
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("location", dom.window.location);
  vi.stubGlobal("getSelection", dom.window.getSelection.bind(dom.window));
  vi.stubGlobal("fetch", fetchMock);
  const click = vi.spyOn(dom.window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await import("../public/workshop/workshop.js");
  return { dom, click };
}
const submit = (id: string) => $(id).dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
const reply = (body: unknown, status = 200) => vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.restoreAllMocks();
});

describe("workshop page", () => {
  it("has no dropdown, textarea, inline script or style attribute and allows only same-origin fetches", () => {
    expect(html).not.toMatch(/<select|<textarea|<script>|\sstyle=|\sonclick=/i);
    expect(html).toContain("connect-src 'self'");
    expect(html).not.toMatch(/Agent Card|A2A|WebMCP|Nexus|Local mode|SHA-256/i);
    const dom = new JSDOM(html);
    expect(dom.window.document.querySelector("h1")?.textContent).toBe("What can an AI shopper find on your site?");
    expect(dom.window.document.querySelector('label[for="url"]')?.textContent).toBe("Your website");
    expect(dom.window.document.querySelector<HTMLInputElement>("#url")?.placeholder).toBe("https://your-site.com");
  });

  it("loads an example instantly from a chip without fetching", async () => {
    const fetchMock = vi.fn();
    await open("", fetchMock);
    expect($("found").hidden).toBe(true);
    (document.querySelector('[data-example="gift"]') as HTMLElement).click();
    expect(document.getElementById("found-title")!.textContent).toBe("Found 5 offers on palm-dune.example");
    expect($("example-note").hidden).toBe(false);
    expect($("warning").textContent).toContain("Agents may miss 2 of these: no structured data");
    expect(document.querySelectorAll("#offers .badge.ok")).toHaveLength(3);
    expect(texts("returned")).toHaveLength(3);
    expect(texts("returned").join("|")).toContain("Text only \u2014 price may be misread");
    expect(texts("missed")).toHaveLength(1);
    expect(texts("missed")[0]).toContain("Corporate gift box");
    (document.querySelector('[data-example="bike"]') as HTMLElement).click();
    expect(document.getElementById("found-title")!.textContent).toBe("Found 3 offers on fix-bay.example");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps ?topic=catalog|services as aliases for the examples", async () => {
    await open("?topic=services");
    expect(document.getElementById("found-title")!.textContent).toContain("fix-bay.example");
    vi.resetModules();
    await open("?topic=catalog");
    expect(document.getElementById("found-title")!.textContent).toContain("palm-dune.example");
  });

  it("looks up a typed URL through /api/page and renders the offers", async () => {
    const page = {
      url: "https://shop.example/", origin: "https://shop.example", title: "Shop",
      offers: [
        { name: "Blue <b>mug</b>", description: "", price: "12", currency: "EUR", url: "https://shop.example/mug", source: "microdata" },
        { name: "Plain mug", description: "Ceramic", price: "9", currency: "EUR", url: null, source: "page-text" },
      ],
      signals: { jsonLd: false, llmsTxt: false, sitemap: true },
    };
    const fetchMock = reply(page);
    await open("", fetchMock);
    $("url").value = "shop.example";
    submit("lookup");
    await vi.waitFor(() => expect($("found").hidden).toBe(false));
    expect(fetchMock).toHaveBeenCalledWith("/api/page?url=shop.example", expect.anything());
    expect(document.getElementById("found-title")!.textContent).toBe("Found 2 offers on shop.example");
    expect($("example-note").hidden).toBe(true);
    expect(document.querySelector("#offers li")!.textContent).toContain("Blue <b>mug</b>");
    expect(document.querySelector("#offers b")).toBeNull();
    expect($("warning").textContent).toContain("1 of these");
    expect($("signals").textContent).toBe("llms.txt: not found · Sitemap: found");
    expect(document.getElementById("offers")!.textContent).toContain("Read from page text");
  });

  it("shows plain-English errors", async () => {
    await open("", reply({ error: "That site doesn't let our reader in." }, 422));
    $("url").value = "https://nope.example";
    submit("lookup");
    await vi.waitFor(() => expect($("error").hidden).toBe(false));
    expect($("error").textContent).toBe("That site doesn't let our reader in.");
    vi.resetModules();
    await open("", vi.fn().mockRejectedValue(new Error("offline")));
    $("url").value = "https://nope.example";
    submit("lookup");
    await vi.waitFor(() => expect($("error").hidden).toBe(false));
    expect($("error").textContent).toBe("We couldn't reach that site. Check the address and try again.");
    expect($("found").hidden).toBe(true);
  });

  it("autoruns ?url=", async () => {
    const fetchMock = reply({ url: "https://a.example/", origin: "https://a.example", title: "A", offers: [], signals: { jsonLd: false } });
    await open("?url=https%3A%2F%2Fa.example", fetchMock);
    expect($("url").value).toBe("https://a.example");
    await vi.waitFor(() => expect($("found").hidden).toBe(false));
    expect(fetchMock).toHaveBeenCalledWith("/api/page?url=https%3A%2F%2Fa.example", expect.anything());
    expect(document.getElementById("found-title")!.textContent).toBe("No offers found on a.example");
    expect($("kit").hidden).toBe(true);
    expect($("offers").textContent).toContain("We only read this one page. Products may be loaded by scripts or live on other pages — run a full check on the home page.");
    expect(document.querySelector<HTMLAnchorElement>("#full-check")!.getAttribute("href")).toBe("/?url=https%3A%2F%2Fa.example%2F");
  });

  it("splits a customer search into returned and missed offers", async () => {
    await open("?topic=catalog");
    $("query").value = "gift boxes";
    submit("searchForm");
    expect(texts("returned").join("|")).toMatch(/Medjool gift box.*structured data.*Khalas/);
    expect(texts("returned").find((t) => t!.includes("Saffron date hamper"))).toContain("Text only");
    expect(texts("missed")).toHaveLength(1);
    expect(texts("missed")[0]).toContain("Corporate gift box");
    expect(texts("missed")[0]).toContain("no price");
    expect(document.getElementById("nothing")!.textContent).toContain("1 other offer didn't match");
    $("query").value = "pistachio tart";
    submit("searchForm");
    expect(document.getElementById("nothing")!.textContent).toContain("Nothing on this page matches");
  });

  it("collapses a long offers list after 8 rows", async () => {
    const offers = Array.from({ length: 11 }, (_, i) => ({ name: `Item ${i + 1}`, description: "", price: "5", currency: "USD", url: null, source: "json-ld" }));
    await open("", reply({ url: "https://big.example/", origin: "https://big.example", title: "Big", offers, signals: { jsonLd: true } }));
    $("url").value = "big.example";
    submit("lookup");
    await vi.waitFor(() => expect($("found").hidden).toBe(false));
    const rows = () => [...document.querySelectorAll<HTMLElement>("#offers > li")];
    expect(rows().filter((li) => !li.hidden)).toHaveLength(8);
    expect(rows().slice(8).every((li) => li.hasAttribute("hidden"))).toBe(true);
    expect(rows().slice(0, 8).some((li) => li.hasAttribute("hidden"))).toBe(false);
    expect(readFileSync(new URL("../public/workshop/workshop.css", import.meta.url), "utf8")).toContain("[hidden]{display:none!important}");
    expect($("more-offers").hidden).toBe(false);
    expect($("more-offers").textContent).toBe("Show all 11 offers");
    $("more-offers").click();
    expect(rows().filter((li) => !li.hidden)).toHaveLength(11);
    expect(rows().some((li) => li.hasAttribute("hidden"))).toBe(false);
    expect($("more-offers").hidden).toBe(true);
    (document.querySelector('[data-example="bike"]') as HTMLElement).click();
    expect($("more-offers").hidden).toBe(true);
  });

  it("renders the kit with textContent so page text cannot inject markup", async () => {
    const evil = {
      url: "https://x.example/", origin: "https://x.example", title: "X",
      offers: [{ name: "</script><img src=x onerror=alert(1)>", description: "", price: "5", currency: "USD", url: null, source: "json-ld" }],
      signals: { jsonLd: true },
    };
    await open("", reply(evil));
    $("url").value = "x.example";
    submit("lookup");
    await vi.waitFor(() => expect($("kit").hidden).toBe(false));
    expect(document.querySelector("#kit img")).toBeNull();
    expect(document.querySelector("#offers img")).toBeNull();
    expect(document.getElementById("jsonld")!.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("downloads a zip and opens a mailto with the code", async () => {
    const { click } = await open("?topic=catalog");
    const created: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => (created.push(b), "blob:kit"), revokeObjectURL: () => {} }));
    $("download").click();
    expect(created).toHaveLength(1);
    expect(click).toHaveBeenCalledTimes(1);
    $("email").value = "not an email";
    submit("mailForm");
    expect(document.getElementById("kit-status")!.textContent).toContain("email address");
    expect(click).toHaveBeenCalledTimes(1);
    $("email").value = "dev@company.com";
    submit("mailForm");
    expect(click).toHaveBeenCalledTimes(3);
    const links = click.mock.contexts.map((a) => (a as HTMLAnchorElement).href);
    expect(links[1]).toBe("blob:kit");
    expect(links[2]).toMatch(/^mailto:dev@company\.com\?subject=/);
    expect(links[2]!.length).toBeLessThanOrEqual(1900);
  });
});

describe("core", () => {
  it("folds word forms without fixture-specific aliases", () => {
    const offers = [
      { name: "Wheel repair", description: "Spokes", price: "5", currency: "AED", url: null, source: "json-ld" },
      { name: "Gift boxes", description: "", price: null, currency: null, url: null, source: "microdata" },
    ];
    expect(searchOffers("wheel repairs", offers).returned.map((r) => r.offer.name)).toEqual(["Wheel repair"]);
    expect(searchOffers("repairing wheels please", offers).returned).toHaveLength(1);
    const noPrice = searchOffers("gift box", offers);
    expect(noPrice.returned).toHaveLength(0);
    expect(noPrice.missed[0]!.reason).toContain("no price");
    const mixed = searchOffers("mug", [
      { name: "Text mug", description: "", price: "9", currency: "USD", url: null, source: "page-text" },
      { name: "Script mug", description: "", price: "9", currency: "USD", url: null, source: "json-ld", scripted: true },
      { name: "Bowl", description: "", price: "9", currency: "USD", url: null, source: "json-ld" },
    ]);
    expect(mixed.returned.map((r) => [r.offer.name, r.note])).toEqual([["Text mug", "Text only \u2014 price may be misread"]]);
    expect(mixed.missed.map((r) => r.offer.name)).toEqual(["Script mug"]);
    expect(mixed.others).toBe(1);
    expect(searchOffers("the", offers).empty).toBe(true);
    expect(Object.keys(examples)).toEqual(["gift", "bike"]);
  });

  it("writes a valid STORE zip", () => {
    const files = { "a.txt": "hello", "dir/é.json": '{"x":1}' };
    const zip = makeZip(files);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    let at = view.getUint32(end + 16, true);
    const names: string[] = [];
    for (let i = 0; i < 2; i++) {
      expect(view.getUint32(at, true)).toBe(0x02014b50);
      expect(view.getUint16(at + 10, true)).toBe(0); // STORE
      const [crc, size, nameLen, extra, comment, local] = [16, 24, 28, 30, 32, 42].map((o, j) =>
        j === 0 || j === 1 || j === 5 ? view.getUint32(at + o, true) : view.getUint16(at + o, true));
      const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen!));
      names.push(name);
      const data = zip.subarray(local! + 30 + nameLen!, local! + 30 + nameLen! + size!);
      expect(new TextDecoder().decode(data)).toBe((files as Record<string, string>)[name]);
      expect(nodeCrc32(data)).toBe(crc);
      expect(view.getUint32(local!, true)).toBe(0x04034b50);
      at += 46 + nameLen! + extra! + comment!;
    }
    expect(names).toEqual(["a.txt", "dir/é.json"]);
  });

  it("builds JSON-LD and llms.txt from the offers and truncates the email body", () => {
    const kit = makeKit(examples.bike.page, "Service");
    const json = JSON.parse(kit.jsonld.replace(/^<script[^>]*>|<\/script>$/g, ""));
    expect(json["@graph"][1]).toMatchObject({ "@type": "Service", name: "Bike tune-up", offers: { price: "110", priceCurrency: "AED" } });
    expect(kit.llms).toContain("- [Bike tune-up](https://fix-bay.example/tune-up): Gear adjustment and brake inspection. Price: AED 110.");
    expect(Object.keys(kit.files)).toEqual(["README.txt", "product-jsonld.html", "llms.txt"]);

    const big = { ...examples.gift.page, offers: Array.from({ length: 40 }, (_, i) => ({ ...examples.gift.page.offers[0]!, name: `Box ${i}` })) };
    const mail = makeMailto("dev@company.com", makeKit(big));
    const body = decodeURIComponent(mail.split("&body=")[1]!);
    expect(mail.length).toBeLessThanOrEqual(1900);
    expect(MAILTO_LIMIT).toBe(1900);
    expect(body).toContain("Full code is in the attached download (agent-ready-fixes-" + makeKit(big).host + ".zip).");
    expect(() => makeMailto("dev@company.com", makeKit({ ...big, offers: big.offers.map((o) => ({ ...o, name: "🚲".repeat(60) })) }))).not.toThrow();
    const small = { ...examples.bike.page, offers: examples.bike.page.offers.slice(0, 1) };
    expect(makeMailto("dev@company.com", makeKit(small))).not.toContain("attached%20download");
  });
});
