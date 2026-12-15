import { describe, expect, it, vi } from "vitest";
import { analyzePage, inspectWebsite } from "./website.js";

const html = `<html><head><title>Studio</title><link rel="canonical" href="https://studio.example/"><meta name="description" content="Illustration"><script type="application/ld+json">{"@type":"Organization"}</script></head><body><main><h1>Studio</h1><p>${"Our artists draw landscapes. ".repeat(8)}</p><a href="/work">View work</a><script>hiddenCode</script><div hidden>hiddenCopy</div><div aria-hidden="true">hiddenSecret</div><textarea>hiddenValue</textarea></main></body></html>`;
describe("website check", () => {
  it("extracts inert text and separates discovery hints from page structure", () => {
    const page = analyzePage(html);
    expect(page.score).toBe(100);
    expect(page.structured).toBe(true);
    expect(page.text).toContain("View work");
    expect(page.text).not.toContain("hidden");
    expect(
      analyzePage(
        '<meta name="robots" content="noindex"><script>document.write("x")</script>',
      ),
    ).toMatchObject({ text: "", noindex: true, score: 0 });
  });
  it("reads only the submitted page and the two public discovery files", async () => {
    const reader = vi.fn(async (url: URL) => ({
      body:
        url.pathname === "/sitemap.xml"
          ? "<urlset/>"
          : url.pathname === "/llms.txt"
            ? "# Studio"
            : html,
    }));
    expect(await inspectWebsite("studio.example/work", reader)).toMatchObject({
      report: { sitemap: true, index: true, score: 100 },
    });
    expect(reader.mock.calls.map(([url]) => url.pathname)).toEqual([
      "/work",
      "/sitemap.xml",
      "/llms.txt",
    ]);
  });
  it("rejects private addresses, secret-bearing URLs and unrelated redirects", async () => {
    const reader = vi.fn(async () => ({ redirect: "https://other.example/" }));
    for (const site of [
      "http://studio.example",
      "https://127.0.0.1",
      "https://x.local",
      "https://user@studio.example",
      "studio.example/?secret=x",
      "studio.example/#private",
      "https://studio.example:5000",
    ])
      expect(await inspectWebsite(site, reader)).toHaveProperty("error");
    expect(reader).not.toHaveBeenCalled();
    expect(await inspectWebsite("studio.example", reader)).toHaveProperty(
      "error",
    );
    expect(reader).toHaveBeenCalledTimes(1);
  });
  it("handles www redirects, bounded previews and unavailable optional files", async () => {
    const result = await inspectWebsite("studio.example", async (url, kind) => {
      if (kind !== "html") throw Error();
      if (url.hostname === "studio.example")
        return { redirect: "https://www.studio.example/" };
      return { body: `<p>${"a".repeat(42000)}</p>` };
    });
    expect(result).toMatchObject({
      report: {
        url: "https://www.studio.example/",
        truncated: true,
        sitemap: false,
        index: false,
      },
    });
  });
});
