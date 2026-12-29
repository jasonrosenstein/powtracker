import { describe, expect, it } from 'vitest'
import { dayStartIndex, nowIndex, parseHourly, showsDailyRain, snowAtLevel, summarise, timeAt, windowTotal, type OpenMeteoLocation } from './forecast.ts'
import { MODEL_IDS, PAST_DAYS } from './models.ts'
import { levelView, snapshotDays } from './live.ts'

const HOURS = (PAST_DAYS + 15) * 24

/** A location in UTC-7 whose series start at local midnight on 2026-11-13. */
function location(models: Record<string, { precip: (h: number) => number | null; temp: (h: number) => number | null }>): OpenMeteoLocation {
  const start = Date.UTC(2026, 10, 13)
  const time = Array.from({ length: HOURS }, (_, i) => new Date(start + i * 3_600_000).toISOString().slice(0, 16))
  const hourly: OpenMeteoLocation['hourly'] = { time }
  for (const [id, m] of Object.entries(models)) {
    hourly[`precipitation_${id}`] = time.map((_, i) => m.precip(i))
    hourly[`temperature_2m_${id}`] = time.map((_, i) => m.temp(i))
  }
  return { elevation: 2000, utc_offset_seconds: -7 * 3600, hourly }
}

// 09:30 local on 2026-11-16, three days after the series start.
const NOW = Date.UTC(2026, 10, 16, 16, 30)

describe('time indexing', () => {
  const h = parseHourly(location({ a: { precip: () => 0, temp: () => 0 } }), ['a'])
  it('maps an index to UTC through the location offset', () => {
    expect(new Date(timeAt(h, 0)).toISOString()).toBe('2026-11-13T07:00:00.000Z')
  })
  it('finds the last fully elapsed hour', () => {
    // 09:30 local: the 09:00 stamp (index 72 + 9) has elapsed, 10:00 has not.
    expect(nowIndex(h, NOW)).toBe(dayStartIndex(0) + 9)
  })
})

describe('windowTotal', () => {
  it('uses every model while it lasts and never steps down when one drops out', () => {
    // Model a snows 1 mm an hour throughout; model b snows 3 mm an hour but stops after 100 h.
    const h = parseHourly(
      location({
        a: { precip: () => 1, temp: () => -2 },
        b: { precip: (i) => (i < 100 ? 3 : null), temp: (i) => (i < 100 ? -2 : null) },
      }),
      ['a', 'b'],
    )
    const snow = snowAtLevel(h, 2000, ['a', 'b'])
    // At -2 C, 1 mm of water is 1 cm of snow. Hours 1..99 average 2 cm, later hours 1 cm.
    const t = windowTotal(snow, 0, 200)
    expect(t.mean).toBeCloseTo(99 * 2 + 101 * 1)
    expect(t.n).toBe(1)
    expect(t.byModel).toEqual([200, null])
    // The consensus is above the only full-window model: the range widens to hold it.
    expect(t.lo).toBe(200)
    expect(t.hi).toBeCloseTo(299)
  })
})

