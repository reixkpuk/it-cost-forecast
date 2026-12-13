import { describe, expect, it } from "vitest";
import { ProposalSchema, checkAdjustment, systemPrompt } from "../src/ai/adjustments";
import { DEMO_PROMPTS } from "../src/ai/demo";
import { AssistantError, MODEL, proposeAdjustments } from "../src/ai/client";
import { LAST_ACTUAL } from "../src/engine/masterdata";

describe("AI assistant", () => {
  it("prepared demo answers have the live format and pass every check", () => {
    for (const p of DEMO_PROMPTS) {
      const proposal = ProposalSchema.parse(p.answer);
      for (const a of proposal.adjustments) expect(checkAdjustment(a, LAST_ACTUAL).errors).toEqual([]);
      expect(proposal.adjustments.length > 0 || proposal.clarification !== null).toBe(true);
    }
  });

  it("rejects adjustments with missing fields or unknown codes, with a clear message", () => {
    const base = DEMO_PROMPTS[0]!.answer.adjustments[0]!;
    expect(checkAdjustment({ ...base, entity: null }, LAST_ACTUAL).errors).toEqual(["hires needs an entity."]);
    expect(checkAdjustment({ ...base, it_function: "MKT" }, LAST_ACTUAL).errors[0]).toMatch(/Unknown IT function "MKT"/);
    expect(checkAdjustment({ ...base, period_from: "2028-01", period_to: null }, LAST_ACTUAL).errors[0]).toMatch(/outside the forecast/);
  });

  it("demo mode answers only the example instructions", async () => {
    await expect(proposeAdjustments("Cut everything by half", LAST_ACTUAL, { mode: "demo" })).rejects.toBeInstanceOf(AssistantError);
    const a = await proposeAdjustments(DEMO_PROMPTS[1]!.prompt, LAST_ACTUAL, { mode: "demo" });
    expect(a.proposal.adjustments[0]!.kind).toBe("cloud_usage");
  });

  it("live mode calls the Messages API from the browser with the visitor's key and parses the JSON answer", async () => {
    const answer = DEMO_PROMPTS[2]!.answer;
    let seen: { url: string; headers: Headers; body: Record<string, unknown> } | undefined;
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      seen = { url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) };
      return new Response(JSON.stringify({
        id: "msg_test", type: "message", role: "assistant", model: MODEL, stop_reason: "end_turn", stop_sequence: null,
        content: [{ type: "text", text: JSON.stringify(answer) }], usage: { input_tokens: 10, output_tokens: 10 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const a = await proposeAdjustments("The HR system go-live moves from March to June 2027.", LAST_ACTUAL, { mode: "live", apiKey: "sk-test", fetch: fakeFetch });
    expect(a.proposal).toEqual(answer);
    expect(seen!.url).toBe("https://api.anthropic.com/v1/messages");
    // The SDK sends the key itself (as a bearer credential in this API version) and sets anthropic-version.
    expect(`${seen!.headers.get("authorization")}${seen!.headers.get("x-api-key")}`).toContain("sk-test");
    expect(seen!.headers.get("anthropic-version")).toBeTruthy();
    expect(seen!.headers.get("anthropic-dangerous-direct-browser-access")).toBe("true");
    expect(seen!.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(seen!.body.model).toBe("claude-opus-5-5");
    expect(seen!.body.fallbacks).toBe("default");
    expect((seen!.body.output_config as { format: { type: string } }).format.type).toBe("json_schema");
    expect(String(seen!.body.system)).toContain("PL01: Example Inc Poland, PLN");
    expect(seen!.body).not.toHaveProperty("tool_choice");
  });

  it("states the forecast months and the no-calculation rule in the system prompt", () => {
    const s = systemPrompt(LAST_ACTUAL);
    expect(s).toContain("The forecast runs from 2026-12 to 2027-12");
    expect(s).toContain("Never calculate or estimate amounts");
  });
});
