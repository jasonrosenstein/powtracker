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
    await page.locator('.star').first().click()
    const saved = await page.locator('.star[aria-pressed=true]').getAttribute('aria-label')
    await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated')
    mode = 'fail'
    await context.setOffline(true)
    const offline = await page.reload()
    assert.equal(offline?.fromServiceWorker(), true)
    await page.getByText('Showing saved rankings.', { exact: false }).waitFor()
    await page.getByRole('tab', { name: /Saved/ }).click()
    assert.equal(await page.locator('.star').count(), 1)
    assert.equal(await page.locator('.star').getAttribute('aria-label'), saved)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    mode = 'fresh'
    await context.setOffline(false)
    await page.locator('main .notice.is-warn').waitFor({ state: 'hidden' })
    assert.equal(await page.locator('.star').getAttribute('aria-label'), saved)
    assert.deepEqual(errors, [])
    console.log(`PASS  ${width}px · cold retry, stale forecast, offline reload, saved mountain, reconnect`)
    await context.close()
  }
} finally {
  await browser.close()
  await server.close()
}
