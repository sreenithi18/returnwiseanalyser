// "Ask ReturnWise" assistant: pure helpers shared by the chat panel and tests.
// Ready-made questions are answered straight from the seller's data (no AI, always available).
// Typed questions go to AI with a compact summary of aggregates only (no order IDs, no raw rows).
import {
  issueCounts, kpis, monthLabel, monthlyTrend, productStats, reasonCounts, recommendations,
  topProblematic, type Line,
} from "./analytics";
import { NO_REASON, UNCLASSIFIED, UNCLEAR } from "./reasons";

export const PRESET_QUESTIONS = [
  { id: "loss-product", q: "Which product is losing me the most money?" },
  { id: "top-reason", q: "Why are my products being returned?" },
  { id: "fix-first", q: "What should I fix first?" },
  { id: "platform", q: "Which platform has the most returns?" },
  { id: "payment", q: "Do COD orders get returned more?" },
  { id: "trend", q: "Are my returns going up or down?" },
] as const;
export type PresetId = (typeof PRESET_QUESTIONS)[number]["id"];

const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const pct = (n: number) => (n * 100).toFixed(1) + "%";
const VAGUE_THEMES = new Set([NO_REASON, UNCLASSIFIED, UNCLEAR]);

function rateBy(lines: Line[], key: (l: Line) => string | null) {
  const m = new Map<string, Line[]>();
  for (const l of lines) {
    const k = key(l);
    if (k) (m.get(k) ?? m.set(k, []).get(k)!).push(l);
  }
  return [...m].map(([name, ls]) => ({ name, ...kpis(ls) })).sort((a, b) => b.returnRate - a.returnRate);
}

/** Answers one ready-made question for the month-filtered lines (`all` = every month, for trends). */
export function answerPreset(id: PresetId, lines: Line[], all: Line[] = lines): string {
  const k = kpis(lines);
  if (!k.returnedUnits) return "There are no returns in this period, so there is nothing to fix right now.";
  switch (id) {
    case "loss-product": {
      const { products, lowSample } = topProblematic(lines, 3);
      const p = products[0];
      if (!p) return "No product has returns in this period.";
      const why = p.primaryIssue && !VAGUE_THEMES.has(p.primaryIssue) ? `, mainly because of "${p.primaryIssue}"` : "";
      const next = products[1] ? ` Next is ${products[1].product_name} (${rupees(products[1].returnLoss)}).` : "";
      const note = lowSample ? " Note: no product has 20+ order lines yet, so treat this as an early signal." : "";
      return `${p.product_name} is losing you the most: about ${rupees(p.returnLoss)} from ${p.returnedUnits} returned units (return rate ${pct(p.returnRate)})${why}.${next}${note}`;
    }
    case "top-reason": {
      const r = reasonCounts(lines);
      const top = r.slice(0, 3).map((x) => `${x.reason} (${x.count} units, ${pct(x.count / k.returnedUnits)})`);
      const issue = issueCounts(lines).find((i) => !VAGUE_THEMES.has(i.theme));
      return `Your top return reasons are ${top.join(", ")}.${issue ? ` The single most common issue is "${issue.label}" (${issue.count} units).` : ""}`;
    }
    case "fix-first": {
      const rec = recommendations(lines).find((x) => !VAGUE_THEMES.has(x.reason)) ?? recommendations(lines)[0];
      if (!rec) return "No recommendation yet for this period.";
      return `Start with ${rec.reason}: it causes ${pct(rec.share)} of your return loss (about ${rupees(rec.loss)}, ${rec.priority} priority). ${rec.action}`;
    }
    case "platform": {
      const g = rateBy(lines, (l) => l.platform);
      if (g.length < 2) return `All your orders in this period are from ${g[0]?.name ?? "one platform"}: return rate ${pct(k.returnRate)}, loss ${rupees(k.returnLoss)}.`;
      const [worst, ...rest] = g;
      const best = rest[rest.length - 1]!;
      return `${worst!.name} has the highest return rate at ${pct(worst!.returnRate)} (loss ${rupees(worst!.returnLoss)}). ${best.name} is lowest at ${pct(best.returnRate)}. ${g.map((x) => `${x.name}: ${pct(x.returnRate)}`).join(" · ")}`;
    }
    case "payment": {
      const g = rateBy(lines, (l) => l.payment_type);
      const cod = g.find((x) => x.name === "COD");
      const pre = g.find((x) => x.name === "Prepaid");
      if (!cod || !pre) return "Your file doesn't have both COD and prepaid orders for this period, so I can't compare them.";
      const ratio = pre.returnRate ? cod.returnRate / pre.returnRate : 0;
      const verdict = cod.returnRate > pre.returnRate
        ? `Yes. COD orders are returned ${ratio >= 1.1 ? `${ratio.toFixed(1)}× as often` : "slightly more often"} as prepaid ones`
        : "No. COD orders are not returned more than prepaid ones here";
      const tip = cod.returnRate > pre.returnRate * 1.3 ? " Consider limiting COD on your highest-return products or offering a small prepaid discount." : "";
      return `${verdict}: COD ${pct(cod.returnRate)} vs prepaid ${pct(pre.returnRate)} (COD loss ${rupees(cod.returnLoss)}).${tip}`;
    }
    case "trend": {
      const t = monthlyTrend(all);
      if (t.length < 2) return `You only have data for ${t[0]?.label ?? "one month"}, so there is no trend yet. Return rate: ${pct(k.returnRate)}.`;
      const last = t[t.length - 1]!, prev = t[t.length - 2]!;
      const d = last.returnRate - prev.returnRate;
      const dir = Math.abs(d) < 0.005 ? "about the same as" : d > 0 ? `up ${(d * 100).toFixed(1)} points from` : `down ${(-d * 100).toFixed(1)} points from`;
      return `In ${last.label} your return rate was ${pct(last.returnRate)}, ${dir} ${prev.label} (${pct(prev.returnRate)}). Return loss went from ${rupees(prev.returnLoss)} to ${rupees(last.returnLoss)}.`;
    }
  }
}

