// Pages handoff. Restore exactly the state referenced by the LIVE catalogue or fail the build.
// Seal only the built catalogue, never change the tracked catalogue or commit weather data.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { assertPublishable, cataloguePointer, decode, LOCAL_STATE, partPath, PART_SIZE, pointer } from './lib/history-checkpoint.ts'

async function live(path: string, cacheBust = false) {
  if (!process.env.LIVE) throw Error('Missing LIVE data URL')
  const url = new URL(path, process.env.LIVE.replace(/\/?$/, '/'))
  if (cacheBust) url.searchParams.set('verify', `${Date.now()}-${process.env.GITHUB_RUN_ATTEMPT ?? '1'}`)
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, {cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(45_000)})
      if (!res.ok) throw Error(`HTTP ${res.status} for ${path}`)
      return Buffer.from(await res.arrayBuffer())
    } catch (e) { if (i === 2) throw e; await delay(1000 * 2 ** i) }
  }
}
function output(key: string, value: string) {
  console.log(`${key}=${value}`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`)
}
const [command, arg, hash] = process.argv.slice(2)
if (command === 'restore') {
  const p = cataloguePointer(await live('resorts.json', true))
  if (existsSync(LOCAL_STATE)) throw Error('Restore requires an empty staging area')
  if (p) {
    const parts: Buffer[] = []
    for (let i = 0; i < Math.ceil(p.bytes / PART_SIZE); i++) parts.push(await live(partPath(p,i)))
    const bytes = Buffer.concat(parts)
    decode(bytes, p) // Corrupt, truncated or unsupported is fatal; a 404 is never a bootstrap.
    mkdirSync(dirname(LOCAL_STATE), {recursive: true})
    writeFileSync(LOCAL_STATE + '.tmp', bytes); renameSync(LOCAL_STATE + '.tmp', LOCAL_STATE)
  }
  output('based_on', p?.sha256 ?? 'legacy')
} else if (command === 'seal') {
  const bytes = readFileSync(LOCAL_STATE), p = pointer(bytes)
  for (let i = 0; i < Math.ceil(p.bytes / PART_SIZE); i++) {
    const path = join(arg, partPath(p, i)); mkdirSync(dirname(path), {recursive:true})
    writeFileSync(path, bytes.subarray(i * PART_SIZE, (i + 1) * PART_SIZE))
  }
  const catalogue = join(arg, 'resorts.json'), body = JSON.parse(readFileSync(catalogue, 'utf8'))
  writeFileSync(catalogue, JSON.stringify({...body, historyCheckpoint:p}))
  output('next', p.sha256)
} else if (command === 'guard') {
  assertPublishable(cataloguePointer(await live('resorts.json', true)), arg, hash)
} else throw Error('Usage: history-checkpoint.ts restore | seal <built-data-dir> | guard <based-on> <next>')
