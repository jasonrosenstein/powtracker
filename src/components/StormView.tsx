import { useEffect, useMemo, useRef, useState } from 'react'
import { accumulate, CENTER, region, relief, SIDE, stormReader, type Frame } from '../lib/storm.ts'
import { fetchModelRun, HOUR_MS, HRRR_DOMAIN, OM_DOMAIN, type ModelRun } from '../lib/weather-layers.ts'
import { snowUnit, snowValue, type Units } from '../lib/units.ts'
import type { Resort } from '../lib/types.ts'
import type { Row } from '../lib/data.ts'
import { IconPause, IconPlay } from './icons.tsx'
import { useDialogFocus } from './Controls.tsx'

const palette = ['#24344c', '#617fb8', '#80cfef', '#ffe272', '#ff922e', '#ec3c48', '#93226c', '#bd83ff', '#fbfaff']
const thresholds = { hourly: [0, 0.05, 0.15, 0.3, 0.6, 1, 2, 3, 5], total: [0, 0.2, 1, 3, 6, 12, 25, 50, 100] }
type Mode = keyof typeof thresholds
type Camera = { angle: number; tilt: number; zoom: number }
type Pin = { name: string; index: number }
const initial = { angle: -24, tilt: 48, zoom: 1 }
const clock = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

function draw(canvas: HTMLCanvasElement, values: Float32Array, heights: Float32Array | null, pins: Pin[], camera: Camera, mode: Mode) {
  const context = canvas.getContext('2d')
  if (!context) return
  const width = canvas.clientWidth, height = canvas.clientHeight
  const density = Math.min(devicePixelRatio, 2)
  canvas.width = width * density
  canvas.height = height * density
  context.scale(density, density)
  const rad = Math.PI / 180, angle = camera.angle * rad, tilt = camera.tilt * rad
  const scale = Math.min(width * 0.86, height * 1.08) * camera.zoom
  const projected = Array.from(values, (value, index) => {
    const east = index % SIDE / (SIDE - 1) - 0.5, south = Math.floor(index / SIDE) / (SIDE - 1) - 0.5
    const across = east * Math.cos(angle) - south * Math.sin(angle)
    const depth = east * Math.sin(angle) + south * Math.cos(angle)
    const terrain = Math.max(0, heights?.[index] ?? 0) / 43000
    const snow = Number.isFinite(value) ? Math.min(0.34, Math.sqrt(value / thresholds[mode].at(-1)!) * 0.22) : 0
    const perspective = 1 / (1 - depth * 0.35)
    const surface = terrain + snow
    return { left: width / 2 + scale * perspective * across,
      top: height * 0.56 + scale * perspective * (depth * Math.cos(tilt) - surface * Math.sin(tilt)), depth, surface }
  })
  const cells = projected.map((_, index) => index).filter(index => index % SIDE < SIDE - 1 && index + SIDE < values.length)
  cells.sort((first, second) => projected[first].depth - projected[second].depth)
  context.lineWidth = 0.85
  for (const index of cells) {
    const corners = [index, index + 1, index + 1 + SIDE, index + SIDE]
    const mean = corners.reduce((sum, corner) => sum + values[corner], 0) / 4
    if (!Number.isFinite(mean)) continue
    context.beginPath()
    for (const corner of corners) context.lineTo(projected[corner].left, projected[corner].top)
    context.closePath()
    context.fillStyle = context.strokeStyle = palette[thresholds[mode].findLastIndex(bound => mean >= bound)]
    context.fill()
    context.stroke()
    const slope = projected[index].surface - projected[index + SIDE + 1].surface
    context.fillStyle = slope < 0 ? `rgba(1,7,25,${Math.min(0.45, -slope * 16)})` : `rgba(229,243,255,${Math.min(0.38, slope * 16)})`
    context.fill()
  }
  const placed: { left: number; top: number; half: number }[] = []
  context.textAlign = 'center'
  for (const pin of pins) {
    const { left, top } = projected[pin.index]
    const focus = pin.index === CENTER
    context.font = `${focus ? '750 14' : '600 12'}px system-ui`
    const half = context.measureText(pin.name).width / 2 + 5
    const offset = focus ? 39 : 17
    if (!focus && (left < half || left + half > width || top < 40 || top > height - 12 || placed.some(label => Math.abs(left - label.left) < half + label.half && Math.abs(top - offset - label.top) < 34))) continue
    placed.push({ left, top: top - offset, half })
    context.strokeStyle = '#061326'
    context.lineWidth = 4
    context.strokeText(pin.name, left, top - offset)
    context.fillStyle = focus ? '#a0f9ff' : '#ffffff'
    context.fillText(pin.name, left, top - offset)
    if (focus) context.fillRect(left - 1, top - offset + 5, 2, offset - 5)
    context.beginPath()
    context.arc(left, top, focus ? 5 : 3, 0, Math.PI * 2)
    context.stroke()
    context.fill()
  }
}

