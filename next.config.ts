import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // the built corpus is read from disk at runtime: make sure it ships with the server functions
  outputFileTracingIncludes: {
    "/api/*": ["./data/docs.json", "./data/chunks.json", "./data/withdrawn.json", "./data/vectors*", "./data/manifest.json"],
    "/evals": ["./evals/results/*.json", "./evals/questions.json", "./data/manifest.json", "./data/chunk-stats.json"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
