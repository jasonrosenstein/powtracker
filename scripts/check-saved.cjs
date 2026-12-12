// Standalone offline regression test. Requires the project dependencies, playwright-core and its Chromium
// and WebKit browsers. Run node scripts/check-saved.cjs. No dev server or data build.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium, webkit } = require('playwright-core')
const root = path.resolve(__dirname, '..')
const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8')

async function bundle() {
  const { build } = await import('vite')
  const { default: react } = await import('@vitejs/plugin-react')
  const entry = path.join(root, 'saved-fixture.tsx')
  const result = await build({
    root, configFile: false, publicDir: false, logLevel: 'error',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { write: false, lib: { entry, name: 'SavedFixture', formats: ['iife'] } },
    plugins: [react(), {
      name: 'saved-fixtures', enforce: 'pre',
      resolveId(id) {
        if (id === entry) return entry
        if (/\/(Plan|Detail|MapView|charts)\.tsx$|\/origin\.ts$/.test(id)) return '\0fixtures'
      },
      load(id) {
        if (id === entry) return `import {createRoot} from 'react-dom/client'
          import {App} from './src/App.tsx'
          createRoot(document.getElementById('root')).render(<App/>)`
        if (id === '\0fixtures') return `
        export const ProButton = () => null, Detail = ProButton, Spark = ProButton
        export default ProButton
        export const usePlan = () => ({ plan: window.plan || 'pro', ask: value => window.asked = value })
        export const fetchData = async () => ({ok: false})
        export const fetchSnapshot = async file => {
          if (window.offline) throw Error('Offline')
          const resorts = [{id:'a',n:'Pine'}, {id:'b',n:'Birch'}]
            .filter(r => r.id !== window.missing)
            .map(r => ({...r, p:[], cc:'US', rg:'', co:'Test', b:100, t:200, km:4}))
          if (file === 'resorts.json') return {resorts, passes: []}
          if (file !== 'forecast.json') throw Error('No optional snapshot')
          const levels = Array(3).fill([2,3,5])
          const f = {w:levels, lo:levels, hi:levels, p:levels, d:levels, n:[1,1,1], mm:[], d0:'2025-01-01'}
          return {generated:new Date().toISOString(), models:[], resorts:Object.fromEntries(resorts.map(r => [r.id,f]))}
        }
        `
      },
    }],
  })
  const { output } = Array.isArray(result) ? result[0] : result
  return output.find(chunk => chunk.isEntry).code
}

