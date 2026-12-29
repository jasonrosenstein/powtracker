import type { Reading, ReportMetric } from '../../src/lib/reports.ts'
import { zoned, type Parsed } from './report-parsers.ts'

function requireMatch(text:string, pattern:RegExp) {
  const found=text.match(pattern)
  if (!found) throw Error('Report layout changed')
  return found
}

function clock(date:string, time:string, zone='Asia/Tokyo', period?:string) {
  const [hour,minute]=time.split(':')
  if (period && (+hour<1 || +hour>12)) throw Error('Invalid report hour')
  const hours=period ? +hour%12 + (period.toUpperCase()==='PM'?12:0) : +hour
  const at=zoned(`${date.replace(/[/.]/g,'-')}T${String(hours).padStart(2,'0')}:${minute}`,zone)
  if (!at) throw Error('Invalid report clock')
  return {zone,at}
}

function englishDate(month:string, day:string, year:string) {
  const index='January February March April May June July August September October November December'.split(' ').indexOf(month)+1
  return `${year}-${String(index).padStart(2,'0')}-${day.padStart(2,'0')}`
}

function metric(place:string,stamp:ReturnType<typeof clock>,depth:string,day?:string,level?:Reading['level']):Reading {
  const reading:Reading={place,...stamp,values:{depth:{metric:+depth}},level}
  if (day) reading.values.day={metric:+day}
  return reading
}

function louise(text:string):Parsed {
  const readings=['Upper','Mid'].map((area):Reading=>{
    const section=requireMatch(text,new RegExp(`${area} Mountain Snowfall (\\w+) (\\d{1,2}), (20\\d\\d) \\| (\\d{1,2}:\\d\\d) (am|pm) (.{1,350}?) This Season`,'i'))
    const date=englishDate(section[1],section[2],section[3])
    const albertaTime=date>='2026-11-01'?'Etc/GMT+6':'America/Edmonton'
    const stamp=clock(date,section[4],albertaTime,section[5])
    const values:Reading['values']={}
    const fields:[ReportMetric,string][]=[['overnight','Overnight'],['day','Last 24 Hours'],['twoDays','Last 48 Hours'],['week','Last 7 Days'],['depth','Base'],['season','This Season']]
    let remaining=section[6]+' This Season'
    for (const [key,label] of fields) {
      const amount=requireMatch(remaining,new RegExp(`^(\\d{1,4}) cm (\\d{1,4}(?:\\.\\d+)?) in ${label}(?: |$)`,'i'))
      if (Math.abs(+amount[1]-2.54*+amount[2])>1) throw Error('Inconsistent units')
      values[key]={metric:+amount[1],inches:+amount[2]}
      remaining=remaining.slice(amount[0].length)
    }
    return {place:`${area} Mountain`,level:area==='Upper'?'top':'mid',...stamp,values}
  })
  return {readings}
}

function snowbasin(text:string):Parsed {
  const found=requireMatch(text,/Snowfall (\d{1,3})” Overnight (\d{1,3})” 24 hours (\d{1,3})” 7 days (\d{1,3})” Base (\d{1,4})” Season Last Updated: (\w+) (\d{1,2}) (\d{1,2}:\d\d) (AM|PM) MT .{1,250}?Lifts Open \d+ \/ \d+ (\w+) (\d{1,2}), (20\d\d)/)
  if (found[6]!==found[10].slice(0,3) || +found[7]!==+found[11]) throw Error('Ambiguous snow date')
  const stamp=clock(englishDate(found[10],found[11],found[12]),found[8],'America/Denver',found[9])
  return {readings:[{place:'Snowbasin',...stamp,values:{overnight:{inches:+found[1]},day:{inches:+found[2]},week:{inches:+found[3]},depth:{inches:+found[4]},season:{inches:+found[5]}}}]}
}

function rusutsu(text:string):Parsed {
  const found=requireMatch(text,/Weather Report 更新日時 : (20\d\d\/\d\d\/\d\d)\(.\) (\d{1,2}:\d\d) (.{1,520}?) リフト＆コース/)
  const stamp=clock(found[1],found[2])
  const readings:Reading[]=[]
  for (const match of found[3].matchAll(/(ウエストMt\.|イーストMt\.|Mt\.イゾラ) -?[\d.]+℃ 積雪量 (\d{1,4})cm 24時間降雪量 \+?(\d{1,3})cm/g)) {
    const name=match[1]==='ウエストMt.'?'West Mountain':match[1]==='イーストMt.'?'East Mountain':'Mount Isola'
    readings.push(metric(name,stamp,match[2],match[3]))
  }
  if (new Set(readings.map(reading=>reading.place)).size!==3 || readings.length!==3) throw Error('Report layout changed')
  return {readings}
}