export function StormView({ resort, rows, units, close }: { resort: Resort; rows: readonly Row[]; units: Units; close: () => void }) {
  const dialog = useRef<HTMLDivElement>(null)
  useDialogFocus(dialog)
  const [domain, setDomain] = useState(resort.cc === 'US' && resort.la < 50 && resort.la > 24 && resort.lo > -125 && resort.lo < -66 ? HRRR_DOMAIN : OM_DOMAIN)
  const [camera, setCamera] = useState(initial)
  const [mode, setMode] = useState<Mode>('total')
  const [run, setRun] = useState<ModelRun>()
  const [frames, setFrames] = useState<Frame[]>([])
  const [limit, setLimit] = useState(12)
  const [step, setStep] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [follow, setFollow] = useState(true)
  const [error, setError] = useState('')
  const [heights, setHeights] = useState<Float32Array | null>(null)
  const [flat, setFlat] = useState(false)
  const area = useMemo(() => region(resort, domain), [resort, domain])
  const pins = useMemo(() => [{ name: resort.n, index: CENTER }, ...rows.filter(row => row.r.id !== resort.id)
    .map(row => ({ name: row.r.n, index: area.indexOf(row.r), km: row.r.km })).filter(pin => pin.index >= 0 && pin.index !== CENTER)
    .sort((left, right) => right.km - left.km).slice(0, 26)], [area, rows, resort])
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ left: number; top: number; start: Camera } | null>(null)
  const selected = follow ? Math.max(0, frames.length - 1) : step
  const frame = frames[selected]
  const field = frame?.[mode]
  const current = field?.[CENTER]
  const target = Math.min(limit, run?.steps.length ?? limit)

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    setHeights(null); setFlat(false)
    relief(area.points, area.km).then(data => { if (!signal.aborted) setHeights(data) }).catch(() => { if (!signal.aborted) setFlat(true) })
    fetchModelRun(Date.now(), AbortSignal.any([signal, AbortSignal.timeout(12000)]), domain)
      .then(data => { if (!signal.aborted) setRun(data) })
      .catch(() => { if (!signal.aborted) setError('Forecast unavailable. Try the other grid.') })
    return () => controller.abort()
  }, [area, domain])

  const loaded = useRef<Frame[]>([])
  useEffect(() => {
    if (!run || run.domain !== domain) return
    const controller = new AbortController()
    const signal = controller.signal
    async function load(model: ModelRun) {
      const read = await stormReader(model, area.points)
      const result = loaded.current.slice()
      for (let start = result.length; start < target; start += 3) {
        signal.throwIfAborted()
        const hours = model.steps.slice(start, Math.min(start + 3, target))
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
    load(run).catch(() => { if (!signal.aborted) setError('Stopped at a missing hour. No gaps filled. Try another grid.') })
    return () => controller.abort()
  }, [run, area, target, domain])

  useEffect(() => {
    if (!playing || !frames.length) return
    if (step === frames.length - 1 && frames.length < target && !error) return
    const timer = window.setTimeout(() => setStep(index => (index + 1) % frames.length), 750)
    return () => clearTimeout(timer)
  }, [playing, frames.length, step, target, error])

  useEffect(() => {
    const element = canvas.current
    if (!element || !field) return
    const paint = () => draw(element, field, heights, pins, camera, mode)
    const observer = new ResizeObserver(paint)
    observer.observe(element)
    paint()
    return () => observer.disconnect()
  }, [field, heights, pins, camera, mode])

  function switchGrid(next: string) {
    setRun(undefined); setStep(0); setFollow(true); setFrames([]); loaded.current = []; setLimit(12); setPlaying(false); setError(''); setDomain(next)
  }

  function seek(index: number) {
    setPlaying(false); setFollow(false); setStep(index)
  }

  return <div className="storm" role="dialog" aria-label="3D storm forecast" aria-modal="true" ref={dialog} tabIndex={-1} onKeyDown={event => { if (event.key === 'Escape') close() }}>
    <div className="storm-bar">
      <select aria-label="Snow model" value={domain} onChange={event => switchGrid(event.target.value)}>
        <option value={HRRR_DOMAIN}>US · HRRR 3 km</option><option value={OM_DOMAIN}>World · GFS ~13 km</option>
      </select>
      <button aria-pressed={mode === 'total'} onClick={() => setMode('total')}>Total</button>
      <button aria-pressed={mode === 'hourly'} onClick={() => setMode('hourly')}>Hourly</button>
      <button className="storm-close" onClick={close} aria-label="Back to map">✕</button>
    </div>
    <div className="storm-stage">
      <div className="storm-readout"><strong>{resort.n}</strong>
        <div><b>{current == null ? '—' : snowValue(current, units).toFixed(2)}</b> {snowUnit(units)}</div>
        {mode === 'total' ? `New snow · ${frames.length ? selected + 1 : 0} h total` : 'New snow · last hour of frame'}
      </div>
      {field && <canvas ref={canvas} aria-label="Regional snow relief. Drag to rotate and tilt." onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { left: event.clientX, top: event.clientY, start: camera }
      }} onPointerMove={event => {
        const origin = drag.current
        if (!origin) return
        setCamera({ ...origin.start, angle: origin.start.angle + (event.clientX - origin.left) * 0.45, tilt: Math.min(79, Math.max(8, origin.start.tilt - (event.clientY - origin.top) * 0.35)) })
      }} onLostPointerCapture={() => { drag.current = null }} />}
      {!field && <div className="storm-empty" role="status">{error || 'Reading hourly snow and temperature grids…'}</div>}
      <div className="storm-camera">
        <button aria-label="Rotate left" onClick={() => setCamera({ ...camera, angle: camera.angle - 25 })}>↶</button>
        <button aria-label="Rotate right" onClick={() => setCamera({ ...camera, angle: camera.angle + 25 })}>↷</button>
        <button aria-label="Zoom in" onClick={() => setCamera({ ...camera, zoom: Math.min(3, camera.zoom + 0.25) })}>+</button>
        <button aria-label="Zoom out" onClick={() => setCamera({ ...camera, zoom: Math.max(0.5, camera.zoom - 0.25) })}>−</button>
        <button aria-label="Reset camera" onClick={() => setCamera(initial)}>⟲</button>
      </div>
      <div className="storm-key">{mode === 'total' ? 'Accumulation' : 'Hourly snow'} · {snowUnit(units)}
        <div>{thresholds[mode].map((bound, index) => <span style={{ borderTopColor: palette[index] }} key={bound}>{Number(snowValue(bound, units).toFixed(2))}</span>)}</div>
      </div>
    </div>
    <div className="storm-footer">
      <div className="storm-status"><strong>{frame ? `Ending ${clock(frame.ms)}` : '3D storm forecast'}</strong>
        {error && field ? <span role="status">{error}</span> : <span>{frames.length}/{target} h loaded</span>}
        {!error && frames.length === target && run && target < Math.min(48, run.steps.length) && <button onClick={() => { setFollow(true); setPlaying(false); setLimit(limit * 2) }}>Load to {Math.min(limit * 2, run.steps.length)} h</button>}
      </div>
      <div className="storm-bar">
        <button disabled={!frame} aria-label={playing ? 'Pause storm' : 'Play storm'} onClick={() => { setFollow(false); setPlaying(!playing) }}>{playing ? <IconPause /> : <IconPlay />}</button>
        <button aria-label="Previous hour" disabled={!selected} onClick={() => seek(selected - 1)}>‹</button>
        <input aria-label="Storm hour" type="range" min={0} max={Math.max(0, frames.length - 1)} value={selected} disabled={!frame} onChange={event => seek(Number(event.target.value))} />
        <button aria-label="Next hour" disabled={selected + 1 >= frames.length} onClick={() => seek(selected + 1)}>›</button>
      </div>
      <small>NOAA via Open-Meteo{run && ` · Run ${clock(Date.parse(run.reference))} · From ${clock(run.steps[0].ms - HOUR_MS)}`} · {area.km} km across · {flat ? 'Terrain unavailable' : 'Mapzen terrain'} · Drag to orbit. Heights exaggerated. Temperature-based grid estimate, not summit depth.</small>
    </div>
  </div>
}
