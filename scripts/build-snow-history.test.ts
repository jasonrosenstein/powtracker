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
    expect(JSON.parse(await readFile(join(root,data,`history/${other}.json`),'utf8'))).toEqual({version:1,resortId:other,records:[],outlooks:[]})
    expect(decode(await readFile(join(root,LOCAL_STATE))).queue).toHaveLength(1)
    await expect(build(34,'--capture')).rejects.toThrow(/stale/)
  } finally { await rm(root,{recursive:true,force:true}) }
})
