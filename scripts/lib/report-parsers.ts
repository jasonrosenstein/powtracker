import type { Amount, Reading, ReportMetric } from '../../src/lib/reports.ts'

type Fields = Record<string, unknown>
const obj = (x: unknown): Fields => x && typeof x === 'object' && !Array.isArray(x) ? x as Fields : {}
const str = (x: unknown) => typeof x === 'string' && x.trim() !== '--' ? x.trim() : ''
export const number = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : typeof x === 'string' && /^\d+(?:\.\d+)?$/.test(x.trim()) ? Number(x) : undefined
function put(row: Reading, key: ReportMetric, metric: unknown, imperial?: unknown) {
  const cm = number(metric), inches = number(imperial)
  if (cm === undefined && inches === undefined) return
  // mtnpowder sometimes converts an explicitly missing imperial reading to metric zero.
  if (cm === 0 && inches === undefined && typeof imperial === 'string' && !str(imperial)) return
  const value: Amount = {}
  if (cm !== undefined) value.metric = cm
  if (inches !== undefined) value.inches = inches
  row.values[key] = value
}
const iso = (s: string) => { const ms = Date.parse(s); return Number.isFinite(ms) ? new Date(ms).toISOString() : null }
const hasValues = (r: Reading) => Object.keys(r.values).length > 0
const row = (place: string, at: string | null): Reading => ({ place, at, values: {} })
export type Parsed = { readings: Reading[]; surface?: string; openings?: Reading }

export function alterraSnow(body: unknown): Parsed {
  const r = obj(obj(body).SnowReport), stamp = str(r.LastUpdate) // NOT the lift feed’s LastUpdate
  const at = /(?:Z|[+-]\d\d:?\d\d)$/i.test(stamp) ? iso(stamp) : null // never infer the CI runner's timezone
  const rows = [['MidMountainArea','Mid-mountain'], ['BaseArea','Base'], ['SummitArea','Summit']].map(([k, fallback]) => {
    const a = obj(r[k]), result = row(str(a.Name) || fallback, at)
    result.level = k === 'BaseArea' ? 'base' : k === 'SummitArea' ? 'top' : 'mid'
    for (const [key, name] of Object.entries({ day:'Last24Hours', closed:'SinceLiftsClosed', twoDays:'Last48Hours', threeDays:'Last72Hours', week:'Last7Days', depth:'Base' }))
      put(result, key as ReportMetric, a[name+'Cm'], a[name+'In'])
    return result
  })
  const overall = row('Resort-wide', at)
  put(overall, 'storm', r.StormTotalCM, r.StormTotalIn)
  put(overall, 'season', r.SeasonTotalCm, r.SeasonTotalIn)
  return { readings: [...rows, overall].filter(hasValues), surface: str(r.BaseConditions) || undefined }
}

// Read JSON assignments, never execute a script from a website. Require the display settings:
// zeroes from a hidden/off-season component are not a published snow report.
export function vailSnow(html: string, place = 'Resort report'): Parsed {
  const data = (field: string) => { const match = html.match(new RegExp('\\bFR\\.' + field + '\\s*=\\s*(\\{[^\\n\\r]*?\\})\\s*;')); return match ? obj(JSON.parse(match[1])) : {} }
  const settings = data('snowReportSettings'), report = data('snowReportData')
  if (!Object.keys(settings).length || !Object.keys(report).length) throw Error('Snow report format not found')
  if (settings.HideSnowReport !== false) return { readings: [] }
  const stamp = str(report.LastUpdatedText).replace(/^Updated\s+/i,'').replace(/ at /i,' ')
  const result = row(settings.UseSummitSnowReadings === true ? 'Summit' : place, /\b(?:[PMCE][DS]T|AK[DS]T|UTC|GMT)$/.test(stamp) ? iso(stamp) : null)
  if (settings.UseSummitSnowReadings === true) result.level = 'top'
  const halfDay = /overnight/i.test(str(settings.TwelveHrSnowfallLabel)) ? 'overnight' : 'halfDay'
  const fields: [string, string, ReportMetric][] = [['Show24Hr','TwentyFourHourSnowfall','day'], ['Show12Hr','OvernightSnowfall',halfDay], ['Show48Hr','FortyEightHourSnowfall','twoDays'], ['Show7Day','SevenDaySnowfall','week'], ['BaseDepth','BaseDepth','depth'], ['ShowTotalSeasonSnowfall','CurrentSeason','season']]
  for (const [toggle, field, key] of fields) if (settings[toggle] === true) { const a = obj(report[field]); put(result,key,a.Centimeters,a.Inches) }
  return { readings: [result].filter(hasValues), surface: str(report.OverallSnowConditions) || undefined }
}

