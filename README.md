# Niyam: ask the RBI rulebook

A retrieval-augmented generation (RAG) assistant over the Reserve Bank of India's **Master Directions for commercial banks**. Every claim in an answer cites the exact paragraph, and the assistant knows **which version of a rule was in force on any date**.

**Project page:** https://niyam-three.vercel.app

> Status: the project page is public. The app itself stays private until RBI permits caching and linking its pages (see [Data and terms](#data-and-terms)). The code is open.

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

Setting `ANTHROPIC_API_KEY` switches the question rewriting and the answers to Claude. Setting `EMBED_MODEL` and `RERANK_MODEL` to the Voyage models switches search to Vercel AI Gateway. The steps below describe that version where the two differ; it has not been measured yet.

## The pipeline in five minutes

```
rbi.org.in ──► fetch ──► parse ──► chunk + dedupe + date ──► embed ──► hybrid search ──► rerank ──► cited answer
               (polite,   (HTML →    (paragraph-level,        (Voyage,  (BM25 + vectors,   (Voyage    (Claude, search_result
                cached)    units)     validity spans)           int8)     RRF, as-of filter) rerank)   blocks with citations)
```

**1. Fetch** (`pipeline/fetch.mts`). Downloads every Master Direction for commercial banks, **every previous version** of each, and RBI's list of withdrawn circulars. One request at a time with a pause between them; old versions are cached forever, current pages are refreshed.

**2. Parse** (`pipeline/parse.mts`). RBI's HTML is inconsistent (three heading styles, layout tables, footnotes with and without markup). The parser walks the page in reading order, separates layout tables from data tables, and produces one unit per numbered paragraph with its chapter, section, deep-link anchor and **amendment footnotes** ("Inserted with effect from 18 September 2026").

**3. Chunk, dedupe and date** (`pipeline/chunk.mts`).
- *Chunk by structure, not character count*: one chunk per paragraph; long paragraphs split at their sub-clauses; tables split by rows with the header repeated.
- *Dedupe across versions*: an unchanged paragraph is stored once with the date ranges it was in force. **12,939 paragraph pieces across 82 versions collapse to 5,145 unique chunks**; 448 of them changed at some point.
- *Dedupe across directions*: MinHash finds boilerplate repeated in many directions ("Repeal and saving", "Application of other laws") — 17 groups that retrieval collapses to one result.
- *Commencement and repeal*: start dates are read from each direction's commencement clause; a small hand-verified map (`data/supersessions.json`) records which direction repeals which.
- Some older versions exist only as PDF. Their text is back-filled from the next version, except paragraphs whose footnotes say they were inserted later, which keep their real start date.

**4. Embed** (`pipeline/embed.mts`). Voyage embeddings through Vercel AI Gateway, cached by content hash so re-indexing only embeds changed paragraphs, stored as int8 (≈5 MB). `data/manifest.json` versions the corpus, chunker, embedding model and prompts together.

**5. Retrieve** (`lib/search.ts`). A small model (Claude Haiku) rewrites the question into RBI's own wording (and translates Hinglish). BM25 and vector search each return 50 candidates, fused with Reciprocal Rank Fusion, filtered to what was in force on the as-of date, near-duplicates collapsed, then a reranker keeps the best five.

**6. Answer** (`lib/answer.ts`, `lib/pipeline.ts`). If the best reranker score is below a calibrated threshold, Niyam says it doesn't know, without calling the large model. Otherwise Claude Opus writes the answer from the paragraphs passed as `search_result` blocks, so **citations come from the API**, pointing at the exact sub-clause. Answers stream; frequent questions are cached; every request logs one JSON line, including the ones that found nothing useful.

## Evaluation

`evals/questions.json` holds 41 hand-written questions. Every expected source was checked by reading the paragraph: factual, everyday wording, Hinglish, as-of-date, not-yet-in-force, withdrawn-circular and out-of-scope questions. Retrieval and answers are scored separately.

| Question set | Retrieval | hit@1 | hit@5 | MRR |
|---|---|---|---|---|
| Main set (35 with a right paragraph) | Keyword (BM25) only | 46% | 66% | 0.56 |
| | Free pipeline | 74% | 86% | 0.79 |
| Fresh questions (12, never used for tuning) | Keyword (BM25) only | 33% | 58% | 0.40 |
| | Free pipeline | 67% | 92% | 0.78 |

The word lists were written with the main set in view, so the fresh set is the fairer number; both are small. Read by eye, 6 of the 12 fresh questions got a useful quoted answer, 5 got "I don't know" and 1 quoted the wrong rule.

```bash
npx tsx evals/retrieval.mts keyword
REWRITE=free npx tsx evals/retrieval.mts hybrid+rerank
SET=holdout npx tsx evals/answers.mts          # read the answers
```

## Run it yourself

```bash
npm install
npx tsx pipeline/fetch.mts      # ~140 polite requests to rbi.org.in
npx tsx pipeline/parse.mts
npx tsx pipeline/chunk.mts
sh scripts/get-models.sh        # two free models, 57 MB
npx tsx pipeline/embed.mts      # about 5 minutes on a laptop
NIYAM_DEMO=on npm run dev
```

Without `NIYAM_DEMO=on` the site shows only the project page.

## Limitations

- Covers commercial banks only (not NBFCs, small finance banks, co-operative banks).
- The capital adequacy direction and the annexes are published only as PDF and are not indexed yet.
- Version history starts at the November 2025 consolidation; earlier circulars are only detected as withdrawn, not searched.
- Unusual everyday wording can still miss; Niyam then says it doesn't know and lists the closest paragraphs.
- Not legal advice.

## Data and terms

The repository contains code only. RBI's text is downloaded by the pipeline at build time and is not redistributed here. RBI's website terms require written permission to cache its contents or link to internal pages, so the public demo waits for that permission.
