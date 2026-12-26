/**
 * Step 4: embed every chunk (breadcrumb + text) and write an int8-quantized vector index.
 * Embeddings are cached by content hash, so re-running after a re-crawl only embeds paragraphs that changed.
 *
 *   node --env-file=.env.local --import tsx pipeline/embed.mts
 *   EMBED_MODEL=voyage/voyage-4-lite node --env-file=.env.local --import tsx pipeline/embed.mts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { embedDocuments, EMBED_MODEL } from "../lib/ai.ts";
import { sha } from "../lib/text.ts";
import type { Chunk } from "./chunk.mts";

const BATCH = EMBED_MODEL.startsWith("voyage/") ? 96 : 16;
const chunks: Chunk[] = JSON.parse(readFileSync("data/chunks.json", "utf8"));
const textOf = (c: Chunk) => `${c.context}\n${c.text}`.slice(0, 12000);

mkdirSync("data/cache", { recursive: true });
const cacheFile = `data/cache/emb-${EMBED_MODEL.replace(/\W+/g, "_")}.json`;
const cache: Record<string, { s: number; v: string }> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};

const quantize = (v: number[]) => {
  const norm = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
  const unit = v.map((x) => x / norm);
  const max = Math.max(...unit.map(Math.abs)) || 1;
  return { s: max / 127, v: Buffer.from(Int8Array.from(unit.map((x) => Math.round((x / max) * 127))).buffer).toString("base64") };
};

const todo = chunks.filter((c) => !cache[sha(EMBED_MODEL + textOf(c))]).sort((a, b) => textOf(a).length - textOf(b).length); // similar lengths together: less padding
console.log(`${chunks.length} chunks, ${chunks.length - todo.length} cached, embedding ${todo.length} with ${EMBED_MODEL}`);
let tokensApprox = 0;
for (let i = 0; i < todo.length; i += BATCH) {
  const batch = todo.slice(i, i + BATCH);
  const vecs = await embedDocuments(batch.map(textOf));
  batch.forEach((c, k) => { cache[sha(EMBED_MODEL + textOf(c))] = quantize(vecs[k]); });
  tokensApprox += batch.reduce((a, c) => a + textOf(c).length / 4, 0);
  if ((i / BATCH) % 10 === 0 || i + BATCH >= todo.length) {
    writeFileSync(cacheFile, JSON.stringify(cache));
    process.stdout.write(`  ${Math.min(i + BATCH, todo.length)}/${todo.length}\n`);
  }
}

const dims = Buffer.from(Object.values(cache)[0].v, "base64").length;
const matrix = new Int8Array(chunks.length * dims);
const scales = new Float32Array(chunks.length);
chunks.forEach((c, i) => {
  const e = cache[sha(EMBED_MODEL + textOf(c))];
  matrix.set(new Int8Array(Buffer.from(e.v, "base64")), i * dims);
  scales[i] = e.s;
});
writeFileSync("data/vectors.bin", Buffer.from(matrix.buffer));
writeFileSync("data/vectors-scale.bin", Buffer.from(scales.buffer));
writeFileSync("data/vectors.json", JSON.stringify({ model: EMBED_MODEL, dims, quant: "int8", count: chunks.length, ids: chunks.map((c) => c.id) }));

// one manifest that versions data, chunking, embeddings and prompts together
const stats = JSON.parse(readFileSync("data/chunk-stats.json", "utf8"));
const { REWRITE_PROMPT_VERSION, ROUTER_MODEL } = await import("../lib/rewrite.ts");
const { ANSWER_PROMPT_VERSION, ANSWER_MODEL } = await import("../lib/answer.ts");
writeFileSync("data/manifest.json", JSON.stringify({
  builtAt: new Date().toISOString(),
  corpus: { entity: "Commercial Banks", directions: JSON.parse(readFileSync("data/docs.json", "utf8")).length, chunks: chunks.length, hash: sha(chunks.map((c) => c.id).join()) },
  chunker: stats.chunker,
  embeddings: { model: EMBED_MODEL, dims, quant: "int8" },
  prompts: { rewrite: REWRITE_PROMPT_VERSION, answer: ANSWER_PROMPT_VERSION },
  models: { router: ROUTER_MODEL, answer: ANSWER_MODEL },
}, null, 1));
console.log(`wrote ${chunks.length} x ${dims} int8 vectors (${(matrix.byteLength / 1e6).toFixed(1)} MB); ~${Math.round(tokensApprox / 1000)}k tokens embedded this run`);
