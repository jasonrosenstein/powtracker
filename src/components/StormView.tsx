import { useEffect, useMemo, useRef, useState } from 'react'
import { accumulate, CENTER, peakIndex, region, relief, stormGrids, stormReader, type Frame, type Layer, type StormTarget } from '../lib/storm.ts'
import { palette, surface, type Camera } from '../lib/storm-surface.ts'
import { fetchModelRun, HOUR_MS, type ModelRun } from '../lib/weather-layers.ts'
import { rainUnit, snowUnit, type Units } from '../lib/units.ts'
import type { Row } from '../lib/data.ts'
import { IconPause, IconPlay } from './icons.tsx'
import { useDialogFocus } from './Controls.tsx'

const thresholds = {
  snow: { total: [0, 0.5, 2, 5, 10, 15, 25, 40, 60, 90, 120, 180, 300, 550], hourly: [0, 0.05, 0.1, 0.2, 0.4, 0.6, 1, 1.5, 2, 3, 4, 5, 8, 12] },
  water: { total: [0, 0.5, 1, 3, 5, 10, 15, 25, 40, 60, 90, 120, 200, 350], hourly: [0, 0.1, 0.25, 0.5, 1, 2, 4, 6, 10, 15, 20, 30, 45, 60] },
}
type Mode = 'total' | 'hourly'
type Pin = { name: string; index: number }
type Props = { resort: StormTarget; rows: readonly Row[]; units: Units; close: () => void }
const initial = { angle: 0, tilt: 30, zoom: 1 }
const clock = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

function draw(canvas: HTMLCanvasElement, values: Float32Array, heights: Float32Array | null, pins: Pin[], camera: Camera, bounds: number[]) {
  const context = canvas.getContext('2d')
  if (!context || !canvas.clientWidth || !canvas.clientHeight) return
  const density = Math.min(devicePixelRatio, 2, Math.sqrt(1800000 / (canvas.clientWidth * canvas.clientHeight)))
  const width = canvas.width = Math.round(canvas.clientWidth * density)
  const height = canvas.height = Math.round(canvas.clientHeight * density)
  const { pixels, vertices } = surface(values, heights, pins[0].index, bounds, camera, width, height)
  context.putImageData(new ImageData(pixels, width, height), 0, 0)
  context.scale(density, density)
  const placed: { left: number; top: number; half: number }[] = []
  context.textAlign = 'center'
  for (const pin of pins) {
    const point = vertices[pin.index], left = point.left / density, top = point.top / density
    const focus = pin === pins[0]
    context.font = `${focus ? '800 12' : '650 12'}px system-ui`
    const half = context.measureText(pin.name).width / 2 + 7
    const offset = focus ? (top > 90 ? 56 : -48) : 13
    if (!focus && (left < half || left + half > canvas.clientWidth || top < 40 || top > canvas.clientHeight - 55 || placed.some(label => Math.abs(left - label.left) < half + label.half && Math.abs(top - offset - label.top) < 40))) continue
    placed.push({ left, top: top - offset, half })
    context.lineWidth = 3
    context.strokeStyle = '#061326'
    if (focus) {
      context.fillStyle = '#99faff'
      context.fillRect(left - 1, top, 2, -offset)
      context.fillRect(left - half, top - offset - 16, half * 2, 24)
    } else context.strokeText(pin.name, left, top - offset)
    context.fillStyle = focus ? '#061326' : '#fff'
    context.fillText(pin.name, left, top - offset)
    context.beginPath()
    context.arc(left, top, focus ? 7 : 3, 0, Math.PI * 2)
    context.fill()
    if (focus) context.strokeStyle = '#99faff'
    context.stroke()
  }
}

