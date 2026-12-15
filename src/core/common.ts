export interface ExternalFileCapabilities {
  inputMimeTypes: string[];
  outputMimeTypes: string[];
}

export interface ExternalSkill {
  id: string;
  name: string;
  description: string;
  tags: string[];
}

export interface ExternalInterface {
  url: string;
  version: "0.3" | "1.0";
  transport: "JSONRPC";
}

export class MarketplaceError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly retryAfterMs = 0,
    readonly unsafe = false,
  ) {
    super(message);
  }
}

export const FILE_MIME_LIMIT = 24;
export const FILE_MIME =
  /^[a-z0-9][a-z0-9.+-]{0,62}\/[a-z0-9][a-z0-9.+_-]{0,96}$/u;
export function mergeFileCapabilities(
  first?: ExternalFileCapabilities,
  second?: ExternalFileCapabilities,
): ExternalFileCapabilities {
  const merge = (a: string[] = [], b: string[] = []) =>
    [...new Set([...a, ...b])].sort();
  return {
    inputMimeTypes: merge(first?.inputMimeTypes, second?.inputMimeTypes),
    outputMimeTypes: merge(first?.outputMimeTypes, second?.outputMimeTypes),
  };
}

export function sameWebsite(first: URL, next: URL) {
  return (
    first.hostname.replace(/^www\./, "") === next.hostname.replace(/^www\./, "")
  );
}
