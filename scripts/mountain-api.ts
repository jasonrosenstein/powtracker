import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { instant, localDay } from '../src/lib/daily-runs.ts'
import { sameDayArea, type AreaReport } from '../src/lib/area-reports.ts'
import { boardByResort } from '../src/lib/run-boards.ts'
import type { PublishedReport, Reading } from '../src/lib/reports.ts'

type Inventory = { named:number; counts:Record<string,number> }
type Check = {
  id:string; checked:string; gap?:string; direct?:PublishedReport; published:PublishedReport[]
  board?:{canonical:string; zone:string; stamp:string; checked:string; runs:Inventory|null; lifts:Inventory|null}
  observation?:{parser:string; readings:Reading[]}; sampled?:string; confirmations?:number
  archiveSummary?:{measurements:number; operatorReports:number; last:unknown}
  area?:AreaReport
}

function currentSnow(report:PublishedReport|undefined,now:number) {
  if(!report || report.kind!=='operator' || report.manual) return null
  const checked=instant(report.checked)
  const readings=report.readings.filter(reading=>{
    const at=instant(reading.at)
    return !reading.conflict && at<=checked && checked<=now && now-at<86400e3
  })
  return readings.length?{...report,readings}:null
}

function inventory(value:Inventory|null) {
  if(!value || !Number.isSafeInteger(value.named) || value.named<=0) return null
  const {counts,named}=value
  const values=['open','noted','scheduled','hold','partial','closed','unknown'].map(key=>counts[key])
  if(!values.every(count=>Number.isSafeInteger(count)&&count>=0) || values.reduce((sum,count)=>sum+count,0)!==named) return null
  const marked=counts.open+counts.noted
  return {open:marked || counts.closed===named ? marked : null,total:named,counts}
}

export function mountainRecord(row:Check,now:number) {
  const {board,id}=row
  const known=boardByResort.get(id)
  const current=board && known && board.canonical===known.ids[0] && board.zone===known.zone &&
    instant(board.stamp)<=instant(board.checked) && instant(board.checked)<=now &&
    localDay(instant(board.stamp),known.zone)===localDay(now,known.zone)
  const learned:PublishedReport|undefined=row.observation && row.sampled && (row.confirmations??0)>=2 ? {
    kind:'operator',source:row.observation.parser,url:row.sampled,checked:row.checked,readings:row.observation.readings,
  }:undefined
  return {
    id,checked:row.direct?.checked??row.checked,gap:row.gap??null,
    snow:currentSnow(row.direct??learned,now),
    area:sameDayArea(row.area,now),
    terrain:current ? {board:board.canonical,zone:known.zone,scope:known.scope??null,stamp:board.stamp,checked:board.checked,
      runs:inventory(board.runs),lifts:inventory(board.lifts)} : null,
    archive:row.archiveSummary??null,
  }
}

export function dayRecords(file:string,day:string,id?:string,now=Date.now()) {
  if(!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(instant(`${day}T00:00:00Z`)) ||
    (id!==undefined && !/^[a-f0-9]{8}$/.test(id))) throw Error('Expected YYYY-MM-DD and an optional eight-character mountain ID')
  const db=new DatabaseSync(file,{readOnly:true})
  try {
    const rows=db.prepare('SELECT id,record FROM checks WHERE day=? AND (? IS NULL OR id=?) ORDER BY id').all(day,id??null,id??null)
    const resorts=Object.fromEntries(rows.map(row=>{
      const check=JSON.parse(String(row.record)) as Check
      if(row.id!==check.id) throw Error('Inconsistent mountain ID')
      return [check.id,mountainRecord(check,now)]
    }))
    return {version:1,day,asOf:new Date(now).toISOString(),records:rows.length,resorts}
  } finally {db.close()}
}

if(import.meta.main) {
  const file=join(homedir(),'.local/state/powtracker-research/mountains.sqlite3')
  console.log(JSON.stringify(dayRecords(file,process.argv[2],process.argv[3])))
}
