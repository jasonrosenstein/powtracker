import type { AreaReport } from './area-reports.ts'

// These are observations published by the named source, never weather model output.
export const reportLabels = {
  day: 'New snow · last 24 hours', today: 'New snow · report day', overnight: 'New snow · overnight', closed: 'Snow since lifts closed',
  halfDay: 'New snow · last 12 hours', twoDays: 'New snow · last 48 hours', threeDays: 'New snow · last 72 hours',
  week: 'New snow · last 7 days', storm: 'Storm snow total', recent: 'New snow · period not stated',
  depth: 'Snow depth', season: 'Season snowfall', total: 'Total snowfall · period not stated', rainToday: 'Rain gauge · since local midnight',
} as const
export type ReportMetric = keyof typeof reportLabels
// Snow in cm; liquid rain in mm. Keep the operator’s inches as well if published: the two
// editions of a snow report can be rounded independently and need not convert exactly.
export type Amount = { metric?: number; inches?: number }
export type OpeningCount = { open: number; total: number }
export type Reading = {
  place: string; at: string | null; elevationM?: number; values: Partial<Record<ReportMetric, Amount>>
  snowDate?: string; zone?: string; sky?: string; surface?: string; secondary?: string
  depthMax?: Amount; temperatureC?: number; midC?: number; summitC?: number; wind?: string
  snowmakingHours?: number; trails?: OpeningCount; lifts?: OpeningCount; alert?: string; conflict?: boolean
  level?: 'base' | 'mid' | 'top'
}
export type PublishedReport = {
  kind: 'operator' | 'station'; source: string; url: string; checked: string
  surface?: string; readings: Reading[]; manual?: true; openings?: Reading
}
export type AreaIndex = { checked: string; resorts: Record<string,AreaReport> }
export type ReportFile = { version: 1; generated: string; resorts: Record<string, PublishedReport[]>; failed?: Record<string, string>; checked?: Record<string,string>; areas?: AreaIndex }

export function showAmount(k: ReportMetric, a: Amount, units: 'metric' | 'imperial') {
  const rain = k === 'rainToday', scale = rain ? 25.4 : 2.54
  const n = units === 'metric' ? a.metric ?? a.inches! * scale : a.inches ?? a.metric! / scale
  const digits = units === 'imperial' && rain ? 2 : 1
  const value = n > 0 && n < 10 ** -digits ? `<${10 ** -digits}` : Number(n.toFixed(digits)).toString()
  return `${value} ${units === 'imperial' ? 'in' : rain ? 'mm' : 'cm'}`
}

export function reportAge(at: string | null, now = Date.now()) {
  const age = at ? now - Date.parse(at) : NaN
  return !Number.isFinite(age) || age < 0 ? 'unknown' : age > 36 * 3600e3 ? 'older' : 'recent'
}

export function reportAmount(key: ReportMetric, reading: Reading, units: 'metric' | 'imperial') {
  const low = showAmount(key, reading.values[key]!, units)
  return key === 'depth' && reading.depthMax ? `${low.split(' ')[0]}–${showAmount(key, reading.depthMax, units)}` : low
}

export function activeReports(file:ReportFile,id:string) {
  const items=file.resorts[id]??[]
  return file.failed?.[id] ? items.filter(item=>item.kind!=='operator') : items
}

export function openingSummary(reports?: PublishedReport[], now = Date.now()) {
  for (const report of reports ?? []) {
    if (report.kind!=='operator') continue
    for (const reading of report.openings?[report.openings]:report.readings) {
      if (reading.conflict || !reading.at || !reading.zone || !reading.trails) continue
      const at = Date.parse(reading.at), checked = Date.parse(report.checked)
      if (!(at<=checked && checked<=now && now-at<6*3600e3)) continue
      const local = new Intl.DateTimeFormat('en-US',{timeZone:reading.zone})
      if (local.format(now)!==local.format(at)) continue
      const time = new Date(at).toLocaleTimeString(undefined,{timeZone:reading.zone,hour:'numeric',minute:'2-digit',timeZoneName:'short'})
      const {trails,lifts} = reading
      return `${trails.open}/${trails.total} trails${lifts ? ` · ${lifts.open}/${lifts.total} lifts` : ''} open · ${time}`
    }
  }
  return null
}
