import { distinctRuns, instant, type NamedRun } from './daily-runs.ts'
import type { Board } from './run-boards.ts'

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid board object')
  return value as Record<string, unknown>
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw Error('Missing board rows')
  return value
}

const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

export function parseOperatorRuns(board: Board, value: unknown) {
  const doc = object(value)
  let stamp: number
  if (board.domain) {
    if (doc.IsSuccessful !== true || doc.ResortId !== board.identity) throw Error('Unverified resort')
    const date = /^\/Date\((\d+)\)\/$/.exec(text(doc.Date))
    stamp = date ? Number(date[1]) : NaN
  } else {
    if (doc.Name !== (board.feedName ?? board.name)) throw Error('Unexpected resort name')
    stamp = instant(doc.LastUpdate)
  }
  const rows: NamedRun[] = []
  for (const part of array(board.domain ? doc.GroomingAreas : doc.MountainAreas)) {
    const area = object(part)
    if (!board.domain && /^(Uphill Travel|Alpine Touring & Snowshoeing|Boundary Access Gates|Snowshoe Trails|Nordic)$/i.test(text(area.Name))) continue
    for (const item of array(area.Trails)) {
      const trail = object(item)
      if (!Number.isSafeInteger(trail.Id) || !text(trail.Name)) throw Error('Unidentified run')
      if (trail.TrailInfo != null && typeof trail.TrailInfo !== 'string') throw Error('Invalid trail note')
      if (trail.IsTrailWork != null && typeof trail.IsTrailWork !== 'boolean') throw Error('Invalid work flag')
      const label = board.domain
        ? (trail.IsOpen === true ? 'Open' : trail.IsOpen === false ? 'Closed' : 'Not reported')
        : text(trail.Status) || 'Not reported'
      const summary = text(trail.TrailSummary)
      const note = [trail.IsTrailWork === true && 'Trail work', text(trail.TrailInfo), summary !== '--' && summary].filter(Boolean).join(' · ')
      rows.push({ id: String(trail.Id), name: text(trail.Name), area: text(area.Name), label, note })
    }
  }
  const runs = distinctRuns(rows)
  if (!runs) throw Error(rows.length ? 'Conflicting trail identity' : 'No named trail status supplied')
  return { stamp: Number.isFinite(stamp) ? new Date(stamp).toISOString() : null, runs }
}

export function parseRuns(board: Board, body: string) {
  if (!board.domain) return parseOperatorRuns(board, JSON.parse(body))
  const match = /\bFR\.TerrainStatusFeed\s*=\s*(\{[^<]*?\})\s*;\s*(?:<\/script>|\r?\n)/.exec(body)
  if (!match) throw Error('Missing terrain board')
  return parseOperatorRuns(board, JSON.parse(match[1]))
}