export function rcrSnow(body: unknown, expectedName: RegExp, place: string): Parsed {
  const r = obj(body)
  if (!expectedName.test(decodeURIComponent(str(r.resortName)))) throw Error('Different resort in snow report')
  const stamp = decodeURIComponent(str(r.saveDate)), result = row(place, /GMT[+-]\d{4}/.test(stamp) ? iso(stamp) : null)
  for (const [key, field] of Object.entries({day:'newSnow24', overnight:'newSnowOvernight', twoDays:'newSnow48', week:'newSnow7days', depth:'snowPack', season:'newSnowYTD'})) put(result,key as ReportMetric,r[field])
  return { readings: [result].filter(hasValues) }
}

// Both these sources publish a local clock without an offset. Validate the clock by round-trip
// in the station’s zone; never let a CI runner or phone silently treat it as its own local time.
export function zoned(local: string, zone: string) {
  if (!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(local)) return null
  const f = new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  const matches = [-7,-6,-5,-4,1,2,3,9].map(offset=>Date.parse(local+'Z') - offset * 3600e3)
    .filter(ms=>Number.isFinite(ms) && f.format(ms).replace(' ','T') === local)
  return matches.length === 1 ? new Date(matches[0]).toISOString() : null
}

export const nyMountains = [
  ['d8b3d7d4','Whiteface','https://whiteface.com/mountain/conditions/'],
  ['e1f84d1d','Gore','https://goremountain.com/the-mountain/conditions/'],
  ['f16be645','Belleayre','https://www.belleayre.com/mountain/conditions/'],
] as const

