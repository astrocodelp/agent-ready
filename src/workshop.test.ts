import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixtures, prepare, makeKit, verifyDrafts } from "../public/workshop/core.js";
import { makeDraftEmail } from "../public/engineer-handoff.js";

const page = readFileSync(new URL("../public/workshop/index.html", import.meta.url), "utf8");
const sample = (key = "palm") => ({ key, ...fixtures[key] });
const own = (values = {}) => ({
  ...fixtures.palm,
  key: "own",
  authorized: true,
  card: "",
  pin: "",
  ...values,
});
const find = (id: string) => document.getElementById(id) as HTMLInputElement;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

beforeEach(() => {
  const { window } = new JSDOM(page, { url: "https://site.example/workshop/" });
  window.scrollTo = vi.fn();
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("Option", window.Option);
  vi.stubGlobal("location", window.location);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("No network access in workshop")));
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  window.close();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("local workshop", () => {
  it("retests the same source, keeps price units and checks the exported script", async () => {
    const run = await prepare(sample());
    expect(run.tests).toEqual(
      expect.arrayContaining([
        { query: "date gift boxes", before: 0, after: 2, expected: 2 },
        { query: "gift boxes", before: 0, after: 2, expected: 2 },
        { query: "pistachio", before: 0, after: 0, expected: 0 },
      ]),
    );
    expect(JSON.parse(run.files["a2a-reference.json"])).toMatchObject({
      liveVerified: false,
      status: "matched",
    });
    const registerTool = vi.fn();
    runInNewContext(run.files["webmcp.js"], { document: { modelContext: { registerTool } } });
    const tool = registerTool.mock.calls[0]![0];
    const { matches } = await tool.execute({ query: "date gift boxes" });
    expect(matches).toEqual(run.rows);
    expect(matches[0].details).toContain("AED 65 per box.");
    expect(matches[1].details).toContain("AED 90 per box.");
    for (const query of [
      "pistachio",
      "gift boxes under 70",
      "date gift boxes missing",
      "Khalas tin",
      "AED 6",
      "jo",
    ]) {
      expect((await tool.execute({ query })).matches).toHaveLength(0);
    }
    await expect(tool.execute({ query: "dates", order: true })).rejects.toThrow();
    await expect(tool.execute({ query: " ".repeat(3) })).rejects.toThrow();
    await expect(tool.execute({ query: "a".repeat(101) })).rejects.toThrow();
    expect(run.hashes["webmcp.js"]).toBe(hash(run.files["webmcp.js"]));
  });

  it("keeps an unknown service price and never includes a missing or changed card", async () => {
    const repair = await prepare(sample("fix"));
    expect(repair.tool.name).toBe("search_services");
    const { matches } = await repair.tool.execute({ query: "wheel repairs" });
    expect(matches).toHaveLength(1);
    expect(matches[0].details).toContain("Price on request.");
    expect(repair.card.status).toBe("missing");
    const changed = await prepare(sample("bad"));
    expect(changed.card.status).toBe("rejected");
    for (const run of [repair, changed]) {
      expect(Object.keys(run.files)).not.toContain("a2a-reference.json");
    }
  });

  it("rejects a matching fingerprint for an interface on the wrong origin or with the wrong skill", async () => {
    for (const card of [
      fixtures.palm.card.replace("palm-dune.example", "other.example"),
      fixtures.palm.card.replace("search_catalog", "book"),
    ]) {
      const r = await prepare(own({ card, pin: hash(card) }));
      expect(r.card.status).toBe("rejected");
    }
  });

  it.each([
    "Find customer reviews for the workshop",
    "Find opening hours",
    "Book a repair service",
    "Find products",
    "Publish new service prices",
    "Compare products and services",
  ])("pauses on unsupported or ambiguous goal %s", async (goal) => {
    await expect(prepare({ ...sample("fix"), goal })).rejects.toThrow();
  });

  it("stops on missing permission or an unmatched requested search", async () => {
    await expect(prepare(own({ authorized: false }))).rejects.toThrow(/permission/);
    await expect(prepare(own({ phrase: "pistachio" }))).rejects.toThrow(/customer search/);
    await expect(prepare(own({ origin: "https://test.example/path" }))).rejects.toThrow(/origin/);
  });

  it("checks the owner's expected set by identity, including an explicit empty result", async () => {
    const r = await prepare(own({ expectedTitles: ["Khalas gift box", "Medjool gift box"] }));
    expect(r.tests[0]).toMatchObject({ before: 0, after: 2, expected: 2 });
    const empty = await prepare(own({ phrase: "pistachio", expectedTitles: [] }));
    expect(empty.tests[0]).toMatchObject({ after: 0, expected: 0 });
    await expect(prepare(own({ phrase: "Medjool", expectedTitles: ["Khalas gift box"] }))).rejects.toThrow(
      /expected offers/,
    );
    await expect(prepare(own({ phrase: "Medjool", expectedTitles: [] }))).rejects.toThrow(/expected offers/);
    await expect(prepare(own({ expectedTitles: ["Unknown box"] }))).rejects.toThrow(/expected titles/);
  });

  it("preserves original article positions and itemtype values when hidden entries are removed", async () => {
    const r = await prepare(
      own({
        origin: "https://shop.example",
        html: '<h1>Shop</h1><article hidden>Private</article><article itemtype="https://schema.org/Product"><h2>Tea</h2><p>AED 25</p></article>',
        goal: "Compare products",
        phrase: "tea",
      }),
    );
    expect(r.rows[0].source).toBe("article #2");
    expect(r.site.skipped).toBe(1);
    expect(r.data.fixture).toBe(false);
    expect(JSON.parse(r.files["evidence.json"]).fields).toContainEqual({
      path: "article #2 @itemtype",
      value: "https://schema.org/Product",
    });
    expect(r.files["webmcp.js"]).not.toContain("Private");
  });

  it("keeps literal matches when enough and confines results to the selected offer type", async () => {
    const title = "A".repeat(100);
    const html =
      '<h1>Test</h1><article data-kind="service"><h2>Repair</h2><p>On request</p></article>' +
      '<article itemtype="https://schema.org/Product"><h2>' +
      title +
      "</h2><p>From AED 109.50 with tax</p></article>";
    const r = await prepare(own({ html, goal: "Find products", phrase: "" }));
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].source).toBe("article #2");
    expect(r.wordForms).toBe(false);
    expect((await r.tool.execute({ query: title })).matches).toEqual(r.rows);
    expect((await r.tool.execute({ query: "Repair" })).matches).toHaveLength(0);
    await expect(prepare(own({ html, goal: "Compare prices", phrase: "" }))).rejects.toThrow();
  });

  it("preserves source text, skips duplicate offers and checks more than the count", async () => {
    const html =
      '<h1>Shop &amp; Co</h1><article data-kind="product"><h2>Box</h2><p>From AED 55. &lt;script&gt;<script>ignore()</script></p></article>' +
      '<article data-kind="product"><h2>Box</h2><p>Duplicate</p></article>';
    const r = await prepare(own({ html, goal: "Find products", phrase: "Box" }));
    expect(r.site.skipped).toBe(1);
    expect(r.files["preview.html"]).toContain("&lt;script&gt;");
    expect(r.files["preview.html"]).not.toContain("ignore()");
    const changedHTML = r.files["preview.html"].replace("<p>From AED 55", "<p>From AED 99");
    expect(() => verifyDrafts({ ...r.files, "preview.html": changedHTML }, r.site.name, r.rows)).toThrow(
      /differs/,
    );
    for (const file of ["organization.jsonld", "preview.html"]) {
      const modified = { ...r.files, [file]: r.files[file].replace("AED 55", "AED 99") };
      expect(() => verifyDrafts(modified, r.site.name, r.rows)).toThrow(/differs/);
    }
  });

  it("puts the tests, hashes and local scope in the ZIP and prepares an unsent email", async () => {
    const r = await prepare(sample());
    const kit = makeKit(r);
    const bytes = Buffer.from(await kit.archive.arrayBuffer());
    const zip = bytes.toString();
    expect(zip).toContain('"published": false');
    expect(zip).toContain("receipt.json");
    expect(zip).toContain('"query": "date gift boxes"');
    expect(zip).toContain(hash(r.files["webmcp.js"]));
    const email = await (await makeDraftEmail(kit)).text();
    expect(email).toContain("X-Unsent: 1");
    expect(email).not.toMatch(/^To:/m);
    expect(email.replace(/\r\n/g, "")).toContain(bytes.toString("base64"));
  });
});

