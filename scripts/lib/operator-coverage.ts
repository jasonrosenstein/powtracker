import { currentReport, instant, type DailyBoard } from '../../src/lib/daily-runs.ts'
import { boardByResort } from '../../src/lib/run-boards.ts'
import { sameDayArea } from '../../src/lib/area-reports.ts'
import type { PublishedReport, ReportFile } from '../../src/lib/reports.ts'
import type { SnowHistoryRecord } from '../../src/lib/snow-history.ts'
import type { Resort } from '../../src/lib/types.ts'
import { operatorFeeds } from './operator-feeds.ts'

export function operatorCoverage(catalogue: Pick<Resort,'id'|'cc'>[], reports: ReportFile,
  records: Record<string,SnowHistoryRecord[]>, archive: Record<string,PublishedReport[]>,
  boards: Map<string,DailyBoard>, now: number) {
  const configured = new Set(operatorFeeds(async()=>{throw Error('Offline inventory')}).flatMap(feed=>feed.ids))
  const counts = { current:0, older:0, conflict:0, failed:0, empty:0, unsupported:0, unchecked:0 }
  const areas={sameDay:0,slopes:0,lifts:0,depth:0,withCurrentOperator:0}
  const countries:Record<string,{total:number;configured:number;current:number;day:number;depth:number;failed:number;areas:number}>=Object.create(null)
  const resorts = Object.fromEntries(catalogue.map(({id,cc})=>{
    if (!/^[a-f0-9]{8}$/.test(id) || !Array.isArray(records[id])) throw Error('Incomplete mountain history')
    const operators = (reports.resorts[id] ?? []).filter(report=>report.kind==='operator')
    const readings = operators.flatMap(report=>report.readings.map(reading=>({reading,checked:instant(report.checked)})))
    const recent = readings.filter(({reading,checked})=>{
      const at = instant(reading.at)
      return now-at<86400e3 && at<=checked && checked<=now
    })
    const status = reports.failed?.[id] ? 'failed' : !configured.has(id) ? 'unsupported'
      : recent.some(item=>item.reading.conflict) ? 'conflict' : recent.length ? 'current'
      : readings.length ? 'older' : reports.checked?.[id] ? 'empty' : 'unchecked'
    counts[status]++
    const country=countries[cc]??={total:0,configured:0,current:0,day:0,depth:0,failed:0,areas:0}
    const area=sameDayArea(reports.areas?.resorts[id],now)
    if (area) {
      country.areas++
      areas.sameDay++
      if (status==='current') areas.withCurrentOperator++
      if (area.slopes) areas.slopes++
      if (area.lifts) areas.lifts++
      if (area.mountainCm!=null || area.valleyCm!=null) areas.depth++
    }
    country.total++
    if (configured.has(id)) country.configured++
    if (status==='failed') country.failed++
    if (status==='current') {
      country.current++
      if (recent.some(({reading})=>reading.values.day)) country.day++
      if (recent.some(({reading})=>reading.values.depth)) country.depth++
    }
    const board = boardByResort.get(id)
    const snapshot = board && boards.get(board.ids[0])
    const trails = board && currentReport(board,snapshot,now,'runs')
    const lifts = board && currentReport(board,snapshot,now,'lifts')
    const history = records[id]
    const last = history[0]
    return [id,{
      status, checked:reports.checked?.[id] ?? null,
      areaSourceChecked:area?.sourceChecked ?? null,
      measurements:history.length, operatorReports:archive[id]?.length ?? 0,
      last:last ? {at:last.at,kind:last.kind,period:last.period,measuredCm:last.measuredCm} : null,
      board:board?.ids[0] ?? null, runs:trails?.runs.length ?? null, lifts:lifts?.runs.length ?? null,
    }] as const
  }))
  if (!catalogue.length || Object.keys(resorts).length!==catalogue.length) throw Error('Empty or duplicate mountain catalogue')
  return {version:1,generated:new Date(now).toISOString(),counts,areas,countries,resorts}
}
