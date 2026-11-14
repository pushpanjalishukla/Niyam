/**
 * Step 3: units -> retrieval chunks.
 *
 * 1. Chunk by structure: one chunk per numbered paragraph; long paragraphs are split at their
 *    sub-clauses (tables split by rows, header repeated), never mid-sentence.
 * 2. Dedupe across versions: a paragraph whose text did not change between versions is stored once,
 *    with the date ranges in which it was in force ("valid" spans).
 * 3. Near-duplicates across directions (boilerplate such as "Repeal and saving") are grouped with
 *    MinHash so retrieval can collapse them.
 * 4. Document status: in force / not yet in force / repealed, from commencement clauses plus a
 *    small hand-verified supersession map (data/supersessions.json).
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { isoDate, normalize, sha, shortTitle } from "../lib/text.ts";
import type { ParsedVersion, Unit, Amendment } from "./parse.mts";

export const CHUNKER_VERSION = "structure-v1";
const MAX_CHARS = 1500;

type Ref = { id: number; title: string; url: string; listedDate: string | null };
type ParsedDoc = { id: number; shortTitle: string; title: string; listedDate: string | null; versions: ParsedVersion[] };
type Supersession = { repealed: number; by: number; note: string };

export type DocMeta = {
  id: number;
  title: string;
  shortTitle: string;
  refNo: string | null;
  url: string;
  issued: string | null;
  effectiveFrom: string | null; // null = date not yet notified
  repealedOn: string | null;
  repealedBy: number | null;
  versions: { label: string; from: string; url: string; textAvailable: boolean }[];
};

export type Chunk = {
  id: string;
  doc: number;
  para: string | null;
  label: string; // "Para 5(1)" etc.
  chapter: string;
  section: string;
  anchor: string | null;
  text: string; // the paragraph text shown to people and to the model
  context: string; // breadcrumb + lead line, prepended for search
  valid: [string, string | null][]; // [from, to) spans; to=null means still current
  amendments: Amendment[];
  dupGroup: string | null;
};

// ---------- splitting ----------
type Block = { text: string; table: boolean };

function blocksOf(text: string): Block[] {
  const out: Block[] = [];
  for (const line of text.split("\n")) {
    const table = line.startsWith("|");
    const last = out.at(-1);
    if (table && last?.table) last.text += "\n" + line;
    else out.push({ text: line, table });
  }
  return out;
}

function splitTable(t: string): string[] {
  const rows = t.split("\n");
  const head = rows.slice(0, 2).join("\n");
  const pieces: string[] = [];
  let cur = head;
  for (const r of rows.slice(2)) {
    if (cur.length + r.length > MAX_CHARS && cur !== head) { pieces.push(cur); cur = head; }
    cur += "\n" + r;
  }
  pieces.push(cur);
  return pieces;
}

function splitSentences(t: string): string[] {
  const sentences = t.match(/[^.;]+[.;]+(\s|$)|[^.;]+$/g) ?? [t];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if (cur && cur.length + s.length > MAX_CHARS) { out.push(cur.trim()); cur = ""; }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const marker = (s: string) => s.match(/^\(([0-9]{1,3}|[a-z]{1,2}|[ivxl]{1,6})\)/)?.[0] ?? null;

function splitUnit(u: Unit): { text: string; label: string; lead: string | null }[] {
  const base = u.para ? `Para ${u.para}` : u.section || u.chapter;
  if (u.text.length <= MAX_CHARS) return [{ text: u.text, label: base, lead: null }];
  const parts: string[] = [];
  let cur = "";
  for (const b of blocksOf(u.text)) {
    const pieces = b.text.length > MAX_CHARS ? (b.table ? splitTable(b.text) : splitSentences(b.text)) : [b.text];
    for (const p of pieces) {
      if (cur && cur.length + p.length + 1 > MAX_CHARS) { parts.push(cur); cur = ""; }
      cur += (cur ? "\n" : "") + p;
    }
  }
  if (cur) parts.push(cur);
  const lead = u.text.split("\n")[0].slice(0, 220);
  return parts.map((text, i) => {
    const m = marker(text);
    return { text, label: i === 0 ? base : `${base}${m ? " " + m : ""} (part ${i + 1})`, lead: i === 0 ? null : lead };
  });
}

// ---------- MinHash for near-duplicate grouping ----------
const NUM_HASH = 64, BANDS = 16, ROWS = NUM_HASH / BANDS;
function fnv(s: string, seed: number): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function shingles(text: string): Set<string> {
  const w = normalize(text).toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const s = new Set<string>();
  for (let i = 0; i + 4 < w.length; i++) s.add(w.slice(i, i + 5).join(" "));
  return s;
}
function jaccard(a: Set<string>, b: Set<string>) {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter || 1);
}

// ---------- document dates ----------
function effectiveFrom(v: ParsedVersion, issued: string | null): string | null {
  const head = v.units.slice(0, 6).map((u) => u.text).join(" ");
  if (/communicated separately|shall be notified separately/i.test(head)) return null;
  const m = head.match(/(?:come into (?:force|effect)|take effect|be effective|commence)[^.]{0,40}?(?:from|on|w\.e\.f\.?)\s+([A-Z][a-z]+\.? \d{1,2},? \d{4})/);
  if (m) return isoDate(m[1]);
  const fy = head.match(/(?:come into (?:force|effect)|take effect)[^.]{0,40}?Financial Year \(FY\) (\d{4})-\d{2}/);
  if (fy) return `${fy[1]}-04-01`;
  return issued;
}

// ---------- main ----------
const refs: Ref[] = JSON.parse(readFileSync("data/directions.json", "utf8"));
const supersessions: Supersession[] = existsSync("data/supersessions.json") ? JSON.parse(readFileSync("data/supersessions.json", "utf8")) : [];
const docs: DocMeta[] = [];
const chunks: Chunk[] = [];
const stats = { versions: 0, unavailableVersions: 0, unitsAllVersions: 0, piecesAllVersions: 0, uniqueChunks: 0, changedAcrossVersions: 0, skippedDocs: [] as string[] };

for (const ref of refs) {
  const parsed: ParsedDoc = JSON.parse(readFileSync(`data/parsed/${ref.id}.json`, "utf8"));
  const allVersions = parsed.versions
    .map((v) => ({ v, from: v.updatedAsOf ?? v.issueDate ?? ref.listedDate ?? "2025-11-28", coverFrom: "" }))
    .sort((a, b) => a.from.localeCompare(b.from));
  if (allVersions.at(-1)!.v.units.length === 0) { stats.skippedDocs.push(`${ref.id} ${parsed.shortTitle} (no HTML text; PDF only)`); continue; }
  // Some older versions exist only as PDFs (empty HTML). The next available version's text is assumed to
  // cover them ("coverFrom"), except paragraphs whose footnotes say they were inserted later.
  const versions: typeof allVersions = [];
  let gapStart: string | null = null;
  for (const x of allVersions) {
    if (x.v.units.length === 0) { gapStart ??= x.from; stats.unavailableVersions++; continue; }
    x.coverFrom = gapStart ?? x.from;
    gapStart = null;
    versions.push(x);
  }
  const current = versions.at(-1)!.v;

  const issued = allVersions[0].v.issueDate ?? versions[0].v.issueDate ?? ref.listedDate;
  docs.push({
    id: ref.id,
    title: current.title || ref.title,
    shortTitle: shortTitle(current.title || ref.title),
    refNo: current.refNo,
    url: ref.url,
    issued,
    effectiveFrom: effectiveFrom(current, issued),
    repealedOn: null,
    repealedBy: null,
    versions: allVersions.map(({ v, from }) => ({ label: v.label, from, url: v.url, textAvailable: v.units.length > 0 })),
  });

  // piece hash -> chunk; spans built from the ordered list of versions each piece appears in
  const byHash = new Map<string, { chunk: Chunk; seenIn: number[] }>();
  versions.forEach(({ v }, vi) => {
    stats.versions++;
    stats.unitsAllVersions += v.units.length;
    for (const u of v.units) {
      for (const p of splitUnit(u)) {
        stats.piecesAllVersions++;
        const h = sha(`${ref.id}|${u.key}|${normalize(p.text)}`); // identity = position + text, not the part label
        const hit = byHash.get(h);
        if (hit) { if (hit.seenIn.at(-1) !== vi) hit.seenIn.push(vi); hit.chunk.label = p.label; continue; }
        const crumbs = [parsed.shortTitle, u.chapter, u.section].filter(Boolean).join(" › ");
        byHash.set(h, {
          seenIn: [vi],
          chunk: {
            id: h, doc: ref.id, para: u.para, label: p.label, chapter: u.chapter, section: u.section, anchor: u.anchor,
            text: p.text,
            context: `${crumbs}\n${p.label}${p.lead ? `\n${p.lead} …` : ""}`,
            valid: [], amendments: u.amendments, dupGroup: null,
          },
        });
      }
    }
  });
  for (const { chunk, seenIn } of byHash.values()) {
    // contiguous runs of versions -> [from, to) date spans
    let start = seenIn[0];
    for (let i = 1; i <= seenIn.length; i++) {
      if (i < seenIn.length && seenIn[i] === seenIn[i - 1] + 1) continue;
      const end = seenIn[i - 1];
      const s = versions[start];
      // inside a back-filled gap, a paragraph inserted later starts at its footnote date
      const later = chunk.amendments.map((a) => a.date).filter((d): d is string => !!d && d > s.coverFrom && d <= s.from && /inserted|added/i.test(chunk.amendments.find((a) => a.date === d)!.kind)).sort().at(-1);
      chunk.valid.push([later ?? s.coverFrom, end === versions.length - 1 ? null : versions[end + 1].coverFrom]);
      start = seenIn[i];
    }
    if (chunk.valid.some(([, to]) => to !== null)) stats.changedAcrossVersions++;
    chunks.push(chunk);
  }
}

// supersessions: the repealed direction stops being valid when its replacement commences
for (const s of supersessions) {
  const repealed = docs.find((d) => d.id === s.repealed), by = docs.find((d) => d.id === s.by);
  if (!repealed || !by) continue;
  repealed.repealedOn = by.effectiveFrom;
  repealed.repealedBy = by.id;
}

// near-duplicate groups across directions (current text only)
const sigs = chunks.map((c) => {
  const sh = shingles(c.text);
  const sig = Array.from({ length: NUM_HASH }, (_, k) => { let m = 0xffffffff; for (const x of sh) m = Math.min(m, fnv(x, k * 7919)); return m; });
  return { sh, sig };
});
const parent = chunks.map((_, i) => i);
const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
for (let b = 0; b < BANDS; b++) {
  const buckets = new Map<string, number[]>();
  chunks.forEach((c, i) => {
    if (sigs[i].sh.size < 8) return; // too short to judge
    const key = sigs[i].sig.slice(b * ROWS, (b + 1) * ROWS).join(",");
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(i);
  });
  for (const ids of buckets.values()) {
    for (let x = 1; x < ids.length; x++) {
      const i = ids[0], j = ids[x];
      if (chunks[i].doc !== chunks[j].doc && jaccard(sigs[i].sh, sigs[j].sh) >= 0.8) parent[find(j)] = find(i);
    }
  }
}
const groupSize = new Map<number, number>();
chunks.forEach((_, i) => groupSize.set(find(i), (groupSize.get(find(i)) ?? 0) + 1));
chunks.forEach((c, i) => { if ((groupSize.get(find(i)) ?? 1) > 1) c.dupGroup = chunks[find(i)].id; });

stats.uniqueChunks = chunks.length;
const dupGroups = new Set(chunks.map((c) => c.dupGroup).filter(Boolean));
writeFileSync("data/docs.json", JSON.stringify(docs, null, 1));
writeFileSync("data/chunks.json", JSON.stringify(chunks));
writeFileSync("data/chunk-stats.json", JSON.stringify({ chunker: CHUNKER_VERSION, maxChars: MAX_CHARS, ...stats, nearDuplicateGroups: dupGroups.size, chunksInNearDuplicateGroups: chunks.filter((c) => c.dupGroup).length }, null, 1));
console.log(JSON.parse(readFileSync("data/chunk-stats.json", "utf8")));
for (const d of docs.filter((d) => d.effectiveFrom !== d.issued || d.repealedOn)) console.log(`  ${d.id} ${d.shortTitle.slice(0, 60)} | effective ${d.effectiveFrom ?? "not yet notified"}${d.repealedOn ? ` | repealed ${d.repealedOn} by ${d.repealedBy}` : ""}`);
