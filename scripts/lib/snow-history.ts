import { parseHourly, snowAtLevel, timeAt, type OpenMeteoLocation } from '../../src/lib/forecast.ts'
import { r1, windowSum } from '../../src/lib/snow.ts'
import type { PublishedReport, ReportFile, ReportMetric } from '../../src/lib/reports.ts'
import type { SnowHistoryRecord, SnowPeriod } from '../../src/lib/snow-history.ts'
import type { ObservationsFile, Resort } from '../../src/lib/types.ts'
import type { SnowOutlook } from '../../src/lib/outlook-history.ts'

const HOUR = 3600e3, DAY = 24 * HOUR
export const HISTORY_DAYS = 365, QUEUE_DAYS = 7
const START_HOURS = 48, MAX_HEIGHT_DIFFERENCE = 150
const iso = (ms: number) => new Date(ms).toISOString()
const validNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const cm = (v: unknown): v is number => validNumber(v) && v >= 0
// A bare local clock or date is not a measurement instant.
const instant = (s: unknown) => typeof s === 'string' && /T.*(?:Z|[+-]\d\d:?\d\d)$/i.test(s) ? Date.parse(s) : NaN

/** Precomputed rolling 24h totals (not calendar days), one for each of 48 upcoming hour boundaries. */
export interface Projection { firstStartMs: number; heights: number[]; totals: (number | null)[][] }
export interface ForecastRun { generated: string; issuedAt: string; resorts: Record<string, Projection> }
export interface SnowState { version: 1; records: Record<string, SnowHistoryRecord[]>; queue: ForecastRun[]; outlooks?: Record<string, SnowOutlook[]>; operatorReports?: Record<string, PublishedReport[]> }
export function emptyState(): SnowState { return { version: 1, records: {}, queue: [] } }

// Open-Meteo supplies one UTC offset for the response. Be conservative if a slice crosses
// a clock change: do not assign its wall-clock labels to instants using the wrong offset.
const clocks = new Map<string, Intl.DateTimeFormat | null>()
function localHour(ms: number, zone: string) {
  if (!clocks.has(zone)) {
    try { clocks.set(zone, new Intl.DateTimeFormat('sv-SE', {timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})) }
    catch { clocks.set(zone, null) }
  }
  return clocks.get(zone)?.format(ms).replace(' ','T')
}
export function project(loc: OpenMeteoLocation & { timezone?: string }, resort: Resort, issuedMs: number): Projection | null {
  const h = parseHourly(loc), origin = timeAt(h, 0)
  const first = Math.ceil((issuedMs - origin) / HOUR), firstStartMs = timeAt(h, first)
  if (!validNumber(firstStartMs) || first < 0 || !validNumber(h.zRef)) return null
  const heights = [resort.b, (resort.b + resort.t) / 2, resort.t]
  // Stop at a discontinuity rather than silently comparing a shifted local hour across DST.
  const last = Math.min(first + START_HOURS - 1 + 24, h.time.length - 1)
  let count = 0
  for (let i = first; i <= last; i++) {
    const ms = timeAt(h, i)
    if (Date.parse(h.time[i] + 'Z') - h.utcOffsetSeconds * 1000 !== ms || (loc.timezone && localHour(ms, loc.timezone) !== h.time[i])) break
    count++
  }
  const slots = count - 24
  if (slots <= 0) return null
  const totals = heights.map(z => {
    const { mean } = snowAtLevel(h, z)
    // End-stamped precipitation: exclude the value at start, include the value at end.
    return Array.from({length: slots}, (_, i) => r1(windowSum(mean, first + i + 1, 24, 1)))
  })
  return totals.some(row => row.some(cm)) ? { firstStartMs, heights, totals } : null
}

const sourceUrl: Record<string, string> = {
  'NOAA station report': 'https://www.nohrsc.noaa.gov/nsa/discussions_text/National/snowfall/',
  'SLF observer': 'https://measurement-api.slf.ch/public/api/study-plot/measurements',
  'JMA AMeDAS': 'https://www.jma.go.jp/bosai/amedas/',
}
const priorities: [ReportMetric, SnowPeriod][] = [['day','24h'], ['today','report-day'], ['overnight','overnight'], ['halfDay','12h'], ['closed','since-close'], ['twoDays','48h'], ['threeDays','72h'], ['week','7d'], ['storm','storm'], ['recent','unstated']]

