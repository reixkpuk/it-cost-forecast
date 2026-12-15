/**
 * "Explain this forecast": the facts tie to the headline, the prepared explanation passes the control, and the
 * control rejects any figure that is not one of the cited facts (so Claude cannot put a number of its own on screen).
 */
import { describe, expect, it } from "vitest";
import { checkExplanation, figuresIn, preparedExplanation, usdText, type Explanation } from "../src/engine/explain";
import { ExplanationSchema, explainForecast } from "../src/ai/explain";
import { AssistantError, MODEL } from "../src/ai/client";
import { execFacts, execHeadline } from "../web/src/exec";

const live = (answer: unknown) => (async () => new Response(JSON.stringify({
  id: "msg_test", type: "message", role: "assistant", model: MODEL, stop_reason: "end_turn", stop_sequence: null,
  content: [{ type: "text", text: JSON.stringify(answer) }], usage: { input_tokens: 10, output_tokens: 10 },
}), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;

describe("explain this forecast", () => {
  it("builds its facts from the headline figures", () => {
    for (const year of [2026, 2027]) {
      const f = new Map(execFacts(year).map((x) => [x.id, x.value]));
      const h = execHeadline(year);
      expect(f.get("outlook")).toBe(usdText(h.outlook));
      expect(f.get("budget")).toBe(usdText(h.budget));
      expect(f.get("remaining_gap")).toMatch(usdText(h.remainingGap));
    }
    const f = new Map(execFacts(2027).map((x) => [x.id, x.value]));
    expect(f.get("outlook")).toBe("$335.2M");
    expect(f.get("variance")).toBe("+$18.5M");
    expect(f.get("acct_6400_variance")).toBe("+$10.4M");
    expect(f.get("acct_6400_share")).toBe("56%");
  });

  it("prepares an explanation for each year that passes the control and has the live format", () => {
    for (const year of [2026, 2027]) {
      const facts = execFacts(year);
      const e = preparedExplanation(facts);
      expect(ExplanationSchema.parse(e)).toEqual(e);
      expect(checkExplanation(e, facts)).toEqual([]);
      expect(e.points.length).toBeGreaterThanOrEqual(3);
    }
    expect(preparedExplanation(execFacts(2027)).headline.text).toBe("The FY2027 outlook for IT cost is $335.2M, $18.5M (5.8%) above the budget of $316.7M.");
  });

  it("rejects figures that are not cited facts, unknown facts and figures in the caveat", () => {
    const facts = execFacts(2027);
    const ok = preparedExplanation(facts);
    const bad = (e: Explanation) => checkExplanation(e, facts);
    expect(bad({ ...ok, headline: { ...ok.headline, text: "Outlook is $336.0M." } })[0]).toMatch(/\$336\.0M/);
    expect(bad({ ...ok, headline: { text: "Outlook is $335.2M.", fact_ids: ["budget"] } })[0]).toMatch(/not one of its cited facts/);
    expect(bad({ ...ok, headline: { text: "Outlook is $335.2M.", fact_ids: ["outlook", "nope"] } })[0]).toMatch(/unknown fact "nope"/);
    expect(bad({ ...ok, caveat: "Could be 2% higher." })).toContain("The caveat may not contain figures.");
    expect(figuresIn("+$1,234.5M and -4.8% but not FY2027 or P10")).toEqual(["$1,234.5M", "4.8%"]);
  });

  it("live mode returns Claude's explanation when it ties, and rejects one with a figure of its own", async () => {
    const facts = execFacts(2027);
    const good = preparedExplanation(facts);
    const a = await explainForecast(facts, { mode: "live", apiKey: "sk-test", fetch: live(good) });
    expect(a.explanation).toEqual(good);
    expect(a.source).toBe(MODEL);
    const wrong = { ...good, points: [{ text: "Cloud is up $11.0M.", fact_ids: ["acct_6400_variance"] }] };
    await expect(explainForecast(facts, { mode: "live", apiKey: "sk-test", fetch: live(wrong) })).rejects.toBeInstanceOf(AssistantError);
  });
});
