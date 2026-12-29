import type { SnowOutlook } from './outlook-history.ts'
import type { PublishedReport } from './reports.ts'

// data/history/<resortId>.json. Never substitute a model estimate for an observation.
export type SnowPeriod = '24h' | '72h' | 'report-day' | 'overnight' | '12h' | '48h' | '7d' | 'since-close' | 'storm' | 'unstated'
export interface SnowHistoryRecord {
  /** Station measurement time, or the operator's report time (not necessarily board clearing time). */
  at: string
  /** Exact known start of the accumulation in UTC; null when only a report timestamp is known. */
  start: string | null
  period: SnowPeriod
  kind: 'station' | 'operator'
  site: string
  source: string
  url?: string
  elevationM: number | null
  distanceKm?: number
  measuredCm: number
  /** A separately reported local date of snowfall, not the publication date. */
  snowDate?: string
  /** Used to resolve corrections without letting an old fallback supersede them. */
  collectedAt: string
  /** Derived at publication, not persisted: a correction may resolve the disagreement. */
  conflict?: true
  /** issuedAt is when the prospective projection was recorded, not a provider's model cycle. */
  forecast?: { issuedAt: string; elevationM: number; cm: number }
}
export interface SnowHistoryFile { version: 1; resortId: string; records: SnowHistoryRecord[]; outlooks?: SnowOutlook[]; operatorReports?: PublishedReport[] }
