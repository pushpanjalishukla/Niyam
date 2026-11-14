/**
 * Step 2: turn each downloaded HTML version of a Master Direction into structured "units":
 * one unit per top-level numbered paragraph (with its sub-clauses, lists and tables), carrying the
 * chapter / section it sits under, the nearest anchor for deep links, and any amendment footnotes.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { parse, HTMLElement, NodeType, type Node } from "node-html-parser";
import { isoDate, normalize, shortTitle } from "../lib/text.ts";

export type Amendment = { kind: string; date: string | null; note: string };
export type Unit = {
  key: string; // stable position key within the direction, e.g. "p23" or "intro-2"
  para: string | null; // "23" for numbered paragraphs
  chapter: string;
  section: string;
  anchor: string | null; // HTML anchor id to deep-link to
  text: string; // markdown-ish text (tables as markdown)
  amendments: Amendment[];
};
export type ParsedVersion = {
  directionId: number;
  label: string; // "current" or "v235"
  url: string;
  title: string;
  updatedAsOf: string | null;
  refNo: string | null;
  issueDate: string | null;
  units: Unit[];
};

const txt = (n: Node) => normalize(n.text);

function tableToMarkdown(t: HTMLElement): string {
  const rows = t.querySelectorAll("tr").map((tr) => tr.querySelectorAll("td,th").map((c) => txt(c).replace(/\|/g, "/")));
  const width = Math.max(...rows.map((r) => r.length), 1);
  const lines = rows.filter((r) => r.some(Boolean)).map((r) => "| " + [...r, ...Array(width - r.length).fill("")].join(" | ") + " |");
  if (lines.length) lines.splice(1, 0, "|" + " --- |".repeat(width));
  return lines.join("\n");
}

function blockText(el: HTMLElement): string {
  // footnote markers (<sup><a href="#F1">1</a></sup>) are captured as amendments, not text
  for (const sup of el.querySelectorAll("sup")) if (sup.querySelector('a[href^="#F"]')) sup.remove();
  if (el.tagName === "TABLE") return tableToMarkdown(el);
  if (el.tagName === "UL" || el.tagName === "OL") return el.querySelectorAll("li").map((li) => "- " + txt(li)).join("\n");
  return txt(el);
}

const HEADING_START = /^(introduction|preamble|chapter\s*[-–:]?\s*(i|1)\b|part\s*[-–:]?\s*(i|1|a)\b|a\.\s*background|1\.\s*introduction)/i;

/** A paragraph is a heading when it is short and is styled as one (class="head" on the p or on its only span/b). */
function isHeading(el: HTMLElement, t: string): boolean {
  if (t.length > 200 || !/^(P|H[1-6])$/.test(el.tagName)) return false;
  if (/^H[1-6]$/.test(el.tagName) || el.classList.contains("head")) return true;
  const styled = el.querySelectorAll(".head, b, strong").map(txt).join(" ");
  return styled.length > 0 && normalize(styled) === t;
}

/** Layout tables wrap body paragraphs; data tables hold cells. */
const isLayoutTable = (t: HTMLElement) => t.querySelectorAll("p").length > 20 || t.querySelectorAll(".head").some((h) => HEADING_START.test(txt(h)));
const isTocTable = (t: HTMLElement) => t.querySelectorAll('a.links[href^="#"]').length >= 3;

/** Flatten the content area into body blocks in reading order. */
function blocksOf(container: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  const visit = (el: HTMLElement) => {
    for (const c of el.childNodes) {
      if (c.nodeType !== NodeType.ELEMENT_NODE) continue;
      const e = c as HTMLElement;
      const tag = e.tagName;
      if (tag === "SCRIPT" || tag === "STYLE") continue;
      if (tag === "TABLE") {
        if (isLayoutTable(e)) visit(e); // check first: a layout table can contain the TOC table
        else out.push(e); // data table, or the TOC (kept as a marker for where the body starts)
      } else if (/^(P|UL|OL|H[1-6]|HR)$/.test(tag)) out.push(e);
      else visit(e); // div, td, tbody, tr, span wrappers...
    }
  };
  visit(container);
  return out;
}

