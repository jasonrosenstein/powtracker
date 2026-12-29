import { expect, it } from 'vitest'
import catalogue from '../public/data/resorts.json'
import backfill from '../data/operator-backfill.json'
import type { PublishedReport, ReportFile } from '../src/lib/reports.ts'
import { operatorCoverage } from './lib/operator-coverage.ts'

const now=Date.parse('2026-12-29T14:20:00Z')
const reports:ReportFile={version:1,generated:new Date(now).toISOString(),resorts:backfill as Record<string,PublishedReport[]>}
const records=Object.fromEntries(catalogue.resorts.map(row=>[row.id,[]]))

it('accounts for every catalogue ID including mountains without a URL or report',()=>{
  const result=operatorCoverage(catalogue.resorts,reports,records,{},new Map(),now)
  expect(Object.keys(result.resorts).sort()).toEqual(catalogue.resorts.map(row=>row.id).sort())
  expect(Object.values(result.counts).reduce((sum,count)=>sum+count,0)).toBe(catalogue.resorts.length)
  expect(result.resorts.d8b3d7d4.status).toBe('current')
  expect(Object.values(result.countries).reduce((total,country)=>total+country.total,0)).toBe(catalogue.resorts.length)
  expect(result.countries.US).toMatchObject({current:1,day:1,depth:1})
  expect(result.resorts.e1f84d1d.status).toBe('unchecked')
  expect(()=>operatorCoverage([catalogue.resorts[0],catalogue.resorts[0]],reports,records,{},new Map(),now)).toThrow()
  expect(()=>operatorCoverage(catalogue.resorts,reports,{}, {},new Map(),now)).toThrow()
})

it('does not count a recent manual fallback as a successful fetch after failure',()=>{
  const failed={d8b3d7d4:backfill.d8b3d7d4[0].url}
  const checked={d8b3d7d4:reports.generated,e1f84d1d:reports.generated}
  const result=operatorCoverage(catalogue.resorts,{...reports,failed,checked},records,{},new Map(),now)
  expect(result.resorts.d8b3d7d4).toMatchObject({status:'failed',checked:reports.generated,runs:null,lifts:null})
  expect(result.resorts.e1f84d1d.status).toBe('empty')
  expect(result.countries.US).toMatchObject({current:0,failed:1})
})
