import { snowCm, snowLiquidRatio } from './snow.ts'
import { HOUR_MS, HRRR_DOMAIN, modelFile, OM_DOMAIN, type ModelRun } from './weather-layers.ts'
import type { Resort, ResortForecast } from './types.ts'
import { terrainElevation } from './trail-wind.ts'

export const SIDE = 161
export const CENTER = (SIDE * SIDE - 1) / 2
export type Location = Pick<Resort, 'la' | 'lo'>
export type StormTarget = Location & { n: string; id?: string }
export type Layer = 'snow' | 'water'
export const IFS = 'ecmwf_ifs'
const rad = Math.PI / 180
const earth = 6371
const wrap = (degrees: number) => (degrees + 540) % 360 - 180

export function coordinates(raw: string | null): StormTarget | undefined {
  if (!raw || !/^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/.test(raw.trim())) return
  const [la, lo] = raw.split(',').map(Number)
  if (Math.abs(la) > 90 || Math.abs(lo) > 180) return
  return { la, lo, n: `${Math.abs(la).toFixed(3)}°${la < 0 ? 'S' : 'N'} · ${Math.abs(lo).toFixed(3)}°${lo < 0 ? 'W' : 'E'}` }
}

interface GridChoice { domain: string; label: string; km: number; bounds?: number[]; phase?: boolean }
const grids: GridChoice[] = [
  { domain: 'meteoswiss_icon_ch1', label: 'Swiss ICON · 1 km', km: 120, bounds: [5, 45, 11.4, 48], phase: true },
  { domain: 'cmc_gem_hrdps_west', label: 'Canada West · 1 km', km: 120, bounds: [-130, 49, -115, 56] },
  { domain: 'metno_nordic_pp', label: 'MET Norway · 1 km', km: 120, bounds: [5, 58, 27, 70], phase: true },
  { domain: 'meteofrance_arome_france_hd', label: 'AROME · 1.3 km', km: 144, bounds: [-10, 39, 14, 54], phase: true },
  { domain: 'ukmo_uk_deterministic_2km', label: 'UK Met Office · 2 km', km: 168, bounds: [-9, 50, 1, 59] },
  { domain: 'italia_meteo_arpae_icon_2i', label: 'Italy ICON · 2.2 km', km: 192, bounds: [5, 35, 20, 48] },
  { domain: 'dmi_harmonie_arome_europe', label: 'DMI Europe · 2 km', km: 192, bounds: [-6, 50, 25, 65] },
  { domain: 'cmc_gem_hrdps', label: 'Canada · 2.5 km', km: 192, bounds: [-135, 45, -54, 62] },
  { domain: HRRR_DOMAIN, label: 'NOAA HRRR · 3 km', km: 216, bounds: [-125, 25, -67, 49] },
  { domain: 'jma_msm', label: 'Japan MSM · 5 km', km: 288, bounds: [123, 24, 147, 46], phase: true },
  { domain: IFS, label: 'ECMWF IFS · ~9 km', km: 432 },
  { domain: OM_DOMAIN, label: 'NOAA GFS · ~13 km', km: 432 },
]

export function stormGrids(point: Location) {
  return grids.filter(({ bounds }) => !bounds || (point.lo >= bounds[0] && point.la >= bounds[1] && point.lo <= bounds[2] && point.la <= bounds[3]))
}

export function peakIndex(values: Float32Array) {
  let best = CENTER
  for (let index = 0; index < values.length; index++) if (values[index] > values[best]) best = index
  return best
}
export interface Frame { ms: number; hourly: Float32Array; total: Float32Array }

export function hourlyAt(forecast: ResortForecast | undefined, level: number, ms: number) {
  if (forecast?.startSec == null) return null
  const index = (ms - forecast.startSec * 1000) / HOUR_MS - 1
  return forecast.hourlyCm?.[level]?.[index] ?? null
}

export function region(center: Location, domain: string) {
  const km = grids.find(grid => grid.domain === domain)!.km
  const lat = center.la * rad, sine = Math.sin(lat), cosine = Math.cos(lat)
  const points = Array.from({ length: SIDE * SIDE }, (_, index) => {
    if (index === CENTER) return { la: center.la, lo: center.lo }
    const east = (index % SIDE / (SIDE - 1) - 0.5) * km / earth
    const north = (0.5 - Math.floor(index / SIDE) / (SIDE - 1)) * km / earth
    const distance = Math.hypot(east, north), factor = Math.sin(distance) / distance
    const along = cosine * Math.cos(distance) - sine * north * factor
    const up = sine * Math.cos(distance) + cosine * north * factor
    return { la: Math.atan2(up, Math.hypot(along, east * factor)) / rad, lo: wrap(center.lo + Math.atan2(east * factor, along) / rad) }
  })
  function indexOf(point: Location) {
    const delta = wrap(point.lo - center.lo) * rad, parallel = Math.cos(point.la * rad)
    const distance = Math.acos(Math.min(1, sine * Math.sin(point.la * rad) + cosine * parallel * Math.cos(delta)))
    if (!(distance <= km / earth)) return -1
    const scale = earth / km * (distance ? distance / Math.sin(distance) : 1)
    const column = Math.round((0.5 + scale * parallel * Math.sin(delta)) * (SIDE - 1))
    const row = Math.round((0.5 - scale * (cosine * Math.sin(point.la * rad) - sine * parallel * Math.cos(delta))) * (SIDE - 1))
    return Math.min(column, row) < 0 || Math.max(column, row) >= SIDE ? -1 : Math.max(0, row * SIDE + column)
  }
  return { points, indexOf, km }
}

