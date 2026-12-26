# Niyam: ask the RBI rulebook

![Next.js 16](https://img.shields.io/badge/Next.js-16-black) ![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6)

A retrieval-augmented generation (RAG) assistant over the Reserve Bank of India's **Master Directions for commercial banks**. Every claim in an answer cites the exact paragraph, and the assistant knows **which version of a rule was in force on any date**.

**Project page:** https://niyam-three.vercel.app

> **Status:** the public page is only a project page. The working app stays private until RBI gives permission to cache its text and link to its pages (see [Data and terms](#data-and-terms)). The code can be read here.

## Contents

- [Why this corpus](#why-this-corpus)
- [Free by default](#free-by-default)
- [How it works](#how-it-works)
- [Evaluation](#evaluation)
- [Project structure](#project-structure)
- [Run locally](#run-locally)
- [Limitations](#limitations)
- [Data and terms](#data-and-terms)
- [Author](#author)

## Why this corpus

On 28 November 2025 RBI withdrew **9,445 circulars** and replaced them with 244 consolidated Master Directions, which have been amended many times since. Chatbots built on the old circulars now quote rules that no longer apply. Niyam is built around that problem:

- answers only from directions **in force on the chosen date** (today by default, or any date you pick)
- flags questions about **withdrawn circulars** using RBI's own withdrawn list (10,086 entries) and answers from the current rule instead
- shows directions that are **issued but not yet in force** (for example the expected-credit-loss provisioning rules starting 1 April 2027) as upcoming changes, never as the current rule
- says **"I don't know"** when retrieval comes back weak, instead of guessing
- handles everyday wording and **Hinglish** questions

## Free by default

Niyam runs with no paid services and no API keys:

- **Search** uses two small open-source models inside the app: `bge-small-en-v1.5` (MIT) for vectors and `ms-marco-MiniLM-L-6-v2` (Apache 2.0) for reranking.
- **Questions** in Hinglish or everyday English are mapped to RBI's terms with word lists (`lib/rewrite-free.ts`).
- **Answers** quote the best matching sentences word for word (`lib/answer-free.ts`). Nothing is generated.

Two optional upgrades use paid services: Claude for question rewriting and answers, and Voyage models through Vercel AI Gateway for search. Neither has been measured yet. [Run locally](#run-locally) lists the settings.

## How it works

```
rbi.org.in ─► fetch    ─► parse   ─► chunk + dedupe + date ─► embed       ─► hybrid search       ─► rerank   ─► cited answer
              (polite,    (HTML →    (paragraph-level,        (bge-small,    (BM25 + vectors,       (MiniLM)    (quoted sentences
               cached)     units)     validity spans)          int8)          RRF, as-of filter)                 with sources)
```

**1. Fetch** (`pipeline/fetch.mts`). Downloads every Master Direction for commercial banks, **every previous version** of each, and RBI's list of withdrawn circulars. One request at a time with a pause between them; old versions are cached forever, current pages are refreshed.

**2. Parse** (`pipeline/parse.mts`). RBI's HTML is inconsistent (three heading styles, layout tables, footnotes with and without markup). The parser walks the page in reading order, separates layout tables from data tables, and produces one unit per numbered paragraph with its chapter, section, deep-link anchor and **amendment footnotes** ("Inserted with effect from 18 September 2026").

**3. Chunk, dedupe and date** (`pipeline/chunk.mts`).
- *Chunk by structure, not character count*: one chunk per paragraph; long paragraphs split at their sub-clauses; tables split by rows with the header repeated.
- *Dedupe across versions*: an unchanged paragraph is stored once with the date ranges it was in force. **12,939 paragraph pieces across 82 versions collapse to 5,145 unique chunks**; 448 of them changed at some point.
- *Dedupe across directions*: MinHash finds boilerplate repeated in many directions ("Repeal and saving", "Application of other laws"). There are 17 such groups, and retrieval collapses each to one result.
- *Commencement and repeal*: start dates are read from each direction's commencement clause; a small hand-verified map (`data/supersessions.json`) records which direction repeals which.
- Some older versions exist only as PDF. Their text is back-filled from the next version, except paragraphs whose footnotes say they were inserted later, which keep their real start date.

**4. Embed** (`pipeline/embed.mts`). `bge-small-en-v1.5` turns each chunk into a vector on your own machine. Vectors are cached by content hash, so re-indexing only embeds changed paragraphs, and stored as int8. `data/manifest.json` versions the corpus, chunker, embedding model and prompts together.

**5. Retrieve** (`lib/search.ts`). Word lists (`lib/rewrite-free.ts`) turn everyday English and Hinglish into RBI's own wording. BM25 and vector search each return 50 candidates, fused with Reciprocal Rank Fusion, filtered to what was in force on the as-of date, near-duplicates collapsed, then a reranker keeps the best five.

**6. Answer** (`lib/pipeline.ts`, `lib/answer-free.ts`). If the best reranker score is below a calibrated threshold, Niyam says it doesn't know. Otherwise it quotes the best matching sentences with their sources. Answers stream; repeated questions are cached; every answered or declined question logs one JSON line.

**With Claude** (`lib/rewrite.ts`, `lib/answer.ts`). When `ANTHROPIC_API_KEY` is set, a small Claude model rewrites the question and a larger one writes the answer from the same paragraphs. They are passed as `search_result` blocks, so **citations come from the API**, pointing at the exact sub-clause.

## Evaluation

`evals/questions.json` holds 41 hand-written questions. Every expected source was checked by reading the paragraph: factual, everyday wording, Hinglish, as-of-date, not-yet-in-force, withdrawn-circular and out-of-scope questions. Retrieval and answers are scored separately.

| Question set | Retrieval | hit@1 | hit@5 | MRR |
|---|---|---|---|---|
| Main set (35 with a right paragraph) | Keyword (BM25) only | 46% | 66% | 0.56 |
| | Free pipeline | 74% | 86% | 0.79 |
| Fresh questions (12, never used for tuning) | Keyword (BM25) only | 33% | 58% | 0.40 |
| | Free pipeline | 67% | 92% | 0.78 |

The word lists were written with the main set in view, so the fresh set is the fairer number; both are small. Read by eye, 6 of the 12 fresh questions got a useful quoted answer, 5 got "I don't know" and 1 quoted the wrong rule. Saved results are in `evals/results/`.

These commands need the built index from [Run locally](#run-locally):

```bash
npx tsx evals/retrieval.mts keyword
REWRITE=free npx tsx evals/retrieval.mts hybrid+rerank
SET=holdout npx tsx evals/answers.mts          # read the answers
```

## Project structure

```
app/         project page, question box and the /api/ask route
lib/         search, reranking, question rewriting, answers, withdrawn-circular lookup
pipeline/    fetch, parse, chunk and embed steps, plus two inspection helpers
evals/       test questions, scoring scripts and saved results
scripts/     model download, key setup and smoke tests
data/        two small committed files; the pipeline writes the rest here (git-ignored)
docs/        draft permission request to RBI
```

## Run locally

Needs Node.js 22 or later. No API keys are required.

```bash
git clone https://github.com/pushpanjalishukla/Niyam.git
cd Niyam
npm install
npx tsx pipeline/fetch.mts      # ~140 polite requests to rbi.org.in
npx tsx pipeline/parse.mts
npx tsx pipeline/chunk.mts
bash scripts/get-models.sh      # two free models, 57 MB
npx tsx pipeline/embed.mts      # about 5 minutes on a laptop
NIYAM_DEMO=on npm run dev
```

Open http://localhost:3000. Without `NIYAM_DEMO=on` the site shows only the project page, which needs none of the pipeline steps. Please read [Data and terms](#data-and-terms) before hosting a copy of the working app.

Optional settings go in `.env.local`:

| Variable | Default | Purpose |
|---|---|---|
| `NIYAM_DEMO` | off | `on` shows the working app instead of the project page |
| `ANTHROPIC_API_KEY` | none | Switches question rewriting and answers to Claude |
| `ROUTER_MODEL` / `ANSWER_MODEL` | `claude-haiku-5-5` / `claude-opus-5-5` | Claude models for rewriting and answering |
| `EMBED_MODEL` / `RERANK_MODEL` | local models | `voyage/voyage-4` and `voyage/rerank-2.5` switch search to Vercel AI Gateway, which needs its own credentials |
| `MIN_RERANK_SCORE` | 0.35 | Below this score Niyam says "I don't know" |
| `PER_IP_PER_HOUR` / `PER_DAY` | 30 / 1000 | Question limits per server instance |

Next.js reads `.env.local` by itself; the pipeline scripts do not. After changing `EMBED_MODEL`, rebuild the index with `node --env-file=.env.local --import tsx pipeline/embed.mts`.

## Limitations

- Covers commercial banks only (not NBFCs, small finance banks, co-operative banks).
- The capital adequacy direction and the annexes are published only as PDF and are not indexed yet.
- Version history starts at the November 2025 consolidation; earlier circulars are only detected as withdrawn, not searched.
- Unusual everyday wording can still miss; Niyam then says it doesn't know and lists the closest paragraphs.
- Not legal advice.

## Data and terms

The repository contains code, test questions and summary counts, not RBI's text. That text is downloaded by the pipeline at build time and is not redistributed here. RBI's website terms require written permission to cache its contents or link to internal pages, so the working app stays private until that permission is given. A draft of the request is in [docs/rbi-permission-request.md](docs/rbi-permission-request.md).

## Author

Built by **Pushpanjali Shukla** · [Website](https://www.pushpanjali.fun) · [LinkedIn](https://www.linkedin.com/in/pushpanjali-shukla-92a287226/) · [GitHub](https://github.com/pushpanjalishukla)

Niyam is an independent project and is not affiliated with the Reserve Bank of India.
