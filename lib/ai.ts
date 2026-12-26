/**
 * Embedding + reranking. By default both run on free models inside the app (lib/local.ts).
 * Set EMBED_MODEL=voyage/voyage-4 and RERANK_MODEL=voyage/rerank-2.5 to use Vercel AI Gateway instead (needs credit).
 */
import { embed, embedMany, rerank, gateway } from "ai";
import { embedLocal, LOCAL_EMBED, LOCAL_RERANK, scoreLocal } from "./local.ts";

export const EMBED_MODEL = process.env.EMBED_MODEL ?? LOCAL_EMBED;
export const RERANK_MODEL = process.env.RERANK_MODEL ?? LOCAL_RERANK;

const queryCache = new Map<string, number[]>(); // frequent questions skip the embedding call

export async function embedQuery(text: string, model = EMBED_MODEL): Promise<number[]> {
  const key = `${model}|${text}`;
  const hit = queryCache.get(key);
  if (hit) return hit;
  const embedding = model === LOCAL_EMBED ? (await embedLocal([text], "query"))[0] : (await embed({ model: gateway.embeddingModel(model), value: text, providerOptions: { voyage: { inputType: "query" } } })).embedding;
  if (queryCache.size > 500) queryCache.delete(queryCache.keys().next().value!);
  queryCache.set(key, embedding);
  return embedding;
}

export async function embedDocuments(texts: string[], model = EMBED_MODEL): Promise<number[][]> {
  if (model === LOCAL_EMBED) return embedLocal(texts, "document");
  const { embeddings } = await embedMany({ model: gateway.embeddingModel(model), values: texts, maxParallelCalls: 4, providerOptions: { voyage: { inputType: "document" } } });
  return embeddings;
}

export async function rerankTexts(query: string, texts: string[], topN: number, model = RERANK_MODEL) {
  if (model === LOCAL_RERANK) {
    const scores = await scoreLocal(query, texts);
    return scores.map((score, index) => ({ index, score })).sort((a, b) => b.score - a.score).slice(0, topN);
  }
  const { ranking } = await rerank({ model: gateway.rerankingModel(model), query, documents: texts, topN });
  return ranking.map((r) => ({ index: r.originalIndex, score: r.score }));
}
