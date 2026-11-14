/** Text helpers shared by the indexing pipeline and the query-time code, so both sides tokenize identically. */
import { createHash } from "node:crypto";

export const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** Collapse whitespace and unify quotes/dashes so cosmetic edits do not look like content changes. */
export function normalize(s: string): string {
  return s
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Short, high-frequency words carry no signal for keyword search.
const STOP = new Set(
  "a an and are as at be by for from has have in into is it its of on or shall such that the their there these this to under was were which will with any all may other than been not also being where who whom".split(" "),
);

/** Keyword-search tokens: lowercase words and numbers; keeps codes like "35a" or "fema" intact. */
export function tokenize(s: string): string[] {
  return normalize(s)
    .toLowerCase()
    .replace(/[^a-z0-9ऀ-ॿ]+/g, " ")
    .split(" ")
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map(stem);
}

/** Tiny suffix stripper (plural/-ing/-ed), enough for "customers" ~ "customer", "loans" ~ "loan". */
function stem(t: string): string {
  if (t.length <= 4 || /^\d/.test(t)) return t;
  if (t.endsWith("ies") && t.length > 5) return t.slice(0, -3) + "y";
  if (t.endsWith("sses")) return t.slice(0, -2);
  if (t.endsWith("s") && !t.endsWith("ss") && !t.endsWith("us")) return t.slice(0, -1);
  return t;
}

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/** "October 1, 2026" / "Oct 01, 2026" -> "2026-10-01" (first match in the string), or null. */
export function isoDate(s: string): string | null {
  const m = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2}),? (\d{4})/i);
  return m ? `${m[3]}-${MONTHS[m[1].toLowerCase()]}-${m[2].padStart(2, "0")}` : null;
}

/** "Reserve Bank of India (Commercial Banks – Know Your Customer) Directions, 2025 (Updated ...)" -> "Know Your Customer Directions, 2025" */
export function shortTitle(title: string): string {
  const t = normalize(title).replace(/\s*\((updated|effective)[^)]*\)?\s*$/i, "");
  const m = t.match(/^Reserve Bank of India \((?:Commercial Banks|[^)]*?Banks)\s*-\s*(.+?)\)\s*(Directions|Guidelines)?,?\s*(\d{4})?/i);
  if (m) return `${m[1]} ${m[2] ?? "Directions"}${m[3] ? ", " + m[3] : ""}`;
  return t.replace(/^Reserve Bank of India\s*/i, "").replace(/^\((.*)\)/, "$1");
}
