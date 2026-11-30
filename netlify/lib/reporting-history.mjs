// Daily source archives and dated reconstruction. Never invoke live providers here.
import {getStore} from '@netlify/blobs';
import '../../public/fanvue-core.js';
const C=globalThis.FanvueCore;
const DAY=86400000;
export const validDate=d=>typeof d==='string'&&C.validDay(d)&&C.londonDay(d+'T12:00:00Z')===d;
const archiveStore=()=>getStore({name:'fanvue-reporting-history-v1',consistency:'strong'});
const allowed=new Set(['overview','discord-members','discord-clicks','directory','registry']);
const day=v=>v==null||v===''?'':validDate(v)?v:C.londonDay(v);
const at=v=>Date.parse(v||'');
const before=(v,date)=>!!day(v)&&day(v)<=date;
const recordedDay=r=>[r?.at,r?.date,r?.metricAt,r?.checkedAt].map(day).find(Boolean)||'';
const rowUrl=id=>'https://x.com/i/status/'+id;
function verified(kind,data){
 if(data?.ok!==true||!Number.isFinite(at(data.checkedAt))||data.stale)return false;
 if(kind==='overview')return Array.isArray(data.campaigns)&&Object.values(data.sourceHealth||{}).every(s=>s.ok)&&!data.campaigns.some(c=>c.sourceStale||c.dataWarning);
 if(kind==='discord-members')return !!data.latest;
 if(kind==='discord-clicks')return Number.isFinite(data.total);
 if(kind==='directory')return Array.isArray(data.accounts);
 return kind==='registry'&&Array.isArray(data.campaigns);
}
// One latest verified snapshot per UK calendar day and source. CAS prevents
// overlapping requests from replacing a later observation with an older one.
export async function saveDailyReport(kind,data,{store,force=false,now=Date.now(),interval=300000}={}){
 if(!allowed.has(kind)||!verified(kind,data)||at(data.checkedAt)>now+60000)return false;
 try{
  store=store||archiveStore();
  const date=day(data.checkedAt),key=kind+'/'+date;
  for(let i=0;i<3;i++){
   const previous=await store.getWithMetadata(key,{type:'json'});
   const old=at(previous?.data?.checkedAt),next=at(data.checkedAt);
   if(Number.isFinite(old)&&(old>=next||!force&&next-old<interval))return true;
   const value={kind,date,checkedAt:data.checkedAt,data};
   const result=await store.setJSON(key,value,previous?{onlyIfMatch:previous.etag}:{onlyIfNew:true});
   if(result.modified!==false)return true;
  }
 }catch(e){console.warn('Daily reporting archive unavailable:',kind,String(e?.message||e));}
 return false;
}
export async function readDailyReport(kind,date,store){
 if(!allowed.has(kind)||!validDate(date))return null;
 try{const r=await (store||archiveStore()).get(kind+'/'+date,{type:'json'});return r?.date===date&&r.kind===kind&&day(r.checkedAt)===date&&verified(kind,r.data)?r.data:null;}catch{return null;}
}
// Exact public payloads are archived rather than rendered totals. For dates
// preceding the archive, only use observations and date evidence available
// for the requested day. Never copy a later lifetime counter backwards.
// Retained daily events can reconstruct a click subtotal, not a complete
// lifetime counter. One unambiguous placement link/day is counted once;
// exclude RTs, shared links and measurements referring to a different post.
function historicalClickSubtotal(rows,c,date){
 const gta=['gta-qrts','gta-originals','gta-mandy'].includes(c.id);
 if(!gta&&!['x-articles','of-terms'].includes(c.id))return null;
 const byCode=new Map(),byUrl=new Map();
 const index=(map,key,row)=>{if(!key)return;map.set(key,map.has(key)?null:row);};
 for(const r of rows){
  if(r.sharedTracking||r.crossCampaignTracking||r.identityAmbiguous||String(r.type||'').toLowerCase()==='rt'||gta&&r.posted!==true)continue;
  index(byCode,String(r.code||''),r);index(byUrl,r.trackingUrl,r);
 }
 const selected=new Map();
 for(const x of c.clickHistory||[]){
  if(!validDate(x.date)||x.date>date||C.num(x.clicks)===null||C.num(x.clicks)<0)continue;
  const code=String(x.code||''),url=x.trackingUrl,byC=byCode.get(code),byU=byUrl.get(url);
  if(byCode.has(code)&&!byC||byUrl.has(url)&&!byU||byC&&byU&&byC!==byU)continue;
  const row=byU||byC;if(!row)continue;
  const post=C.postId(row.postUrl);
  if(x.postId&&post&&String(x.postId)!==String(post))continue;
  const key=row.trackingUrl||String(row.code||'');if(!key)continue;
  const id=key+'|'+x.date,prior=selected.get(id);
  const end=Date.parse(x.end)||0,oldEnd=Date.parse(prior?.end)||0,at=Date.parse(x.at)||0,oldAt=Date.parse(prior?.at)||0;
  if(!prior||end>oldEnd||end===oldEnd&&(at>oldAt||at===oldAt&&prior.stale&&!x.stale))selected.set(id,{...x,row});
 }
 let total=0;
 for(const x of selected.values()){const n=C.num(x.clicks);x.row.clicks=(C.num(x.row.clicks)||0)+n;total+=n;}
 return selected.size?total:null;
}
export function reconstructOverview(source,date){
 if(!source?.ok||!validDate(date)||!Array.isArray(source.campaigns))return null;
 const dated=(source.campaigns||[]).flatMap(c=>[...(c.history||[]),...(c.clickHistory||[]),...(c.rows||[]).flatMap(r=>r.history||[])]);
 const earliest=dated.map(recordedDay).filter(Boolean).sort()[0];
 if(!earliest||date<earliest)return null;
 const snapshots=C.campaignViewHistory(source);
 const allRows=source.campaigns.flatMap(c=>c.id==='article-rts'?(c.rows||[]).map(C.rtViewRow).filter(Boolean):c.rows||[]);
 const history=C.collectViewHistory(allRows,snapshots).filter(h=>h.at&&before(h.at,date));
 const latest=new Map();
 for(const h of history){const prev=latest.get(h.id);if(!prev||at(h.at)>at(prev.at))latest.set(h.id,h);}
 const engagement=new Map();
 const addEngagement=(r,id,stamp)=>{
  if(!id||!before(stamp,date))return;
  const old=engagement.get(id),n=at(stamp);if(old&&old.n>n)return;
  const likes=C.num(r.likes??r.xLikes),shares=C.num(r.reposts??r.shares??r.xShares),replies=C.num(r.replies??r.comments??r.xComments);
  if(likes===null&&shares===null&&replies===null)return;
  engagement.set(id,{n,likes,shares,replies});
 };
 for(const h of snapshots)addEngagement(h,String(h.postId||h.id||''),h.at);
 for(const r of allRows){const es=C.postViewEntries(r);if(es.length===1)addEngagement(r,es[0][0],C.postViewTimestamp(r,es[0][0],es));}
 const future=v=>!!day(v)&&day(v)>date;
 const published=id=>!C.xPublicationTime(id)||day(C.xPublicationTime(id))<=date;
 const keepHistory=hs=>(hs||[]).filter(h=>before(h.at||h.date,date));
 const project=(raw,c,rt=false)=>{
  const r={...raw},es=C.postViewEntries(raw),ids=es.map(([id])=>id).filter(published);
  const ownUrls=[raw.postUrl,...(raw.postUrls||[])].filter(u=>{const id=C.postId(u);return id&&published(id);});
  const assigned=raw.reportingWeekStart||'',allocation=raw.plannedAt||raw.bookedAt||assigned;
  // Explicit dates exclude bookings or payments made after this day. For
  // undated rows the current roster is a reconstruction, not an exact archive.
  if(future(assigned)||future(raw.createdAt)||future(raw.bookedAt)||future(raw.plannedAt))return null;
  if(future(raw.paidAt)){
   r.paid=false;r.paidAt=null;r.datedPaidAmount=null;
   if(!before(allocation,date)&&!before(raw.postedAt,date)&&!ids.length)return null;
  }
  if(!rt&&es.length&&!ids.length){
   if(!before(allocation,date)&&!before(raw.paidAt,date))return null;
   r.posted=false;r.postUrl='';r.postUrls=[];r.postedAt=null;
  }else if(!rt&&es.length){
   r.postUrl=ownUrls[0]||rowUrl(ids[0]);r.postUrls=[...new Set(ownUrls.length?ownUrls:ids.map(rowUrl))];
   if(raw.posted===true)r.posted=true;
  }else if(future(raw.postedAt)){r.posted=false;r.postedAt=null;}
  // No later lifetime click or engagement totals. The weekly click calculations
  // use the original dated link-event series below.
  r.clicks=null;r.xViews=null;r.views=null;r.likes=null;r.xLikes=null;r.reposts=null;r.xShares=null;r.replies=null;r.xComments=null;
  r.postViews={};r.postMetricAt={};r.metricAt=null;r.xUpdated=null;r.metricLastVerifiedAt=null;r.history=keepHistory(raw.history);
  delete r.metricError;delete r.metricErrorCategory;delete r.clickError;delete r.clickStatus;delete r.metricStale;
  if(rt){
   const id=C.postId(raw.sourcePostUrl||raw.postUrl),h=latest.get(id);
   r.sourceViews=!!h;r.sourceOriginalViews=h?.views??null;r.metricAt=h?.at||null;
   if(id&&!published(id)){r.sourcePostUrl='';r.postUrl='';r.sourceViews=false;r.sourceOriginalViews=null;}
   return r;
  }
  if(r.posted===true&&ids.length){
   for(const id of ids){const h=latest.get(id);r.postViews[id]=h?.views??null;r.postMetricAt[id]=h?.at??null;}
   const readings=ids.map(id=>latest.get(id)).filter(Boolean);
   r.views=readings.length?readings.reduce((n,h)=>n+h.views,0):null;r.xViews=r.views;
   r.metricAt=readings.map(h=>h.at).sort().at(-1)||null;
   if(ids.length===1){const e=engagement.get(ids[0]);if(e){r.likes=r.xLikes=e.likes;r.reposts=r.xShares=e.shares;r.replies=r.xComments=e.replies;}}
  }
  return r;
 };
 const sum=(rows,key)=>{const vals=rows.map(r=>C.num(r[key])).filter(n=>n!==null);return vals.length?vals.reduce((a,b)=>a+b,0):null;};
 const cs=source.campaigns.map(c=>{
  const rows=(c.rows||[]).map(r=>project(r,c,c.id==='article-rts')).filter(Boolean);
  const paidReposts=Array.isArray(c.paidReposts)?c.paidReposts.map(r=>project(r,c,true)).filter(Boolean):null;
  const ledger=paidReposts||rows,paid=ledger.filter(r=>r.paid===true&&r.planned!==true),planned=ledger.filter(r=>r.planned===true),committed=ledger.filter(r=>r.paid!==true&&r.planned!==true&&C.num(r.cost)>0);
  const result={...c,rows,...(paidReposts?{paidReposts}:{}),history:keepHistory(c.history),clickHistory:Array.isArray(c.clickHistory)?c.clickHistory.filter(h=>validDate(h.date)&&h.date<=date):null,
   placements:rows.length,published:rows.filter(r=>r.posted===true).length,paidCount:paid.length,paidSpendKnown:sum(paid,'cost'),unknownPaidCosts:paid.filter(r=>C.num(r.cost)===null).length,
   committedUnpaidKnown:sum(committed,'cost')||0,committedUnpaidCount:committed.length,plannedSpendKnown:sum(planned,'cost')||0,
   trackedClicks:null,allTimeHumanClicks:null,postPublicationClicks:null,views:null,likes:null,reposts:null,replies:null,interactions:null,engagementRate:null,
   budget:null,quotedOriginals:null,boostSpendKnown:null,articleRtGroups:[],articleRtUnlinked:[],articleRtSummary:null,
   sourceVerifiedAt:before(c.sourceVerifiedAt,date)?c.sourceVerifiedAt:null,
   clickHistoryCheckedAt:c.clickHistoryCheckedAt||null,sourceStale:false,dataWarning:null};
  const retainedClicks=historicalClickSubtotal(rows,c,date);
  if(['gta-qrts','gta-originals','gta-mandy'].includes(c.id))result.postPublicationClicks=retainedClicks;
  if(['x-articles','of-terms'].includes(c.id))result.trackedClicks=retainedClicks;
  if(Array.isArray(c.sourceCampaigns))result.sourceCampaigns=c.sourceCampaigns.filter(s=>rows.some(r=>r.campaignId===s.id)).map(s=>{const rs=rows.filter(r=>r.campaignId===s.id),views=C.viewsOf([{source:'FILTER',rows:rs}]);return {...s,placements:rs.length,published:rs.filter(r=>r.posted).length,paidSpendKnown:sum(rs.filter(r=>r.paid===true),'cost'),xViews:C.hasValue(views)?views.value:null,trackedClicks:sum(rs,'clicks')};});
  return result;
 });
 return {...source,checkedAt:null,sourceHealth:{},stale:false,cached:true,campaigns:cs,viewHistoryVersion:2,reconstructed:true,reconstructedThrough:date};
}
export async function readReportingHistory(date,{store,latestOverview,readDiscord,readDirectory,readRegistry,today=C.londonDay(Date.now())}={}){
 if(!validDate(date)||date>=today)return null;
 const saved=await readDailyReport('overview',date,store);
 const current=saved?null:await latestOverview?.();
 const exact=saved||(current&&verified('overview',current)&&day(current.checkedAt)===date?current:null);
 const overview=exact||reconstructOverview(current,date);
 if(!overview)return null;
 const [savedMembers,savedClicks,dir,reg]=await Promise.all([readDailyReport('discord-members',date,store),readDailyReport('discord-clicks',date,store),readDailyReport('directory',date,store),readDailyReport('registry',date,store)]);
 const fallback=!savedMembers||!savedClicks?await readDiscord?.(date)||{}:{};
 const members=savedMembers||fallback.members||null,clicks=savedClicks||fallback.clicks||null;
 const directory=dir||await readDirectory?.(date)||null,registry=reg||await readRegistry?.(date)||null;
 return {ok:true,date,mode:exact?'saved':'reconstructed',capturedAt:exact?.checkedAt||null,overview,
  discord:{members,clicks,error:!members||!clicks},directory,registry,
  coverage:{campaigns:exact?'saved':'reconstructed',members:savedMembers?'saved':fallback.memberMode||'unavailable',clicks:savedClicks?'saved':fallback.clickMode||'unavailable',directory:dir?'saved':directory?'dated':'unavailable',registry:reg?'saved':registry?'dated':'unavailable'}};
}
