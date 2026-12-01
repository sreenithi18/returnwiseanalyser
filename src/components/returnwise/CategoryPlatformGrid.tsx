import { Card } from "@/components/returnwise/AppShell";
import { InfoTip, RATE_LABEL, RATE_TIP } from "@/components/returnwise/InfoTip";
import { crossRates, type Line } from "@/lib/returnwise/analytics";
import { rateTone, RATE_TONE_CLASS, type RateTone } from "@/lib/returnwise/colors";
import { pct } from "@/lib/returnwise/client";

const TINT: Record<RateTone, string> = {
  good: "color-mix(in oklch, var(--good-text) 12%, transparent)",
  warn: "color-mix(in oklch, var(--warn-text) 16%, transparent)",
  bad: "color-mix(in oklch, var(--bad-text) 16%, transparent)",
};
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

/** Return rate for each category on each platform: shows whether a platform is bad for everything or only for some categories. */
export function CategoryPlatformGrid({ lines }: { lines: Line[] }) {
  const { platforms, rows, totals } = crossRates(lines);
  if (rows.length < 1 || platforms.length < 1) return null;
  return (
    <Card>
      <h2 className="flex items-center gap-1 font-semibold">{RATE_LABEL} by category and platform <InfoTip tip={`${RATE_TIP} Each cell uses only that category's orders on that platform.`} /></h2>
      <p className="mt-1 text-sm text-muted-foreground">Each cell: return rate, with returned / sold units underneath. Rows are sorted by return loss. Green under 10%, amber 10–20%, red above 20%.</p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[480px] border-separate border-spacing-1 text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="px-2 py-1 font-semibold">Category</th>
              {platforms.map((p) => <th key={p} className="px-2 py-1 text-center font-semibold">{p}</th>)}
              <th className="px-2 py-1 text-center font-semibold">All platforms</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.category}>
                <th scope="row" className="px-2 py-2 text-left font-medium">{r.category}<div className="text-xs font-normal text-muted-foreground">loss {inr(r.total.returnLoss)}</div></th>
                {r.cells.map((c, i) => c ? (
                  <td key={platforms.at(i)} className="rounded-md px-2 py-2 text-center" style={{ background: TINT[rateTone(c.returnRate)] }}
                    title={`${r.category} on ${platforms.at(i)}: ${c.returnedUnits} of ${c.unitsSold} units returned, loss ${inr(c.returnLoss)}`}>
                    <div className={`font-semibold tabular ${RATE_TONE_CLASS[rateTone(c.returnRate)]}`}>{pct(c.returnRate)}</div>
                    <div className="text-xs text-muted-foreground tabular">{c.returnedUnits} / {c.unitsSold}</div>
                  </td>
                ) : (
                  <td key={platforms.at(i)} className="rounded-md px-2 py-2 text-center text-xs text-muted-foreground" title="No sales of this category on this platform">no sales</td>
                ))}
                <td className="rounded-md bg-muted px-2 py-2 text-center">
                  <div className={`font-semibold tabular ${RATE_TONE_CLASS[rateTone(r.total.returnRate)]}`}>{pct(r.total.returnRate)}</div>
                  <div className="text-xs text-muted-foreground tabular">{r.total.returnedUnits} / {r.total.unitsSold}</div>
                </td>
              </tr>
            ))}
            <tr>
              <th scope="row" className="px-2 py-2 text-left font-medium">All categories</th>
              {totals.map((t, i) => (
                <td key={platforms.at(i)} className="rounded-md bg-muted px-2 py-2 text-center">
                  <div className={`font-semibold tabular ${RATE_TONE_CLASS[rateTone(t.returnRate)]}`}>{pct(t.returnRate)}</div>
                  <div className="text-xs text-muted-foreground tabular">{t.returnedUnits} / {t.unitsSold}</div>
                </td>
              ))}
              <td />
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}
