// npm run build && node scripts/check-snow-history-ui.ts: the built UI and genuine
// archive first, then explicit fixtures for future matches and transport errors.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import type { SnowHistoryRecord } from '../src/lib/snow-history.ts'

const server = process.argv[2] ? null : await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({ channel: 'chrome' })
const base = process.argv[2] ?? server!.resolvedUrls!.local[0], id = 'effda1f2'
const row: SnowHistoryRecord = { kind:'station', source:'Test network', site:'Test board', period:'24h', elevationM:1800, at:'2026-11-12T09:00:00Z', start:'2026-11-11T09:00:00Z', collectedAt:'2026-11-12T10:00:00Z', measuredCm:0, forecast:{ cm:3, elevationM:1803, issuedAt:'2026-11-10T23:40:00Z' } }
const actual = {cm:12, site:'Test board', source:'Test network', elevationM:1800}
const run = { issuedAt:'2026-11-01T09:15:00Z', savedAt:'2026-11-01T09:22:00Z', startSec:Date.parse('2026-11-01T09:00:00Z')/1000, elevationM:[1380,1803,2226], cm:[[1,2,3],[4,10,20],[8,17,31]], checks:[[null,null,null],[null,actual,null],[null,null,null]] }
try {
  const page = await browser.newPage({ colorScheme:'dark', viewport:{ width:320, height:740 } })
  await page.route(url => /^https?:$/.test(url.protocol) && url.origin !== new URL(base).origin, r => r.abort())
  await page.addInitScript(() => localStorage.setItem('pow:units', JSON.stringify('metric')))
  let requests = 0
  page.on('request', r => { if(r.url().includes('/data/history/')) requests++ })
  await page.goto(`${base}#r=${id}`)
  const tab = page.getByRole('button',{ name:'Snow history', exact:true })
  await tab.waitFor(); assert.equal(requests, 0, 'rankings/forecast should not download history')
  await tab.click()
  const past = page.getByRole('region',{name:'Past outlooks'}), history = page.getByRole('region',{name:'Snowfall history and forecast accuracy'})
  await past.waitFor(); assert.equal(requests, 1)
  const real = await fetch(`${base}data/history/${id}.json`).then(r => r.json())
  assert.equal(real.resortId, id); assert.equal(await past.getByRole('listitem').count(), Math.min(real.outlooks.length,5))

  let response: 'error'|'populated'|'empty' = 'error'
  await page.route(`**/data/history/${id}.json`, route => response === 'error' ? route.fulfill({status:503,body:''}) : route.fulfill({json:{version:1,resortId:id,outlooks:response==='empty'?[]:[run],records:response==='empty'?[]:[row,{...row, site:'Test operator',kind:'operator',start:null,forecast:undefined,measuredCm:4}]}}))
  await page.getByRole('button',{name:'Snow forecast',exact:true}).click(); await tab.click()
  await history.getByText(/couldn’t be loaded/).waitFor(); response='populated'; await history.getByRole('button',{name:'Try again'}).click()
  await past.getByText('2 cm low').waitFor(); await history.getByText('3 cm high').waitFor(); await history.getByText('0 cm',{exact:true}).waitFor()
  await history.getByLabel('Only reports with a forecast check').check(); assert.equal(await history.getByRole('listitem').count(),1)
  await past.getByLabel('Forecast period').selectOption('0'); await past.getByText('No complete measurement').waitFor()
  await past.getByLabel('Elevation',{exact:true}).selectOption('2'); await past.getByText('8 cm',{exact:true}).waitFor()
  assert.ok(await page.locator('.detail').evaluate(el=>el.scrollWidth<=el.clientWidth),'history should fit a narrow phone')
  response='empty'; await page.getByRole('button',{name:'Snow forecast',exact:true}).click(); await tab.click()
  await history.getByText(/No measured snowfall reports/).waitFor(); await past.getByText(/No rankings forecasts/).waitFor()
  console.log('PASS: actual Mt. Hood archive; on-demand fetch, 3/7/14 period and elevation selectors, high/low differences, measured zero, unscored, empty, retry, and 320 px layout.')
} finally { await browser.close(); await server?.close() }