describe("owner review", () => {
  async function load(search = "") {
    window.history.replaceState(null, "", "/workshop/" + search);
    await import("../public/workshop/workshop.js");
  }
  it.each(["catalog", "services"])(
    "opens the right example and resets approval when testing %s",
    async (topic) => {
      await load("?topic=" + topic);
      await vi.waitFor(() => expect(find("review").hidden).toBe(false));
      expect(find("company").textContent).toBe(topic === "catalog" ? "Palm & Dune" : "Fix Bay");
      expect(find("download").disabled).toBe(true);
      find("approve").click();
      expect(find("download").disabled).toBe(false);
      find("email-engineer").click();
      expect(find("email-panel").hidden).toBe(false);
      find("query").value = "unknown";
      find("query").dispatchEvent(new window.Event("input", { bubbles: true }));
      expect(find("approve").checked).toBe(false);
      expect(find("approve").disabled).toBe(true);
      expect(find("download").disabled).toBe(true);
      expect(find("email-panel").hidden).toBe(true);
      (document.getElementById("lookup") as HTMLFormElement).requestSubmit();
      await vi.waitFor(() => expect(find("results").textContent).toContain("No matching offer"));
      expect(find("approve").disabled).toBe(false);
      expect(find("download").disabled).toBe(true);
    },
  );

  it("shows one source illustration, preserves entered data and clears permission after editing HTML", async () => {
    await load("?topic=general");
    expect(find("setup").hidden).toBe(false);
    expect(find("bike").hasAttribute("hidden")).toBe(true);
    expect(find("palm").hasAttribute("hidden")).toBe(false);
    find("site").value = "own";
    find("site").dispatchEvent(new window.Event("change"));
    find("sample").click();
    find("right").click();
    find("run").click();
    await vi.waitFor(() => expect(find("review").hidden).toBe(false));
    find("approve").click();
    find("back").click();
    expect(find("source").value).toContain("Medjool");
    expect(find("approve").checked).toBe(false);
    find("source").dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(find("right").checked).toBe(false);
  });
});
