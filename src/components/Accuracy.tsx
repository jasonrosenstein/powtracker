import { useEffect, useState } from 'react'
import { BANDS, grades, scoreDay, summarize, type AccuracyDay, type AccuracyIndex, type Result } from '../lib/accuracy.ts'
import type { Row } from '../lib/data.ts'
import { forecastError, historyAmount as amount, historyStamp as stamp } from '../lib/history-display.ts'
import { useAsync } from '../lib/hooks.ts'
import { fetchData, NATIVE, SITE } from '../lib/origin.ts'
import { IconShare } from './icons.tsx'
import { REGIONS } from '../lib/regions.ts'
import { fmtElev, type Units } from '../lib/units.ts'
import './accuracy.css'

interface Props {
  rows: Row[]; query: string; units: Units; setUnits: (units: Units) => void; onOpen: (id: string) => void
}
const searchKey = (s: string) => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const areas = ['Worldwide', 'New England', ...REGIONS]
const newEngland = ['Maine', 'Vermont', 'New Hampshire', 'Massachusetts', 'Connecticut', 'Rhode Island']
const isDate = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s))
const pretty = (s: string) => new Date(s).toLocaleDateString('en-US', {timeZone:'UTC', month:'short',day:'numeric',year:'numeric'})
async function load(name: string, signal: AbortSignal) {
  const res = await fetchData(`history/accuracy/${name}.json`, { signal, cache: 'no-cache' })
  if (!res.ok) throw Error('Missing scorecard')
  const file = await res.json()
  if (file?.version !== 1) throw Error('Unknown scorecard')
  return file
}
function Retry({ retry }: { retry: () => void }) {
  return <p role="status">Couldn’t load these checks. <button className="link-btn" onClick={retry}>Try again</button></p>
}

export default function Accuracy(props: Props) {
  const [retry, setRetry] = useState(0)
  const index = useAsync(async signal => {
    const file: AccuracyIndex = await load('index', signal)
    if (!Array.isArray(file.days) || !file.days.every(d => isDate(d.date)) || !Number.isFinite(Date.parse(file.generated))) throw Error('Invalid dates')
    return file
  }, [retry])
  return <section className="accuracy" aria-label="Forecast accuracy">
    <h1>Storm report card</h1>
    <p>Our 24-hour snowfall forecasts against what nearby stations measured.</p>
    {index.status === 'loading' ? <p role="status">Loading dates…</p> : index.status === 'error' ? <Retry retry={() => setRetry(n => n+1)} /> :
      index.data.days.length ? <Archive {...props} index={index.data} /> : <p>No comparable station windows have been archived yet.</p>}
  </section>
}

