// After npm run build. Optional argument: replay a separate real history/accuracy directory.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import type { SnowHistoryRecord } from '../src/lib/snow-history.ts'
import type { ResortsFile } from '../src/lib/types.ts'

const server = await preview({preview:{host:'127.0.0.1',port:0}})
const base = server.resolvedUrls!.local[0], browser = await chromium.launch({channel:'chrome'})
const {resorts}: ResortsFile = JSON.parse(readFileSync('public/data/resorts.json','utf8'))
const ids = resorts.filter(r=>r.cc==='US' && r.rg==='Vermont').slice(0,4).map(r=>r.id)
const at = '2026-12-17T12:00:00.000Z'
const plot = (site:string, measuredCm:number, cm:number, conflict?:true): SnowHistoryRecord => ({
  site,measuredCm,conflict,at,start:'2026-12-16T12:00:00.000Z',period:'24h',kind:'station',elevationM:1000,
  collectedAt:at,source:'Test station',forecast:{issuedAt:'2026-12-16T11:45:00Z',elevationM:1000,cm},
})
const index = {version:1,generated:'2026-12-18T12:00:00Z',days:[{date:'2026-12-18',matched:1},{date:'2026-12-17',matched:4}]}
const day = {version:1,date:'2026-12-17',checks:[
  {id:ids[0],band:0,at,plots:[plot('A',10,15)]}, {id:ids[1],band:0,at,plots:[plot('B',10,9)]},
  {id:ids[2],band:0,at,plots:[plot('C',0,0,true),plot('D',20,0,true)]},
  {id:ids[3],band:2,at,plots:[plot('E',10,5)]},
]}
try {
  for (const width of [320,390,1024,1280]) {
    const page = await browser.newPage({viewport:{width,height:840},colorScheme:width===320||width===1024?'dark':'light'})
    page.setDefaultTimeout(7000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route(url=>url.origin!==new URL(base).origin,r=>r.abort())
    let requested = 0
    await page.route('**/data/history/accuracy/*.json',route=>{
      const name = new URL(route.request().url()).pathname.split('/').pop()!
      if (++requested===1) return route.fulfill({status:503,body:''})
      if(process.argv[2]) return route.fulfill({path:join(process.argv[2],name)})
      return route.fulfill({json:name==='index.json'?index:name==='2026-12-18.json'?{...day,date:'2026-12-18',checks:[]}:day})
    })
    await page.addInitScript(() => Object.defineProperty(navigator,'clipboard',{value:{writeText:(s:string)=>{document.body.dataset.copied = s}}}))
    await page.goto(base)
    const tab = page.getByRole('tab',{name:'Accuracy'})
    await tab.waitFor(); assert.equal(requested,0)
    await tab.click(); await page.getByText('Try again',{exact:true}).click()
    await page.locator('.grade-summary').waitFor()
    const fits = async () => assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Overflow ${width}`)
    await fits()
    await page.screenshot({path:`data/build/accuracy-${width}.png`})
    if(process.argv[2]) {
      console.log(width,await page.locator('.grade-summary').innerText())
      await page.locator('.grade-list summary').first().click(); await fits()
    } else {
      await page.getByText('Base · 20% high').waitFor()
      await page.getByLabel('Region',{exact:true}).selectOption('New England')
      await page.getByLabel('Units',{exact:true}).selectOption('metric')
      await page.getByLabel('24h ending · UTC').selectOption('12:00')
      await page.getByRole('button',{name:'Share report'}).click()
      await page.getByText('Report and link copied.').waitFor()
      const copied = await page.locator('body').getAttribute('data-copied')
      assert.match(copied!,/24 cm forecast vs 20 cm measured/)
      assert.match(copied!,/Unscored: 1/); assert.ok(copied!.endsWith(page.url()))
      await page.getByRole('button',{name:'Unscored 1'}).click()
      await page.locator('.grade-list summary').press('Enter'); await page.getByText(/No score. Stations disagree/).waitFor()
      await page.getByLabel(/Snow events only/).check(); await page.getByText('Base · 20% high').waitFor()
      await page.getByRole('button',{name:/Mid 0 scored/}).click(); await page.getByText('No mid scores').waitFor()
      await page.getByRole('button',{name:/Summit 1 scored/}).click(); await page.getByText('Summit · 50% low').waitFor()
      await page.reload(); await page.getByText('Summit · 50% low').waitFor()
      await page.locator('.grade-list summary').click(); await page.getByText(/Forecast saved/).first().waitFor(); await fits()
      await page.getByText('Open mountain history').click(); await page.getByRole('region',{name:'Snowfall history and forecast accuracy'}).waitFor()
      await page.goBack(); await page.locator('.detail').waitFor({state:'detached'})
      await page.getByText('Summit · 50% low').waitFor()
      await page.getByLabel('Ending date · UTC').selectOption('2026-12-18'); await page.getByText('No summit scores').waitFor()
      await page.getByRole('tab',{name:'Rankings'}).click(); assert.equal(new URL(page.url()).hash,'')
    }
    assert.deepEqual(errors,[]); await page.close()
    console.log(`PASS: ${width}px report card`)
  }
} finally { await browser.close(); await server.close() }
