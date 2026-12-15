// Shared by the browser and the separately authorized attachment reviewer.
// No execution, DOM, requests or persistence. Only proposed diffs contain source.
export const LIMIT = 64 * 1024;
export const tooLarge = "Choose a shorter excerpt. The limit is 64 KiB of UTF-8 text.";
export const textOnly = "Use a supported UTF-8 code file or paste a plain text excerpt.";
export const supportedFile = (name) => /\.(?:html?|m?js|jsx|tsx?|json(?:ld)?|txt|py|java|go|rs|sql|diff|patch)$/i.test(name);

function sourceError(source) {
  if (source.length > LIMIT || new TextEncoder().encode(source).length > LIMIT) return tooLarge;
  if (!source.trim()) return "Paste a snippet or choose a file with code.";
  if (/[\x00-\x08\x0b\x0e-\x1f\u202a-\u202e\u2066-\u2069]/.test(source)) return textOnly;
  if (/-----BEGIN [\w ]*PRIVATE KEY-----|\bBearer\s+\S{8,}|\b(?:gh[pousr]_|github_pat_)[a-z0-9_]{12,}|(?:api[_-]?key|password|access[_-]?token)["']?\s*[:=]\s*["'][^"'\s]{4,}/i.test(source)) {
    return "Possible credential detected. Remove secrets before reviewing.";
  }
}

// Build one contextual unified hunk. Never use a path from inside a diff.
function proposalFor(source, filename, index, corrected, title, body) {
  if (filename.length > 200 || !filename.split("/").every((part) => /^[\w][\w.-]*$/.test(part))) return;
  if (/\r(?!\n)/.test(source)) return;
  const lines = source.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const first = Math.max(0, index - 3);
  const context = lines.slice(first, index + 4);
  if (context.some((line) => line.length > 256)) return;
  const range = (first + 1) + "," + context.length;
  const patch = ["--- a/" + filename, "+++ b/" + filename, "@@ -" + range + " +" + range + " @@"];
  const emit = (prefix, line, position) => {
    patch.push(prefix + line);
    if (position === lines.length - 1 && !source.endsWith("\n")) patch.push("\\ No newline at end of file");
  };
  context.forEach((line, i) => {
    const position = first + i;
    if (position === index) {
      emit("-", line, position);
      emit("+", corrected, position);
    } else emit(" ", line, position);
  });
  return { title, body, patch: patch.join("\n") + "\n" };
}

function jsonCorrection(source, filename) {
  if (filename && !/\.json(ld)?$/i.test(filename)) return;
  // Only repair a single dangling comma if that change yields a JSON-LD object.
  const comma = /,(?=\s*[}\]])/.exec(source);
  if (!comma) return;
  const candidate = source.slice(0, comma.index) + source.slice(comma.index + 1);
  let value;
  try {
    value = JSON.parse(candidate);
  } catch {
    return;
  }
  if (!value?.["@context"] || !value["@type"]) return;
  const row = source.slice(0, comma.index).split("\n").length - 1;
  return proposalFor(source, filename || "schema.jsonld", row, candidate.split("\n")[row],
    "Remove a trailing comma from JSON-LD",
    "One comma prevented the structured data from parsing. Confirm the file path, check the change against the complete file, then parse it again and compare every offer with the published page. No page was changed.");
}

