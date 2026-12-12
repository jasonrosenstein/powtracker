import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadDataset } from './data.ts'
import { fetchLive } from './live.ts'

const mountain = { id: 'test', n: 'Hill', cc: 'US', co: 'USA', rg: 'Utah', la: 45, lo: -110, b: 1000, t: 2000, km: 5, li: 2, p: [] }
const day = '2026-01-02T00:00:00Z'
const matrix = [[1, 2, 3], [2, 3, 4], [3, 4, 5]]
const snow = { w: matrix, hi: matrix, lo: matrix, p: matrix, d: matrix, mm: matrix, n: [1, 1, 1], t: [0, 1], d0: '2026-01-02' }
const forecast = { generated: day, models: ['test'], resorts: { test: snow } }
const resorts = { generated: day, source: 'test', passes: [], resorts: [mountain] }

function network(data: unknown = forecast, optional?: (signal: AbortSignal) => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('resorts.json')) return Response.json(resorts)
    if (url.endsWith('forecast.json')) return Response.json(data)
    return optional ? optional(init.signal!) : new Response(null, { status: 503 })
  }))
}

function cache() {
  let stored: Response | undefined
  const entry = {
    match: async () => stored?.clone(),
    put: vi.fn(async (_: string, response: Response) => { stored = response }),
  }
  vi.stubGlobal('caches', { open: async () => entry })
  return entry
}

function hang(signal: AbortSignal): Promise<Response> {
  return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('last good rankings', () => {
  it('uses one consistent snapshot with its original timestamp through outages and bad deploys', async () => {
    const entry = cache()
    network()
    expect((await loadDataset()).fallback).toBe(false)
    for (const bad of [{}, { ...forecast, generated: 'invalid' }, { ...forecast, resorts: {} },
      { ...forecast, resorts: { test: {} } }, { ...forecast, generated: '2099-01-01T00:00:00Z' },
      { ...forecast, resorts: { test: { ...snow, n: [0, 0, 0] } } }, { ...forecast, generated: '2025-12-31T00:00:00Z' }]) {
      network(bad)
      expect((await loadDataset()).fallback).toBe(true)
    }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('offline')))
    const restored = await loadDataset()
    expect(restored.generated).toEqual(new Date(day))
    expect(restored.rows[0].f?.w).toEqual(matrix)
    expect(entry.put).toHaveBeenCalledOnce()
    network({ ...forecast, generated: '2026-01-03T00:00:00Z' })
    expect((await loadDataset()).fallback).toBe(false)
    expect(entry.put).toHaveBeenCalledTimes(2)
  })

  it('works without storage, but a cold outage still reports a retriable error', async () => {
    vi.stubGlobal('caches', { open: async () => { throw Error('storage disabled') } })
    network()
    expect((await loadDataset()).rows).toHaveLength(1)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('offline')))
    await expect(loadDataset()).rejects.toThrow('offline')
  })

  it('does not hang on a stalled database open and keeps the Cache API fallback', async () => {
    vi.useFakeTimers()
    const old = cache()
    vi.stubGlobal('indexedDB', { open: () => ({}) })
    network()
    const fresh = loadDataset()
    await vi.advanceTimersByTimeAsync(2500)
    expect((await fresh).fallback).toBe(false)
    expect(old.put).toHaveBeenCalledOnce()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('offline')))
    const offline = loadDataset()
    await vi.advanceTimersByTimeAsync(2500)
    expect((await offline).fallback).toBe(true)
  })

  it('returns fresh rankings when Cache Storage hangs', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('caches', { open: () => new Promise(() => {}) })
    network()
    const fresh = loadDataset()
    await vi.advanceTimersByTimeAsync(4500)
    expect((await fresh).rows).toHaveLength(1)
  })

  it('bounds an optional station request without losing the rankings', async () => {
    vi.useFakeTimers()
    network(forecast, hang)
    const result = loadDataset()
    await vi.advanceTimersByTimeAsync(5000)
    expect((await result).rows[0].o).toBeUndefined()
  })

  it('falls back when the required forecast hangs, even after headers arrive', async () => {
    vi.useFakeTimers()
    cache()
    network()
    await loadDataset()
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('forecast.json')) return { ok: true, json: () => hang(init.signal!) }
      return Response.json(resorts)
    })
    const result = loadDataset()
    await vi.advanceTimersByTimeAsync(13_000)
    expect((await result).fallback).toBe(true)
  })

  it('ends a stalled live model request so the detail screen can show snapshot totals', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => hang(init.signal!))
    const result = expect(fetchLive(mountain, new AbortController().signal)).rejects.toThrow(/timed out/i)
    await vi.advanceTimersByTimeAsync(15_000)
    await result
  })
})

it('gives the native bundled copy a new deadline after a network timeout', async () => {
  vi.useFakeTimers()
  vi.resetModules()
  vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }))
  try {
    const { fetchSnapshot } = await import('./origin.ts')
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      if (url.startsWith('https:')) return hang(init.signal!)
      init.signal!.throwIfAborted()
      return Response.json(forecast)
    })
    vi.stubGlobal('fetch', fetch)
    const result = fetchSnapshot('forecast.json')
    await vi.advanceTimersByTimeAsync(13_000)
    expect(await result).toEqual(forecast)
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally {
    vi.doUnmock('@capacitor/core')
    vi.resetModules()
  }
})
