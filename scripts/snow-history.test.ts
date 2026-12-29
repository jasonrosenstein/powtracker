import { expect, it } from 'vitest'
import { MODEL_IDS } from '../src/lib/models.ts'
import type { OpenMeteoLocation } from '../src/lib/forecast.ts'
import type { ObservationsFile, Resort } from '../src/lib/types.ts'
import type { ReportFile } from '../src/lib/reports.ts'
import type { SnowHistoryRecord } from '../src/lib/snow-history.ts'
import { advance, archiveReports, collect, emptyState, matchForecast, project, type ForecastRun } from './lib/snow-history.ts'
import { assertPublishable, cataloguePointer, decode, encode, pointer } from './lib/history-checkpoint.ts'

const H = 3600e3, D = 24 * H, zero = Date.parse('2026-12-01T00:00:00Z')
const at = (hours: number) => new Date(zero + hours * H).toISOString()
const mountain = {id: 'aa000000', b:1000, t:2000} as Resort
const id = mountain.id
it('preserves complete dated operator facts through corrections and forecast captures without summing',()=>{
  const report:ReportFile['resorts'][string][number]={kind:'operator',checked:at(2),url:'https://example.org',source:'Resort',readings:[
    {place:'Base',at:at(1),values:{depth:{metric:11}}},
    {place:'Mid',at:at(1),values:{day:{metric:3},threeDays:{metric:7},week:{metric:12}}},
    {place:'Top',at:null,values:{depth:{metric:10}}},
  ]}
  const first=archiveReports({},{[id]:[report]},zero+D)
  const correction={...report,checked:at(4),readings:[{place:'Base',at:at(1),values:{depth:{metric:12}}}]}
  const archive=archiveReports(first,{[id]:[correction,report]},zero+D)
  expect(archive[id]).toHaveLength(2)
  expect(archive[id][0].readings[0].values.depth?.metric).toBe(12)
  expect(archive[id][1].readings[0].values.week?.metric).toBe(12)
  const captured=advance({...emptyState(),operatorReports:archive},{},undefined,zero+D)
  expect(decode(encode(captured)).operatorReports).toEqual(archive)
  expect(archiveReports(archive,{},zero+366*D)).toEqual({})
})
const obs: ObservationsFile = { generated:at(48.5), sources:[], resorts: { [id]: [
  {k:'depth', v:41, at:at(48), st:'Plot', z:1490, km:2.2, src:'SLF observer'},
  {k:'change24', v:12, at:at(48), st:'Plot', z:1490, km:2.2, src:'SLF observer'},
  {k:'new24', v:0, at:at(48), st:'Plot', z:1490, km:2.2, src:'SLF observer'},
  {k:'new72', v:3.2, at:at(48), st:'Plot', z:1490, km:2.2, src:'SLF observer'},
] } }
const reports: ReportFile = {version:1, generated:at(48.5), resorts:{[id]:[{ kind:'operator', source:'Resort report',
  url:'https://example.org/report', checked:at(48.5), readings:[
    {place:'Top plot', at:at(48.25), values:{ day:{inches:2}, twoDays:{metric:42}, depth:{metric:60} }},
    {place:'Lower plot', at:at(48), values:{today:{metric:0}}},
    {place:'Date-free', at:null, values:{day:{metric:55}}},
    {place:'Zone-free', at:'2026-12-01T08:30:00', values:{day:{metric:55}}},
    {place:'Undated event', at:at(48), values:{recent:{metric:6}}},
    {place:'Depth only', at:at(48), values:{depth:{metric:54}, season:{metric:90}}},
    {place:'Future issue', at:at(70), values:{day:{metric:11}}},
    {place:'Blank 24h', at:at(48), values:{day:{}}},
  ]}]}}
const station = collect(obs, reports, zero + 50 * H)[id][0]
const example = (issued: number): ForecastRun => ({issuedAt:at(issued), generated:at(issued - 0.5),
  resorts: { [id]: {firstStartMs:zero + 24*H, heights:[1000,1500,2000], totals:[[12],[0],[42]]} }})

it('logs source clocks, zero and provenance, without mistaking snowpack, report time or a fallback for an accumulation window', () => {
  const rows = collect(obs, reports, zero + 50*H)[id]
  expect(rows).toHaveLength(4)
  expect(rows[0]).toMatchObject({at:at(48), start:at(24), period:'24h', elevationM:1490, distanceKm:2.2, measuredCm:0, site:'Plot', collectedAt:at(48.5)})
  expect(rows[1]).toMatchObject({start:at(-24), period:'72h', measuredCm:3.2})
  expect(rows[2]).toMatchObject({at:at(48.25), start:null, period:'24h', kind:'operator', elevationM:null, measuredCm:5.08})
  expect(rows[3]).toMatchObject({period:'report-day', start:null, measuredCm:0})
  expect(matchForecast(rows[2], [example(1)], id)).toBeUndefined()
})

