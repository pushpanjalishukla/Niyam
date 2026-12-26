/**
 * Retrieval eval: did the right paragraph come back? (Scored separately from answer quality.)
 *   npx tsx evals/retrieval.mts keyword            # BM25 only
 *   npx tsx evals/retrieval.mts hybrid+rerank      # needs AI Gateway
 *   REWRITE=1 npx tsx evals/retrieval.mts hybrid+rerank
 */
import { readFileSync, writeFileSync } from "node:fs";
import { search, type Mode } from "../lib/search.ts";
import { corpus } from "../lib/corpus.ts";
import { findWithdrawn } from "../lib/withdrawn.ts";

type Ref = { doc: number; para?: string };
type Q = { id: string; type: string; q: string; asOf?: string; expect: Ref[]; mustNot?: Ref[]; withdrawn?: string };
const { today, questions } = JSON.parse(readFileSync(`evals/${process.env.SET ?? "questions"}.json`, "utf8")) as { today: string; questions: Q[] };

const config = process.argv[2] ?? "keyword";
const mode = config.split("+")[0] as Mode;
const rerank = config.includes("rerank");
const free = process.env.REWRITE === "free" ? (await import("../lib/rewrite-free.ts")).rewriteFree : null;
const rewrite = free ?? (process.env.REWRITE === "1" ? (await import("../lib/rewrite.ts")).rewriteQuery : null);
const K = 10;
const matches = (r: Ref, doc: number, para: string | null) => r.doc === doc && (!r.para || r.para === para);

const rows: any[] = [];
for (const q of questions) {
  const asOf = q.asOf ?? today;
  const query = rewrite ? (await rewrite(q.q, asOf)).search : q.q;
  const t0 = performance.now();
  const { hits, timings } = await search(query, { asOf, mode, rerank, topK: K });
  const ms = Math.round(performance.now() - t0);
  const rank = hits.findIndex((h) => q.expect.some((r) => matches(r, h.doc.id, h.chunk.para))) + 1;
  const leaked = (q.mustNot ?? []).some((r) => hits.some((h) => matches(r, h.doc.id, h.chunk.para)));
  const wd = q.withdrawn ? findWithdrawn(q.q) : [];
  rows.push({
    id: q.id, type: q.type, query, rank: rank || null, leaked,
    withdrawnFound: q.withdrawn ? wd.some((w) => w.circular.title.includes(q.withdrawn!) || w.circular.number === q.withdrawn) : null,
    top1: hits[0] ? `${hits[0].doc.id} ${hits[0].chunk.label}` : null,
    topScore: hits[0]?.rerankScore ?? hits[0]?.score ?? 0,
    ms, timings,
  });
}

const answerable = rows.filter((r) => questions.find((q) => q.id === r.id)!.expect.length);
const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : 0);
const summarize = (rs: any[]) => ({
  n: rs.length,
  hit1: pct(rs.filter((r) => r.rank === 1).length, rs.length),
  hit5: pct(rs.filter((r) => r.rank && r.rank <= 5).length, rs.length),
  mrr: +(rs.reduce((s, r) => s + (r.rank ? 1 / r.rank : 0), 0) / (rs.length || 1)).toFixed(3),
});
const byType: Record<string, any> = {};
for (const t of [...new Set(answerable.map((r) => r.type))]) byType[t] = summarize(answerable.filter((r) => r.type === t));
const summary = {
  config: config + (free ? "+free-rewrite" : rewrite ? "+rewrite" : ""),
  chunks: corpus().chunks.length,
  overall: summarize(answerable),
  byType,
  asOfLeaks: rows.filter((r) => r.leaked).map((r) => r.id),
  withdrawnDetected: `${rows.filter((r) => r.withdrawnFound).length}/${rows.filter((r) => r.withdrawnFound !== null).length}`,
  medianMs: rows.map((r) => r.ms).sort((a, b) => a - b)[rows.length >> 1],
  unanswerableTopScores: rows.filter((r) => r.type === "unanswerable").map((r) => +r.topScore.toFixed(3)),
  answerableTopScoreMin: +Math.min(...answerable.map((r) => r.topScore)).toFixed(3),
};
writeFileSync(`evals/results/${process.env.SET ?? "retrieval"}-${summary.config}.json`, JSON.stringify({ summary, rows }, null, 1));
console.log(JSON.stringify(summary, null, 1));
console.log("\nmisses:", answerable.filter((r) => !r.rank || r.rank > 5).map((r) => `${r.id}(${r.rank ?? "-"}: got ${r.top1})`).join("  "));
