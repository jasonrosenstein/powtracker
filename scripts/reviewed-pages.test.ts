import { expect, it, vi } from 'vitest'
import { activeReports, openingSummary, type PublishedReport } from '../src/lib/reports.ts'
import { permits, readReviewed } from './lib/report-access.ts'
import { reviewedPages } from './lib/reviewed-pages.ts'
import { operatorFeeds } from './lib/operator-feeds.ts'
import { zoned } from './lib/report-parsers.ts'
import catalogue from '../public/data/resorts.json'
import backfill from '../data/operator-backfill.json'

const parse=(id:string,text:string)=>reviewedPages.find(page=>page.id===id)!.parse(text)

it('repairs only on-site pages matching the original parser and reuses the verified path',async()=>{
  const site='https://www.ninox.co.jp/'
  const moved=site+'snow-report/'
  const request=vi.fn(async(url:string)=>{
    if (url===site) return '<a href="https://other.org/conditions">Report</a><a href="/snow-report/">Conditions</a>'
    if (url===moved) return '<title>ニノックススノーパーク</title>積雪・気温 ［2026/12/29 12:26］ 積雪（平均） 25cm 昨晩からの降雪 10cm'
    throw Error('Unexpected URL')
  })
  const feed=operatorFeeds(request).find(item=>item.url===site)!
  const result=await feed.load()
  expect(result.url).toBe(moved)
  expect(request.mock.calls).toEqual([[site],[moved]])
  request.mockClear()
  const prior:PublishedReport={...result,kind:'operator',source:feed.source,checked:'2026-12-29T04:00:00Z',url:moved}
  const saved=operatorFeeds(request,{c682e7f3:[prior]}).find(item=>item.url===site)!
  await saved.load()
  expect(request.mock.calls).toEqual([[moved]])
  request.mockClear().mockRejectedValueOnce(Error('HTTP 429'))
  await expect(saved.load()).rejects.toThrow('HTTP 429')
  expect(request.mock.calls).toEqual([[moved]])
})

it('maps each report to distinct catalogue IDs',()=>{
  const ids=operatorFeeds(async()=>'').flatMap(feed=>feed.ids)
  expect(new Set(ids).size).toBe(ids.length)
  for(const id of ids) expect(catalogue.resorts.some(row=>row.id===id)).toBe(true)
})

it('keeps separate sites and measured zeroes, rejecting inconsistent amounts or ambiguous time',()=>{
  const table='Mountain Snowfall December 29, 2026 | 9:47 am 0 cm 0.00 in Overnight 0 cm 0.00 in Last 24 Hours 0 cm 0.00 in Last 48 Hours 23 cm 9.06 in Last 7 Days 82 cm 32.28 in Base 229 cm 90.16 in This Season'
  const text=`<title>Ski Louise</title>Upper ${table} Mid ${table.replace('82 cm 32.28','68 cm 26.77')}`
  const result=parse('a29f5a7e',text)
  expect(result.readings.map(row=>row.values.depth?.metric)).toEqual([82,68])
  expect(result.readings[0]).toMatchObject({at:'2026-12-29T15:47:00.000Z',values:{day:{metric:0,inches:0}}})
  const transition=text.replaceAll('December 29, 2026 | 9:47 am','November 1, 2026 | 1:30 am')
  expect(parse('a29f5a7e',transition).readings[0].at).toBe('2026-11-01T07:30:00.000Z')
  expect(parse('a29f5a7e',text.replaceAll('2026','2025')).readings[0].at).toBe('2025-12-29T16:47:00.000Z')
  expect(()=>parse('a29f5a7e',text.replace('32.28','40'))).toThrow('units')
  expect(zoned('2025-11-02T01:30','America/Edmonton')).toBeNull()
  expect(zoned('2026-03-08T02:20','America/Denver')).toBeNull()
})

it('requires a matching year-bearing date and never assigns the snow clock to lifts',()=>{
  const text='<title>Mountain Report</title> Snowfall 0” Overnight 0” 24 hours 6” 7 days 42” Base 91” Season Last Updated: Dec 29 5:26 AM MT Trails and Lifts Lifts Open 11 / 13 December 29, 2026'
  const result=parse('423504a1',text)
  expect(result.readings[0]).toMatchObject({at:'2026-12-29T12:26:00.000Z',values:{depth:{inches:42}}})
  expect(result.openings).toBeUndefined()
  expect(()=>parse('423504a1',text.replace('Dec 29','Dec 28'))).toThrow('Ambiguous')
})

