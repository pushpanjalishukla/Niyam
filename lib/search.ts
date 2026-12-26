/**
 * Retrieval: keyword (BM25) + vector search, fused with Reciprocal Rank Fusion, filtered to what was
 * in force on the as-of date, near-duplicates collapsed, then optionally reranked.
 */
import { BM25 } from "./bm25.ts";
import { corpus, inForce, upcoming, type Chunk, type DocMeta } from "./corpus.ts";
import { embedQuery, rerankTexts, RERANK_MODEL } from "./ai.ts";
import { LOCAL_RERANK } from "./local.ts";

export type Mode = "keyword" | "vector" | "hybrid";
export type SearchOptions = { asOf: string; mode?: Mode; rerank?: boolean; topK?: number; candidates?: number };
export type Hit = { chunk: Chunk; doc: DocMeta; score: number; ranks: { keyword?: number; vector?: number; rerank?: number }; rerankScore?: number };
export type SearchResult = { hits: Hit[]; upcoming: Hit[]; timings: Record<string, number> };

// The free reranker runs on the server's own CPU, so it reads fewer candidates and shorter text than a hosted one would.
const LOCAL = RERANK_MODEL === LOCAL_RERANK;
const POOL = Number(process.env.RERANK_POOL ?? (LOCAL ? 16 : 40));
const POOL_UPCOMING = LOCAL ? 6 : 20;
const RERANK_CHARS = Number(process.env.RERANK_CHARS ?? (LOCAL ? 900 : 4000));

let bm25: BM25 | null = null;
const searchText = (c: Chunk) => `${c.context}\n${c.text}`;
const index = () => (bm25 ??= new BM25(corpus().chunks.map(searchText)));

function vectorSearch(q: number[], limit: number, allowed: (i: number) => boolean): [number, number][] {
  const { vectors, chunks } = corpus();
  if (!vectors) throw new Error("No vectors built yet: run pipeline/embed.mts");
  if (vectors.ids.length !== chunks.length || vectors.ids[0] !== chunks[0].id) throw new Error("vectors.json is out of date with chunks.json: re-run pipeline/embed.mts");
  const { dims, matrix, scales } = vectors;
  let norm = 0;
  for (const x of q) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  const scored: [number, number][] = [];
  for (let i = 0; i < chunks.length; i++) {
    if (!allowed(i)) continue;
    let dot = 0;
    const off = i * dims;
    for (let k = 0; k < dims; k++) dot += matrix[off + k] * q[k];
    scored.push([i, (dot * scales[i]) / norm]); // stored vectors are unit length, int8 with a per-vector scale
  }
  return scored.sort((a, b) => b[1] - a[1]).slice(0, limit);
}

/** RRF: robust way to merge rankings whose raw scores are not comparable. */
function rrf(lists: [number, number][][], k = 60): Map<number, number> {
  const fused = new Map<number, number>();
  for (const list of lists) list.forEach(([i], rank) => fused.set(i, (fused.get(i) ?? 0) + 1 / (k + rank + 1)));
  return fused;
}

async function rank(query: string, allowed: (i: number) => boolean, opts: Required<Omit<SearchOptions, "asOf">>, timings: Record<string, number>, tag: string): Promise<Hit[]> {
  const { chunks, docs } = corpus();
  const t0 = performance.now();
  const kw = opts.mode !== "vector" ? index().search(query, opts.candidates, allowed) : [];
  timings[`${tag}keyword_ms`] = Math.round(performance.now() - t0);
  let vec: [number, number][] = [];
  if (opts.mode !== "keyword") {
    const t1 = performance.now();
    try {
      const qv = await embedQuery(query);
      vec = vectorSearch(qv, opts.candidates, allowed);
    } catch (err) {
      if (opts.mode === "vector") throw err;
      console.warn(JSON.stringify({ event: "vector_unavailable", error: String(err).slice(0, 200) }));
      timings[`${tag}vector_failed`] = 1;
    }
    timings[`${tag}embed_ms`] = Math.round(performance.now() - t1);
  }
  const kwRank = new Map(kw.map(([i], r) => [i, r + 1]));
  const vecRank = new Map(vec.map(([i], r) => [i, r + 1]));
  const fused = opts.mode === "keyword" ? new Map(kw) : opts.mode === "vector" ? new Map(vec) : rrf([kw, vec]);

  // collapse near-duplicates (same boilerplate in many directions): keep the best-ranked copy
  const seen = new Set<string>();
  let hits: Hit[] = [];
  for (const [i, score] of [...fused].sort((a, b) => b[1] - a[1])) {
    const c = chunks[i];
    if (c.dupGroup) { if (seen.has(c.dupGroup)) continue; seen.add(c.dupGroup); }
    hits.push({ chunk: c, doc: docs.get(c.doc)!, score, ranks: { keyword: kwRank.get(i), vector: vecRank.get(i) } });
    if (hits.length >= opts.candidates) break;
  }
  if (opts.rerank && hits.length) {
    const t2 = performance.now();
    const pool = hits.slice(0, tag ? POOL_UPCOMING : POOL);
    try {
      const ranked = await rerankTexts(query, pool.map((h) => `${h.chunk.context}\n${h.chunk.text}`.slice(0, RERANK_CHARS)), Math.min(opts.topK, pool.length));
      hits = ranked.map((r, n) => ({ ...pool[r.index], rerankScore: r.score, ranks: { ...pool[r.index].ranks, rerank: n + 1 } }));
    } catch (err) {
      // degrade gracefully: keep the fused order if the reranker is unavailable
      console.warn(JSON.stringify({ event: "rerank_unavailable", error: String(err).slice(0, 200) }));
      timings[`${tag}rerank_failed`] = 1;
    }
    timings[`${tag}rerank_ms`] = Math.round(performance.now() - t2);
  }
  return hits.slice(0, opts.topK);
}

export async function search(query: string, options: SearchOptions): Promise<SearchResult> {
  // without a vector index (or the embedding service), fall back to keyword search
  const opts = { mode: (corpus().vectors ? "hybrid" : "keyword") as Mode, rerank: true, topK: 6, candidates: 50, ...options };
  const { chunks, docs } = corpus();
  const timings: Record<string, number> = {};
  const live = (i: number) => inForce(docs.get(chunks[i].doc)!, chunks[i], opts.asOf);
  const soon = (i: number) => upcoming(docs.get(chunks[i].doc)!, chunks[i], opts.asOf);
  const [hits, up] = await Promise.all([
    rank(query, live, opts, timings, ""),
    // directions issued but not yet in force: shown as "coming soon" context, never as the current rule
    rank(query, soon, { ...opts, topK: 2, candidates: 20 }, timings, "upcoming_"),
  ]);
  return { hits, upcoming: up, timings };
}
