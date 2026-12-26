/** Public project page: describes Niyam without shipping any of RBI's text. */
import stats from "@/data/public-stats.json";

const n = (x: number) => x.toLocaleString("en-IN");
const REPO = "https://github.com/pushpanjalishukla/niyam";

const QUESTIONS = [
  ["Everyday wording", "My bank’s recovery agent keeps calling me at 9 pm. Is that allowed?", "Rewrites the question into RBI’s own terms before searching."],
  ["Hinglish", "credit card band karwane mein bank kitne din le sakta hai?", "Searches in English, then answers in the same simple Hinglish."],
  ["Rules on a date", "What did this rule say on 1 August 2026?", "Searches only the paragraphs that were in force that day."],
  ["Withdrawn circular", "What does the KYC Direction, 2016 say about periodic updation?", `Spots it in RBI’s list of ${n(stats.withdrawnCirculars)} withdrawn circulars and points to the current rule.`],
];

// Keyword-only baseline, from evals/results/retrieval-keyword.json (35 questions that have a right paragraph).
const BASELINE = [
  ["All questions", 35, 46, 66],
  ["Factual", 17, 65, 76],
  ["Everyday wording", 6, 17, 33],
  ["Hinglish", 4, 0, 50],
] as const;

export function ProjectIntro() {
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <a href={REPO} className="rounded-xl bg-accent px-5 py-2.5 text-[15px] font-medium text-paper transition hover:opacity-90">
          See the code on GitHub
        </a>
        <a href="https://www.pushpanjali.fun" className="rounded-xl border border-line bg-card px-5 py-2.5 text-[15px] transition hover:border-accent">
          More of my work
        </a>
      </div>
      <p className="mt-5 max-w-2xl rounded-xl border border-line bg-card px-4 py-3 text-[15px] leading-relaxed text-muted">
        The working demo is private for now. It keeps a copy of RBI’s text, and RBI’s website terms ask for written permission first, so
        this page describes the project without that text.
      </p>

      <section className="mt-14">
        <h2 className="font-serif text-2xl">Questions it is built for</h2>
        <ul className="mt-4 divide-y divide-line border-y border-line">
          {QUESTIONS.map(([tag, q, a]) => (
            <li key={tag} className="grid gap-1 py-4 sm:grid-cols-[10rem_1fr] sm:gap-4">
              <span className="pt-0.5 text-sm font-medium text-accent">{tag}</span>
              <span className="text-[15px] leading-relaxed">
                “{q}” <span className="mt-1 block text-muted">{a}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

export function ProjectResults() {
  return (
    <section className="mt-16 border-t border-line pt-8">
      <h2 className="font-serif text-2xl">Test results so far</h2>
      <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted">
        Each test question is paired with the paragraph that answers it. This is the starting point, plain keyword search. Vector search,
        reranking and question rewriting are built to raise it, and have not been measured yet.
      </p>
      <table className="mt-5 w-full text-left text-[15px]">
        <thead className="align-bottom text-sm text-muted">
          <tr className="border-b border-line">
            <th className="py-2 pr-3 font-normal">Keyword search only</th>
            <th className="py-2 pr-3 text-right font-normal">Questions</th>
            <th className="py-2 pr-3 text-right font-normal">Right paragraph first</th>
            <th className="py-2 text-right font-normal">In the top five</th>
          </tr>
        </thead>
        <tbody>
          {BASELINE.map(([type, count, first, five]) => (
            <tr key={type} className="border-b border-line">
              <td className="py-2.5 pr-3">{type}</td>
              <td className="py-2.5 pr-3 text-right tabular-nums">{count}</td>
              <td className="py-2.5 pr-3 text-right tabular-nums">{first}%</td>
              <td className="py-2.5 text-right tabular-nums">{five}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
