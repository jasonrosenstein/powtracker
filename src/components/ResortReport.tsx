import type { Async } from '../lib/hooks.ts'
import { reportAge, reportLabels, reportAmount, type PublishedReport, type Reading, type ReportFile, type ReportMetric } from '../lib/reports.ts'
import { fmtSnow, fmtTemp, type Units } from '../lib/units.ts'
import { areaSummary, sameDayArea, type AreaReport } from '../lib/area-reports.ts'
import { useReportClock } from './DailyRuns.tsx'

const dateLabel = (at: string, timeZone?: string) => new Date(at).toLocaleString(undefined,{timeZone,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'})
const keys = Object.keys(reportLabels) as ReportMetric[]
function timeLabel({at,zone}: Reading) {
  if (!at || reportAge(at)==='unknown') return 'Report time not confirmed'
  return `${reportAge(at)==='older' ? 'Older report' : 'Reported'} · ${dateLabel(at,zone)}`
}
function fields(r:Reading) {return keys.filter(k=>r.values[k]!==undefined)}
function label(k: ReportMetric,r: Reading) {return k==='recent' && r.snowDate ? `New snow · ${r.snowDate} (period not stated)` : reportLabels[k]}

export function ReportFacts({reading,report,units,skip}:{reading:Reading;report:PublishedReport;units:Units;skip?:ReportMetric}) {
  const surface = reading.surface ?? report.surface
  return <>
    {reading.conflict && <p className="notice">The resort’s snowfall totals disagree. Not used for rankings.</p>}
    <dl className="facts num">
      {fields(reading).filter(key=>key!==skip).map(key=><div key={key}><dt>{key==='depth' && reading.depthMax ? 'Base depth' : label(key,reading)}</dt><dd>{reportAmount(key,reading,units)}</dd></div>)}
      {reading.temperatureC!=null && <div><dt>Base temp</dt><dd>{fmtTemp(reading.temperatureC,units)}</dd></div>}
      {reading.midC!=null && <div><dt>Mid temp</dt><dd>{fmtTemp(reading.midC,units)}</dd></div>}
      {reading.summitC!=null && <div><dt>Summit temp</dt><dd>{fmtTemp(reading.summitC,units)}</dd></div>}
      {reading.wind && <div><dt>Wind</dt><dd>{reading.wind}</dd></div>}
      {reading.lifts && <div><dt>Lifts open</dt><dd>{reading.lifts.open} / {reading.lifts.total}</dd></div>}
      {reading.trails && <div><dt>Trails open</dt><dd>{reading.trails.open} / {reading.trails.total}</dd></div>}
    </dl>
    {(reading.sky || surface || reading.secondary || reading.snowmakingHours) && <p>{[reading.sky && `Reported weather: ${reading.sky}`, surface && `Surface: ${surface}`,reading.secondary && `Secondary: ${reading.secondary}`,reading.snowmakingHours && `Snowmaking in past ${reading.snowmakingHours}h`].filter(Boolean).join(' · ')}</p>}
    {reading.alert && <p className="notice"><b>Operator alert at report time:</b> {reading.alert}</p>}
    <p className="hint"><a href={report.url} target="_blank" rel="noreferrer">{report.source}</a> · {report.manual ? 'Manually verified' : 'Powtracker checked'} {dateLabel(report.checked,reading.zone)}</p>
  </>
}

export function PublishedReadings({items,units}:{items:PublishedReport[];units:Units}) {
  const operator=items.some(x=>x.kind==='operator')
  const rows=items.flatMap(report=>report.readings.map(reading=>({report,reading}))).filter(x=>fields(x.reading).length)
    .sort((a,b)=> (a.report.kind===b.report.kind ? 0 : a.report.kind==='operator' ? -1 : 1) || (Date.parse(b.reading.at??'')||0)-(Date.parse(a.reading.at??'')||0))
  if (!rows.length) return <p className="status">No resort-reported snow total in this update.</p>
  const {reading,report}=rows[0], first=fields(reading)[0], rain=rows.some(x=>x.reading.values.rainToday)
  return <section className="chart-card recent" aria-label="Published mountain report">
    <header><h3>{operator ? 'Resort snow report' : 'Local station report'}</h3><p>{timeLabel(reading)}</p></header>
    <ul className="measured"><li><strong className="num">{reportAmount(first,reading,units)}</strong><span><b>{label(first,reading)}</b> · {reading.place}</span></li></ul>
    <ReportFacts reading={reading} report={report} units={units} skip={first}/>
    <p className="hint">{!operator && 'No operator snow total in this update. '}{!rain ? (reading.sky && /rain|drizzle/i.test(reading.sky) ? 'Rain reported; amount not given.' : 'Rainfall not reported.') : 'Gauge amount, not a mountain-wide rain total.'}</p>
    {rows.length>1 && <details className="data"><summary>Other totals and measuring sites ({rows.length-1})</summary>
      {rows.slice(1).map(({report:r,reading:obs},i)=><div key={`${r.url}-${i}`}>
        <p><b>{obs.place}</b> · {timeLabel(obs)}</p>
        <ReportFacts reading={obs} report={r} units={units}/>
      </div>)}
    </details>}
  </section>
}
export function AreaCredits({area}:{area:AreaReport}) {
  return <span>Filtered snapshot from <a href={area.url} target="_blank" rel="noreferrer">LiftRadar (liftradar.eu)</a> · <a href={area.licence} target="_blank" rel="noreferrer">CC BY 4.0</a>
    {area.credits.map(url=><span key={url}> · <a href={url} target="_blank" rel="noreferrer">{new URL(url).hostname.replace(/^www\./,'')}</a></span>)}</span>
}

export function AreaSnapshot({area,units,now}:{area:AreaReport;units:Units;now:number}) {
  const {slopes,lifts,mountainCm,valleyCm,zone}=area
  return <section className="chart-card recent" aria-label="Regional snapshot">
    <header><h3>Regional snapshot · {dateLabel(area.sourceChecked,zone)}</h3>
      <p>LiftRadar checked at this time. Operator update time unknown.</p></header>
    <dl className="facts num">
      {slopes && <div><dt>Slopes reported open</dt><dd>{slopes.open} / {slopes.total}</dd></div>}
      {lifts && <div><dt>Lifts reported open</dt><dd>{lifts.open} / {lifts.total}</dd></div>}
      {mountainCm!=null && <div><dt>Mountain depth</dt><dd>{fmtSnow(mountainCm,units)}</dd></div>}
      {valleyCm!=null && <div><dt>Valley depth</dt><dd>{fmtSnow(valleyCm,units)}</dd></div>}
    </dl>
    {(slopes || lifts) && !areaSummary(area,now) && <p className="notice">Earlier today, not current operating status.</p>}
    <p className="hint">Powtracker checked {dateLabel(area.checked,zone)}. <AreaCredits area={area}/></p>
  </section>
}

export function ResortReport({id,units,data}:{id:string;units:Units;data:Async<ReportFile>}) {
  const now=useReportClock()
  if (data.status==='loading') return <p className="status">Loading published mountain reports…</p>
  if (data.status==='error') return <p className="status">The mountain reports could not be loaded. Forecasts below are separate.</p>
  const failed = data.data.failed?.[id]
  const checked=data.data.checked?.[id]
  const area=sameDayArea(data.data.areas?.resorts[id],now)
  const items=data.data.resorts[id]??[]
  return <>{failed && <p className="notice">Couldn’t refresh the <a href={failed} target="_blank" rel="noreferrer">operator report</a>{checked && ` at ${dateLabel(checked)}`}. Saved readings are historical. Current openings are unknown from this report.</p>}
    {(!area || items.length>0) && <PublishedReadings items={items} units={units}/>}
    {area && <AreaSnapshot area={area} units={units} now={now}/>}</>
}
