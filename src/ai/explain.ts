/**
 * "Explain this forecast" with Claude (live mode) or prepared from the engine's figures (demo mode).
 *
 * Claude gets the engine's facts and writes the explanation in words. It may only use figures from the facts,
 * and cites the facts behind each point; checkExplanation rejects any answer with a figure of its own.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { COMPANY } from "../engine/masterdata";
import { checkExplanation, preparedExplanation, type Explanation, type Fact } from "../engine/explain";
import { AssistantError, type AssistantMode } from "./client";
import { MODEL } from "./model";

const PointSchema = z.object({ text: z.string(), fact_ids: z.array(z.string()) });
export const ExplanationSchema = z.object({
  headline: PointSchema,
  points: z.array(PointSchema),
  caveat: z.string().nullable(),
});

export function explainSystemPrompt(facts: readonly Fact[]): string {
  return [
    `You explain the IT cost forecast of ${COMPANY}, an imagined company, to its CFO and CIO.`,
    "Every figure has been calculated by the forecast engine and is listed in the facts below as id, label and value.",
    "",
    "Write a short explanation: a one-sentence headline, then three to six points covering why the outlook differs from budget,",
    "which accounts and IT functions drive it, how certain the forecast is, and what the levers and the risks register change.",
    "",
    "Rules:",
    "- Use only figures from the facts, written exactly as in their value (you may drop a leading + or - sign and say above or below instead).",
    "- Never calculate, round, add up or invent a figure. If a figure you want is not a fact, describe it in words without a number.",
    "- For the headline and for each point, list in fact_ids the id of every fact whose figure or text it uses.",
    "- The caveat states one limitation in words and contains no figures; use null if there is none.",
    "- Plain business English, no jargon, no markdown.",
    "",
    "Facts:",
    JSON.stringify(facts),
  ].join("\n");
}

export interface ExplainAnswer {
  explanation: Explanation;
  /** Which model answered (live mode), or "prepared from the engine's figures" (demo mode). */
  source: string;
}

export async function explainForecast(facts: readonly Fact[], how: AssistantMode): Promise<ExplainAnswer> {
  if (how.mode === "demo") return { explanation: preparedExplanation(facts), source: "prepared from the engine's figures" };

  const client = new Anthropic({ apiKey: how.apiKey, dangerouslyAllowBrowser: true, ...(how.fetch ? { fetch: how.fetch } : {}) });
  let explanation: Explanation;
  let model: string;
  try {
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(ExplanationSchema) },
      system: explainSystemPrompt(facts),
      messages: [{ role: "user", content: "Explain this forecast." }],
    });
    if (response.stop_reason === "refusal") throw new AssistantError("Claude declined to explain this forecast. Try again, or use the prepared explanation.");
    if (response.stop_reason === "max_tokens") throw new AssistantError("The explanation was cut off. Try again.");
    if (!response.parsed_output) throw new AssistantError("Claude's answer did not match the explanation format. Try again.");
    explanation = response.parsed_output;
    model = response.model;
  } catch (error) {
    if (error instanceof AssistantError) throw error;
    if (error instanceof Anthropic.AuthenticationError) throw new AssistantError("The API key was not accepted.");
    if (error instanceof Anthropic.PermissionDeniedError) throw new AssistantError("This API key may not use this model.");
    if (error instanceof Anthropic.RateLimitError) throw new AssistantError("Rate limit reached. Wait a moment and try again.");
    if (error instanceof Anthropic.APIConnectionError) throw new AssistantError("Could not reach the Claude API. Check the connection.");
    if (error instanceof Anthropic.APIError) throw new AssistantError(`The Claude API returned an error (${error.status}).`);
    throw error;
  }
  const problems = checkExplanation(explanation, facts);
  if (problems.length) throw new AssistantError(`The explanation was rejected because it did not tie to the engine's figures: ${problems[0]}`);
  return { explanation, source: model };
}