export function nySnow(html: string, mountain: typeof nyMountains[number][1], print = false): Parsed {
  const text = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ')
    .replace(/&(?:nbsp|#160);/gi,' ').replace(/&(?:deg|#176);/gi,'°').replace(/&(?:ndash|#8211);/gi,'–').replace(/&amp;/g,'&').replace(/\s+/g,' ')
  const title = html.match(/<title\b[^>]*>([^<]+)<\/title>/i)?.[1] ?? ''
  if (!new RegExp(`\\b${mountain}\\b`, 'i').test(title)) throw Error('Wrong mountain')
  const stamp = print ? text.match(/Reported Conditions for [A-Za-z]+, (?<month>[A-Za-z]+) (?<day>\d{1,2}), (?<year>20\d\d) at (?<hour>\d{1,2}):(?<minute>\d\d)\s*(?<clock>AM|PM)/i)
    : text.match(/Snow Report Ski day \d+\s*\|\s*(?<hour>\d{1,2}):(?<minute>\d\d)\s*(?<clock>AM|PM)\s*,\s*(?<month>[A-Za-z]+) (?<day>\d{1,2}), (?<year>20\d\d)/i)
  const fields=stamp?.groups
  if (!fields || +fields.hour<1 || +fields.hour>12) throw Error('Missing snow report clock')
  const month = 'january february march april may june july august september october november december'.split(' ').findIndex(name=>name===fields.month.toLowerCase() || name.slice(0,3)===fields.month.toLowerCase())+1
  const hour = +fields.hour%12 + (fields.clock.toUpperCase()==='PM' ? 12 : 0)
  const zone = 'America/New_York'
  const at = zoned(`${fields.year}-${String(month).padStart(2,'0')}-${fields.day.padStart(2,'0')}T${String(hour).padStart(2,'0')}:${fields.minute}`,zone)
  if (!at) throw Error('Invalid snow report time')
  const section = text.slice(stamp?.index).split(/Please Take Note|Print Report|Lift Types|\bForecast\s*:/i)[0].trim()
  const snow = print ? section.match(/Surface Conditions (.{1,400}?) Weather/i)?.[1] : section.match(/Weather Details.{0,450}?\bSnowfall\s+(.{1,400}?)\s+Surface Conditions/i)?.[1]
  if (!snow) throw Error('Missing snowfall table')
  const result = row('Resort-wide',at)
  result.zone = zone
  const amounts = {day:print?'Snow Last 24 Hours':'Past 24 hrs',twoDays:'Past 48 hrs',threeDays:'Past 72 hrs',week:print?'Snow Last 7 Days':'Last 7 Days',season:'Season Total',depth:'Base Depth'} as const
  for (const [key,label] of Object.entries(amounts)) {
    const match = snow.match(new RegExp(`\\b${label}\\s*:\\s*(\\d{1,4}(?:\\.\\d+)?)(?:\\s*[-–]\\s*(\\d{1,4}(?:\\.\\d+)?))?\\s*in\\b`,'i'))
    if (!match) continue
    if (match[2]) {
      if (key!=='depth' || +match[2]<+match[1]) throw Error('Unexpected snow range')
      result.depthMax = {inches:+match[2]}
    }
    put(result,key as ReportMetric,undefined,match[1])
  }
  if (!result.values.day && !result.values.depth) throw Error('Missing snow units or values')
  const totals = [result.values.day,result.values.twoDays,result.values.threeDays,result.values.week,result.values.season].flatMap(amount=>amount?.inches ?? [])
  const headline = section.match(/(\d+(?:\.\d+)?)\s*in Past 24 hours snowfall/i)
  if (totals.some((value,index)=>index>0 && value<totals[index-1]) || (headline && +headline[1]!==result.values.day?.inches)) result.conflict = true
  for (const key of ['lifts','trails'] as const) {
    const count = section.match(new RegExp(`\\b${key}\\s+(\\d{1,3}) of (\\d{1,3})\\b`,'i'))
    if (count && +count[2]>0 && +count[1]<=+count[2]) result[key] = {open:+count[1],total:+count[2]}
  }
  const weather = section.match(/Temperature\s*(-?\d+)\s*°\s*F\s+([a-z ,/-]{1,45}?)\s+Snow\s/i)
  if (weather) { result.temperatureC = (+weather[1]-32)*5/9; result.sky = weather[2] }
  for (const [name,key] of [['Base','temperatureC'],['Mid','midC'],['Summit','summitC']] as const) {
    const temp = section.match(new RegExp(`${name} Temp(?:erature)?\\s*:\\s*(-?\\d{1,3})\\s*°\\s*F`,'i'))
    if (temp) result[key] = (+temp[1]-32)*5/9
  }
  result.wind = section.match(/Wind(?: Speed)?\s*:\s*([\d –-]{1,15}mph)/i)?.[1]
  result.surface = section.match(/\bPrimary(?: Surface)?\s*:\s*([a-z /-]{1,50}?)(?= Secondary| Base Depth| Terrain Open|$)/i)?.[1].trim()
  result.secondary = section.match(/Secondary(?: Surface)?\s*:\s*([a-z /-]{1,50}?)(?= Base Depth| Terrain Open| Cross Country| Gondola|$)/i)?.[1].trim()
  result.alert = section.match(/\bAlert\s+(.{1,320}?) Weather Details/i)?.[1]
  const making = section.match(/Snowmaking (.{1,100}?) Snowfall/i)?.[1].match(/Past (24|48) hrs\s*:\s*Yes/i)
  if (making) result.snowmakingHours = +making[1]
  return {readings:[result]}
}

export function seliRain(html: string): Parsed {
  const strip = (s: string) => s.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').trim()
  const txt = strip(html), stamp = txt.match(/\bSeli,\s*(\d{1,2}):(\d\d),\s*(\d{1,2})\/(\d{1,2})\/(\d\d)\b/i)
  if (!stamp || !/Seli National Ski Center/i.test(txt)) throw Error('Station or report timestamp not found')
  const [,h,m,d,mo,y] = stamp, at = zoned(`20${y}-${mo.padStart(2,'0')}-${d.padStart(2,'0')}T${h.padStart(2,'0')}:${m}`, 'Europe/Athens')
  const result = row('Seli ski-center gauge · 1,510 m', at)
  result.zone = 'Europe/Athens'
  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(c=>strip(c[1]))
    for (let i=1;i<cells.length;i++) if (/^Today's Rain\b/i.test(cells[i-1])) put(result,'rainToday',cells[i].match(/^(\d+(?:\.\d+)?)\s*mm$/i)?.[1])
  }
  return { readings:[result].filter(hasValues) }
}

// The Observatory's modern station pages (Seli above uses its older table layout).
export function observatoryRain(html: string, station: string, elevation: number): Parsed {
  const text = html.replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ')
  if (!text.includes(`Weather station of ${station} Provided by the National Observatory of Athens`) ||
      !text.includes(`Elevation: ${elevation} m`)) throw Error('Wrong Observatory station or elevation')
  if (/The station appears to be offline/i.test(text)) return {readings:[]}
  const stamp = text.match(/Latest Values\s*\/[^\d]{0,80}(\d{2})\/(\d{2})\/(20\d{2}) (\d{2}:\d{2})/i)
  const gauge = html.match(/<span>Today's Rain<\/span>\s*<br\s*\/?>\s*<span>[^<]*<\/span>\s*<\/div>\s*<div class="lright">\s*<span>([^<]*)<\/span>/i)
  if (!stamp || !gauge) throw Error('Unknown Observatory report format')
  const at = zoned(`${stamp[3]}-${stamp[2]}-${stamp[1]}T${stamp[4]}`, 'Europe/Athens')
  if (!at) throw Error('Invalid Observatory measurement time')
  const result = row(`${station} gauge · ${elevation.toLocaleString('en-US')} m`, at)
  result.zone = 'Europe/Athens'
  const value = gauge[1].trim()
  if (/^-+\s*mm$/.test(value)) return {readings:[]}
  const measured = value.match(/^(\d+(?:\.\d+)?)\s*mm$/)
  if (!measured) throw Error('Unknown rain gauge value or units')
  put(result, 'rainToday', measured[1])
  return {readings:[result]}
}

// This timestamp belongs to the weather/snow table. The later lift table has its own clock.
export function hakubaSnow(html: string): Parsed {
  const section = html.match(/WEATHER&(?:amp;)?SNOW REPORT<\/h3>([\s\S]*?)<\/table>/i)?.[1]
  if (!section) throw Error('Snow report table not found')
  const stamp = section.match(/(20\d\d)\/(\d\d)\/(\d\d) (\d\d:\d\d)\s+Update/i)
  const at = stamp ? iso(`${stamp[1]}-${stamp[2]}-${stamp[3]}T${stamp[4]}:00+09:00`) : null
  const rows = [...section.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(tr=>[...tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell=>cell[1].replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').trim()))
  // Resolve by header, not position: a new column must not turn temperature into snowfall.
  const header = (rows.shift()??[]).map(s=>s.toLowerCase().replace(/[’']/g,"'").replace(/\s+/g,''))
  if (!header.includes('snowdepth(cm)') || !header.includes("today'ssnowfall(cm)")) throw Error('Unknown snow columns or units')
  return {readings: rows.map(cells=>{
    const get=(key:string)=>cells[header.indexOf(key)], r=row(str(get('area/item'))||'Resort report',at)
    put(r,'today',get("today'ssnowfall(cm)")); put(r,'depth',get('snowdepth(cm)')); put(r,'total',get('totalsnowfall(cm)'))
    r.zone='Asia/Tokyo'; r.sky=str(get('weather'))||undefined; r.surface=str(get('snowcondition'))||undefined
    return r
  }).filter(hasValues)}
}

export function ltsReading(input: unknown): Reading | null {
  const p = obj(input), license = obj(p.LicenseInfo)
  if (license.ClosedData !== false || license.License !== 'CC0' || p.Active !== true || !str(p.Shortname)) return null
  const result = row(str(p.Shortname), zoned(str(p.LastUpdate).slice(0,16),'Europe/Rome'))
  result.zone = 'Europe/Rome'
  put(result,'depth',p.SnowHeight); put(result,'recent',p.newSnowHeight)
  if (result.values.recent && /^20\d\d-\d\d-\d\d/.test(str(p.LastSnowDate))) result.snowDate = str(p.LastSnowDate).slice(0,10)
  return hasValues(result) ? result : null
}
