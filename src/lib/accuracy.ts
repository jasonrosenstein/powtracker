import type { SnowHistoryRecord } from './snow-history.ts'

export const BANDS = ['Base', 'Mid', 'Summit'] as const
export const CLOSE_CM = 2.54
export interface AccuracyIndex { version: 1; generated: string; days: { date: string; matched: number }[] }
export interface Check {
  id: string
  band: number
  at: string
  // Closest elevation first, irrespective of error. Only exact windows appear here.
  plots: SnowHistoryRecord[]
}
export interface AccuracyDay { version: 1; date: string; checks: Check[] }
export const grades = ['Close', 'Too high', 'Too low'] as const
export type Grade = (typeof grades)[number]
export type Result = Check & { grade: Grade | 'Conflicting reports' | 'No matching forecast' | 'Shared station'; error: number | null }
const noonDistance = (c: Check) => Math.abs(Date.parse(c.at) % 86400000 - 43200000)
const distance = (c: Check) => c.plots[0].distanceKm ?? Infinity

/** Input is one UTC end date, one elevation band, already scoped to a region/optional end time.
 * Resolve repeated windows and shared plots before filtering for snow or looking at forecast errors. */
export function scoreDay(checks: Check[], snowOnly: boolean): Result[] {
  const windows = new Map<string, Check>()
  for (const c of checks) {
    const old = windows.get(c.id)
    if (!old || noonDistance(c) < noonDistance(old) || (noonDistance(c) === noonDistance(old) && c.at < old.at)) windows.set(c.id, c)
  }
  const used = new Set<string>()
  const results: Result[] = []
  for (const c of [...windows.values()].sort((a,b) => distance(a) - distance(b) || a.id.localeCompare(b.id))) {
    const p = c.plots[0], f = p.forecast
    const station = JSON.stringify([p.source, p.site, p.elevationM])
    let grade: Result['grade'], error: number | null = null
    if (p.conflict) grade = 'Conflicting reports'
    else if (!f) grade = 'No matching forecast'
    else if (used.has(station)) grade = 'Shared station'
    else {
      used.add(station)
      error = f.cm - p.measuredCm
      grade = Math.abs(error) <= CLOSE_CM + 1e-9 ? 'Close' : error > 0 ? 'Too high' : 'Too low'
    }
    if (snowOnly && !c.plots.some(r => Math.max(r.forecast?.cm ?? 0, r.measuredCm) >= CLOSE_CM)) continue
    results.push({ ...c, grade, error })
  }
  return results.sort((a,b) => (Math.abs(b.error ?? 0) - Math.abs(a.error ?? 0)) || a.id.localeCompare(b.id))
}

export function summarize(results: Result[]) {
  let forecast = 0, measured = 0, abs = 0, count = 0
  for (const r of results) {
    if (r.error == null) continue
    count++
    forecast += r.plots[0].forecast!.cm
    measured += r.plots[0].measuredCm
    abs += Math.abs(r.error)
  }
  return { count, forecast, measured, mae: count ? abs / count : null,
    biasPercent: measured > 0 ? (forecast - measured) / measured * 100 : null }
}
