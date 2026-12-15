import { createHash } from "node:crypto";
import { isIP } from "node:net";
import {
  type ExternalInterface,
  FILE_MIME,
  FILE_MIME_LIMIT,
  MarketplaceError,
  mergeFileCapabilities,
} from "./common.js";
export const CARD_BYTES = 128 * 1024;
export function digest(value: unknown): string {
  const normalized = JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([a], [b]) =>
            a < b ? -1 : Number(a > b),
          ),
        )
      : entry,
  );
  return createHash("sha256").update(normalized).digest("hex");
}

export function checkedUrl(input: unknown, origin?: string): URL {
  if (
    typeof input !== "string" ||
    input.length > 1024 ||
    !input.startsWith("https://") ||
    /[\s\\#]/u.test(input)
  ) {
    throw new MarketplaceError("A plain HTTPS URL is required.", 400, 0, true);
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new MarketplaceError("The HTTPS URL is invalid.", 400, 0, true);
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    isIP(url.hostname.replace(/[[\]]/gu, "")) ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(
      url.hostname,
    ) ||
    /\.(?:localhost|local|internal|onion|invalid)$/u.test(url.hostname) ||
    (origin !== undefined && url.origin !== origin)
  ) {
    throw new MarketplaceError(
      "Use a public HTTPS URL on the verified origin.",
      400,
      0,
      true,
    );
  }
  return url;
}

export function checkedOrigin(input: unknown): string {
  const url = checkedUrl(input);
  if (url.pathname !== "/" || url.search) {
    throw new MarketplaceError(
      "Enter an HTTPS origin without a path or query.",
    );
  }
  return url.origin;
}

export function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MarketplaceError(`${field} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

export function boundedText(
  value: unknown,
  field: string,
  limit: number,
): string {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    !value.trim() ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Publisher text must exclude controls and bidi overrides.
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(
      value,
    )
  ) {
    throw new MarketplaceError(
      `${field} must contain 1 to ${limit} text characters.`,
    );
  }
  return value.trim();
}

export function array(
  value: unknown,
  field: string,
  min: number,
  max: number,
): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new MarketplaceError(
      `${field} must contain ${min} to ${max} entries.`,
    );
  }
  return value;
}

/** JSON.parse validates syntax. This pass checks duplicate names and limits nesting. */
export function strictJson(body: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new MarketplaceError("The publisher document is invalid JSON.");
  }
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|[[\]{},:]|[^\s"[\]{},:]+/gu;
  const stack: (Set<string> | null)[] = [];
  let previous = "";
  for (const [token] of body.matchAll(tokens)) {
    if (token === "{" || token === "[") {
      stack.push(token === "{" ? new Set() : null);
      if (stack.length > 24) {
        throw new MarketplaceError("The publisher JSON is nested too deeply.");
      }
    } else if (token === "}" || token === "]") {
      stack.pop();
    } else {
      const fields = stack.at(-1);
      if (
        fields &&
        (previous === "{" || previous === ",") &&
        token.startsWith('"')
      ) {
        const name = JSON.parse(token) as string;
        if (fields.has(name)) {
          throw new MarketplaceError(
            "The publisher JSON contains a duplicate object key.",
          );
        }
        fields.add(name);
      }
    }
    previous = token;
  }
  return parsed;
}

const PRICE_URI = "https://stellarfirm.ai/a2a/extensions/price/v1";

function extensionAllowsFree(value: unknown): boolean {
  const ext = record(value, "extension");
  const uri = boundedText(ext.uri, "extension.uri", 1024);
  // Anonymous dispatch does not activate extensions, even for zero-cost metadata.
  if (ext.required !== undefined && ext.required !== false) return false;
  if (uri !== PRICE_URI) {
    return !/(?:price|payment|x402|checkout|commerce)/iu.test(uri);
  }
  const params = record(ext.params, "price extension params");
  const reference = record(params.reference, "price extension reference");
  return (
    params.credits === 0 &&
    reference.minorUnits === 0 &&
    Array.isArray(params.rails) &&
    params.rails.length === 0
  );
}

function readInterfaces(card: Record<string, unknown>, origin: string) {
  if (card.supportedInterfaces !== undefined) {
    return array(card.supportedInterfaces, "supportedInterfaces", 1, 16).map(
      (value) => {
        const item = record(value, "interface");
        return {
          version: boundedText(
            item.protocolVersion,
            "interface.protocolVersion",
            16,
          ),
          transport: boundedText(
            item.protocolBinding,
            "interface.protocolBinding",
            128,
          ),
          url: checkedUrl(item.url, origin).href,
          tenant: item.tenant ?? null,
        };
      },
    );
  }
  const version = boundedText(card.protocolVersion, "protocolVersion", 16);
  if (version !== "0.3" && version !== "0.3.0") {
    throw new MarketplaceError("The Agent Card must use A2A 0.3 or 1.0.");
  }
  const extra =
    card.additionalInterfaces === undefined
      ? []
      : array(card.additionalInterfaces, "additionalInterfaces", 0, 15);
  return [card, ...extra].map((value) => {
    const item = record(value, "interface");
    return {
      version: "0.3",
      transport: boundedText(
        item.preferredTransport ?? item.transport ?? "JSONRPC",
        "interface.transport",
        128,
      ),
      url: checkedUrl(item.url, origin).href,
      tenant: null,
    };
  });
}

function mediaTypes(value: unknown, field: string): string[] {
  return array(value, field, 1, 16).map((mode) =>
    boundedText(mode, field, 128).toLowerCase(),
  );
}

function anonymous(security: unknown): boolean {
  return (
    security === undefined || (Array.isArray(security) && security.length === 0)
  );
}

export function parseAgentCard(body: string, origin: string) {
  if (Buffer.byteLength(body) > CARD_BYTES)
    throw new MarketplaceError("Keep the Agent Card within 128 KiB.", 413);
  const card = record(strictJson(body), "Agent Card");
  const interfaces = readInterfaces(card, origin);
  if (
    !interfaces.some(({ version }) => /^(?:0\.3(?:\.0)?|1\.0)$/u.test(version))
  ) {
    throw new MarketplaceError("The Agent Card must use A2A 0.3 or 1.0.");
  }
  const primary = interfaces.find(
    ({ tenant, transport, version }) =>
      tenant === null &&
      transport === "JSONRPC" &&
      /^(?:0\.3(?:\.0)?|1\.0)$/u.test(version),
  );
  const input = mediaTypes(card.defaultInputModes, "defaultInputModes");
  const output = mediaTypes(card.defaultOutputModes, "defaultOutputModes");
  const capabilities = record(card.capabilities, "capabilities");
  const extensions =
    capabilities.extensions === undefined
      ? []
      : array(capabilities.extensions, "capabilities.extensions", 0, 24);
  const signed =
    card.signatures !== undefined &&
    array(card.signatures, "signatures", 0, 8).length > 0;
  const offersFreeText =
    anonymous(card.security) &&
    anonymous(card.securityRequirements) &&
    anonymous(card.extensions) &&
    extensions.every(extensionAllowsFree) &&
    input.includes("text/plain") &&
    output.includes("text/plain") &&
    card.supportsAuthenticatedExtendedCard !== true;
  const seen = new Set<string>();
  const fileInputs = [...input];
  const fileOutputs = [...output];
  const examples: string[] = [];
  let allSkillsAcceptText = true;
  const skills = array(card.skills, "skills", 1, 16).map((value) => {
    const skill = record(value, "skill");
    const skillInput =
      skill.inputModes === undefined
        ? input
        : mediaTypes(skill.inputModes, "skill.inputModes");
    const skillOutput =
      skill.outputModes === undefined
        ? output
        : mediaTypes(skill.outputModes, "skill.outputModes");
    fileInputs.push(...skillInput);
    fileOutputs.push(...skillOutput);
    allSkillsAcceptText &&=
      skillInput.includes("text/plain") &&
      skillOutput.includes("text/plain") &&
      anonymous(skill.security) &&
      anonymous(skill.securityRequirements);
    const id = boundedText(skill.id, "skill.id", 128);
    if (seen.has(id)) {
      throw new MarketplaceError(
        "The Agent Card contains a duplicate skill id.",
      );
    }
    seen.add(id);
    if (Array.isArray(skill.examples)) {
      for (const example of skill.examples) {
        if (typeof example === "string") examples.push(example);
      }
    }
    return {
      id,
      name: boundedText(skill.name, "skill.name", 120),
      description: boundedText(skill.description, "skill.description", 500),
      tags: array(skill.tags, "skill.tags", 0, 12).map((tag) =>
        boundedText(tag, "skill tag", 60),
      ),
    };
  });
  const selected: ExternalInterface | null =
    primary && offersFreeText && allSkillsAcceptText
      ? {
          url: primary.url,
          version: primary.version === "1.0" ? "1.0" : "0.3",
          transport: "JSONRPC",
        }
      : null;
  const fileCapabilities = mergeFileCapabilities({
    inputMimeTypes: fileInputs.filter(isConcreteFileMode),
    outputMimeTypes: fileOutputs.filter(isConcreteFileMode),
  });
  const { inputMimeTypes, outputMimeTypes } = fileCapabilities;
  if (
    inputMimeTypes.length > FILE_MIME_LIMIT ||
    outputMimeTypes.length > FILE_MIME_LIMIT
  ) {
    throw new MarketplaceError(
      `An Agent Card can advertise up to ${FILE_MIME_LIMIT} file types in each direction.`,
    );
  }
  const fileMetadata =
    inputMimeTypes.length || outputMimeTypes.length ? { fileCapabilities } : {};
  const result = {
    ...fileMetadata,
    name: boundedText(card.name, "name", 120),
    description: boundedText(card.description, "description", 1500),
    skills,
    interface: selected,
    signed,
    signatureVerified: false,
    transportDigest: digest({
      interfaces,
      security: card.security,
      securityRequirements: card.securityRequirements,
      securitySchemes: card.securitySchemes,
      extensions,
      input,
      output,
      signed,
      allSkillsAcceptText,
      ...fileMetadata,
    }),
  };
  return {
    examples,
    card: {
      ...result,
      version: digest({
        cardVersion: boundedText(card.version, "version", 120),
        ...result,
        ...(examples.length ? { examples } : {}),
      }),
    },
  };
}

// A2A text and structured data modes alone do not advertise file transfer.
// Publishers can separately declare these MIME types as files in their listing.
function isConcreteFileMode(mode: string): boolean {
  return (
    FILE_MIME.test(mode) &&
    mode !== "text/plain" &&
    mode !== "application/json" &&
    !mode.endsWith("+json")
  );
}

type ParsedCard = ReturnType<typeof parseAgentCard>["card"];
export type CardPolicy = (
  card: ParsedCard,
  examples: readonly string[],
) => void;
export function validateAgentCard(
  origin: string,
  card: string,
  options: { screen?: CardPolicy; redact?: (value: string) => string } = {},
) {
  const redact = options.redact ?? ((text: string) => text);
  const sourceCheck = { label: "Public HTTPS origin", ok: false };
  const checks = [sourceCheck];
  try {
    const source = checkedOrigin(origin);
    sourceCheck.ok = true;
    const cardCheck = {
      label: "Agent Card and same-origin interfaces",
      ok: false,
    };
    checks.push(cardCheck);
    const { card: parsed, examples } = parseAgentCard(card, source);
    options.screen?.(parsed, examples);
    cardCheck.ok = true;
    const compatible = parsed.interface !== null;
    checks.push({
      label: "Anonymous text tasks over JSON-RPC",
      ok: compatible,
    });
    return {
      valid: true,
      compatible,
      checks,
      name: redact(parsed.name),
      skills: parsed.skills.map((skill) => redact(skill.name)),
      version: parsed.interface?.version,
      message: compatible
        ? "The card supports anonymous text tasks. This check does not verify signatures or contact the endpoint."
        : "For text tasks, offer a tenant-free JSONRPC interface without authentication, payment or required custom extensions. Every skill must accept and return text/plain.",
    };
  } catch (error) {
    if (!(error instanceof MarketplaceError)) throw error;
    return { valid: false, compatible: false, message: error.message, checks };
  }
}
