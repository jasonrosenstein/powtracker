import { describe, expect, it } from 'vitest'
import { updateOutlooks } from './lib/outlook-history.ts'
import type { SnowHistoryRecord } from '../src/lib/snow-history.ts'
import type { ForecastFile, Resort } from '../src/lib/types.ts'

const hour = 3600e3, day = 24 * hour
// Deliberate half-hour UTC boundary. Midnight in the viewer's timezone is irrelevant.
const start = Date.parse('2026-12-01T08:30:00Z'), iso = (ms: number) => new Date(ms).toISOString()
const resort = { id: 'r', b: 1500, t: 2500 } as Resort
function snapshot(offset = 0): ForecastFile {
  return { generated: iso(start + offset + hour / 3), windowsH: [72, 168, 336], days: 14, models: [], resorts: { r: { startSec: (start + offset) / 1000, w: [[1, 2, 3], [10, 20, 30], [20, null, 80]], lo: [], hi: [], n: [], d: [], p: [], mm: [], t: [null,null], d0: '2026-12-01' } } }
}
const obs = (i: number, patch: Partial<SnowHistoryRecord> = {}): SnowHistoryRecord => ({
  period: '24h', kind: 'station', at: iso(start + (i + 1) * day), start: iso(start + i * day), site: 'Snow board',
  elevationM: 2020, source: 'Station network', measuredCm: i === 0 ? 0 : 3, collectedAt: iso(start + (i + 1) * day), ...patch,
})
const first = () => updateOutlooks({}, snapshot(), [resort], {}, start + hour / 2)
function checkRows(rows: SnowHistoryRecord[], days = 16) { return updateOutlooks(first(), snapshot(), [resort], { r: rows }, start + days * day).r[0] }

describe('published forecast track record', () => {
  it('freezes the first observed forecast of the UTC issue date, levels, and first-save time', () => {
    const runs = first(), later = snapshot(6 * hour); later.resorts.r.w[1][1] = 75
    const next = updateOutlooks(runs, later, [resort], {}, start + 7 * hour)
    expect(next.r).toHaveLength(1); expect(next.r[0]).toMatchObject({ cm: [[1,2,3],[10,20,30],[20,null,80]], issuedAt: snapshot().generated, savedAt: iso(start + hour / 2) })
    expect(updateOutlooks(next, snapshot(24 * hour), [resort], {}, start + 25 * hour).r).toHaveLength(2)
    expect(updateOutlooks(runs, snapshot(), [resort], {}, start + 46 * day).r).toEqual([])
  })
  it('scores exact completed 3/7/14-day windows using a single board; real zero counts', () => {
    const rows = Array.from({ length: 14 }, (_, i) => obs(i)), run = checkRows(rows)
    expect(run.checks?.[1].map(c => c?.cm)).toEqual([6, 18, 39]); expect(run.checks?.[0]).toEqual([null, null, null]); expect(run.checks?.[2]).toEqual([null, null, null])
    expect(checkRows(rows, 3).checks?.[1].map(c => c?.cm)).toEqual([6, undefined, undefined])
    expect(checkRows([...rows, obs(0)]).checks?.[1][0]?.cm).toBe(6)
  })
  it('does not stitch gaps, overlaps, off-hour reports, forecasts or site changes into a measurement', () => {
    for (const invalid of [undefined, obs(1, { start: iso(start + day + hour) }), obs(1, { site: 'Other board' }), obs(1, { elevationM: 2030 }), obs(1, { kind: 'operator' }), obs(1, { period: 'report-day' })]) {
      expect(checkRows([obs(0), ...(invalid ? [invalid] : []), obs(2)]).checks).toBeUndefined()
    }
    expect(checkRows([obs(0), obs(1), obs(2), obs(1, { measuredCm: 90 })]).checks).toBeUndefined()
  })
  it('never scores late or reconstructed forecasts, unknown window bounds, or a missing published total', () => {
    const rows = { r: Array.from({ length: 14 }, (_, i) => obs(i)) }
    const late = updateOutlooks({}, snapshot(), [resort], {}, start + 5 * hour)
    expect(updateOutlooks(late, snapshot(), [resort], rows, start + 15 * day).r[0].checks).toBeUndefined()
    const unknown = snapshot(); delete unknown.resorts.r.startSec
    expect(updateOutlooks({}, unknown, [resort], {}, start + hour / 2).r[0].startSec).toBeUndefined()
    expect(updateOutlooks({}, snapshot(), [resort], rows, start + 4 * day).r).toHaveLength(0)
    const noForecast = snapshot(); noForecast.resorts.r.w[1][1] = null
    const saved = updateOutlooks({}, noForecast, [resort], {}, start + hour / 2)
    expect(updateOutlooks(saved, snapshot(), [resort], rows, start + 15 * day).r[0].checks?.[1][1]).toBeNull()
  })
})
