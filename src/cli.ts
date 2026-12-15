#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { ARTIFACTS, generateAll, planMarkdown } from "./generate.js";
import { publicFetch } from "./fetcher.js";
import { stellarFirmLinks } from "./listing.js";
import { nexusFromEnv, streamChat } from "./nexus.js";
import { scanWebsite } from "./scan.js";

async function main() {
  const [command, target, flag, value] = process.argv.slice(2);
  if ((command !== "scan" && command !== "fix") || !target) {
    console.error(
      "Usage: agent-ready scan <https://site>\n       agent-ready fix <https://site> [--out dir]",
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
  const nexus = nexusFromEnv();
  if (!nexus) {
    console.error("Set NEXUS_API_KEY to generate files.");
    process.exitCode = 2;
    return;
  }
  const out = resolve(flag === "--out" && value ? value : "agent-ready-out");
  const write = async (path: string, content: string) => {
    const file = join(out, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
    console.error(`wrote ${file}`);
  };
  await write("PLAN.md", planMarkdown(scan));
  const started = Date.now();
  const pending: Promise<void>[] = [];
  await generateAll(
    scan,
    (messages, options) => streamChat(nexus, messages, options),
    (event) => {
      if (event.type === "file") pending.push(write(event.path, event.content));
      if (event.type === "stats") {
        const rate =
          event.outputTokens && event.totalMs
            ? ` ${Math.round(event.outputTokens / (event.totalMs / 1000))} tok/s`
            : "";
        console.error(`${event.artifact}: ${event.model}${rate} in ${event.totalMs} ms`);
      }
      if (event.type === "error") console.error(`${event.artifact}: ${event.message}`);
    },
  );
  await Promise.all(pending);
  console.error(
    `Done in ${Date.now() - started} ms. ${ARTIFACTS.length} files plus PLAN.md in ${out}.\nList it on StellarFirm: ${links.list}`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Failed.");
  process.exitCode = 1;
});
