/**
 * Step 1 of the pipeline: download RBI Master Directions (current + every previous version)
 * for one regulated-entity type, plus the list of withdrawn circulars.
 *
 * Polite by design: one request at a time, a pause between requests, and an on-disk cache,
 * so re-running only downloads what is new.
 *
 *   npx tsx pipeline/fetch.mts            # Commercial Banks (default)
 *   ENTITY="Small Finance Banks" npx tsx pipeline/fetch.mts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "node-html-parser";

const BASE = "https://www.rbi.org.in/Scripts/";
const RAW = "data/raw";
const ENTITY = process.env.ENTITY ?? "Commercial Banks";
const UA = "Mozilla/5.0 (compatible; niyam-rag-research/0.1; RBI public documents)";
const PAUSE_MS = 1200;

mkdirSync(join(RAW, "pages"), { recursive: true });
mkdirSync(join(RAW, "html"), { recursive: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let fetched = 0;

async function cached(url: string, file: string, refresh = false): Promise<string> {
  if (!refresh && existsSync(file)) return readFileSync(file, "utf8");
  if (fetched++) await sleep(PAUSE_MS);
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const body = await res.text();
  writeFileSync(file, body);
  return body;
}

export type DirectionRef = {
  id: number;
  entity: string;
  listedDate: string | null;
  title: string;
  url: string;
  pdfUrl: string | null;
  versions: { histId: number; label: string; url: string; file: string }[];
};

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const months: Record<string, string> = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
function isoDate(s: string): string | null {
  const m = s.match(/([A-Z][a-z]{2})[a-z]* (\d{1,2}), (\d{4})/);
  return m ? `${m[3]}-${months[m[1]]}-${m[2].padStart(2, "0")}` : null;
}

// --- 1. index of Department of Regulation Master Directions (refreshed every run) ---
const indexHtml = await cached(`${BASE}BS_ViewMasterDirections.aspx?did=401`, join(RAW, "pages/md-dor.html"), true);
const root = parse(indexHtml);
const directions: DirectionRef[] = [];
let entity = "";
let date: string | null = null;
for (const tr of root.querySelectorAll("table.tablebg tr")) {
  const header = tr.querySelector("td.tableheader b");
  if (header) {
    const text = clean(header.text);
    const d = isoDate(text);
    if (d && /^[A-Z][a-z]{2} \d/.test(text)) date = d;
    else { entity = text; date = null; }
    continue;
  }
  const a = tr.querySelector('a[href*="BS_ViewMasDirections.aspx?id="]');
  if (!a || entity !== ENTITY) continue;
  const id = Number(a.getAttribute("href")!.split("id=")[1]);
  const pdf = tr.querySelectorAll("a").find((x) => /\.pdf$/i.test(x.getAttribute("href") ?? ""));
  directions.push({ id, entity, listedDate: date, title: clean(a.text), url: `${BASE}BS_ViewMasDirections.aspx?id=${id}`, pdfUrl: pdf?.getAttribute("href") ?? null, versions: [] });
}
console.log(`${directions.length} directions for ${ENTITY}`);

// --- 2. each direction: current HTML + list of previous versions + each version's HTML ---
for (const d of directions) {
  // current version: refresh so amendments are picked up; content hashing later skips unchanged text
  await cached(d.url, join(RAW, `html/${d.id}-current.html`), true);
  const prev = await cached(`${BASE}NotificationPreVersion.aspx?id=${d.id}`, join(RAW, `pages/prev-${d.id}.html`), true);
  for (const a of parse(prev).querySelectorAll('a[href*="Histid="]')) {
    const histId = Number(a.getAttribute("href")!.split("Histid=")[1]);
    const file = join(RAW, `html/${d.id}-v${histId}.html`);
    const url = `${BASE}NotificationPreVersion.aspx?id=${d.id}&Histid=${histId}`;
    await cached(url, file); // old versions never change: cache forever
    d.versions.push({ histId, label: clean(a.text), url, file });
  }
  process.stdout.write(`  ${d.id} ${d.versions.length} prev version(s)  ${d.title.slice(0, 80)}\n`);
}
writeFileSync("data/directions.json", JSON.stringify(directions, null, 1));

// --- 3. withdrawn circulars (all departments) ---
const wHtml = await cached(`${BASE}NotificationUserWithdrawnCircular.aspx`, join(RAW, "pages/withdrawn.html"), true);
const withdrawn = parse(wHtml)
  .querySelectorAll("tr")
  .map((tr) => tr.querySelectorAll("td").map((td) => clean(td.text)))
  .filter((c) => c.length === 4 && /^\d+\.?$/.test(c[0]))
  .map(([, number, title, d]) => ({ number, title, date: isoDate(d) }));
writeFileSync("data/withdrawn.json", JSON.stringify(withdrawn));
console.log(`${withdrawn.length} withdrawn circulars; ${fetched} network requests this run`);