const button = (page, name) => page.getByRole('button', {name, exact:true})
const saved = page => page.getByRole('tab', {name:/Saved/}).click()
const read = page => page.evaluate(() => JSON.parse(localStorage.getItem('pow:saved')))
async function exercise(type, width, code) {
  const browser = await type.launch()
  try {
    const context = await browser.newContext({ viewport:{width, height:850}, hasTouch:width < 500 })
    context.setDefaultTimeout(2500)
    const origin = 'https://fixture.invalid/'
    await context.route('**/*', r => r.request().url() === origin ?
      r.fulfill({contentType:'text/html', body:'<!doctype html><div id="root"></div>'}) : r.abort())
    const errors = []
    async function open(options = {}, reuse) {
      const page = reuse ?? await context.newPage()
      if (!reuse) page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
      if (reuse) await page.reload()
      else await page.goto(origin)
      await page.evaluate(({initial, blocked, ...rest}) => {
        if (initial !== undefined) localStorage.setItem('pow:saved', JSON.stringify(initial))
        if (blocked) Storage.prototype.setItem = () => { throw new Error('Storage full') }
        Object.assign(window, rest)
      }, options)
      await page.addStyleTag({ content:css })
      await page.addScriptTag({content:code})
      return page
    }
    // Hold the shared lock until both tabs have acted on the same view. This
    // deterministically exercises a contested write without relying on timing.
    async function simultaneous(a, b, left, right) {
      const before = await read(a)
      await a.evaluate(() => new Promise(acquired => {
        navigator.locks.request('pow:saved', () => new Promise(release => {
          window.release = release
          acquired()
        }))
      }))
      try {
        await Promise.all([button(a, left).press('Enter'), button(b, right).click()])
        assert.deepEqual(await read(a), before)
      } finally {
        await a.evaluate(() => window.release())
      }
      // Drain the queue before asserting branch-specific results.
      await b.evaluate(() => navigator.locks.request('pow:saved', () => {}))
    }
    const a = await open({initial:null})
    await button(a, 'Save Pine').waitFor()
    const b = await open()
    await button(b, 'Save Pine').waitFor()
    await simultaneous(a, b, 'Save Pine', 'Save Birch')
    await button(a, 'Remove Birch from saved').waitFor()
    await button(b, 'Remove Pine from saved').waitFor()
    assert.deepEqual((await read(a)).sort(), ['a','b'])
    // Two people clicking the same visible Remove button must not add it back.
    await simultaneous(a, b, 'Remove Pine from saved', 'Remove Pine from saved')
    await button(a, 'Save Pine').waitFor()
    await button(b, 'Save Pine').waitFor()
    assert.deepEqual(await read(a), ['b'])
    await button(a, 'Save Pine').press('Enter')
    await button(b, 'Remove Pine from saved').waitFor()
    await b.close()

    // Test restored rankings across a real navigation even after Cache API eviction.
    await a.evaluate(() => caches.delete('powtracker-rankings'))
    const c = await open({offline:true}, a)
    await c.getByText(/Showing saved rankings/).waitFor()
    await saved(c)
    await button(c, 'Remove Birch from saved').click()
    await c.locator('#f-q').fill('Birch')
    await button(c, 'Show all saved mountains').click()
    await button(c, 'Remove Pine from saved').waitFor()
    await c.evaluate(() => { window.offline = false; window.missing = 'a'; window.dispatchEvent(new Event('online')) })
    await c.getByText(/1 saved mountain is missing/).waitFor()
    assert.deepEqual(await read(c), ['a'])
    await c.evaluate(() => { window.missing = null })
    await button(c, 'Refresh rankings').click()
    await button(c, 'Remove Pine from saved').waitFor()
    // Evict both forecast stores. A cold failure must preserve the user's
    // localStorage saves and recover from the in-page Retry button.
    await c.evaluate(async () => {
      await caches.delete('powtracker-rankings')
      await new Promise((resolve, reject) => {
        const deletion = indexedDB.deleteDatabase('powtracker-rankings')
        deletion.onsuccess = resolve
        deletion.onerror = deletion.onblocked = reject
      })
    })
    await open({offline:true}, c)
    await c.getByRole('alert').waitFor()
    assert.deepEqual(await read(c), ['a'])
    await c.evaluate(() => {
      window.offline = false
      window.restoreDatabase = window.indexedDB
      Object.defineProperty(window, 'indexedDB', {configurable:true, value:undefined})
    })
    await button(c, 'Try again').click()
    await button(c, 'Remove Pine from saved').waitFor()
    // A previous Cache API-only visit can migrate while the network is down.
    await c.evaluate(() => {
      Object.defineProperty(window, 'indexedDB', {configurable:true, value:window.restoreDatabase})
      window.offline = true
      window.dispatchEvent(new Event('online'))
    })
    await c.getByText(/Showing saved rankings/).waitFor()
    await c.evaluate(() => caches.delete('powtracker-rankings'))
    await open({offline:true}, c)
    await c.getByText(/Showing saved rankings/).waitFor()
    await button(c, 'Remove Pine from saved').waitFor()
    await c.close()

    const d = await open({initial:['a','a',null,''], blocked:true})
    await button(d, 'Remove Pine from saved').click()
    await button(d, 'Save Birch').click()
    await saved(d)
    await d.getByText(/only in this tab/).waitFor()
    await button(d, 'Remove Birch from saved').waitFor()
    assert.equal(await button(d,'Remove Pine from saved').count(), 0)
    assert.deepEqual(await read(d), ['a','a',null,''])
    assert.ok(await d.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await d.close()

    const free = await open({initial:[], plan:'free'})
    await button(free, 'Save Birch').waitFor()
    // Simulate a second tab writing before this one receives the storage event.
    await free.evaluate(() => localStorage.setItem('pow:saved', '["a"]'))
    await button(free, 'Save Birch').click()
    await free.waitForFunction(() => window.asked === 'saved')
    assert.deepEqual(await read(free), ['a'])
    await button(free, 'Remove Pine from saved').waitFor()
    await free.evaluate(() => {
      localStorage.removeItem('pow:saved')
      window.dispatchEvent(new Event('pageshow'))
    })
    await button(free, 'Save Pine').waitFor()
    const other = await open({plan:'free'})
    await button(other, 'Save Birch').waitFor()
    await free.evaluate(() => { window.asked = null })
    await simultaneous(free, other, 'Save Pine', 'Save Birch')
    const claims = await Promise.all([free, other].map(page => page.evaluate(() => window.asked)))
    assert.equal(claims.filter(value => value === 'saved').length, 1)
    assert.equal((await read(free)).length, 1)
    await other.close()
    await free.close()
    const denied = await open({initial:[]})
    await button(denied, 'Save Pine').waitFor()
    await denied.evaluate(() => Object.defineProperty(navigator, 'locks', {
      get() { throw new Error('Locks blocked by browser') },
    }))
    await button(denied, 'Save Pine').click()
    await button(denied, 'Remove Pine from saved').waitFor()
    assert.deepEqual(await read(denied), ['a'])
    assert.deepEqual(errors, [])
    console.log(type.name(), width, 'saved checks passed')
  } finally { await browser.close() }
}

bundle().then(async code => {
  await exercise(chromium, 1280, code)
  await exercise(webkit, 390, code)
}).catch(e => { console.error(e); process.exitCode = 1 })
