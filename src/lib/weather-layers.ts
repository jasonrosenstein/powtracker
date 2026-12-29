// The animated weather layers the map can draw under the mountains.
//
// Model fields come from Open-Meteo's spatial files: whole-globe grids of one variable at one
// forecast hour, read straight from the browser and drawn as tiles by @openmeteo/mapbox-layer.
// Radar is RainViewer's composite of the world's weather radars for the last two hours.

/** Where Open-Meteo publishes its spatial files. (The package README still names an older host.) */
export const OM_BASE = 'https://openmeteo.s3.amazonaws.com/data_spatial'
export const OM_DOMAIN = 'ncep_gfs013'
export const HRRR_DOMAIN = 'ncep_hrrr_conus'
export const HOUR_MS = 3_600_000

export interface ModelLayer {
  id: string
  domain?: string
  variable?: string
  label: string
  /** What the colours measure, for the legend. */
  legend: string
  /** Breakpoints to print under the legend strip, in the scale's own unit. */
  ticks: number[]
}

export const MODEL_LAYERS: readonly ModelLayer[] = [
  { id: 'ifs', variable: 'snowfall_water_equivalent', domain: 'ecmwf_ifs', label: 'Hourly snow · Global 9 km', legend: 'ECMWF IFS · ~9 km · Snow water, mm/h', ticks: [0.1, 0.25, 0.5, 1, 2, 4] },
  { id: 'snowfall_water_equivalent', label: 'Hourly snow · Global', legend: 'GFS · ~13 km · Snow water, mm/h', ticks: [0.1, 0.25, 0.5, 1, 2, 4] },
  { id: 'hrrr', variable: 'snowfall_water_equivalent', domain: HRRR_DOMAIN, label: 'Hourly snow · US 3 km', legend: 'HRRR · US 3 km · Snow water, mm/h', ticks: [0.1, 0.25, 0.5, 1, 2, 4] },
  { id: 'precipitation', label: 'Rain and snow', legend: 'Precipitation, mm per hour', ticks: [0.1, 1, 5, 15, 30] },
  { id: 'temperature_2m', label: 'Temperature', legend: 'Air temperature, °C', ticks: [-30, -15, 0, 15, 30] },
  { id: 'snow_depth', label: 'Snow depth', legend: 'Modelled snow on the ground, m', ticks: [0.1, 0.5, 1, 2, 4] },
]

export type OverlayId = 'none' | 'radar' | string

type RGBA = [number, number, number, number]

export const SNOWFALL_SCALE = {
  type: 'breakpoint' as const,
  unit: 'mm',
  // The first class is transparent: where it is not snowing the basemap shows through.
  breakpoints: [0, 0.05, 0.1, 0.25, 0.5, 1, 2, 4],
  colors: {
    light: [[0,0,0,0],[140,225,244,.47],[61,208,217,.72],[20,157,231,.8],[39,93,230,.85],[98,53,210,.9],[187,36,180,.94],[234,37,99,.98]] as RGBA[],
    dark: [[0,0,0,0],[47,144,192,.48],[37,192,211,.7],[49,157,255,.8],[107,114,255,.86],[171,105,250,.92],[250,108,207,.95],[255,197,122,.98]] as RGBA[],
  },
}

export interface ModelRun {
  domain: string
  /** When the model run started (ISO). */
  reference: string
  /** Forecast hours shown on the timeline: index into the run's valid_times, and its UTC ms. */
  steps: { index: number; ms: number }[]
}

export async function fetchModelRun(nowMs: number, signal?: AbortSignal, domain = OM_DOMAIN, variable = 'snowfall_water_equivalent'): Promise<ModelRun> {
  const res = await fetch(`${OM_BASE}/${domain}/latest.json`, { signal, cache: 'no-cache' })
  if (!res.ok) throw new Error(`model run index: HTTP ${res.status}`)
  const meta = await res.json()
  if (!Array.isArray(meta.variables) || !meta.variables.includes(variable)) throw Error('Missing weather field')
  return modelTimeline(meta, nowMs, domain, variable)
}

export function modelTimeline(meta: { reference_time: string; valid_times: string[] }, nowMs: number, domain: string, variable: string): ModelRun {
  const reference = Date.parse(meta.reference_time)
  if (!Number.isFinite(reference) || reference > nowMs || nowMs - reference > 24 * HOUR_MS) throw Error('Stale model run')
  const times = meta.valid_times.map(value => Date.parse(value.replace(/(T\d\d:\d\d)Z$/, '$1:00Z')))
  const accumulation = variable === 'snowfall_water_equivalent' || variable === 'precipitation'
  const steps = times.map((ms, index) => ({ ms, index })).filter(({ ms, index }) =>
    ms > nowMs && ms <= nowMs + 14 * 86_400_000 && (!accumulation || ms - times[index - 1] === HOUR_MS))
  if (steps.length === 0) throw new Error('the latest model run has no forecast steps in range')
  return { reference: meta.reference_time, domain, steps }
}

export function modelFile(run: ModelRun, validMs: number): string {
  const issued = new Date(run.reference).toISOString()
  const folder = issued.slice(0, 10).replaceAll('-', '/') + '/' + issued.slice(11, 13) + '00Z'
  const file = new Date(validMs).toISOString().slice(0, 13) + '00.om'
  return `${OM_BASE}/${run.domain}/${folder}/${file}`
}

export function modelSourceUrl(variable: string, run: ModelRun, validMs: number, dark: boolean): string {
  return `om://${modelFile(run, validMs)}?variable=${variable}${dark ? '&dark=true' : ''}`
}

export interface RadarFrames {
  host: string
  frames: { time: number; path: string }[]
}

export async function fetchRadar(signal?: AbortSignal): Promise<RadarFrames> {
  const res = await fetch('https://api.rainviewer.com/public/weather-maps.json', { signal })
  if (!res.ok) throw new Error(`radar index: HTTP ${res.status}`)
  const j = (await res.json()) as { host: string; radar: { past: { time: number; path: string }[] } }
  return { host: j.host, frames: j.radar.past }
}

/** Radar tiles: colour scheme 2, smoothed, snow drawn apart from rain. RainViewer serves zoom 0 to 7. */
export function radarTiles(host: string, path: string): string {
  return `${host}${path}/256/{z}/{x}/{y}/2/1_1.png`
}
