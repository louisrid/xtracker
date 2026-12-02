import test from 'node:test';
import assert from 'node:assert/strict';
import {renderReporting,headline,numeric} from '../scripts/reporting-render-harness.mjs';
const now='2026-12-02T16:00:00Z',prior='2026-11-29T15:00:00Z';
const id=(day,n)=>String((BigInt(Date.parse(day+'T09:00:00Z')-1288834974657)<<22n)+BigInt(n));
const ids=[id('2026-11-20',1),id('2026-11-20',2),id('2026-11-20',3),id('2026-11-20',4),id('2026-12-01',5)];
const url=i=>'https://x.com/guru/status/'+ids[i];
const row=(i,batch,cost,posted=false,target=0,extra={})=>({id:'rt-'+batch+'-'+i,sourceTab:batch===1?'X Accounts 11 (Guru RTs)':'X Accounts 18 (Guru RTs V2)',sourceRow:i+8,publisher:'Publisher '+i,paid:true,sheetPaid:true,posted,cost,sourcePostUrl:url(target),purchasedPosts:1,sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:batch===1?'2026-11-23':'2026-11-30',sourceReportingWeekCutoff:batch===1?'2026-11-29':'2026-12-06',...extra});
const old=Array.from({length:34},(_,i)=>row(i,1,i===0?150:i===1?195:30,false,i%4));
const fresh=[20,20,30,50,80].map((cost,i)=>row(i,2,cost,i===2,4));
const original=(i)=>({id:ids[i],postUrl:url(i),posted:true,paid:false,views:(i+1)*1000,likes:(i+1)*10,reposts:(i+1)*5,replies:(i+1)*5,metricAt:now,
 history:i===4?[]:[{id:ids[i],at:prior,views:(i+1)*800,likes:(i+1)*8,reposts:(i+1)*4,replies:(i+1)*4}]});
const originals=ids.map((_,i)=>original(i));
const unrelated={...original(0),id:id('2026-11-20',9),postUrl:'https://x.com/other/status/'+id('2026-11-20',9),views:1000000,likes:1000000};
const extra=[row(90,2,999,true,4,{paid:false,sheetPaid:false}),row(91,2,999,true,4,{sheetPaid:false}),row(92,2,999,true,4,{planned:true})];
const data={ok:true,reportingDatePolicyVersion:2,viewHistoryVersion:2,campaigns:[{id:'guru-rts',source:'CONNECTED',rows:[...originals,originals[0],unrelated],paidReposts:[...old,...fresh,...extra,old[0]],history:originals.flatMap(r=>r.history)}]};
test('Guru historic paid RT counts, current live delivery, unique original views and weighted engagement reconcile',()=>{
 const {api,ui,C}=renderReporting(data,{now});
 for(const view of ['overview','untracked']){
  const all=headline(api.pages['guru-promotion']({view,period:'all-time'}).body);
  assert.equal(all['Paid Spend'],'$1,505.00');assert.equal(all['Paid RTs'],'39');assert.equal(all['Live RTs'],undefined);
  assert.equal(all.Likes,'150');assert.equal(all.Views,C.compact(15000));assert.equal(all['Engagement Rate'],'2.00%');
  const weekly=headline(api.pages['guru-promotion']({view,period:'this-week'}).body);
  assert.equal(weekly['Live Spend'],'$30.00');assert.equal(weekly['Live RTs'],'1');assert.equal(weekly.Likes,'150');
  const count=ui.getMeasure('guru-chart','posts');assert.equal(count.series.reduce((n,p)=>n+(p.value||0),0),1);
  const last=headline(api.pages['guru-promotion']({view,period:'last-week'}).body);
  assert.equal(last['Paid Spend'],'$1,305.00');assert.equal(last['Paid RTs'],'34');assert.equal(last.Likes,'80');assert.equal(last['Engagement Rate'],'2.00%');
  assert.equal(ui.getMeasure('guru-chart','posts').series.reduce((n,p)=>n+(p.value||0),0),34);
 }
 for(const period of ['all-time','this-week','last-week']){
  const body=api.pages['guru-promotion']({view:'tracked',period}).body,c=headline(body),live=period==='this-week';
  assert.equal(c[live?'Live Spend':'Paid Spend'],'$0.00');assert.equal(c[live?'Live RTs':'Paid RTs'],'0');
  assert.equal(c.Likes,'0');assert.equal(c.Views,'0');
 }
 const all=api.pages['guru-promotion']({view:'untracked',period:'all-time'}).body;assert.match(all,/>Untracked<span class="fv-subnav-n">39<\/span>/);
 const home=headline(api.pages.home({view:'untracked',period:'all-time'}).body);assert.equal(home.Views,C.compact(15000));assert.equal(home['Paid Spend'],'$1,505.00');
});
