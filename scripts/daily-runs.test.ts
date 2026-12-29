import { describe, expect, it } from 'vitest'
import { category, currentReport, instant, latestBoard, readSnapshot } from '../src/lib/daily-runs.ts'
import { parseRuns } from '../src/lib/operator-runs.ts'
import { boardByResort, runBoards } from '../src/lib/run-boards.ts'
import { parseFeed } from '../src/lib/status.ts'

const snowshoe = boardByResort.get('1facaf3d')!
const stowe = boardByResort.get('1688ce1f')!
const now = Date.parse('2026-12-28T19:00:00Z')
const row = { id: '1', name: 'Bluehorn', area: 'East', label: 'Open', note: '' }
const report = { checked: '2026-12-28T18:54:00Z', stamp: '2026-12-28T18:47:00Z', runs: [row] }
const snapshot = (runs: unknown) => readSnapshot({ version: 1, boards: { '1facaf3d': { ...report, runs } } }).get('1facaf3d')
const trail = { Id: 1, Name: 'Upper', IsOpen: true, TrailInfo: '', IsTrailWork: false }
const html = (trails: unknown[], resort = 18) => `<script>FR.TerrainStatusFeed = ${JSON.stringify({
  IsSuccessful: true, Date: `/Date(${instant(report.stamp)})/`, ResortId: resort, GroomingAreas: [{ Name: 'East', Trails: trails }],
})};\n</script>`

