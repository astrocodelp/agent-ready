#!/usr/bin/env node
import { inspectCommerce } from "./commerce.js";
import { checkedUrl } from "./core/card.js";
import { compareOffers } from "../public/buyer.js";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { generateAll, parseSelection, planMarkdown, suggestedArtifacts } from "./generate.js";
import { publicFetch } from "./fetcher.js";
import { stellarFirmLinks } from "./listing.js";
import { nexusFromEnv, streamChat } from "./nexus.js";
import { scanWebsite } from "./scan.js";

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { html: { type: "string" }, baseline: { type: "string" }, out: { type: "string" }, only: { type: "string" } },
  });
  const [command, target] = positionals;
  const requested = values.only === undefined ? undefined : parseSelection(values.only.split(","));
  const review = command === "retest";
  if (!["scan", "fix", "retest"].includes(command ?? "") || !target || positionals.length !== 2 ||
      requested === null || (command !== "fix" && (values.out !== undefined || requested)) ||
      (review ? !values.baseline : values.baseline !== undefined || values.html !== undefined)) {
    console.error(
      "Usage: agent-ready scan <https://site>\n       agent-ready retest <https://site> --baseline offers.json [--html page.html]\n       agent-ready fix <https://site> [--out dir] [--only llms,webmcp,agent-card,listing]",
    );
    process.exitCode = 2;
    return;
  }
  if (review && values.baseline) {
    const file = await stat(values.baseline);
    if (!file.isFile() || file.size > 256 * 1024) throw new Error("Choose a baseline file under 256 KiB.");
    const saved: unknown = JSON.parse(await readFile(values.baseline, "utf8"));
    const url = checkedUrl(target).href;
    // Use the supplied URL only for resolving the local build's same-origin links.
    // A saved baseline can never select a network target or file.
    let commerce;
    if (values.html !== undefined) {
      const html = await stat(values.html);
      if (!html.isFile() || html.size > 512_000) throw new Error("Choose an HTML file up to 512,000 bytes.");
      commerce = inspectCommerce(await readFile(values.html, "utf8"), url);
    } else {
      const scan = await scanWebsite(url, publicFetch);
      if ("error" in scan) throw new Error(scan.error);
      if (scan.url !== url) throw new Error("The page redirected. Review the final address before running this check.");
      commerce = scan.commerce;
    }
    const changes = compareOffers(saved, url, commerce);
    console.log(JSON.stringify({ url, status: changes.length ? "review" : "unchanged", changes }, null, 2));
    if (changes.length) process.exitCode = 1;
    return;
  }
  const scan = await scanWebsite(target, publicFetch);
  if ("error" in scan) {
    console.error(scan.error);
    process.exitCode = 1;
    return;
  }
  const links = stellarFirmLinks(
    scan.origin,
    scan.site.agentCardValid ? (scan.site.agentCard?.url ?? null) : null,
  );
  if (command === "scan") {
    const { site: _site, ...report } = scan;
    console.log(JSON.stringify({ ...report, links }, null, 2));
    return;
  }
  const out = resolve(values.out || "agent-ready-out");
  const write = async (path: string, content: string) => {
    const file = join(out, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
    console.error(`wrote ${file}`);
  };
  await write("PLAN.md", planMarkdown(scan));
  if (scan.generationBlocked) {
    console.error(scan.generationBlocked);
    process.exitCode = 1;
    return;
  }
  const only = requested ?? suggestedArtifacts(scan);
  if (!only.length) {
    console.error("No missing drafts. Use --only to request a specific file.");
    return;
  }
  const nexus = nexusFromEnv();
  if (!nexus) {
    console.error("Set NEXUS_API_KEY to generate files.");
    process.exitCode = 2;
    return;
  }
  const started = Date.now();
  const drafts = new Map<string, string>();
  await generateAll(
    scan,
    (messages, options) => streamChat(nexus, messages, options),
    (event) => {
      if (event.type === "file") {
        if (event.ok) drafts.set(event.path, event.content);
        console.error(`${event.path}${event.ok ? "" : " skipped"}: ${event.notes.join(" ")}`);
      }
      if (event.type === "stats") {
        const rate =
          event.outputTokens && event.totalMs
            ? ` ${Math.round(event.outputTokens / (event.totalMs / 1000))} tok/s`
            : "";
        console.error(`${event.artifact}: ${event.model}${rate} in ${event.totalMs} ms`);
      }
      if (event.type === "error") console.error(`${event.artifact}: ${event.message}`);
    },
    only,
  );
  for (const [path, content] of drafts) await write(path, content);
  if (drafts.size !== only.length) process.exitCode = 1;
  console.error(`Done in ${Date.now() - started} ms. Wrote ${drafts.size} of ${only.length} drafts plus PLAN.md in ${out}.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Failed.");
  process.exitCode = 1;
});
