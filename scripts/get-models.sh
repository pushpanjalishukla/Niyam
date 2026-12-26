#!/usr/bin/env bash
# Downloads the two free search models (57 MB) into data/models. Both are open source: MIT and Apache 2.0.
set -euo pipefail
cd "$(dirname "$0")/../data" && mkdir -p models && cd models
for m in Xenova/bge-small-en-v1.5 Xenova/ms-marco-MiniLM-L-6-v2; do
  mkdir -p "$m/onnx"
  for f in config.json tokenizer.json tokenizer_config.json onnx/model_quantized.onnx; do
    [ -s "$m/$f" ] || curl -fL --retry 3 -C - -o "$m/$f" "https://huggingface.co/$m/resolve/main/$f"
  done
done
echo "Models ready in data/models"
