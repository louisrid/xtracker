// Read-only history endpoint. No paid refresh, no current-day provider calls.
import {getStore} from '@netlify/blobs';
import {validDate,readReportingHistory} from '../lib/reporting-history.mjs';
import {REGISTRY_STORE,REGISTRY_KEY,publicView} from '../lib/campaign-registry.mjs';
import '../../public/fanvue-core.js';
const C=globalThis.FanvueCore,store=name=>getStore({name,consistency:'strong'});
const headers={'cache-control':'no-store','x-content-type-options':'nosniff'};
const day=v=>v?C.londonDay(v):'';
async function get(name,key){try{return await store(name).get(key,{type:'json'});}catch{return null;}}
async function historicalDiscord(date){
 // A retained completed refresh can supply an exact old Discord response.
 const job=await get('fanvue-durable-refresh-v1','latest-v1');
 const old=job?.snapshot||{},memberExact=old.members?.ok&&day(old.members.checkedAt)===date?old.members:null,clickExact=old.clicks?.ok&&day(old.clicks.checkedAt)===date?old.clicks:null;
 let members=memberExact,clicks=clickExact,memberMode=members?'saved':'unavailable',clickMode=clicks?'saved':'unavailable';
 if(!members)try{
  const s=store('fanvue-discord-member-history-v1'),keys=[];
  for await(const p of s.list({paginate:true}))for(const b of p.blobs||[])if(/^day-\d{4}-\d{2}-\d{2}$/.test(b.key)&&b.key.slice(4)<=date)keys.push(b.key);
  const ordered=keys.sort(),chosen=[...new Set([ordered[0],...ordered.slice(-60)].filter(Boolean))];
  const rows=(await Promise.all(chosen.map(k=>s.get(k,{type:'json'})))).filter(r=>r&&validDate(r.date)&&r.date<=date&&Number.isSafeInteger(r.memberCount)).sort((a,b)=>a.date.localeCompare(b.date));
  if(rows.length){const latest=rows.at(-1);members={ok:true,source:latest.source,latest,history:rows,checkedAt:latest.capturedAt||null};memberMode='dated';}
 }catch{}
 if(!clicks)try{
  const s=store('fanvue-discord-course-beacons-v1'),days={};
  for await(const p of s.list({paginate:true}))for(const b of p.blobs||[]){const m=/^click-(\d{13})-[a-f0-9-]{36}$/i.exec(b.key);if(!m)continue;const d=day(Number(m[1]));if(d&&d<=date)days[d]=(days[d]||0)+1;}
  if(Object.keys(days).length){clicks={ok:true,source:'DATED_BEACONS',days,daysTotal:Object.values(days).reduce((a,b)=>a+b,0),total:null,last7Days:null,checkedAt:null};clickMode='dated';}
 }catch{}
 return {members,clicks,memberMode,clickMode};
}
export default async function handler(req){
 if(!['GET','HEAD'].includes(req.method))return Response.json({ok:false,error:'METHOD_NOT_ALLOWED'},{status:405,headers});
 const date=new URL(req.url).searchParams.get('date'),today=C.londonDay(Date.now());
 if(!validDate(date)||date>=today)return Response.json({ok:false,error:'Choose a past UK reporting date.'},{status:400,headers});
 const result=await readReportingHistory(date,{
  today,latestOverview:async()=>(await get('fanvue-campaign-overview-v1','latest'))?.data,
  readDiscord:historicalDiscord,
  readDirectory:async d=>{const v=await get('fanvue-publisher-directory-v1','last-good');return v?.ok&&day(v.checkedAt)&&day(v.checkedAt)<=d?v:null;},
  readRegistry:async d=>{const v=await get(REGISTRY_STORE,REGISTRY_KEY);if(!v)return {ok:true,campaigns:[],builtIns:{}};if(v.updatedAt&&day(v.updatedAt)<=d)return {ok:true,...publicView(v)};const p=publicView(v);return {ok:true,campaigns:p.campaigns.filter(c=>c.createdAt&&day(c.createdAt)<=d&&c.updatedAt&&day(c.updatedAt)<=d),builtIns:Object.fromEntries(Object.entries(p.builtIns||{}).filter(([,c])=>c.updatedAt&&day(c.updatedAt)<=d))};}
 });
 return result?Response.json(result,{headers}):Response.json({ok:false,error:'No saved report or retained dated campaign history for this date.'},{status:404,headers});
}
