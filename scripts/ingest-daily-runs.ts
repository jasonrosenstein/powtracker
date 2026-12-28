import { rename, writeFile } from 'node:fs/promises'
import { boardUrl, runBoards } from '../src/lib/run-boards.ts'
import { currentReport, type DailyBoard } from '../src/lib/daily-runs.ts'
import { parseRuns } from '../src/lib/operator-runs.ts'

async function get(url: string) {
  const response = await fetch(url, {
    redirect: 'error', signal: AbortSignal.timeout(18_000), headers: { 'User-Agent': 'MountainReportReader/1.0' },
  })
  if (!response.ok || !response.body) throw Error(`HTTP ${response.status}`)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 5_000_000) throw Error('Oversize board')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

const out = process.argv[2] ?? 'public/data/daily-runs.json'
const boards: Record<string, DailyBoard> = {}
const remaining = [...runBoards]
let current = 0
async function collect() {
  while (remaining.length) {
    const board = remaining.shift()!
    let result
    try {
      result = parseRuns(board, await get(boardUrl(board)))
    } catch (error) {
      console.warn(board.name, error instanceof Error ? error.message : 'Unavailable')
      result = { stamp: null, runs: null }
    }
    const report = { checked: new Date().toISOString(), ...result }
    boards[board.ids[0]] = report
    const today = currentReport(board, report, Date.now())
    if (today) current++
    console.log(board.name, today?.headline ?? 'No current list', report.stamp, report.checked)
  }
}

await Promise.all(Array.from({ length: 3 }, collect))
const temp = `${out}.${process.pid}.tmp`
await writeFile(temp, JSON.stringify({ version: 1, boards }) + '\n', { flag: 'wx' })
await rename(temp, out)
console.log(`${current}/${runBoards.length} boards returned same-day named lists`)
if (!current) process.exitCode = 1
