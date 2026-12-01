import { Card } from "@/components/returnwise/AppShell";
import { InfoTip, RATE_LABEL, RATE_TIP } from "@/components/returnwise/InfoTip";
import { crossRates, type CrossCell, type Line } from "@/lib/returnwise/analytics";
import { rateTone, RATE_TONE_CLASS, type RateTone } from "@/lib/returnwise/colors";
import { pct } from "@/lib/returnwise/client";
import { MIN_ORDER_LINES_FOR_PROBLEMATIC } from "@/lib/returnwise/config";

/** Below this many units sold in a cell, one return swings the rate a lot: the cell is shown faded. */
const MIN_UNITS = MIN_ORDER_LINES_FOR_PROBLEMATIC;
const TONE_VAR: Record<RateTone, string> = { good: "var(--good-text)", warn: "var(--warn-text)", bad: "var(--bad-text)" };
/** Fill strength grows with the rate inside each band, so a 21% and a 40% red cell look different. */
const fill = (rate: number, faded: boolean) => {
  const tone = rateTone(rate);
  const strength = Math.min(1, rate / 0.35);
  const mix = Math.round((tone === "good" ? 12 : tone === "warn" ? 18 : 22) + strength * 20) * (faded ? 0.45 : 1);
  return `color-mix(in oklch, ${TONE_VAR[tone]} ${mix}%, transparent)`;
};
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const tip = (cat: string, plat: string, c: CrossCell) =>
  `${cat} on ${plat}: ${pct(c.returnRate)} (${c.returnedUnits} of ${c.unitsSold} units returned), loss ${inr(c.returnLoss)}${c.unitsSold < MIN_UNITS ? ` · few sales (under ${MIN_UNITS} units)` : ""}`;

/** Return rate for each category on each platform: shows whether a platform is bad for everything or only for some categories. */
export function CategoryPlatformGrid({ lines }: { lines: Line[] }) {
  const { platforms, rows, totals } = crossRates(lines);
  if (rows.length < 1 || platforms.length < 1) return null;

  const solid = rows.flatMap((r) => r.cells.map((c, i) => ({ cat: r.category, plat: platforms.at(i)!, c }))).filter((x) => x.c && x.c.unitsSold >= MIN_UNITS) as { cat: string; plat: string; c: CrossCell }[];
  const worst = solid.reduce<(typeof solid)[number] | null>((w, x) => (!w || x.c.returnRate > w.c.returnRate ? x : w), null);
  const best = solid.reduce<(typeof solid)[number] | null>((b, x) => (!b || x.c.returnRate < b.c.returnRate ? x : b), null);
  const hasFaded = rows.some((r) => r.cells.some((c) => c && c.unitsSold < MIN_UNITS));

  return (
    <Card>
      <h2 className="flex items-center gap-1 font-semibold">{RATE_LABEL} by category and platform <InfoTip tip={`${RATE_TIP} Each cell uses only that category's orders on that platform. Hover a cell for units and loss.`} /></h2>
      {worst && best && worst !== best && (
        <p className="mt-1 text-sm">
          Highest: <span className={`font-semibold ${RATE_TONE_CLASS[rateTone(worst.c.returnRate)]}`}>{worst.cat} on {worst.plat}, {pct(worst.c.returnRate)}</span>
          <span className="text-muted-foreground"> · lowest: {best.cat} on {best.plat}, {pct(best.c.returnRate)}</span>
        </p>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[460px] border-separate border-spacing-1.5 text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="px-2 py-1 text-left font-semibold">Category</th>
              {platforms.map((p) => <th key={p} className="px-2 py-1 font-semibold">{p}</th>)}
              <th className="px-2 py-1 font-semibold">All</th>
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
                  const isWorst = worst?.cat === r.category && worst?.plat === plat;
                  return (
                    <td key={plat} title={tip(r.category, plat, c)} aria-label={tip(r.category, plat, c)}
                      className={`h-14 rounded-lg text-center align-middle ${faded ? "border border-dashed border-border" : ""} ${isWorst ? "ring-2 ring-offset-1 ring-[var(--bad-text)]" : ""}`}
                      style={{ background: fill(c.returnRate, faded) }}>
                      <span className={`text-base font-bold tabular ${faded ? "text-muted-foreground" : "text-foreground"}`}>{pct(c.returnRate)}</span>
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
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: fill(0.06, false) }} />under 10%</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: fill(0.15, false) }} />10–20%</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: fill(0.3, false) }} />above 20%</span>
        {hasFaded && <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-dashed border-border" />faded = under {MIN_UNITS} units sold</span>}
        <span>Hover a cell for units and ₹ loss.</span>
      </div>
    </Card>
  );
}
