// npm run build && node scripts/check-popup-ui.ts
// Exercise the production CSS import order. Only the external basemap is stubbed.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const server = process.argv[2] ? null : await preview({ preview: { host: '127.0.0.1', port: 0 } })
const base = process.argv[2] ?? server!.resolvedUrls!.local[0]
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
try {
  for (const colorScheme of ['dark', 'light'] as const) {
    const page = await browser.newPage({ colorScheme, viewport: { width: 390, height: 844 } })
    await page.route('https://tiles.openfreemap.org/**', r => r.fulfill({ json: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background' }] } }))
    await page.goto(base)
    await page.locator('#f-q').fill('Mt. Hood Meadows')
    await page.getByRole('tab', { name: 'Map' }).click()
    const map = page.locator('.map-shell .maplibregl-canvas')
    const card = page.locator('.maplibregl-popup-content')
    for (let i = 0; i < 8 && !(await card.count()); i++) {
      await map.click()
      await card.waitFor({ timeout: 1000 }).catch(() => {})
    }
    assert.match(await card.locator('.pop-name').innerText(), /Hood Meadows/)
    const ratios = await card.evaluate(el => {
      const lum = (color: string) => {
        const [r, g, b] = color.match(/\d+/g)!.map(Number).map(byte => byte / 255).map(s => s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4)
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const surface = getComputedStyle(el).backgroundColor
      const tip = getComputedStyle(el.parentElement!.querySelector('.maplibregl-popup-tip')!)
      if (![tip.borderTopColor, tip.borderBottomColor, tip.borderLeftColor, tip.borderRightColor].includes(surface)) throw Error('Pointer does not match card')
      return ['.pop-name', '.muted', '.pop-value', '.pop-btn', '.maplibregl-popup-close-button'].map(selector => {
        const style = getComputedStyle(el.querySelector(selector)!)
        const a = lum(style.color), b = lum(selector === '.pop-btn' ? style.backgroundColor : surface)
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      })
    })
    assert.ok(ratios.every(r => r >= 4.5), `${colorScheme} contrast: ${ratios}`)
    console.log(`${colorScheme}: name, location, snowfall, forecast button, close button contrast = ${ratios.map(r => r.toFixed(1)).join(', ')}`)
    await page.close()
  }
} finally {
  await browser.close()
  await server?.close()
}
