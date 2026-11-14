/** Embedding + reranking through Vercel AI Gateway (auth: VERCEL_OIDC_TOKEN on Vercel / `vercel env pull` locally). */
import { embed, embedMany, rerank, gateway } from "ai";

export const EMBED_MODEL = process.env.EMBED_MODEL ?? "voyage/voyage-4";
export const RERANK_MODEL = process.env.RERANK_MODEL ?? "voyage/rerank-2.5";

const queryCache = new Map<string, number[]>(); // frequent questions skip the embedding call

export async function embedQuery(text: string, model = EMBED_MODEL): Promise<number[]> {
  const key = `${model}|${text}`;
  const hit = queryCache.get(key);
  if (hit) return hit;
  const { embedding } = await embed({ model: gateway.embeddingModel(model), value: text, providerOptions: { voyage: { inputType: "query" } } });
  if (queryCache.size > 500) queryCache.delete(queryCache.keys().next().value!);
  queryCache.set(key, embedding);
  return embedding;
}

export async function embedDocuments(texts: string[], model = EMBED_MODEL): Promise<number[][]> {
  const { embeddings } = await embedMany({ model: gateway.embeddingModel(model), values: texts, maxParallelCalls: 4, providerOptions: { voyage: { inputType: "document" } } });
  return embeddings;
}

export async function rerankTexts(query: string, texts: string[], topN: number, model = RERANK_MODEL) {
  const { ranking } = await rerank({ model: gateway.rerankingModel(model), query, documents: texts, topN });
  return ranking.map((r) => ({ index: r.originalIndex, score: r.score }));
}
