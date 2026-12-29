import { snowLiquidRatio } from './snow.ts'
import { HOUR_MS, HRRR_DOMAIN, modelFile, type ModelRun } from './weather-layers.ts'
import type { Resort, ResortForecast } from './types.ts'
import { terrainElevation } from './trail-wind.ts'

export const SIDE = 81
export const CENTER = (SIDE * SIDE - 1) / 2
export type Location = Pick<Resort, 'la' | 'lo'>
export interface Frame { ms: number; hourly: Float32Array; total: Float32Array }

export function hourlyAt(forecast: ResortForecast | undefined, level: number, ms: number) {
  if (forecast?.startSec == null) return null
  const index = (ms - forecast.startSec * 1000) / HOUR_MS - 1
  return forecast.hourlyCm?.[level]?.[index] ?? null
}

export function region(center: Location, domain: string) {
  const km = domain === HRRR_DOMAIN ? 216 : 432
  const latitude = km / 111.195
  const longitude = latitude / Math.cos(center.la * Math.PI / 180)
  const points = Array.from({ length: SIDE * SIDE }, (_, index) => ({
    la: center.la + (0.5 - Math.floor(index / SIDE) / (SIDE - 1)) * latitude,
    lo: center.lo + (index % SIDE / (SIDE - 1) - 0.5) * longitude,
  }))
  function indexOf(point: Location) {
    const column = Math.round(((point.lo - center.lo) / longitude + 0.5) * (SIDE - 1))
    const row = Math.round(((center.la - point.la) / latitude + 0.5) * (SIDE - 1))
    return Math.min(column, row) < 0 || Math.max(column, row) >= SIDE ? -1 : row * SIDE + column
  }
  return { points, indexOf, km }
}

export function accumulate(ms: number, hourly: Float32Array, previous?: Frame): Frame {
  if (previous && (ms - previous.ms !== HOUR_MS || hourly.length !== previous.hourly.length)) throw Error('Non-contiguous forecast')
  const total = hourly.map((value, index) => previous ? value + previous.total[index] : value)
  return { ms, hourly, total }
}

export async function relief(points: Location[], km: number) {
  const zoom = Math.floor(Math.log2(40075 * Math.cos(points[CENTER].la * Math.PI / 180) / km)) + 1
  return Float32Array.from(await Promise.all(points.map(point => terrainElevation([point.lo, point.la], zoom))))
}

export async function stormReader(run: ModelRun, points: Location[]) {
  const { domainOptions, GridFactory, MapboxLayerFileReader } = await import('@openmeteo/mapbox-layer')
  const config = domainOptions.find(item => item.value === run.domain)!.grid
  const first = points[0], last = points[points.length - 1]
  const ranges = GridFactory.create(config).getCoveringRanges(last.la, first.lo, first.la, last.lo)
  if (ranges.some(range => range.end <= range.start || range.end - range.start > 256)) throw Error('Outside grid')
  const grid = GridFactory.create(config, ranges)
  return async (ms: number, signal: AbortSignal) => {
    const reader = new MapboxLayerFileReader({ retries: 1 })
    try {
      signal.throwIfAborted()
      await reader.setToOmFile(modelFile(run, ms))
      signal.throwIfAborted()
      const water = (await reader.readVariable('snowfall_water_equivalent', ranges, signal)).values
      const temperature = (await reader.readVariable('temperature_2m', ranges, signal)).values
      if (!water || !temperature) throw Error('Incomplete model fields')
      const hourly = Float32Array.from(points, point => {
        const mm = grid.getLinearInterpolatedValue(water, point.la, point.lo)
        const degrees = grid.getLinearInterpolatedValue(temperature, point.la, point.lo)
        return mm >= 0 && Number.isFinite(degrees) ? mm * snowLiquidRatio(degrees) / 10 : NaN
      })
      if (!Number.isFinite(hourly[CENTER])) throw Error('Missing center')
      return hourly
    } finally {
      reader.dispose()
    }
  }
}
