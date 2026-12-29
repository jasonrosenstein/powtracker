// One request per distinct operator report, shared by every viewer. Only public, reviewed
// sources: never crawl an arbitrary URL from the catalogue or run a resort's JavaScript.
import { readFile, rename, writeFile } from 'node:fs/promises'
import { operatorFeeds } from './lib/operator-feeds.ts'
import { collectAreas } from './lib/area-reports.ts'
import { reviewedPages } from './lib/reviewed-pages.ts'
import { readReviewed } from './lib/report-access.ts'
import type { Resort } from '../src/lib/types.ts'
import type { PublishedReport, ReportFile } from '../src/lib/reports.ts'
import { ltsReading, observatoryRain, seliRain, type Parsed } from './lib/report-parsers.ts'
import backfill from '../data/operator-backfill.json' with { type: 'json' }

const out = process.argv[3] ?? 'public/data/reports.json'
const resorts: Resort[] = JSON.parse(await readFile('public/data/resorts.json','utf8')).resorts
const catalogue = new Map(resorts.map(r=>[r.id,r]))
const now = new Date().toISOString()
const snapshot: ReportFile = {version:1, generated:now, resorts:{}}
// Last-good fallback applies only on transport/format errors. A valid empty report clears it.
let previous: ReportFile | undefined
for (const file of [process.argv[2], out].filter((x): x is string=>!!x)) {
  try {
    const saved:ReportFile = JSON.parse(await readFile(file,'utf8'))
    if (saved.version!==1 || !saved.resorts || typeof saved.resorts!=='object') continue
    previous ??= saved
    if (saved.areas) {previous.areas=saved.areas;break}
  } catch { /* first build */ }
}
const reviewed=new Set(reviewedPages.map(page=>new URL(page.url).origin))
async function get(url: string, encoding = 'utf-8') {
  if (reviewed.has(new URL(url).origin)) return readReviewed(url)
  const host = new URL(url).hostname.replace(/^www\./,'')
  const options = {signal: AbortSignal.timeout(20_000),headers:{'User-Agent':'MountainReportReader/1.0'},redirect:'manual' as const}
  let response = await fetch(url, options)
  for (let hop=0; hop<3 && [301,302,303,307,308].includes(response.status); hop++) {
    const location = response.headers.get('location')
    await response.body?.cancel()
    if (!location) throw Error('Missing redirect')
    const next = new URL(location,response.url)
    if (next.protocol!=='https:' || next.hostname.replace(/^www\./,'')!==host || next.port || next.username || next.password) throw Error('Unexpected redirect')
    response = await fetch(next,options)
  }
  if (!response.ok) throw Error(`HTTP ${response.status}`)
  const chunks: Uint8Array[] = []; let size = 0
  if (!response.body) throw Error('No response body')
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length; if (size > 5_000_000) throw Error('Oversize response'); chunks.push(chunk)
  }
  return new TextDecoder(encoding).decode(Buffer.concat(chunks))
}
const jobs: (()=>Promise<void>)[] = []
jobs.push(async()=>{
  try {
    snapshot.areas=await collectAreas(resorts,previous?.areas)
    console.log(`LiftRadar: ${Object.keys(snapshot.areas.resorts).length} same-day area snapshots, separate from operator reports`)
  } catch (error) { console.warn(`LiftRadar unavailable: ${(error as Error).message}`) }
})
let failures = 0, successful = 0
function add(ids: string[], report: PublishedReport) {
  for (const id of ids) {
    if (!catalogue.has(id)) throw Error(`Unknown mountain ${id}`)
    ;(snapshot.resorts[id] ??= []).push(report)
  }
}
function keep(ids: string[], source: string) {
  const dated = backfill as Record<string, PublishedReport[]>
  for (const id of ids) {
    const last = (previous?.resorts[id] ?? []).filter(report=>report.source===source)
    for (const report of last.length ? last : dated[id] ?? []) {
      const age = Date.parse(now)-Date.parse(report.checked)
      if (report.source===source && Array.isArray(report.readings) && age>=0 && age<7*86400e3) add([id],report)
    }
  }
}
function job(ids: string[], source: string, url: string, load: ()=>Promise<Parsed & {url?: string}>, kind: PublishedReport['kind']='operator') {
  for (const id of ids) if (!catalogue.has(id)) throw Error(`Unknown mountain ${id}`)
  jobs.push(async()=>{
    try { const report = await load(); if (report.readings.length) add(ids,{kind,source,url,checked:new Date().toISOString(),...report}); successful++ }
    catch (error) {
      failures++
      if (kind==='operator') for (const id of ids) (snapshot.failed ??= {})[id]=url
      console.warn(`${source} ${ids.join(',')}: ${(error as Error).message}`); keep(ids,source)
    } finally {
      if (kind==='operator') for (const id of ids) (snapshot.checked ??= {})[id]=new Date().toISOString()
    }
  })
}
for (const feed of operatorFeeds(get,previous?.resorts)) job(feed.ids,feed.source,feed.url,feed.load)
const seli='https://penteli.meteo.gr/stations/seli/seli.htm'
job(['10910feb'],'National Observatory of Athens · Seli ski center',seli,async()=>seliRain(await get(seli,'windows-1253')),'station')

