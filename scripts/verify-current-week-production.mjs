// Read-only production validation. Do not start provider refreshes or log publisher data.
import assert from 'node:assert/strict';
import {pageRelease,sameRelease} from './production-release.mjs';
import {renderReporting,headline,numeric} from './reporting-render-harness.mjs';
const base='https://elegant-swan-98c20a.netlify.app',expected=process.env.GITHUB_SHA;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let snapshot;
for(let i=0;i<90;i++){
 try{
  const [page,s]=await Promise.all([fetch(base+'/?scope_qa='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(20000)}),fetch(base+'/.netlify/functions/tracker-snapshot',{cache:'no-store',signal:AbortSignal.timeout(25000)})]);
  if(page.ok&&s.ok){const p=pageRelease(await page.text()),d=await s.json();if(sameRelease(p,d,expected)){snapshot=d;break;}}
 }catch{}
 await wait(3000);
}
assert.ok(snapshot,'Production deployment was not verified');
assert.ok(snapshot.feeds.overview?.data?.ok,'Shared campaign data missing');
const {api,C,normalize,ui,parseHash}=renderReporting(snapshot.feeds.overview.data,{now:snapshot.serverNow,discord:{members:snapshot.feeds.members?.data,clicks:snapshot.feeds.clicks?.data}});
const overview=normalize(snapshot.feeds.overview.data);
const today=C.londonDay(snapshot.serverNow),from=C.weekStart(today),lastFrom=C.addDays(from,-7),lastTo=C.addDays(from,-1);
const ids=['x-articles','article-rts','gta-originals','gta-qrts','gta-mandy','gta-instagram','of-terms','guru-rts','louis-experiments'];
const rows=ids.flatMap(id=>{const c=overview.campaigns.find(c=>c.id===id);return (id==='guru-rts'?c?.paidReposts:c?.rows)||[];});
const isTracked=r=>{try{return new URL(r.trackingUrl).protocol==='https:';}catch{return false;}};
const amount=(e,period)=>{
 if(!period)return e.cost;
 const inside=d=>d&&d>=period.from&&d<=period.to&&!(e.noSpendWeeks||[]).includes(C.weekStart(d));
 if(e.reportingWeek)return inside(e.reportingWeek)?e.cost:0;
 const confirmed=e.day?e.amount??e.cost:0,remainder=Math.max(0,e.cost-confirmed);
 return (inside(e.day)?confirmed:0)+(inside(e.assumedDay)?remainder:0);
};
const explicitLive=(r,to)=>r.posted===true&&r.deleted!==true&&!/not_found/i.test(r.metricErrorCategory||'')&&!/HTTP 404/.test(r.metricError||'')&&(!r.postedAt||!C.validDay(String(r.postedAt).slice(0,10))||String(r.postedAt).slice(0,10)<=to);
const totals=(scope,period,liveOnly)=>{
 const seen=new Set();let sum=0,unknown=0;
 for(const r of rows){
  if(r.paid!==true||r.sheetPaid===false||r.planned===true||scope!=='overview'&&isTracked(r)!==(scope==='tracked'))continue;
  if(liveOnly&&!explicitLive(r,period.to))continue;
  const e=C.financeEntry(r);if(!e)continue;
  const fraction=liveOnly&&r.format==='reply-package'?Math.min(1,Math.max(0,(r.postUrls?.length?[...new Set(r.postUrls.map(C.postId).filter(Boolean))].filter(id=>C.londonDay(C.xPublicationTime(id))<=period.to).length:(C.num(r.publishedReplyCount)||0))/(C.num(r.purchasedPosts??r.packageTarget)||Infinity))):1;
  if(liveOnly&&fraction===0)continue;
  if(e.key&&seen.has(e.key))continue;if(e.key)seen.add(e.key);
  if(e.cost===null){unknown++;continue;}
  sum+=amount(e,period)*fraction;
 }
 return {cost:Math.round(sum*100)/100,unknown};
};
const observed={};
for(const period of ['this-week','all-time','last-week'])for(const scope of ['tracked','untracked','overview']){
 const live=period==='this-week',p=live?{from,to:today}:period==='last-week'?{from:lastFrom,to:lastTo}:null;
 const route=scope==='tracked'?'#home/'+period:'#home/'+scope+'/'+period;
 const state=parseHash(route),body=api.pages.home(state).body,c=headline(body),label=live?'Live Spend':'Spend',other=live?'Spend':'Live Spend';
 assert.equal(state.view,scope);assert.equal(state.period,period);
 assert.equal(c[other],undefined,scope+' '+period+' wrong spend label');
 const expectedSpend=totals(scope,p,live);
 assert.equal(numeric(c[label]),expectedSpend.cost,scope+' '+period+' source ledger does not match rendered spend');
 if(live){
  const chart=ui.getMeasure('home-chart','clicks').series.filter(d=>d.week>=from&&d.week<=today);
  assert.equal(numeric(c.Clicks),chart.reduce((n,d)=>n+(d.value||0),0),scope+' clicks and chart');
  const cost=body.match(/data-cpc-cost="([^"]+)" data-cpc-clicks="([^"]+)"/);
  if(cost)assert.ok(Math.abs(numeric(c.CPC)-Number(cost[1])/Number(cost[2]))<=0.005000001,scope+' matched CPC');
 }
 observed[scope+' '+period]={spend:c[label],clicks:c.Clicks,cpc:c.CPC,livePosts:c['Live Posts'],unknownCosts:expectedSpend.unknown};
}
for(const period of ['this-week','all-time','last-week']){
 const get=s=>numeric(observed[s+' '+period].spend);
 assert.ok(Math.abs(get('overview')-get('tracked')-get('untracked'))<0.011,period+' tracked and untracked reconciliation');
}
console.log('Verified deployed source snapshot at '+snapshot.feeds.overview.checkedAt+' for '+from+' through '+today);
console.log(JSON.stringify(observed,null,2));
