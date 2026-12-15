/** A2A v1.0: stateless read-only guidance; no model, URL fetch, actions or persistence. */
type Id = string | number | null;
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

const guides = {
  catalog: {
    firstTool: "Read a public product catalog.",
    prepare: "Verify names, prices, order minimums and lead times against public source pages.",
    verify: "Check one known item and one missing item; never promise stock or place orders.",
  },
  services: {
    firstTool: "Read a public service directory.",
    prepare: "Verify service scope, coverage, any public price and the human contact route.",
    verify: "Check an in-scope and an out-of-scope request; never book or dispatch.",
  },
  general: {
    firstTool: "Answer a frequent customer question using public site facts.",
    prepare: "Choose one customer goal and verify its answer against an owner-approved source.",
    verify: "Check the normal answer, a missing fact and the ordinary website fallback.",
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
  const text = Array.isArray(parts) && parts.length === 1 ? object(parts[0])?.text : undefined;
  if (message?.role !== "ROLE_USER" || typeof message.messageId !== "string" || !message.messageId.trim() || typeof text !== "string" || text.length > 40)
    return a2aError(id, -32602, "Send one text part: catalog, services, or general.");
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
      workshop: "https://agent-ready-phi-one.vercel.app/workshop/",
      scope: "Guidance only. No live scan, write, purchase or publication.",
    } }] } },
  };
}
