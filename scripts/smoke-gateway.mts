// One tiny embedding + rerank call to confirm AI Gateway auth and credits.
import { embedMany, rerank, gateway } from "ai";

const { embeddings, usage } = await embedMany({
  model: gateway.embeddingModel("voyage/voyage-4"),
  values: ["What is the KYC periodic updation interval for high risk customers?"],
});
console.log("embedding dims:", embeddings[0].length, "usage:", usage);

const { ranking } = await rerank({
  model: gateway.rerankingModel("voyage/rerank-2.5"),
  query: "re-KYC for high risk customers",
  documents: ["Periodic updation shall be carried out at least once in every two years for high risk customers.", "Credit cards shall not be issued without explicit consent."],
});
console.log("rerank:", ranking.map((r) => [r.originalIndex, r.score.toFixed(3)]));
