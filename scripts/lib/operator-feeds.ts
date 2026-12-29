import type { PublishedReport } from '../../src/lib/reports.ts'
import { boardUrl, runBoards } from '../../src/lib/run-boards.ts'
import { reviewedPages } from './reviewed-pages.ts'
import { pathOnSite, reportLinks } from './mountain-sources.ts'
import { alterraSnow, hakubaSnow, nyMountains, nySnow, rcrSnow, vailSnow, type Parsed } from './report-parsers.ts'

type Loader = () => Promise<Parsed & { url?: string }>
export type OperatorFeed = { ids:string[]; source:string; url:string; load:Loader }

async function loadPage(page:typeof reviewedPages[number],get:(url:string)=>Promise<string>,last?:PublishedReport) {
  const home=new URL('/',page.url)
  const previous=last && pathOnSite(last.url,home)
  const visited=new Set<string>()
  let homepage:string|undefined
  async function attempt(url:string) {
    if (visited.has(url)) return
    visited.add(url)
    try {
      const body=await get(url)
      if (url===home.href) homepage=body
      return {...page.parse(body),url}
    } catch (error) {
      if (!/^(HTTP (404|410)|Report layout changed|Wrong report title)$/.test((error as Error).message)) throw error
    }
  }
  for (const url of new Set([previous?.href??page.url,page.url])) {
    const parsed=await attempt(url)
    if (parsed) return parsed
  }
  if (!visited.has(home.href)) homepage=await get(home.href)
  if (homepage) {
    const leads=reportLinks(homepage,home).filter(url=>!visited.has(url)).slice(0,2)
    for (const url of leads) {
      const parsed=await attempt(url)
      if (parsed) return parsed
    }
  }
  throw Error('No verified replacement report')
}

export function operatorFeeds(get:(url:string)=>Promise<string>, previous:Record<string,PublishedReport[]> = {}) {
  const feeds:OperatorFeed[]=[]
  function add(ids:string[],source:string,url:string,load:Loader) {
    feeds.push({ids,source,url,load})
  }
  for (const [id,mountain,url] of nyMountains) {
    add([id],`${mountain} · ORDA`,url,async()=>{
      try { return nySnow(await get(url),mountain) }
      catch (error) {
        if (!/^(HTTP (404|410)|Missing snow report clock|Missing snowfall table|Missing snow units or values)$/.test((error as Error).message)) throw error
        const print = `${url}print/`
        return {...nySnow(await get(print),mountain,true),url:print}
      }
    })
  }
  for (const board of runBoards) {
    if (board.domain) continue
    const url=boardUrl(board)
    add(board.ids,'Resort snow report · Mountain Powder',url,async()=>{
      const body=JSON.parse(await get(url))
      if (body?.Name!==(board.feedName ?? board.name) || !body.SnowReport) throw Error('Unexpected mountain or missing SnowReport')
      return alterraSnow(body)
    })
  }
  const vail: Record<string,string> = {
    '88a22ba2':'vail.com','1185f091':'beavercreek.com','19291bcc':'whistlerblackcomb.com','27206747':'breckenridge.com',
    '3f61859b':'skiheavenly.com','3dad9d62':'parkcitymountain.com','7d855b81':'keystoneresort.com','1688ce1f':'stowe.com',
    'c7ba4496':'skicb.com','717fe0e8':'northstarcalifornia.com','f6908eab':'okemo.com','0df6f263':'skiwildcat.com',
    '53a4f73e':'stevenspass.com','513237f9':'attitash.com','718db266':'kirkwood.com','74dd4473':'mountsnow.com',
    '0220b917':'huntermtn.com','8107ea0d':'mountsunapee.com','97655053':'skiwhitetail.com','414efa2c':'crotchedmtn.com',
    'c4e2d22a':'laurelmountainski.com','58ebc983':'7springs.com','67139981':'skiroundtop.com',
    '6fab99ca':'libertymountainresort.com','04a5001a':'hiddenvalleyresort.com','37f4ea45':'aftonalps.com',
    '05913b1b':'hiddenvalleyski.com','305c84e4':'skimadriver.com','a3712cf8':'paolipeaks.com','88471079':'skisnowcreek.com',
    '209437aa':'alpinevalleyohio.com','5a1a80c1':'wilmotmountain.com','eb223379':'mtbrighton.com',
  }
  for (const [id,domain] of Object.entries(vail)) {
    const page = ['skicb.com','stevenspass.com','mountsnow.com'].includes(domain) ? 'weather-report' : 'snow-and-weather-report'
    const url=`https://www.${domain}/the-mountain/mountain-conditions/${page}.aspx`
    const alternate = url.replace(`${page}.aspx`,page==='weather-report' ? 'snow-and-weather-report.aspx' : 'weather-report.aspx')
    const paths = previous[id]?.some(report=>report.url===alternate) ? [alternate,url] : [url,alternate]
    add([id], 'Resort snow report · Vail Resorts',url,async()=>{
      try { return {...vailSnow(await get(paths[0])),url:paths[0]} }
      catch (error) {
        if (!/^(HTTP (404|410)|Snow report format not found)$/.test((error as Error).message)) throw error
        return {...vailSnow(await get(paths[1])),url:paths[1]}
      }
    })
  }
  for (const [id,domain,name,location] of [
    ['ecea3ea3','skifernie.com',/Fernie Alpine Resort/i,'Bear Weather Plot · 1,615 m'],
    ['64e116da','kickinghorseresort.com',/Kicking Horse/i,'Resort report'],['629f4173','skinakiska.com',/Nakiska/i,'Resort report'],
    ['14471d68','skikimberley.com',/Kimberley/i,'Resort report'],
  ] as const) {
    add([id],'Resort snow report · Resorts of the Canadian Rockies',`https://${domain}/conditions/snow-report/`,
      async()=>rcrSnow(JSON.parse(await get(`https://${domain}/wp-content/themes/kallyas-child/reportData/snowReport.json`)),name,location))
  }
  for (const [id, slug] of Object.entries({ a49c1598:'jiigatake', '351e73f4':'kashimayari', ece5006c:'sanosaka', c841118d:'goryu', '6d8c8a9a':'hakuba47', '2badaaea':'happo', '18cba912':'iwatake', '0cbcc6a3':'tsugaike', '9e9a84ef':'norikura', b602362c:'cortina' })) {
    const url=`https://www.hakubavalley.com/en/weather_en/detail_${slug}_en/`
    add([id],'Resort snow report · Hakuba Valley',url,async()=>hakubaSnow(await get(url)))
  }
  for (const page of reviewedPages) {
    const last=previous[page.id]?.find(item=>item.kind==='operator' && item.source===page.source)
    add([page.id],page.source,page.url,()=>loadPage(page,get,last))
  }
  return feeds
}
