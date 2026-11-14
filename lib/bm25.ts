/** Okapi BM25 keyword index over chunk breadcrumb + text. Small enough (≈5k chunks) to build in memory at startup. */
import { tokenize } from "./text.ts";

export class BM25 {
  private postings = new Map<string, { i: number; tf: number }[]>();
  private len: number[] = [];
  private avg = 0;
  constructor(texts: string[], private k1 = 1.2, private b = 0.75) {
    texts.forEach((t, i) => {
      const toks = tokenize(t);
      this.len[i] = toks.length;
      const tf = new Map<string, number>();
      for (const w of toks) tf.set(w, (tf.get(w) ?? 0) + 1);
      for (const [w, n] of tf) (this.postings.get(w) ?? this.postings.set(w, []).get(w)!).push({ i, tf: n });
    });
    this.avg = this.len.reduce((a, b) => a + b, 0) / Math.max(1, this.len.length);
  }
  /** Returns [index, score] pairs sorted by score, restricted to `allowed` when given. */
  search(query: string, limit = 50, allowed?: (i: number) => boolean): [number, number][] {
    const n = this.len.length;
    const scores = new Map<number, number>();
    for (const w of new Set(tokenize(query))) {
      const list = this.postings.get(w);
      if (!list) continue;
      const idf = Math.log(1 + (n - list.length + 0.5) / (list.length + 0.5));
      for (const { i, tf } of list) {
        if (allowed && !allowed(i)) continue;
        const s = idf * ((tf * (this.k1 + 1)) / (tf + this.k1 * (1 - this.b + (this.b * this.len[i]) / this.avg)));
        scores.set(i, (scores.get(i) ?? 0) + s);
      }
    }
    return [...scores].sort((a, b) => b[1] - a[1]).slice(0, limit);
  }
}
