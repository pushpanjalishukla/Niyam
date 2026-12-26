import { DEMO } from "@/lib/demo";
import { ask, todayIST } from "@/lib/pipeline";

// Node.js is the default runtime for route handlers (and `runtime` is not allowed with cacheComponents).
export const maxDuration = 60;

// Per-instance limits so a public demo link cannot run up the API bill.
const PER_IP_PER_HOUR = Number(process.env.PER_IP_PER_HOUR ?? 30);
const PER_DAY = Number(process.env.PER_DAY ?? 1000);
const hits = new Map<string, number[]>();
let day = "", dayCount = 0;

function limited(ip: string): string | null {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= PER_IP_PER_HOUR) return "You have asked a lot of questions in the last hour. Please try again later.";
  const d = todayIST();
  if (d !== day) { day = d; dayCount = 0; }
  if (dayCount >= PER_DAY) return "The demo has reached today's question limit. Please try again tomorrow.";
  recent.push(now); hits.set(ip, recent); dayCount++;
  return null;
}

export async function POST(req: Request) {
  if (!DEMO) return Response.json({ error: "The demo is private for now." }, { status: 403 });
  const body = await req.json().catch(() => null) as { question?: unknown; asOf?: unknown } | null;
  const question = typeof body?.question === "string" ? body.question.trim().slice(0, 500) : "";
  const asOf = typeof body?.asOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.asOf) ? body.asOf : undefined;
  if (question.length < 3) return Response.json({ error: "Ask a question first." }, { status: 400 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const block = limited(ip);
  if (block) return Response.json({ error: block }, { status: 429 });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const e of ask(question, asOf)) controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
      } catch (err) {
        console.error(JSON.stringify({ event: "ask_error", question, error: String(err) }));
        controller.enqueue(enc.encode(JSON.stringify({ type: "error", message: "Something went wrong while answering. Please try again." }) + "\n"));
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
