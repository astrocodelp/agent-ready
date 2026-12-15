import { describe, expect, it } from "vitest";
import { CARD_BYTES } from "./card.js";
import { validateAgentCard } from "./card.js";

const origin = "https://service.example";
const card = {
  name: "Summary",
  description: "Summarize text.",
  version: "1",
  capabilities: {},
  defaultInputModes: ["text/plain"],
  defaultOutputModes: ["text/plain"],
  skills: [
    {
      id: "summary",
      name: "Summarize",
      description: "Summarize text.",
      tags: ["writing"],
    },
  ],
  protocolVersion: "0.3.0",
  url: `${origin}/run`,
};
describe("Agent Card checks", () => {
  it("reports anonymous text compatibility for both A2A versions", () => {
    expect(validateAgentCard(origin, JSON.stringify(card))).toMatchObject({
      valid: true,
      compatible: true,
      version: "0.3",
    });
    const { url, protocolVersion, ...rest } = card;
    const modern = {
      ...rest,
      supportedInterfaces: [
        { protocolVersion: "1.0", protocolBinding: "JSONRPC", url },
      ],
    };
    expect(validateAgentCard(origin, JSON.stringify(modern))).toMatchObject({
      valid: true,
      compatible: true,
      version: "1.0",
    });
  });
  it("distinguishes protected tasks from invalid cards", () => {
    expect(
      validateAgentCard(
        origin,
        JSON.stringify({ ...card, security: [{ auth: [] }] }),
      ),
    ).toMatchObject({ valid: true, compatible: false });
  });
  it.each([
    JSON.stringify({ ...card, url: "https://another.example/run" }),
    JSON.stringify({ ...card, skills: [...card.skills, ...card.skills] }),
    '{"name":"a","name":"b"}',
    "é".repeat(CARD_BYTES / 2 + 1),
  ])("rejects invalid input %#", (body) => {
    expect(validateAgentCard(origin, body)).toMatchObject({
      valid: false,
      compatible: false,
    });
  });
});
