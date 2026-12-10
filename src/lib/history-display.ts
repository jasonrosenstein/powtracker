import { snowUnit, snowValue, type Units } from './units.ts'

const utc = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })
export const historyStamp = (iso: string) => `${utc.format(new Date(iso))} UTC`
export function historyAmount(cm: number, units: Units) {
  const v = snowValue(cm, units)
  return `${v > 0 && v < 0.05 ? '<0.1' : Number(v.toFixed(1))} ${snowUnit(units)}`
}
export const forecastError = (difference: number, units: Units) => difference === 0 ? 'Exact match' : `${historyAmount(Math.abs(difference), units)} ${difference > 0 ? 'high' : 'low'}`
