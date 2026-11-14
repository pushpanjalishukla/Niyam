import { readFileSync, readdirSync } from "node:fs";
import { parse } from "node-html-parser";
const dir = process.argv[2];
for (const f of readdirSync(dir).filter((f) => f.endsWith("-current.html"))) {
  const root = parse(readFileSync(dir + "/" + f, "utf8"));
  const c = root.querySelector(".tablecontent2") ?? root;
  const heads = c.querySelectorAll("p.head").map((h) => h.text.replace(/\s+/g, " ").trim().slice(0, 40));
  const ps = c.querySelectorAll("p").length;
  const numbered = c.querySelectorAll("p").filter((p) => /^\s*\d{1,3}\.\s/.test(p.text)).length;
  const tags = new Map<string, number>();
  for (const el of c.querySelectorAll("*")) tags.set(el.rawTagName, (tags.get(el.rawTagName) ?? 0) + 1);
  console.log(f, "heads", heads.length, "p", ps, "numbered", numbered, "| first heads:", heads.slice(0, 4).join(" / "), "| top tags:", [...tags].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => k + ":" + v).join(" "));
}
