import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";

const html = readFileSync(new URL("../public/merchant/index.html", import.meta.url), "utf8");
const byId = (id: string) => document.getElementById(id) as HTMLElement;

async function openShop(hash = "") {
  const { window } = new JSDOM(html, { url: "https://shop.example/merchant/" + hash });
  const registerTool = vi.fn();
  Object.assign(window.document, { modelContext: { registerTool } });
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected request")));
  await import("../public/merchant/shop.js");
  expect(registerTool).toHaveBeenCalledTimes(1);
  return registerTool.mock.calls[0]![0];
}

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  window.close();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("Spoke Dubai sandbox", () => {
  it.each([
    ["#tune-up", "Bike tune-up", "AED 180"],
    ["#flat-repair", "Flat repair", "AED 60"],
  ])("preselects the published repair at %s without committing it", async (hash, name, price) => {
    await openShop(hash);
    expect(byId("service").textContent).toBe(name);
    expect(byId("total").textContent).toBe(price);
    expect(byId("approve").hidden).toBe(true);
    byId("prepare").click();
    expect(byId("scope").textContent).toEqual(document.querySelector(hash + " p")?.textContent);
    expect(byId("conditions").textContent).toEqual(document.querySelector("#terms p")?.textContent);
    expect(byId("approve").hidden).toBe(false);
    byId("approve").click();
    expect(byId("receipt").hidden).toBe(true);
    expect(byId("reference").textContent).toBe("");
  });

  it("allows only a published offer ID through the tool and protects an open preview", async () => {
    const tool = await openShop();
    expect(tool.name).toBe("prepare_bike_booking");
    for (const input of [{ offerId: "unknown" }, { offerId: "tune-up", approve: true }, { offerId: "tune-up", price: 1 }]) {
      await expect(tool.execute(input)).rejects.toThrow();
    }
    const result = await tool.execute({ offerId: "flat-repair" });
    expect(result).toMatchObject({
      status: "awaiting_approval", sandbox: true, offerId: "flat-repair",
      currency: "AED", price: "60.00", seller: "Spoke Dubai", service: "Flat repair",
      terms: document.querySelector("#terms p")!.textContent,
    });
    await expect(tool.execute({ offerId: "tune-up" })).rejects.toThrow();
    expect(byId("total").textContent).toBe("AED 60");
    byId("cancel").click();
    expect(byId("approve").hidden).toBe(true);
    expect(byId("receipt").hidden).toBe(true);
  });

  it("invalidates the preview when a different service is selected", async () => {
    await openShop();
    byId("prepare").click();
    document.querySelector<HTMLAnchorElement>("#flat-repair .book")!.click();
    expect(window.location.hash).toBe("#flat-repair");
    expect(byId("service").textContent).toBe("Flat repair");
    expect(byId("approve").hidden).toBe(true);
    expect(byId("prepare").hidden).toBe(false);
  });

  it.each(["#tune-up strong", "#terms p", "#tune-up p", "#catalog"])(
    "stops when %s changes after selection", async selector => {
      await openShop();
      document.querySelector(selector)!.textContent = "Changed";
      byId("prepare").click();
      expect(byId("message").textContent).toContain("offer changed");
      expect(byId("quote").hidden).toBe(true);
    },
  );

  it("does not substitute a different repair for an unknown offer", async () => {
    await openShop("#other");
    expect(byId("quote").hidden).toBe(true);
    expect(byId("receipt").hidden).toBe(true);
  });
});
