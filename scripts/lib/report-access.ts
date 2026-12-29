function matches(pattern:string,path:string) {
  const exact=pattern.endsWith('$')
  const parts=(exact?pattern.slice(0,-1):pattern).split('*')
  let cursor=0
  for (const [index,part] of parts.entries()) {
    const position=path.indexOf(part,cursor)
    if (index===0 && position!==0) return false
    if (exact && index===parts.length-1 && index>0) return path.endsWith(part) && path.length-part.length>=cursor
    if (position<0) return false
    cursor=position+part.length
  }
  return !exact || cursor===path.length
}

export function permits(text:string,path:string) {
  if (/<(?:html|!doctype|script)\b/i.test(text)) return false
  let relevant=false, rules=false
  for (const line of text.split(/[\r\n]+/)) {
    const [field,...parts]=line.split('#')[0].split(':')
    const key=field.trim().toLowerCase(),value=parts.join(':').trim()
    if (key==='user-agent') {
      relevant=(!rules && relevant) || ['*','powtrackerbot'].includes(value.toLowerCase())
      rules=false
    } else if (['disallow','allow','crawl-delay'].includes(key)) {
      rules=true
      if (!relevant || !value) continue
      if (key==='crawl-delay' || key==='disallow' && (matches(value,path) || matches(value,decodeURI(path)))) return false
    }
  }
  return true
}

export async function readReviewed(url:string,request=fetch) {
  const target=new URL(url)
  const options={redirect:'manual' as const,signal:AbortSignal.timeout(20000),headers:{'User-Agent':'PowtrackerBot/1.0 (+https://powtracker.app/)'}}
  const read=async(response:Response,limit:number)=>{
    if (response.status!==200 || !response.body) throw Error(`HTTP ${response.status}`)
    const chunks:Uint8Array[]=[]
    let size=0
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size+=chunk.length
      if (size>limit) throw Error('Oversize response')
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  const robots=await request(new URL('/robots.txt',target),options)
  if (robots.status===404) await robots.body?.cancel()
  else if (!permits(await read(robots,120000),target.pathname+target.search)) throw Error('Restricted')
  return read(await request(target,options),target.href==='https://liftradar.eu/json/index.json' ? 3_000_000 : 850000)
}
