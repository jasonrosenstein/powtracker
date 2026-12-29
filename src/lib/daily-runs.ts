import { runBoards, type Board } from './run-boards.ts'

export interface NamedRun {
  id: string
  name: string
  area: string
  label: string
  note: string
}

export interface DailyBoard {
  checked: string
  stamp: string | null
  runs: NamedRun[] | null
  serviceDate?: string
}

export const categories = {
  open: 'Open', noted: 'Open with notes', partial: 'Partial / restricted',
  hold: 'Delayed / on hold', scheduled: 'Scheduled', closed: 'Closed', unknown: 'Other / unknown',
}
export type Category = keyof typeof categories

export function category(run: Pick<NamedRun, 'label' | 'note'>): Category {
  const label = run.label.trim().toLowerCase()
  const note = run.note.toLowerCase()
  if (/^closed(?: \(opens tomorrow\)| - race \/ event in-progress)?$/.test(label)) return 'closed'
  if (/^(?:delayed|hold|on hold|wind hold|weather hold)$/.test(label)) return 'hold'
  if (/^(?:scheduled|in preparation|preparation)$/.test(label)) return 'scheduled'
  if (label === 'open' && /\b(closed|not open)\b/.test(note)) return 'unknown'
  if (label === 'open' && /\b(delay(?:ed)?|hold)\b/.test(note)) return 'hold'
  if (label === 'open' && /\b(scheduled|opens tomorrow|in preparation)\b/.test(note)) return 'scheduled'
  if (/\b(only|partial(?:ly)?|restricted|lower open|upper open|ski[- ]school|race training)\b/.test(`${label} ${note}`)) return 'partial'
  if (label !== 'open') return 'unknown'
  return note.trim() ? 'noted' : 'open'
}

export function instant(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/.test(value)) return NaN
  const day = value.slice(0, 10)
  const midnight = Date.parse(day)
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day) return NaN
  return Date.parse(value.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'))
}

export function localDay(time: number, zone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short' }).format(time)
}

export function localTime(value: string, zone: string) {
  return new Date(instant(value)).toLocaleString('en-US', {
    timeZone: zone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })
}

export function distinctRuns(rows: unknown): NamedRun[] | null {
  if (!Array.isArray(rows) || !rows.length) return null
  const distinct = new Map<string, NamedRun>()
  for (const row of rows) {
    if (!row || ![row.id, row.name, row.area, row.label, row.note].every(value => typeof value === 'string') || !row.id.trim() || !row.name.trim()) return null
    const { id, name, area, label, note } = row
    const run = { id, name, area, label, note }
    const previous = distinct.get(id)
    if (previous && JSON.stringify(previous) !== JSON.stringify(run)) return null
    distinct.set(id, run)
  }
  return [...distinct.values()].sort((left, right) => left.name.localeCompare(right.name) || left.area.localeCompare(right.area) || left.id.localeCompare(right.id))
}

export function readSnapshot(value: unknown): Map<string, DailyBoard> {
  const result = new Map<string, DailyBoard>()
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 || !('boards' in value)) return result
  const boards = value.boards
  if (!boards || typeof boards !== 'object' || Array.isArray(boards)) return result
  for (const board of runBoards) {
    const key = board.ids[0]
    const report = (boards as Record<string, DailyBoard>)[key]
    if (!Number.isFinite(instant(report?.checked))) continue
    result.set(key, { checked: report.checked, stamp: Number.isFinite(instant(report.stamp)) ? report.stamp : null,
      serviceDate: report.serviceDate, runs: distinctRuns(report.runs) })
  }
  return result
}

export function currentReport(board: Board, report: DailyBoard | undefined, now: number) {
  if (!report?.runs?.length || !report.stamp) return null
  const checked = instant(report.checked), stamp = instant(report.stamp)
  if (!(stamp <= checked && checked <= now)) return null
  const day = localDay(now, board.zone)
  if (localDay(checked, board.zone) !== day || localDay(stamp, board.zone) !== day) return null
  if (report.serviceDate !== undefined && report.serviceDate !== day) return null
  const counts = { open: 0, noted: 0, partial: 0, hold: 0, scheduled: 0, closed: 0, unknown: 0 }
  for (const run of report.runs) counts[category(run)]++
  const total = report.runs.length
  const marked = counts.open + counts.noted
  const ratio = marked || counts.closed === total ? `${marked}/${total}` : null
  const scope = board.scope ? `${board.scope} · ` : ''
  const label = ratio ? `${scope}${ratio} marked open${counts.noted ? ` (${counts.noted} with notes)` : ''}` : ''
  const headline = ratio ? `${marked} of ${total} named runs marked open` : `${total} named runs · No confirmed open count`
  return { runs: report.runs, counts, label, headline: scope + headline, stamp: report.stamp, checked: report.checked }
}

export function latestBoard(board: Board, saved: DailyBoard | undefined, live: DailyBoard | undefined, now: number) {
  if (!live || !currentReport(board, live, now)) return saved
  if (!saved || !currentReport(board, saved, now)) return live
  const difference = instant(live.stamp) - instant(saved.stamp)
  if (difference === 0 && JSON.stringify(live.runs) !== JSON.stringify(saved.runs)) return { ...live, runs: null }
  return difference >= 0 ? live : saved
}
