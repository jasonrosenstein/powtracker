// npm run build && node scripts/check-offline.ts — exercises the production worker
// in isolated Chrome profiles, without touching a live weather or payment service.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
try {
  const url = server.resolvedUrls!.local[0]
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 } })
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    await page.clock.install()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    let mode: 'fail' | 'old' | 'fresh' = 'fail'
    await page.route('**/data/forecast.json', async route => {
      if (mode === 'fail') return route.fulfill({ status: 503, body: 'unavailable' })
      const data = await (await route.fetch()).json()
      data.generated = new Date(Date.now() - (mode === 'old' ? 48 : 1) * 3600_000).toISOString()
      return route.fulfill({ json: data })
    })
    await page.goto(url)
    await page.getByRole('alert').waitFor()
    mode = 'old'
    await page.getByRole('button', { name: 'Try again' }).click()
    await page.getByText('The forecast is overdue.', { exact: false }).waitFor()
    // A routine age update used to drop every page past the first 50 rows.
    const stars = page.locator('.star')
    await stars.nth(49).scrollIntoViewIfNeeded()
    await stars.nth(99).waitFor()
    await stars.nth(10).scrollIntoViewIfNeeded()
    await page.clock.fastForward(301_000)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.ok(await stars.count() >= 100)
    const search = page.locator('#f-q')
    await search.fill('Val d’Isère')
    await page.getByRole('button', { name: /Save Tignes/ }).waitFor()
    await search.fill('Austria solden')
    const save = page.getByRole('button', { name: 'Save Sölden', exact: true })
    await save.waitFor()
    if (width === 390) {
      await page.getByRole('button', { name: 'Worldwide' }).click()
      await page.getByRole('button', { name: 'Asia', exact: true }).click()
      await page.getByRole('button', { name: 'Close filters' }).click()
    } else {
      await page.locator('#f-region').selectOption('Asia')
    }
    assert.equal(await stars.count(), 0)
    await page.getByRole('button', { name: 'Clear filters and keep search' }).click()
    assert.equal(await search.inputValue(), 'Austria solden')
    await save.click()
    const saved = await page.locator('.star[aria-pressed=true]').getAttribute('aria-label')
    await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated')
    mode = 'fail'
    await context.setOffline(true)
    const offline = await page.reload()
    assert.equal(offline?.fromServiceWorker(), true)
    await page.getByText('Showing saved rankings.', { exact: false }).waitFor()
    await page.getByRole('tab', { name: /Saved/ }).click()
    await search.fill('soelden')
    assert.equal(await page.locator('.star').count(), 1)
    assert.equal(await page.locator('.star').getAttribute('aria-label'), saved)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    mode = 'fresh'
    await context.setOffline(false)
    await page.locator('main .notice.is-warn').waitFor({ state: 'hidden' })
    assert.equal(await page.locator('.star').getAttribute('aria-label'), saved)
    assert.deepEqual(errors, [])
    console.log(`PASS  ${width}px · cold retry, paging, international search, filter reset, offline reload, saved mountain, reconnect`)
    await context.close()
  }
} finally {
  await browser.close()
  await server.close()
}