it('keeps Kiroro snow and terrain on separate clocks and expires the latter locally',()=>{
  const text='<title>Kiroro Ski Resort</title> Lift and Trail Status 2026/12/29 12:32 2 /9 Lift Open 3 /24 Trail Open Snowfall(cm) 2026/12/29 08:17 240 Peak 145 Base Location Mountain Peak Mountain Base Weather Snow Snow Depth 240cm 145cm Snowfall in last 24 hours 30cm 22cm'
  const parsed=parse('dc149ee3',text)
  expect(parsed.readings.map(row=>row.values.day?.metric)).toEqual([30,22])
  expect(parsed.readings[0].at).toBe('2026-12-28T23:17:00.000Z')
  const checked='2026-12-29T03:40:00Z'
  const report:PublishedReport={kind:'operator',source:'Kiroro',url:'',checked,...parsed}
  expect(openingSummary([report],Date.parse(checked))).toContain('3/24 trails · 2/9 lifts')
  expect(openingSummary([report],Date.parse('2026-12-29T15:00:00Z'))).toBeNull()
  expect(()=>parse('dc149ee3',text.replace('240 Peak','230 Peak'))).toThrow('Conflicting')
  expect(parse('dc149ee3',text.replace('3 /24','25 /24')).openings).toBeUndefined()
})

it('does not infer 24-hour snow from an overnight report or from measured depth',()=>{
  const text='<title>ニノックススノーパーク</title>積雪・気温 ［2026/12/29 12:26］ 積雪（平均） 25cm 昨晩からの降雪 10cm'
  expect(parse('c682e7f3',text).readings[0].values).toEqual({depth:{metric:25},overnight:{metric:10}})
  expect(()=>parse('c682e7f3',text.replace('ニノックス',''))).toThrow('title')
  const page='<title>Zermatt Bergbahnen</title>Snow depth Last update: 29.12.2026 - 19:50 h Snow depth Sunnegga-Rothorn 0 cm Snow depth Matterhorn Glacier Paradise 0 cm Snow depth Zermatt 0 cm Stay up to date'
  expect(parse('fc76f378',page).readings).toEqual([])
  expect(parse('fc76f378',page.replace('0 cm','60 cm')).readings[0].values).toEqual({depth:{metric:60}})
})

it('matches the exact Austrian area on a shared page and requires explicit units',()=>{
  const section='29.12.2026 08:00 Uhr Lifte &amp; Pisten: 11/13 Pisten geöffnet 7/7 Bahnen geöffnet Schneehöhe Berg 80 cm Schneehöhe Tal 30 cm DigI Map'
  const text=`<title>Sillian Hochpustertal</title>Other area ${section.replace('80 cm','95 cm')} Skizentrum Hochpustertal-Sillian ${section}`
  const parsed=parse('87ac1b90',text)
  expect(parsed.readings[0]).toMatchObject({at:'2026-12-29T07:00:00.000Z',values:{depth:{metric:80}}})
  expect(parsed.openings?.trails).toEqual({open:11,total:13})
  expect(()=>parse('87ac1b90',text.replace('80 cm','80'))).toThrow()
})

it('keeps failed Whiteface readings available for history, not live map counts',()=>{
  const file={version:1 as const,generated:'2026-12-29T14:20:00Z',resorts:backfill as Record<string,PublishedReport[]>,failed:{d8b3d7d4:'unavailable'}}
  expect(activeReports(file,'d8b3d7d4')).toEqual([])
  expect(file.resorts.d8b3d7d4[0].readings[0].values.day?.inches).toBe(22)
})

it('does not follow redirects, crawl restrictions, or mistake a query ban for a site ban',async()=>{
  const rules='User-agent: *\nDisallow: /*?\nDisallow: /ski/*/account$'
  expect(permits(rules,'/ski/snow')).toBe(true)
  expect(permits(rules,'/ski/snow?lang=en')).toBe(false)
  expect(permits(rules,'/ski/winter/account')).toBe(false)
  expect(permits('User-agent: *\nDisallow: /*/','/ski/data')).toBe(false)
  expect(permits('User-agent: PowtrackerBot\nCrawl-delay: 1','/')).toBe(false)
  for(const response of [new Response('User-agent: *\nDisallow: /'),new Response(null,{status:403}),new Response(null,{status:302})]) {
    const request=vi.fn(async()=>response)
    await expect(readReviewed('https://example.org/report',request)).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  }
})
