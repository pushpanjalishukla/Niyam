/** Prints the free, quoted answer for a set of questions so they can be read by eye.  SET=holdout npx tsx evals/answers.mts [ids] */
import { readFileSync } from "node:fs";
import { ask } from "../lib/pipeline.ts";
console.log = ((log) => (...a: unknown[]) => { if (!String(a[0]).startsWith('{"event"')) log(...a); })(console.log);
const { questions } = JSON.parse(readFileSync(`evals/${process.env.SET ?? "questions"}.json`, "utf8")) as { questions: { id: string; q: string; asOf?: string }[] };
const ids = process.argv.slice(2);
for (const q of questions.filter((x) => !ids.length || ids.some((i) => x.id.startsWith(i)))) {
  let text = "", why = "", ms = 0;
  for await (const e of ask(q.q, q.asOf)) {
    if (e.type === "text") text += e.text; else if (e.type === "cite") text += ` [${e.n}]`;
    else if (e.type === "no_answer") why = `I DON'T KNOW (${e.reason}, ${e.topScore.toFixed(2)})`; else if (e.type === "done") ms = e.timings.total_ms;
  }
  console.log(`\n${q.id} ${q.q}  [${ms}ms]\n  ${(why || text.trim()).slice(0, 620).replace(/\n/g, "\n  ")}`);
}
