import { it, expect } from 'vitest'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { emptyState } from './lib/snow-history.ts'
import { encode, LOCAL_STATE, partPath, pointer } from './lib/history-checkpoint.ts'

const run = promisify(execFile), script = fileURLToPath(new URL('./history-checkpoint.ts',import.meta.url))
it('restores the published ledger byte-for-byte and refuses an unavailable checkpoint without creating replacement state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'snow-checkpoint-'))
  const data = join(dir,'dist/data'), old = join(dir,LOCAL_STATE), restored = join(dir,'runner',LOCAL_STATE)
  const bytes = encode({...emptyState(), records:{'aa000000':[]}}), p = pointer(bytes)
  let failed = false
  const server = createServer(async (req,res) => {
    const path = (req.url ?? '').split('?')[0]
    if (path === '/resorts.json') res.end(await readFile(join(data,'resorts.json')))
    else if (path === '/' + partPath(p,0) && !failed) res.end(await readFile(join(data,partPath(p,0))))
    else {res.statusCode=503; res.end('temporary failure')}
  })
  try {
    await mkdir(dirname(old),{recursive:true}); await writeFile(old,bytes)
    await mkdir(data,{recursive:true}); await writeFile(join(data,'resorts.json'),JSON.stringify({resorts:[{id:'aa000000'}]}))
    await run(process.execPath,[script,'seal',data],{cwd:dir,env:{...process.env,GITHUB_OUTPUT:''}})
    await new Promise<void>((ok, fail) => { server.once('error',fail); server.listen(0,'127.0.0.1',ok) })
    const cwd = join(dir,'runner'); await mkdir(cwd)
    const opts = {cwd,env:{...process.env,LIVE:`http://127.0.0.1:${(server.address() as AddressInfo).port}`,GITHUB_OUTPUT:''}}
    await run(process.execPath,[script,'restore'],opts)
    expect(await readFile(restored)).toEqual(bytes)
    await run(process.execPath,[script,'guard','legacy',p.sha256],opts)
    await expect(run(process.execPath,[script,'guard','legacy','not-the-published-state'],opts)).rejects.toThrow(/newer history/)
    await rm(restored); failed = true
    await expect(run(process.execPath,[script,'restore'],opts)).rejects.toThrow(/503/)
    await expect(readFile(restored)).rejects.toMatchObject({code:'ENOENT'})
  } finally {
    if (server.listening) await new Promise<void>(ok => { server.close(()=>ok()); server.closeAllConnections() })
    await rm(dir,{recursive:true,force:true})
  }
}, 20_000)
