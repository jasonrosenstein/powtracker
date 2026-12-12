// Where the app is running and where its data lives. On the web the data files sit beside the
// page. The iPhone app carries a copy from the day it was built, so it reads the live site
// instead and keeps its own copy for when there is no connection.
import { Capacitor } from '@capacitor/core'

/** True inside the iPhone app. */
export const NATIVE = Capacitor.isNativePlatform()
export const SITE = 'https://powtracker.app/'
const BESIDE = `${import.meta.env.BASE_URL}data/`

// In the native app, a failed or slow network attempt must leave the
// bundled file a chance to load with its own deadline.
async function readData<T>(file: string, read: (url: string) => Promise<T>): Promise<T> {
  if (NATIVE) {
    try {
      return await read(`${SITE}data/${file}`)
    } catch {
      /* offline: use the copy the app was built with */
    }
  }
  return read(BESIDE + file)
}

export function fetchData(file: string, init?: RequestInit): Promise<Response> {
  return readData(file, async url => {
    const res = await fetch(url, init)
    if (NATIVE && url.startsWith(SITE) && !res.ok) throw new Error(`${file}: HTTP ${res.status}`)
    return res
  })
}

export function fetchSnapshot<T>(file: string, ms = 12_000): Promise<T> {
  return readData(file, url => withTimeout(ms, async signal => {
    const res = await fetch(url, { cache: 'no-cache', signal })
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`)
    return (await res.json()) as T
  }))
}

/** Keep the deadline through body download, not just the response headers. */
export async function withTimeout<T>(ms: number, read: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal): Promise<T> {
  const ctl = new AbortController()
  const cancel = () => ctl.abort(parent?.reason)
  if (parent?.aborted) cancel()
  else parent?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => ctl.abort(new Error('The request timed out')), ms)
  try {
    return await read(ctl.signal)
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', cancel)
  }
}

/** A link to one mountain that works for whoever it is sent to. */
export const shareUrl = (resortId: string) => (NATIVE ? `${SITE}#r=${resortId}` : location.href)
