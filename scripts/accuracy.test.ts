import { describe, expect, it } from 'vitest'
import type { Resort } from '../src/lib/types.ts'
import type { SnowHistoryRecord } from '../src/lib/snow-history.ts'
import { scoreDay, summarize } from '../src/lib/accuracy.ts'
import { verification } from './lib/accuracy.ts'

const mountain = { id:'a', b:1000, t:2000 } as Resort
const now = Date.parse('2026-12-19T00:00:00Z')
const hour = (h: number) => new Date(now - 86400000 + h * 3600000).toISOString()
function plot(site: string, measuredCm: number, cm: number, h = 12, z = 1000): SnowHistoryRecord {
  return { site, source:'Station network', kind:'station', period:'24h', at:hour(h), start:hour(h-24), collectedAt:hour(h+1),
    distanceKm:3, elevationM:z, measuredCm, forecast:{cm, issuedAt:hour(h-25), elevationM:z} }
}
function report(archive: Record<string, SnowHistoryRecord[]>) {
  const catalog = Object.keys(archive).map(id => ({ ...mountain, id }))
  const { days, records } = verification(catalog, archive, now)
  return { records, checks: days.get('2026-12-18')?.checks ?? [] }
}

describe('storm report cards', () => {
  it('keeps forecasts with no snow and unforecast snow, uses absolute error and ratio of sums, not mean percent', () => {
    const { checks } = report({a:[plot('A',0,8)], b:[plot('B',5,0)], c:[plot('C',10,12.54)], d:[plot('D',0,0)]})
    const all = scoreDay(checks,false)
    expect(all.map(r => r.grade)).toEqual(['Too high','Too low','Close','Close'])
    const totals = summarize(all)
    expect(totals.count).toBe(4); expect(totals.measured).toBe(15)
    expect(totals.biasPercent).toBeCloseTo(100 * 5.54/15); expect(totals.mae).toBeCloseTo(15.54/4)
    expect(summarize(scoreDay(checks,true)).count).toBe(3)
    expect(summarize([all[0]]).biasPercent).toBeNull()
    expect(summarize([])).toMatchObject({count:0, mae:null, biasPercent:null})
  })
  it('withholds disagreeing stations even when the forecast exactly matches one; corrections can clear it', () => {
    const a = plot('A',5,5), b = plot('B',15,5), summit = plot('Summit',20,16,12,2000)
    const {records,checks} = report({a:[a,b,summit]})
    expect(records.a.map(r => !!r.conflict)).toEqual([true,true,false])
    expect(checks[0].plots).toHaveLength(2); expect(checks[1].band).toBe(2)
    expect(scoreDay([checks[0]],false)[0]).toMatchObject({grade:'Conflicting reports',error:null})
    expect(a.conflict).toBeUndefined()
    expect(report({a:[a,{...b,measuredCm:5}]}).records.a.some(r => r.conflict)).toBe(false)
    expect(report({a:[plot('A',30,40),plot('B',40,40)]}).records.a.some(r => r.conflict)).toBe(false)
  })
  it('selects closest height, then distance, and one window nearest noon irrespective of errors or source order', () => {
    const a = plot('A',12,10,11), b = plot('B',10,10,11), c = plot('C',10,10,13)
    b.elevationM=1020; b.distanceKm=1
    const {checks} = report({a:[c,b,a], b:[{...a, distanceKm:4, forecast:{...a.forecast!,cm:12}}]})
    for (const order of [checks,[...checks].reverse()]) {
      const rows = scoreDay(order,false)
      expect(rows[0]).toMatchObject({id:'a',error:-2,at:hour(11)})
      expect(rows[1]).toMatchObject({id:'b',grade:'Shared station',error:null})
      expect(summarize(rows).count).toBe(1)
    }
  })
  it('excludes wrong periods, unknown clocks, late forecasts, future reports and incomparable elevations', () => {
    const a = plot('A',7,10), f = a.forecast!
    const {checks} = report({a:[{...a,start:null},{...a,kind:'operator'},{...a,start:hour(-11)},{...a,period:'72h'},
      {...a,elevationM:1151},{...a,collectedAt:hour(26)},{...a,measuredCm:-1},{...a,at:hour(12).slice(0,-1)},
      {...a,distanceKm:10.1},{...a,distanceKm:undefined}],
      b:[{...a,forecast:{...f,issuedAt:hour(-11)}}],c:[{...a,forecast:{...f,elevationM:1500}}],d:[plot('D',7,9,11,1500)]})
    expect(checks.map(c=>c.id)).toEqual(['b','c','d'])
    expect(scoreDay(checks.filter(c=>!c.band),false).map(r=>r.grade)).toEqual(['No matching forecast','No matching forecast'])
    expect(checks[2].band).toBe(1)
  })
})