for (const [id,slug,name,elevation] of [
  ['a06f4e81','parnassos1950','Parnassos, Kelaria',1950],
  ['e8a6ca6d','vasilitsa','Vasilitsa',1780],
  ['17084b85','kaimaktsalan','Kaimaktsalan Ski Center',2090],
] as const) {
  const url = `https://penteli.meteo.gr/stations/${slug}/`
  job([id], `National Observatory of Athens · ${name}`, url, async()=>observatoryRain(await get(url),name,elevation), 'station')
}

// LTS supplies measuring points, not operator-wide totals. Use only open CC0 observations
// near the mountain, label the distance, and keep the last snowfall date apart from report time.
const lts='https://tourism.api.opendatahub.com/v1/Weather/Measuringpoint'
const ltsSource='LTS · South Tyrol Open Data Hub'
const italian=resorts.filter(r=>r.cc==='IT')
jobs.push(async()=>{
  try {
    const data=JSON.parse(await get(lts+'?pagesize=150&fields=Id,Active,Shortname,GpsInfo,SnowHeight,newSnowHeight,LastSnowDate,LastUpdate,LicenseInfo'))
    if (!Array.isArray(data.Items) || !data.Items.length || data.TotalPages!==1) throw Error('Incomplete station directory')
    for (const point of data.Items) {
      const reading=ltsReading(point), pos=point.GpsInfo?.[0]; if (!reading || !pos || !/^[0-9A-F]{32}$/.test(point.Id)) continue
      const km=(r: Resort)=>Math.hypot((pos.Latitude-r.la)*111.2,(pos.Longitude-r.lo)*111.2*Math.cos(r.la*Math.PI/180))
      const r=italian.reduce((best,r)=>km(r)<km(best)?r:best,italian[0]), dist=km(r)
      if (!(dist<=3) || !Number.isFinite(pos.Altitude) || pos.Altitude<r.b-150 || pos.Altitude>r.t+150) continue
      reading.elevationM = pos.Altitude
      reading.place+=` · ${dist.toFixed(1)} km from mapped center`
      add([r.id],{kind:'station',source:ltsSource,url:`${lts}/${point.Id}`,checked:now,readings:[reading]})
    }
    successful++
  } catch(e) {failures++;console.warn(`${ltsSource}: ${(e as Error).message}`);keep(italian.map(r=>r.id),ltsSource)}
})
let next=0
await Promise.all(Array.from({length:4},async()=>{while(next<jobs.length) await jobs[next++]()}))
const entries=Object.entries(snapshot.resorts).sort(([a],[b])=>a.localeCompare(b))
if (!successful && !entries.length) throw Error('No successful requests or recent fallback; keeping existing snapshot')
snapshot.resorts=Object.fromEntries(entries)
snapshot.generated=new Date().toISOString()
await writeFile(out+'.tmp',JSON.stringify(snapshot)+'\n'); await rename(out+'.tmp',out)
console.log(`${entries.length}/${resorts.length} mountain entries: ${entries.filter(([,rs])=>rs.some(r=>r.kind==='operator')).length} with operator totals; ${entries.filter(([,rs])=>rs.some(r=>r.readings.some(o=>o.values.rainToday))).length} with a rain gauge. Requests: ${successful} succeeded, ${failures} failed.`)
