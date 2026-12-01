import { Card } from "@/components/returnwise/AppShell";
import { InfoTip, RATE_LABEL, RATE_TIP } from "@/components/returnwise/InfoTip";
import { crossRates, type CrossCell, type Line } from "@/lib/returnwise/analytics";
import { rateTone, RATE_TONE_CLASS, type RateTone } from "@/lib/returnwise/colors";
import { pct } from "@/lib/returnwise/client";
import { MIN_ORDER_LINES_FOR_PROBLEMATIC } from "@/lib/returnwise/config";

/** Below this many units sold in a cell, one return swings the rate a lot: the cell is tagged "few sales". */
const MIN_UNITS = MIN_ORDER_LINES_FOR_PROBLEMATIC;
const TONE_VAR: Record<RateTone, string> = { good: "var(--good-text)", warn: "var(--warn-text)", bad: "var(--bad-text)" };
/** Colour = return rate only: one flat fill per band, exactly as in the key. */
const fill = (rate: number) => {
  const tone = rateTone(rate);
  return `color-mix(in oklch, ${TONE_VAR[tone]} ${tone === "good" ? 18 : tone === "warn" ? 24 : 26}%, transparent)`;
};
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
/** Short Indian-style rupees for a cell: ₹950, ₹8.3K, ₹1.2L. */
const inrShort = (n: number) => (n >= 1e5 ? `₹${(n / 1e5).toFixed(1)}L` : n >= 1e3 ? `₹${(n / 1e3).toFixed(1)}K` : `₹${Math.round(n)}`);
const tip = (cat: string, plat: string, c: CrossCell) =>
  `${cat} on ${plat}: ${pct(c.returnRate)} returned (${c.returnedUnits} of ${c.unitsSold} units), ${inr(c.returnLoss)} lost${c.topReason ? `, mostly "${c.topReason}"` : ""}${c.unitsSold < MIN_UNITS ? ` · few sales (under ${MIN_UNITS} units)` : ""}`;

/** Return rate for each category on each platform: shows whether a platform is bad for everything or only for some categories. */
export function CategoryPlatformGrid({ lines }: { lines: Line[] }) {
  const { platforms, rows, totals } = crossRates(lines);
  if (rows.length < 1 || platforms.length < 1) return null;

  const solid = rows.flatMap((r) => r.cells.map((c, i) => ({ cat: r.category, plat: platforms.at(i)!, c }))).filter((x) => x.c && x.c.unitsSold >= MIN_UNITS) as { cat: string; plat: string; c: CrossCell }[];
  const all = rows.flatMap((r) => r.cells.map((c, i) => ({ cat: r.category, plat: platforms.at(i)!, c }))).filter((x) => x.c) as { cat: string; plat: string; c: CrossCell }[];
  /** "Fix first" = the biggest rupee loss (any sample size: money lost is money lost). */
  const leak = all.reduce<(typeof all)[number] | null>((w, x) => (!w || x.c.returnLoss > w.c.returnLoss ? x : w), null);
  /** Highest rate only among cells with enough sales to trust. */
  const worst = solid.reduce<(typeof solid)[number] | null>((w, x) => (!w || x.c.returnRate > w.c.returnRate ? x : w), null);
  const hasFaded = rows.some((r) => r.cells.some((c) => c && c.unitsSold < MIN_UNITS));

  return (
    <Card>
      <h2 className="flex items-center gap-1 font-semibold">{RATE_LABEL} by category and platform <InfoTip tip={`${RATE_TIP} Each cell uses only that category's orders on that platform. Hover a cell for units and loss.`} /></h2>
      <p className="mt-1 text-sm text-muted-foreground">Colour = return rate (how often) · ₹ = money lost (how much). Rows sorted by ₹ loss. Hover a cell for units and the main reason.</p>
      {leak && leak.c.returnLoss > 0 && (
        <p className="mt-2 text-sm">
          Fix first (biggest ₹ loss): <span className="font-semibold">{leak.cat} on {leak.plat}, {inr(leak.c.returnLoss)}</span> <span className="text-muted-foreground">({pct(leak.c.returnRate)} returned{leak.c.topReason ? `, mostly ${leak.c.topReason}` : ""})</span>
          {worst && worst !== leak && <span className="text-muted-foreground"> · highest rate: {worst.cat} on {worst.plat}, {pct(worst.c.returnRate)}</span>}
        </p>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[460px] table-fixed border-separate border-spacing-1.5 text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="w-[22%] px-2 py-1 text-left font-semibold">Category</th>
              {platforms.map((p) => <th key={p} className="px-2 py-1 font-semibold">{p}</th>)}
              <th className="w-[12%] px-2 py-1 font-semibold">All</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.category}>
                <th scope="row" className="px-2 py-2 text-left font-medium">{r.category}<div className="text-xs font-normal text-muted-foreground">loss {inr(r.total.returnLoss)}</div></th>
                {r.cells.map((c, i) => {
                  const plat = platforms.at(i)!;
                  if (!c) return <td key={plat} className="rounded-lg text-center text-xs text-muted-foreground">–</td>;
                  const faded = c.unitsSold < MIN_UNITS;
                  const isLeak = leak?.cat === r.category && leak?.plat === plat;
                  return (
                    <td key={plat} title={tip(r.category, plat, c)} aria-label={tip(r.category, plat, c)}
                      className={`h-16 rounded-lg text-center align-middle ${faded ? "border border-dashed border-foreground/30" : ""} ${isLeak ? "ring-2 ring-offset-1 ring-foreground" : ""}`}
                      style={{ background: fill(c.returnRate) }}>
                      <span className="block text-base font-bold tabular text-foreground">{pct(c.returnRate)}</span>
                      <span className="block text-[11px] text-muted-foreground tabular">{inrShort(c.returnLoss)} lost</span>
                      {faded && <span className="block text-[11px] text-muted-foreground">few sales</span>}
                    </td>
                  );
                })}
                <td className={`px-2 text-center font-semibold tabular ${RATE_TONE_CLASS[rateTone(r.total.returnRate)]}`}>{pct(r.total.returnRate)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className="px-2 pt-1 text-left text-xs font-semibold text-muted-foreground">All</th>
              {totals.map((t, i) => <td key={platforms.at(i)} className={`pt-1 text-center font-semibold tabular ${RATE_TONE_CLASS[rateTone(t.returnRate)]}`}>{pct(t.returnRate)}</td>)}
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: fill(0.06) }} />under 10%</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: fill(0.15) }} />10–20%</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: fill(0.3) }} />above 20%</span>
        {hasFaded && <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-dashed border-foreground/30" />few sales = under {MIN_UNITS} units sold (one return moves the rate a lot; not used for highest/lowest)</span>}
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded ring-2 ring-foreground" />outlined = fix first</span>
      </div>
    </Card>
  );
}
