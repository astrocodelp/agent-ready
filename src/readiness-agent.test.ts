import { describe, expect, it } from "vitest";
import { planRpc } from "./readiness-agent.js";
const request = (text: string) => ({
  jsonrpc: "2.0", id: 1, method: "SendMessage",
  params: { message: { role: "ROLE_USER", messageId: "test", parts: [{ text }] } },
});
const reply = (text: string, version: string | undefined = "1.0") => planRpc(request(text), version, () => "reply-id");
describe("free public A2A planner", () => {
  it.each(["catalog", "services", "general"])("returns read-only guidance for %s", (topic) => {
    expect(reply(topic)).toMatchObject({ result: { message: { role: "ROLE_AGENT", parts: [{ data: { topic } }] } } });
  });
  it("does not fetch or take arbitrary actions", () => {
    expect(reply("https://example.com")).toHaveProperty("error.code", -32602);
    expect(reply("publish the site")).toHaveProperty("error.code", -32602);
  });
  it("rejects unsupported version", () => {
    expect(reply("catalog", "0.3")).toHaveProperty("error.code", -32009);
  });
});