// Narrow type correction only. Do not infer safety or turn a hint on.
function hintCorrection(source, filename) {
  if ((filename && !/\.(?:m?js|jsx|tsx?)$/i.test(filename)) || /[\x60]|\/\*|\\\r?\n/.test(source)) return;
  if (source.split("registerTool").length !== 2 || source.split("readOnlyHint").length !== 2) return;
  const start = /^[ \t]*(?:navigator|document)\.modelContext\.registerTool\(\{[ \t]*\r?$/m.exec(source);
  if (!start) return;
  const lines = source.slice(start.index).split("\n");
  // Only accept literal metadata before a top-level annotations block.
  let i = 1;
  while (i < lines.length && /^(?:(?:name|description)\s*:\s*("[^"]*"|'[^']*')|inputSchema\s*:\s*\{[^{}]*\}),$/.test(lines[i].trim())) i++;
  if (!lines[i]?.trim().startsWith("annotations:")) return;
  if (/^annotations:\s*\{$/.test(lines[i].trim())) i++;
  if (!/^(?:annotations:\s*\{\s*)?readOnlyHint\s*:\s*(?:"false"|'false')\s*,?\s*\}?,?$/.test(lines[i]?.trim())) return;
  if (!lines.slice(i + 1).some((line) => /^\}\);?$/.test(line.trim()))) return;
  const index = source.slice(0, start.index).split("\n").length - 1 + i;
  return proposalFor(source, filename || "tool.js", index, lines[i].replace(/"false"|'false'/, "false"),
    "Use a boolean for the WebMCP read-only hint",
    "JavaScript treats the string “false” as truthy. Preserve the declared false value as a boolean. Check the handler for side effects, test registration in a supported browser and verify that writes still require permission.");
}

export function isMigration(source, filename) {
  return /\.sql$/i.test(filename) || /^\s*(?:CREATE|ALTER|DROP|TRUNCATE|DELETE|UPDATE|INSERT|SELECT)\s+/i.test(source);
}

function migrationReview(source, filename) {
  // Accept one ordinary named index only. Never infer schema changes from a fragment.
  const simple = /^CREATE[ \t]+INDEX[ \t]+[a-z_]\w*[ \t]+ON[ \t]+(?:[a-z_]\w*\.)?[a-z_]\w*[ \t]*\([ \t]*[a-z_]\w*[ \t]*\);[ \t]*$/i;
  const statement = source.replace(/\r?\n$/, "");
  const findings = [];
  let proposal;
  if ((!filename || /\.sql$/i.test(filename)) && simple.test(statement)) {
    const corrected = source.split("\n")[0].replace(/^CREATE[ \t]+INDEX/i, "$& IF NOT EXISTS");
    proposal = proposalFor(source, filename || "migration.sql", 0, corrected,
      "Guard index creation in an unapplied PostgreSQL migration",
      "Use only for an unapplied PostgreSQL migration. IF NOT EXISTS checks the name alone. Compare the table, column and index definition. Stop if they differ. Review locks and rollback with the database owner, then test twice in staging. No migration was run.");
  }
  if (proposal) {
    findings.push({ line: 1, title: "Index creation can fail on a repeat run", action: "For an unapplied PostgreSQL migration, compare any same-name index with the intended definition before considering the guard." });
  } else {
    const change = /\b(?:DROP|TRUNCATE|ALTER|DELETE|UPDATE|INSERT|CREATE)\b/i.exec(source);
    findings.push({
      line: change ? source.slice(0, change.index).split(/\r\n?|\n/).length : 1,
      title: change ? "Database change needs manual review" : "Check the query with the database owner",
      action: "No edit proposed. Only a single plain CREATE INDEX statement on one column qualifies. Check permissions, locks, affected rows and rollback in staging.",
    });
  }
  return { findings, proposal };
}

function structuredData(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return ["Check the JSON syntax", "Use double quotes, remove trailing commas and close every bracket. For a template, try the rendered JSON.", true];
  }
  const entities = Array.isArray(parsed) ? parsed : [parsed];
  const schema = entities.find((entry) => entry?.["@context"]);
  if (!schema) return ["No JSON-LD context found", "For a product page, use a schema.org context and describe the product and its offers."];
  if (!schema["@type"] && !schema["@graph"]) return ["No entity type found", "Add an @type such as Product or Service, or describe the entities in an @graph."];
  const offers = Array.isArray(schema.offers) ? schema.offers : [schema.offers ?? schema];
  if (offers.some((o) => o?.price != null && !o.priceCurrency)) {
    return ["Price without a currency", "Add priceCurrency to each priced offer. Use the same three-letter currency code as the page."];
  }
  return ["JSON-LD structure found", "Compare names, prices and links with the visible page. Parsing alone cannot verify the facts."];
}

export function inspectCode(source, filename = "") {
  const error = sourceError(source);
  if (error) return { error };
  const findings = [];
  const text = source.replace(/\r\n?/g, "\n");
  function add(offset, title, action) {
    const line = text.slice(0, offset).split("\n").length;
    findings.push({ line, title, action });
  }
  const diff = /\.(?:patch|diff)$/i.test(filename) || /^(?:diff --git |--- [^\n]+\n\+\+\+ )/m.test(text);
  if (!diff && isMigration(text, filename)) {
    return migrationReview(source, filename);
  }
  if (!diff && (/\.json(ld)?$/i.test(filename) || /^\s*[\[{]/.test(text))) {
    const [title, action, invalid] = structuredData(text);
    add(text.search(/\S/), title, action);
    const proposal = invalid ? jsonCorrection(source, filename) : undefined;
    return { findings, proposal };
  }

  // Keep the original offsets. For a diff, inspect added lines only.
  const additions = diff ? text.split("\n").map((line) =>
    line.startsWith("+") && !line.startsWith("+++") ? " " + line.slice(1) : " ".repeat(line.length)
  ).join("\n") : text;
  const mask = (match) => " ".repeat(match.length);
  const code = additions
    .replace(/<!--[\s\S]*?(?:-->|$)|\/\*[\s\S]*?(?:\*\/|$)/g, mask)
    .replace(/^[ \t]*(?:\/\/|# )[^\n]*/gm, mask);
  if (diff) {
    findings.push({ title: "Added lines only", action: "Line numbers refer to the diff. Review the complete source file before proposing an edit." });
    const change = /\b(?:DROP|TRUNCATE|ALTER|DELETE|UPDATE|INSERT|CREATE)\s+(?:INDEX|TABLE|COLUMN|INTO|FROM|SCHEMA)\b/i.exec(code);
    if (change) add(change.index, "Database change added", "Check existing data, permissions, locks and rollback with the database owner.");
  }
  const route = /@(?:[\w.]+\.)?(?:get|route|tool|GetMapping|RequestMapping)\s*\(|\b(?:HandleFunc|Handle|Get|GET)\s*\(|#\[(?:get|route)\s*\(/.exec(code);
  if (route) add(route.index, "Possible lookup entry point", "Verify the handler returns only public fields. Test a known item and an unknown one, and confirm the handler cannot place an order.");
  const write = /\b(?:execute|executemany|commit|save|delete|insert|update|ExecContext)\s*\(/i.exec(code);
  if (write) add(write.index, "Check for side effects", "Follow the call into its implementation. Keep database writes and private records out of public lookups.");
  const script = /<script\b[^<>]*\btype\s*=\s*["']?application\/ld\+json\b[^<>]*>/gi;
  for (const tag of code.matchAll(script)) {
    const start = tag.index + tag[0].length;
    const end = code.slice(start).search(/<\/script\s*>/i);
    if (end < 0) {
      add(tag.index, "Unclosed JSON-LD script", "Include the closing script tag so the structured data can be checked.");
      break;
    }
    add(tag.index, ...structuredData(additions.slice(start, start + end)));
    if (findings.length >= 3) break;
  }

  const registration = /\.\s*registerTool\s*\(/.exec(code);
  let proposal;
  if (registration) {
    const block = code.slice(registration.index + registration[0].length).split(/\.\s*registerTool\s*\(/, 1)[0];
    const quoted = /\breadOnlyHint["']?\s*:\s*(?:"false"|'false')/.exec(block);
    if (quoted) {
      add(registration.index + registration[0].length + quoted.index, "Quoted false can behave as true", "Check the annotation type before exposing this tool. Keep the read-only flag false if the handler can write.");
      if (!diff) proposal = hintCorrection(source, filename);
    }
    if (!/\binputSchema["']?\s*:/.test(block)) {
      add(registration.index, "Tool input schema unclear", "Include the inputSchema declaration. Check that the tool rejects missing or unexpected fields.");
    } else if (/\breadOnlyHint["']?\s*:\s*true\b/.test(block)) {
      add(registration.index, "Tool registration and read-only hint found", "Inspect the handler for side effects and test that it refuses changes. The hint cannot enforce this.");
    } else if (!quoted) {
      add(registration.index, "Read-only intent unclear", "Verify the handler cannot change data. Only then add readOnlyHint to its annotations.");
    }
  } else {
    const context = /\bmodelContext\b/.exec(code);
    if (context) add(context.index, "Browser tool context referenced", "Include the registration call so the tool inputs and read-only hint can be checked.");
  }
  const form = /<form\b[^<>]*\btoolname\s*=/i.exec(code);
  if (form) add(form.index, "Form tool name found", "Check the tool description, field labels and what submitting the form actually does.");
  const heading = /<h1(?:\s|>)/i.exec(code);
  if (heading) add(heading.index, "Main heading found", "Make sure the heading names the offering and its details are available as page text.");
  if (!findings.length) findings.push({
    title: "No recognizable markers in this excerpt",
    action: "Try the lookup handler, a JSON-LD block or a tool registration. The rest of the site may still contain these.",
  });
  return { findings, proposal };
}
