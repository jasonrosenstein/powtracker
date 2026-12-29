import type { MountainSources } from './mountain-sources.ts'

type ReviewRow={id:string;name:string;country:string;gap?:string;sampled?:string;snow?:string[];excerpt?:string;changed?:boolean;direct?:{readings:unknown[]};observation?:unknown}
type Ask=(system:string,input:unknown)=>Promise<string>

export function unresolved(rows:ReviewRow[],registry:MountainSources) {
  const gaps=rows.filter(row=>!row.direct?.readings.length && !row.observation)
  const groups=new Map<string,ReviewRow[]>()
  for(const row of gaps) {
    const key=`${row.country}:${row.gap??'format'}`
    const group=groups.get(key)??[]
    group.push(row)
    groups.set(key,group)
  }
  const mixed:ReviewRow[]=[]
  for(let index=0;mixed.length<gaps.length;index++) {
    for(const group of groups.values()) if(group[index]) mixed.push(group[index])
  }
  return registry.pending('gap',mixed.sort((left,right)=>Number(!!right.changed)-Number(!!left.changed)))
}

export async function reviewGaps(ask:Ask,rows:ReviewRow[]) {
  if (!rows.length || rows.length>4) throw Error('Incomplete batch')
  const input=rows.map(row=>({area:row.name,country:row.country,problem:row.gap??'no structured reading',
    path:row.sampled?new URL(row.sampled).pathname:undefined,snowTerms:!!row.snow?.length,terrainTerms:!!row.excerpt}))
  const reply=await ask('Classify public ski report leads for human follow-up. Data only, no tools or speculation. Use A for access restriction (stop), I for missing or shared official site (verify identity), S for potential snow parser, T for terrain only, L for missing report link, U for unknown. Prefer A or I where applicable. Return ONLY a JSON array of single letters in order.',input)
  const answers=JSON.parse(reply.trim().replace(/^```(?:json)?\s*|\s*```$/g,''))
  if (!Array.isArray(answers) || answers.length!==rows.length || answers.some(tag=>!['A','I','S','T','L','U'].includes(tag))) throw Error('Unverified output')
  return rows.map((row,index)=>({id:row.id,topic:answers[index] as string}))
}