function kiroro(text:string):Parsed {
  const found=requireMatch(text,/Snowfall\(cm\) (20\d\d\/\d\d\/\d\d) (\d{1,2}:\d\d) (\d{1,4}) Peak (\d{1,4}) Base/)
  const stamp=clock(found[1],found[2])
  const table=requireMatch(text,/Location Mountain Peak Mountain Base .{1,160}?Snow Depth (\d{1,4})cm (\d{1,4})cm Snowfall in last 24 hours (\d{1,3})cm (\d{1,3})cm/)
  if (found[3]!==table[1] || found[4]!==table[2]) throw Error('Conflicting snow tables')
  const data:Parsed={readings:[metric('Peak',stamp,table[1],table[3],'top'),metric('Base',stamp,table[2],table[4],'base')]}
  const counts=text.match(/Lift and Trail Status (20\d\d\/\d\d\/\d\d) (\d{1,2}:\d\d) (\d{1,3}) *\/ *(\d{1,3}) Lift Open (\d{1,3}) *\/ *(\d{1,3}) Trail Open/)
  if (counts && +counts[4]>0 && +counts[6]>0 && +counts[3]<=+counts[4] && +counts[5]<=+counts[6]) {
    const at=zoned(`${counts[1].replaceAll('/','-')}T${counts[2].padStart(5,'0')}`,'Asia/Tokyo')
    if (at) data.openings={place:'Kiroro',zone:'Asia/Tokyo',at,values:{},lifts:{open:+counts[3],total:+counts[4]},trails:{open:+counts[5],total:+counts[6]}}
  }
  return data
}

function eastTyrol(name:string) {
  return (text:string):Parsed=>{
    const section=requireMatch(text,new RegExp(`${name} (\\d\\d)\\.(\\d\\d)\\.(20\\d\\d) (\\d{1,2}:\\d\\d) Uhr (.{1,900}?) DigI Map`))
    const stamp=clock(`${section[3]}-${section[2]}-${section[1]}`,section[4],'Europe/Vienna')
    const snow=requireMatch(section[5],/Schneehöhe Berg (\d{1,4}) cm Schneehöhe Tal (\d{1,4}) cm$/)
    const data:Parsed={readings:[metric('Mountain',stamp,snow[1],undefined,'top'),metric('Valley',stamp,snow[2],undefined,'base')]}
    const counts=section[5].match(/(\d+)\/(\d+) Pisten geöffnet (\d+)\/(\d+) Bahnen geöffnet/)
    if (counts && +counts[2]>0 && +counts[4]>0 && +counts[1]<=+counts[2] && +counts[3]<=+counts[4]) {
      data.openings={place:name,...stamp,values:{},trails:{open:+counts[1],total:+counts[2]},lifts:{open:+counts[3],total:+counts[4]}}
    }
    return data
  }
}

function zermatt(text:string):Parsed {
  const found=requireMatch(text,/Snow depth Last update: (\d\d)\.(\d\d)\.(20\d\d) - (\d{1,2}:\d\d) h (.{1,480}?) Stay up to date/)
  const stamp=clock(`${found[3]}-${found[2]}-${found[1]}`,found[4],'Europe/Zurich')
  const readings=['Sunnegga-Rothorn','Matterhorn Glacier Paradise','Zermatt'].map(place=>{
    const depth=requireMatch(found[5],new RegExp(`Snow depth ${place} (\\d{1,4}) cm`))[1]
    return metric(place,stamp,depth)
  })
  return {readings:readings.every(reading=>reading.values.depth?.metric===0)?[]:readings}
}

