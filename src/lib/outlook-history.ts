// The actual totals shown in the rankings snapshot (not later model estimates).
export const OUTLOOK_DAYS = [3, 7, 14] as const
export interface OutlookMeasurement { cm: number; site: string; source: string; elevationM: number }
export interface SnowOutlook {
  issuedAt: string
  savedAt: string
  startSec?: number
  elevationM: number[] // base, mid, summit, frozen with the run
  cm: (number | null)[][] // [level][3, 7, 14 days]
  checks?: (OutlookMeasurement | null)[][]
}
