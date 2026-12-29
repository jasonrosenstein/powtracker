import { SIDE } from './storm.ts'

export type Camera = { angle: number; tilt: number; zoom: number }
export const palette = ['#152232', '#4a6076', '#91bada', '#46daff', '#1580dc', '#3322af', '#9738de', '#f75ac3', '#df154b', '#ff6431', '#ffd839', '#fff9a1', '#20c9aa', '#ffffff']
const colors = palette.map(hex => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16)))
type Vertex = { left: number; top: number; depth: number; surface: number; level: number }

export function surface(values: Float32Array, heights: Float32Array | null, focus: number, bounds: number[], camera: Camera, width: number, height: number) {
  const angle = camera.angle * Math.PI / 180, tilt = camera.tilt * Math.PI / 180
  const sine = Math.sin(angle), cosine = Math.cos(angle), pitch = Math.sin(tilt), overhead = Math.cos(tilt)
  const scale = Math.min(width * 1.22, height * 1.85) * camera.zoom
  const vertices = Array.from(values, (value, index) => {
    const east = (index % SIDE - focus % SIDE) / (SIDE - 1)
    const south = (Math.floor(index / SIDE) - Math.floor(focus / SIDE)) / (SIDE - 1)
    const across = east * cosine - south * sine, along = east * sine + south * cosine
    const terrain = Math.max(-100, heights?.[index] ?? 0) / 46000
    const rise = Number.isFinite(value) ? Math.min(0.22, Math.sqrt(value / bounds.at(-1)!) * 0.14) : 0
    const elevation = terrain + rise
    const perspective = 1 / (1 - along * 0.28)
    const band = bounds.findLastIndex(limit => value >= limit)
    const level = band < 0 || band === bounds.length - 1 ? band : band + (value - bounds[band]) / (bounds[band + 1] - bounds[band])
    return { left: width / 2 + scale * perspective * across,
      top: height * 0.56 + scale * perspective * (along * overhead - elevation * pitch),
      depth: along * pitch + elevation * overhead, surface: elevation, level }
  })
  const pixels = new Uint8ClampedArray(width * height * 4)
  const depths = new Float32Array(width * height).fill(-Infinity)
  function triangle(first: Vertex, next: Vertex, last: Vertex, light: number) {
    if (Math.min(first.level, next.level, last.level) < 0) return
    const left = Math.max(0, Math.ceil(Math.min(first.left, next.left, last.left)))
    const right = Math.min(width - 1, Math.floor(Math.max(first.left, next.left, last.left)))
    const top = Math.max(0, Math.ceil(Math.min(first.top, next.top, last.top)))
    const bottom = Math.min(height - 1, Math.floor(Math.max(first.top, next.top, last.top)))
    if (right < left || bottom < top) return
    const deltaX = next.left - first.left, deltaY = next.top - first.top
    const endX = last.left - first.left, endY = last.top - first.top
    const determinant = deltaX * endY - deltaY * endX
    if (Math.abs(determinant) < 1e-6) return
    for (let row = top; row <= bottom; row++) {
      for (let column = left; column <= right; column++) {
        const weight = ((column - first.left) * endY - (row - first.top) * endX) / determinant
        const tail = ((row - first.top) * deltaX - (column - first.left) * deltaY) / determinant
        const start = 1 - weight - tail
        if (Math.min(start, weight, tail) < -1e-6) continue
        const index = row * width + column
        const depth = first.depth * start + next.depth * weight + last.depth * tail
        if (depth <= depths[index]) continue
        depths[index] = depth
        const level = Math.max(0, Math.min(colors.length - 1.00001, first.level * start + next.level * weight + last.level * tail))
        const band = Math.floor(level), fraction = level - band
        for (let channel = 0; channel < 3; channel++) {
          pixels[index * 4 + channel] = light * (colors[band][channel] * (1 - fraction) + colors[band + 1][channel] * fraction)
        }
        pixels[index * 4 + 3] = 255
      }
    }
  }
  for (let index = 0; index < vertices.length - SIDE; index++) {
    if (index % SIDE === SIDE - 1) continue
    const first = vertices[index], east = vertices[index + 1], south = vertices[index + SIDE], opposite = vertices[index + SIDE + 1]
    const light = Math.max(0.54, Math.min(1.45, 1 + (opposite.surface - first.surface) * 42 + (east.surface - south.surface) * 16))
    triangle(first, east, south, light)
    triangle(east, opposite, south, light)
  }
  return { pixels, vertices }
}
