// Read the actual published snapshot and independently reconcile Guru source bookings.
import assert from 'node:assert/strict';
import {pageRelease,sameRelease} from './production-release.mjs';
import {renderReporting,headline,numeric} from './reporting-render-harness.mjs';
const base='https://elegant-swan-98c20a.netlify.app',commit=process.env.GITHUB_SHA;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let s;
for(let i=0;i<90;i++){
 try{
  const [h,r]=await Promise.all([fetch(base+'/?guru_qa='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(20000)}),fetch(base+'/.netlify/functions/tracker-snapshot',{cache:'no-store',signal:AbortSignal.timeout(25000)})]);
  if(h.ok&&r.ok){const p=pageRelease(await h.text()),d=await r.json();if(sameRelease(p,d,commit)){s=d;break;}}
 }catch{}
 await wait(3000);
}
assert.ok(s?.feeds.overview?.data?.ok,'Live release and reporting data not verified');
const {api,C,ui,normalize}=renderReporting(s.feeds.overview.data,{now:s.serverNow});
const g=normalize(s.feeds.overview.data).campaigns.find(c=>c.id==='guru-rts');
assert.ok(Array.isArray(g?.paidReposts)&&Array.isArray(g?.rows),'Missing Guru source');
const today=C.londonDay(s.serverNow),week=C.weekStart(today);
const paid=g.paidReposts.filter(r=>r.paid===true&&r.sheetPaid!==false&&r.planned!==true);
const seen=new Set(),unique=paid.filter(r=>{const e=C.financeEntry(r);if(!e)return false;if(e.key&&seen.has(e.key))return false;if(e.key)seen.add(e.key);return true;});
const quantity=r=>Number.isSafeInteger(Number(r.purchasedPosts))&&Number(r.purchasedPosts)>0?Number(r.purchasedPosts):1;
const reportDay=r=>{const e=C.financeEntry(r);return e.reportingWeek||e.day||e.assumedDay;};
const tracking=r=>!!C.safeUrl(r.trackingUrl);
const live=r=>r.posted===true&&r.deleted!==true&&!/not_found/i.test(r.metricErrorCategory||'')&&!/HTTP 404/.test(r.metricError||'');
const result={};
for(const period of ['all-time','this-week','last-week'])for(const view of ['overview','tracked','untracked']){
 const current=period==='this-week',from=current?week:C.addDays(week,-7),to=period==='last-week'?C.addDays(week,-1):today,scoped=period!=='all-time';
 const subset=unique.filter(r=>view==='overview'||tracking(r)===(view==='tracked'));
 const eligible=subset.filter(r=>(!scoped||reportDay(r)&&reportDay(r)>=from&&reportDay(r)<=to)&&(!current||live(r)));
 const expectedCost=eligible.reduce((n,r)=>n+(C.num(r.cost)||0),0),expectedCount=eligible.reduce((n,r)=>n+quantity(r),0);
 const body=api.pages['guru-promotion']({view,period}).body,c=headline(body);
 assert.equal(numeric(c[current?'Live Spend':'Spend']),expectedCost,view+' '+period+' spend');
 assert.equal(numeric(c[current?'Live RTs':'Paid RTs']),expectedCount,view+' '+period+' count');
 const ids=new Set(subset.filter(r=>!scoped||!reportDay(r)||reportDay(r)<=to).map(r=>C.postId(r.sourcePostUrl||r.postUrl)).filter(Boolean));
 const originals=new Map();
 for(const r of g.rows){const id=String(r.id||C.postId(r.postUrl));if(ids.has(id)&&live(r)&&(!scoped||C.londonDay(C.xPublicationTime(id))<=to)){const old=originals.get(id);if(!old||(Date.parse(r.metricAt||r.at)||0)>(Date.parse(old.metricAt||old.at)||0))originals.set(id,r);}}
 // Independent sums of latest verified original-post counters. Repost
 // quantities and the posted checkboxes do not multiply or erase these metrics.
 let likes=0,views=0,interactions=0,denominator=0;
 for(const [id,r] of originals){
  const rows=[...(r.history||[]),...(g.history||[]).filter(h=>String(h.postId||h.id||h.tweet_id||'')===id),{...r,at:r.metricAt||r.at}];
  const times=new Map();
  for(const h of rows){const at=Date.parse(h.at);if(!Number.isFinite(at)||C.londonDay(at)>to)continue;const p=times.get(at)||{at};for(const k of ['likes','views','reposts','replies'])if(C.num(h[k])!==null&&C.num(h[k])>=0)p[k]=C.num(h[k]);times.set(at,p);}
  const readings=[...times.values()].sort((a,b)=>b.at-a.at);
  likes+=readings.find(h=>h.likes!==undefined)?.likes||0;
  const engagement=readings.find(h=>['likes','views','reposts','replies'].every(k=>h[k]!==undefined));if(engagement){interactions+=engagement.likes+engagement.reposts+engagement.replies;denominator+=engagement.views;}
  views+=C.num(r.views)||0;
 }
 assert.equal(numeric(c.Likes),likes,view+' '+period+' original likes');
 const rate=denominator?100*interactions/denominator:0;
 assert.ok(Math.abs(Number(c['Engagement Rate'].replace('%',''))-rate)<=.005000001,view+' '+period+' original engagement');
 if(!scoped)assert.equal(c.Views,C.compact(views),view+' lifetime unique original views');
 if(scoped){const count=ui.getMeasure('guru-chart','posts').series.reduce((n,p)=>n+(p.value||0),0);assert.equal(count,expectedCount,view+' '+period+' RT chart reconciliation');}
 result[view+' '+period]={spend:c[current?'Live Spend':'Spend'],rts:expectedCount,originals:originals.size,likes:c.Likes,views:c.Views,engagement:c['Engagement Rate']};
}
console.log('Verified Guru production '+s.feeds.overview.checkedAt);
console.log(JSON.stringify(result,null,2));