function page(id:string,source:string,url:string,identity:RegExp,read:(text:string)=>Parsed) {
  return {id,source,url,parse(html:string) {
    const visible=html.replace(/<!--[\s\S]*?-->|<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
    if (!identity.test(requireMatch(visible,/<title\b[^>]*>([^<]+)<\/title>/i)[1])) throw Error('Wrong report title')
    const result=read(visible.replace(/<[^>]*>|&(?:nbsp|#160);/gi,' ').replace(/&#8221;/g,'”').replace(/\s+/g,' '))
    for (const {values} of result.readings) {
      for (const [key,amount] of Object.entries(values)) {
        const cm=amount.metric??amount.inches!*2.54
        if (!(cm>=0 && cm<=({season:6000,depth:2000,week:1000,twoDays:600}[key]??300))) throw Error('Implausible snow amount')
      }
    }
    return result
  }}
}

export const reviewedPages=[
  page('3669872c','Großglockner Resort Kals Matrei','https://www.gg-resort.at/aktuelles/schneebericht',/Großglockner Resort/,eastTyrol('Großglockner Resort Kals Matrei')),
  page('87ac1b90','Sillian Hochpustertal','https://www.hochpustertal-ski.at/aktuelles/schneebericht',/Sillian Hochpustertal/,eastTyrol('Skizentrum Hochpustertal-Sillian')),
  page('a12bb085','Kühtai · GeoSphere Austria','https://www.kuehtai.info/winter/skigebiet/schneebericht/',/Kühtai/,text=>{
    const found=requireMatch(text,/GeoSphere Austria Lage Schneehöhe Neuschnee Tal (\d{1,4}) cm \d+ cm Berg (\d{1,4}) cm \d+ cm .{1,160}?Stand: (\d\d)\.(\d\d)\.(20\d\d), (\d{1,2}:\d\d)/)
    const stamp=clock(`${found[5]}-${found[4]}-${found[3]}`,found[6],'Europe/Vienna')
    return {readings:[metric('Mountain',stamp,found[2],undefined,'top'),metric('Valley',stamp,found[1],undefined,'base')]}
  }),
  page('a29f5a7e','Lake Louise','https://www.skilouise.com/snow-conditions/',/Ski Louise/i,louise),
  page('423504a1','Snowbasin','https://www.snowbasin.com/the-mountain/mountain-report/',/^Mountain Report$/i,snowbasin),
  page('fc76f378','Zermatt Bergbahnen','https://www.matterhornparadise.ch/en/information/snow-report',/Zermatt Bergbahnen/i,zermatt),
  page('24ee5141','Rusutsu','https://rusutsu.com/lift-and-trail-status/',/ルスツリゾート/,rusutsu),
  page('dc149ee3','Kiroro','https://www.kiroro.co.jp/dashboard/',/Kiroro Ski Resort/i,kiroro),
  page('c682e7f3','Ninox','https://www.ninox.co.jp/',/ニノックススノーパーク/,text=>{
    const found=requireMatch(text,/積雪・気温 ［(20\d\d\/\d\d\/\d\d) (\d{1,2}:\d\d)］ 積雪（平均） (\d{1,4})cm 昨晩からの降雪 (\d{1,3})cm/)
    const reading=metric('Average depth',clock(found[1],found[2]),found[3])
    reading.values.overnight={metric:+found[4]}
    return {readings:[reading]}
  }),
  page('e68137ff','Hodaigi','https://hodaigi.jp/',/ほうだいぎスキー場/,text=>{
    const found=requireMatch(text,/CONDITION (20\d\d\.\d\d\.\d\d) (\d{1,2}:\d\d) 更新 天気 .{1,80}?積雪 ： (\d{1,4})cm 過去24h積雪量 ： (\d{1,3})cm 今シーズン累計降雪量 ： (\d{1,4})cm/)
    const reading=metric('Hodaigi',clock(found[1],found[2]),found[3],found[4])
    reading.values.season={metric:+found[5]}
    return {readings:[reading]}
  }),
  page('c0c5a365','Kawaba','https://www.kawaba.co.jp/',/川場スキー場/,text=>{
    const found=requireMatch(text,/現在のスキー場 更新時間 (20\d\d\/\d\d\/\d\d)\/(\d{1,2}:\d\d) 天気 積雪 (\d{1,4}) CM/i)
    return {readings:[metric('Kawaba',clock(found[1],found[2]),found[3])]}
  }),
  page('081b92dc','Tomamu','https://www.snowtomamu.jp/winter/',/トマム/,text=>{
    const found=requireMatch(text,/本日の営業情報 (20\d\d\.\d\d\.\d\d) (\d{1,2}:\d\d) 更新 気温 .{1,24}?積雪 （山頂／山麓） (\d{1,4}) cm \/ (\d{1,4}) cm/)
    const stamp=clock(found[1],found[2])
    return {readings:[metric('Summit',stamp,found[3],undefined,'top'),metric('Base',stamp,found[4],undefined,'base')]}
  }),
]
