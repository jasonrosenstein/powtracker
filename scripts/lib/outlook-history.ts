import { OUTLOOK_DAYS, type OutlookMeasurement, type SnowOutlook } from '../../src/lib/outlook-history.ts'
import type { SnowHistoryRecord } from '../../src/lib/snow-history.ts'
import type { ForecastFile, Resort } from '../../src/lib/types.ts'

const HOUR = 3_600_000, DAY = 24 * HOUR
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

function stationDays(rows: SnowHistoryRecord[]) {
  const stations = new Map<string, { site: string; source: string; elevationM: number; days: Map<number, number | null> }>()
  for (const r of rows) {
    if (r.conflict || r.period !== '24h' || r.kind !== 'station' || !r.start || !finite(r.elevationM) || !finite(r.measuredCm) || r.measuredCm < 0) continue
    const start = Date.parse(r.start)
    if (Date.parse(r.at) - start !== DAY) continue
    const key = JSON.stringify([r.site, r.source, r.elevationM, r.distanceKm])
    let s = stations.get(key)
    if (!s) stations.set(key, s = { site: r.site, source: r.source, elevationM: r.elevationM, days: new Map() })
    // Conflicting values for the same station and period aren't an eligible measurement.
    s.days.set(start, s.days.has(start) && s.days.get(start) !== r.measuredCm ? null : r.measuredCm)
  }
  return [...stations.values()].sort((a, b) => a.site.localeCompare(b.site) || a.source.localeCompare(b.source))
}

function score(run: SnowOutlook, stations: ReturnType<typeof stationDays>, now: number): SnowOutlook {
  const start = (run.startSec ?? NaN) * 1000
  // Published totals start at the beginning of the issue hour. If we first saw the
  // run later than that hour, show its forecast but don't count it as prospective.
  if (!finite(start) || Date.parse(run.savedAt) >= start + HOUR) return run
  const checks = run.elevationM.map((z, li) => OUTLOOK_DAYS.map((length, wi): OutlookMeasurement | null => {
    if (run.cm[li][wi] == null || start + length * DAY > now) return null
    let best: OutlookMeasurement | null = null
    for (const station of stations) {
      const dz = Math.abs(station.elevationM - z)
      if (dz > 150 || (best && dz >= Math.abs(best.elevationM - z))) continue
      let sum = 0
      for (let d = 0; d < length; d++) {
        const v = station.days.get(start + d * DAY)
        if (v == null) break
        sum += v
        if (d === length - 1) best = { site: station.site, source: station.source, elevationM: station.elevationM, cm: Math.round(sum * 100) / 100 }
      }
    }
    return best
  }))
  return { ...run, checks: checks.some(row => row.some(Boolean)) ? checks : undefined }
}

/** One original rankings snapshot per UTC issue date, retained for 45 days. Never replace a saved call with a newer one for the same day. */
export function updateOutlooks(previous: Record<string, SnowOutlook[]>, forecast: ForecastFile, catalog: Resort[], records: Record<string, SnowHistoryRecord[]>, nowMs: number): Record<string, SnowOutlook[]> {
  const issued = Date.parse(forecast.generated), savedAt = new Date(nowMs).toISOString()
  const fresh = issued <= nowMs && issued >= nowMs - DAY && forecast.windowsH.join(',') === '72,168,336'
  const out: Record<string, SnowOutlook[]> = {}
  for (const r of catalog) {
    const runs = (previous[r.id] ?? []).filter(run => Date.parse(run.issuedAt) >= nowMs - 45 * DAY)
    const f = forecast.resorts[r.id]
    if (fresh && f && !runs.some(run => run.issuedAt.slice(0, 10) === forecast.generated.slice(0, 10))) {
      const cm = [0, 1, 2].map(i => OUTLOOK_DAYS.map((_, j) => { const v = f.w[i]?.[j]; return finite(v) && v >= 0 ? v : null }))
      const startSec = f.startSec
      if (cm.some(row => row.some(v => v != null))) runs.push({ issuedAt: forecast.generated, savedAt,
        startSec: finite(startSec) && issued >= startSec * 1000 && issued < startSec * 1000 + HOUR ? startSec : undefined,
        elevationM: [r.b, (r.b + r.t) / 2, r.t], cm })
    }
    const stations = stationDays(records[r.id] ?? [])
    out[r.id] = runs.map(run => score(run, stations, nowMs)).sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
  }
  return out
}
