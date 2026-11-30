// Pure helpers for AI return-reason classification (shared by server and tests).

export const NO_REASON = "No reason given";
export const UNCLASSIFIED = "Unclassified";
/** Theme the AI (and the keyword backup) uses for vague texts such as "ok" or "personal". */
export const UNCLEAR = "Unclear";
export const AI_UNAVAILABLE_MESSAGE = "AI classification is unavailable right now. Showing quick keyword-based themes (less precise). Try again later for full AI results.";
export const AI_BATCH_SIZE = 100;

/** Cache key: same text + category is only ever classified once per session. */
export const reasonKey = (text: string, category: string) =>
  `${text.toLowerCase().replace(/\s+/g, " ").trim()}|${category.toLowerCase().trim()}`;

/** Remove anything that looks like an email, URL or phone number before text leaves the app. */
export function scrubPII(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[removed]")
    .replace(/\b(https?:\/\/|www\.)\S+/gi, "[removed]")
    .replace(/\b[\w-]+\.(com|in|net|org|co|io|me|ly)(\/\S*)?\b/gi, "[removed]")
    .replace(/(\+?\d[\d\s-]{7,}\d)/g, "[removed]")
    .replace(/\s+/g, " ")
    .trim();
}

export type Confidence = "high" | "medium" | "low";
export interface Classification { issue_label: string; theme: string; confidence: Confidence }

/**
 * Keyword backup used only when a reason has no AI result (e.g. the AI allowance ran out).
 * First matching rule wins (product problems before service and "changed mind", so a reason
 * that mentions both is filed as the product problem); results are low confidence and are never cached, so a later
 * AI retry still replaces them. Covers common English, Hinglish, Tanglish and Telugu words.
 */
const VAGUE = /^(ok(ay)?|na|n\/a|nil|none|nothing|no|other|others|personal|personal reason|no reason|-+|\.+|\?+|[a-z]{1,2})$/i;
const KEYWORD_RULES: [theme: string, label: string, re: RegExp][] = [
  ["Wrong item sent", "Wrong item sent", /\bwrong\b|different (product|item|model|colou?r)|(received|got|sent) (a |the )?(another|different|single|other)|galat/],
  ["Damaged in delivery", "Damaged on arrival", /damag|broken|\bbroke\b|crack|\bdent|\bdant|scratch|torn|toren|crush|smash|toot|tuta|tutt|phat|udanj|odanj|leak(ing|ed)? (in|from) (the )?box/],
  ["Defective product", "Not working properly", /not (working|cooling|heating|charging|starting|turning on|switching on|functioning)|(doesn'?t|does not|stopped|won'?t) (work|cool|charge|start|turn on)|defect|faulty|\bdead\b|malfunction|kharab|kaam nahi|chal(ta|ti)? nahi|cooling (nhi|nahi|illa|aagala|ledu|raavatledu|varala)|work aagala|pani seyy|panni.*illa|noise|sound|smell|leak|overheat|battery|ठंडा नहीं|खराब|काम नहीं|चल नहीं|வேலை செய்ய|பழுது/],
  ["Installation & service", "Installation or service issue", /install|technician|service (centre|center|engineer)|\bdemo\b|warranty|mechanic/],
  ["Not as described", "Different from listing", /as (shown|described|pictured|in (the )?(photo|picture|image))|not (same|like) (the )?(photo|picture|image)|(photo|picture|image)s? (different|mismatch)|colou?r (is )?(different|mismatch|not)|fake|duplicate|looks? (cheap|different)|poor quality|bad quality|quality (is )?(bad|poor|cheap)|material/],
  ["Size & fit", "Size or fit issue", /\bsize\b|\bfit(s|ting)?\b|tight|loose|\bsmall\b|\bbig\b|too (long|short|large)|chota|chhota|chhoti|bada|badi|length|waist|perisa|chinna/],
  ["Late delivery", "Late delivery", /\blate\b|delay|took \d+ days|not delivered|der se|slow delivery|postponed/],
  ["Changed mind", "Changed mind", /changed? (my )?mind|no longer (need|want)|(don'?t|do not|didn'?t) (need|want|like)|not needed|by mistake|ordered wrongly|cheaper|better price|lower price|pasand nahi|venam/],
];
/** "not damaged" / "no damage" must not count as damage. */
const NEGATED_DAMAGE = /\b(not|no|never|isn'?t|wasn'?t)\s+(damag|broken)/;

export function keywordClassify(text: string): Classification | null {
  const t = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (VAGUE.test(t) || !/\p{L}/u.test(t)) return { issue_label: "Unclear reason", theme: UNCLEAR, confidence: "low" };
  for (const [theme, label, re] of KEYWORD_RULES) {
    if (theme === "Damaged in delivery" && NEGATED_DAMAGE.test(t)) continue;
    if (re.test(t)) return { issue_label: label, theme, confidence: "low" };
  }
  return null;
}

/** True when this reason still needs an AI result (text present but not in the session cache). */
export const needsAi = (text: string | null | undefined, category: string, cache: Map<string, Classification>) =>
  !!text?.trim() && !cache.has(reasonKey(text, category));

/**
 * Theme/label for one returned line, given the session cache.
 * Blank → "No reason given"; AI result if cached; otherwise keyword backup; otherwise "Unclassified".
 */
export function resolveReason(
  text: string | null | undefined,
  category: string,
  cache: Map<string, Classification>,
): Classification | { issue_label: string; theme: string; confidence: null } {
  if (!text || !text.trim()) return { issue_label: NO_REASON, theme: NO_REASON, confidence: null };
  return cache.get(reasonKey(text, category)) ?? keywordClassify(text) ?? { issue_label: UNCLASSIFIED, theme: UNCLASSIFIED, confidence: null };
}

/** Clean model output: short labels, a valid confidence, never empty. */
export function normalizeClassification(r: { issue_label?: unknown; theme?: unknown; confidence?: unknown }): Classification | null {
  const label = String(r.issue_label ?? "").trim().slice(0, 60);
  const theme = String(r.theme ?? "").trim().slice(0, 40);
  if (!label || !theme) return null;
  const c = String(r.confidence ?? "").toLowerCase();
  return { issue_label: label, theme, confidence: c === "high" || c === "low" ? c : "medium" };
}
