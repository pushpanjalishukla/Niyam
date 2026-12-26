/**
 * Free answers: instead of a paid model writing the answer, quote the sentences of the retrieved rules
 * that best match the question. Nothing is generated, so nothing can be made up.
 */
import type { Hit } from "./search.ts";
import type { AnswerEvent } from "./answer.ts";
import { scoreLocal } from "./local.ts";

export const FREE_MODEL = "none: quoted directly from the rule";

type Passage = { hit: number; text: string; after: string[] };

/** One passage per sentence; a list item carries the line that introduces it. */
function passages(text: string, hit: number): Passage[] {
  const all = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const lines = all.filter((l) => !l.startsWith("|"));
  // the rows of a table that follows a line, without the header and divider
  const rows = (line: string) => {
    const rest = all.slice(all.indexOf(line) + 1);
    const table = rest.slice(0, rest.findIndex((l) => !l.startsWith("|")) >>> 0);
    return table.slice(2, 8).map((r) => r.split("|").map((c) => c.trim()).filter(Boolean).join(": "));
  };
  const out: Passage[] = [];
  lines.forEach((line, i) => {
    const after = rows(line).length ? rows(line) : /[:-]$/.test(line) ? lines.slice(i + 1, i + 5) : [];
    const sentences = line.split(/(?<=[.;?])\s+(?=[A-Z“"(])/).map((s) => s.trim());
    // keep "19." or "(a)" with the sentence it numbers
    for (let s = 0; s < sentences.length - 1; s++) if (sentences[s].length < 8) { sentences[s + 1] = `${sentences[s]} ${sentences[s + 1]}`; sentences[s] = ""; }
    for (const s of sentences) if (s.length >= 25) out.push({ hit, text: s, after: s === sentences.at(-1) ? after : [] });
  });
  return out;
}

const fmt = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Quotes the rules in force; if none match, the ones issued but not started yet (sources are numbered in that order). */
export async function* quoteAnswer(query: string, inForce: Hit[], soon: Hit[]): AsyncGenerator<AnswerEvent> {
  const upcoming = !inForce.length;
  const hits = upcoming ? soon : inForce;
  const top = hits[0].rerankScore ?? 0;
  const used = hits.slice(0, 3).filter((h, i) => i === 0 || (h.rerankScore ?? 0) >= top * 0.7);
  const all = used.flatMap((h, i) => passages(h.chunk.text, i)).slice(0, 48);
  const scores = await scoreLocal(query, all.map((p) => [p.text, ...p.after].join(" ")));
  const best = all.map((p, i) => ({ ...p, score: scores[i] - p.hit * 0.03 })).sort((a, b) => b.score - a.score);
  const picked = best.slice(0, 1);
  const second = best.find((p) => p !== best[0] && p.score >= Math.max(0.5, best[0].score * 0.8));
  if (second) picked.push(second);

  const source = (p: Passage) => `${used[p.hit].doc.shortTitle}, ${used[p.hit].chunk.label.replace(/ \(part \d+\)$/, "")}`;
  let last = "";
  for (const p of picked) {
    const h = used[p.hit];
    yield { type: "segment" };
    if (last) yield { type: "text", text: "\n" }; // before the quote, so the source marker stays on its last line
    if (upcoming && !last) yield { type: "text", text: `Not in force yet. This rule starts ${h.doc.effectiveFrom ? `on ${fmt(h.doc.effectiveFrom)}` : "on a date not announced"}.\n` };
    if (source(p) !== last) yield { type: "text", text: `**${source(p)}** says:\n` };
    last = source(p);
    yield { type: "text", text: `${p.text.replace(/^\d+[A-Z]*\.\s+/, "")}${p.after.map((l) => `\n- ${l}`).join("")}` };
    yield { type: "citation", source: p.hit, cited: p.text };
  }
  yield { type: "done", stopReason: "end_turn", usage: { input: 0, output: 0 }, model: FREE_MODEL };
}
