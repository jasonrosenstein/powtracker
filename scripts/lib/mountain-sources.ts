import { DatabaseSync } from 'node:sqlite'
import { instant } from '../../src/lib/daily-runs.ts'
import type { Reading } from '../../src/lib/reports.ts'
import { parseIntermaps } from '../../src/lib/status.ts'
import { alterraSnow, vailSnow, rcrSnow } from './report-parsers.ts'

type Observation = { parser:string; readings:Reading[] }
type Candidate = { sampled:string; checked:string; snow?:string[]; excerpt?:string; observation?:Observation }
type Gap = { gap:string }
type Options = { options:string[]; changed?:boolean; reused?:boolean }
type Profile = { home:string; endpoint:string; parser:string; fields:string; verified:string; successes:number }
type ReadPage = (url:URL)=>Promise<{status:number;text:string;location?:string}>

function clean(value:string) {
  return value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
}

export function pageSignals(html:string) {
  const visible:string[]=[]
  let skip=''
  let offset=0
  for(const token of html.matchAll(/<!--[\s\S]*?-->|<[^<>]*>/g)) {
    if(!skip) visible.push(html.slice(offset,token.index))
    const tag=/^<(\/?)(script|style|noscript|svg)\b/i.exec(token[0])
    if(tag && !tag[1] && !skip) skip=tag[2].toLowerCase()
    else if(tag && tag[1] && tag[2].toLowerCase()===skip) skip=''
    offset=token.index+token[0].length
  }
  if(!skip) visible.push(html.slice(offset))
  const content=visible.join(' ').replace(/&nbsp;|&#160;/gi,' ').replace(/\S+/g,word=>word.includes('@')||word.length>96?'…':word)
    .replace(/\s+/g,' ').replace(/\d[\d -]{8,}\d/g,'…').slice(0,100000)
  const terrain=/trails? open|open trails?|open pistes?|pistes? ouvertes?|geöffnet|piste aperte|滑走可能|運行状況|pistas abiertas|pistas abertas|åpne løyper|открыто трасс|otwarte trasy|\d{1,4} *(?:of|\/) *\d{1,4} *(?:trails|runs|pistes)/i.exec(content)
  const excerpt=terrain?content.slice(Math.max(0,terrain.index-36),terrain.index+terrain[0].length+95):undefined
  const snow:string[]=[]
  for(const match of content.matchAll(/past (?:12|24|48|72)|last (?:24|48|72|7)|overnight|base depth|snow depth|snowfall|season total|snow history|surface conditions|new snow|schneehöhe|neuschnee|hauteur de neige|enneigement|積雪|降雪|积雪|적설|nieve nueva|espesor de nieve|altezza neve|neve fresca|snødybde|snödjup|lumensyvyys|výška sněhu|visina snijega|высота снега/gi)) {
    snow.push(content.slice(Math.max(0,match.index-20),match.index+match[0].length+110))
    if(snow.length===6) break
  }
  return {excerpt,snow}
}

export function observe(body:string,name:string,checked:string):Observation|undefined {
  let result:Observation
  try {
    if(body.trimStart().startsWith('{')) {
      const doc=JSON.parse(body)
      if(clean(name).length<3) return
      if(typeof doc.Name==='string' && doc.SnowReport && clean(doc.Name)===clean(name)) {
        result={parser:'mountain-powder',readings:alterraSnow(doc).readings}
      } else if(typeof doc.resortName==='string' && clean(decodeURIComponent(doc.resortName))===clean(name)) {
        const expected=new RegExp('^'+decodeURIComponent(doc.resortName).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$')
        result={parser:'rcr',readings:rcrSnow(doc,expected,'Resort report').readings}
      } else return
    } else {
      const title=body.match(/<title[^>]*>([^<]{1,200})<\/title>/i)?.[1]
      if(!title || !clean(title).includes(clean(name)) || clean(name).length<4) return
      result={parser:'vail',readings:vailSnow(body).readings}
    }
  } catch {return}
  if(!result.readings.length || !Number.isFinite(instant(checked))) return
  for(const reading of result.readings) {
    const elapsed=instant(checked)-instant(reading.at)
    if(!(elapsed>=0 && elapsed<86400e3) || reading.conflict) return
    for(const [key,amount] of Object.entries(reading.values)) {
      const cm=amount.metric??(amount.inches??NaN)*2.54
      if(!Number.isFinite(cm) || cm<0 || cm>(key==='season'?6000:key==='depth'?2000:key==='day'?300:1000)) return
      if(amount.inches!=null && Math.abs(cm-amount.inches*2.54)>2.6) return
    }
  }
  return result
}

export function pathOnSite(value:string,home:URL) {
  const target=URL.parse(value,home)
  if(!target || target.origin!==home.origin || target.protocol!=='https:' || target.username || target.password || target.search ||
    target.pathname.length>190 || /login|sign-in|logout|account|booking|ticket|\.pdf|summer|sommer|bike|forecast|webshop|panorama-cam|%2f|%5c/i.test(target.pathname)) return null
  target.hash=''
  return target
}

const reportWords=/snow[-_ ]?(report|condition|depth|history|fall)|trails?[-_ ]?(open|report|status)|mountain[-_ ]?(report|status|condition)|terrain|lifts?[-_ ]?(open|status|trail)|piste|ski[-_ ]?(report|condition)|anlagen|schneebericht|estado|neige|apertur|impianti|bollettino|ゲレンデ|滑走|슬로프|трасс|雪道|løyper|backar|sneforhold|open[-_ ]?(runs|lifts|trails)/i
const specific=/snow[-_ ]?(report|condition|depth)|mountain[-_ ]?report|conditions|lift[-_ ]?status|schnee|pisten[-_ ]?lift|neige|enneigement|neve|nieve|partes?[-_ ]?de[-_ ]?nieve|積雪|雪況|降雪|积雪|運行状況|적설|snø|snoerapp|snödjup|snorapport|forhold|lumitilanne|snehov|warunki|snijeg|snega|снег/i

export function reportLinks(html:string,home:URL) {
  const json=new Set<string>()
  const pages=new Set<string>()
  const ranked=new Set<string>()
  let ignore=''
  for(const match of html.matchAll(/<!--|-->|<\/?(?:script|style)\b|<(a|link)\s([^<>]{1,1200})>([^<]{0,100})/gi)) {
    if(!match[1]) {
      const marker=match[0].toLowerCase()
      if(marker===ignore) ignore=''
      else if(!ignore && marker.startsWith('<') && !marker.startsWith('</')) ignore=marker==='<!--'?'-->':'</'+marker.slice(1)
      continue
    }
    if(ignore) continue
    const attributes=match[2]
    const href=/(?:^|\s)href\s*=\s*["']([^"'<>\s]{1,260})["']/i.exec(attributes)?.[1]
    if(!href) continue
    const target=pathOnSite(href,home)
    if(!target || target.href===home.href) continue
    const alternate=match[1].toLowerCase()==='link'
    if(alternate && !(/\brel=["']alternate["']/i.test(attributes) && /\btype=["']application\/json["']/i.test(attributes))) continue
    let path:string
    try {path=decodeURIComponent(target.pathname)} catch {continue}
    const words=path+' '+(alternate?attributes:match[3])
    if(!reportWords.test(words) && !specific.test(words)) continue
    if(alternate || /\.json$/i.test(path)) json.add(target.href)
    else if(specific.test(words)) ranked.add(target.href)
    else pages.add(target.href)
    if(json.size===4) break
  }
  return [...new Set([...json,...ranked,...pages])].slice(0,4)
}

export class MountainSources {
  database:DatabaseSync
  constructor(file:string) {
    this.database=new DatabaseSync(file)
    this.database.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, home TEXT, endpoint TEXT, parser TEXT, fields TEXT, verified TEXT, successes INTEGER);
      CREATE TABLE IF NOT EXISTS checks(day TEXT, id TEXT, checked TEXT, state TEXT, record TEXT, PRIMARY KEY(day,id));
      CREATE TABLE IF NOT EXISTS reviews(id TEXT, topic TEXT, reviewed TEXT, result TEXT, PRIMARY KEY(id,topic));
      CREATE TABLE IF NOT EXISTS suggestions(id TEXT PRIMARY KEY, home TEXT, endpoint TEXT, checked TEXT);`)
  }
  close() { this.database.close() }
  pending<T extends {id:string}>(topic:string,rows:T[]) {
    const past=new Map(this.database.prepare('SELECT id,reviewed FROM reviews WHERE topic=?').all(topic).map(row=>[String(row.id),String(row.reviewed)]))
    return [...rows].sort((left,right)=>(past.get(left.id)??'').localeCompare(past.get(right.id)??''))
  }
  reviewed(topic:string,id:string,stamp:string,result:string) {
    this.database.prepare('INSERT OR REPLACE INTO reviews VALUES(?,?,?,?)').run(id,topic,stamp,result)
  }
  profile(id:string) {
    return this.database.prepare('SELECT * FROM profiles WHERE id=?').get(id) as Profile|undefined
  }
  suggest(id:string,home:URL,link:string,checked:string) {
    const endpoint=pathOnSite(link,home)
    if(!endpoint || endpoint.href===home.href) return false
    this.database.prepare('INSERT OR REPLACE INTO suggestions VALUES(?,?,?,?)').run(id,home.href,endpoint.href,checked)
    return true
  }
  record(day:string,id:string,checked:string,state:string,record:unknown) {
    this.database.prepare('INSERT INTO checks VALUES(?,?,?,?,?)').run(day,id,checked,state,JSON.stringify(record))
  }
  async discover(id:string,name:string,home:URL,read:ReadPage,links:(body:string,url:URL)=>string[],
    sample:(body:string)=>{snow:string[];excerpt?:string},clock=()=>new Date().toISOString()):Promise<(Candidate|Gap)&Options> {
    const prior=this.profile(id)
    const proposal=this.database.prepare('SELECT endpoint FROM suggestions WHERE id=? AND home=?').get(id,home.href)
    const known=prior?.home===home.href && pathOnSite(prior.endpoint,home) ? prior.endpoint : null
    const visited=new Set<string>()
    let homepage:Awaited<ReturnType<ReadPage>>|undefined
    const inspect=async(target:URL,loaded?:Awaited<ReturnType<ReadPage>>)=>{
      visited.add(target.href)
      const response=loaded??await read(target)
      if(target.href===home.href) homepage=response
      if(response.status!==200) return {status:response.status}
      const checked=clock()
      const observation=observe(response.text,name,checked)
      const evidence=sample(response.text)
      const parser=observation?.parser??(evidence.snow.length?'snow-page':evidence.excerpt?'terrain-page':null)
      const candidate={...evidence,checked,observation,sampled:target.href}
      if(!parser) return {status:200,candidate}
      if(known && prior && prior.fields!=='[]' && !observation) return {status:200,candidate}
      const fields=JSON.stringify(observation?.readings.map(row=>Object.keys(row.values).sort())??[])
      const same=known===target.href && prior?.parser===parser && prior.fields===fields
      const successes=same?prior.successes+Number(checked.slice(0,10)>prior.verified.slice(0,10)):1
      this.database.prepare('INSERT OR REPLACE INTO profiles VALUES(?,?,?,?,?,?,?)').run(id,home.href,target.href,parser,fields,checked,successes)
      this.database.prepare('DELETE FROM suggestions WHERE id=?').run(id)
      return {status:200,success:true,candidate,reused:same}
    }
    let changed=false
    try {
      const preferred=prior?.fields==='[]'?[proposal?.endpoint,known]:[known,proposal?.endpoint]
      for(const value of preferred) {
        if(typeof value!=='string') continue
        const target=pathOnSite(value,home)
        if(!target || visited.has(target.href)) continue
        if(value===known && prior?.fields==='[]' && prior.successes%3===0) continue
        const result=await inspect(target)
        if(result.success) return {...result.candidate!,options:[target.href],reused:result.reused,changed:changed||!!known&&!result.reused}
        if(![200,404,410].includes(result.status)) return {options:[],gap:`report HTTP ${result.status}`}
        changed=true
        this.database.prepare('DELETE FROM suggestions WHERE id=? AND endpoint=?').run(id,target.href)
      }
      const response=homepage??await read(home)
      if(response.status!==200) return {options:[],gap:`homepage HTTP ${response.status}`}
      const options=links(response.text,home).filter(value=>pathOnSite(value,home)&&!visited.has(value)).slice(0,4)
      let gap=options.length?'unrecognized report':'no report link found'
      if(!homepage && observe(response.text,name,clock())) {
        const result=await inspect(home,response)
        if(result.success) return {...result.candidate!,options,changed,reused:result.reused}
      }
      for(const next of options.slice(0,2)) {
        const result=await inspect(new URL(next))
        if(result.success) return {...result.candidate!,options,changed,reused:result.reused}
        gap=result.status===200?'unrecognized report':`report HTTP ${result.status}`
        if(![200,404,410].includes(result.status)) return {options:[],gap,changed}
      }
      return {options:options.filter(value=>!visited.has(value)),gap,changed,...sample(response.text),checked:clock(),sampled:home.href}
    } catch(error) {
      if(error instanceof Error && error.message==='Restricted') return {options:[],gap:'policy unavailable or restricted',changed}
      if(error instanceof Error && error.message==='Public request limit') return {options:[],gap:'request budget',changed}
      if(error instanceof Error && error.name==='Error' && 'errcode' in error) throw error
      return {options:[],gap:'source unavailable',changed}
    }
  }
}

export function alpineReader(get:(url:string)=>Promise<string>) {
  const loaded=new Map<string,Promise<unknown>>()
  return (url:string)=>{
    const match=/^https:\/\/winter\.intermaps\.com\/([a-z0-9_]+)\/data\?lang=en$/.exec(url)
    if(!match) throw Error('Unsupported Alpine source')
    if(!loaded.has(url)) loaded.set(url,get(url).then(body=>{
      const parsed=parseIntermaps(JSON.parse(body),match[1])
      if(!parsed.trails.length&&!parsed.lifts.length) throw Error('Empty Alpine board')
      return {url,checked:new Date().toISOString(),stamp:null,runs:parsed.trails,lifts:parsed.lifts}
    }))
    return loaded.get(url)!
  }
}
