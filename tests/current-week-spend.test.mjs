import test from 'node:test';
import assert from 'node:assert/strict';
import {renderReporting,headline,numeric} from '../scripts/reporting-render-harness.mjs';
const now='2026-12-02T15:30:00Z',date='2026-12-02',week='2026-11-30';
const meta={sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:week,sourceReportingWeekCutoff:'2026-12-06'};
const post=(i,d=date)=>'https://x.com/publisher/status/'+String((BigInt(Date.parse(d+'T08:00:00Z')-1288834974657)<<22n)+BigInt(i));
const mk=(i,extra={})=>({code:'row-'+i,campaign:'GTAQ2',sourceTab:'GTA',sourceRow:i,publisher:'Publisher '+i,paid:true,sheetPaid:true,posted:true,cost:100,trackingUrl:'https://example.com/link-'+i,postUrl:post(i),clicks:10,views:100,metricAt:now,...meta,...extra});
const gta=[...Array.from({length:5},(_,i)=>mk(i+1)),mk(6,{posted:false,postUrl:'',clicks:500}),mk(7,{posted:false,postUrl:'',clicks:500})];
const experiment=(i,extra={})=>mk(i,{campaign:'LOUIS_EXPERIMENTS',sourceTab:'Experiments',...extra});
const pending=experiment(10,{cost:400,format:'reply-package',purchasedPosts:6,publishedReplyCount:0,posted:false,postUrl:'',clicks:900});
const video=experiment(11,{cost:200,clicks:20});
const extras=[experiment(12,{cost:300,paid:false,sheetPaid:false,clicks:700}),experiment(13,{cost:250,paid:true,sheetPaid:false,clicks:800}),experiment(14,{cost:125,planned:true,clicks:900}),experiment(15,{cost:150,trackingUrl:'',clicks:null}),experiment(16,{cost:80,metricErrorCategory:'not_found',clicks:99}),experiment(17,{cost:90,sourceReportingWeekStart:'2026-11-23',sourceReportingWeekCutoff:'2026-11-29',postUrl:post(17,'2026-11-27'),paidAt:'2026-11-27',clicks:5})];
const campaign=(id,rows)=>({id,source:'CONNECTED',rows,clickHistoryReady:true,clickHistoryCheckedAt:now,clickHistory:rows.filter(r=>r.trackingUrl).map(r=>({code:r.code,trackingUrl:r.trackingUrl,date,clicks:r.clicks,end:now,at:now}))});
function setup(delivered=false){
 const pkg=delivered?{...pending,posted:true,postUrl:post(10),postUrls:[post(10),post(20),post(21)],publishedReplyCount:3,clicks:30}:pending;
 return renderReporting({ok:true,clickHistoryVersion:2,reportingDatePolicyVersion:2,campaigns:[campaign('gta-qrts',gta),campaign('louis-experiments',[video,pkg,...extras])]},{now});
}
test('Dashboard This Week includes the full paid weekly reply deal; unpublished standalone bookings remain excluded',()=>{
 const {api,parseHash,ui}=setup();
 for(const route of ['#home/this-week','#home/tracked/this-week']){
  const parsed=parseHash(route);assert.equal(parsed.view,'tracked');assert.equal(parsed.period,'this-week');
  const body=api.pages.home(parsed).body,c=headline(body);
  assert.equal(c['Live Spend'],'$1,100.00');assert.equal(c['Paid Spend'],undefined);assert.equal(c.Clicks,'70');assert.equal(c.CPC,'$10.00');assert.equal(c['Live Posts'],'6');
  const sum=ui.getMeasure('home-chart','clicks').series.filter(p=>p.week>=week&&p.week<=date).reduce((n,p)=>n+p.value,0);assert.equal(sum,70);
 }
 for(const [page,expected] of [['gta-vi',500],['louis-experiments',600]])assert.equal(numeric(headline(api.pages[page]({view:'tracked',period:'this-week'}).body)['Live Spend']),expected);
 const v=(view,period)=>headline(api.pages.home({view,period}).body);
 assert.equal(v('overview','this-week')['Live Spend'],'$1,250.00');
 assert.equal(v('untracked','this-week')['Live Spend'],'$150.00');
 assert.equal(v('tracked','all-time')['Paid Spend'],'$1,470.00');
 assert.equal(v('tracked','last-week')['Paid Spend'],'$90.00');
 assert.equal(v('tracked','all-time')['Live Spend'],undefined);
 assert.equal(v('tracked','last-week')['Live Spend'],undefined);
});
test('partial reply delivery changes counts and matched clicks, never the fixed deal cost',()=>{
 const {api}=setup(true);
 for(const [page,cost,clicks,count] of [['home',1100,100,9],['louis-experiments',600,50,4]]){
  const c=headline(api.pages[page]({view:'tracked',period:'this-week'}).body);
  assert.equal(numeric(c['Live Spend']),cost);
  assert.equal(numeric(c.Clicks),clicks);
  assert.equal(numeric(c.CPC),cost/clicks);
  assert.equal(numeric(c['Live Posts']),count);
 }
});

test('every reporting scope uses exactly one explicit spend label; account and budget totals are paid',()=>{
 const {api}=setup();
 for(const page of ['home','gta-vi','x-articles','viral-qrts','of-terms','guru-promotion','louis-experiments'])for(const view of ['overview','tracked','untracked'])for(const period of ['all-time','last-week','this-week']){
  const body=api.pages[page]({view,period}).body,c=headline(body),live=period==='this-week';
  assert.ok(Object.hasOwn(c,live?'Live Spend':'Paid Spend'),page+' '+view+' '+period);
  assert.equal(c[live?'Paid Spend':'Live Spend'],undefined,page+' '+view+' '+period);
  assert.equal(c.Spend,undefined);
 }
 const accounts=api.pages['all-accounts']({view:'overview',period:'all-time'}).body;
 assert.match(accounts,/Paid Spend/);
});
