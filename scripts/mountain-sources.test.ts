import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { alpineReader, MountainSources, observe, pageSignals, pathOnSite, reportLinks } from './lib/mountain-sources.ts'
import { dayRecords, mountainRecord } from './mountain-api.ts'
import { unresolved, reviewGaps } from './lib/research-review.ts'

const home=new URL('https://example.org/')
const id='1688ce1f'
const checked='2026-12-29T14:10:00Z'
const at='2026-12-29T13:35:00Z'
const now=Date.parse(checked)
const body=JSON.stringify({Name:'Test Hill',SnowReport:{LastUpdate:at,BaseArea:{Last24HoursCm:0,Last24HoursIn:0,BaseCm:50}}})
const links=(text:string)=>[new URL(text,home).href]
const row={id,checked,published:[]}

it('finds a second multilingual candidate and directly reads structured homepages',async()=>{
  const store=new MountainSources(':memory:')
  const requests:string[]=[]
  try {
    const result=await store.discover(id,'Test Hill',home,async url=>{
      requests.push(url.pathname)
      const page='<a href="/piste-map">Pistes</a><a href="/forhold">Forhold</a><a href="/informe">Parte de nieve</a>'
      return {status:200,text:url.pathname==='/'?page:url.pathname==='/informe'?body:'News'}
    },reportLinks,pageSignals,()=>checked)
    expect(result).toMatchObject({observation:{parser:'mountain-powder'}})
    expect(requests).toEqual(['/','/forhold','/informe'])
    const direct=await store.discover('other','Test Hill',home,async()=>({status:200,text:body}),reportLinks,pageSignals,()=>checked)
    expect(direct).toMatchObject({sampled:home.href,observation:{parser:'mountain-powder'}})
    expect(pageSignals('<!-- <b>Snowfall</b> 10 cm -->').snow).toEqual([])
  } finally {store.close()}
})

it('rotates unresolved sources, including restricted and missing sites, only after validated review',async()=>{
  const store=new MountainSources(':memory:')
  try {
    const rows=[{id:'a',country:'AT',gap:'policy unavailable or restricted',name:'Area'},
      {id:'b',country:'FR',gap:'no usable homepage',name:'Hill'},
      {id:'c',country:'JP',name:'Ski',direct:{readings:[{}]}}]
    const queue=unresolved(rows,store)
    expect(queue.map(item=>item.id)).toEqual(['a','b'])
    await expect(reviewGaps(async()=>'["https://example.org"]',queue)).rejects.toThrow()
    const result=await reviewGaps(async()=>'["A","I"]',queue)
    store.reviewed('gap',result[0].id,checked,result[0].topic)
    expect(unresolved(rows,store).map(item=>item.id)).toEqual(['b','a'])
    expect(store.profile('a')).toBeUndefined()
  } finally {store.close()}
})

it('prioritizes advertised report feeds, excludes account, unrelated and off-site URLs',()=>{
  const html=`<a href="/trails">trails open</a><a href="/summer/pistes">pistes</a>
    <link rel="alternate" type="application/json" href="/snow-report.json">
    <a href="/account/lifts">Lift status</a><a href="https://other.org/snow-report">Snow report</a>
    <a href="/report?session=example">Snowfall</a><link rel="stylesheet" href="/snow-report.css">`
  expect(reportLinks(html,home)).toEqual(['https://example.org/snow-report.json','https://example.org/trails'])
})

it('reuses a persistent endpoint without repeating discovery, but not the old reading',async()=>{
  const root=mkdtempSync(join(tmpdir(),'mountain-sources-'))
  const file=join(root,'data.sqlite3')
  const requests:string[]=[]
  let store=new MountainSources(file)
  const collect=(stamp:string)=>store.discover(id,'Test Hill',home,async url=>{
    requests.push(url.pathname)
    return {status:200,text:url.href===home.href?'/snow-report':body.replace(at,stamp)}
  },links,pageSignals,()=>stamp)
  try {
    await collect(checked)
    store.close()
    store=new MountainSources(file)
    expect(await collect(checked)).toMatchObject({reused:true})
    expect(store.profile(id)?.successes).toEqual(1)
    const next='2026-12-30T14:10:00.000Z'
    expect(await collect(next)).toMatchObject({reused:true,observation:{readings:[{at:next}]}})
    expect(store.profile(id)?.successes).toEqual(2)
    expect(requests).toEqual(['/','/snow-report','/snow-report','/snow-report'])
    store.record('2026-12-29',id,checked,'gap',row)
    expect(()=>store.record('2026-12-29',id,checked,'gap',row)).toThrow()
    expect(dayRecords(file,'2026-12-29',id,now).resorts[id].snow).toBeNull()
    expect(dayRecords(file,'2026-12-30',id,now).records).toBe(0)
    expect(()=>dayRecords(file,'2026-02-29')).toThrow()
  } finally {store.close();rmSync(root,{recursive:true})}
})

