import { useState } from 'react'
import { useAsync } from '../lib/hooks.ts'
import { fetchData } from '../lib/origin.ts'
import type { SnowHistoryFile, SnowHistoryRecord } from '../lib/snow-history.ts'
import { fmtElev, type Units } from '../lib/units.ts'
import { forecastError, historyAmount as amount, historyStamp as stamp } from '../lib/history-display.ts'
import { ReportFacts } from './ResortReport.tsx'
import { reportAmount } from '../lib/reports.ts'
import { PastOutlooks } from './PastOutlooks.tsx'

const PERIOD: Record<SnowHistoryRecord['period'], string> = {
  '24h': '24-hour snowfall', '72h': '72-hour snowfall', 'report-day': 'Snow on the report day',
  overnight: 'Overnight snowfall', '12h': '12-hour snowfall', '48h': '48-hour snowfall',
  '7d': '7-day snowfall', 'since-close': 'Snow since lifts closed', storm: 'Storm snowfall', unstated: 'Snowfall · period not stated',
}

function Entry({ record: r, units }: { record: SnowHistoryRecord; units: Units }) {
  const f = r.forecast
  const error = f && !r.conflict ? f.cm - r.measuredCm : null
  const site = [r.site, r.elevationM != null ? fmtElev(r.elevationM, units) : null, r.distanceKm != null ? `${r.distanceKm} km from resort` : null].filter(Boolean).join(' · ')
  return <li>
    <b>{PERIOD[r.period]}</b> <span className="history-time">· <time dateTime={r.at}>{stamp(r.at)}</time></span>
    <dl className="history-values">
      <div><dt>Measured</dt><dd>{amount(r.measuredCm, units)}</dd></div>
      <div><dt>Forecast</dt><dd>{f ? amount(f.cm, units) : 'Not scored'}</dd></div>
      {error !== null && <div><dt>Forecast error</dt><dd>{forecastError(error, units)}</dd></div>}
    </dl>
    <p>{r.kind === 'operator' ? 'Resort report' : 'Station'}: {site}{r.source && <> · {r.url && /^https?:\/\//i.test(r.url) ? <a href={r.url} target="_blank" rel="noreferrer">{r.source}</a> : r.source}</>}</p>
    {r.conflict && <p>Not scored: stations disagree for this 24-hour window and elevation band.</p>}
    {r.snowDate && <p>Source’s local snowfall date: {r.snowDate}</p>}
    {f && <p>Forecast saved {stamp(f.issuedAt)} at {fmtElev(f.elevationM, units)}.{r.start && ` Measurement window began ${stamp(r.start)}.`}</p>}
  </li>
}

export function SnowHistory({ resortId, units, initialWindow, initialLevel }: { resortId: string; units: Units; initialWindow: number; initialLevel: number }) {
  const [attempt, setAttempt] = useState(0)
  const [matchedOnly, setMatchedOnly] = useState(false)
  const [limit, setLimit] = useState(10)
  const [reportLimit,setReportLimit] = useState(7)
  const state = useAsync(async signal => {
    const response = await fetchData(`history/${encodeURIComponent(resortId)}.json`, { signal })
    if (!response.ok) throw Error('Could not load history')
    const file = await response.json()
    if (file?.version !== 1 || file.resortId !== resortId || !Array.isArray(file.records) || !Array.isArray(file.outlooks)) throw Error('Unexpected history file')
    return file as SnowHistoryFile
  }, [resortId, attempt])
  const records = state.status === 'ready' ? state.data.records : []
  const reports = state.status === 'ready' ? state.data.operatorReports ?? [] : []
  const matched = records.filter(r => r.forecast != null && !r.conflict)
  const meanError = matched.length ? matched.reduce((sum, r) => sum + Math.abs(r.forecast!.cm - r.measuredCm), 0) / matched.length : null
  const rows = matchedOnly ? matched : records
  return <>
    {reports.length>0 && <section className="chart-card recent" aria-label="Resort report history">
      <header><h3>Resort report history</h3><p>At the time of each report. Snowfall periods can overlap. Missing dates are unknown.</p></header>
      {reports.slice(0,reportLimit).map(report=>{
        const reading=report.readings[0]
        const when=new Date(reading.at!).toLocaleString(undefined,{timeZone:reading.zone,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'})
        return <details className="data" key={`${report.source}-${reading.at}-${reading.place}-${reading.level}`}>
          <summary>{when} · {reading.place}{reading.values.day && ` · 24h ${reportAmount('day',reading,units)}`}{reading.values.depth && ` · Depth ${reportAmount('depth',reading,units)}`}</summary>
          <ReportFacts report={report} reading={reading} units={units}/>
        </details>
      })}
      {reports.length>reportLimit && <button type="button" className="link-btn" onClick={()=>setReportLimit(value=>value+14)}>Older resort reports ({reports.length-reportLimit})</button>}
    </section>}
    {state.status === 'ready' && <PastOutlooks runs={state.data.outlooks ?? []} units={units} initialWindow={initialWindow} initialLevel={initialLevel} />}
    <section className="chart-card snow-history" aria-label="Snowfall history and forecast accuracy">
    <header><h3>Measured snowfall history</h3><p>Measured new snow over the past year, newest report first. Snow depth and changes in snow depth are not snowfall.</p></header>
    {state.status === 'loading' ? <p role="status">Loading snowfall history…</p> : state.status === 'error' ?
      <p role="status">Snowfall history couldn’t be loaded. <button type="button" className="link-btn" onClick={() => setAttempt(n => n + 1)}>Try again</button></p> :
      records.length === 0 ? <p>No measured snowfall reports have been archived for this mountain yet. That does not mean no snow fell.</p> : <>
        <h4>24-hour forecast checks</h4>
        {meanError !== null ? <p>Off by <strong>{amount(meanError, units)}</strong> on average across {matched.length} matched 24-hour {matched.length === 1 ? 'reading' : 'readings'} (absolute error).</p> : <p>No forecast checks yet. Measurements stay in the history even without a matching forecast.</p>}
        <p className="history-note">We compare a forecast saved before the 24-hour period began with a station’s new-snow reading for that same period, at a similar elevation. This checks 24-hour snowfall, not the full 7-day outlook.</p>
        {matched.length > 0 && <label className="check"><input type="checkbox" checked={matchedOnly} onChange={e => { setMatchedOnly(e.target.checked); setLimit(10) }} /> Only reports with a forecast check</label>}
        <ol className="history-list">{rows.slice(0, limit).map(r => <Entry key={JSON.stringify([r.at, r.site, r.source, r.period, r.kind, r.elevationM])} record={r} units={units} />)}</ol>
        {rows.length > limit && <button type="button" className="link-btn" onClick={() => setLimit(n => n + 10)}>Show older reports ({rows.length - limit} remaining)</button>}
      </>}
  </section></>
}
