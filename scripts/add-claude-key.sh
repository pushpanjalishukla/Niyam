#!/usr/bin/env bash
# Saves a Claude API key to this Vercel project without it appearing on screen or in chat.
set -euo pipefail
cd "$(dirname "$0")/.."
read -rsp "Paste your Claude API key (it stays hidden), then press Enter: " KEY; echo
[ -n "$KEY" ] || { echo "Nothing pasted. Run me again."; exit 1; }
code=$(curl -s -o /dev/null -w "%{http_code}" https://api.anthropic.com/v1/models -H "x-api-key: $KEY" -H "anthropic-version: 2023-06-01")
[ "$code" = "200" ] || { echo "Anthropic did not accept that key (HTTP $code). Copy it again and re-run."; exit 1; }
echo "✓ key works"
for env in production preview; do printf '%s' "$KEY" | vercel env add ANTHROPIC_API_KEY "$env" --sensitive --force >/dev/null 2>&1 && echo "✓ saved for $env"; done
printf '%s' "$KEY" | vercel env add ANTHROPIC_API_KEY development --force >/dev/null 2>&1 && echo "✓ saved for local development"
vercel env pull .env.local --yes >/dev/null 2>&1 && echo "✓ local settings updated"
unset KEY
echo "All done. You can close this tab."
