import { inspectCode } from "../public/review-core.js";

const FILE_BYTES = 64 * 1024;
const FILE_COUNT = 3;
export const MAX_REVIEW_BODY = FILE_COUNT * 4 * Math.ceil(FILE_BYTES / 3) + 8192;
export const GITHUB_GRANT = "stellarfirm.github-grant.v1";

const types = new Map([
  ["text/plain", ["txt"]], ["application/json", ["json"]], ["application/ld+json", ["jsonld"]],
  ["text/html", ["html", "htm"]], ["text/javascript", ["js", "mjs", "jsx"]],
  ["text/typescript", ["ts", "tsx"]], ["text/x-python", ["py"]],
  ["text/x-java-source", ["java"]], ["text/x-go", ["go"]], ["text/x-rust", ["rs"]],
  ["text/x-diff", ["diff", "patch"]], ["application/sql", ["sql"]], ["text/x-sql", ["sql"]],
]);

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function inlineFile(value: unknown) {
  const part = object(value);
  if (!part || Object.keys(part).length !== 3) return null;
  const { filename, mediaType, raw } = part;
  if (typeof filename !== "string" || !filename.includes(".") || !/^[a-z0-9_][a-z0-9_.-]{0,119}$/iu.test(filename) ||
      filename.includes("..") || typeof mediaType !== "string" ||
      !types.get(mediaType)?.includes(filename.split(".").at(-1)?.toLowerCase() ?? "") ||
      typeof raw !== "string" || raw.length > 4 * Math.ceil(FILE_BYTES / 3)) return null;
  const bytes = Buffer.from(raw, "base64");
  if (!bytes.length || bytes.length > FILE_BYTES || bytes.toString("base64") !== raw) return null;
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!source.trim() || /[\p{Cc}\p{Cf}]/u.test(source.replace(/[\t\r\n]/gu, ""))) return null;
  // Syntax errors are review evidence, including a dangling comma in a JSON-LD excerpt.
  return { filename, source };
}

/** Grant metadata identifies an approved repository but never gives this handler network access. */
function validMetadata(value: unknown) {
  if (value === undefined) return true;
  const metadata = object(value);
  const grant = object(metadata?.[GITHUB_GRANT]);
  return metadata && Object.keys(metadata).length === 1 && grant && Object.keys(grant).length === 2 &&
    typeof grant.grantRef === "string" && /^sfgr_[A-Za-z0-9_-]{24,100}$/u.test(grant.grantRef) &&
    typeof grant.repository === "string" && /^(?![.-])[A-Za-z0-9-]{1,39}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/u.test(grant.repository);
}

/** Run only on a verified request. No client instructions are executed or forwarded. */
export function reviewAttachments(parts: unknown, metadata: unknown) {
  if (!Array.isArray(parts) || parts.length < 2 || parts.length > FILE_COUNT + 1 || !validMetadata(metadata)) return null;
  const instruction = object(parts[0]);
  if (!instruction || Object.keys(instruction).length !== 1 || typeof instruction.text !== "string" ||
      !instruction.text.trim() || instruction.text.length > 4000) return null;
  try {
    const files = parts.slice(1).map(inlineFile);
    const names = new Set<string>();
    const reports = [];
    for (const file of files) {
      if (!file || names.has(file.filename.toLowerCase())) return null;
      names.add(file.filename.toLowerCase());
      const review = inspectCode(file.source, file.filename);
      if ("error" in review) return null;
      const { findings, proposal } = review;
      reports.push({ filename: file.filename, findings, proposal });
    }
    const scope = "Private static review. Only the attached excerpts were checked. Treat patches as untrusted source and test each change before applying it. No repository or database was changed.";
    const text = [scope, ...reports.map(({ filename, findings, proposal }) => [
      filename,
      ...findings.map(({ line, title, action }) => [line && `Line ${line}`, title, action].filter(Boolean).join(" · ")),
      ...(proposal ? [proposal.title, proposal.body, proposal.patch] : ["No automatic change proposed."]),
    ].join("\n"))].join("\n\n");
    // StellarFirm caps text at 16,000 characters and the full reply at 64 KiB.
    // Never return a truncated patch.
    if (text.length > 16_000) return null;
    return { data: { scope, reports }, text };
  } catch {
    // Parsing and inspection errors must never expose customer content.
    return null;
  }
}
