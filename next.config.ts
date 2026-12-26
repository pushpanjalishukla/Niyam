import type { NextConfig } from "next";

// lib/local.ts runs the free models with onnxruntime-node, which loads its files in ways the tracer cannot follow
const MODEL_RUNTIME = ["package.json", "dist/**/*", "bin/napi-v6/linux/x64/**/*"].map((f) => `./node_modules/onnxruntime-node/${f}`).concat("./node_modules/onnxruntime-common/**/*");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // the built corpus is read from disk at runtime: make sure it ships with the server functions
  outputFileTracingIncludes: {
    "/api/*": ["./data/models/**/*", ...MODEL_RUNTIME, "./data/docs.json", "./data/chunks.json", "./data/withdrawn.json", "./data/vectors*", "./data/manifest.json"],
    "/evals": ["./evals/results/*.json", "./evals/questions.json", "./data/manifest.json", "./data/chunk-stats.json"],
  },
  // the model runtime ships binaries for every platform; Vercel runs linux/x64 only
  outputFileTracingExcludes: {
    "/*": ["node_modules/onnxruntime-node/bin/*/darwin/**", "node_modules/onnxruntime-node/bin/*/win32/**", "node_modules/onnxruntime-node/bin/*/linux/arm64/**", "node_modules/onnxruntime-web/**"],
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
