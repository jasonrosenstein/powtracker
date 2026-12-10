import { useState } from 'react'
import { OUTLOOK_DAYS, type SnowOutlook } from '../lib/outlook-history.ts'
import { fmtElev, type Units } from '../lib/units.ts'
import { forecastError, historyAmount, historyStamp } from '../lib/history-display.ts'

const levels = ['Base', 'Mid', 'Summit']

export function PastOutlooks({ runs, units, initialWindow, initialLevel }: { runs: SnowOutlook[]; units: Units; initialWindow: number; initialLevel: number }) {
  const [wi, setWindow] = useState(initialWindow), [li, setLevel] = useState(initialLevel), [limit, setLimit] = useState(5)
  const [checkedOnly, setCheckedOnly] = useState(false)
  const checked = runs.filter(r => r.checks?.[li]?.[wi] != null && r.cm[li][wi] != null)
  const rows = checkedOnly && checked.length ? checked : runs
  const meanError = checked.length ? checked.reduce((sum, r) => sum + Math.abs(r.cm[li][wi]! - r.checks![li][wi]!.cm), 0) / checked.length : null
  return <section className="chart-card snow-history" aria-label="Past outlooks">
    <header><h3>Past forecasts: how close were we?</h3><p>The original rankings forecast, saved once per issue day for 45 days. New forecasts never replace an old prediction.</p></header>
    {!runs.length ? <p>No rankings forecasts have been archived for this mountain yet.</p> : <>
      <div className="history-filters">
        <div><label htmlFor="history-period">Forecast period</label><select id="history-period" value={wi} onChange={e => setWindow(Number(e.target.value))}>{OUTLOOK_DAYS.map((d, i) => <option key={d} value={i}>{d} days</option>)}</select></div>
        <div><label htmlFor="history-level">Elevation</label><select id="history-level" value={li} onChange={e => setLevel(Number(e.target.value))}>{levels.map((l, i) => <option key={l} value={i}>{l}</option>)}</select></div>
      </div>
      {meanError == null ? <p>No verified {OUTLOOK_DAYS[wi]}-day totals at this elevation yet.</p> : <>
        <p>The {OUTLOOK_DAYS[wi]}-day outlook was off by <strong>{historyAmount(meanError, units)}</strong> on average across {checked.length} verified {checked.length === 1 ? 'forecast' : 'forecasts'} (absolute error).</p>
        <label className="check"><input type="checkbox" checked={checkedOnly} onChange={e => { setCheckedOnly(e.target.checked); setLimit(5) }} /> Only verified outlooks</label>
      </>}
      <ol className="history-list">{rows.slice(0, limit).map(run => {
        const cm = run.cm[li][wi], actual = run.checks?.[li]?.[wi]
        const start = run.startSec == null ? null : run.startSec * 1000
        const end = start == null ? null : start + OUTLOOK_DAYS[wi] * 86_400_000
        const eligible = start != null && Date.parse(run.savedAt) < start + 3_600_000
        const status = cm == null ? 'Forecast unavailable' : !eligible ? 'Not scored · timing unverified' : end! > Date.now() ? 'Period not finished' : 'No complete measurement'
        return <li key={run.issuedAt}>
          <b>{OUTLOOK_DAYS[wi]}-day forecast</b> · {levels[li]} ({fmtElev(run.elevationM[li], units)})
          <p>Issued <time dateTime={run.issuedAt}>{historyStamp(run.issuedAt)}</time></p>
          <dl className="history-values">
            <div><dt>Forecast</dt><dd>{cm == null ? 'Unavailable' : historyAmount(cm, units)}</dd></div>
            <div><dt>Measured</dt><dd>{actual ? historyAmount(actual.cm, units) : status}</dd></div>
            {actual && cm != null && <div><dt>Forecast error</dt><dd>{forecastError(cm - actual.cm, units)}</dd></div>}
          </dl>
          {actual && <p>Measured at {actual.site} ({fmtElev(actual.elevationM, units)}) · {actual.source}</p>}
          {end != null && start != null && <p>Window: {historyStamp(new Date(start).toISOString())} – {historyStamp(new Date(end).toISOString())}</p>}
        </li>
      })}</ol>
      {rows.length > limit && <button type="button" className="link-btn" onClick={() => setLimit(n => n + 10)}>Show earlier forecasts</button>}
      <p className="history-note">A check requires a forecast saved in its opening hour and measured snowfall for every 24 hours of the same window from one station within 150 m of the forecast elevation. A gap is never counted as zero.</p>
    </>}
  </section>
}
