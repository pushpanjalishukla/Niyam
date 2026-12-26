/**
 * Free stand-in for the model that rewrites questions: word lists turn Hinglish and everyday English
 * into the terms RBI's directions use. Original English words are kept, so nothing is lost.
 */
import type { Rewrite } from "./rewrite.ts";

// Hinglish -> English, longest phrases first.
const HINGLISH: [string, string][] = [
  ["kitne din", "how many days"], ["kitne saal", "how many years"], ["kitne mahine", "how many months"], ["kitne baje", "what time"], ["kitna time", "how long"],
  ["kitna charge", "how much charge"], ["band kar\\w*", "closure"], ["band ho\\w*", "closed"], ["wapas kar\\w*", "return exit"], ["paisa wapas", "refund"], ["paise wapas", "refund"],
  ["update kar\\w*", "periodic updation"], ["call kar\\w*", "calling hours"], ["phone kar\\w*", "calling hours"], ["khul\\w*", "open"], ["khol\\w*", "open"], ["bina permission", "without consent"],
  ["bina puche", "without consent"], ["bina bataye", "without notice"], ["kitne", "how many"], ["kitna", "how much"], ["kitni", "how much"], ["raat", "night"], ["subah", "morning"], ["din", "days"],
  ["saal", "years"], ["mahina|mahine", "months"], ["baje", "o'clock"], ["turant", "immediately"], ["kab", "when"], ["kaun", "who"], ["kya", ""], ["paisa|paise", "money"], ["khata|khaate", "account"],
  ["karz|udhaar", "loan"], ["byaj|byaaj", "interest"], ["shikayat", "complaint grievance"], ["jurmana", "penalty"], ["lagegi|lagega|lagta", "charged"], ["zaroori|jaruri", "required"], ["dhokha", "fraud"],
  ["chori", "theft"], ["marne|maut|mrityu", "deceased"], ["waris", "nominee legal heir"], ["bhasha", "language"], ["purana|purane", "old"], ["naya|naye", "new"], ["mana", "refuse"], ["liya|liye", "taken"],
  ["dena|deni|dete", "give"], ["padta|padega|padti", "must"], ["sakta|sakte|sakti", "allowed"],
];
const FILLER = /\b(ka|ki|ke|ko|se|mein|me|main|hai|hain|ho|tha|kar|karna|karne|karwane|karwana|hoti|hota|le|na|nahi|nahin|toh|to|aur|ya|par|pe|mera|meri|mere|mujhe|apna|apni|agar|wala|wali|bhi|hi|ek|yeh|ye|woh|wo)\b/gi;
const MARKERS = /\b(hai|hain|kya|kitne|kitna|kitni|mein|karwane|karna|sakta|sakte|sakti|padta|padega|nahi|mujhe|mera|meri|kaise|kab|kaun|wapas|raat|saal|turant|bina|agar|lagegi|lagega)\b/gi;

// Everyday English -> the terms RBI uses. Added next to the user's words, never instead of them.
const EVERYDAY: [RegExp, string][] = [
  [/\b(credit bureau|cibil|credit score|credit report)\b/i, "credit information company credit information"],
  [/\b(collection agent|recovery (agent|people|guy)s?|loan collector)\b/i, "recovery agent recovery of overdue loans"],
  [/\b(get rid of|cancel|stop using|close)\b.*\bcard\b/i, "closure of credit card request"],
  [/\b(without my (permission|knowledge|consent)|didn'?t (make|do) (it|this)|hacked|stolen|fraud)\b/i, "unauthorised electronic banking transaction customer liability"],
  [/\b(loan app|through an app|online loan|instant loan)\b/i, "digital lending"],
  [/\b(back out|change my mind|cancel the loan|exit)\b.*\bloan\b|\bloan\b.*\b(back out|change my mind|wapas|return)\b/i, "cooling-off period"],
  [/\b(dead|died|passed away|deceased)\b/i, "deceased depositor settlement of claims nominee"],
  [/\b(complain|complaint)\b/i, "grievance redress"],
  [/\bkyc\b/i, "Know Your Customer"],
  [/\bfd\b|fixed deposit/i, "term deposit"],
  [/\becl\b/i, "expected credit loss"],
  [/\bnpa\b/i, "non-performing asset"],
];

// Topics these directions do not cover (see Limitations in the README).
const OUTSIDE = /\b(repo rate|reverse repo|crr rate|inflation|gdp|sebi|mutual funds?|stock market|shares?|ipo|irdai|insurance polic(y|ies)|income tax|itr|gst|upi|crypto\w*|bitcoin|nbfcs?|co-?operative banks?|small finance banks?|payments? banks?)\b/i;

const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
function dateIn(q: string): string | null {
  const m = q.match(new RegExp(`\\b(?:as of|as on|on|in force on|before)\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH},?\\s+(\\d{4})`, "i"));
  if (!m) return null;
  const month = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(m[2].toLowerCase()) + 1;
  return `${m[3]}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

export function rewriteFree(question: string): Rewrite {
  const hindi = /[ऀ-ॿ]/.test(question);
  const hinglish = !hindi && (question.match(MARKERS)?.length ?? 0) >= 2;
  let search = question;
  if (hinglish) {
    for (const [from, to] of HINGLISH) search = search.replace(new RegExp(`\\b(?:${from})\\b`, "gi"), to);
    search = search.replace(FILLER, " ").replace(/\s+/g, " ").trim();
  }
  const extra = EVERYDAY.filter(([re]) => re.test(question) || re.test(search)).map(([, t]) => t);
  if (extra.length) search = `${search} (${[...new Set(extra)].join(", ")})`;
  return { search, inScope: !OUTSIDE.test(question), asOf: dateIn(question), language: hindi ? "hindi" : hinglish ? "hinglish" : "english" };
}