export function accumulate(ms: number, hourly: Float32Array, previous?: Frame): Frame {
  if (previous && (ms - previous.ms !== HOUR_MS || hourly.length !== previous.hourly.length)) throw Error('Non-contiguous forecast')
  const total = hourly.map((value, index) => previous ? value + previous.total[index] : value)
  return { ms, hourly, total }
}

export async function relief(points: Location[], km: number, signal: AbortSignal) {
  if (points.some(point => Math.abs(point.la) > 85.05)) throw Error('Outside terrain coverage')
  const zoom = Math.floor(Math.log2(40075 * Math.cos(points[CENTER].la * Math.PI / 180) / km)) + 1
  const values = new Float32Array(points.length)
  for (let start = 0; start < points.length; start += SIDE * 8) {
    signal.throwIfAborted()
    const batch = points.slice(start, start + SIDE * 8)
    values.set(await Promise.all(batch.map(point => terrainElevation([point.lo, point.la], zoom))), start)
  }
  return values
}

export function stormAmount(layer: Layer, mm: number, degrees: number, phase: boolean) {
  if (!Number.isFinite(mm) || mm < 0) return NaN
  if (layer === 'water') return mm
  if (!Number.isFinite(degrees)) return NaN
  return phase ? snowCm(mm, degrees) : mm * snowLiquidRatio(degrees) / 10
}

export async function stormReader(run: ModelRun, points: Location[], layer: Layer = 'snow') {
  const { domainOptions, GridFactory, MapboxLayerFileReader } = await import('@openmeteo/mapbox-layer')
  const config = domainOptions.find(item => item.value === run.domain)!.grid
  const phase = !!grids.find(grid => grid.domain === run.domain)?.phase
  const latitudes = points.map(point => point.la), longitudes = points.map(point => point.lo)
  const south = Math.min(...latitudes), north = Math.max(...latitudes)
  const ranges = GridFactory.create(config).getCoveringRanges(south, Math.min(...longitudes), north, Math.max(...longitudes))
  if (config.type === 'gaussian') {
    const lines = config.gaussianGridLatitudeLines
    const spacing = 180 / (2 * lines + 0.5)
    const index = (latitude: number) => Math.floor(lines - 0.5 - latitude / spacing)
    const integral = (row: number) => {
      const distance = Math.min(row, 2 * lines - row)
      const count = 2 * distance * distance + 18 * distance
      return row < lines ? count : config.nx - count
    }
    ranges[1] = { start: integral(Math.max(0, index(north))), end: integral(Math.min(2 * lines, index(south) + 2)) }
  }
  const size = ranges.reduce((count, range) => count * (range.end - range.start), 1)
  if (ranges.some(range => range.end <= range.start) || !(size > 0 && size <= 600000)) throw Error('Outside grid')
  const grid = GridFactory.create(config, ranges)
  const polarLimit = run.domain === IFS ? 89.94 : run.domain === OM_DOMAIN ? 89.90 : 90
  const sample = (values: Float32Array, point: Location) => grid.getLinearInterpolatedValue(values, Math.max(-polarLimit, Math.min(polarLimit, point.la)), point.lo)
  if (run.domain !== IFS && run.domain !== OM_DOMAIN) {
    const coverage = new Float32Array(size).fill(1)
    if (points.some(point => !Number.isFinite(sample(coverage, point)))) throw Error('Incomplete regional coverage')
  }
  return async (ms: number, signal: AbortSignal) => {
    const reader = new MapboxLayerFileReader({ retries: 1 })
    try {
      signal.throwIfAborted()
      await reader.setToOmFile(modelFile(run, ms))
      signal.throwIfAborted()
      const water = (await reader.readVariable(layer === 'water' || phase ? 'precipitation' : 'snowfall_water_equivalent', ranges, signal)).values
      const temperature = layer === 'snow' ? (await reader.readVariable('temperature_2m', ranges, signal)).values : null
      if (!water || (layer === 'snow' && !temperature)) throw Error('Incomplete model fields')
      const hourly = Float32Array.from(points, point => {
        return stormAmount(layer, sample(water, point), temperature ? sample(temperature, point) : NaN, phase)
      })
      if (!Number.isFinite(hourly[CENTER])) throw Error('Missing center')
      return hourly
    } finally {
      reader.dispose()
    }
  }
}
