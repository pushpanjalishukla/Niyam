/** Spot mentions of withdrawn RBI circulars in a question: by circular number, or by (most of) the title. */
import { corpus, type Withdrawn } from "./corpus.ts";
import { normalize, tokenize } from "./text.ts";

const compact = (s: string) => normalize(s).toLowerCase().replace(/[^a-z0-9]/g, "");
let titleTokens: { w: Withdrawn; toks: Set<string> }[] | null = null;

export function findWithdrawn(question: string): { circular: Withdrawn; how: "number" | "title"; overlap: number }[] {
  const { withdrawn } = corpus();
  const out: { circular: Withdrawn; how: "number" | "title"; overlap: number }[] = [];
  // circular numbers look like DoR.MCS.REC.28/01.01.001/2023-24
  for (const m of question.matchAll(/\b[A-Za-z]{2,6}[.(][A-Za-z0-9.()\/ -]{6,}?\d{4}-\d{2}\b/g)) {
    const q = compact(m[0]);
    for (const w of withdrawn) if (compact(w.number) === q) out.push({ circular: w, how: "number", overlap: 1 });
  }
  if (out.length) return out.slice(0, 3);
  titleTokens ??= withdrawn.map((w) => ({ w, toks: new Set(tokenize(w.title)) }));
  const qt = new Set(tokenize(question));
  for (const { w, toks } of titleTokens) {
    if (toks.size < 4) continue;
    let hit = 0;
    for (const t of toks) if (qt.has(t)) hit++;
    const overlap = hit / toks.size;
    // a title named almost word-for-word, including its year
    if (overlap >= 0.85 && [...toks].some((t) => /^(19|20)\d\d$/.test(t) && qt.has(t))) out.push({ circular: w, how: "title", overlap });
  }
  return out.sort((a, b) => b.overlap - a.overlap || a.circular.title.length - b.circular.title.length).slice(0, 3);
}
