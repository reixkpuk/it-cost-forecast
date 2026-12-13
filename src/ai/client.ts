/**
 * Calls Claude for the AI assistant, or answers from prepared examples in demo mode.
 *
 * The site has no server, so live mode calls the Claude API from the browser with the visitor's own key.
 * The key lives only in the tab's session storage (the web app handles that) and is sent only to the API.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { ProposalSchema, systemPrompt, type Proposal } from "./adjustments";
import { DEMO_PROMPTS } from "./demo";
import type { Period } from "../engine/period";

import { MODEL } from "./model";

export { MODEL };

export type AssistantMode = { mode: "demo" } | { mode: "live"; apiKey: string; fetch?: typeof fetch };

export interface AssistantAnswer {
  proposal: Proposal;
  /** Which model answered (live mode), or "prepared answer" (demo mode). */
  source: string;
}

export class AssistantError extends Error {}

export async function proposeAdjustments(guidance: string, cutoff: Period, how: AssistantMode): Promise<AssistantAnswer> {
  const text = guidance.trim();
  if (!text) throw new AssistantError("Write an instruction first.");
  if (how.mode === "demo") {
    const prepared = DEMO_PROMPTS.find((p) => normalize(p.prompt) === normalize(text));
    if (!prepared) {
      throw new AssistantError("Demo mode answers the example instructions only. Pick one of them, or switch to live mode with your own API key.");
    }
    return { proposal: prepared.answer, source: "prepared answer" };
  }

  const client = new Anthropic({ apiKey: how.apiKey, dangerouslyAllowBrowser: true, ...(how.fetch ? { fetch: how.fetch } : {}) });
  try {
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(ProposalSchema) },
      system: systemPrompt(cutoff),
      messages: [{ role: "user", content: text }],
    });
    if (response.stop_reason === "refusal") throw new AssistantError("Claude declined this instruction. Rephrase it as forecast guidance.");
    if (response.stop_reason === "max_tokens") throw new AssistantError("The answer was cut off. Try a shorter instruction.");
    if (!response.parsed_output) throw new AssistantError("Claude's answer did not match the adjustment format. Try again.");
    return { proposal: response.parsed_output, source: response.model };
  } catch (error) {
    if (error instanceof AssistantError) throw error;
    if (error instanceof Anthropic.AuthenticationError) throw new AssistantError("The API key was not accepted.");
    if (error instanceof Anthropic.PermissionDeniedError) throw new AssistantError("This API key may not use this model.");
    if (error instanceof Anthropic.RateLimitError) throw new AssistantError("Rate limit reached. Wait a moment and try again.");
    if (error instanceof Anthropic.APIConnectionError) throw new AssistantError("Could not reach the Claude API. Check the connection.");
    if (error instanceof Anthropic.APIError) throw new AssistantError(`The Claude API returned an error (${error.status}).`);
    throw error;
  }
}

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9%+-]+/g, " ").trim();
