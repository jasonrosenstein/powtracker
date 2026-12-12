import { useCallback, useEffect, useRef, useState } from 'react'
import type { LatLon } from './data.ts'

/**
 * State remembered in this browser across visits. Storage can be unavailable (private windows,
 * blocked site data), so every access is guarded and the app works without it.
 */
export function usePersisted<T>(key: string, initial: T | (() => T)): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(`pow:${key}`)
      if (raw != null) return JSON.parse(raw) as T
    } catch {
      /* fall through to the default */
    }
    return typeof initial === 'function' ? (initial as () => T)() : initial
  })
  const set = useCallback(
    (v: T) => {
      setValue(v)
      try {
        localStorage.setItem(`pow:${key}`, JSON.stringify(v))
      } catch {
        /* not remembered, still applied */
      }
    },
    [key],
  )
  return [value, set]
}

const SAVED_KEY = 'pow:saved'

function readSaved(): string[] | null {
  let raw
  try {
    raw = localStorage.getItem(SAVED_KEY)
  } catch {
    return null // Access denied. Never overwrite an unreadable list.
  }
  if (!raw) return []
  try {
    const ids: unknown = JSON.parse(raw)
    return Array.isArray(ids)
      ? [...new Set(ids.filter((id): id is string => typeof id === 'string' && !!id.trim()))]
      : []
  } catch {
    return []
  }
}

/** Keep tabs and restored pages in sync. A failed write leaves a usable tab-local list. */
export function useSaved() {
  const [saved, setSaved] = useState(() => readSaved() ?? [])
  // A rejected write can occur while another click is waiting for the lock.
  const tabOnly = useRef<string[] | null>(null)
  const [temporary, setTemporary] = useState(false)
  const isSaved = useCallback((id: string) => saved.includes(id), [saved])
  useEffect(() => {
    if (temporary) return
    const sync = () => {
      const ids = readSaved()
      if (ids && !tabOnly.current) setSaved(ids)
    }
    const changed = (e: StorageEvent) => {
      if (e.key === SAVED_KEY || e.key === null) sync()
    }
    window.addEventListener('storage', changed)
    window.addEventListener('pageshow', sync)
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      window.removeEventListener('storage', changed)
      window.removeEventListener('pageshow', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [temporary])

  const toggle = async (id: string, allowAdd: (count: number) => boolean) => {
    // Capture intent while the button still reflects what the user clicked. Read,
    // check the plan and write inside one exclusive section across same-origin tabs.
    const removing = isSaved(id)
    const apply = () => {
      const stored = tabOnly.current ? null : readSaved()
      const current = stored ?? tabOnly.current ?? saved
      if (removing !== current.includes(id) || (!removing && !allowAdd(current.length))) {
        setSaved(current)
        return
      }
      const next = removing ? current.filter(x => x !== id) : [...current, id]
      if (stored) {
        try {
          localStorage.setItem(SAVED_KEY, JSON.stringify(next))
        } catch {
          tabOnly.current = next
        }
      } else {
        tabOnly.current = next
      }
      if (tabOnly.current) setTemporary(true)
      setSaved(next)
    }

    if (tabOnly.current) return apply()
    let entered = false
    try {
      if (navigator.locks) {
        await navigator.locks.request(SAVED_KEY, () => {
          entered = true
          apply()
        })
        return
      }
    } catch (error) {
      // Some embedded browsers expose locks but disallow acquiring them.
      if (entered) throw error
    }
    apply()
  }
  return { saved, isSaved, toggle, temporary }
}

export type Locating = { status: 'idle' } | { status: 'asking' } | { status: 'ready'; here: LatLon } | { status: 'failed'; message: string }

/** The viewer's position, asked for only when they choose to sort by distance. */
export function useLocation(): [Locating, () => void] {
  const [state, setState] = useState<Locating>({ status: 'idle' })
  const locate = useCallback(() => {
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      setState({ status: 'failed', message: 'This browser will not share a location with this page.' })
      return
    }
    setState({ status: 'asking' })
    navigator.geolocation.getCurrentPosition(
      (pos) => setState({ status: 'ready', here: { lat: pos.coords.latitude, lon: pos.coords.longitude } }),
      (err) => setState({ status: 'failed', message: err.code === err.PERMISSION_DENIED ? 'Location access was declined.' : 'Your location could not be found.' }),
      { maximumAge: 600_000, timeout: 15_000 },
    )
  }, [])
  return [state, locate]
}

export type Async<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; message: string }

/** Avoid polling a backgrounded phone. Catch up immediately when it becomes visible again. */
export function onVisibleInterval(run: () => void, ms: number): () => void {
  let due = Date.now() + ms, timer: number | undefined
  const schedule = () => {
    window.clearTimeout(timer)
    if (document.hidden) return
    if (Date.now() >= due) { due = Date.now() + ms; run() }
    timer = window.setTimeout(schedule, Math.max(1, due - Date.now()))
  }
  schedule()
  document.addEventListener('visibilitychange', schedule)
  window.addEventListener('pageshow', schedule)
  return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', schedule); window.removeEventListener('pageshow', schedule) }
}

/** Run an abortable load when `deps` change. Optional polling retains the displayed result
 * during the request, but reports a failed refresh instead of presenting old data as current. */
export function useAsync<T>(load: (signal: AbortSignal) => Promise<T>, deps: readonly unknown[], pollMs?: number): Async<T> {
  const [state, setState] = useState<Async<T>>({ status: 'loading' })
  useEffect(() => {
    let ctl: AbortController
    const read = () => {
      ctl?.abort()
      const current = ctl = new AbortController()
      load(current.signal).then(
        (data) => !current.signal.aborted && setState({ status: 'ready', data }),
        (e: unknown) => !current.signal.aborted && setState({ status: 'error', message: e instanceof Error ? e.message : String(e) }),
      )
    }
    setState({ status: 'loading' })
    read()
    const stop = pollMs ? onVisibleInterval(read, pollMs) : undefined
    return () => { stop?.(); ctl.abort() }
    // The caller lists what the load depends on.
  }, [...deps, pollMs])
  return state
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const on = () => setMatches(mq.matches)
    mq.addEventListener('change', on)
    on()
    return () => mq.removeEventListener('change', on)
  }, [query])
  return matches
}

/** "3 hours ago", "2 days ago". */
export function fmtAgo(then: Date, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - then.getTime()) / 60_000))
  if (mins < 2) return 'just now'
  if (mins < 90) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 36) return `${hours} h ago`
  return `${Math.round(hours / 24)} days ago`
}