export function parseVersion(html: string, directionId: number, label: string, url: string): ParsedVersion {
  const root = parse(html, { blockTextElements: { script: false, style: false } });
  const container = root.querySelector(".tablecontent2") ?? root;
  const blocks = blocksOf(container);

  // header metadata sits above the table of contents
  const top = normalize(container.text).slice(0, 1500);
  const titleEl = blocks.find((b) => /^Reserve Bank of India\s*\(/.test(txt(b)) && txt(b).length < 300);
  const title = titleEl ? txt(titleEl) : "";
  const updatedAsOf = isoDate(title.match(/Updated as on ([^)]+)/i)?.[1] ?? "");
  const refNo = top.match(/\b((?:DOR|DBR|DOS|DPSS)\.[A-Za-z0-9.\/-]*?\d{4}-\d{2})\b/)?.[1] ?? null;
  const issueDate = isoDate(top.slice(0, 400));

  // footnotes: id -> amendment
  const foot = new Map<string, Amendment>();
  for (const f of root.querySelectorAll("p.footnote")) {
    const id = f.querySelector("a[id]")?.getAttribute("id");
    if (!id) continue;
    const note = txt(f).replace(/^\d+\s*/, "");
    foot.set(id, { kind: (note.match(/^(Inserted|Substituted|Deleted|Amended|Added|Omitted|Renumbered)/i)?.[1] ?? "Amended").toLowerCase(), date: isoDate(note), note });
  }

  // body starts after the table of contents (or the title), at the first heading
  const tocIdx = blocks.findIndex(isTocTable);
  let i = Math.max(tocIdx, titleEl ? blocks.indexOf(titleEl) : -1) + 1;
  while (i < blocks.length && !(isHeading(blocks[i], txt(blocks[i])) || HEADING_START.test(txt(blocks[i])))) i++;

  const units: Unit[] = [];
  let chapter = "Introduction", section = "", anchor: string | null = null;
  let headingPara: string | null = null; // "4" when the heading itself is numbered, e.g. "4. Definitions"
  let cur: Unit | null = null;
  let introN = 0;
  const flush = () => { if (cur && cur.text.trim()) units.push(cur); cur = null; };

  for (; i < blocks.length; i++) {
    const el = blocks[i];
    if (el.classList.contains("footnote") || isTocTable(el)) break;
    if (el.tagName === "HR") {
      // a divider followed by "1 Inserted…"-style lines is the footnote area, even without class="footnote"
      const next = blocks[i + 1];
      if (!next || /^\d{1,2}\s+\S/.test(txt(next))) break;
      continue;
    }
    const t = txt(el);
    if (!t) continue;
    if (/^\(?[A-Z][a-zA-Z.]+(?: [A-Z][a-zA-Z.]+){1,3}\)?\s*(Chief General Manager|General Manager|Executive Director|Deputy Governor)\b/.test(t)) break;
    const a = el.querySelector("a[id]")?.getAttribute("id") ?? (el.getAttribute("id") || null);

    if (isHeading(el, t)) {
      flush();
      if (/^(chapter|part)\b|^introduction$|^preamble$|^annex/i.test(t) || el.getAttribute("align") === "center") { chapter = t; section = ""; }
      else section = t;
      headingPara = t.match(/^(\d{1,3})\.\s+\S/)?.[1] ?? (/^(chapter|part)\b/i.test(t) ? null : headingPara);
      if (a) anchor = a;
      continue;
    }

    const amendments = el.querySelectorAll("sup a[href^='#F']").map((s) => foot.get(s.getAttribute("href")!.slice(1))).filter((x): x is Amendment => !!x);
    // "12. text" or "4.1 text" / "4.1.2 text"; a bare "1 text" is a footnote, not a paragraph
    const num = el.tagName === "P" ? (t.match(/^(\d{1,3}[A-Z]?)\.\s+\S/) ?? t.match(/^(\d{1,3}\.\d{1,3}(?:\.\d{1,3})?)\.?\s+\S/))?.[1] : undefined;
    if (num || !cur) {
      flush();
      const para = num ?? headingPara;
      const key = para ? `p${para}` : `intro-${++introN}`;
      cur = { key, para, chapter, section, anchor, text: blockText(el), amendments };
    } else {
      cur.text += "\n" + blockText(el);
      cur.amendments.push(...amendments);
    }
  }
  flush();
  // the same paragraph number can repeat across chapters in a few directions: make keys unique
  const seen = new Map<string, number>();
  for (const u of units) { const c = seen.get(u.key) ?? 0; seen.set(u.key, c + 1); if (c) u.key += `-${c + 1}`; }
  return { directionId, label, url, title, updatedAsOf, refNo, issueDate, units };
}

// --- CLI: parse every downloaded version listed in data/directions.json ---
if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? "")) {
  type Ref = { id: number; title: string; url: string; listedDate: string | null; versions: { histId: number; label: string; url: string; file: string }[] };
  const refs: Ref[] = JSON.parse(readFileSync("data/directions.json", "utf8"));
  mkdirSync("data/parsed", { recursive: true });
  let totalUnits = 0, totalVersions = 0;
  for (const r of refs) {
    const versions: ParsedVersion[] = [];
    for (const v of r.versions) {
      const p = parseVersion(readFileSync(v.file, "utf8"), r.id, `v${v.histId}`, v.url);
      p.updatedAsOf ??= isoDate(v.label);
      versions.push(p);
    }
    const cur = parseVersion(readFileSync(`data/raw/html/${r.id}-current.html`, "utf8"), r.id, "current", r.url);
    cur.title ||= r.title;
    cur.updatedAsOf ??= isoDate(r.title.match(/Updated as on ([^)]+)/i)?.[1] ?? "") ?? r.listedDate;
    versions.push(cur);
    totalUnits += versions.reduce((s, v) => s + v.units.length, 0);
    totalVersions += versions.length;
    writeFileSync(`data/parsed/${r.id}.json`, JSON.stringify({ id: r.id, shortTitle: shortTitle(r.title), title: r.title, listedDate: r.listedDate, versions }, null, 1));
    const c = cur.units;
    console.log(`${r.id} ${String(versions.length).padStart(2)}v ${String(c.length).padStart(4)} units ${String(c.filter((u) => u.para).length).padStart(4)} numbered  ${shortTitle(r.title).slice(0, 70)}`);
  }
  console.log(`${totalVersions} versions, ${totalUnits} units in total (before dedupe)`);
}
