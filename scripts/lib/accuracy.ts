import { CLOSE_CM, type AccuracyDay, type Check } from '../../src/lib/accuracy.ts'
import type { SnowHistoryRecord as Record24 } from '../../src/lib/snow-history.ts'
import type { Resort } from '../../src/lib/types.ts'

const DAY = 86400000
const amount = (cm: number) => Number.isFinite(cm) && cm >= 0
// Only use clocks with an explicit UTC offset, even if replaying an older checkpoint.
const instant = (s: string | null) => s && /T.*(?:Z|[+-]\d\d:?\d\d)$/i.test(s) ? Date.parse(s) : NaN

/** Produce a presentation copy. Never edit the original forecast or permanently disqualify
 * a window in the checkpoint: next time around a station may have issued a correction. */
export function verification(catalog: Resort[], archive: Record<string, Record24[]>, now: number) {
  const days = new Map<string, AccuracyDay>()
  const records: Record<string, Record24[]> = {}
  for (const r of catalog) {
    const heights = [r.b, (r.b + r.t) / 2, r.t]
    const windows = new Map<string, Check>()
    records[r.id] = (archive[r.id] ?? []).map(raw => {
      const { forecast, ...p } = raw
      const end = instant(p.at), start = instant(p.start), collected = instant(p.collectedAt)
      if (p.kind !== 'station' || p.period !== '24h' || end - start !== DAY || !(end <= collected && collected <= now) ||
          !amount(p.measuredCm) || !p.site || !p.source || p.elevationM == null || !Number.isFinite(p.elevationM) ||
          p.distanceKm == null || !Number.isFinite(p.distanceKm) || p.distanceKm < 0 || p.distanceKm > 10) return p
      const z = p.elevationM
      const band = heights.reduce((a, _, b) => Math.abs(heights[a] - z) <= Math.abs(heights[b] - z) ? a : b, 0)
      if (!(Math.abs(heights[band] - z) <= 150)) return p
      const plot: Record24 = forecast && instant(forecast.issuedAt) <= start && forecast.elevationM === heights[band] && amount(forecast.cm)
        ? { ...p, forecast } : p
      const key = `${band}:${end}`
      let check = windows.get(key)
      if (!check) {
        const at = new Date(end).toISOString(), date = at.slice(0,10)
        check = { id: r.id, band, at, plots: [] }
        windows.set(key, check)
        if (!days.has(date)) days.set(date, { version: 1, date, checks: [] })
        days.get(date)!.checks.push(check)
      }
      check.plots.push(plot)
      return plot
    })
    for (const {band, plots} of windows.values()) {
      const dz = (p: Record24) => Math.abs(p.elevationM! - heights[band])
      plots.sort((a,b) => dz(a) - dz(b) || (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || a.source.localeCompare(b.source) || a.site.localeCompare(b.site))
      const values = plots.map(p => p.measuredCm)
      const max = Math.max(...values)
      if (max - Math.min(...values) > Math.max(CLOSE_CM, max * 0.25) + 1e-9) {
        for (const plot of plots) plot.conflict = true
      }
    }
  }
  return { days, records }
}