export function StormView(props: Props) {
  const dialog = useRef<HTMLDivElement>(null)
  useDialogFocus(dialog)
  const choices = useMemo(() => stormGrids(props.resort), [props.resort])
  const [model, setModel] = useState('auto')
  const [fallback, setFallback] = useState(0)
  const [layer, setLayer] = useState<Layer>('snow')
  const [mode, setMode] = useState<Mode>('total')
  const grid = choices.find(choice => choice.domain === model) ?? choices[fallback]
  const advance = model === 'auto' && fallback + 1 < choices.length ? () => setFallback(fallback + 1) : undefined
  return <div className="storm" role="dialog" aria-label="3D storm forecast" aria-modal="true" ref={dialog} tabIndex={-1} onKeyDown={event => { if (event.key === 'Escape') props.close() }}>
    <div className="storm-bar storm-tools">
      <select aria-label="Forecast model" value={model} onChange={event => { setFallback(0); setModel(event.target.value) }}>
        <option value="auto">Auto · {grid.label}</option>
        {choices.map(choice => <option key={choice.domain} value={choice.domain}>{choice.label}</option>)}
      </select>
      <select aria-label="Forecast field" value={layer} onChange={event => { setFallback(0); setLayer(event.target.value as Layer) }}>
        <option value="snow">Snowfall</option><option value="water">Precipitation</option>
      </select>
      <button aria-pressed={mode === 'total'} onClick={() => setMode('total')}>Cumulative</button>
      <button aria-pressed={mode === 'hourly'} onClick={() => setMode('hourly')}>Hourly</button>
      <button className="storm-close" onClick={props.close} aria-label="Back to map">✕</button>
    </div>
    <StormScene key={`${model}:${grid.domain}:${layer}`} {...props} grid={grid} layer={layer} mode={mode} advance={advance} fallback={fallback > 0} />
  </div>
}

