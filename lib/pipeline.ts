/** The whole question -> answer pipeline, as a stream of events the UI renders as they arrive. */
import { search, type Hit } from "./search.ts";
import { rewriteQuery } from "./rewrite.ts";
import { rewriteFree } from "./rewrite-free.ts";
import { findWithdrawn } from "./withdrawn.ts";
import { streamAnswer } from "./answer.ts";
import { quoteAnswer } from "./answer-free.ts";
import { corpus } from "./corpus.ts";

/** No Claude key: use the free path (word lists for the question, quoted rules for the answer). */
export const FREE = !process.env.ANTHROPIC_API_KEY;

/** Below this reranker score the best paragraph is not about the question: say "I don't know" instead of answering. Calibrated on evals/questions.json. */
export const MIN_RERANK_SCORE = Number(process.env.MIN_RERANK_SCORE ?? 0.35);

export const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export type SourceView = {
  n: number; doc: number; title: string; label: string; where: string; url: string; text: string;
  validFrom: string; amendments: { kind: string; date: string | null }[]; upcoming: boolean; effectiveFrom: string | null;
  scores: { keyword?: number; vector?: number; rerank?: number; rerankScore?: number };
};
export type AskEvent =
  | { type: "meta"; asOf: string; today: string; rewritten: string; language: string; inScope: boolean; withdrawn: { number: string; title: string; date: string | null }[]; sources: SourceView[]; timings: Record<string, number> }
  | { type: "no_answer"; reason: "out_of_scope" | "weak_retrieval" | "empty"; topScore: number }
  | { type: "segment" } | { type: "text"; text: string } | { type: "cite"; n: number; cited: string }
  | { type: "done"; timings: Record<string, number>; model?: string; cached?: boolean }
  | { type: "error"; message: string };

const view = (h: Hit, n: number, asOf: string, isUpcoming: boolean): SourceView => ({
  n, doc: h.doc.id, title: h.doc.shortTitle, label: h.chunk.label,
  where: [h.chunk.chapter, h.chunk.section].filter(Boolean).join(" › "),
  url: `${h.doc.url}${h.chunk.anchor ? "#" + h.chunk.anchor : ""}`,
  text: h.chunk.text,
  validFrom: h.chunk.valid.find(([f, t]) => f <= asOf && (!t || asOf < t))?.[0] ?? h.chunk.valid[0][0],
  amendments: h.chunk.amendments.map((a) => ({ kind: a.kind, date: a.date })),
  upcoming: isUpcoming, effectiveFrom: h.doc.effectiveFrom,
  scores: { ...h.ranks, rerankScore: h.rerankScore },
});

const answerCache = new Map<string, AskEvent[]>(); // frequent questions replay instantly

export async function* ask(question: string, requestedAsOf?: string): AsyncGenerator<AskEvent> {
  const today = todayIST();
  const key = `${today}|${requestedAsOf ?? ""}|${question.trim().toLowerCase()}`;
  const cached = answerCache.get(key);
  if (cached) { for (const e of cached) yield e.type === "done" ? { ...e, cached: true } : e; return; }

  const log: AskEvent[] = [];
  const emit = (e: AskEvent) => { log.push(e); return e; };
  const t0 = performance.now();
  const timings: Record<string, number> = {};

  const rw = FREE ? rewriteFree(question) : await rewriteQuery(question, today).catch((err) => {
    console.warn(JSON.stringify({ event: "rewrite_unavailable", error: String(err).slice(0, 200) }));
    return { search: question, inScope: true, asOf: null, language: "english" as const };
  });
  timings.rewrite_ms = Math.round(performance.now() - t0);
  const asOf = requestedAsOf ?? rw.asOf ?? today;
  const withdrawn = findWithdrawn(question).map((w) => w.circular);

  const t1 = performance.now();
  const { hits, upcoming, timings: st } = await search(rw.search, { asOf, topK: 6 });
  Object.assign(timings, st, { search_ms: Math.round(performance.now() - t1) });

  const reranked = hits[0]?.rerankScore !== undefined;
  // the only clear match may be a rule that has not started yet: answer from it, labelled as such
  const onlyUpcoming = FREE && reranked && (hits[0].rerankScore ?? 0) < MIN_RERANK_SCORE && (upcoming[0]?.rerankScore ?? 0) >= MIN_RERANK_SCORE;
  const top = onlyUpcoming ? upcoming[0].rerankScore! : hits[0]?.rerankScore ?? (hits.length ? MIN_RERANK_SCORE : 0); // no reranker: cannot judge confidence, let the model decide
  // keep only paragraphs that clear the bar; "upcoming" ones only when clearly relevant
  const good = onlyUpcoming ? [] : reranked ? hits.filter((h, i) => i === 0 || (h.rerankScore ?? 0) >= MIN_RERANK_SCORE * 0.8).slice(0, 5) : hits.slice(0, 5);
  const soon = reranked ? upcoming.filter((h) => (h.rerankScore ?? 0) >= Math.max(MIN_RERANK_SCORE, top * 0.9)).slice(0, 2) : [];
  const sources = [...good.map((h, i) => view(h, i + 1, asOf, false)), ...soon.map((h, i) => view(h, good.length + i + 1, asOf, true))];
  yield emit({ type: "meta", asOf, today, rewritten: rw.search, language: rw.language, inScope: rw.inScope, withdrawn, sources, timings: { ...timings } });

  const reason = !rw.inScope ? "out_of_scope" : !hits.length ? "empty" : top < MIN_RERANK_SCORE ? "weak_retrieval" : null;
  if (reason) {
    yield emit({ type: "no_answer", reason, topScore: top });
    timings.total_ms = Math.round(performance.now() - t0);
    yield emit({ type: "done", timings });
    console.log(JSON.stringify({ event: "ask", answered: false, reason, question, rewritten: rw.search, asOf, topScore: +top.toFixed(3), timings }));
    answerCache.set(key, log);
    return;
  }

  const t2 = performance.now();
  let first = 0, model = "";
  for await (const e of FREE ? quoteAnswer(rw.search, good, soon) : streamAnswer(question, good, soon, withdrawn, asOf, today)) {
    if (!first && e.type === "text") first = Math.round(performance.now() - t2);
    if (e.type === "text") yield emit(e);
    else if (e.type === "citation") yield emit({ type: "cite", n: e.source + 1, cited: e.cited });
    else if (e.type === "done") model = e.model;
    else if (e.type === "segment") yield emit({ type: "segment" });
  }
  Object.assign(timings, { answer_first_token_ms: first, answer_ms: Math.round(performance.now() - t2), total_ms: Math.round(performance.now() - t0) });
  yield emit({ type: "done", timings, model });
  console.log(JSON.stringify({ event: "ask", answered: true, question, rewritten: rw.search, asOf, topScore: +top.toFixed(3), sources: sources.map((s) => `${s.doc}:${s.label}`), withdrawn: withdrawn.map((w) => w.number), model, timings, chunks: corpus().chunks.length }));
  if (answerCache.size > 300) answerCache.delete(answerCache.keys().next().value!);
  answerCache.set(key, log);
}
