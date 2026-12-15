/** A2A v1.0: stateless read-only guidance; no model, URL fetch, actions or persistence. */
type Id = string | number | null;
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

const guides = {
  catalog: {
    firstTool: "Look up products and compare listed prices.",
    prepare: "Check each product name and price against the public catalog.",
    verify: "Try a known item and a missing one. Reject order requests and avoid promises about stock.",
    nextStep: "Try 'date gift boxes' in the Palm & Dune sample. Check that the two prices match the catalog.",
  },
  services: {
    firstTool: "Find a service and its published terms.",
    prepare: "Check service descriptions and any prices against the public service directory.",
    verify: "Try a listed service and an unavailable one. Reject bookings and leave missing prices unknown.",
    nextStep: "Try 'wheel repair' in the Fix Bay sample. The shop lists the price as “on request”.",
  },
  general: {
    firstTool: "Choose a question your customers often ask.",
    prepare: "Find an owner-approved public source for the answer.",
    verify: "Check a known answer and a missing fact. Make sure visitors can still use the site without a tool.",
    nextStep: "The workshop supports product and service lookups. For other tasks, use this checklist independently.",
  },
} as const;

export const a2aError = (id: Id, code: number, message: string) =>
  ({ jsonrpc: "2.0", id, error: { code, message } });

export function planRpc(input: unknown, version: string | string[] | undefined, newId: () => string) {
  const request = object(input);
  const id = request?.id;
  if (!request || request.jsonrpc !== "2.0" || !(typeof id === "string" || typeof id === "number" || id === null))
    return a2aError(null, -32600, "Invalid JSON-RPC request.");
  if (version !== "1.0") return a2aError(id, -32009, "Use A2A-Version: 1.0.");
  if (request.method !== "SendMessage") return a2aError(id, -32601, "Use SendMessage.");
  const params = object(request.params);
  const message = object(params?.message);
  const parts = message?.parts;
  const part = Array.isArray(parts) && parts.length === 1 ? object(parts[0]) : null;
  const text = part && !("data" in part || "file" in part || "raw" in part || "url" in part) ? part.text : undefined;
  if (message?.role !== "ROLE_USER" || typeof message.messageId !== "string" || !message.messageId.trim() || typeof text !== "string" || text.length > 40)
    return a2aError(id, -32602, "Send catalog, services, or general as a single text part.");
  const topic = text.trim().toLowerCase();
  if (topic !== "catalog" && topic !== "services" && topic !== "general")
    return a2aError(id, -32602, "Choose catalog, services, or general.");
  return {
    jsonrpc: "2.0", id,
    result: { message: { role: "ROLE_AGENT", messageId: newId(), parts: [{ data: {
      topic,
      ...guides[topic],
      webMcp: "Register the owner-approved lookup on a supported browser and keep the ordinary website usable without it.",
      a2a: "Publish or link a card only after the owner has confirmed a real agent and verified the advertised interface. Otherwise omit A2A.",
      workshop: `https://agent-ready-phi-one.vercel.app/workshop/?topic=${topic}`,
      scope: "Guidance only. No live scan, write, purchase or publication.",
    } }] } },
  };
}
