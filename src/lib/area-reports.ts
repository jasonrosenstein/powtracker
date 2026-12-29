import { instant, localDay, localTime } from './daily-runs.ts'
import type { OpeningCount } from './reports.ts'

export type AreaReport = {
  source: 'LiftRadar'; url: string; licence: string; credits: string[]
  zone: string; sourceChecked: string; checked: string
  slopes?: OpeningCount; lifts?: OpeningCount; mountainCm?: number; valleyCm?: number
}

export function sameDayArea(report?: AreaReport, now = Date.now()) {
  if (!report) return null
  const source = instant(report.sourceChecked), checked = instant(report.checked)
  if (!(source <= checked && checked <= now && now-source < 25*3600e3)) return null
  return localDay(source, report.zone) === localDay(now, report.zone) ? report : null
}

export function areaSummary(report?: AreaReport, now = Date.now()) {
  const area = sameDayArea(report, now)
  if (!area || now-instant(area.sourceChecked) >= 6*3600e3) return null
  const { slopes, lifts } = area
  const counts = [slopes && `${slopes.open}/${slopes.total} slopes`, lifts && `${lifts.open}/${lifts.total} lifts`].filter(Boolean)
  return counts.length ? `${counts.join(' · ')} reported open · LiftRadar ${localTime(area.sourceChecked,area.zone)}` : null
}