describe('daily operator boards', () => {
  it('keeps a lift-only board without claiming a trail count', () => {
    const parsed = parseRuns(snowshoe, JSON.stringify({ Name: 'Snowshoe', LastUpdate: report.stamp,
      MountainAreas: [{ Lifts: [{ Id: 10, Name: 'Chair', Status: 'Open' }] }] }))
    const latest = latestBoard(snowshoe, undefined, { ...parsed, checked: report.checked }, now)
    expect(currentReport(snowshoe, latest, now)).toBeNull()
    expect(currentReport(snowshoe, latest, now, 'lifts')?.label).toBe('1/1 marked open')
  })
  it('reads the textual lift board, not numeric codes, and expires its hours locally', () => {
    const body = { IsSuccessful: true, Date: '2026-12-28T11:47:00.000000-07:00', ResortId: 18,
      GroomingAreas: [{ Name: 'East', Trails: [trail] }], Lifts: [{ Id: 9, Name: 'Chair', Mountain: 'East', Status: 'Scheduled', OpenTime: '08:30', CloseTime: '16:00' }] }
    const parsed = parseRuns(stowe, html([trail]) + `FR.TerrainStatusFeed = ${JSON.stringify(body)};\n`)
    expect(parsed.lifts?.[0]).toMatchObject({ area: 'East', label: 'Scheduled', detail: '08:30 – 16:00' })
    const saved = { ...parsed, checked: report.checked }
    expect(currentReport(stowe, saved, now, 'lifts')?.label).toBe('')
    expect(currentReport(stowe, saved, now + 86400000, 'lifts')).toBeNull()
  })
  it('separates lift and trail counts, holds, restrictions and unknowns', () => {
    const labels = ['Open', 'Expected', 'Open Ski & Ride School Only', 'OnHold', 'Wind Closure', 'Anticipated Weather Impact', '']
    const parsed = parseRuns(snowshoe, JSON.stringify({ Name: 'Snowshoe', LastUpdate: report.stamp, MountainAreas: [{
      Trails: [{ Id: 1, Name: 'Trail', Status: 'Closed' }], Lifts: labels.map((Status, Id) => ({ Status, Id, Name: `Lift ${Id}` })),
    }] }))
    const saved = readSnapshot({ version: 1, boards: { '1facaf3d': { ...parsed, checked: report.checked } } }).get('1facaf3d')
    expect(currentReport(snowshoe, saved, now, 'lifts')).toMatchObject({ label: '1/7 marked open', counts: { open: 1, partial: 1, hold: 1, scheduled: 1, closed: 1, unknown: 2 } })
    expect(currentReport(snowshoe, saved, now)?.label).toBe('0/1 marked open')
    expect(currentReport(snowshoe, report, now, 'lifts')).toBeNull()
  })
  it('identifies Canadian boards and distinguishes downhill skiing from touring and race restrictions', () => {
    const blue = boardByResort.get('c5f70b63')!
    const feed = { Name: 'Blue', LastUpdate: report.stamp, MountainAreas: [
      { Name: 'Nordic', Trails: [{ Id: 91, Name: 'Loop', Status: 'Open' }] },
      { Name: 'Uphill Travel', Trails: [{ Id: 92, Name: 'Climb', Status: 'Open' }] },
      { Name: 'Downhill', Trails: [{ Id: 1, Name: 'A', Status: 'Open', TrailSummary: '--' },
        { Id: 2, Name: 'B', Status: 'Open', TrailSummary: 'Race Training' },
        { Id: 3, Name: 'C', Status: 'Closed - Race / Event In-Progress' }] },
    ] }
    const board = parseRuns(blue, JSON.stringify(feed))
    expect(board.runs.map(category)).toEqual(['open', 'partial', 'closed'])
    expect(board.runs[1].note).toBe('Race Training')
    expect(() => parseRuns(blue, JSON.stringify({ ...feed, Name: 'Other' }))).toThrow()
    const tahoe = boardByResort.get('fa7bea0b')!
    expect(tahoe).toBe(boardByResort.get('86d9955c'))
    expect(currentReport(tahoe, report, now)?.label).toBe('Palisades Tahoe combined · 1/1 marked open')
  })

  it('counts only qualified board rows, not aliases or duplicate IDs', () => {
    expect(boardByResort.get('29d4f325')).toBe(boardByResort.get('856ac5fd'))
    expect(boardByResort.size).toBe(runBoards.flatMap(board => board.ids).length)
    expect(snapshot([row, row, { ...row, id: '2' }])?.runs).toHaveLength(2)
    expect(snapshot([row, { ...row, label: 'Closed' }])?.runs).toBeNull()
    expect(() => parseRuns(stowe, html([trail, { ...trail, IsOpen: false }]))).toThrow('Conflicting')
  })

  it('rejects empty boards, wrong identities and non-JSON assignments', () => {
    expect(() => parseRuns(stowe, html([]))).toThrow()
    expect(() => parseRuns(stowe, html([trail], 19))).toThrow()
    expect(() => parseRuns(stowe, 'FR.TerrainStatusFeed = doSomething();')).toThrow()
    expect(() => parseRuns(snowshoe, '{"Name":"Other"}')).toThrow()
  })

  it('keeps flagged openings visible and restrictions out of the ratio', () => {
    const board = parseRuns(stowe, html([trail, { ...trail, Id: 2, IsTrailWork: true },
      { ...trail, Id: 3, TrailInfo: 'Upper only' }, { ...trail, Id: 4, IsOpen: 'true' }]))
    const result = currentReport(stowe, { ...board, checked: report.checked }, now)
    expect(result?.label).toBe('2/4 marked open (1 with notes)')
    expect(result?.counts).toMatchObject({ open: 1, noted: 1, partial: 1, unknown: 1 })
    expect(category({ label: 'Open', note: 'Closed' })).toBe('unknown')
    expect(category({ label: 'Open', note: 'Ski-school only' })).toBe('partial')
    expect(category({ label: 'Open', note: 'On hold' })).toBe('hold')
    expect(category({ label: 'Closed (opens tomorrow)', note: '' })).toBe('closed')
  })

  it('preserves operator text and keeps the overlapping live parser conservative', () => {
    const labels = ['Open', 'Lower Open', 'Delayed', 'Open Ski & Ride School Only', '', 'Groomed', 'Scheduled']
    const feed = { Name: 'Snowshoe', LastUpdate: '2026-12-28T13:47:00-0500', MountainAreas: [{
      Name: 'East', Trails: labels.map((Status, Id) => ({ Status, Id, Name: `Run ${Id}` })),
    }] }
    const board = parseRuns(snowshoe, JSON.stringify(feed))
    expect(board.stamp).toBe('2026-12-28T18:47:00.000Z')
    expect(board.runs.map(run => run.label)).toEqual(labels.map(label => label || 'Not reported'))
    expect(board.runs.map(category)).toEqual(['open', 'partial', 'hold', 'partial', 'unknown', 'unknown', 'scheduled'])
    expect(parseFeed(feed).trails.map(item => item.state)).toEqual(['open', 'unknown', 'hold', 'unknown', 'unknown', 'unknown', 'scheduled'])
  })

  it('only shows zero when every listed run is explicitly closed', () => {
    for (const rows of [null, [], [null], [{}], [{ ...row, name: '' }], [{ ...row, note: 5 }]]) {
      expect(currentReport(snowshoe, snapshot(rows), now)).toBeNull()
    }
    for (const label of ['Delayed', 'Lower Open', 'Unknown', '']) {
      expect(currentReport(snowshoe, snapshot([{ ...row, label }]), now)?.label).toBe('')
    }
    expect(currentReport(snowshoe, snapshot([{ ...row, label: 'Closed' }]), now)?.label).toBe('0/1 marked open')
    expect(readSnapshot({ version: 2, boards: {} }).size).toBe(0)
  })

  it('enforces local dates, offsets, chronology and service date', () => {
    for (const stamp of [null, '2026-12-28T13:47:00', '2026-02-30T00:01:00Z', '2026-12-28T18:55:00Z', '2026-12-28T04:59:59Z']) {
      expect(currentReport(snowshoe, { ...report, stamp }, now)).toBeNull()
    }
    expect(currentReport(snowshoe, { ...report, serviceDate: '2026-12-27' }, now)).toBeNull()
    expect(currentReport(snowshoe, { ...report, checked: '2026-12-28T19:05:00Z' }, now)).toBeNull()
    for (const [zone, boundary] of [['America/New_York', '2026-12-29T05:00:00Z'], ['America/New_York', '2026-07-02T04:00:00Z'],
      ['Asia/Tokyo', '2026-12-28T15:00:00Z'], ['Pacific/Auckland', '2026-12-28T11:00:00Z']]) {
      const midnight = Date.parse(boundary)
      const stamp = new Date(midnight - 1000).toISOString()
      const prior = { ...report, stamp, checked: stamp }
      expect(currentReport({ ...snowshoe, zone }, prior, midnight - 1)?.label).toBe('1/1 marked open')
      expect(currentReport({ ...snowshoe, zone }, prior, midnight)).toBeNull()
    }
  })

  it('uses a newer report as a whole and withholds conflicting simultaneous reports', () => {
    const change = { ...report, runs: [{ ...row, label: 'Closed' }] }
    const newer = { ...change, stamp: '2026-12-28T18:53:00Z' }
    expect(latestBoard(snowshoe, report, newer, now)).toBe(newer)
    expect(latestBoard(snowshoe, newer, report, now)).toBe(newer)
    expect(latestBoard(snowshoe, report, change, now)?.runs).toBeNull()
  })
})
