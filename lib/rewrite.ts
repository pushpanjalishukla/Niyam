/** Small, fast model rewrites the user's question into a precise English search query (handles Hinglish and vague wording). */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

export const ROUTER_MODEL = process.env.ROUTER_MODEL ?? "claude-haiku-5-5";
export const REWRITE_PROMPT_VERSION = "rewrite-v1";

const Rewrite = z.object({
  search: z.string(),
  inScope: z.boolean(),
  asOf: z.string().nullable(),
  language: z.enum(["english", "hinglish", "hindi", "other"]),
});
export type Rewrite = z.infer<typeof Rewrite>;

const system = (today: string) => `You prepare search queries for a search engine over the Reserve Bank of India's Master Directions for commercial banks (the consolidated rulebook issued on 28 November 2025 and its later amendments). Today is ${today}.

Return:
- search: one self-contained English search query that uses the wording RBI directions use (for example "recovery agents calling hours", "periodic updation of KYC", "closure of credit card account"). Translate Hindi or Hinglish. Keep amounts, durations, names of directions and circular numbers exactly. Do not answer the question.
- inScope: true if the question is about rules for banks in India that RBI issues (customers, KYC, loans, deposits, cards, charges, recovery, governance, risk, capital, licensing, and so on). False for other topics such as income tax, SEBI or stock market rules, insurance, current interest or policy rates, news, or general knowledge.
- asOf: if the question asks what the rule was or will be on a specific date or period, that date as YYYY-MM-DD (the start of a period); otherwise null.
- language: the language the user wrote in.`;

const cache = new Map<string, Rewrite>();
let client: Anthropic | null = null;

export async function rewriteQuery(question: string, today: string): Promise<Rewrite> {
  const key = `${today}|${question.trim().toLowerCase()}`;
  const hit = cache.get(key);
  if (hit) return hit;
  client ??= new Anthropic();
  const res = await client.messages.parse({
    model: ROUTER_MODEL,
    max_tokens: 1024,
    thinking: { type: "disabled" },
    output_config: { effort: "low", format: zodOutputFormat(Rewrite) },
    system: system(today),
    messages: [{ role: "user", content: question }],
  });
  const out = res.parsed_output ?? { search: question, inScope: true, asOf: null, language: "english" as const };
  if (cache.size > 1000) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}
