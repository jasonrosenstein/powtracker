import { describe, expect, it } from 'vitest'
import { accumulate, CENTER, hourlyAt, region } from './storm.ts'
import { HOUR_MS, HRRR_DOMAIN, modelSourceUrl, modelTimeline, OM_DOMAIN } from './weather-layers.ts'
import type { ResortForecast } from './types.ts'

const variable = 'snowfall_water_equivalent'
const reference_time = '2026-12-28T18:00Z'
const now = Date.parse('2026-12-28T23:30Z')
const end = Date.parse('2026-12-29T00:00Z')
const valid_times = ['2026-12-28T23:00Z', '2026-12-29T00:00:00Z', '2026-12-29T01:00Z', '2026-12-29T04:00Z']

describe('storm hours', () => {
  it('pins the forecast issue across midnight and omits multi-hour accumulations', () => {
    const run = modelTimeline({ reference_time, valid_times }, now, HRRR_DOMAIN, variable)
    expect(run.steps.map(step => step.ms)).toEqual([end, end + HOUR_MS])
    expect(modelSourceUrl(variable, run, end, true)).toMatch(/ncep_hrrr_conus\/2026\/12\/28\/1800Z\/2026-12-29T0000.om\?variable=snowfall_water_equivalent&dark=true$/)
    expect(() => modelTimeline({ reference_time, valid_times }, now + 25 * HOUR_MS, OM_DOMAIN, variable)).toThrow('Stale')
  })
  it('never substitutes dry weather for an unknown hour or a missing frame', () => {
    const first = accumulate(end, Float32Array.of(0.5, NaN, 0))
    const next = accumulate(end + HOUR_MS, Float32Array.of(2, 1, 0), first)
    expect([...next.total]).toEqual([2.5, NaN, 0])
    expect([...next.hourly]).toEqual([2, 1, 0])
    expect(() => accumulate(end + 3 * HOUR_MS, next.hourly, first)).toThrow('Non-contiguous')
    const forecast = { startSec: end / 1000, hourlyCm: [[1, null, 0]] } as ResortForecast
    expect([0, 1, 2, 3, 4].map(hour => hourlyAt(forecast, 0, end + hour * HOUR_MS))).toEqual([null, 1, null, 0, null])
    expect(hourlyAt(undefined, 0, end)).toBeNull()
  })
  it('centers each regional mesh on the selected resort and excludes distant labels', () => {
    const point = { la: 39.1, lo: -120.2 }
    const area = region(point, OM_DOMAIN)
    expect(area.points[CENTER]).toEqual(point)
    expect(area.indexOf(point)).toBe(CENTER)
    expect(area.indexOf({ la: 45, lo: -80 })).toBe(-1)
  })
})
