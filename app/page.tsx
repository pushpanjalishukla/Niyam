import { Suspense } from "react";
import { connection } from "next/server";
import Ask from "./ask";
import { ProjectIntro, ProjectResults } from "./project";
import stats from "@/data/public-stats.json";
import { DEMO } from "@/lib/demo";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

async function AskNow() {
  await connection(); // "today" is per request, not frozen at build time
  return <Ask today={today()} chunks={stats.uniqueParagraphs} directions={stats.directions} />;
}

const STEPS = [
  ["Collect", "Downloads every Master Direction for commercial banks from rbi.org.in, with all previous versions, plus RBI's list of 10,000+ withdrawn circulars."],
  ["Chunk by structure", "Splits each direction at its numbered paragraphs and sub-clauses, keeps chapter and section, and records when each paragraph was inserted or amended."],
  ["Dedupe and date", `${stats.paragraphs.toLocaleString("en-IN")} paragraphs across ${stats.versions} versions collapse to ${stats.uniqueParagraphs.toLocaleString("en-IN")} unique ones, each with the dates it was in force.`],
  ["Retrieve", "Turns everyday words and Hinglish into RBI’s terms, then combines keyword and vector search, keeps only what was in force on the chosen date, and reranks to the best few."],
  ["Answer", "Quotes the sentence that best answers the question, word for word, with its source. When nothing relevant comes back it says “I don’t know”."],
];

export default function Page() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-16 pt-10 sm:pt-16">
      <header className="mb-8">
        <p className="font-mono text-[12px] uppercase tracking-[0.14em] text-accent">RBI Master Directions · Commercial Banks</p>
        <h1 className="mt-3 font-serif text-[2.6rem] leading-[1.05] sm:text-5xl">Ask the RBI rulebook.</h1>
        <p className="mt-4 max-w-2xl text-[17px] leading-relaxed text-muted">
          In November 2025 RBI withdrew 9,445 circulars and replaced them with consolidated Master Directions. Niyam answers
          from the {stats.directions} directions for commercial banks by quoting the exact paragraph, and knows which version was in force on any date.
        </p>
      </header>

      {DEMO ? (
        <Suspense fallback={<div className="h-32 rounded-2xl border border-line bg-card" />}>
          <AskNow />
        </Suspense>
      ) : (
        <ProjectIntro />
      )}

      <section className="mt-16 border-t border-line pt-8">
        <h2 className="font-serif text-2xl">How it works</h2>
        <ol className="mt-4 space-y-3">
          {STEPS.map(([t, d], i) => (
            <li key={t} className="grid grid-cols-[2rem_1fr] gap-2 text-[15px] leading-relaxed">
              <span className="font-mono text-accent">{i + 1}.</span>
              <span><strong className="font-medium">{t}.</strong> <span className="text-muted">{d}</span></span>
            </li>
          ))}
        </ol>
      </section>

      {!DEMO && <ProjectResults />}

      <footer className="mt-16 border-t border-line pt-6 text-[13px] leading-relaxed text-muted">
        Built by <a href="https://www.pushpanjali.fun" className="text-accent underline-offset-2 hover:underline">Pushpanjali Shukla</a>. An
        independent project, not affiliated with the Reserve Bank of India. Not legal advice. Always confirm with the direction on
        rbi.org.in. Source text: Reserve Bank of India, latest version included dated{" "}
        {new Date(stats.latestVersion + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}.
        Capital adequacy directions are published only as PDF and are not yet covered.
      </footer>
    </main>
  );
}
