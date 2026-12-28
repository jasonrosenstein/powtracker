import { useEffect, useMemo, useState } from 'react'
import { categories, category, currentReport, latestBoard, localTime, readSnapshot, type Category, type DailyBoard } from '../lib/daily-runs.ts'
import { useAsync } from '../lib/hooks.ts'
import { STATUS_POLL_MS } from '../lib/operator-board.ts'
import { fetchData } from '../lib/origin.ts'
import { boardUrl, runBoards, type Board } from '../lib/run-boards.ts'

export function useDailyRuns() {
  const snapshot = useAsync(async signal => {
    const response = await fetchData('daily-runs.json', { signal, cache: 'no-cache' })
    if (!response.ok) throw Error('Daily snapshot unavailable')
    return readSnapshot(await response.json())
  }, [], STATUS_POLL_MS)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let timer: number
    const tick = () => {
      window.clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      timer = window.setTimeout(tick, 60_000 - time % 60_000)
    }
    tick()
    window.addEventListener('pageshow', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pageshow', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  return useMemo(() => {
    const time = Math.max(now, Date.now())
    const saved = snapshot.status === 'ready' ? snapshot.data : null
    const labels = new Map<string, string>()
    for (const board of runBoards) {
      const report = currentReport(board, saved?.get(board.ids[0]), time)
      if (report?.label) for (const id of board.ids) labels.set(id, report.label)
    }
    return { labels, saved, time, loading: snapshot.status === 'loading' }
  }, [snapshot, now])
}

type DailyData = ReturnType<typeof useDailyRuns>
const groups = Object.keys(categories) as Category[]

export function RunReport({ board, data, live, compact = false }: {
  board: Board; data: DailyData; live?: DailyBoard; compact?: boolean
}) {
  const [filter, setFilter] = useState<Category | 'all' | null>(null)
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
  const time = Math.max(data.time, Date.now())
  const source = latestBoard(board, data.saved?.get(board.ids[0]), live, time)
  const report = currentReport(board, source, time)
  const counts = report?.counts
  const active = groups.filter(group => counts?.[group])
  const selected = filter && (filter === 'all' || counts?.[filter]) ? filter : active[0] ?? 'all'
  const query = search.trim().toLowerCase()
  const matches = report?.runs.filter(run => query ? `${run.name} ${run.area}`.toLowerCase().includes(query)
    : selected === 'all' || category(run) === selected) ?? []
  const display = query || expanded ? matches : matches.slice(0, 3)
  return <div className="run-report">
    {report && counts ? <>
      <strong className="num">{report.headline}</strong>
      {counts.noted > 0 && <p>{counts.open} without notes · {counts.noted} with notes</p>}
      {compact && <p>{active.filter(group => !['open', 'noted', 'closed'].includes(group)).map(group => `${counts[group]} ${categories[group].toLowerCase()}`).join(' · ')}</p>}
      {!compact && <>
        <label>Search all named runs or areas<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <div className="run-filters" role="group" aria-label="Run status">
          {([...active, 'all'] as const).map(group => <button key={group} type="button" aria-pressed={!query && selected === group}
            onClick={() => { setFilter(group); setSearch(''); setExpanded(true) }}>
            {group === 'all' ? `All (${report.runs.length})` : `${categories[group]} (${counts[group]})`}
          </button>)}
        </div>
        <p role="status">{matches.length ? `Showing ${display.length} of ${matches.length} ${query ? 'search results' : 'matching runs'}` : 'No runs match this search.'}</p>
        <ul className="rows">{display.map(run => <li key={run.id}>
          <div><b>{run.name}</b>{run.area && <span>{run.area}</span>}</div>
          <div>{run.label || 'Not reported'}{run.note && <span>{run.note}</span>}</div>
        </li>)}</ul>
        {!query && matches.length > 3 && <button className="ghost-btn" type="button" onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show fewer runs' : `Show all ${matches.length} matching runs`}
        </button>}
      </>}
    </> : <p>{data.loading && !source ? 'Loading run report…' : 'No verified run count for today. This does not mean closed.'}</p>}
    <div className="muted">
      <div>{source?.stamp ? `Board timestamp: ${localTime(source.stamp, board.zone)}` : 'Board timestamp unavailable'}</div>
      <div>{source ? `Powtracker checked: ${localTime(source.checked, board.zone)}` : 'No check available'}</div>
      <a href={boardUrl(board)} target="_blank" rel="noreferrer">Operator report</a> · Conditions can change.
    </div>
  </div>
}

export function DailyRuns({ board, live }: { board: Board; live?: DailyBoard }) {
  const data = useDailyRuns()
  return <section className="chart-card" aria-label="Daily run report">
    <header><h3>Runs reported open</h3><p>Operator snapshot, not a live guarantee. Partial openings and holds are separate.</p></header>
    <RunReport board={board} data={data} live={live} />
  </section>
}
