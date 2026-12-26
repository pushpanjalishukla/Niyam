/**
 * Free search models that run inside the app (no API key, no per-question cost):
 *   - bge-small-en-v1.5 (MIT) turns text into vectors
 *   - ms-marco-MiniLM-L-6-v2 (Apache 2.0) scores how well a paragraph answers a question
 * Files live in data/models (see scripts/get-models.sh); nothing is downloaded at run time.
 */
import { join } from "node:path";
import { AutoModelForSequenceClassification, AutoTokenizer, env, pipeline } from "@huggingface/transformers";

env.allowRemoteModels = false;
env.localModelPath = join(process.cwd(), "data", "models");

export const LOCAL_EMBED = "Xenova/bge-small-en-v1.5";
export const LOCAL_RERANK = "Xenova/ms-marco-MiniLM-L-6-v2";
const QUERY_PREFIX = "Represent this sentence for searching relevant passages: "; // from the bge model card

const loadEmbedder = () => pipeline("feature-extraction", LOCAL_EMBED, { dtype: "q8" });
let embedder: ReturnType<typeof loadEmbedder> | null = null;

export async function embedLocal(texts: string[], kind: "query" | "document"): Promise<number[][]> {
  embedder ??= loadEmbedder();
  const run = await embedder;
  const input = kind === "query" ? texts.map((t) => QUERY_PREFIX + t) : texts;
  return (await run(input, { pooling: "cls", normalize: true })).tolist() as number[][];
}

const loadReranker = async () => ({
  tokenizer: await AutoTokenizer.from_pretrained(LOCAL_RERANK),
  model: await AutoModelForSequenceClassification.from_pretrained(LOCAL_RERANK, { dtype: "q8" }),
});
let reranker: ReturnType<typeof loadReranker> | null = null;

/** Relevance of each text to the query, 0 to 1, in the order given. */
export async function scoreLocal(query: string, texts: string[]): Promise<number[]> {
  reranker ??= loadReranker();
  const { tokenizer, model } = await reranker;
  const scores: number[] = [];
  for (let i = 0; i < texts.length; i += 16) {
    const batch = texts.slice(i, i + 16);
    const inputs = tokenizer(batch.map(() => query), { text_pair: batch, padding: true, truncation: true });
    const { logits } = await model(inputs);
    scores.push(...(logits.tolist() as number[][]).map(([x]) => 1 / (1 + Math.exp(-x))));
  }
  return scores;
}
