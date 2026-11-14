/** Loads the built corpus (docs, chunks, withdrawn list, optional vectors) once per server instance. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Chunk, DocMeta } from "../pipeline/chunk.mts";

export type { Chunk, DocMeta };
export type Withdrawn = { number: string; title: string; date: string | null };
export type VectorIndex = { model: string; dims: number; ids: string[]; matrix: Int8Array; scales: Float32Array };

const DATA = join(process.cwd(), "data");
const read = <T,>(f: string): T => JSON.parse(readFileSync(join(DATA, f), "utf8"));

let cache: { docs: Map<number, DocMeta>; chunks: Chunk[]; withdrawn: Withdrawn[]; vectors: VectorIndex | null } | null = null;

export function corpus() {
  if (cache) return cache;
  const docs = new Map(read<DocMeta[]>("docs.json").map((d) => [d.id, d]));
  const chunks = read<Chunk[]>("chunks.json");
  const withdrawn = read<Withdrawn[]>("withdrawn.json");
  let vectors: VectorIndex | null = null;
  if (existsSync(join(DATA, "vectors.json")) && existsSync(join(DATA, "vectors.bin"))) {
    const meta = read<{ model: string; dims: number; ids: string[] }>("vectors.json");
    const m = readFileSync(join(DATA, "vectors.bin"));
    const s = readFileSync(join(DATA, "vectors-scale.bin"));
    vectors = { ...meta, matrix: new Int8Array(m.buffer, m.byteOffset, m.byteLength), scales: new Float32Array(s.buffer.slice(s.byteOffset, s.byteOffset + s.byteLength)) };
  }
  cache = { docs, chunks, withdrawn, vectors };
  return cache;
}

/** Is this chunk the law on `date`? (its direction has commenced, is not repealed, and this text version covers the date) */
export function inForce(doc: DocMeta, c: Chunk, date: string): boolean {
  if (!doc.effectiveFrom || doc.effectiveFrom > date) return false;
  if (doc.repealedOn && doc.repealedOn <= date) return false;
  return c.valid.some(([from, to]) => from <= date && (to === null || date < to));
}

/** Issued, current text, but its direction has not commenced yet on `date` (or the start date is not notified). */
export function upcoming(doc: DocMeta, c: Chunk, date: string): boolean {
  return (!doc.effectiveFrom || doc.effectiveFrom > date) && c.valid.some(([, to]) => to === null);
}