export function collect(obs: ObservationsFile, reports: ReportFile, now: number): Record<string, SnowHistoryRecord[]> {
  const result: Record<string, SnowHistoryRecord[]> = {}
  function usable(at: number, checked: number) {
    return at >= now - HISTORY_DAYS * DAY && at <= checked && checked <= now
  }
  for (const [id, rows] of Object.entries(obs.resorts)) for (const o of [...rows, ...obs.other24?.[id] ?? []]) {
    const hours = o.k === 'new24' ? 24 : o.k === 'new72' ? 72 : null
    const at = instant(o.at), checked = instant(obs.generated)
    if (!hours || !usable(at, checked) || !cm(o.v) || !validNumber(o.z) || !cm(o.km) || !o.src || !o.st) continue
    ;(result[id] ??= []).push({ at: iso(at), start: iso(at - hours * HOUR), period: hours === 24 ? '24h' : '72h', kind: 'station',
      site: o.st, source: o.src, url: sourceUrl[o.src], elevationM: o.z, distanceKm: o.km, measuredCm: o.v, collectedAt: iso(checked) })
  }
  for (const [id, list] of Object.entries(reports.resorts)) for (const report of list) for (const r of report.readings) {
    const at = instant(r.at), checked = instant(report.checked)
    if (!usable(at, checked) || !r.place || !report.source || r.conflict) continue
    for (const [metric, period] of priorities) {
      const a = r.values[metric]
      if (!a) continue
      const value = cm(a.metric) ? a.metric : cm(a.inches) ? Number((a.inches * 2.54).toFixed(4)) : null
      if (value === null) continue
      // An LTS snowfall event has its own date; its station depth may be updated for days afterward.
      if (period === 'unstated' && (!r.snowDate || !/^\d{4}-\d\d-\d\d$/.test(r.snowDate) || Date.parse(r.snowDate) < now - HISTORY_DAYS * DAY)) continue
      const labelledM = r.place.match(/· ([\d,]+) m$/)?.[1].replaceAll(',', '')
      ;(result[id] ??= []).push({ at: iso(at), start: null, period, kind: report.kind, site: r.place, source: report.source,
        url: report.url, elevationM: validNumber(r.elevationM) ? r.elevationM : labelledM ? +labelledM : null,
        measuredCm: value, collectedAt: iso(checked), ...(period === 'unstated' ? { snowDate: r.snowDate } : {}) })
      break // Prefer an explicit 24h figure; never add overlapping periods from the same report.
    }
  }
  return result
}

export function matchForecast(row: SnowHistoryRecord, queue: ForecastRun[], id: string): SnowHistoryRecord['forecast'] {
  if (row.kind !== 'station' || row.period !== '24h' || !row.start || row.elevationM == null) return
  const start = instant(row.start), end = instant(row.at)
  if (end - start !== DAY) return
  // Queue is newest issue first: do not select based on how close the result was to the reading.
  for (const run of queue) {
    if (!(instant(run.issuedAt) <= start)) continue
    const p = run.resorts[id]
    if (!p) continue
    const i = (start - p.firstStartMs) / HOUR
    if (!Number.isInteger(i) || i < 0) continue // No interpolation or rounding of an observer's clock.
    const z = row.elevationM
    const level = p.heights.reduce((a, _, b) => Math.abs(p.heights[a] - z) <= Math.abs(p.heights[b] - z) ? a : b, 0)
    if (Math.abs(p.heights[level] - z) > MAX_HEIGHT_DIFFERENCE) continue
    const predicted = p.totals[level][i]
    if (cm(predicted)) return { issuedAt: run.issuedAt, elevationM: p.heights[level], cm: predicted }
  }
}

export function archiveReports(previous: Record<string,PublishedReport[]>, incoming: Record<string,PublishedReport[]>, now: number) {
  const archive: Record<string,PublishedReport[]> = {}
  for (const id of new Set([...Object.keys(previous),...Object.keys(incoming)])) {
    const saved = new Map<string,PublishedReport>()
    for (const report of [...previous[id] ?? [],...incoming[id] ?? []]) {
      const checked = instant(report.checked)
      if (report.kind!=='operator' || !(checked<=now)) continue
      for (const reading of report.readings) {
        const at = instant(reading.at)
        if (!(at>=now-HISTORY_DAYS*DAY && at<=checked) || !reading.place || !Object.keys(reading.values).length) continue
        const key = JSON.stringify([report.source,reading.place,reading.level,at])
        const old = saved.get(key)
        if (!old || instant(old.checked)<checked) saved.set(key,{...report,readings:[reading]})
      }
    }
    if (saved.size) archive[id]=[...saved.values()].sort((left,right)=>instant(right.readings[0].at)-instant(left.readings[0].at))
  }
  return archive
}

export function advance(state: SnowState, incoming: Record<string, SnowHistoryRecord[]>, fresh: ForecastRun | undefined, now: number): SnowState {
  const cutoff = now - HISTORY_DAYS * DAY
  const queue = state.queue.filter(r => instant(r.issuedAt) >= now - QUEUE_DAYS * DAY && instant(r.issuedAt) <= now)
  if (fresh && !queue.some(r => r.generated === fresh.generated)) queue.push(fresh)
  queue.sort((a,b) => b.issuedAt.localeCompare(a.issuedAt)); queue.splice(32)
  const records: Record<string, SnowHistoryRecord[]> = {}
  for (const id of new Set([...Object.keys(state.records), ...Object.keys(incoming)])) {
    const kept = new Map<string, SnowHistoryRecord>()
    for (const row of [...state.records[id] ?? [], ...incoming[id] ?? []]) {
      if (instant(row.at) < cutoff || (row.snowDate && Date.parse(row.snowDate) < cutoff)) continue
      // Same-named station plots at different heights/distances can both be real readings.
      const key = JSON.stringify([row.kind, row.source, row.kind==='operator' ? '' : row.url ?? '', row.site, row.start ? row.elevationM : null,
        row.start ? row.distanceKm : null, row.period, row.snowDate ?? row.at])
      const old = kept.get(key)
      if (old && instant(old.collectedAt) >= instant(row.collectedAt)) continue
      // Corrections can update the measured amount, never manufacture a fresh issue after the event.
      // Once a projection has been assigned, keep it after the pending queue expires.
      const forecast = old?.elevationM === row.elevationM ? old?.forecast ?? row.forecast : row.forecast
      kept.set(key, { ...row, forecast: forecast ?? matchForecast(row, queue, id) })
    }
    if (kept.size) records[id] = [...kept.values()].sort((a,b) => b.at.localeCompare(a.at) || a.site.localeCompare(b.site) || a.period.localeCompare(b.period))
  }
  return { version: 1, records, queue, outlooks: state.outlooks, operatorReports:state.operatorReports }
}