describe('summarise', () => {
  it('reports more snow at the summit than at the base in a marginal storm', () => {
    // +2.5 C at 2000 m: rain at a 1500 m base, snow at a 3000 m summit.
    const h = parseHourly(location({ a: { precip: () => 1, temp: () => 2.5 } }), ['a'])
    const f = summarise(h, 1500, 3000, NOW, ['a'])
    expect(f.w[0][0]).toBe(0)
    expect(f.w[2][0]!).toBeGreaterThan(50)
    expect(f.w[1][0]!).toBeLessThan(f.w[2][0]!)
    expect(f.d0).toBe('2026-11-16')
    expect(f.rain?.[0][0]).toBe(24)
    expect(f.rain?.[2][0]).toBe(0)
  })
  it('makes each window the sum of its hours and each day a full local day', () => {
    const h = parseHourly(location({ a: { precip: () => 1, temp: () => -2 } }), ['a'])
    const f = summarise(h, 2000, 2000, NOW, ['a'])
    expect(f.w[1]).toEqual([72, 168, 336])
    expect(f.hourlyCm?.[1]).toEqual(new Array(72).fill(1))
    expect(f.d[1]).toEqual(new Array(14).fill(24))
    expect(f.p[1]).toEqual([24, 72])
    expect(f.n).toEqual([1, 1, 1])
    expect(f.mm).toEqual([[72, 168, 336]])
  })
  it('keeps the first future hour at each elevation without inventing missing snow', () => {
    const start = nowIndex(parseHourly(location({})), NOW)
    const hourly = parseHourly(location({ a: { precip: index => index === start + 1 ? 10 : null, temp: () => 1 } }), ['a'])
    const result = summarise(hourly, 1500, 2500, NOW, ['a'])
    expect(result.hourlyCm?.map(series => series[0])).toEqual([0, 3, 10.21])
    expect(result.hourlyCm?.[2][1]).toBeNull()
  })
  it('leaves a window empty when no model reaches its end', () => {
    const h = parseHourly(location({ a: { precip: (i) => (i < 300 ? 1 : null), temp: (i) => (i < 300 ? -2 : null) } }), ['a'])
    const f = summarise(h, 2000, 2000, NOW, ['a'])
    expect(f.w[1][0]).toBe(72)
    expect(f.w[1][2]).toBeNull()
    expect(f.n).toEqual([1, 1, 0])
  })
  it('partitions each model before averaging, including the hour ending at midnight in the previous day', () => {
    const end = dayStartIndex(1)
    const h = parseHourly(location({
      [MODEL_IDS[0]]: { precip: i => i === end ? 12 : 0, temp: () => 1 },  // 6 mm of rain
      [MODEL_IDS[1]]: { precip: i => i === end ? 40 : 0, temp: () => -4 }, // none
    }))
    const live = { h, now: nowIndex(h, NOW), fetchedMs: NOW, hours: 336 }
    const f = summarise(h, 2000, 2000, NOW)
    const snapshot = snapshotDays(f.d0, f.d[1], f.rain?.[1])
    expect(levelView(live, 2000).days.map(d => d.rainMm)).toEqual(snapshot.map(d => d.rainMm))
    expect(snapshot.slice(0, 2).map(d => d.rainMm)).toEqual([3, 0])
    expect(snapshotDays(f.d0, f.d[1])[0].rainMm).toBeNull()
  })
  it('keeps the inclusive 0.05 inch cutoff consistent before and after packing daily totals', () => {
    const mm = [0, 1.2699, 1.27, 1.2701]
    const h = parseHourly(location({ a: { temp: () => 5, precip: i => i % 24 === 1 ? mm[Math.floor((i - dayStartIndex(0)) / 24)] ?? 0 : 0 } }), ['a'])
    const packed = summarise(h, 2000, 2000, NOW, ['a']).rain![1].slice(0, mm.length)
    expect(mm.map(showsDailyRain)).toEqual([false, false, true, true])
    expect(packed.map(showsDailyRain)).toEqual(mm.map(showsDailyRain))
  })
  it('does not call an incomplete model day dry, even with precipitation but no temperatures', () => {
    const h = parseHourly(location({ a: { precip: () => 0, temp: i => i <= dayStartIndex(1) ? 3 : null } }), ['a'])
    expect(summarise(h, 2000, 2000, NOW, ['a']).rain?.[1].slice(0, 2)).toEqual([0, null])
  })
  it('gives the temperature range at mid elevation', () => {
    const h = parseHourly(location({ a: { precip: () => 0, temp: (i) => (i % 2 ? -4 : -8) } }), ['a'])
    // Mid elevation 2400 m is 400 m above the 2000 m reference: 2.6 C colder.
    const f = summarise(h, 2000, 2800, NOW, ['a'])
    expect(f.t).toEqual([-10.6, -6.6])
  })
})