it('repairs a moved link but stops at denial and never treats a suggestion as data',async()=>{
  const store=new MountainSources(':memory:')
  try {
    const requests:string[]=[]
    const collect=(status:number)=>store.discover(id,'Test Hill',home,async url=>{
      requests.push(url.pathname)
      if(url.pathname==='/old') return {status,text:''}
      return {status:200,text:url.href===home.href?'/new':'Snow depth 50 cm'}
    },links,pageSignals)
    expect(store.suggest(id,home,'/old',checked)).toBe(true)
    expect(store.profile(id)).toBeUndefined()
    expect(await collect(403)).toMatchObject({gap:'report HTTP 403'})
    expect(requests).toEqual(['/old'])
    expect(await collect(410)).toMatchObject({changed:true,sampled:'https://example.org/new'})
    expect(store.profile(id)?.parser).toBe('snow-page')
    expect(requests).toEqual(['/old','/old','/','/new'])
    for(const value of ['https://other.org/snow','//user@example.org/snow','/snow?key=x','/summer/trails','/snow-forecast','/logout']) {
      expect(pathOnSite(value,home)).toBeNull()
    }
  } finally {store.close()}
})

it('excludes hidden markup and long inline images while retaining the report',()=>{
  const html='<script>Snowfall 70 cm</script><img src="data:,'+'A'.repeat(840000)+'">4/8 trails open. Base depth 25 cm.'
  const signals=pageSignals(html)
  expect(signals.excerpt).toContain('4/8 trails')
  expect(signals.snow).toHaveLength(1)
  expect(signals.snow[0]).not.toContain('70 cm')
})

it('rejects wrong mountains, inconsistent units and stale or unconfirmed data while retaining zero',()=>{
  expect(observe(body,'Other Hill',checked)).toBeUndefined()
  expect(observe(body.replace('HoursIn":0','HoursIn":15'),'Test Hill',checked)).toBeUndefined()
  expect(observe(body,'Test Hill','2026-12-30T15:00:00Z')).toBeUndefined()
  const observation=observe(body,'Test Hill',checked)
  const learned={...row,observation,sampled:'https://example.org/snow',confirmations:1}
  expect(mountainRecord(learned,now).snow).toBeNull()
  expect(mountainRecord({...learned,confirmations:2},now).snow?.readings[0].values.day?.metric).toBe(0)
  expect(mountainRecord({...learned,confirmations:2},now+86400e3).snow).toBeNull()
})

it('serves delayed as unknown open count and expires named data at local midnight',()=>{
  const counts={open:0,noted:0,partial:0,hold:1,scheduled:0,closed:0,unknown:0}
  const board={canonical:id,zone:'America/New_York',stamp:at,checked,runs:null,lifts:{named:1,counts}}
  expect(mountainRecord({...row,board},now).terrain?.lifts).toMatchObject({open:null,total:1})
  expect(mountainRecord({...row,board},Date.parse('2026-12-30T05:00:00Z')).terrain).toBeNull()
  expect(mountainRecord({...row,board:{...board,stamp:'bad'}},now).terrain).toBeNull()
})

it('deduplicates shared regional feeds without inventing timestamps',async()=>{
  let requests=0
  const get=alpineReader(async()=>{
    requests++
    return JSON.stringify({lifts:[{popup:{title:'Peak'},status:'hold'}]})
  })
  const url='https://winter.intermaps.com/example/data?lang=en'
  expect(await get(url)).toMatchObject({stamp:null,lifts:[{statusText:'hold'}]})
  await get(url)
  expect(requests).toBe(1)
  expect(()=>get('https://example.org/')).toThrow()
})
