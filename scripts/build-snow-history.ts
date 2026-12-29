// Offline: only reads our catalogue, forecasts and genuinely reported values. With --capture
// (only after a successful new ingest) also log prospective projections from that run's raw data.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import type { ForecastFile, ObservationsFile, ResortsFile } from '../src/lib/types.ts'
import type { PublishedReport, ReportFile } from '../src/lib/reports.ts'
import backfill from '../data/operator-backfill.json' with { type: 'json' }
import type { SnowHistoryFile } from '../src/lib/snow-history.ts'
import { advance, archiveReports, collect, emptyState, project, type ForecastRun } from './lib/snow-history.ts'
import { operatorCoverage } from './lib/operator-coverage.ts'
import { readSnapshot } from '../src/lib/daily-runs.ts'
import { encode, decode, LOCAL_STATE } from './lib/history-checkpoint.ts'
import { updateOutlooks } from './lib/outlook-history.ts'
import { verification } from './lib/accuracy.ts'
import type { AccuracyIndex } from '../src/lib/accuracy.ts'

const { values: args } = parseArgs({ options: { capture: {type:'boolean'}, data: {type:'string', default:'public/data'},
  cache:{type:'string', default:'data/raw/openmeteo'}, state:{type:'string', default:LOCAL_STATE} } })
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const { resorts }: ResortsFile = read(`${args.data}/resorts.json`)
const forecast: ForecastFile = read(`${args.data}/forecast.json`)
// Production reaches this bootstrap only after a positively identified pre-history catalogue.
// Once working state exists, failure to decode it is fatal; a seed can never replace it.
const seed = 'data/history-seed.json.gz'
const prior = existsSync(args.state) ? args.state : existsSync(seed) ? seed : null
const state = prior ? decode(readFileSync(prior)) : emptyState()
const now = Date.now()
let fresh: ForecastRun | undefined
if (args.capture) {
  const meta = read(`${args.cache}/run.json`), age = now - Date.parse(meta.generated)
  if (meta.generated !== forecast.generated || !(age >= 0 && age <= 2 * 3600e3)) throw Error('Raw forecast is stale or not the accepted snapshot')
  if (!state.queue.some(r => r.generated === meta.generated)) {
    // All batches have arrived by now. The ingest-wide start timestamp is NOT their acquisition time.
    fresh = { generated: meta.generated, issuedAt: new Date(now).toISOString(), resorts: {} }
    for (const r of resorts) {
      if (!forecast.resorts[r.id]) continue
      const p = project(read(`${args.cache}/${r.id}.json`), r, now)
      if (p) fresh.resorts[r.id] = p
    }
    if (!Object.keys(fresh.resorts).length) throw Error('Fresh forecast contains no prospective projections')
  }
}
const reports: ReportFile | null = args.capture ? null : read(`${args.data}/reports.json`)
const currentReports = reports ? {...reports,resorts:structuredClone(reports.resorts)} : null
if (reports) for (const [id,items] of Object.entries(backfill as Record<string,PublishedReport[]>)) {
  if (resorts.some(resort=>resort.id===id)) (reports.resorts[id] ??= []).push(...items)
}
const rows = reports ? collect(read(`${args.data}/observations.json`) as ObservationsFile, reports, now) : {}
const next = advance(state, rows, fresh, now)
if (reports) next.operatorReports=archiveReports(state.operatorReports ?? {},reports.resorts,now)
const { days, records } = verification(resorts, next.records, now)
next.outlooks = updateOutlooks(next.outlooks ?? {}, forecast, resorts, records, now)
if (currentReports) {
  const dir = `${args.data}/history`
  mkdirSync(`${dir}/accuracy`, { recursive: true })
  const publish = (name: string, data: unknown) => {
    writeFileSync(`${dir}/${name}.json.tmp`, JSON.stringify(data) + '\n')
    renameSync(`${dir}/${name}.json.tmp`, `${dir}/${name}.json`)
  }
  const index: AccuracyIndex = { version: 1, generated: new Date(now).toISOString(), days: [] }
  for (const date of [...days.keys()].sort().reverse()) {
    const day = days.get(date)!
    publish(`accuracy/${date}`, day)
    index.days.push({ date, matched: day.checks.filter(c => c.plots[0].forecast && !c.plots[0].conflict).length })
  }
  publish('accuracy/index', index)
  const boardPath = `${args.data}/daily-runs.json`
  const boards = readSnapshot(existsSync(boardPath) ? read(boardPath) : null)
  const coverage = operatorCoverage(resorts,currentReports,records,next.operatorReports ?? {},boards,now)
  for (const {id} of resorts) {
    if (!/^[a-f0-9]{8}$/.test(id)) throw Error('Invalid catalogue id')
    const file: SnowHistoryFile = { version:1, resortId:id, records:records[id], outlooks:next.outlooks[id] ?? [], operatorReports:next.operatorReports?.[id] }
    publish(id, file)
  }
  publish('coverage',coverage)
  console.log(`Coverage: ${Object.keys(coverage.resorts).length} mountain IDs; ${JSON.stringify(coverage.counts)}`)
}
mkdirSync(dirname(args.state), { recursive: true })
writeFileSync(args.state + '.tmp', encode(next)); renameSync(args.state + '.tmp', args.state)
console.log(`Snow history: ${Object.values(next.records).reduce((n, a) => n + a.length, 0)} reports; ${next.queue.length} pending forecast issues; ${args.capture ? 'saved prospective forecasts' : `${resorts.length} mountain files`}.`)
