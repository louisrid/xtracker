import {getStore} from '@netlify/blobs';
import {timingSafeEqual} from 'node:crypto';
const bucket=()=>getStore({name:'fanvue-x-metrics-v1',consistency:'strong'});
export const metricAgeLimit=4*3600000;
export function workerAuth(req){
  const supplied=String(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'');
  return [process.env.TRACKER_WORKER_KEY,process.env.ADMIN_KEY,process.env.API_TOKEN].filter(Boolean).some(secret=>{
    const a=Buffer.from(supplied),b=Buffer.from(secret);return a.length===b.length&&a.length>0&&timingSafeEqual(a,b);
  });
}
export function postIdentity(url){
  const m=String(url||'').match(/^https:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]+)\/status\/(\d+)(?:[/?#]|$)/i);
  return m?{handle:m[1],id:m[2]}:null;
}
export function parseXResponse(data,expectedId,at=new Date().toISOString()){
  const t=data?.tweet;if(String(t?.id||t?.id_str||'')!==expectedId)throw new Error('X provider returned a different post');
  const n=v=>v!==null&&v!==''&&v!==undefined&&Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null;
  const views=n(t.views),likes=n(t.likes),comments=n(t.replies),shares=n(t.retweets);
  if([views,likes,comments,shares].some(v=>v===null))throw new Error('X provider did not return all four metrics');
  const title=typeof t.article?.title==='string'?t.article.title.trim():'';
  return {postId:expectedId,views,likes,comments,shares,at,...(title&&title.length<=300?{articleTitle:title}:{}),
    engagementRate:views>0&&comments!==null&&shares!==null?Math.round(10000*(likes+comments+shares)/views)/100:null};
}
// Likes, RTs and replies can be removed. A matching post with valid
// positive views must not be frozen just because an interaction becomes zero.
// Continue rejecting suspicious zero-view resets when a prior reading proves
// the post already had exposure. All callers still validate ID and counters.
export function hasSuspiciousZeroViews(next,...previous){
  return next?.views===0&&previous.some(p=>p&&['views','likes','comments','shares','reposts','replies','xViews','xLikes','xComments','xShares'].some(k=>Number(p[k])>0));
}
export async function refreshMetrics(placements,{fetcher=fetch,storage=bucket()}={}){
  const previous=await storage.get('latest',{type:'json'})||{metrics:{}};
  const metrics={...previous.metrics},errors=[],now=new Date().toISOString();let updated=0;
  const posts=placements.filter(p=>p.posted===true&&p.platform==='X'&&postIdentity(p.postUrl));
  async function refreshOne(p){
    const identity=postIdentity(p.postUrl);
    try{
      const response=await fetcher('https://api.fxtwitter.com/'+encodeURIComponent(identity.handle)+'/status/'+identity.id,
        {signal:AbortSignal.timeout(10000),headers:{accept:'application/json'}});
      if(!response.ok)throw new Error('X provider HTTP '+response.status);
      const m=parseXResponse(await response.json(),identity.id);
      const prior=metrics[p.code];
      if(hasSuspiciousZeroViews(m,prior?.postId===identity.id?prior:null,p))
        throw new Error('X provider returned zero for previously verified views');
      metrics[p.code]={...m,code:p.code,sourceTab:p.sourceTab,sourceRow:p.sourceRow,publisher:p.publisher,lastAttemptAt:now,error:''};updated++;
    }catch(e){
      errors.push({code:p.code,error:String(e.message||e)});
      const existing=metrics[p.code]||{};
      const samePost=(!existing.at&&!existing.postId)||existing.postId===identity.id;
      metrics[p.code]={...(samePost?existing:{}),code:p.code,postId:identity.id,
        sourceTab:p.sourceTab,sourceRow:p.sourceRow,publisher:p.publisher,
        lastAttemptAt:now,lastFailureAt:now,error:String(e.message||e)};
    }
  }
  for(let i=0;i<posts.length;i+=5)await Promise.all(posts.slice(i,i+5).map(refreshOne));
  const status={lastAttemptAt:now,lastSuccessfulAt:updated?new Date().toISOString():previous.lastSuccessfulAt||'',updated,total:posts.length,errors,metrics,provider:'FxTwitter',intervalHours:2};
  await storage.setJSON('latest',status);
  if(updated)await storage.setJSON('runs/'+now,{at:now,metrics:Object.values(metrics).filter(m=>m.at&&m.lastAttemptAt===now&&!m.error)});
  return status;
}
export async function readMetricState(){return await bucket().get('latest',{type:'json'})||{metrics:{},lastSuccessfulAt:'',errors:[],intervalHours:2,provider:'FxTwitter'};}
export function applyMetrics(placements,state,now=Date.now()){
  return placements.map(p=>{
    const m=state.metrics?.[p.code],id=postIdentity(p.postUrl)?.id;
    if(!m||m.postId!==id)return p;
    const sourceAt=Date.parse(p.xUpdated||'')||0;
    const savedAt=Date.parse(m.at||'')||0;
    const sheetVerified=sourceAt>0&&Number.isFinite(p.xViews)&&Number.isFinite(p.xLikes);
    const blobVerified=savedAt>0&&Number.isFinite(m.views)&&Number.isFinite(m.likes);
    // A failed lookup cannot turn a verified nonzero reading into zero or null.
    const suspiciousZero=blobVerified&&hasSuspiciousZeroViews({views:p.xViews},m);
    const useBlob=blobVerified&&(!sheetVerified||savedAt>=sourceAt||suspiciousZero);
    const keepVerifiedViews=(latest,verified)=>latest===0&&verified>0?verified:latest;
    const current=useBlob?{...p,xViews:keepVerifiedViews(m.views,p.xViews),xLikes:m.likes,
      xComments:Number.isFinite(m.comments)?m.comments:p.xComments,
      xShares:Number.isFinite(m.shares)?m.shares:p.xShares,
      xUpdated:m.at,engagementRate:m.engagementRate,metricSource:'FxTwitter'}:{...p};
    const lastVerifiedAt=current.xUpdated||'';
    const failed=Boolean(m.error);
    return {...current,...(m.articleTitle?{articleTitle:m.articleTitle}:{}),metricError:m.error||'',metricLastVerifiedAt:lastVerifiedAt,
      metricStatus:failed?(lastVerifiedAt?'last-known-good':'unverified'):
        (!lastVerifiedAt?'unverified':now-Date.parse(lastVerifiedAt)>metricAgeLimit?'stale':'ok'),
      metricNote:failed&&lastVerifiedAt?'X stats temporarily unavailable. Showing last recorded figures.':''};
  });
}
const historyDayFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'});
export function metricLondonDay(value){
  const at=new Date(value);if(!Number.isFinite(at.getTime()))return '';
  const p=Object.fromEntries(historyDayFormat.formatToParts(at).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day;
}
export function latestMetricPostDays(rows){
  const days=new Map();
  for(const m of rows||[]){
    const at=Date.parse(m.at||''),day=metricLondonDay(at);
    if(!day||m.views==null||!Number.isFinite(Number(m.views))||Number(m.views)<0)continue;
    const identity=m.postId?'post:'+m.postId:m.code?'legacy:'+m.code:'';
    if(!identity)continue;
    const key=identity+'|'+day,prev=days.get(key);
    if(!prev||Date.parse(prev.at)<at)days.set(key,{...m,date:day,platform:'X',availability:'available'});
  }
  return [...days.values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
}
export async function readMetricHistory(storage=bucket()){
  const entries=[],cutoff=new Date(Date.now()-91*86400000).toISOString();
  for await(const page of storage.list({prefix:'runs/',paginate:true}))entries.push(...page.blobs.filter(b=>b.key.slice(5)>=cutoff));
  const readings=[];
  for(let i=0;i<entries.length;i+=20){
    const runs=await Promise.all(entries.slice(i,i+20).map(b=>storage.get(b.key,{type:'json'})));
    for(const run of runs)for(const m of run?.metrics||[])readings.push(m);
  }
  return latestMetricPostDays(readings);
}
