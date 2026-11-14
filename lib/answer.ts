/** Strong model writes the final answer from the retrieved paragraphs only, with citations attached by the API. */
import Anthropic from "@anthropic-ai/sdk";
import type { Hit } from "./search.ts";
import type { Withdrawn } from "./corpus.ts";

export const ANSWER_MODEL = process.env.ANSWER_MODEL ?? "claude-opus-5-5";
export const ANSWER_PROMPT_VERSION = "answer-v1";

const fmt = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function systemPrompt(asOf: string, today: string) {
  return `You are Niyam, an assistant that answers questions about the Reserve Bank of India's Master Directions for commercial banks. You answer only from the search results in the user's message.

Today is ${fmt(today)}. The search results are the paragraphs that were in force on ${fmt(asOf)}${asOf === today ? "" : " (the date the user asked about)"}. A result whose title starts with "NOT YET IN FORCE" belongs to a direction that is issued but takes effect later: mention it only as an upcoming change, never as the current rule.

How to answer:
- Use only the search results. Do not add facts from memory, even well-known ones. If the results do not answer the question, say that you could not find it in the RBI directions for commercial banks that you cover, and stop. Do not guess.
- Start with the direct answer in one or two sentences, then give the conditions or exceptions that matter as a few short bullets.
- Name the source the way people cite it, for example "Credit Cards and Debit Cards Directions, 2025, para 19".${asOf === today ? "" : `\n- Begin with "As of ${fmt(asOf)}," because the user asked about that date.`}
- Write plainly for someone who is not a lawyer. If the question is in Hinglish or Hindi, answer in the same simple Hinglish, keeping RBI terms in English.
- Keep it under 180 words.`;
}

function searchResult(h: Hit, notYet: boolean): Anthropic.SearchResultBlockParam {
  const where = [h.chunk.chapter, h.chunk.section].filter(Boolean).join(" › ");
  const blocks = h.chunk.text.split("\n").map((t) => t.trim()).filter(Boolean);
  return {
    type: "search_result",
    source: `${h.doc.url}${h.chunk.anchor ? "#" + h.chunk.anchor : ""}`,
    title: `${notYet ? `NOT YET IN FORCE (takes effect ${h.doc.effectiveFrom ? fmt(h.doc.effectiveFrom) : "on a date not yet notified"}) - ` : ""}${h.doc.shortTitle}, ${h.chunk.label}${where ? ` (${where})` : ""}`,
    content: blocks.map((text) => ({ type: "text" as const, text })),
    citations: { enabled: true },
  };
}

export function userContent(question: string, hits: Hit[], upcoming: Hit[], withdrawn: Withdrawn[]): Anthropic.ContentBlockParam[] {
  const notes = withdrawn.length
    ? [{ type: "text" as const, text: `Note: the question mentions ${withdrawn.map((w) => `"${w.title}" (${w.number})`).join(", ")}, which appears in RBI's list of withdrawn circulars. Tell the user it has been withdrawn, then answer from the current directions below.` }]
    : [];
  return [...hits.map((h) => searchResult(h, false)), ...upcoming.map((h) => searchResult(h, true)), ...notes, { type: "text", text: question }];
}

export type AnswerEvent =
  | { type: "segment" }
  | { type: "text"; text: string }
  | { type: "citation"; source: number; cited: string }
  | { type: "done"; stopReason: string | null; usage: { input: number; output: number }; model: string };

let client: Anthropic | null = null;

export async function* streamAnswer(question: string, hits: Hit[], upcoming: Hit[], withdrawn: Withdrawn[], asOf: string, today: string): AsyncGenerator<AnswerEvent> {
  client ??= new Anthropic();
  const stream = client.beta.messages.stream({
    model: ANSWER_MODEL,
    max_tokens: 4096,
    output_config: { effort: "low" }, // thinking stays on (it cannot be disabled on this model); low effort keeps answers fast
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if a safety classifier declines, the API retries on a fallback model in the same call
    system: systemPrompt(asOf, today),
    messages: [{ role: "user", content: userContent(question, hits, upcoming, withdrawn) }],
  });
  for await (const ev of stream) {
    if (ev.type === "content_block_start" && ev.content_block.type === "text") { yield { type: "segment" }; continue; }
    if (ev.type !== "content_block_delta") continue;
    if (ev.delta.type === "text_delta") yield { type: "text", text: ev.delta.text };
    else if (ev.delta.type === "citations_delta" && ev.delta.citation.type === "search_result_location") {
      yield { type: "citation", source: ev.delta.citation.search_result_index, cited: ev.delta.citation.cited_text };
    }
  }
  const final = await stream.finalMessage();
  yield { type: "done", stopReason: final.stop_reason, usage: { input: final.usage.input_tokens, output: final.usage.output_tokens }, model: final.model };
}