it('archives exact rolling consensus independent of midnight, excludes retrospective hours, and requires all 24 hours', () => {
  const m = MODEL_IDS[0], time = Array.from({length:100}, (_,i) => at(i - 6).slice(0,16))
  const raw: OpenMeteoLocation = {elevation:1500, utc_offset_seconds: -6*3600, hourly:{time,
    [`precipitation_${m}`]: Array(100).fill(0), [`temperature_2m_${m}`]: Array(100).fill(0)}}
  const rain = raw.hourly[`precipitation_${m}`] as (number|null)[]
  rain[8] = 100 // Partly elapsed hour, ending 08:00 UTC, cannot contribute to the future 08:00→08:00 window.
  rain[32] = 10 // Last hour of target window, temperature 0C → 8 cm.
  rain[33] = null
  const p = project(raw, mountain, zero + 7.5*H)!
  expect(p.firstStartMs).toBe(zero + 8*H); expect(p.heights).toEqual([1000,1500,2000]); expect(p.totals[1][0]).toBe(8)
  expect(p.totals[1][1]).toBeNull(); expect(p.totals[1]).toHaveLength(48)
  expect(project({...raw,timezone:'America/Chicago'}, mountain, zero + 7.5*H)).not.toBeNull() // UTC−6 in December
  expect(project({...raw,timezone:'America/New_York'}, mountain, zero + 7.5*H)).toBeNull() // single offset doesn't describe these wall hours
  time[20] = time[19] // discontinuous local clock: no complete prospective 24h window left
  expect(project(raw, mountain, zero + 7.5*H)).toBeNull()
})

it('matches only exact station windows, comparable elevations and runs acquired before the start', () => {
  const early = example(12), later = example(18), tooLate = example(24.01)
  expect(matchForecast(station, [tooLate,later,early], id)).toEqual({issuedAt:at(18), elevationM:1500, cm:0})
  const misses: Partial<SnowHistoryRecord>[] = [{ elevationM:1651 }, {elevationM:null}, {kind:'operator'}, {period:'72h'}, {start:null},
    {start:at(24.5), at:at(48.5)}, {at:at(47)}, {start:at(22), at:at(46)}]
  for (const patch of misses) expect(matchForecast({...station, ...patch}, [early], id)).toBeUndefined()
  expect(matchForecast(station,[tooLate],id)).toBeUndefined()
  early.resorts[id].totals[1][0] = null
  expect(matchForecast(station,[early],id)).toBeUndefined()
})

it('retains unmatched and matched reports through outages, reuse, corrections and expiry', () => {
  const now = zero + 50*H, run = example(12), rows = collect(obs,reports,now)
  const pending = advance(emptyState(),{},run,zero+12*H)
  const saved = advance(pending,rows,undefined,now)
  const scored = (s: typeof saved) => s.records[id].find(r => r.start === at(24))!
  expect(scored(saved).forecast?.cm).toBe(0)
  const same = advance(saved,rows,{...run, issuedAt:at(49)},now)
  expect(same.queue).toHaveLength(1); expect(same.records).toEqual(saved.records)
  const corrected = advance(same,{[id]:[{...station, measuredCm:0.4, collectedAt:at(66)}]},undefined,now+9*D)
  expect(corrected.queue).toEqual([]); expect(scored(corrected)).toMatchObject({measuredCm:0.4, forecast:{issuedAt:at(12),cm:0}})
  expect(advance(corrected,rows,undefined,now+10*D).records).toEqual(corrected.records)
  expect(advance(corrected,{},undefined,now+366*D).records).toEqual({})
})

it('does not count a dated snowfall event again just because the source updated its depth', () => {
  const report = structuredClone(reports), r = report.resorts[id][0]
  r.kind = 'station'; r.readings = [{place:'Station',at:at(48),snowDate:'2026-12-01', values:{recent:{metric:2},depth:{metric:12}}}]
  const emptyObs = {...obs,resorts:{}}
  const one = advance(emptyState(),collect(emptyObs,report,zero+50*H),undefined,zero+50*H)
  r.readings[0].at = at(60); r.checked = at(61)
  const two = advance(one,collect(emptyObs,report,zero+62*H),undefined,zero+62*H)
  expect(two.records[id]).toHaveLength(1); expect(two.records[id][0]).toMatchObject({start:null,snowDate:'2026-12-01',forecast:undefined})
})

it('fails closed on missing, malformed, corrupted or superseded archive state', () => {
  const bytes = encode(emptyState()), p = pointer(bytes)
  expect(cataloguePointer(Buffer.from(JSON.stringify({resorts:[mountain],historyCheckpoint:p})))).toEqual(p)
  expect(decode(bytes,p)).toEqual(emptyState())
  expect(()=>cataloguePointer(Buffer.from('{"resorts":[]}'))).toThrow()
  expect(()=>cataloguePointer(Buffer.from('Not Found'))).toThrow()
  expect(()=>decode(bytes.subarray(0,-1),p)).toThrow(/checksum/)
  const damaged = Buffer.from(bytes); damaged[damaged.length-1] ^= 1
  expect(()=>decode(damaged,p)).toThrow(/checksum/)
  expect(()=>assertPublishable(p,'legacy','some-new-hash')).toThrow(/newer/)
  expect(()=>assertPublishable(p,'legacy',p.sha256)).not.toThrow() // retry the identical published artifact
  expect(()=>assertPublishable(p,p.sha256,'some-new-hash')).not.toThrow()
})
