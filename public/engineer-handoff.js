const encoder = new TextEncoder();
const paths = new Set(["llms.txt", ".well-known/agent-card.json", "webmcp-tools.js", "listing.md"]);

export function makeHandoff(result, files = []) {
  const host = new URL(result.scan.url).hostname.toLowerCase();
  const slug = host.replace(/[^a-z0-9.-]/g, "-").slice(0, 100);
  const name = `agent-ready-${slug}.zip`;
  const score = Math.max(0, Math.min(100, Number(result.scan.score) || 0));
  const usable = new Map(
    files.filter(({ path, content, ok }) => paths.has(path) && ok === true && typeof content === "string" && content.trim())
      .map(({ path, content }) => [path, content]),
  );
  const summary = usable.size
    ? `Included draft files: ${[...usable.keys()].join(", ")}.`
    : "This bundle contains the scan output and plan only. No generated code is included yet.";
  const subject = `Agent Ready handoff: ${host}`;
  const body = [
    "Hi,",
    "",
    `Could you review the attached Agent Ready findings for ${host} (${score}/100) and suggest the first fix to implement?`,
    "",
    summary,
    "Start with README.md and ai-readiness-plan.md. Review the drafts on staging before publishing anything. An A2A Agent Card is only a draft until the declared endpoint is independently verified.",
    "",
    "Thanks!",
  ].join("\r\n");
  const readme = [
    "# Agent Ready engineer handoff",
    "",
    `Site: ${host}`,
    `Readiness score: ${score}/100 (one scan, not a certification).`,
    "",
    summary,
    "",
    "1. Read ai-readiness-plan.md and readiness-report.json.",
    "2. Review generated files, if included, as untrusted drafts. Apply the smallest useful change on a staging copy.",
    "3. Verify WebMCP in a supported browser and A2A separately against a live, owner-approved endpoint. Do not publish a card for an agent that is not running.",
    "4. Ask the owner to approve release. Nothing in this bundle was deployed or submitted.",
    "",
    "The report may contain excerpts from the website. Review the bundle before forwarding it.",
  ].join("\n");
  const report = {
    host,
    score,
    sections: (result.scan.sections ?? []).map(({ title, score, checks }) => ({
      title, score, checks: (checks ?? []).map(({ label, detail, pass }) => ({ label, detail, pass })),
    })),
  };
  return {
    name, subject, body, fileCount: usable.size,
    archive: makeZip(new Map([
      ["README.md", readme],
      ["ai-readiness-plan.md", result.plan ?? ""],
      ["readiness-report.json", JSON.stringify(report, null, 2)],
      ...usable,
    ])),
  };
}

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return ~crc >>> 0;
}

function littleEndian(...fields) {
  const bytes = new Uint8Array(fields.reduce((size, [, count = 2]) => size + count, 0));
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const [value, count = 2] of fields) {
    if (count === 4) view.setUint32(offset, value, true);
    else view.setUint16(offset, value, true);
    offset += count;
  }
  return bytes;
}

// ZIP "store" method; only fixed allow-listed paths, no dependency or upload.
function makeZip(entries) {
  const local = [];
  const central = [];
  let offset = 0;
  let centralSize = 0;
  for (const [path, text] of entries) {
    const name = encoder.encode(path);
    const data = encoder.encode(text);
    const common = [[20], [0], [0], [0], [33], [crc32(data), 4], [data.length, 4], [data.length, 4], [name.length], [0]];
    const header = littleEndian([0x04034b50, 4], ...common);
    const directory = littleEndian([0x02014b50, 4], [20], ...common, [0], [0], [0], [0, 4], [offset, 4]);
    local.push(header, name, data);
    central.push(directory, name);
    offset += header.length + name.length + data.length;
    centralSize += directory.length + name.length;
  }
  const end = littleEndian([0x06054b50, 4], [0], [0], [entries.size], [entries.size], [centralSize, 4], [offset, 4], [0]);
  return new Blob([...local, ...central, end], { type: "application/zip" });
}

function base64Lines(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary).match(/.{1,76}/g)?.join("\r\n") ?? "";
}

// The email file keeps its attachment. Some mail clients open .eml as a
// message to forward, rather than as an editable draft (X-Unsent is advisory).
export async function makeDraftEmail(handoff) {
  const asciiSubject = handoff.subject.replace(/[^ -~]/g, "").slice(0, 180);
  const boundary = "agent-ready-boundary";
  const zip = new Uint8Array(await handoff.archive.arrayBuffer());
  return new Blob([[
    "X-Unsent: 1",
    `Subject: ${asciiSubject}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(encoder.encode(handoff.body)),
    "",
    `--${boundary}`,
    `Content-Type: application/zip; name="${handoff.name}"`,
    `Content-Disposition: attachment; filename="${handoff.name}"`,
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(zip),
    "",
    `--${boundary}--`,
    "",
  ].join("\r\n")], { type: "message/rfc822" });
}
