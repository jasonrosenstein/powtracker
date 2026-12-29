import { it, expect } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { MODEL_IDS } from '../src/lib/models.ts'
import { decode, LOCAL_STATE } from './lib/history-checkpoint.ts'

it('replays two offline builds from raw issue through next-day measurement without a model backfill', async () => {
  const root = await mkdtemp(join(tmpdir(),'snow-build-')), script = fileURLToPath(new URL('./build-snow-history.ts',import.meta.url))
  const write = (p:string, obj:unknown) => writeFile(join(root,p), JSON.stringify(obj))
  const build = (hour:number,...flags:string[]) => promisify(execFile)(process.execPath,[
    '--import',`data:text/javascript,Date.now%3D()%3D%3E${zero + hour * 3600e3}`,script,...flags],{cwd:root})
  const zero = Date.parse('2026-12-01T00:00Z'), at = (hours:number) => new Date(zero + hours * 3600e3).toISOString()
  const id = 'abc00001', other = 'abc00002', resort = {id,b:1000,t:2000}, data = 'public/data', raw = 'data/raw/openmeteo'
  try {
    await mkdir(join(root,data),{recursive:true}); await mkdir(join(root,raw),{recursive:true})
    await write(data+'/resorts.json',{resorts:[resort,{...resort,id:other}]})
    await write(data+'/forecast.json',{generated:at(7),windowsH:[72,168,336],resorts:{[id]:{w:[[10,10,10],[10,10,10],[10,10,10]]}}})
    const times = Array.from({length:80}, (_,i) => at(i).slice(0,16)), model = MODEL_IDS[0]
    await write(raw+'/run.json',{generated:at(7)})
    await write(`${raw}/${id}.json`,{elevation:1500,utc_offset_seconds:0,timezone:'UTC',hourly:{time:times,
      [`precipitation_${model}`]:times.map(()=>1),[`temperature_2m_${model}`]:times.map(()=>0)}})
    await build(7.25,'--capture'); await build(7.5,'--capture')
    await write(data+'/observations.json',{generated:at(32.25),sources:[],resorts:{[id]:[{k:'new24',at:at(32),v:17.2,st:'Mountain plot',z:1490,km:2,src:'SLF observer'}]}})
    await write(data+'/reports.json',{version:1,generated:at(32.3),resorts:{}})
    await build(32.5); await build(33)
    const history = JSON.parse(await readFile(join(root,data,`history/${id}.json`),'utf8'))
    expect(history.records).toHaveLength(1)
    expect(history.records[0]).toMatchObject({start:at(8),at:at(32),measuredCm:17.2,forecast:{issuedAt:at(7.25),elevationM:1500,cm:19.2}})
    expect(history.outlooks).toHaveLength(1)
    const coverage=JSON.parse(await readFile(join(root,data,'history/coverage.json'),'utf8'))
    expect(Object.keys(coverage.resorts).sort()).toEqual([id,other])
    expect(coverage.resorts[id]).toMatchObject({measurements:1,last:{kind:'station',measuredCm:17.2}})
    expect(coverage.resorts[other]).toMatchObject({checked:null,measurements:0,last:null,runs:null,lifts:null})
    expect(JSON.parse(await readFile(join(root,data,`history/${other}.json`),'utf8'))).toEqual({version:1,resortId:other,records:[],outlooks:[]})
    const grades = async (name:string) => JSON.parse(await readFile(join(root,data,`history/accuracy/${name}.json`),'utf8'))
    expect((await grades('index')).days).toEqual([{date:'2026-12-02',matched:1}])
    expect((await grades('2026-12-02')).checks[0]).toMatchObject({id, band:1, at:at(32), plots:history.records})
    const snapshot = JSON.parse(await readFile(join(root,data,'observations.json'),'utf8'))
    snapshot.other24 = {[id]:[{...snapshot.resorts[id][0],st:'Second plot',v:3}]}
    await write(data+'/observations.json',snapshot); await build(33.5)
    expect((await grades('index')).days[0].matched).toBe(0)
    expect((await grades('2026-12-02')).checks[0].plots.map((p:{conflict:boolean})=>p.conflict)).toEqual([true,true])
    const checkpoint = decode(await readFile(join(root,LOCAL_STATE)))
    expect(checkpoint.queue).toHaveLength(1)
    expect(checkpoint.records[id].every(r => !r.conflict && r.forecast?.cm === 19.2)).toBe(true)
    await expect(build(34,'--capture')).rejects.toThrow(/stale/)
  } finally { await rm(root,{recursive:true,force:true}) }
})
