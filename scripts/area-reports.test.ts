import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AreaSnapshot } from '../src/components/ResortReport.tsx'
import { areaSummary, sameDayArea } from '../src/lib/area-reports.ts'
import { collectAreas, matchAreas } from './lib/area-reports.ts'
import { operatorCoverage } from './lib/operator-coverage.ts'
import { mountainRecord } from './mountain-api.ts'

const mountain={id:'aaaaaaaa',cc:'AT',n:'Weißhöhe',la:47,lo:11}
const checked='2026-12-29T13:00:00.000Z', now=Date.parse(checked)
const row={country:'at',id:'weiss',name:'Weiss-Höhe',location:{lat:47.01,lon:11},status:'open',
  checked_at:'2026-12-29T13:41:45.630072+01:00',slopes:{open:7,total:12},lifts:{open:4,total:5},
  snow:{mountain_cm:60,valley_cm:0,fresh_cm:20},source_details:{conditions:[
    {url:'https://operator.example/',attribution_required:true},{url:'https://partner.example/',attribution_required:null},
  ]}}
const index=(...resorts:unknown[])=>({generated_at:'2026-12-29T12:50:00Z',resorts})
const match=(changes:object={})=>matchAreas(index({...row,...changes}),[mountain],now).resorts[mountain.id]

it('matches only unique, close, full-name and country identities, never aliases or nearest alone',()=>{
  expect(match()).toMatchObject({sourceChecked:'2026-12-29T12:41:45.630Z',checked,slopes:row.slopes,lifts:row.lifts,mountainCm:60,valleyCm:0})
  for(const changes of [{name:'Whole valley',aliases:[mountain.n]},{country:'it'},{location:{lat:47.1,lon:11}},{location:{lat:null,lon:11}}]) expect(match(changes)).toBeUndefined()
  expect(matchAreas(index(row),[mountain,{...mountain,id:'bbbbbbbb'}],now).resorts).toEqual({})
  expect(matchAreas(index(row,{...row,id:'different'}),[mountain],now).resorts).toEqual({})
  expect(matchAreas(index(row,{...row,name:'Other'}),[mountain],now).resorts).toEqual({})
})

it('does not interpret missing or restricted reports as closures or unknown snowfall periods as daily snow',()=>{
  for(const status of ['no_report','off_season','unknown','closed']) expect(match({status})).toBeUndefined()
  expect(match({status:'closed',slopes:null,lifts:{open:0,total:4}})).toMatchObject({lifts:{open:0,total:4},mountainCm:undefined})
  for(const open of [null,-1,1.2,6,'0']) expect(match({lifts:{open,total:5}}).lifts).toBeUndefined()
  expect(match({lifts:null,slopes:{open:0,total:0},snow:{fresh_cm:20}})).toBeUndefined()
  expect(match({source_details:{conditions:[]}})).toBeUndefined()
  for(const url of ['https://fnugg.no/place/','javascript:void(0)','https://user@site.org/','https://host.org/?secret']) {
    expect(match({source_details:{conditions:[{url}]}})).toBeUndefined()
  }
})

it('ages the map by the provider check, not the file date; detail expires at resort midnight',()=>{
  const area=match()
  expect(areaSummary(area,now)).toContain('7/12 slopes · 4/5 lifts reported open')
  expect(areaSummary(area,Date.parse('2026-12-29T18:41:45.630Z'))).toBeNull()
  expect(sameDayArea(area,Date.parse('2026-12-29T22:59:59Z'))).toBe(area)
  expect(sameDayArea(area,Date.parse('2026-12-29T23:00:00Z'))).toBeNull()
  expect(sameDayArea(area,now-1)).toBeNull()
  for(const checked_at of ['2026-12-28T14:00:00Z','2026-12-29T12:51:00Z','2026-12-29','']) expect(match({checked_at})).toBeUndefined()
  const html=renderToStaticMarkup(createElement(AreaSnapshot,{area,units:'metric',now:now+7*3600e3}))
  for(const text of ['Earlier today','Operator update time unknown','Powtracker checked','60 cm','0 cm','LiftRadar (liftradar.eu)',area.licence,...area.credits]) expect(html).toContain(text)
})

it('keeps regional totals separate on both APIs without creating operator history or named entries',()=>{
  const area=match()
  const areas={checked,resorts:{aaaaaaaa:area}}
  const result=operatorCoverage([mountain],{version:1,generated:checked,resorts:{},areas},{aaaaaaaa:[]},{},new Map(),now)
  expect(result.areas).toEqual({sameDay:1,slopes:1,lifts:1,depth:1,withCurrentOperator:0})
  expect(result.countries.AT).toMatchObject({areas:1,current:0,day:0,depth:0})
  expect(result.resorts.aaaaaaaa).toMatchObject({status:'unsupported',runs:null,lifts:null,operatorReports:0,measurements:0})
  expect(mountainRecord({id:mountain.id,checked,published:[],area},now)).toMatchObject({area,snow:null,terrain:null})
})

it('reuses the original clock for an hour and respects access restrictions when due',async()=>{
  const prior=matchAreas(index(row),[mountain],now)
  const requests:string[]=[]
  const deny:typeof fetch=async url=>{requests.push(String(url));return new Response('User-agent: *\nDisallow: /json/')}
  expect(await collectAreas([mountain],prior,deny,now+3599999)).toEqual(prior)
  expect(requests).toEqual([])
  await expect(collectAreas([mountain],prior,deny,now+3600000)).rejects.toThrow('Restricted')
  expect(requests).toEqual(['https://liftradar.eu/robots.txt'])
})
