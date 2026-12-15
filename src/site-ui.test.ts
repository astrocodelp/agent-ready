import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";

const home = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const shop = "https://shop.example/";
const event = (body: object) => JSON.stringify(body) + "\n";
const report = {
  checkedAt: "2026-12-16T00:00:00Z", cached: true, more: 40, analysis: "nexus",
  pages: [
    { url: shop, title: '<img src="https://invalid.example/">', status: "checked", offers: 2, evidence: ["AED 180"] },
    { url: shop + "news", title: "", status: "skipped", reason: "Blocked by robots.txt", offers: 0, evidence: [] },
  ],
  findings: Array.from({ length: 4 }, (_, n) => ({
    id: "p" + n, category: "catalog", severity: "high", title: "Mismatch " + n, fix: "Align both prices.",
    retest: "Repeat the scan.", urls: [shop], evidence: ["<script>throw 1</script>"],
  })),
};
const done = (changes = {}) => event({ type: "result", report: { ...report, ...changes } });

async function setup(responses: Response[]) {
  const { window } = new JSDOM(home, { url: "https://test.example/" });
  const doc = window.document;
  const get = (id: string) => doc.getElementById(id);
  const calls: { path: string, options: RequestInit }[] = [];
  vi.stubGlobal("document", doc);
  vi.stubGlobal("location", window.location);
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    if (path === "/api/status") return Response.json({ nexus: true });
    calls.push({ path, options });
    if (path.startsWith("/api/scan?")) {
      return Response.json({ scan: { url: shop, score: 76, sections: [], generationBlocked: "Unavailable" },
        links: { list: "/list", setup: "/setup" }, plan: "Plan" });
    }
    if (path !== "/api/site-scan" || !responses.length) throw Error("Unexpected request");
    return responses.shift();
  });
  await import("../public/app.js");
  get("url").value = shop;
  return { get, doc, calls, submit: () => get("scan-form").requestSubmit() };
}

describe("website scan", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("requires explicit consent and keeps local reviews out of the scan", async () => {
    const { get, calls, doc, submit } = await setup([new Response(done({ analysis: "rules" })), new Response(done())]);
    expect(get("scope-page").checked).toBe(true);
    expect(get("site-options").hidden).toBe(true);
    get("scope-site").click();
    expect(get("site-nexus").checked).toBe(false);
    get("code-source").value = "private code";
    submit();
    submit();
    expect(get("scan-button").disabled).toBe(true);
    expect(get("site-progress").hidden).toBe(false);
    await vi.waitFor(() => expect(get("site-report").hidden).toBe(false));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.options).toMatchObject({
      method: "POST", headers: { accept: "application/x-ndjson" },
      body: JSON.stringify({ url: shop, nexus: false }),
    });
    expect(get("site-source").textContent).toContain("Automated");
    expect(get("site-findings").querySelectorAll(":scope > article")).toHaveLength(3);
    expect(get("site-findings").querySelectorAll("article")).toHaveLength(4);
    expect(get("site-summary").textContent).toContain("1 page checked · 1 skipped · 40 more links found");
    expect(get("site-pages").textContent).toContain("Page 2");
    expect(get("site-pages").textContent).toContain("Blocked by robots.txt");
    expect(get("site-report").querySelector("img, script")).toBeNull();
    expect(doc.activeElement).toBe(get("site-title"));
    expect(get("site-report").textContent).toContain("US$149");
    get("site-nexus").click();
    submit();
    await vi.waitFor(() => expect(get("site-report").hidden).toBe(false));
    expect(calls[1]?.options.body).toBe(JSON.stringify({ url: shop, nexus: true }));
    expect(get("site-source").textContent).toContain("Cached report");
    expect(get("site-source").textContent).toContain("Nexus");
    expect(get("site-nexus").checked).toBe(false);
  });

  it("streams progress, explains a missing URL and reruns the selected page without site analysis", async () => {
    const encoder = new TextEncoder();
    let send: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start(controller) { send = controller; } });
    const { get, calls, submit } = await setup([new Response(stream)]);
    get("url").value = shop + "products/new";
    get("scope-site").click();
    submit();
    const progress = event({ type: "progress", checked: 1, total: 2 });
    send!.enqueue(encoder.encode(progress.slice(0, 7)));
    send!.enqueue(encoder.encode(progress.slice(7)));
    await vi.waitFor(() => expect(get("site-meter").value).toBe(1));
    expect(get("site-meter").max).toBe(2);
    send!.enqueue(encoder.encode(done({ analysis: "fallback", cached: false }).trim()));
    send!.close();
    await vi.waitFor(() => expect(get("site-report").hidden).toBe(false));
    expect(get("site-missing").hidden).toBe(false);
    expect(get("site-source").textContent).toContain("Nexus ranking unavailable");
    expect(get("site-pages").querySelectorAll("button")).toHaveLength(1);
    get("site-pages").querySelector("button").click();
    await vi.waitFor(() => expect(get("report").hidden).toBe(false));
    expect(calls[1]?.path).toBe("/api/scan?url=" + encodeURIComponent(shop) + "&refresh=1");
    expect(get("scope-page").checked).toBe(true);
    expect(get("site-report").hidden).toBe(false);
    expect(get("back-to-site").hidden).toBe(false);
  });

  it("shows all 20 pages and saves the same evidence without another request", async () => {
    const pages = Array.from({ length: 20 }, (_, i) => ({
      ...report.pages[0], url: i ? shop + "products/" + i : shop, title: "Product " + i,
    }));
    const { get, doc, calls, submit } = await setup([new Response(done({ pages, analysis: "rules" }))]);
    get("scope-site").click();
    submit();
    await vi.waitFor(() => expect(get("site-report").hidden).toBe(false));
    expect(get("site-pages").querySelectorAll("details")).toHaveLength(20);
    expect(get("site-review-link").hidden).toBe(false);
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    const save = vi.spyOn(doc.defaultView.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    get("site-download").click();
    expect(save).toHaveBeenCalledOnce();
    const blob = create.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe("application/json");
    expect(JSON.parse(await blob.text())).toEqual({ ...report, pages, analysis: "rules" });
    expect(calls).toHaveLength(1);
  });

  it("shows failed and incomplete scans without stale results or implicit consent on retry", async () => {
    const { get, submit } = await setup([
      new Response(done()),
      new Response(event({ type: "error", error: "Site unavailable." })),
      new Response(""),
      Response.json({ error: "Wait before retrying." }, { status: 429 }),
    ]);
    get("scope-site").click();
    submit();
    await vi.waitFor(() => expect(get("site-report").hidden).toBe(false));
    for (const hint of ["Site unavailable.", "ended early", "Wait before retrying."]) {
      get("site-nexus").click();
      submit();
      await vi.waitFor(() => expect(get("scan-status").textContent).toContain(hint));
      expect(get("site-report").hidden).toBe(true);
      expect(get("site-progress").hidden).toBe(true);
      expect(get("scan-button").disabled).toBe(false);
      expect(get("site-nexus").checked).toBe(false);
    }
  });

  it("allows cancellation and ignores a late report", async () => {
    const { get, calls, submit } = await setup([new Response(done())]);
    get("scope-site").click();
    submit();
    get("site-cancel").click();
    expect(calls[0]?.options.signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(get("scan-status").textContent).toContain("canceled"));
    expect(get("site-report").hidden).toBe(true);
    expect(get("scan-button").disabled).toBe(false);
  });
});
