// Dev helper: find chunks whose text matches a regex.  npx tsx pipeline/grep.mts "<regex>" [docId]
import { readFileSync } from "node:fs";
const chunks = JSON.parse(readFileSync("data/chunks.json", "utf8"));
const docs = new Map(JSON.parse(readFileSync("data/docs.json", "utf8")).map((d: any) => [d.id, d]));
const re = new RegExp(process.argv[2], "i");
const only = process.argv[3] ? Number(process.argv[3]) : null;
for (const c of chunks.filter((c: any) => re.test(c.text) && (!only || c.doc === only)).slice(0, Number(process.env.N ?? 8))) {
  const m = c.text.match(re);
  const i = Math.max(0, (m?.index ?? 0) - 160);
  console.log(`\n[${c.doc} ${c.label}] ${(docs.get(c.doc) as any).shortTitle.slice(0, 50)} | valid ${JSON.stringify(c.valid)}\n  …${c.text.slice(i, i + 520).replace(/\n/g, " ")}`);
}
