declare module "*review-core.js" {
  export function inspectCode(source: string, filename: string): {
    findings: { line?: number; title: string; action: string }[];
    proposal?: { patch: string; title: string; body: string };
  } | { error: string };
}
