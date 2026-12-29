import { instant } from '../../src/lib/daily-runs.ts'
import { sameDayArea, type AreaReport } from '../../src/lib/area-reports.ts'
import type { AreaIndex } from '../../src/lib/reports.ts'
import type { Resort } from '../../src/lib/types.ts'
import { readReviewed } from './report-access.ts'

type Mountain = Pick<Resort,'id'|'cc'|'n'|'la'|'lo'>
const zones = new Map(Object.entries({
  AD:'Andorra', AT:'Vienna', BA:'Sarajevo', BG:'Sofia', CH:'Zurich', CZ:'Prague', DE:'Berlin',
  ES:'Madrid', FI:'Helsinki', FR:'Paris', GB:'London', GR:'Athens', IT:'Rome', LI:'Vaduz',
  PL:'Warsaw', RO:'Bucharest', RS:'Belgrade', SE:'Stockholm', SI:'Ljubljana', SK:'Bratislava',
}))
const normalize = (name:string) => name.normalize('NFKD').toLowerCase().replaceAll('ß','ss').replace(/[^\p{L}\p{N}]/gu,'')
const object = (value:unknown):value is Record<string,unknown> => !!value && typeof value==='object' && !Array.isArray(value)
const integer = (value:unknown):value is number => typeof value==='number' && Number.isSafeInteger(value) && value>=0
const depth = (value:unknown) => integer(value) && value<=2000 ? value : undefined
function fraction(value:unknown) {
  if (!object(value)) return
  const {open,total}=value
  if (integer(open) && integer(total) && total>0 && open<=total) return {open,total}
}

function creditLinks(details:unknown) {
  if (!object(details) || !Array.isArray(details.conditions) || !details.conditions.length) return
  const links = new Set<string>()
  for (const item of details.conditions) {
    if (!object(item) || typeof item.url!=='string' || !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/[^?#\s]*)?$/i.test(item.url)) return
    const url=URL.parse(item.url)
    if (!url || /(^|\.)fnugg\.no$/.test(url.hostname)) return
    links.add(url.href)
  }
  return [...links]
}

export function matchAreas(input:unknown, catalogue:Mountain[], now:number):AreaIndex {
  if (!object(input) || !Array.isArray(input.resorts) || !input.resorts.length || !(instant(input.generated_at)<=now)) throw Error('Invalid LiftRadar index')
  const generated=instant(input.generated_at), checked=new Date(now).toISOString()
  const names=new Map<string,Mountain[]>()
  for (const resort of catalogue) {
    const key=`${resort.cc}:${normalize(resort.n)}`
    const group=names.get(key)??[]
    group.push(resort)
    names.set(key,group)
  }
  const rows=input.resorts.filter(object)
  const keys=Map.groupBy(rows,row=>`${row.country}/${row.id}`)
  const candidates=new Map<string,AreaReport>()
  const seen=new Set<string>()
  for (const row of rows) {
    const {country,id,name,location,status,checked_at}=row
    if (typeof country!=='string' || !/^[a-z]{2}$/.test(country) || typeof id!=='string' || !/^[a-z0-9_-]+$/.test(id) || typeof name!=='string') continue
    const city=zones.get(country.toUpperCase())
    if (!city || !object(location) || !normalize(name)) continue
    const {lat,lon}=location
    if (typeof lat!=='number' || typeof lon!=='number' || !(Math.abs(lat)<=90 && Math.abs(lon)<=180)) continue
    const group=names.get(`${country.toUpperCase()}:${normalize(name)}`)??[]
    const near=group.filter(resort=>Math.hypot((lat-resort.la)*111.2,(lon-resort.lo)*111.2*Math.cos(resort.la*Math.PI/180))<=6)
    if (near.length!==1) continue
    const mountain=near[0].id
    if (seen.has(mountain)) { candidates.delete(mountain); continue }
    seen.add(mountain)
    if (keys.get(`${country}/${id}`)?.length!==1 || typeof checked_at!=='string' || !(instant(checked_at)<=generated)) continue
    if (status!=='open' && status!=='closed') continue
    const credits=creditLinks(row.source_details)
    if (!credits) continue
    const slopes=fraction(row.slopes), lifts=fraction(row.lifts)
    if (status==='closed' && (slopes?.open || lifts?.open)) continue
    if (status==='open' && lifts?.open===0 && slopes?.open===0) continue
    const snow=status==='open' && object(row.snow) ? row.snow : null
    const mountainCm=depth(snow?.mountain_cm), valleyCm=depth(snow?.valley_cm)
    if (!slopes && !lifts && mountainCm===undefined && valleyCm===undefined) continue
    const report:AreaReport={source:'LiftRadar',url:`https://liftradar.eu/json/${country}/${id}.json`,
      licence:'https://creativecommons.org/licenses/by/4.0/',credits,zone:`Europe/${city}`,
      sourceChecked:new Date(instant(checked_at)).toISOString(),checked,slopes,lifts,mountainCm,valleyCm}
    if (sameDayArea(report,now)) candidates.set(mountain,report)
  }
  return {checked,resorts:Object.fromEntries(candidates)}
}

export async function collectAreas(catalogue:Mountain[],previous?:AreaIndex,request=fetch,now=Date.now()) {
  if (previous && now-instant(previous.checked)<3600e3) {
    const ids=new Set(catalogue.map(row=>row.id))
    const resorts=Object.fromEntries(Object.entries(previous.resorts).filter(([id,report])=>ids.has(id) && sameDayArea(report,now)))
    return {checked:previous.checked,resorts}
  }
  const text=await readReviewed('https://liftradar.eu/json/index.json',request)
  return matchAreas(JSON.parse(text),catalogue,Date.now())
}
