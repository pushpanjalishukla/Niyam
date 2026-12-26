"use client";

import { useRef, useState, type ReactNode } from "react";
import type { AskEvent, SourceView } from "@/lib/pipeline";

type Meta = Extract<AskEvent, { type: "meta" }>;
type Segment = { text: string; cites: number[] };
type State = {
  status: "idle" | "thinking" | "answering" | "done" | "error";
  meta?: Meta;
  segments: Segment[];
  quotes: Record<number, string[]>;
  noAnswer?: Extract<AskEvent, { type: "no_answer" }>;
  timings?: Record<string, number>;
  model?: string;
  cached?: boolean;
  error?: string;
};

const EXAMPLES: { q: string; asOf?: string; tag: string }[] = [
  { q: "My bank's recovery agent keeps calling me at 9 pm about an overdue EMI. Is that allowed?", tag: "everyday wording" },
  { q: "credit card band karwane mein bank kitne din le sakta hai?", tag: "Hinglish" },
  { q: "Do banks have to follow expected credit loss (ECL) provisioning now?", tag: "not yet in force" },
  { q: "What does the Master Direction - Know Your Customer (KYC) Direction, 2016 say about periodic updation?", tag: "withdrawn circular" },
  { q: "Who must approve a bank's policy on penal charges for not maintaining minimum balance?", asOf: "2026-08-01", tag: "as of 1 Aug 2026" },
  { q: "What is RBI's current repo rate?", tag: "not covered" },
];

