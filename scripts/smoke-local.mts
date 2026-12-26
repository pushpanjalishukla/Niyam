// Confirms the free models load and rank sensibly.
import { embedLocal, scoreLocal } from "../lib/local.ts";
const t0 = performance.now();
const [q] = await embedLocal(["re-KYC for high risk customers"], "query");
const docs = ["Periodic updation shall be carried out at least once in every two years for high risk customers.", "Credit cards shall not be issued without explicit consent."];
const d = await embedLocal(docs, "document");
console.log("dims", q.length, "cosine", d.map((v) => v.reduce((a, x, i) => a + x * q[i], 0).toFixed(3)), `${Math.round(performance.now() - t0)}ms`);
const t1 = performance.now();
console.log("rerank", (await scoreLocal("How often is KYC updated for high risk customers?", docs)).map((s) => s.toFixed(3)), `${Math.round(performance.now() - t1)}ms`);