function StormScene({ resort, rows, units, grid, layer, mode, advance, fallback }: Props & {
  grid: ReturnType<typeof stormGrids>[number]; layer: Layer; mode: Mode; advance?: () => void; fallback: boolean
}) {
  const [camera, setCamera] = useState(initial)
  const [orbit, setOrbit] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [run, setRun] = useState<ModelRun>()
  const [frames, setFrames] = useState<Frame[]>([])
  const [limit, setLimit] = useState(12)
  const [step, setStep] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [trackPeak, setTrackPeak] = useState(false)
  const [error, setError] = useState('')
  const [heights, setHeights] = useState<Float32Array | null>(null)
  const [flat, setFlat] = useState(false)
  const area = useMemo(() => region(resort, grid.domain), [resort, grid])
  const focus = useMemo(() => trackPeak && frames.length ? peakIndex(frames.at(-1)!.total) : CENTER, [trackPeak, frames])
  const pins = useMemo(() => [{ name: trackPeak ? 'STORM MAX' : 'YOUR PIN', index: focus }, ...rows
    .map(row => ({ name: row.r.n, index: area.indexOf(row.r), km: row.r.km })).filter(pin => pin.index >= 0 && pin.index !== focus)
    .sort((left, right) => right.km - left.km).slice(0, 32)], [area, rows, focus, trackPeak])
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ left: number; top: number; start: Camera } | null>(null)
  const target = Math.min(limit, run?.steps.length ?? limit)
  const hour = mode === 'hourly' && step === 0 && frames.length ? 1 : step ?? frames.length
  const frame = frames[hour - 1]
  const baseline = useMemo(() => frames[0]?.hourly.map(value => Number.isFinite(value) ? 0 : NaN), [frames[0]])
  const field = frame?.[mode] ?? baseline
  const current = field?.[focus]
  const bounds = thresholds[layer][mode]
  const feet = units === 'imperial' && layer === 'snow' && mode === 'total' && (frames.at(-1)?.total[focus] ?? 0) >= 30.48
  const unit = feet ? 'ft' : layer === 'snow' ? snowUnit(units) : rainUnit(units)
  const convert = (amount: number) => units === 'metric' ? amount : amount / (feet ? 30.48 : layer === 'snow' ? 2.54 : 25.4)
  const position = area.points[focus]
  const startTime = run && run.steps[0].ms - HOUR_MS
  const loaded = useRef<Frame[]>([])
  const nextGrid = useRef(advance)
  nextGrid.current = advance

  useEffect(() => {
    const controller = new AbortController(), signal = controller.signal
    relief(area.points, area.km, signal).then(data => { if (!signal.aborted) setHeights(data) }).catch(() => { if (!signal.aborted) setFlat(true) })
    const variable = layer === 'water' || grid.phase ? 'precipitation' : 'snowfall_water_equivalent'
    fetchModelRun(Date.now(), AbortSignal.any([signal, AbortSignal.timeout(12000)]), grid.domain, variable)
      .then(data => {
        const gap = data.steps.findIndex((step, index) => index > 0 && step.ms !== data.steps[index - 1].ms + HOUR_MS)
        if (!signal.aborted) setRun({ ...data, steps: data.steps.slice(0, gap < 0 ? 120 : Math.min(120, gap)) })
      }).catch(() => {
        if (signal.aborted) return
        if (nextGrid.current) nextGrid.current()
        else setError('Forecast unavailable. Try another model.')
      })
    return () => controller.abort()
  }, [area, grid, layer])

  useEffect(() => {
    if (!run) return
    const controller = new AbortController(), signal = controller.signal
    async function load(model: ModelRun) {
      const read = await stormReader(model, area.points, layer)
      const result = loaded.current.slice()
      while (result.length < target) {
        signal.throwIfAborted()
        const hours = model.steps.slice(result.length, Math.min(result.length + (result.length ? 3 : 1), target))
        const batch = await Promise.allSettled(hours.map(hour => read(hour.ms, AbortSignal.any([signal, AbortSignal.timeout(20000)]))))
        signal.throwIfAborted()
        for (const [index, item] of batch.entries()) {
          if (item.status === 'rejected') throw Error('Missing hour')
          result.push(accumulate(hours[index].ms, item.value, result.at(-1)))
          loaded.current = result.slice()
          setFrames(loaded.current)
        }
      }
    }
    load(run).catch(() => {
      if (signal.aborted) return
      if (!loaded.current.length && nextGrid.current) nextGrid.current()
      else setError('Stopped at a missing hour. No gaps filled. Try another model.')
    })
    return () => controller.abort()
  }, [run, area, target, layer])

  useEffect(() => {
    if (!playing) return
    if (hour === frames.length) { setPlaying(false); return }
    const timer = window.setTimeout(() => {
      setStep(hour + 1)
      if (orbit) setCamera(previous => ({ ...previous, angle: previous.angle + 75 / frames.length, tilt: Math.min(66, previous.tilt + 32 / frames.length) }))
    }, Math.max(140, Math.min(500, 15000 / frames.length)))
    return () => clearTimeout(timer)
  }, [playing, frames.length, hour, orbit])

  useEffect(() => {
    const element = canvas.current
    if (!element || !field) return
    const observer = new ResizeObserver(() => draw(element, field, heights, pins, camera, bounds))
    observer.observe(element)
    return () => observer.disconnect()
  }, [field, heights, pins, camera, bounds])

  function seek(index: number) { setPlaying(false); setStep(index) }
  const complete = !!frames.length && (frames.length === target || !!error)
  const first = mode === 'total' ? 0 : 1
  const date = frame?.ms ?? startTime
  const next = Math.min(limit * 2, run?.steps.length ?? 0)
  return <>
    <div className="storm-stage">
      <div className="storm-readout"><strong>{trackPeak ? `Storm max · ${position.la.toFixed(2)}, ${position.lo.toFixed(2)}` : resort.n}</strong>
        <div><b>{current == null || !Number.isFinite(current) ? '—' : convert(current).toFixed(feet ? 1 : 2)}</b> {unit}</div>
        {mode === 'total' ? `${hour} h cumulative` : 'Hourly'} {layer === 'snow' ? 'snowfall' : 'precipitation'}
      </div>
      {field && <canvas ref={canvas} aria-label="3D forecast. Drag to rotate and tilt." onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId)
        setOrbit(false)
        drag.current = { left: event.clientX, top: event.clientY, start: camera }
      }} onPointerMove={event => {
        const origin = drag.current
        if (!origin) return
        setCamera({ ...origin.start, angle: origin.start.angle + (event.clientX - origin.left) * 0.45, tilt: Math.min(79, Math.max(8, origin.start.tilt - (event.clientY - origin.top) * 0.35)) })
      }} onLostPointerCapture={() => { drag.current = null }} />}
      {!field && <div className="storm-empty" role="status">{error || `Reading ${grid.label}…`}</div>}
      <div className="storm-camera">
        <button aria-label="Reset camera" onClick={() => setCamera(initial)}><span style={{ transform: `rotate(${camera.angle}deg)` }}>↑ N</span></button>
        <button aria-label="Rotate left" onClick={() => setCamera({ ...camera, angle: camera.angle - 25 })}>↶</button>
        <button aria-label="Rotate right" onClick={() => setCamera({ ...camera, angle: camera.angle + 25 })}>↷</button>
        <button aria-label="Zoom in" onClick={() => setCamera({ ...camera, zoom: Math.min(3, camera.zoom + 0.25) })}>+</button>
        <button aria-label="Zoom out" onClick={() => setCamera({ ...camera, zoom: Math.max(0.5, camera.zoom - 0.25) })}>−</button>
      </div>
      {date && <div className="storm-date"><strong>{new Date(date).toLocaleDateString(undefined, { weekday: 'long' })}</strong>{new Date(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</div>}
      <div className="storm-key">{layer === 'snow' ? 'Snowfall' : 'Water'} ({unit}) · {grid.label}
        <div>{bounds.map((bound, index) => <span style={{ borderTopColor: palette[index] }} key={bound}>{index % 2 === 0 ? Number(convert(bound).toFixed(2)) : ''}</span>)}</div>
      </div>
    </div>
    <div className="storm-footer">
      <div className="storm-status"><strong>{date ? clock(date) : '3D storm forecast'}</strong>
        {error && field ? <span role="status">{error}</span> : <span>{frames.length}/{target} h loaded</span>}
        {complete && !error && next > target && <button onClick={() => { setStep(null); setPlaying(false); setTrackPeak(false); setLimit(next) }}>Load to {next} h</button>}
        <button disabled={!complete} aria-pressed={trackPeak} onClick={() => { setTrackPeak(!trackPeak); setPlaying(false) }}>Storm max</button>
        <button aria-pressed={orbit} onClick={() => setOrbit(!orbit)}>Orbit</button>
      </div>
      <div className="storm-bar">
        <button disabled={!complete} aria-label={playing ? 'Pause storm' : 'Play storm'} onClick={() => {
          if (!playing && hour === frames.length) { setStep(first); if (orbit) setCamera(initial) }
          setPlaying(!playing)
        }}>{playing ? <IconPause /> : <IconPlay />}</button>
        <button aria-label="Previous hour" disabled={hour <= first} onClick={() => seek(hour - 1)}>‹</button>
        <input aria-label="Storm hour" type="range" min={first} max={Math.max(first, frames.length)} value={hour} disabled={!field} onChange={event => seek(Number(event.target.value))} />
        <button aria-label="Next hour" disabled={hour >= frames.length} onClick={() => seek(hour + 1)}>›</button>
      </div>
      <small>{fallback && 'Fallback · '}{grid.label} via Open-Meteo{run && startTime && ` · Run ${clock(Date.parse(run.reference))} · From ${clock(startTime)}`} · {area.km} km across · {flat ? 'Terrain unavailable' : heights ? 'Mapzen terrain' : 'Loading terrain'} · Drag to orbit. Heights exaggerated. {layer === 'snow' ? `${grid.phase ? 'Temperature-based phase and depth' : 'Snow water converted to depth'} estimate, not summit depth.` : 'Rain and snow water equivalent.'} {Math.abs(resort.la) > 87 && 'Polar edge uses nearest supported latitude.'}</small>
    </div>
  </>
}