const fmtDate = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default function Ask({ today, chunks, directions }: { today: string; chunks: number; directions: number }) {
  const [q, setQ] = useState("");
  const [asOf, setAsOf] = useState(today);
  const [s, setS] = useState<State>({ status: "idle", segments: [], quotes: {} });
  const abort = useRef<AbortController | null>(null);

  async function run(question: string, date: string) {
    if (question.trim().length < 3) { setS({ status: "error", segments: [], quotes: {}, error: "Type a question first." }); return; }
    abort.current?.abort();
    const ctl = (abort.current = new AbortController());
    setS({ status: "thinking", segments: [], quotes: {} });
    try {
      const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, asOf: date === today ? undefined : date }), signal: ctl.signal });
      if (!res.ok || !res.body) {
        const msg = await res.json().catch(() => ({ error: "Something went wrong." }));
        setS({ status: "error", segments: [], quotes: {}, error: msg.error });
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop()!;
        for (const line of lines) if (line.trim()) apply(JSON.parse(line) as AskEvent);
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setS((p) => ({ ...p, status: "error", error: "Connection lost. Please try again." }));
    }
  }

  function apply(e: AskEvent) {
    setS((p) => {
      switch (e.type) {
        case "meta": return { ...p, meta: e, status: "answering" };
        case "no_answer": return { ...p, noAnswer: e };
        case "segment": return { ...p, segments: [...p.segments, { text: "", cites: [] }] };
        case "text": {
          const segs = p.segments.length ? [...p.segments] : [{ text: "", cites: [] }];
          const last = segs[segs.length - 1];
          segs[segs.length - 1] = { ...last, text: last.text + e.text };
          return { ...p, segments: segs };
        }
        case "cite": {
          const segs = p.segments.length ? [...p.segments] : [{ text: "", cites: [] }];
          const last = segs[segs.length - 1];
          if (!last.cites.includes(e.n)) segs[segs.length - 1] = { ...last, cites: [...last.cites, e.n] };
          const quotes = { ...p.quotes, [e.n]: [...(p.quotes[e.n] ?? []), e.cited] };
          return { ...p, segments: segs, quotes };
        }
        case "done": return { ...p, status: "done", timings: e.timings, model: e.model, cached: e.cached };
        case "error": return { ...p, status: "error", error: e.message };
      }
    });
  }

  const submit = (question = q, date = asOf) => { setQ(question); setAsOf(date); void run(question, date); };

  return (
    <div className="w-full">
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="rounded-2xl border border-line bg-card p-3 shadow-sm focus-within:border-accent">
        <label htmlFor="q" className="sr-only">Your question</label>
        <textarea id="q" value={q} onChange={(e) => setQ(e.target.value)} rows={2} maxLength={500}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
          placeholder="Ask about KYC, cards, loans, deposits, recovery agents… (English or Hinglish)"
          className="w-full resize-none bg-transparent px-2 py-1.5 text-[17px] leading-relaxed outline-none placeholder:text-muted" />
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1">
          <label className="flex items-center gap-2 text-sm text-muted">
            Rules in force on
            <input type="date" value={asOf} min="2025-11-28" max="2028-12-31" onChange={(e) => setAsOf(e.target.value || today)}
              className="rounded-md border border-line bg-paper px-2 py-1 font-mono text-[13px] text-ink" />
            {asOf !== today && <button type="button" onClick={() => setAsOf(today)} className="text-accent underline-offset-2 hover:underline">today</button>}
          </label>
          <button type="submit" disabled={s.status === "thinking" || s.status === "answering"}
            className="rounded-xl bg-accent px-5 py-2 text-sm font-medium text-paper transition hover:opacity-90 disabled:opacity-50">
            {s.status === "thinking" || s.status === "answering" ? "Working…" : "Ask"}
          </button>
        </div>
      </form>

      {s.status === "idle" && (
        <div className="mt-6">
          <p className="mb-2 text-sm text-muted">Try one of these:</p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {EXAMPLES.map((ex) => (
              <li key={ex.q}>
                <button onClick={() => submit(ex.q, ex.asOf ?? today)} className="h-full w-full rounded-xl border border-line bg-card px-3.5 py-2.5 text-left text-[15px] leading-snug transition hover:border-accent">
                  <span className="mb-1 block font-mono text-[11px] uppercase tracking-wide text-accent">{ex.tag}</span>
                  {ex.q}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {s.status === "error" && <p role="alert" className="mt-6 rounded-xl border border-line bg-card p-4 text-[15px]">{s.error}</p>}

      {(s.status === "thinking" || (s.status === "answering" && !s.segments.length && !s.noAnswer)) && (
        <Progress step={s.status === "thinking" ? 0 : 1} chunks={chunks} />
      )}

      {s.meta && <Result s={s} directions={directions} />}
    </div>
  );
}

function Progress({ step, chunks }: { step: number; chunks: number }) {
  const steps = ["Understanding the question", `Searching ${chunks.toLocaleString("en-IN")} paragraphs`, "Finding the exact sentence"];
  return (
    <ol className="mt-6 space-y-1.5 text-[15px]" aria-live="polite">
      {steps.map((t, i) => (
        <li key={t} className={i <= step + 1 ? (i <= step ? "text-ink" : "animate-pulse text-muted") : "text-muted/50"}>
          <span className="mr-2 font-mono text-xs">{i < step + 1 ? "✓" : "…"}</span>{t}
        </li>
      ))}
    </ol>
  );
}

function Result({ s, directions }: { s: State; directions: number }) {
  const meta = s.meta!;
  const [flash, setFlash] = useState<number | null>(null);
  const jump = (n: number) => {
    document.getElementById(`src-${n}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    setFlash(n);
    setTimeout(() => setFlash(null), 1300);
  };
  const cited = new Set(s.segments.flatMap((g) => g.cites));
  const shown = meta.sources.filter((src) => cited.has(src.n) || s.status !== "done" || s.noAnswer || !cited.size);

  return (
    <section className="mt-8 space-y-4" aria-live="polite">
      {meta.asOf !== meta.today && (
        <p className="rounded-xl bg-accent-soft px-4 py-2.5 text-[15px] text-ink">
          Showing the rules in force on <strong>{fmtDate(meta.asOf)}</strong>{meta.asOf > meta.today ? " (a future date: includes directions that start by then)" : ""}.
        </p>
      )}
      {meta.withdrawn.length > 0 && (
        <div className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-[15px]">
          <p className="font-medium text-warn">Withdrawn circular</p>
          {meta.withdrawn.map((w) => (
            <p key={w.number} className="mt-1"><em>{w.title}</em> <span className="font-mono text-[12px] text-muted">({w.number})</span> is on RBI's list of withdrawn circulars. The answer below uses the current Master Directions.</p>
          ))}
        </div>
      )}

      {s.noAnswer ? (
        <div className="rounded-2xl border border-line bg-card p-5">
          <p className="font-serif text-xl">I don't know, and I won't guess.</p>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">
            {s.noAnswer.reason === "out_of_scope"
              ? `This doesn't look like a question about RBI's rules for commercial banks. Niyam only answers from the ${directions} Master Directions for commercial banks.`
              : `None of the ${directions} Master Directions for commercial banks in force on ${fmtDate(meta.asOf)} clearly answers this. The closest paragraphs are below, in case they help.`}
          </p>
        </div>
      ) : (
        <article className="rounded-2xl border border-line bg-card p-5 text-[16.5px] leading-[1.7]">
          <Answer segments={s.segments} onCite={jump} />
          {s.status === "done" && s.model?.startsWith("none") && (
            <p className="mt-3 border-t border-line pt-3 text-[13px] leading-relaxed text-muted">
              Quoted word for word from RBI’s rules, not written by AI. Read the full paragraph below before relying on it.
            </p>
          )}
          {s.status === "answering" && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-accent align-middle" />}
        </article>
      )}

      {shown.length > 0 && (
        <div>
          <h2 className="mb-2 mt-6 font-serif text-lg">{s.noAnswer ? "Closest paragraphs" : "Sources"}</h2>
          <ol className="space-y-3">
            {shown.map((src) => <Source key={src.n} src={src} quotes={s.quotes[src.n] ?? []} flash={flash === src.n} />)}
          </ol>
        </div>
      )}

      {s.status === "done" && <Trace meta={meta} s={s} />}
    </section>
  );
}

/** Minimal markdown (paragraphs, "- " bullets, **bold**) with citation markers after each cited text block. */
function Answer({ segments, onCite }: { segments: Segment[]; onCite: (n: number) => void }) {
  const parts: (string | number)[] = [];
  for (const g of segments) { parts.push(g.text); for (const n of g.cites) parts.push(n); }
  const lines: (string | number)[][] = [[]];
  for (const p of parts) {
    if (typeof p === "number") { lines[lines.length - 1].push(p); continue; }
    p.split("\n").forEach((piece, i) => { if (i > 0) lines.push([]); if (piece) lines[lines.length - 1].push(piece); });
  }
  const render = (line: (string | number)[], key: number) =>
    line.map((x, i) => typeof x === "number"
      ? <button key={`${key}-${i}`} onClick={() => onCite(x)} aria-label={`Source ${x}`} className="mx-0.5 rounded bg-accent-soft px-1 align-super font-mono text-[11px] text-accent hover:bg-accent hover:text-paper">{x}</button>
      : <Bold key={`${key}-${i}`} text={x} />);
  const out: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = () => { if (list.length) { out.push(<ul key={`ul${out.length}`} className="my-2 list-disc space-y-1 pl-5">{list}</ul>); list = []; } };
  lines.forEach((line, i) => {
    const first = line[0];
    if (typeof first === "string" && /^\s*[-*•]\s+/.test(first)) {
      list.push(<li key={i}>{render([first.replace(/^\s*[-*•]\s+/, ""), ...line.slice(1)], i)}</li>);
    } else if (line.some((x) => typeof x === "number" || x.trim())) {
      flush();
      out.push(<p key={i} className="my-2 first:mt-0">{render(line, i)}</p>);
    }
  });
  flush();
  return <>{out}</>;
}

function Bold({ text }: { text: string }) {
  const bits = text.split(/(\*\*[^*]+\*\*)/g);
  return <>{bits.map((b, i) => (b.startsWith("**") && b.endsWith("**") ? <strong key={i}>{b.slice(2, -2)}</strong> : b))}</>;
}

function Source({ src, quotes, flash }: { src: SourceView; quotes: string[]; flash: boolean }) {
  const [open, setOpen] = useState(false);
  const text = open ? src.text : src.text.slice(0, 420) + (src.text.length > 420 ? "…" : "");
  const marked = highlight(text, quotes);
  return (
    <li id={`src-${src.n}`} className={`rounded-xl border border-line bg-card p-4 ${flash ? "src-flash" : ""}`}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-mono text-[12px] text-accent">[{src.n}]</span>
        <span className="font-medium">{src.title}</span>
        <span className="text-muted">· {src.label}</span>
      </div>
      {src.where && <p className="mt-0.5 text-[13px] text-muted">{src.where}</p>}
      <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px]">
        {src.upcoming
          ? <span className="rounded bg-warn-soft px-1.5 py-0.5 text-warn">Not yet in force · starts {src.effectiveFrom ? fmtDate(src.effectiveFrom) : "date not notified"}</span>
          : <span className="rounded bg-accent-soft px-1.5 py-0.5 text-accent">In force · this text since {fmtDate(src.validFrom)}</span>}
        {src.amendments.slice(0, 3).map((a, i) => <span key={i} className="rounded border border-line px-1.5 py-0.5 text-muted">{a.kind}{a.date ? ` w.e.f. ${fmtDate(a.date)}` : ""}</span>)}
      </div>
      <p className="mt-2 whitespace-pre-line text-[14.5px] leading-relaxed text-ink/85">{marked}</p>
      <div className="mt-2 flex gap-4 text-[13px]">
        {src.text.length > 420 && <button onClick={() => setOpen(!open)} className="text-accent hover:underline">{open ? "Show less" : "Show full paragraph"}</button>}
        <a href={src.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">Open on rbi.org.in ↗</a>
      </div>
    </li>
  );
}

function highlight(text: string, quotes: string[]): ReactNode {
  const qs = quotes.map((q) => q.trim()).filter((q) => q.length > 12 && text.includes(q));
  if (!qs.length) return text;
  const re = new RegExp(`(${qs.map((q) => q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`);
  return text.split(re).map((part, i) => (qs.includes(part) ? <mark key={i}>{part}</mark> : part));
}

function Trace({ meta, s }: { meta: Meta; s: State }) {
  const t = s.timings ?? {};
  return (
    <details className="mt-6 rounded-xl border border-line bg-card px-4 py-3 text-[14px]">
      <summary className="cursor-pointer text-muted">How this answer was made{t.total_ms ? ` · ${(t.total_ms / 1000).toFixed(1)}s` : ""}{s.cached ? " · from cache" : ""}</summary>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        <dt className="text-muted">Search query</dt><dd className="font-mono text-[13px]">{meta.rewritten}</dd>
        <dt className="text-muted">Language</dt><dd>{meta.language}</dd>
        <dt className="text-muted">Rules as of</dt><dd>{fmtDate(meta.asOf)}</dd>
        <dt className="text-muted">Timings</dt>
        <dd className="font-mono text-[12.5px]">{Object.entries(t).filter(([k]) => !k.startsWith("upcoming_")).map(([k, v]) => `${k.replace(/_ms$/, "")} ${v}ms`).join(" · ")}</dd>
        {s.model && <><dt className="text-muted">Answer model</dt><dd className="font-mono text-[13px]">{s.model}</dd></>}
      </dl>
      <table className="mt-3 w-full text-left font-mono text-[12px]">
        <thead className="text-muted"><tr><th className="py-1 pr-2">#</th><th className="pr-2">paragraph</th><th className="pr-2">keyword rank</th><th className="pr-2">vector rank</th><th>rerank score</th></tr></thead>
        <tbody>
          {meta.sources.map((src) => (
            <tr key={src.n} className="border-t border-line">
              <td className="py-1 pr-2">{src.n}</td>
              <td className="pr-2">{src.doc} {src.label}</td>
              <td className="pr-2">{src.scores.keyword ?? "–"}</td>
              <td className="pr-2">{src.scores.vector ?? "–"}</td>
              <td>{src.scores.rerankScore?.toFixed(3) ?? "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
