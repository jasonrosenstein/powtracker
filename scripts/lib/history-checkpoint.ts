import { createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import type { SnowState } from './snow-history.ts'

// Only this exact pre-history production catalogue may bootstrap an empty ledger. A missing URL,
// stale error document or unrecognised version is never interpreted as a first deployment.
const LEGACY_CATALOGUE = '894ef3c7658b914f17751c0dec5b7a788fd2513ee0954de55dbe09c255034b99'
export const PART_SIZE = 8 * 1024 * 1024, MAX_PARTS = 12
const MAX_INFLATED = 512 * 1024 * 1024
export interface Pointer { version: 1; sha256: string; bytes: number }
export const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
export function pointer(bytes: Buffer): Pointer {
  if (!bytes.length || bytes.length > PART_SIZE * MAX_PARTS) throw Error('History checkpoint exceeds storage budget')
  return {version: 1, sha256: digest(bytes), bytes: bytes.length}
}
export function cataloguePointer(bytes: Buffer): Pointer | null {
  if (digest(bytes) === LEGACY_CATALOGUE) return null
  const json = JSON.parse(bytes.toString('utf8')), p = json.historyCheckpoint
  if (!Array.isArray(json.resorts) || !json.resorts.length || p?.version !== 1 || !/^[a-f0-9]{64}$/.test(p.sha256) ||
    !Number.isSafeInteger(p.bytes) || p.bytes <= 0 || p.bytes > PART_SIZE * MAX_PARTS) throw Error('Published catalogue lacks a valid history pointer; refusing to reset history')
  return p
}
export function encode(state: SnowState) {
  const bytes = Buffer.from(JSON.stringify(state))
  if (bytes.length > MAX_INFLATED) throw Error('History checkpoint exceeds decoded size budget')
  return gzipSync(bytes)
}
export function decode(bytes: Buffer, expected?: Pointer): SnowState {
  if (expected && (bytes.length !== expected.bytes || digest(bytes) !== expected.sha256)) throw Error('Published history length/checksum mismatch')
  const s = JSON.parse(gunzipSync(bytes, {maxOutputLength: MAX_INFLATED}).toString('utf8'))
  if (s.version !== 1 || !s.records || typeof s.records !== 'object' || Array.isArray(s.records) || !Array.isArray(s.queue)) throw Error('Unknown history checkpoint format')
  return s
}
export function assertPublishable(live: Pointer | null, basedOn: string, next: string) {
  const previous = live?.sha256 ?? 'legacy'
  if (previous !== basedOn && previous !== next) throw Error('A newer history is already published. Rebuild from the current ledger; do not retry this deployment alone.')
}
export const partPath = (p: Pointer, i: number) => `history-checkpoints/${p.sha256}/${i}.bin`
export const LOCAL_STATE = 'data/build/snow-history/checkpoint.json.gz'