function Archive({index, ...props}: Props & {index: AccuracyIndex}) {
  const params = new URLSearchParams(location.hash.slice(1))
  const today = index.generated.slice(0,10)
  const latest = (index.days.find(d => d.date < today && d.matched) ?? index.days.find(d => d.matched) ?? index.days[0]).date
  const [date, setDate] = useState(() => isDate(params.get('accuracy') ?? '') ? params.get('accuracy')! : latest)
  const [area, setArea] = useState(() => areas.find(a => a === params.get('area')) ?? areas[0])
  const [band, setBand] = useState(() => Math.max(0, BANDS.findIndex(b => b === params.get('level'))))
  const [snow, setSnow] = useState(() => params.get('snow') === '1')
  const [end, setEnd] = useState(() => params.get('end') ?? '')
  const [retry, setRetry] = useState(0)
  const available = index.days.some(d => d.date === date)
  const day = useAsync(async signal => {
    if (!available) return null
    const file: AccuracyDay = await load(date, signal)
    if (file.date !== date || !Array.isArray(file.checks) || !file.checks.every(c => c.at.startsWith(date) && c.plots?.length)) throw Error('Wrong scorecard')
    return file
  }, [date, retry])
  useEffect(() => {
    if (!location.hash.startsWith('#accuracy=')) return
    const q = new URLSearchParams({accuracy:date, area, level:BANDS[band]})
    if (snow) q.set('snow','1')
    if (end) q.set('end',end)
    if (props.query) q.set('q',props.query)
    history.replaceState(null, '', `#${q}`)
  }, [date, area, band, snow, end, props.query])
  const file = day.status === 'ready' && day.data?.date === date ? day.data : null
  const times = [...new Set(file?.checks.map(c => c.at.slice(11,16)))].sort()
  const localEnd = (time: string) => new Date(`${date}T${time}:00Z`).toLocaleString('en-US', {
    month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZoneName:'short',
    timeZone: area === 'New England' ? 'America/New_York' : undefined,
  })
  return <>
    <div className="grade-filters">
      <div><label htmlFor="check-date">Ending date · UTC</label><select id="check-date" value={date} onChange={e => { setDate(e.target.value); setEnd('') }}>
        {!available && <option value={date}>Unavailable</option>}
        {index.days.map(d => <option key={d.date} value={d.date}>{pretty(d.date)}{d.date === today ? ' · partial' : ''}</option>)}
      </select></div>
      <div><label htmlFor="check-region">Region</label><select id="check-region" value={area} onChange={e => setArea(e.target.value)}>{areas.map(a => <option key={a}>{a}</option>)}</select></div>
      <div><label htmlFor="check-end">24h ending · UTC</label><select id="check-end" value={end} onChange={e => setEnd(e.target.value)}><option value="">Daily selection</option>
        {end && !times.includes(end) && <option value={end}>Unavailable</option>}
        {times.map(t => <option key={t} value={t}>{t} · {localEnd(t)}</option>)}
      </select></div>
      <div><label htmlFor="check-units">Units</label><select id="check-units" value={props.units} onChange={e => props.setUnits(e.target.value as Units)}><option value="imperial">Inches</option><option value="metric">Centimetres</option></select></div>
    </div>
    <label className="check"><input type="checkbox" checked={snow} onChange={e => setSnow(e.target.checked)} /> Snow events only · at least 1 in (2.54 cm) forecast or reported</label>
    {end && times.includes(end) && <p>24 hours ending {localEnd(end)}.</p>}
    <p className="history-note">Updated {stamp(index.generated)}. {date === today && 'Partial day. '}Late reports and corrections can change results.</p>
    {!available ? <p>This date is outside the available archive. Choose another date.</p> : day.status === 'error' ? <Retry retry={() => setRetry(n => n+1)} /> : !file ? <p role="status">Loading station checks…</p> :
      <Report {...props} generated={index.generated} key={[date,area,snow,end,band,props.query].join(':')} file={file} area={area} snow={snow} end={end} band={band} setBand={setBand} />}
    <details className="grade-method"><summary>How we grade forecasts</summary>
      <p>Each check compares exactly 24 hours of new snow with a forecast archived no later than the start. These are not 3-, 7- or 14-day scores. The date is the end date in UTC, not a single worldwide storm.</p>
      <p>Each station is within 10 km and matched to the nearest forecast elevation within 150 m. Daily selection takes one window per mountain and elevation nearest noon UTC (earlier wins ties). Pick a time to compare identical windows. Never add overlapping days.</p>
      <p>We use the closest elevation, then shortest distance, not the best forecast. If readings in the same band and window differ by more than both 1 inch and 25% of the higher reading, we withhold the grade. Shared stations count once per band, for the nearest eligible mountain in the selection.</p>
      <p>Close means within 1 inch (2.54 cm), before rounding. Bias compares summed forecasts with summed measurements; average miss is the mean absolute error. A measured total of zero has no percentage. We show dry days by default, including forecast snow that never arrived.</p>
      <p>Unknown windows, undated reports, snow depth and model estimates are not observations for grading. Missing reports are never zero. Early dates may have only one retained plot per mountain. The mountain’s history lists individual readings, including other windows.</p>
    </details>
  </>
}

