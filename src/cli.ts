#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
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
    options: { out: { type: "string" }, only: { type: "string" } },
  });
  const [command, target] = positionals;
  const requested = values.only === undefined ? undefined : parseSelection(values.only.split(","));
  if ((command !== "scan" && command !== "fix") || !target || positionals.length !== 2 ||
    requested === null || (command === "scan" && (values.out || requested))) {
    console.error(
      "Usage: agent-ready scan <https://site>\n       agent-ready fix <https://site> [--out dir] [--only llms,webmcp,agent-card,listing]",
    );
    process.exitCode = 2;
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
