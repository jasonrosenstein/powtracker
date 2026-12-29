import { describe, expect, it } from 'vitest'
import { accumulate, CENTER, coordinates, hourlyAt, IFS, peakIndex, region, SIDE, stormAmount, stormGrids } from './storm.ts'
import { surface } from './storm-surface.ts'
import { HOUR_MS, HRRR_DOMAIN, modelSourceUrl, modelTimeline, OM_DOMAIN } from './weather-layers.ts'
import type { ResortForecast } from './types.ts'

const variable = 'snowfall_water_equivalent'
const reference_time = '2026-12-28T18:00Z'
const now = Date.parse('2026-12-28T23:30Z')
const end = Date.parse('2026-12-29T00:00Z')
const valid_times = ['2026-12-28T23:00Z', '2026-12-29T00:00:00Z', '2026-12-29T01:00Z', '2026-12-29T04:00Z']

describe('storm hours', () => {
  it('resolves coordinates without a ski area and rejects malformed pins', () => {
    expect(coordinates('-43.6, 179.8')).toMatchObject({ la: -43.6, lo: 179.8 })
    for (const value of ['', null, 'ba4944ec', '91,180', '10,181', 'NaN,12', ',0', '0,', '1,2,3']) expect(coordinates(value)).toBeUndefined()
    expect(stormGrids(coordinates('-43.6,179.8')!)[0].domain).toBe(IFS)
    expect(stormGrids(coordinates('46.6,8')!)[0].phase).toBe(true)
    expect(stormGrids(coordinates('37,-119')!)[0].domain).toBe(HRRR_DOMAIN)
  })
  it('keeps labels on their own grid cells across the date line and around both poles', () => {
    for (const la of [-90, -43, 0, 89.8, 90]) {
      const area = region({ la, lo: 179.9 }, IFS)
      expect(area.points).toHaveLength(25921)
      expect(area.points.some(point => point.lo < -170)).toBe(true)
      for (const index of [0, CENTER, CENTER + 37, SIDE * SIDE - 1]) expect(area.indexOf(area.points[index])).toBe(index)
    }
  })
  it('distinguishes precipitation from snow water and integrates a fixed peak through dry hours', () => {
    expect(stormAmount('snow', 10, 1, true)).toBe(3)
    expect(stormAmount('snow', 10, 1, false)).toBe(6)
    expect(stormAmount('water', 10, NaN, false)).toBe(10)
    expect(stormAmount('snow', 10, NaN, false)).toBeNaN()
    const values = new Float32Array(SIDE * SIDE)
    values[CENTER] = 5
    const first = accumulate(end, values)
    const extra = new Float32Array(values.length)
    extra[0] = 8
    const second = accumulate(end + HOUR_MS, extra, first)
    expect(second.total[CENTER]).toBe(5)
    expect(peakIndex(second.total)).toBe(0)
    expect(first.total[0]).toBe(0)
  })
  it('renders real zeroes as terrain and leaves missing cells transparent', () => {
    const render = (value: number) => surface(new Float32Array(SIDE * SIDE).fill(value), null, CENTER, [0, 1], { angle: 0, tilt: 0, zoom: 1 }, 120, 90).pixels
    expect(render(0)[(50 * 120 + 60) * 4 + 3]).toBe(255)
    expect(render(NaN).some(Boolean)).toBe(false)
  })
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