function bias(percent: number | null) {
  if (percent == null) return 'No percentage · zero measured'
  if (Math.abs(percent) < 1e-8) return 'Totals match'
  return `${Math.abs(percent) < 0.5 ? '<1' : Math.round(Math.abs(percent))}% ${percent > 0 ? 'high' : 'low'}`
}
function Report({ file, generated, area, snow, end, band, setBand, rows, query, units, onOpen }: Props & {
  file: AccuracyDay; generated: string; area: string; snow: boolean; end: string; band: number; setBand: (n: number) => void
}) {
  const [shared, setShared] = useState('')
  const [filter, setFilter] = useState('All')
  const [limit, setLimit] = useState(12)
  const words = searchKey(query).split(' ').filter(Boolean)
  const resorts = new Map(rows.filter(row => (area === 'Worldwide' || area === row.region ||
    (area === 'New England' && row.r.cc === 'US' && newEngland.includes(row.r.rg))) && words.every(w => searchKey(row.search).includes(w))).map(row => [row.r.id,row.r]))
  const selected = file.checks.filter(c => resorts.has(c.id) && (!end || end === c.at.slice(11,16)))
  const levels = BANDS.map((_,i) => scoreDay(selected.filter(c => c.band === i), snow))
  const results = levels[band], totals = summarize(results)
  const visible = results.filter(r => filter === 'All' || (filter === 'Unscored' ? r.error == null : r.grade === filter))
  const gradeCount = (label: string) => label === 'All' ? results.length : label === 'Unscored' ? results.length - totals.count : results.filter(r => r.grade === label).length
  const share = async () => {
    if (totals.mae == null) return
    const title = `Powtracker · ${area} · ${BANDS[band]} · ${pretty(file.date)}`
    const text = [
      `24h ending ${end || 'at station reporting times'} UTC${snow ? ' · snow events only' : ''}${query ? ` · search: ${query}` : ''}`,
      `${amount(totals.forecast,units)} forecast vs ${amount(totals.measured,units)} measured across ${totals.count} mountains. ${bias(totals.biasPercent)}. Average miss: ${amount(totals.mae,units)}.`,
      [...grades,'Unscored'].map(label => `${label}: ${gradeCount(label)}`).join(' · '),
      'Close = within 1 inch. Nearby stations, not resort-wide totals.',
      `${generated.startsWith(file.date) ? 'Partial day. ' : ''}Updated ${stamp(generated)}.`,
      'Largest absolute differences:',
      ...results.filter(r => r.error != null).slice(0,3).map(r => `${resorts.get(r.id)!.n}: ${amount(r.plots[0].forecast!.cm,units)} forecast / ${amount(r.plots[0].measuredCm,units)} measured`),
    ].join('\n')
    const url = NATIVE ? SITE + location.hash : location.href
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({title, text:`${title}\n${text}`, url})
      else { await navigator.clipboard.writeText(`${title}\n${text}\n${url}`); setShared('Report and link copied.') }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setShared('Couldn’t share. Copy the report link from the address bar.')
    }
  }
  return <>
    {query && <p>Results filtered by “{query}”.</p>}
    <div className="seg is-grow" aria-label="Forecast elevation" role="group">{BANDS.map((b,i) => <button key={b} aria-pressed={i === band} onClick={() => setBand(i)}>{b}<small>{summarize(levels[i]).count} scored</small></button>)}</div>
    <div className="grade-summary" aria-live="polite">
      {totals.mae == null ? <><h2>No {BANDS[band].toLowerCase()} scores</h2><p>No eligible matches for this selection. Try another elevation or date.</p></> : <>
        <h2>{BANDS[band]} · {bias(totals.biasPercent)}</h2>
        <p><strong>{amount(totals.forecast, units)}</strong> forecast vs <strong>{amount(totals.measured, units)}</strong> measured across {totals.count} {totals.count === 1 ? 'mountain' : 'mountains'}.</p>
        <p>Average miss: <b>{amount(totals.mae, units)}</b> per mountain.</p>
        {totals.count < 5 && <p>Small sample. These results may not represent the region.</p>}
        <button className="grade-share" onClick={share}><IconShare /> Share report</button>
        {shared && <p role="status">{shared}</p>}
      </>}
    </div>
    {results.length > 0 && <>
      <div className="grade-toggle" role="group" aria-label="Filter grades">{['All', ...grades, 'Unscored'].map(label => {
        const count = gradeCount(label)
        return <button key={label} disabled={!count} aria-pressed={filter === label} onClick={() => {setFilter(label); setLimit(12)}}>{label} {count}</button>
      })}</div>
      <p className="history-note">Close = within 1 inch (2.54 cm). Largest misses first. Tap a mountain for evidence.</p>
      <div className="grade-list">{visible.slice(0,limit).map(r => {
        const resort = resorts.get(r.id)!
        return <Evidence key={r.id} name={resort.n} region={resort.rg || resort.co} r={r} units={units} onOpen={onOpen} />
      })}</div>
      {visible.length > limit && <button className="link-btn" onClick={() => setLimit(n => n + 20)}>Show more ({visible.length-limit} remaining)</button>}
    </>}
  </>
}
function Evidence({r, name, region, units, onOpen}: {r: Result; name: string; region: string; units: Units; onOpen: Props['onOpen']}) {
  const p = r.plots[0], f = p.forecast
  return <details>
    <summary><span><strong>{name}</strong> · {region}</span>
      <b>{r.grade}{r.error != null && ` · ${forecastError(r.error, units)}`}</b>
      <span>{f ? `${amount(f.cm,units)} forecast` : 'No forecast match'} · {p.conflict ? `${r.plots.length} reports disagree` : `${amount(p.measuredCm,units)} measured`}</span>
    </summary>
    <div className="grade-source">
      <p>Window: {stamp(p.start!)} to {stamp(r.at)}</p>
      {f && <p>Forecast saved {stamp(f.issuedAt)} at {fmtElev(f.elevationM,units)}.</p>}
      {r.plots.map((s,i) => <p key={i}><strong>{amount(s.measuredCm,units)}</strong> · {s.site} · {fmtElev(s.elevationM!,units)}{s.distanceKm != null && ` · ${s.distanceKm} km away`} · {s.url && /^https?:\/\//i.test(s.url) ? <a href={s.url} target="_blank" rel="noreferrer">{s.source}</a> : s.source}</p>)}
      {r.grade === 'Shared station' && <p>Counted at a nearer mountain, not included twice.</p>}
      {p.conflict && <p>No score. Stations disagree for this elevation and window.</p>}
      <button className="link-btn" onClick={() => onOpen(r.id)}>Open mountain history</button>
    </div>
  </details>
}