/** Maps a typed question to the closest ready-made one (used when AI is unavailable). */
export function matchPreset(text: string): PresetId | null {
  const t = text.toLowerCase();
  if (/\bcod\b|cash on delivery|prepaid|payment/.test(t)) return "payment";
  if (/amazon|flipkart|meesho|platform|marketplace/.test(t)) return "platform";
  if (/trend|month|increas|decreas|going up|going down|last month|improv|worse/.test(t)) return "trend";
  if (/fix|first|priority|action|what should|recommend|improve/.test(t)) return "fix-first";
  if (/product|item|sku|losing|loss|money|costly|expensive|worst/.test(t)) return "loss-product";
  if (/why|reason|cause|return/.test(t)) return "top-reason";
  return null;
}

/** Compact, aggregate-only summary sent to AI for typed questions. No order IDs or row-level data. */
export function buildFacts(lines: Line[], all: Line[], month: string) {
  const k = kpis(lines);
  const r1 = (n: number) => Math.round(n);
  const p1 = (n: number) => +(n * 100).toFixed(1);
  return {
    period: monthLabel(month),
    totals: { orders: k.orders, unitsSold: k.unitsSold, netRevenueINR: r1(k.revenue), returnedUnits: k.returnedUnits, returnRatePct: p1(k.returnRate), returnLossINR: r1(k.returnLoss) },
    reasonThemes: reasonCounts(lines).slice(0, 8).map((x) => ({ theme: x.reason, units: x.count })),
    topIssues: issueCounts(lines).slice(0, 10).map((x) => ({ issue: x.label, theme: x.theme, units: x.count })),
    products: productStats(lines).slice(0, 8).map((p) => ({
      name: p.product_name, category: p.category, orderLines: p.orderLines, returnedUnits: p.returnedUnits,
      returnRatePct: p1(p.returnRate), returnLossINR: r1(p.returnLoss), mainReason: p.primaryReason, mainIssue: p.primaryIssue,
    })),
    platforms: rateBy(lines, (l) => l.platform).map((x) => ({ platform: x.name, returnRatePct: p1(x.returnRate), returnLossINR: r1(x.returnLoss), unitsSold: x.unitsSold })),
    payments: rateBy(lines, (l) => l.payment_type).map((x) => ({ payment: x.name, returnRatePct: p1(x.returnRate), returnLossINR: r1(x.returnLoss), unitsSold: x.unitsSold })),
    monthlyTrend: monthlyTrend(all).map((x) => ({ month: x.label, returnRatePct: p1(x.returnRate), returnLossINR: r1(x.returnLoss) })),
    recommendations: recommendations(lines).slice(0, 5).map((x) => ({ theme: x.reason, priority: x.priority, shareOfLossPct: p1(x.share), action: x.action })),
    monthsAvailable: monthlyTrend(all).length,
    note: month === "all" ? "Figures cover all months." : `Figures cover ${monthLabel(month)} only.`,
  };
}

