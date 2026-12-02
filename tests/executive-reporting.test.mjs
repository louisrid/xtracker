import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ExcelJS from 'exceljs';
import {countPlannedAsPaid,refreshGtaMetrics,parseLouisExperiments,inGroup,groupReport} from '../netlify/functions/gta-report.mjs';
import {applyPaymentDates,assignReportingDates,persistReportingDates} from '../netlify/lib/payment-dates.mjs';
import {assembleCampaignOverview,withReportedSpend,groupArticleRtSpend} from '../netlify/functions/campaign-overview.mjs';
import {latestMetricPostDays} from '../netlify/lib/metrics.mjs';
import {mergeGtaViewHistory} from '../netlify/lib/gta-x-metrics.mjs';
import {parseDirectory,parsePromotionDirectory,createDirectoryHandler} from '../netlify/functions/publisher-directory.mjs';
await import('../public/fanvue-core.js');
const C=globalThis.FanvueCore;
const url=n=>'https://x.com/publisher/status/'+n;
const campaign=(id,rows,extra={})=>({id,source:'CONNECTED',rows,paidCount:rows.filter(r=>r.paid&&!r.planned).length,paidSpendKnown:rows.filter(r=>r.paid&&!r.planned).reduce((n,r)=>n+(r.cost||0),0),unknownPaidCosts:0,...extra});
function app(overview,extras={}){
  const TestDate=extras.now?class extends Date{constructor(...args){super(...(args.length?args:[Date.parse(extras.now)]));}static now(){return Date.parse(extras.now);}}:Date;
  const window={FanvueCore:C,FanvuePaymentDates:globalThis.FanvuePaymentDates,FanvueDirectory:{state:{accounts:[]},load(){}},XTrackerCampaignReporting:{getData:()=>overview,status:()=>({}),ensure(){},discord:()=>extras.discord||{},refreshDiscord(){}},XTrackerApp:{dashboard:()=>extras.dashboard||null,gta:()=>({report:extras.gta||null}),of:()=>({report:extras.of}),loadGta(){},loadOf(){}}};
  const context=vm.createContext({window,location:{hash:'#home'},document:{readyState:'loading',addEventListener(){}},URL,Intl,Date:TestDate,Math,Map,Set,Number,String,Array,Object,JSON,console,setTimeout,clearTimeout});
  vm.runInContext(readFileSync('public/fanvue-ui.js','utf8'),context);
  vm.runInContext(readFileSync('public/fanvue-app.js','utf8'),context);
  return {...window.FanvueApp.reporting,parseHash:window.FanvueApp.parseHash,ui:window.FanvueUI};
}
test('planned bookings never become paid; legacy synthetic flags are removed idempotently',()=>{
  const input=[{campaign:'GTAQ2',paid:false,cost:100},{campaign:'GTAM',paid:true,planned:true,cost:50},{campaign:'GTAM',paid:true,cost:180}];
  const rows=countPlannedAsPaid(input);
  assert.deepEqual(rows.map(r=>r.paid),[false,false,true]);
  assert.deepEqual(countPlannedAsPaid(rows),rows);
  assert.equal(input[1].paid,true,'source objects must not be mutated');
});
test('paid, committed, planned and remaining are separate amounts in the reporting feed',()=>{
  const rows=countPlannedAsPaid([{campaign:'GTAQ2',paid:false,cost:100},{campaign:'GTAQ',paid:false,cost:40},{campaign:'GTAQ',paid:true,cost:180}]);
  const group={ready:true,source:'CONNECTED',publishers:rows,shortIo:{}};
  const ov=assembleCampaignOverview({gta:{data:{...group,budget:{amount:1000,currency:'USD'},originals:{...group,publishers:[]},instagram:{...group,publishers:[]},mandy:{...group,publishers:[]}}}});
  const s=C.campaignSummary(ov,'gta-vi');
  assert.equal(s.paidSpend.value,180);assert.equal(s.spend.value,180);assert.equal(s.allocatedSpend.value,180);assert.equal(s.committed,40);assert.equal(s.planned,100);assert.equal(s.budget.remaining.value,820);
});
test('CPC and clicks per dollar use matched paid traffic and exclude planned and shared counters',()=>{
  const rows=[{paid:true,posted:true,cost:100,clicks:25,trackingUrl:'https://example.com/a',postUrl:url(1)},{paid:true,planned:true,posted:true,cost:500,clicks:1000,trackingUrl:'https://example.com/b',postUrl:url(2)},{paid:true,posted:true,cost:1000,clicks:500,sharedTracking:true,trackingUrl:'https://example.com/c',postUrl:url(3)}];
  assert.equal(C.efficiency([{rows}]).cpc.value,4);
  assert.equal(1/C.efficiency([{rows}]).cpc.value,.25);
});
test('non-GTA weekly spend excludes first-import dates while preserving known costs',()=>{
  const ov={campaigns:[campaign('x-articles',[{code:'A1',paid:true,posted:true,cost:100,paidAt:'2026-11-24T12:00:00Z',postUrl:url(1)},{code:'A2',paid:true,posted:true,cost:250,postUrl:url(2)}])]};
  const r=app(ov).periodTotals('2026-11-23','2026-11-29');
  assert.equal(r.spend.value,100);assert.equal(r.spend.state,'partial');assert.equal(r.spend.unallocatedSpend,250);
  const missing=app({campaigns:[campaign('x-articles',[{code:'A3',paid:true,cost:50}])]}).periodTotals('2026-11-23','2026-11-29');
  assert.equal(missing.spend.value,0);assert.equal(missing.spend.unallocatedSpend,50);
});
test('views never fabricate zero gain on a day with no reading or assign multi-day gains to a single day',()=>{
  const d=C.dailySeries([{id:'old',at:'2026-11-23T12:00:00Z',views:100},{id:'old',at:'2026-11-26T12:00:00Z',views:400}],{now:Date.parse('2026-11-26T15:00:00Z')});
  assert.ok(d.gained.every(p=>p.value===null));
});
test('Discord periods before snapshots remain unknown and net growth can be negative',()=>{
  const a=app({campaigns:[]},{discord:{members:{history:[{date:'2026-11-25',memberCount:100},{date:'2026-11-26',memberCount:90}],latest:{date:'2026-11-26',memberCount:90}},clicks:{total:10,daysTotal:10,days:{'2026-11-26':10}}}});
  const d=a.discordStats('2026-11-23','2026-11-26','2026-11-16','2026-11-22');
  assert.equal(d.last.growth.value,null);assert.equal(d.last.members.value,null);assert.equal(d.last.clicks.value,null);assert.equal(d.all.growth.value,-10);
});
test('Viral QRTs is a view of the same placement, not another global cost or original-view total',()=>{
  const row={code:'M1',campaign:'GTAM',sourceTab:'Mandy',sourceRow:8,publisher:'P',paid:true,posted:true,cost:50,clicks:10,views:100,trackingUrl:'https://example.com/a',postUrl:url(1)};
  const ov={campaigns:[campaign('gta-mandy',[row],{postPublicationClicks:10,quotedOriginals:{rows:[{originalPostId:'99',originalUrl:url(99),handle:'original',views:1000000,qrts:[{postUrl:url(1)}]}]}})]};
  const a=app(ov);const html=a.pages['viral-qrts']({}).body;
  assert.doesNotMatch(html,/Viral Posts|1,000,000/,'the standalone original-view summary is intentionally removed');
  assert.match(html,/data-expand=/,'per-placement details remain available');
  assert.equal(a.xKpis([{raw:row,paid:true,type:'QRT',clicks:C.M.value(10)}]).views.value,100);
  assert.ok(!C.CAMPAIGNS.some(c=>c.key==='viral-qrts'));
});
test('publisher directory exposes only identities and merges duplicate platform handles',()=>{
  const b=new ExcelJS.Workbook();for(const name of ['X_ AI','X_ News']){const s=b.addWorksheet(name);s.getRow(5).values=['X · @SameUser',10000,50,null,null,null,'PRIVATE PAYMENT DETAILS'];}
  const rows=parseDirectory(b);assert.equal(rows.length,1);assert.deepEqual(Object.keys(rows[0]).sort(),['handle','key','platform','profileUrl']);assert.ok(!JSON.stringify(rows).includes('PRIVATE'));
});
test('OF Terms has one publisher results page; Accounts has history, filters and no graph',()=>{
  const a=app({campaigns:[campaign('of-terms',[])]});
  const of=a.pages['of-terms']({}).body,accounts=a.pages['all-accounts']({}).body;
  assert.match(of,/fv-subnav/);assert.match(of,/data-view="tracked"/);assert.match(of,/data-view="untracked"/);assert.doesNotMatch(accounts,/acc-chart/);
});

test('directory returns a safe dated snapshot even when storage and source are unavailable',async()=>{
  const handler=createDirectoryHandler({storeFactory:()=>{throw Error('private environment error')},fetcher:async()=>{throw Error('source offline')}});
  const response=await handler();assert.equal(response.status,200);const data=await response.json();assert.equal(data.ok,true);assert.equal(data.stale,true);assert.equal(data.accounts.length,342);assert.ok(data.checkedAt);assert.ok(!JSON.stringify(data).includes('private environment error'));
});

test('chart hover targets remain inside the plot and cannot cover sidebar navigation',()=>{
  const context=vm.createContext({window:{FanvueCore:C},URL,Intl,Date,Math,Number,String,Array,Object,Map,Set,JSON});
  vm.runInContext(readFileSync('public/fanvue-ui.js','utf8'),context);
  const plot={clientWidth:600,clientHeight:230,innerHTML:''};
  for(const n of [1,2,3,20]){
    const series=Array.from({length:n},(_,i)=>({week:'2026-11-'+String(i+1).padStart(2,'0'),label:String(i+1),value:i+1}));
    context.window.FanvueUI.drawChart({querySelector:()=>plot},{series,title:'Views'},'line');
    const targets=[...plot.innerHTML.matchAll(/class="fv-hit"[^>]*style="left:([0-9.-]+)px;width:([0-9.-]+)px/g)];
    assert.equal(targets.length,n);for(const hit of targets){assert.ok(Number(hit[1])>=0);assert.ok(Number(hit[1])+Number(hit[2])<=600);}
  }
});

test('history is a period bar chart, never a running total, and short real histories are retained',()=>{
  const context=vm.createContext({window:{FanvueCore:C},URL,Intl,Date,Math,Number,String,Array,Object,Map,Set,JSON});
  vm.runInContext(readFileSync('public/fanvue-ui.js','utf8'),context);const U=context.window.FanvueUI;
  const series=[5,3,9].map((value,i)=>({week:'2026-11-'+String(i*7+2).padStart(2,'0'),value,label:String(i)}));
  const html=U.chartPanel({id:'weekly',measures:[{key:'clicks',title:'Weekly Clicks',series}]},{});
  assert.match(html,/data-type="bar"/);assert.doesNotMatch(html,/fv-switch/);
  assert.deepEqual([...U.getMeasure('weekly','clicks').series].map(r=>r.value),[5,3,9]);
  assert.match(U.chartPanel({id:'short',measures:[{key:'gain',title:'Daily Views',period:'Day',series:series.slice(0,2)}]},{}),/data-type="bar"/);
  assert.equal(U.chartPanel({id:'empty',measures:[{key:'gain',title:'Daily Views',period:'Day',series:[]}]},{}),'');
  const daily=Array.from({length:5},(_,i)=>({week:'2026-11-'+(20+i),value:i,label:String(i)}));
  assert.match(U.chartPanel({id:'daily',measures:[{key:'gain',title:'Daily Views',period:'Day',series:daily}]},{}),/data-type="bar"/);
});
test('Dashboard uses one selected period and one click figure; the Viral view is not added again',()=>{
  const ov={campaigns:[campaign('gta-qrts',[],{postPublicationClicks:10}),campaign('gta-originals',[]),campaign('gta-instagram',[]),campaign('gta-mandy',[],{postPublicationClicks:5}),campaign('x-articles',[],{trackedClicks:50}),campaign('article-rts',[]),campaign('of-terms',[],{trackedClicks:20}),campaign('guru-rts',[],{paidReposts:[]})]};
  const a=app(ov),all=a.pages.home({view:'all-time'}).body;
  assert.equal((all.match(/aria-label="Key metrics"/g)||[]).length,1);assert.match(all,/>85</);
  assert.doesNotMatch(all,/fv-period-card|fv-click-breakdown|fv-coverage/);
  for(const p of ['all-time','this-week','last-week'])assert.match(all,new RegExp('data-period="'+p+'"'));
  const week=a.pages.home({view:'this-week'}).body;assert.match(week,/data-period="this-week" aria-pressed="true"/);
  const initial=a.pages.home({view:''}).body;
  assert.match(initial,/data-period="this-week" aria-pressed="false"/,'This Week is not selected by default');
  assert.match(initial,/data-period="last-week" aria-pressed="false"/);
  assert.match(initial,/data-period="all-time" aria-pressed="true"/);
  assert.deepEqual([...initial.matchAll(/data-period="(all-time|this-week|last-week)"/g)].map(m=>m[1]),['all-time','this-week','last-week']);
  assert.match(a.pages.home({view:'last-week'}).body,/data-period="last-week" aria-pressed="true"/);
  assert.match(all,/data-period="all-time" aria-pressed="true"/);
  assert.doesNotMatch(week,/fv-period-card/);
});
test('published headlines remain tied to the verified post identity',async()=>{
  const {parseXResponse,applyMetrics}=await import('../netlify/lib/metrics.mjs');
  const m=parseXResponse({tweet:{id:'123',views:10,likes:1,replies:0,retweets:0,article:{title:'Verified public headline'}}},'123','2026-11-26T12:00:00Z');
  assert.equal(m.articleTitle,'Verified public headline');
  assert.equal(applyMetrics([{code:'P1',postUrl:url(123)}],{metrics:{P1:m}})[0].articleTitle,'Verified public headline');
  assert.equal(applyMetrics([{code:'P1',postUrl:url(124)}],{metrics:{P1:m}})[0].articleTitle,undefined);
});

test('daily click bars report each day independently, including verified zero-event days',()=>{
  const series=C.dailyEventSeries([{date:'2026-11-22',clicks:1},{date:'2026-11-23',clicks:10},{date:'2026-11-24',clicks:64},{date:'2026-11-26',clicks:3}],{now:Date.parse('2026-11-26T15:00:00Z')});
  assert.deepEqual(series.map(r=>r.value),[1,10,64,0,3]);assert.equal(series[0].week,'2026-11-22');assert.equal(series.at(-1).incomplete,true);
});

test('Discord uses the latest dated count consistently without rewriting snapshots or mixing approximate sources',()=>{
  const members={history:[{date:'2026-11-23',memberCount:24168},{date:'2026-11-26',memberCount:24266}],latest:{date:'2026-11-26',memberCount:24288}};
  const readings=C.memberReadings(members);assert.equal(readings.at(-1).memberCount,24288);assert.equal(members.history.at(-1).memberCount,24266);
  const a=app({campaigns:[]},{now:'2026-11-26T15:00:00Z',discord:{members,clicks:{total:171,days:{'2026-11-26':10}}}});
  assert.equal(a.discordStats('2026-11-23','2026-11-26','2026-11-16','2026-11-22').all.growth.value,120);
  const html=a.pages.discord({}).body;assert.match(html,/\+120/);assert.match(html,/>24,288</);assert.doesNotMatch(html,/>24,266</);
  assert.equal(C.memberReadings({...members,source:'DISCORD_INVITE_APPROXIMATE'}).at(-1).memberCount,24266);
  assert.equal(C.memberReadings({...members,latest:{date:'2026-11-22',memberCount:99999}}).at(-1).memberCount,24266);
});

test('Viral QRTs keeps Clicks first and renders short verified daily click history as pink-compatible bars',()=>{
  const row={code:'M1',campaign:'GTAM',publisher:'Publisher',paid:true,posted:true,cost:50,clicks:74,trackingUrl:'https://example.com/m1',postUrl:'https://x.com/publisher/status/2125636187897610404'};
  const a=app({campaigns:[campaign('gta-mandy',[row],{postPublicationClicks:74})]},{gta:{mandy:{activity:[{code:'M1',date:'2026-11-25',clicks:10},{code:'M1',date:'2026-11-26',clicks:64}]}}});
  const html=a.pages['viral-qrts']({}).body;assert.match(html,/Daily Clicks/);assert.match(html,/data-type="bar"/);assert.ok(html.indexOf('Clicks')<html.indexOf('Views'));assert.match(html,/>74</);
});

test('publisher value badges use matched CPC and require a meaningful traffic sample',()=>{
 const a=app({campaigns:[]}),rows=[1,2,3,4].map(n=>({key:String(n),matchedClicks:20,cpc:C.M.value(n)}));
 const marked=a.markAccountValue([...rows,{key:'tiny',matchedClicks:1,cpc:C.M.value(.01)},{key:'missing',matchedClicks:500,cpc:C.M.na('No matched costs')}]);
 assert.deepEqual([...marked].filter(r=>r.bestValue).map(r=>r.key),['1']);assert.ok(!rows.some(r=>'bestValue' in r));
 assert.ok(!a.markAccountValue(rows.slice(0,3)).some(r=>r.bestValue));
});

test('seven UK dates retain gaps and suppress future values; historical weeks stay historical',()=>{
 const context=vm.createContext({window:{FanvueCore:C},URL,Intl,Date,Math,Number,String,Array,Object,Map,Set,JSON});
 vm.runInContext(readFileSync('public/fanvue-ui.js','utf8'),context);
 const U=context.window.FanvueUI,now=Date.parse('2026-11-26T12:00:00Z');
 const points=[{week:'2026-11-26',value:0},{week:'2026-11-23',value:8},{week:'2026-11-29',value:100}];
 const slots=U.weekSlots(points,now);
 assert.deepEqual(Array.from(slots,p=>p.week),['2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27','2026-11-28','2026-11-29']);
 assert.deepEqual(Array.from(slots,p=>p.value),[8,null,null,0,null,null,null]);
 assert.equal(U.weekSlots([],now,'2026-11-16')[6].week,'2026-11-22');
 const prior=C.addDays(C.weekStart(C.londonDay(Date.now())),-7),plot={clientWidth:305,clientHeight:130,innerHTML:''};
 U.drawChart({querySelector:()=>plot},{period:'Day',weekFrom:prior,series:[{week:prior,value:8},{week:C.addDays(prior,1),value:0}],title:'Clicks',unit:'Clicks'},'bar');
 assert.equal((plot.innerHTML.match(/data-bar=/g)||[]).length,1);
 assert.equal((plot.innerHTML.match(/class="fv-hit"/g)||[]).length,7);
 assert.doesNotMatch(plot.innerHTML,/fv-bar-value/);
 assert.match(plot.innerHTML,/dy="15"/);
});
test('campaign views reserve five traffic cards or four RT and Discord cards even without data',()=>{
 const A=app({campaigns:[]});let columns;
 for(const [key,view] of [['gta-vi','overview'],['gta-vi','tracked'],['gta-vi','untracked'],['viral-qrts','overview'],['x-articles','overview'],['x-articles','tracked'],['x-articles','untracked'],['of-terms','overview'],['guru-promotion','overview'],['discord','overview']]){
  const html=A.pages[key]({view}).body;
  assert.equal((html.match(/class="fv-metric"/g)||[]).length,key==='discord'?4:5,key+'/'+view);
  const k=html.indexOf('fv-strip'),g=html.indexOf('fv-chart-panel'),l=html.indexOf('fv-table-panel');assert.ok(k>=0&&k<g&&g<l,key+'/'+view);
  if(key!=='discord'){const col=html.match(/<colgroup>.*?<\/colgroup>/)?.[0];assert.ok(col);if(!columns)columns=col;assert.equal(col,columns,key+'/'+view);}
 }
 assert.doesNotMatch(A.pages['all-accounts']({}).body,/fv-account-tag|fv-value-badge|is-best-value/);
});

test('dashboard has five headline KPIs including CPC and Posts, a chart and Discord but no redundant campaign table',()=>{
 for(const view of ['this-week','last-week','all-time']){
  const html=app(null).pages.home({view}).body;
  const k=html.indexOf('fv-strip'),g=html.indexOf('fv-chart-panel'),d=html.indexOf('fv-home-discord');
  assert.ok(k>=0&&k<g&&g<d);
  assert.equal((html.slice(k,g).match(/class="fv-metric"/g)||[]).length,5);
  assert.match(html.slice(k,g),/>Spend</);assert.match(html.slice(k,g),/>CPC</);assert.doesNotMatch(html.slice(k,g),/>Est\. (?:Cost|CPC)</);assert.doesNotMatch(html.slice(k,g),/Live Posts/);
  assert.equal((html.slice(d).match(/class="fv-metric"/g)||[]).length,4);
  assert.match(html.slice(d),/aria-label="Discord metrics"/);
  assert.doesNotMatch(html,/home-comparison|class="fv-row"/);
 }
});
test('dashboard CPC excludes paid shared tracking from live matched cost',()=>{
 const day=C.londonDay(Date.now());
 const row=(code,cost,clicks)=>({code,publisher:code,paid:true,posted:true,paidAt:day,cost,clicks,trackingUrl:'https://example.com/'+code,postUrl:url(code==='A'?1:2)});
 const A=row('A',100,25),B=row('B',20,10),S={...row('S',1000,0),sharedTracking:true};
 const ov={campaigns:[campaign('x-articles',[A,S],{trackedClicks:25}),campaign('of-terms',[B],{trackedClicks:10})]};
 const a=app(ov,{dashboard:{activityReady:true,activity:[{code:'A',date:day,clicks:5}]},of:{ready:true,activity:[{code:'B',date:day,clicks:3}]}});
 const t=a.periodTotals(day,day);
 assert.equal(t.spend.value,1120);assert.equal(t.clicks.value,8);assert.equal(a.dashboardCpc({from:day,to:day}).value,120/8);
 assert.equal(a.dashboardCpc().value,120/35);
 assert.equal(C.reportedCpc(C.M.value(3050),C.M.value(428)).value,3050/428);
 assert.equal(C.reportedCpc(C.M.value(1405),C.M.value(312)).value,1405/312);
});
test('reported CPC preserves scope and coverage; unknown spend and zero clicks do not become zero CPC',()=>{
 const c=C.reportedCpc(C.M.partial(300,'Recorded allocation; some dates missing.'),C.M.value(100));
 assert.equal(c.value,3);assert.equal(c.state,'partial');assert.match(c.reason,/300.*100/);
 assert.equal(C.reportedCpc(C.M.value(300),C.M.value(0)).label,'No clicks');
 assert.equal(C.reportedCpc(C.M.na('Payment dates missing.'),C.M.value(30)).label,'Spend unavailable');
 assert.equal(C.reportedCpc(C.M.value(0),C.M.value(30)).value,0);
 assert.equal(C.reportedCpc(C.M.loading(),C.M.value(30)).state,'loading');
});
test('dashboard weekly clicks include scoped Short.io readings exactly once, not lifetime totals',()=>{
 const day=C.londonDay(Date.now());
 const post='https://x.com/test/status/'+String(BigInt(Date.now()-86400000-1288834974657)<<22n);
 const row={code:'G1',campaign:'GTAM',publisher:'Test',paid:true,posted:true,postUrl:post,trackingUrl:'https://example.com/g1',cost:20,clicks:999,paidAt:day};
 const ar={code:'A1',publisher:'Article',paid:true,posted:true,postUrl:url(1),trackingUrl:'https://example.com/a1',cost:20,clicks:888,paidAt:day};
 const of={code:'O1',publisher:'OF',paid:true,posted:true,postUrl:url(2),trackingUrl:'https://example.com/o1',cost:20,clicks:777,paidAt:day};
 const ov={campaigns:[campaign('gta-mandy',[row]),campaign('x-articles',[ar]),campaign('of-terms',[of])]};
 const a=app(ov,{gta:{mandy:{activity:[{code:'G1',date:day,clicks:7},{code:'G1',date:day,clicks:7}]}},dashboard:{activityReady:true,activity:[{code:'A1',date:day,clicks:3},{code:'UNRELATED',date:day,clicks:1000}]},of:{ready:true,activity:[{code:'O1',date:day,clicks:2}]}});
 assert.equal(a.periodTotals(day,day).clicks.value,12);
});

test('a changed payment amount retains its confirmed portion and assigns the undated remainder',()=>{
 const ov={campaigns:[campaign('gta-mandy',[{code:'GTAM-N',campaign:'GTAM',publisher:'Nekt_0',paid:true,cost:100,paidAt:'2026-11-25',datedPaidAmount:70}])]};
 const r=app(ov).periodTotals('2026-11-23','2026-11-29');assert.equal(r.spend.value,100);assert.equal(r.spend.state,'value');
});

test('old saved campaign data receives confirmed payment dates without losing all-time spend',()=>{
 const rows=[{code:'old-mandy',campaign:'GTAM',publisher:'kyronis_talks',paid:true,cost:180},{code:'old-aman',campaign:'GTAM',publisher:'aiwithaman',paid:true,cost:50},{code:'old-nekt',campaign:'GTAM',publisher:'Nekt_0',paid:true,cost:100},{code:'old-q',campaign:'GTAQ',publisher:'Quam',paid:true,cost:100},{code:'undated',campaign:'GTAQ',publisher:'other',paid:true,cost:300}];
 const raw={ok:true,campaigns:[campaign('gta-mandy',rows.slice(0,3)),campaign('gta-qrts',rows.slice(3))]};
 const migrated=applyPaymentDates(raw);assert.equal(raw.campaigns[0].rows[0].paidAt,undefined);
 assert.equal(migrated.campaigns[0].paidSpendKnown,330);
 assert.equal(app(raw).periodTotals('2026-11-23','2026-11-29').spend.value,655);
 assert.equal(app(raw).periodTotals('2026-11-16','2026-11-22').spend.value,75);
 assert.equal(app(raw).periodTotals('2026-11-16','2026-11-22').spend.state,'value');
 const missing=app({campaigns:[campaign('x-articles',[{code:'null-date',paid:true,cost:100,paidAt:null}])]}).periodTotals('2026-11-23','2026-11-29').spend;
 assert.equal(missing.value,0);assert.equal(missing.unallocatedSpend,100);
 assert.match(app(raw,{now:'2026-11-29T23:35:00Z'}).pages.home({view:'this-week'}).body,/\$655/);
});

test('GTA VI spend excludes all unpaid allocations, retaining genuine paid flags',()=>{
 const planned={code:'gta-plan',campaign:'GTAQ2',publisher:'arkavx',paid:false,planned:true,cost:150};
 const committed={code:'gta-book',campaign:'GTAQ',paid:false,cost:100,plannedAt:'2026-11-24'};
 const paid={code:'gta-paid',campaign:'GTAM',paid:true,cost:50,paidAt:'2026-11-25'};
 const nonGta={code:'non-gta',paid:false,planned:true,cost:900,plannedAt:'2026-11-24'};
 const ov={campaigns:[campaign('gta-qrts',[planned,committed],{plannedSpendKnown:150,committedUnpaidKnown:100}),campaign('gta-originals',[]),campaign('gta-mandy',[paid]),campaign('x-articles',[nonGta])]};
 const a=app(ov,{now:'2026-11-29T23:35:00Z'});
 assert.equal(a.periodTotals('2026-11-23','2026-11-29').spend.value,50);
 const s=C.campaignSummary(ov,'gta-vi');assert.equal(s.spend.value,50);assert.equal(s.allocatedSpend.value,50);assert.equal(s.paidSpend.value,50);
 assert.match(a.pages.home({view:'this-week'}).body,/\$50/);
 const converted={...planned,paid:true,planned:false,paidAt:'2026-11-25'};
 const next={campaigns:[campaign('gta-qrts',[converted,committed],{plannedSpendKnown:0,committedUnpaidKnown:100}),campaign('gta-originals',[]),campaign('gta-mandy',[paid]),campaign('x-articles',[nonGta])]};
 assert.equal(app(next).periodTotals('2026-11-23','2026-11-29').spend.value,200);
 assert.equal(C.campaignSummary(next,'gta-vi').spend.value,200);assert.equal(C.campaignSummary(next,'gta-vi').allocatedSpend.value,200);
 assert.equal(C.campaignSummary(next,'gta-vi').paidSpend.value,200);
});

test('every campaign KPI group has the same period controls; GTA VI period spend uses dated payments only',()=>{
 const now=C.londonDay(Date.now()),ws=C.weekStart(now),prior=C.addDays(ws,-7);
 const rows=[{code:'current',campaign:'GTAM',publisher:'Current',paid:true,paidAt:now,cost:50},{code:'last',campaign:'GTAM',publisher:'Last',paid:true,paidAt:prior,cost:120},{code:'plan',campaign:'GTAM',publisher:'Future',paid:false,planned:true,plannedAt:now,cost:70}];
 const ov={campaigns:[campaign('gta-mandy',rows,{plannedSpendKnown:70}),campaign('gta-qrts',[]),campaign('gta-originals',[]),campaign('x-articles',[]),campaign('article-rts',[]),campaign('of-terms',[]),campaign('guru-rts',[])]};
 const a=app(ov),pages=['gta-vi','viral-qrts','x-articles','of-terms','guru-promotion','discord'];
 for(const key of pages){const html=a.pages[key]({}).body;assert.deepEqual([...html.matchAll(/data-period="([^"]+)"/g)].map(m=>m[1]),['all-time','this-week','last-week'],key);assert.match(html,/data-period="all-time" aria-pressed="true"/);}
 for(const key of ['gta-vi','viral-qrts']){for(const [period,amount] of [['this-week',50],['last-week',120],['all-time',170]]){const html=a.pages[key]({period}).body;assert.match(html,new RegExp('data-period="'+period+'" aria-pressed="true"'));const strip=html.split('aria-label="Key metrics"')[1]?.split('</section>')[0]||html;assert.ok(strip.includes(C.money(amount)),key+' '+period+' '+amount);}}
});

test('Discord period scope is visible and both pages use identical verified member snapshots',()=>{
 const today=C.londonDay(Date.now()),ws=C.weekStart(today),last=C.addDays(ws,-1),prior=C.addDays(ws,-7);
 const members={history:[{date:prior,memberCount:100},{date:last,memberCount:110},{date:today,memberCount:125}],latest:{date:today,memberCount:125}};
 const x=app({campaigns:[]},{discord:{members,clicks:{total:40,last7Days:25,daysTotal:40,days:{[last]:15,[today]:25}}}});
 const d=x.discordStats(ws,today,prior,last);assert.equal(d.week.growth.value,15);assert.equal(d.week.startingMembers.value,110);assert.equal(d.last.members.value,110);assert.equal(d.all.growth.value,today.slice(0,7)===prior.slice(0,7)?25:today.slice(0,7)===last.slice(0,7)?15:last===C.addDays(today.slice(0,7)+'-01',-1)?15:null);
 for(const [view,label,growth] of [['this-week','This Week',15],['last-week','Last Week',10],['all-time','All Time',d.all.growth.value]]){const html=x.pages.home({view}).body;assert.match(html,new RegExp('fv-discord-scope" title="[^"]*">'+label+'</span>'));assert.doesNotMatch(html,/class="fv-discord-scope"[^>]*><div/);assert.ok(html.includes('href="#discord/'+view+'"'));assert.ok(html.includes(view==='all-time'?'Monthly Growth':'Weekly Growth'));const page=x.pages.discord({period:view}).body;assert.ok(page.includes(view==='all-time'?'Monthly Growth':'Weekly Growth'));assert.ok(page.includes('Daily Growth'));assert.doesNotMatch(page,/fv-period-date|fv-discord-periods/);assert.match(page,/data-period="this-week"[^>]*>This Week<\/button>/);assert.doesNotMatch(page,/7d Course Clicks/);if(growth!==null)assert.ok(page.includes('+'+growth));}
 const noWeek=app({campaigns:[]},{discord:{members:{history:[{date:C.addDays(prior,-1),memberCount:80}],latest:{date:C.addDays(prior,-1),memberCount:80}}}}).discordStats(ws,today,prior,last);assert.equal(noWeek.last.members.value,null);assert.equal(noWeek.week.growth.value,null);
});

test('an allocation is not spend until paid; payment date controls unclassified rows',()=>{const r={campaign:'GTAQ2',publisher:'arkavx',code:'p',cost:155,paid:false,planned:true,plannedAt:'2026-11-24'};const paid={...r,paid:true,planned:false,paidAt:'2026-12-02'};assert.equal(C.financeEntry(r),null);const entry=C.financeEntry(paid);assert.equal(C.financeSpend([entry,entry]).value,155);assert.equal(C.financeSpend([entry],{from:'2026-11-23',to:'2026-11-29'}).value,0);assert.equal(C.financeSpend([entry],{from:'2026-11-30',to:'2026-12-06'}).value,155);assert.equal(C.financeEntry({...r,campaign:'OTHER'}),null);assert.equal(C.weekStart(C.londonDay('2026-07-05T23:00:00Z')),'2026-07-06');assert.equal(C.weekStart(C.londonDay('2026-07-05T22:59:59Z')),'2026-06-29');});

test('daily clicks reconcile stale adapter with fresh overview by link and day, without duplicates',()=>{
 const date='2026-11-27',post='https://x.com/publisher/status/'+String((BigInt(Date.parse(date+'T10:00:00Z')-1288834974657)<<22n)+1n),link='https://createmyai.app/test';
 const r={code:'new-code',campaign:'GTAM',publisher:'Publisher',paid:true,posted:true,postUrl:post,trackingUrl:link,cost:35,clicks:16,paidAt:date};
 const old={code:'old-code',trackingUrl:link,date,clicks:4,end:date+'T12:00:00.000Z',at:date+'T12:01:00.000Z'};
 const fresh={...old,clicks:16,end:date+'T23:59:59.999Z',at:'2026-11-28T00:03:00.000Z'};
 const ov={campaigns:[campaign('gta-mandy',[r],{clickHistory:[fresh],clickHistoryReady:true,clickHistoryCheckedAt:fresh.at})]};
 const a=app(ov,{gta:{mandy:{activity:[old,fresh]}}});
 const series=a.dashboardClickSources()[0][1];assert.equal(series.find(p=>p.week===date).value,16);assert.equal(a.periodTotals(date,date).clicks.value,16);
});
test('dated event history chooses newest snapshot rather than adding both or synthesising future zero days',()=>{
 const date='2026-11-27',r={code:'A01-P01',paid:true,posted:true,cost:50,clicks:8,postUrl:url(1),trackingUrl:'https://example.com/article'};
 const ov={campaigns:[campaign('x-articles',[r],{trackedClicks:8,clickHistoryReady:true,clickHistoryCheckedAt:'2026-11-28T01:00:00Z',clickHistory:[{code:r.code,date,clicks:8}]})]};
 const a=app(ov,{dashboard:{activityReady:true,checkedAt:'2026-11-27T12:00:00Z',activity:[{code:r.code,date,clicks:2}]}});
 assert.equal(a.dashboardClickSources()[1][1].find(p=>p.week===date).value,8);
});

test('article RT originals contribute genuine promoted views once across published RTs and campaigns',()=>{
 const direct={code:'article',postUrl:url(101),posted:true,paid:true,views:120,metricAt:'2026-11-27T12:00:00Z'};
 const rt=(id,views,posted=true)=>({postUrl:url(id),sourcePostUrl:url(id),posted,paid:true,sourceViews:true,sourceOriginalViews:views,views,metricAt:'2026-11-27T13:00:00Z'});
 const rtRows=[rt(101,150),rt(102,500),rt(102,500),rt(103,900,false)];
 const ov={campaigns:[campaign('x-articles',[direct]),campaign('article-rts',rtRows),campaign('guru-rts',[{postUrl:url(102),posted:true,views:500}])]};
 assert.equal(C.campaignSummary(ov,'x-articles').views.value,650);
 assert.equal(C.homeTotals(ov,C.CAMPAIGNS.map(c=>C.campaignSummary(ov,c.key))).views.value,650);
});
test('period view totals include verified gains within a week without assigning old lifetime views to a day',()=>{
 const rows=[{id:'A',at:'2026-11-23T12:00:00Z',views:100},{id:'A',at:'2026-11-27T12:00:00Z',views:450},{id:'B',at:'2026-11-20T12:00:00Z',views:900},{id:'B',at:'2026-11-27T12:00:00Z',views:1900},{id:'C',at:'2026-11-27T12:00:00Z',views:250}];
 const result=C.periodViewMetric(rows,'2026-11-23','2026-11-29',{born:id=>id==='C'?Date.parse('2026-11-24T12:00:00Z'):null});
 assert.equal(result.value,600);assert.equal(result.state,'partial');
 assert.equal(C.dailySeries(rows,{now:Date.parse('2026-11-27T15:00:00Z')}).gained.find(p=>p.week==='2026-11-27').value,null);
});

test('weekly live posts count actual paid publications, not the originals linked by repost bookings',()=>{
 const id=String((BigInt(Date.parse('2026-11-27T12:00:00Z')-1288834974657)<<22n)+1n);
 const original=String((BigInt(Date.parse('2026-11-27T13:00:00Z')-1288834974657)<<22n)+1n);
 const ov={campaigns:[campaign('x-articles',[{code:'paid-own',posted:true,paid:true,postUrl:url(id),cost:100}]),campaign('article-rts',[{id:'paid-rt',posted:true,paid:true,postUrl:url(original),sourcePostUrl:url(original),sourceViews:true,sourceOriginalViews:800,cost:30}])]};
 const m=app(ov).periodTotals('2026-11-23','2026-11-29');
 assert.equal(m.posts.value,1);assert.equal(C.campaignSummary(ov,'x-articles').views.value,800);
});

test('Discord daily growth compares consecutive UK dates and stays unknown across missing days',()=>{
 const history=[{date:'2026-11-21',memberCount:100},{date:'2026-11-22',memberCount:110},{date:'2026-11-24',memberCount:140},{date:'2026-11-25',memberCount:135,source:'DISCORD_INVITE_APPROXIMATE'}];
 const a=app({campaigns:[]},{discord:{members:{history,latest:{date:'2026-11-25',memberCount:133,source:'DISCORD_BOT_LIVE'}},clicks:{total:10,days:{'2026-11-25':10}}}});
 const d=a.discordStats('2026-11-23','2026-11-25','2026-11-16','2026-11-22');
 assert.equal(d.week.dailyGrowth.value,-7);assert.equal(d.last.dailyGrowth.value,10);assert.equal(d.all.dailyGrowth.value,-7);assert.equal(d.week.growth.value,23);
 const missing=app({campaigns:[]},{discord:{members:{history:history.slice(0,3),latest:{date:'2026-11-24',memberCount:140}}}}).discordStats('2026-11-23','2026-11-24','2026-11-16','2026-11-22');
 assert.equal(missing.week.dailyGrowth.value,null);assert.equal(missing.week.growth.value,30);
});

test('reporting labels identify weekly vs lifetime course clicks and preserve an empty weekly history panel',()=>{
 const a=app({campaigns:[]});
 for(const period of ['this-week','last-week','all-time']){
  const label=period==='all-time'?'Total Course Clicks':'Weekly Course Clicks';
  const home=a.pages.home({view:period}).body,discord=a.pages.discord({period}).body;
  for(const name of ['Daily Clicks','7-Day Clicks','30-Day Clicks'])assert.ok(home.includes('>'+name+'<'));
  assert.doesNotMatch(home,/>Total Course Clicks</);assert.ok(discord.includes('>'+label+'<'));assert.ok(discord.includes('>Weekly History<'));assert.ok(discord.includes('fv-table-panel'));
 }
 for(const key of ['gta-vi','x-articles','viral-qrts','of-terms','guru-promotion','louis-experiments']){const html=a.pages[key]({}).body;assert.doesNotMatch(html,/All-Time Listings|is-placement-list/,key);assert.match(html,/aria-label="Conversions"/,key);assert.ok(html.includes('fv-chart-scope'),key);}
});

test('known campaign launch after a reporting window gives zero exposure, not fabricated CPC',()=>{
 const now=Date.now(),today=C.londonDay(now),ws=C.weekStart(today),id=String((BigInt(Date.parse(today+'T00:00:00Z')-1288834974657)<<22n));
 const row={code:'GTAM-NEW',campaign:'GTAM',publisher:'New',paid:true,posted:true,cost:100,paidAt:today,postUrl:'https://x.com/test/status/'+id,trackingUrl:'https://example.com/new',clicks:50};
 const a=app({campaigns:[campaign('gta-mandy',[row])]});const html=a.pages['viral-qrts']({period:'last-week'}).body;
 assert.doesNotMatch(html,/>No clicks</);assert.ok((html.match(/class="fv-num"[^>]*>0</g)||[]).length>=2);assert.match(html,/class="fv-num"[^>]*>\$0\.00</);
});

test('all derived ratios share the visible numerator and denominator and propagate source coverage',()=>{
 const spend=C.M.partial(400,'Some payment dates missing'),clicks=C.M.value(100),views=C.M.value(20000),rts=C.M.value(8);
 assert.equal(C.reportedCpc(spend,clicks).value,4);
 assert.equal(C.reportedCpm(spend,views).value,20);
 assert.equal(C.reportedCostPerRt(spend,rts).value,50);
 assert.equal(C.reportedClicksPerDollar(clicks,spend).value,.25);
 assert.equal(C.reportedClicksPerPost(clicks,C.M.value(4)).value,25);
 for(const m of [C.reportedCpc(spend,clicks),C.reportedCpm(spend,views),C.reportedCostPerRt(spend,rts),C.reportedClicksPerDollar(clicks,spend)])assert.equal(m.state,'partial');
 assert.equal(C.reportedClicksPerDollar(C.M.value(0),C.M.value(20)).value,0);
 assert.equal(C.reportedClicksPerDollar(clicks,C.M.value(0)).value,null);
 assert.equal(C.reportedCostPerRt(spend,C.M.value(0)).value,null);
 assert.equal(C.reportedCpm(spend,C.M.na('Unavailable')).value,null);
 assert.equal(C.reportedCpc(spend,{state:'stale',value:100,reason:'Saved'}).state,'stale');
});
test('publisher and campaign aggregates exclude cross-campaign and ambiguous tracking consistently',()=>{
 const a=app({campaigns:[]});
 const rows=[
  {raw:{code:'A',publisher:'Example',campaign:'GTAM',paid:true,posted:true,trackingUrl:'https://example.com/a',postUrl:url(1),cost:100,views:1000},type:'QRT',platform:'X',account:'Example',parent:'GTA VI',live:true,price:100,clicks:C.M.value(25),views:C.M.value(1000),link:url(1)},
  {raw:{code:'B',publisher:'Example',campaign:'GTAM',paid:true,posted:true,trackingUrl:'https://example.com/b',postUrl:url(2),cost:50,views:500,crossCampaignTracking:true},type:'QRT',platform:'X',account:'Example',parent:'GTA VI',live:true,price:50,clicks:C.M.value(900),views:C.M.value(500),link:url(2)}
 ];
 const k=a.xKpis(rows),p=a.accountRows(rows)[0];
 assert.equal(k.clicks.value,25);assert.equal(k.clicks.state,'partial');assert.equal(k.cpc.value,4);
 assert.equal(p.clicks.value,25);assert.equal(p.clicks.state,'partial');assert.equal(p.spend.value,150);assert.equal(p.cpc.value,4);assert.equal(p.perDollar.value,25/150);assert.equal(p.cpm.value,100);
});

test('assumed weeks persist across refreshes and rollover, with confirmed dates taking precedence',async()=>{
 const a={code:'A',paid:true,cost:100},b={code:'B',paid:true,cost:80,paidAt:'2026-11-16',datedPaidAmount:50},c={code:'C',paid:true,cost:20};
 const ov=rows=>({ok:true,campaigns:[campaign('x-articles',rows)]});
 let saved=null,etag=0;
 const store={async getWithMetadata(){return saved?{data:saved,etag:String(etag)}:null;},async setJSON(k,v,opts){if(opts.onlyIfNew&&saved||opts.onlyIfMatch&&opts.onlyIfMatch!==String(etag))return {modified:false};saved=structuredClone(v);etag++;return {modified:true};}};
 const first=await persistReportingDates(store,ov([a,b]),{legacy:ov([a,b]),now:Date.parse('2026-11-28T20:00:00Z')});
 const second=await persistReportingDates(store,ov([a,b,c]),{now:Date.parse('2026-12-01T10:00:00Z')});
 const entries=second.campaigns[0].rows.map(r=>C.financeEntry(r));
 assert.equal(first.campaigns[0].rows[0].reportingAssumedDay,'2026-11-28');
 assert.equal(second.campaigns[0].rows[0].paidAt,undefined);
 assert.equal(second.campaigns[0].rows[0].reportingAssumedDay,'2026-11-28');
 assert.equal(second.campaigns[0].rows[2].reportingAssumedDay,'2026-12-01');
 assert.equal(C.financeSpend(entries,{from:'2026-11-16',to:'2026-11-22'}).value,50);
 assert.equal(C.financeSpend(entries,{from:'2026-11-23',to:'2026-11-29'}).value,0);
 assert.equal(C.financeSpend(entries,{from:'2026-11-30',to:'2026-12-06'}).value,0);
 assert.equal(C.financeSpend(entries).value,200);
 await persistReportingDates(store,ov([c]),{now:Date.parse('2026-12-02T10:00:00Z')});
 const restored=await persistReportingDates(store,ov([a,c]),{now:Date.parse('2026-12-03T10:00:00Z')});
 assert.equal(restored.campaigns[0].rows[0].reportingAssumedDay,'2026-11-28');
 const corrected=await persistReportingDates(store,ov([{...a,paidAt:'2026-11-10'},c]),{now:Date.parse('2026-12-04T10:00:00Z')});
 assert.equal(C.financeEntry(corrected.campaigns[0].rows[0]).day,'2026-11-10');
 assert.equal(C.financeSpend(corrected.campaigns[0].rows.map(r=>C.financeEntry(r)),{from:'2026-11-23',to:'2026-11-29'}).value,0);
});

test('historical placements replace blanket current-week assumptions using their own date evidence',()=>{
 const xurl=day=>url(String((BigInt(Date.parse(day+'T12:00:00Z'))-1288834974657n)<<22n));
 const old={code:'old',paid:true,posted:true,cost:300,postUrl:xurl('2026-11-18')};
 const booked={code:'booked',paid:true,cost:150,posted:false,bookedAt:'2026-11-12'};
 const current={code:'current',paid:true,posted:true,cost:70,postUrl:xurl('2026-11-26')};
 const unknown={code:'unknown',paid:true,cost:25};
 const rt={id:'ARTICLERT-12',publisher:'Publisher',paid:true,posted:true,cost:40,sourcePostUrl:xurl('2026-11-19')};
 const ov={campaigns:[campaign('x-articles',[old,booked,current,unknown]),campaign('article-rts',[rt])]};
 const legacy=assignReportingDates(ov,{},'2026-11-28');
 const raw={...ov,campaigns:ov.campaigns.map(c=>({...c,rows:c.rows.map(r=>({...r,reportingAssumedDay:'2026-11-28'}))}))};
 const migrated=assignReportingDates(raw,{},'2026-11-28');
 const [a,b,c,d]=migrated.data.campaigns[0].rows;
 assert.equal(a.reportingAssumedDay,'2026-11-18');assert.equal(a.paidAt,undefined);
 assert.equal(b.reportingAssumedDay,'2026-11-12');assert.equal(c.reportingAssumedDay,'2026-11-26');assert.equal(d.reportingAssumedDay,'2026-11-28');
 assert.match(migrated.data.campaigns[1].rows[0].reportingDateBasis,/RT estimate/);
 const entries=migrated.data.campaigns.flatMap(c=>c.rows.map(r=>C.financeEntry(r)));
 assert.equal(C.financeSpend(entries,{from:'2026-11-16',to:'2026-11-22'}).value,300);
 assert.equal(C.financeSpend(entries,{from:'2026-11-23',to:'2026-11-29'}).value,70);
 assert.equal(C.financeSpend(entries).value,585);
 const next=assignReportingDates(ov,migrated.ledger,'2026-12-02');
 assert.equal(next.data.campaigns[0].rows[0].reportingAssumedDay,'2026-11-18');
 assert.equal(next.data.campaigns[0].rows[3].reportingAssumedDay,'2026-11-28');
 assert.equal(next.data.reportingDatePolicyVersion,2);
 const corrected=assignReportingDates({campaigns:[campaign('x-articles',[{...old,paidAt:'2026-11-20'}])]},next.ledger,'2026-12-02');
 assert.equal(corrected.data.campaigns[0].rows[0].reportingAssumedDay,undefined);
 assert.equal(C.financeEntry(corrected.data.campaigns[0].rows[0]).day,'2026-11-20');
});
test('post breakdown reconciles measured view gains from older posts and counts newly published posts once',()=>{
 const id=d=>String((BigInt(Date.parse(d+'T12:00:00Z'))-1288834974657n)<<22n);
 const old=id('2026-10-27'),fresh=id('2026-11-24');
 const records=[{platform:'X',type:'Article',account:'Old',raw:{posted:true,paid:true,postUrl:url(old)}},{platform:'X',type:'RT',account:'Reposter',raw:{posted:true,paid:true,sourcePostUrl:url(old)}},{platform:'X',type:'QRT',account:'New',raw:{posted:true,paid:true,postUrl:url(fresh)}}];
 const h=[{id:old,at:'2026-11-22T22:00:00Z',views:10000},{id:old,at:'2026-11-28T12:00:00Z',views:10100},{id:fresh,at:'2026-11-28T12:00:00Z',views:1500}];
 const r=app({campaigns:[]}).postReport(records,h,{from:'2026-11-23',to:'2026-11-28'});
 assert.equal(r.published,1);assert.equal(r.rows.length,2);assert.equal(r.measured,2);assert.equal(r.total,1600);assert.equal(r.rows.find(x=>x.id===old).account,'Old');assert.equal(r.series.find(x=>x.week==='2026-11-24').value,1);
 assert.equal(r.total,C.periodViewMetric(h,'2026-11-23','2026-11-28',{born:key=>Number((BigInt(key)>>22n)+1288834974657n)}).value);
});
test('headline post count shares weekly view scope without standalone explanatory text',()=>{
 const id=d=>String((BigInt(Date.parse(d+'T12:00:00Z'))-1288834974657n)<<22n);
 const today=C.londonDay(Date.now()),w=C.weekStart(today),old=C.addDays(w,-14),pid=id(old);
 const row={code:'ARTICLE-OLD',publisher:'Old',paid:true,posted:true,cost:100,postUrl:url(pid),trackingUrl:'https://example.com/old'};
 const a=app({campaigns:[campaign('x-articles',[row],{history:[{id:pid,at:C.addDays(w,-1)+'T22:00:00Z',views:1000},{id:pid,at:today+'T12:00:00Z',views:1010}]})]});
 const page=a.pages['x-articles']({view:'overview',period:'this-week'}).body;
 assert.match(page,/>Paid Posts</);assert.match(page,/>Views</);assert.match(page,/data-posts-chart="xa-chart"/);assert.doesNotMatch(page,/fv-kpi-context|Views came from existing posts|assigned to this reporting week using available dates/);
 assert.equal(a.periodTotals(w,today).posts.value,0);
 assert.match(a.pages['x-articles']({view:'overview',period:'all-time'}).body,/>Paid Posts</);
});

test('weekly CPC uses full recorded period costs, not fractional lifetime click allocation',()=>{
 const groups=[{periodClicks:20,cost:C.M.value(50)},{periodClicks:10,cost:C.M.value(200)}];
 const a=C.matchedPeriodCost(groups,C.M.value(30));assert.equal(a.cost.value,250);assert.equal(a.cpc.value,250/30);assert.equal(a.matched,30);
 const b=C.matchedPeriodCost([{periodClicks:10,cost:C.M.value(50)},{periodClicks:10,cost:C.M.value(0)}],C.M.value(20));assert.equal(b.cost.value,50);assert.equal(b.cpc.value,5);assert.equal(b.matched,10);assert.equal(b.cost.state,'partial');
 const old=C.matchedPeriodCost([{periodClicks:5,cost:C.M.value(0)}],C.M.value(5));assert.equal(old.cost.value,null);assert.equal(old.cpc.value,null);
 const zero=C.matchedPeriodCost([{periodClicks:0,cost:C.M.value(50)}],C.M.value(0));assert.equal(zero.cost.value,50);assert.equal(zero.cpc.value,null);
 const mixed=C.matchedPeriodCost([{periodClicks:0,cost:C.M.value(50)},{periodClicks:10,cost:C.M.value(100)}],C.M.value(10));assert.equal(mixed.cost.value,150);assert.equal(mixed.cpc.value,15);
});

test('recorded spend is exact and never fabricated from clicks; CPC retains two decimals',()=>{
 assert.equal(C.moneyShort(100),'$100.00');assert.equal(C.moneyShort(133.85),'$133.85');assert.equal(C.money(4.5),'$4.50');
 const day=C.londonDay(Date.now()),prior=C.addDays(C.weekStart(day),-1),code='old-paid';
 const row={code,publisher:'Old',paid:true,posted:true,paidAt:prior,cost:100,postUrl:url(1),trackingUrl:'https://example.com/old',clicks:13};
 const a=app({campaigns:[campaign('x-articles',[row],{trackedClicks:13})]},{dashboard:{activityReady:true,activity:[{code,date:day,clicks:3}]}});
 assert.equal(a.periodTotals(day,day).spend.value,0);
 assert.equal(a.periodTotals(day,day).clicks.value,0);
  assert.equal(a.dashboardCpc({from:day,to:day}).value,null);
 const page=a.pages['x-articles']({period:'this-week'}).body;
 assert.match(page,/>Spend</);assert.match(page,/>\$0\.00</);assert.doesNotMatch(page,/\$23\.08|Est\. Cost|Est\. CPC/);
});


test('unmatched paid CPC displays $0.00 without changing the recorded spend or ratio data',()=>{
 const context=vm.createContext({window:{FanvueCore:C},URL,Intl,Date,Math,Number,String,Array,Object,Map,Set,JSON});
 vm.runInContext(readFileSync('public/fanvue-ui.js','utf8'),context);const U=context.window.FanvueUI;
 const missing=C.matchedPeriodCost([],C.M.value(19)).cpc;
 assert.equal(missing.value,null);
 const html=U.strip([{label:'CPC',icon:'cursor',metric:missing,format:'money'}]);
 assert.match(html,/<span class="fv-num"[^>]*>\$0\.00<\/span>/);
 assert.doesNotMatch(html,/>No paid match</);
 assert.match(U.value(missing,'money'),/>\$0\.00</);
 const zeroClicks=C.matchedPeriodCost([{periodClicks:0,cost:C.M.value(50)}],C.M.value(0)).cpc;
 assert.match(U.value(zeroClicks,'money'),/>\$0\.00</);
 assert.doesNotMatch(U.value(C.M.na('No verified period clicks.'),'money'),/>\$0\.00</);
});


test('OF Terms owner-confirmed historical payment stays in all time but never becomes current-week spend',()=>{
 const row={code:'OF5',publisher:'EyeingAI',paid:true,posted:false,cost:200,reportingAssumedDay:'2026-11-28',reportingDateBasis:'First observed reporting week'};
 const ov={campaigns:[campaign('of-terms',[row],{paidSpendKnown:200})],reportingDatePolicyVersion:2};
 const corrected=applyPaymentDates(ov).campaigns[0].rows[0];
 assert.equal(corrected.reportingPaidBefore,'2026-11-23');assert.equal(corrected.paidAt,undefined);
 const entries=[C.financeEntry(corrected)];assert.equal(C.financeSpend(entries).value,200);
 const week=C.financeSpend(entries,{from:'2026-11-23',to:'2026-11-29'});assert.equal(week.value,0);assert.equal(week.state,'value');
 assert.equal(app(ov).periodTotals('2026-11-23','2026-11-29').spend.value,0);
 const posted={...corrected,posted:true,postedAt:'2026-12-01'};
 const after=assignReportingDates({campaigns:[campaign('of-terms',[posted])]}, {},'2026-12-02').data.campaigns[0].rows[0];
 assert.equal(C.financeSpend([C.financeEntry(after)],{from:'2026-11-30',to:'2026-12-06'}).value,0);
});
test('observed non-GTA paid transitions count only within a verified reporting week, GTA allocation unchanged',()=>{
 const row={code:'new',publisher:'New',paid:false,cost:150};
 const ov=r=>({campaigns:[campaign('x-articles',[r])]});
 const first=assignReportingDates(ov(row),{},'2026-11-23');
 const next=assignReportingDates(ov({...row,paid:true}),first.ledger,'2026-11-25');
 const entry=C.financeEntry(next.data.campaigns[0].rows[0]);assert.equal(entry.assumedDay,'2026-11-25');
 assert.equal(C.financeSpend([entry],{from:'2026-11-23',to:'2026-11-29'}).value,150);
 const late=assignReportingDates(ov({...row,paid:true}),first.ledger,'2026-11-30');
 assert.equal(C.financeSpend([C.financeEntry(late.data.campaigns[0].rows[0])],{from:'2026-11-30',to:'2026-12-06'}).value,0);
 const gta={code:'GTA',campaign:'GTAQ',publisher:'GTA',paid:true,cost:150,reportingAssumedDay:'2026-11-28',reportingDateBasis:'First observed reporting week'};
 assert.equal(C.financeSpend([C.financeEntry(gta)],{from:'2026-11-23',to:'2026-11-29'}).value,150);
});


test('CPC reconciles when all paid placements are live and attributable',()=>{
 const day=C.londonDay(Date.now()),last=C.addDays(C.weekStart(day),-1);
 const row=(code,cost,clicks,paidAt)=>({code,publisher:code,paid:true,posted:true,paidAt,cost,clicks,trackingUrl:'https://example.com/'+code,postUrl:url(code==='A'?1:2)});
 const A=row('A',4573.85,429,day),B=row('B',2140,312,last);
 const ov={campaigns:[campaign('x-articles',[A,B],{trackedClicks:741})]};
 const a=app(ov,{dashboard:{activityReady:true,activity:[{code:'A',date:day,clicks:429},{code:'B',date:last,clicks:312}]}});
 const check=html=>{
  const section=html.split('aria-label="Key metrics"')[1]?.split('</section>')[0]||'';
  const numbers={};
  for(const card of section.split('class="fv-metric"').slice(1)){
   const label=card.match(/class="fv-metric-label"[^>]*>.*?<span>([^<]+)<\/span>/s)?.[1];
   const val=card.match(/class="fv-num"[^>]*>([^<]+)</)?.[1];
   if(label&&val)numbers[label]=Number(val.replace(/[$,]/g,''));
  }
  assert.ok(Number.isFinite(numbers.Spend)&&Number.isFinite(numbers.Clicks)&&Number.isFinite(numbers.CPC),JSON.stringify(numbers));
  assert.equal(numbers.CPC,Number(C.money(numbers.Clicks>0?numbers.Spend/numbers.Clicks:0).replace(/[$,]/g,'')));
  assert.doesNotMatch(section,/class="fv-metric-value"[^>]*>[^<]*matched spend/);
  return numbers;
 };
 for(const key of ['home','x-articles','gta-vi','viral-qrts','of-terms'])for(const period of ['this-week','last-week','all-time']){
   const n=check(a.pages[key]({period,view:key==='home'?period:'overview'}).body);
   if(key==='home'||key==='x-articles'){
     if(period==='this-week'){assert.equal(n.Spend,4573.85);assert.equal(n.Clicks,429);assert.equal(n.CPC,10.66);}
     if(period==='last-week'){assert.equal(n.Spend,2140);assert.equal(n.Clicks,312);assert.equal(n.CPC,6.86);}
   }
 }
});


test('all reporting periods keep the KPI cards free of explanatory paragraphs',()=>{
 const day=C.londonDay(Date.now());
 const row={code:'GTA-TEST',campaign:'GTAQ',publisher:'Test',paid:true,cost:100,reportingAssumedDay:day,reportingDateBasis:'First observed reporting week'};
 const a=app({reportingDatePolicyVersion:2,campaigns:[campaign('gta-qrts',[row]),campaign('gta-originals',[]),campaign('gta-mandy',[]),campaign('x-articles',[]),campaign('article-rts',[]),campaign('of-terms',[]),campaign('guru-rts',[])]});
 for(const period of ['this-week','last-week','all-time'])for(const key of ['home','gta-vi','viral-qrts','x-articles','of-terms','guru-promotion','discord']){
  const html=a.pages[key]({period,view:key==='home'?period:'overview'}).body;
  assert.doesNotMatch(html,/fv-kpi-context|assigned to this reporting week using available dates|Views came from existing posts|Figures show the selected records/,key+' '+period);
 }
 assert.match(a.pages['gta-vi']({period:'this-week'}).body,/assigned to an assumed reporting week/);
});


test('X Articles does not show the redundant all-time spend footer',()=>{
 const a=app({campaigns:[campaign('x-articles',[]),campaign('article-rts',[])]});
 for(const period of ['this-week','last-week','all-time']){
  const html=a.pages['x-articles']({view:'overview',period}).body;
  assert.doesNotMatch(html,/All-Time Article Spend|All-Time RT Spend|fv-cost-split/);
  assert.match(html,/>Spend</);
 }
});


test('owner-confirmed seven source tabs control spend in every reporting scope without changing actual payment flags or dates',()=>{
 const make=(code,campaign,sourceGid,sourceTab,cost,paid=true,extra={})=>({code,campaign,sourceGid,sourceTab,sourceRow:8,publisher:code,cost,paid,posted:false,...extra});
 const t17=make('M','GTAM',1700251126,'X Accounts 16 (Mandy QRTs)',1350,true,{trackingUrl:'https://example.com/mandy',paidAt:'2026-11-16'});
 const t16=make('Q2','GTAQ2',697482283,'X Accounts 17 (GTA VI QRTs V2)',1700,false,{planned:true,plannedAt:'2026-11-24'});
 const t15=make('Q','GTAQ',1636113127,'X Accounts 15 (GTA VI QRTs)',1840,true,{paidAt:'2026-11-16',datedPaidAmount:1800});
 const committed=make('Q-unpaid','GTAQ',1636113127,'X Accounts 15 (GTA VI QRTs)',100,false,{sourceRow:35});
 const t14=make('G2','GTA2',1074485134,'X Accounts 14 (GTA VI V2)',1730,true,{paidAt:'2026-11-28'});
 const ig=make('IG','GTAIG',1589347864,'IG Accounts 3 (GTA VI)',1140,true,{reportingAssumedDay:'2026-11-28'});
 const of=make('OF','OF',undefined,'X Accounts 13 (OF Terms)',1650,true,{reportingAssumedDay:'2026-11-28'});
 const unpaidOF=make('OF-NOT-PAID','OF',undefined,'X Accounts 13 (OF Terms)',999,false,{sourceRow:9});
 const x12=make('G1','GTA1',274433746,'X Accounts 12 (GTA)',50,true,{paidAt:'2026-11-02'});
 const ov={reportingDatePolicyVersion:2,campaigns:[campaign('gta-qrts',[t15,t16,committed]),campaign('gta-originals',[t14,x12]),campaign('gta-mandy',[t17]),campaign('gta-instagram',[ig]),campaign('of-terms',[of,unpaidOF]),campaign('x-articles',[]),campaign('article-rts',[]),campaign('guru-rts',[])]};
 const first=assignReportingDates(ov,{},'2026-11-29');
 const scopes=[{from:'2026-11-23',to:'2026-11-29'},{from:'2026-11-16',to:'2026-11-22'},{from:'2026-11-30',to:'2026-12-06'}];
 for(const data of [first.data,applyPaymentDates(ov),assignReportingDates(ov,first.ledger,'2026-12-01').data]){
  const entries=data.campaigns.flatMap(c=>c.rows.map(r=>C.financeEntry(r,C.isGtaSource(c))));
  assert.deepEqual(scopes.map(p=>C.financeSpend(entries,p).value),[3190,4570,0]);
  assert.equal(C.financeSpend(entries).value,7760);
  const a=app(data);assert.deepEqual(scopes.map(p=>a.periodTotals(p.from,p.to).spend.value),[3190,4570,0]);
  const gta=data.campaigns.filter(C.isGtaSource).flatMap(c=>c.rows.map(r=>C.financeEntry(r,true)));
  assert.deepEqual(scopes.map(p=>C.financeSpend(gta,p).value),[3190,2920,0]);
  const mandy=data.campaigns.find(c=>c.id==='gta-mandy').rows.map(r=>C.financeEntry(r,true));
  assert.equal(C.financeSpend(mandy,scopes[0]).value,1350);
  const ofEntries=data.campaigns.find(c=>c.id==='of-terms').rows.map(r=>C.financeEntry(r,false));
  assert.deepEqual(scopes.map(p=>C.financeSpend(ofEntries,p).value),[0,1650,0]);
  const q=data.campaigns.find(c=>c.id==='gta-qrts').rows[0];
  assert.equal(q.paidAt,'2026-11-16');assert.equal(q.datedPaidAmount,1800);
  assert.equal(C.financeSpend([C.financeEntry(q),C.financeEntry(q)],scopes[0]).value,1840);
  assert.equal(data.campaigns.find(c=>c.id==='gta-qrts').rows[1].paid,false);
 }
 const other=applyPaymentDates({campaigns:[campaign('article-rts',[{sourceTab:'X Accounts 11 (Article RTs)',paid:true,cost:30,paidAt:'2026-11-20'}])]}).campaigns[0].rows[0];
 assert.equal(other.reportingWeekStart,undefined);
 assert.equal(C.financeSpend([C.financeEntry(other)],scopes[1]).value,0);assert.equal(C.financeSpend([C.financeEntry(other)]).value,30);
});


test('confirmed zero article spend applies to the two weeks without losing history or affecting Guru',()=>{
 const current={code:'legacy-article',paid:true,cost:250,paidAt:'2026-11-25'};
 const earlier={code:'earlier-article',paid:true,cost:100,paidAt:'2026-11-10'};
 const future={code:'new-article',paid:true,cost:70,paidAt:'2026-12-02'};
 const rt={id:'sheet-rt',sourceTab:'X Accounts 11 (Article RTs)',sourceRow:8,paid:true,cost:40,reportingAssumedDay:'2026-11-19',reportingDateBasis:'Recorded booking or allocation date'};
 const guru={...rt,id:'guru-rt',sourceRow:9,paidAt:'2026-11-19',cost:90};
 const ov={reportingDatePolicyVersion:2,campaigns:[campaign('x-articles',[current,earlier,future],{source:'ARTICLE_TRACKER'}),campaign('article-rts',[rt]),campaign('guru-rts',[],{paidReposts:[guru]}),campaign('gta-qrts',[]),campaign('gta-originals',[]),campaign('gta-mandy',[]),campaign('of-terms',[])]};
 const scopes=[{from:'2026-11-16',to:'2026-11-22'},{from:'2026-11-23',to:'2026-11-29'},{from:'2026-11-30',to:'2026-12-06'}];
 for(const data of [applyPaymentDates(ov),assignReportingDates(ov,{},'2026-11-29').data,assignReportingDates(ov,{},'2026-12-05').data]){
  const entries=data.campaigns.filter(c=>['x-articles','article-rts'].includes(c.id)).flatMap(c=>c.rows.map(r=>C.financeEntry(r)));
  assert.deepEqual(scopes.map(p=>C.financeSpend(entries,p).value),[0,0,70]);
  assert.equal(C.financeSpend(entries).value,460);
  assert.equal(C.financeSpend(entries,{from:'2026-11-09',to:'2026-11-29'}).value,100);
  assert.equal(C.financeSpend(data.campaigns.find(c=>c.id==='guru-rts').paidReposts.map(r=>C.financeEntry(r)),scopes[0]).value,0);assert.equal(C.financeSpend(data.campaigns.find(c=>c.id==='guru-rts').paidReposts.map(r=>C.financeEntry(r)),scopes[1]).value,90);
  const a=app(data);
  assert.deepEqual(scopes.map(p=>a.periodTotals(p.from,p.to).spend.value),[0,90,70]);
  assert.equal(data.campaigns[0].rows[0].paidAt,'2026-11-25');
 }
});
test('GTA VI and Viral QRTs exclude unpaid allocations and count a paid Mandy placement once',()=>{
 const day=C.londonDay(Date.now()),ws=C.weekStart(day);
 const mandy={code:'mandy-planned',campaign:'GTAM',publisher:'Mandy',trackingUrl:'https://example.com/mandyplan',cost:1350,paid:false,planned:true,plannedAt:day};
 const lucia={code:'lucia-planned',campaign:'GTAQ',publisher:'Lucia',cost:3640,paid:false,planned:true,plannedAt:day};
 const ig={code:'ig-planned',campaign:'GTAIG',publisher:'IG',cost:1140,paid:false,planned:true,plannedAt:C.addDays(ws,-7)};
 const paid={code:'mandy-paid',campaign:'GTAM',publisher:'Paid',trackingUrl:'https://example.com/paid',cost:660,paid:true,paidAt:day};
 const ov={campaigns:[campaign('gta-qrts',[lucia]),campaign('gta-originals',[]),campaign('gta-mandy',[mandy,paid]),campaign('gta-instagram',[ig]),campaign('x-articles',[]),campaign('article-rts',[]),campaign('of-terms',[]),campaign('guru-rts',[])]};
 const a=app(ov);assert.equal(a.periodTotals(ws,day).spend.value,660);
 for(const page of ['gta-vi','viral-qrts']){const html=a.pages[page]({period:'this-week'}).body;const strip=html.split('aria-label="Key metrics"')[1]?.split('</section>')[0]||html;assert.ok(strip.includes(C.money(660)),page);}
 assert.equal(C.campaignSummary(ov,'gta-vi').spend.value,660);
});
test('X Accounts 12 legacy payments are assigned to 16–22 November, including unpublished paid rows',()=>{
 const row={code:'GTA1-undated',campaign:'GTA1',sourceGid:274433746,sourceTab:'X Accounts 12 (GTA)',sourceRow:12,paid:true,posted:false,cost:134,reportingAssumedDay:'2026-11-28',reportingUndatedHistorical:true};
 const ov={campaigns:[campaign('gta-originals',[row])]};
 const a=assignReportingDates(ov,{},'2026-11-30').data.campaigns[0].rows[0];
 assert.equal(a.reportingWeekStart,'2026-11-16');assert.equal(a.reportingUndatedHistorical,undefined);
 assert.equal(C.financeSpend([C.financeEntry(a)]).value,134);
 assert.equal(C.financeSpend([C.financeEntry(a)],{from:'2026-11-16',to:'2026-11-22'}).value,134);
 assert.equal(C.financeSpend([C.financeEntry(a)],{from:'2026-11-23',to:'2026-11-29'}).value,0);
 assert.equal(C.financeSpend([C.financeEntry(a)],{from:'2026-11-30',to:'2026-12-06'}).value,0);
});


test('Guru headline KPIs count paid RT placements rather than original publications',()=>{
 const day=C.londonDay(Date.now()),ws=C.weekStart(day),prior=C.addDays(ws,-2);
 const makeId=d=>String((BigInt(Date.parse(d+'T00:00:00Z')-1288834974657)<<22n)+1n);
 const old=makeId(prior),fresh=makeId(ws);
 const originals=[{id:old,postUrl:url(old),publisher:'Old original',posted:true,views:200,metricAt:day+'T00:00:00Z'},{id:fresh,postUrl:url(fresh),publisher:'New original',posted:true,views:50,metricAt:day+'T00:00:00Z'}];
 const rt=(id,n)=>({id:'rt-'+n,publisher:'Promoter '+n,sourcePostUrl:url(id),paid:true,posted:true,cost:25,paidAt:day});
 const bookings=[rt(old,1),rt(old,2),rt(fresh,3)];
 const g=campaign('guru-rts',originals,{paidReposts:bookings,paidSpendKnown:75,paidCount:3,history:[{id:old,at:prior+'T00:00:00Z',views:100},{id:old,at:day+'T00:00:00Z',views:200},{id:fresh,at:day+'T00:00:00Z',views:50}]});
 const a=app({campaigns:[g]});
 const labels=html=>[...html.split('aria-label="Key metrics"')[1].split('</section>')[0].matchAll(/class="fv-metric-label"[^>]*>.*?<span>([^<]+)<\/span>/g)].map(x=>x[1]);
 for(const period of ['this-week','last-week','all-time']){
  const html=a.pages['guru-promotion']({period}).body;
  const strip=html.split('aria-label="Key metrics"')[1].split('</section>')[0];
  assert.deepEqual(labels(html),['Likes','Views',period==='this-week'?'Live Spend':'Spend','Engagement Rate',period==='this-week'?'Live RTs':'Paid RTs']);
  assert.match(strip,/>(?:Live|Paid) RTs</);
  assert.match(strip,/data-posts-chart="guru-chart"/);
  assert.ok(strip.includes(period==='last-week'?'$0.00':'$75.00'));
 }
 const report=a.postReport(bookings.map(raw=>({raw,platform:'X',type:'RT'})),g.history,{from:ws,to:day},{includeGuru:true,originalOnly:true});
 assert.equal(report.published,1);
 assert.equal(report.rows.length,2);
 assert.equal(a.postReport([],g.history,{from:'2006-03-21',to:day},{includeGuru:true,originalOnly:true,allTime:true}).published,2);
});


test('Guru RT batch uses the owner-confirmed fixed reporting week but preserves actual payments and later dated bookings',()=>{
 const sourceTab='X Accounts 11 (Article RTs)';
 const rows=[{id:'g1',sourceTab,sourceRow:8,paid:true,cost:90,paidAt:'2026-11-20'},{id:'g2',sourceTab,sourceRow:9,paid:true,cost:45},{id:'g3',sourceTab,sourceRow:10,paid:true,cost:25,paidAt:'2026-12-02'},{id:'g4',sourceTab,sourceRow:11,paid:false,cost:80}];
 const ov={campaigns:[campaign('guru-rts',[],{paidReposts:rows,paidSpendKnown:160})]};
 const scopes=[{from:'2026-11-16',to:'2026-11-22'},{from:'2026-11-23',to:'2026-11-29'},{from:'2026-11-30',to:'2026-12-06'}];
 const first=assignReportingDates(ov,{},'2026-11-29');
 for(const data of [first.data,applyPaymentDates(ov),assignReportingDates(ov,first.ledger,'2026-12-05').data]){
  const r=data.campaigns[0].paidReposts,entries=r.map(x=>C.financeEntry(x));
  assert.deepEqual(scopes.map(p=>C.financeSpend(entries,p).value),[0,135,25]);
  assert.equal(C.financeSpend(entries).value,160);assert.equal(r[0].paidAt,'2026-11-20');
  const a=app(data);assert.deepEqual(scopes.map(p=>a.periodTotals(p.from,p.to).spend.value),[0,135,25]);
 }
});
test('Guru likes and engagement rate use the same original-post reporting windows and deduplicate readings',()=>{
 const s=(id,day,views,likes,reposts,replies)=>({id,at:day+'T12:00:00Z',views,likes,reposts,replies});
 const rows=[s('a','2026-11-22',1000,20,5,2),s('a','2026-11-29',1500,30,8,4),s('a','2026-11-29',1500,30,8,4),s('b','2026-11-25',200,10,2,1),s('c','2026-11-28',500,50,2,3)];
 const born=id=>id==='b'?Date.parse('2026-11-25T00:00:00Z'):Date.parse('2026-10-29T00:00:00Z');
 const week=C.originalEngagementMetrics(rows,{from:'2026-11-23',to:'2026-11-29'},{born});
 assert.equal(week.likes.value,20);assert.equal(week.engagementRate.value,100*28/700);assert.equal(week.engagementRate.state,'partial');
 const all=C.originalEngagementMetrics(rows,null,{born});
 assert.equal(all.likes.value,90);assert.equal(all.engagementRate.value,100*(90+12+8)/2200);
 const missing=C.originalEngagementMetrics([s('c','2026-11-28',500,50,2,3)],{from:'2026-11-23',to:'2026-11-29'},{born});
 assert.equal(missing.likes.value,null);assert.equal(missing.engagementRate.value,null);
 const ctx=vm.createContext({window:{FanvueCore:C},URL,Intl,Date,Math,Number,String,Array,Object,Map,Set,JSON});vm.runInContext(readFileSync('public/fanvue-ui.js','utf8'),ctx);
 assert.match(ctx.window.FanvueUI.strip([{label:'Engagement Rate',icon:'trend',metric:C.M.value(1.25),format:'percent'}]),/>1\.25%</);
});


test('corrected weeks include IG3 in 16–22 Nov and every Guru sheet RT, with Mandy counted once on Dashboard',()=>{
 const t=(id,campaign,sourceTab,cost,paid=true)=>({id,code:id,campaign,sourceTab,sourceRow:8,cost,paid,posted:false});
 const gta=[campaign('gta-qrts',[t('q15','GTAQ','X Accounts 15 (GTA VI QRTs)',1940,false),t('q16','GTAQ2','X Accounts 17 (GTA VI QRTs V2)',1700,false)]),campaign('gta-mandy',[t('m17','GTAM','X Accounts 16 (Mandy QRTs)',1350)]),campaign('gta-originals',[t('x14','GTA2','X Accounts 14 (GTA VI V2)',1730)]),campaign('gta-instagram',[t('ig3','GTAIG','IG Accounts 3 (GTA VI)',1140)])];
 const rt=[{id:'ARTICLERT-8',sourceTab:'X Accounts 11 (Article RTs)',sourceRow:8,paid:true,cost:900,paidAt:'2026-11-19'},{id:'ARTICLERT-9',sourceTab:'X Accounts 11 (Article RTs)',sourceRow:9,paid:true,cost:405,sourcePostUrl:''}];
 const data={campaigns:[...gta,campaign('of-terms',[t('of13','OF','X Accounts 13 (OF Terms)',1650)]),campaign('guru-rts',[],{paidReposts:rt,paidSpendKnown:1305,paidCount:2}),campaign('x-articles',[]),campaign('article-rts',[])]};
 const a=app(data);assert.equal(a.periodTotals('2026-11-23','2026-11-29').spend.value,2655);assert.equal(a.periodTotals('2026-11-16','2026-11-22').spend.value,4520);
 assert.equal(C.campaignSummary(data,'gta-vi').spend.value,4220);
});


test('assigned source-tab weeks move actual published posts as well as spend, without changing their publication days or counting unpaid plans or RT purchases',()=>{
 const makeId=(day,n)=>String((BigInt(Date.parse(day+'T12:00:00Z')-1288834974657)<<22n)+BigInt(n));
 const make=(n,day,sourceTab,campaignId,posted=true,paid=true)=>({code:'p-'+n,campaign:campaignId,sourceTab,sourceRow:n+8,publisher:'Publisher '+n,cost:50,paid,posted,postUrl:url(makeId(day,n))});
 const q15=Array.from({length:24},(_,n)=>make(n,'2026-11-20','X Accounts 15 (GTA VI QRTs)','GTAQ'));
 const mandy=Array.from({length:27},(_,n)=>make(n+24,'2026-11-27','X Accounts 16 (Mandy QRTs)','GTAM'));
 const q14=Array.from({length:17},(_,n)=>make(n+51,'2026-11-14','X Accounts 14 (GTA VI V2)','GTA2'));
 const of=Array.from({length:7},(_,n)=>make(n+68,'2026-11-10','X Accounts 13 (OF Terms)','OF'));
 const planned=make(80,'2026-11-25','X Accounts 17 (GTA VI QRTs V2)','GTAQ2',false,false);
 const ov={campaigns:[campaign('gta-qrts',[...q15,planned]),campaign('gta-mandy',mandy),campaign('gta-originals',q14),campaign('gta-instagram',[]),campaign('of-terms',of),campaign('x-articles',[]),campaign('article-rts',[]),campaign('guru-rts',[],{paidReposts:[{id:'rt',sourceTab:'X Accounts 11 (Article RTs)',sourceRow:8,paid:true,posted:true,cost:50,sourcePostUrl:url(makeId('2026-11-02',99))}]})]};
 const a=app(ov);
 const week={from:'2026-11-23',to:'2026-11-29'},last={from:'2026-11-16',to:'2026-11-22'};
 assert.equal(a.periodTotals(week.from,week.to).posts.value,52);
 assert.equal(a.periodTotals(last.from,last.to).posts.value,24);
 const records=[...q15,...mandy,...q14,planned].map(raw=>({raw,platform:'X',type:'QRT',account:raw.publisher}));
 const now=a.postReport(records,[],week),old=a.postReport(records,[],last);
 assert.equal(now.published,51);assert.equal(old.published,17);
 assert.equal(now.series.reduce((n,p)=>n+p.value,0),51);
 assert.equal(old.series.reduce((n,p)=>n+p.value,0),17);
 assert.equal(now.series.find(p=>p.week==='assigned').value,24);
 assert.equal(now.rows.find(r=>r.id===makeId('2026-11-20',0)).published,'2026-11-20');
 assert.equal(now.rows.find(r=>r.id===makeId('2026-11-20',0)).reportingWeek,'2026-11-23');
 assert.equal(a.postReport(records,[],{from:'2006-03-21',to:'2026-11-29'},{allTime:true}).published,68);
 const missed={...q15[0],code:'missing-post-link',sourceRow:99,postUrl:''};
 const m=a.postReport([{raw:missed,platform:'X',type:'QRT',account:'Verified sheet row'}],[],week);
 assert.equal(m.published,1);assert.equal(m.rows[0].published,'');assert.equal(m.rows[0].url,'');
});


test('Guru shows actual original-post likes and engagement rate at the selected cutoff even when weekly counters have no positive gains',()=>{
 const day=C.londonDay(Date.now()),ws=C.weekStart(day),prior=C.addDays(ws,-1),old=C.addDays(ws,-14);
 const id=String((BigInt(Date.parse(old+'T12:00:00Z')-1288834974657)<<22n)+1n);
 const rows=[{id,at:prior+'T12:00:00Z',views:1000,likes:32,reposts:12,replies:3},{id,at:day+'T12:00:00Z',views:1005,likes:32,reposts:12,replies:3}];
 const period={from:ws,to:day};
 const gains=C.originalEngagementMetrics(rows,period);
 assert.equal(gains.likes.value,0);
 const totals=C.originalEngagementMetrics(rows,period,{snapshot:true});
 assert.equal(totals.likes.value,32);assert.equal(totals.engagementRate.value,100*47/1005);
 const last=C.originalEngagementMetrics(rows,{from:C.addDays(ws,-7),to:prior},{snapshot:true});
 assert.equal(last.likes.value,32);assert.equal(last.engagementRate.value,4.7);
 assert.match(totals.engagementRate.reason,/1,005 total original-post views/);
 const rt={id:'r1',sourcePostUrl:url(id),paid:true,posted:true,cost:50,paidAt:day};
 const g=campaign('guru-rts',[{...rows[1],metricAt:rows[1].at,history:rows,postUrl:url(id),posted:true,publisher:'Original'}],{paidReposts:[rt],paidSpendKnown:50,paidCount:1});
 const a=app({campaigns:[g]});
 const strip=a.pages['guru-promotion']({period:'this-week'}).body.split('aria-label="Key metrics"')[1].split('</section>')[0];
 assert.match(strip,/>32<\/span>/);assert.match(strip,/>4\.68%</);
 const lastStrip=a.pages['guru-promotion']({period:'last-week'}).body.split('aria-label="Key metrics"')[1].split('</section>')[0];
 assert.match(lastStrip,/>4\.70%</);
 const future=C.originalEngagementMetrics([{id,at:C.addDays(day,1)+'T12:00:00Z',views:1,likes:1,reposts:1,replies:1}],period,{snapshot:true});
 assert.equal(future.likes.value,null);
});


test('Guru paid RT quantity is counted in fifth card, Dashboard, charts and Accounts, not original publications or unchecked unpaid rows',()=>{
 const sourceTab='X Accounts 11 (Article RTs)',period={from:'2026-11-23',to:'2026-11-29'},last={from:'2026-11-16',to:'2026-11-22'};
 const rt=(n,paid,posted,qty=1)=>({id:'ARTICLERT-'+n,sourceTab,sourceRow:n,publisher:'Same account',paid,posted,cost:25,purchasedPosts:qty,sourcePostUrl:url('2114682794160824473')});
 const rows=[rt(8,true,false),rt(9,true,true,2),rt(10,false,false,4)];
 const a=app({campaigns:[campaign('guru-rts',[],{paidReposts:rows,paidSpendKnown:50,paidCount:2})]});
 assert.equal(a.periodTotals(period.from,period.to).posts.value,3);
 assert.equal(a.periodTotals(last.from,last.to).posts.value,0);
 const data=applyPaymentDates({campaigns:[campaign('guru-rts',[],{paidReposts:rows})]});
 const records=data.campaigns[0].paidReposts.map(raw=>({raw,type:'RT',platform:'X',parent:'Guru RTs',account:raw.publisher,live:raw.posted,clicks:C.M.na('No tracked clicks')}));
 const report=a.postReport([...records,records[0]],[],period,{guruRtOnly:true});
 assert.equal(report.published,3);assert.equal(report.rows.length,2);assert.equal(report.series.reduce((n,p)=>n+p.value,0),3);
 assert.ok(report.rows.every(r=>!('posted' in r)&&r.published===''));
 assert.equal(a.publicationAge?.(records[1])??null,null);
 assert.equal(a.postReport(records,[],last,{guruRtOnly:true}).published,0);
 assert.equal(a.accountRows(records)[0].posts,3);
});


test('view history includes every linked post, rejects ambiguous code-only counters and never replicates a booking total',()=>{
 const a='2122351628162641990',b='2122666821631508763',c='2123830969291710624';
 const rows=[{posted:true,postUrl:url(a),postUrls:[url(a),url(b)],postViews:{},views:9999,code:'multi',metricAt:'2026-11-29T12:00:00Z'},
 {posted:true,postUrl:url(c),postViews:{},views:50,metricAt:'2026-11-29T12:00:00Z',code:'one'}];
 assert.deepEqual(C.postViewEntries(rows[0]),[[a,null],[b,null]]);
 assert.deepEqual(C.postViewEntries(rows[1]),[[c,50]]);
 const h=C.collectViewHistory(rows,[{code:'multi',at:'2026-11-23T12:00:00Z',views:9999},{id:a,at:'2026-11-23T12:00:00Z',views:100},{id:a,at:'2026-11-29T12:00:00Z',views:400}]);
 assert.equal(h.filter(r=>r.id===a).length,2);
 assert.deepEqual(h.find(r=>r.id===b),{id:b,at:null,views:null});
 const m=C.periodViewMetric(h,'2026-11-23','2026-11-29',{born:C.xPublicationTime,details:true});
 assert.equal(m.value,300);assert.equal(m.posts,3);assert.equal(m.measured,1);assert.equal(m.unmeasured,2);assert.equal(m.missing,3);
 assert.equal(C.viewsOf([campaign('gta-qrts',rows)]).value,50);
 const audit=C.campaignViewAudit({ok:true,campaigns:[campaign('gta-qrts',rows,{history:h})]},{through:'2026-11-29'});
 assert.equal(audit.results.dashboard[1].value,300);
 assert.equal(audit.results['gta-vi'][1].value,300);
});


test('daily charts reconcile verified weekly views without inventing dates, including counter corrections',()=>{
 const period={from:'2026-11-23',to:'2026-11-29'};
 const series=[{week:'2026-11-23',value:100},{week:'2026-11-24',value:30},{week:'2026-11-25',value:null}];
 const positive=C.reconcileDailyViews(series,C.M.value(200),period);
 assert.equal(positive.dailyMeasuredViews,130);assert.equal(positive.difference,70);
 assert.equal(positive.series.at(-1).week,'assigned');assert.equal(positive.series.at(-1).label,'Undated');
 assert.equal(positive.series.reduce((n,p)=>n+(p.value??0),0),200);
 const negative=C.reconcileDailyViews(series,C.M.value(120),period);
 assert.equal(negative.difference,-10);assert.equal(negative.series.at(-1).label,'Adjustment');
 assert.equal(negative.series.reduce((n,p)=>n+(p.value??0),0),120);
 const absent=C.reconcileDailyViews(series,C.M.na('No verified weekly views'),period);
 assert.equal(absent.difference,null);assert.equal(absent.reconciledViews,null);
 const h=[{id:'old',at:'2026-11-29T12:00:00Z',views:50}];
 const prev=C.periodViewMetric(h,'2026-11-16','2026-11-22',{born:()=>Date.parse('2026-10-26T12:00:00Z')});
 assert.equal(prev.value,null);assert.equal(prev.posts,1);assert.equal(prev.unmeasured,1);
});


test('GTA refresh advances views when an RT is removed, preserves suspicious zero views and records deleted posts separately',async()=>{
 const ids=['2123856593695527254','2123852469696635164','2115927144836776030'];
 const at='2026-11-26T14:01:20.441Z';
 let state={metrics:{[ids[0]]:{views:5860,likes:94,reposts:1,replies:10,at},[ids[1]]:{views:9557,likes:87,reposts:1,replies:0,at}},history:[]};
 const storage={get:async()=>state,setJSON:async(k,v)=>{state=v;}};
 const readSource=async()=>({rows:ids.map(id=>({posted:true,postUrl:url(id)}))});
 const readReport=async()=>({sourceStale:false,shortIo:{errors:0},originals:{shortIo:{errors:0}}});
 const fetcher=async link=>{
  const id=link.split('/').at(-1);
  if(id===ids[2])return {ok:false,status:404,headers:{get:()=>null}};
  return {ok:true,json:async()=>({tweet:{id,views:id===ids[0]?5905:0,likes:id===ids[0]?90:0,replies:id===ids[0]?10:0,retweets:0}})};
 };
 const r=await refreshGtaMetrics({manual:true,storage,readSource,readReport,fetcher});
 assert.equal(r.updated,1);assert.equal(r.total,3);
 assert.equal(state.metrics[ids[0]].views,5905);assert.equal(state.metrics[ids[0]].reposts,0);assert.equal(state.metrics[ids[0]].error,'');
 assert.equal(state.metrics[ids[1]].views,9557);assert.equal(state.metrics[ids[1]].errorCategory,'suspect_regression');
 assert.equal(state.metrics[ids[2]].errorCategory,'not_found');assert.equal(state.history.length,1);
});


test('individual view observations never inherit a newer sibling post timestamp; conflicting duplicate samples are excluded',()=>{
 const a='2122351628162641990',b='2122666821631508763';
 const row={posted:true,postUrl:url(a),postUrls:[url(a),url(b)],postViews:{[a]:100,[b]:600},metricAt:'2026-11-29T15:00:00Z',postMetricAt:{[a]:'2026-11-22T15:00:00Z',[b]:'2026-11-29T15:00:00Z'}};
 const h=C.collectViewHistory([row],[]);
 assert.equal(h.find(x=>x.id===a).at,row.postMetricAt[a]);
 assert.equal(h.find(x=>x.id===b).at,row.postMetricAt[b]);
 const older={...row};delete older.postMetricAt;
 assert.ok(C.collectViewHistory([older],[]).every(x=>x.at===null&&x.views===null));
 const conflicting=C.collectViewHistory([{posted:true,postUrl:url(a)}],[{id:a,at:'2026-11-22T15:00:00Z',views:100},{id:a,at:'2026-11-22T15:00:00Z',views:101}]);
 assert.deepEqual(conflicting,[{id:a,at:null,views:null}]);
 const single={posted:true,postUrl:url(a),code:'stable'};
 const coded=C.collectViewHistory([single],[{id:'stable',code:'stable',at:'2026-11-22T15:00:00Z',views:50},{postId:b,code:'stable',at:'2026-11-23T15:00:00Z',views:999}]);
 assert.equal(coded.length,1);assert.equal(coded[0].views,50);
});

test('daily observations preserve UK midnight, exact post identity and newest readings',()=>{
 const a='2122351628162641990',b='2122666821631508763';
 const rows=[{postId:a,code:'A',at:'2026-07-01T22:40:00Z',views:10},{postId:a,code:'A',at:'2026-07-01T22:50:00Z',views:20},{postId:b,code:'A',at:'2026-07-01T22:50:00Z',views:50},{postId:a,code:'A',at:'2026-07-01T23:10:00Z',views:30}];
 const days=latestMetricPostDays(rows);assert.equal(days.length,3);assert.equal(days.filter(x=>x.postId===a).map(x=>x.views).join(','),'20,30');assert.equal(days.at(-1).date,'2026-07-02');
 const buckets=mergeGtaViewHistory(rows.slice(0,2).map(x=>({...x,id:x.postId})),rows.slice(2).map(x=>({...x,id:x.postId})));
 assert.equal(buckets.length,3);assert.equal(buckets.filter(x=>x.id===a).map(x=>x.views).join(','),'20,30');
});

test('detailed audit uses same per-post observations as UI, with exact baseline and final times',()=>{
 const id='2122351628162641990',r={posted:true,postUrl:url(id),publisher:'Example',views:200,metricAt:'2026-11-29T14:00:00Z'};
 const ov={ok:true,viewHistoryVersion:2,campaigns:[campaign('gta-qrts',[r],{history:[{id,at:'2026-11-22T22:30:00Z',views:100}]})]};
 const audit=C.campaignViewAudit(ov,{through:'2026-11-29',detail:true});
 const m=audit.results.dashboard[1];
 assert.equal(m.value,100);assert.equal(m.postsMeasured[0].baselineAt,'2026-11-22T22:30:00.000Z');assert.equal(m.postsMeasured[0].lastAt,'2026-11-29T14:00:00.000Z');
 assert.equal(m.postsMeasured.reduce((sum,p)=>sum+p.gain,0),m.value);
 const a=app(ov,{gta:{history:[{id,at:'2026-11-29T15:00:00Z',views:999999}]}});
 assert.equal(a.periodTotals('2026-11-23','2026-11-29').views.value,100);
});


// Global historical reporting: saved snapshots take precedence and never
// inherit a later counter or provider refresh.
test('history archives preserve one latest verified UK-day snapshot, reject stale and older writes',async()=>{
 const {saveDailyReport,readDailyReport}=await import('../netlify/lib/reporting-history.mjs');
 const data=new Map(),storage={async get(k){return data.get(k)?.data||null;},async getWithMetadata(k){return data.get(k)||null;},async setJSON(k,v,o){const p=data.get(k);if(o.onlyIfNew&&p||o.onlyIfMatch&&o.onlyIfMatch!==p?.etag)return {modified:false};data.set(k,{data:v,etag:String((Number(p?.etag)||0)+1)});return {modified:true};}};
 const date='2026-11-29',first={ok:true,checkedAt:date+'T12:00:00Z',campaigns:[],sourceHealth:{}},last={...first,checkedAt:date+'T23:35:00Z'};
 const now=Date.parse('2026-11-30T12:00:00Z');
 assert.equal(await saveDailyReport('overview',first,{store:storage,now}),true);
 assert.equal(await saveDailyReport('overview',last,{store:storage,now,force:true}),true);
 await saveDailyReport('overview',first,{store:storage,now,force:true});
 assert.equal(await saveDailyReport('overview',{...last,stale:true},{store:storage,now}),false);
 assert.equal((await readDailyReport('overview',date,storage)).checkedAt,last.checkedAt);
 assert.equal(await readDailyReport('overview','2026-11-28',storage),null);
});
test('historical reconstruction uses dated history, never later lifetime totals or future paid allocations',async()=>{
 const {reconstructOverview,readReportingHistory}=await import('../netlify/lib/reporting-history.mjs');
 const id='2122351628162641990',row={code:'A',paid:true,posted:true,cost:100,reportingWeekStart:'2026-11-23',postUrl:url(id),views:999,clicks:99,metricAt:'2026-11-30T12:00:00Z'};
 const ov={ok:true,checkedAt:'2026-11-30T12:00:00Z',campaigns:[campaign('x-articles',[row,{...row,code:'future',cost:500,reportingWeekStart:'2026-11-30'}],{history:[{id,at:'2026-11-22T12:00:00Z',views:100},{id,at:'2026-11-29T23:00:00Z',views:200},{id,at:'2026-11-30T12:00:00Z',views:999}],clickHistory:[{code:'A',date:'2026-11-29',clicks:7},{code:'A',date:'2026-11-30',clicks:92}],clickHistoryReady:true})]};
 const past=reconstructOverview(ov,'2026-11-29'),c=past.campaigns[0];
 assert.equal(c.rows.length,1);assert.equal(c.rows[0].views,200);assert.equal(c.rows[0].clicks,null);assert.equal(c.clickHistory.length,1);
 assert.equal(C.campaignViewAudit(past,{through:'2026-11-29'}).results.dashboard[1].value,100);
 assert.equal(reconstructOverview(ov,'2026-10-01'),null);assert.equal(ov.campaigns[0].rows[0].views,999);
 const missingStore={get:async()=>null};
 const response=await readReportingHistory('2026-11-29',{store:missingStore,today:'2026-11-30',latestOverview:async()=>ov});
 assert.equal(response.mode,'reconstructed');assert.equal(response.overview.campaigns[0].rows[0].views,200);
 assert.equal(await readReportingHistory('2026-11-30',{store:missingStore,today:'2026-11-30',latestOverview:async()=>ov}),null);
});


test('X Accounts 12 fixed week applies to Dashboard, GTA VI and archived reporting without changing actual post dates or All Time',async()=>{
 const {reconstructOverview,readReportingHistory}=await import('../netlify/lib/reporting-history.mjs');
 const week={from:'2026-11-16',to:'2026-11-22'},last={from:'2026-11-23',to:'2026-11-29'},current={from:'2026-11-30',to:'2026-12-06'};
 const id=String((BigInt(Date.parse('2026-11-10T12:00:00Z')-1288834974657)<<22n)+1n);
 const paid={code:'X12-test-paid',sourceGid:274433746,sourceTab:'X Accounts 12 (GTA)',sourceRow:8,campaign:'GTA1',paid:true,posted:true,cost:100,paidAt:'2026-11-09',postedAt:'2026-11-10',postUrl:url(id),views:120,metricAt:'2026-11-29T23:00:00Z'};
 const undated={code:'X12-test-undated',sourceTab:'X Accounts 12 (GTA)',sourceRow:9,campaign:'GTA1',paid:true,posted:false,cost:30,reportingAssumedDay:'2026-11-28',reportingUndatedHistorical:true};
 const ov={ok:true,checkedAt:'2026-11-29T23:00:00Z',reportingDatePolicyVersion:2,campaigns:[campaign('gta-originals',[paid,undated],{history:[{id,at:'2026-11-22T23:00:00Z',views:100},{id,at:'2026-11-29T23:00:00Z',views:120}]}),campaign('gta-qrts',[]),campaign('gta-mandy',[]),campaign('x-articles',[]),campaign('article-rts',[]),campaign('of-terms',[]),campaign('guru-rts',[])]};
 const saved=await readReportingHistory('2026-11-29',{today:'2026-11-30',store:{get:async k=>k==='overview/2026-11-29'?{kind:'overview',date:'2026-11-29',checkedAt:ov.checkedAt,data:ov}:null}});
 assert.equal(saved.mode,'saved');
 const projected=reconstructOverview(ov,'2026-11-29');
 for(const data of [applyPaymentDates(ov),assignReportingDates(ov,{},'2026-12-07').data,saved.overview,projected]){
   const rows=data.campaigns[0].rows;
   assert.equal(rows[0].paidAt,'2026-11-09');assert.equal(rows[0].postedAt,'2026-11-10');
   assert.ok(rows.every(r=>r.reportingWeekStart==='2026-11-16'));
   const entries=rows.map(r=>C.financeEntry(r,true));
   assert.deepEqual([week,last,current].map(p=>C.financeSpend(entries,p).value),[130,0,0]);
   assert.equal(C.financeSpend(entries).value,130);
   const a=app(data,{now:'2026-11-29T23:30:00Z'});
   assert.deepEqual([week,last,current].map(p=>a.periodTotals(p.from,p.to).spend.value),[130,0,0]);
   assert.equal(a.periodTotals(week.from,week.to).posts.value,1);
   assert.equal(a.periodTotals(last.from,last.to).posts.value,0);
   assert.equal(C.campaignViewAudit(data,{through:'2026-11-29'}).results.dashboard[1].value,20);
 }
 assert.equal(ov.campaigns[0].rows[0].reportingWeekStart,undefined);
});


test('owner assigns Mandy through Nov 30 to last week and new LADbible to this week, preserving true payment dates',()=>{
 const historical={code:'old-mandy',campaign:'GTAM',sourceGid:1700251126,sourceTab:'X Accounts 16 (Mandy QRTs)',sourceRow:34,cost:120,paid:true,paidAt:'2026-11-27'};
 const newPayment={...historical,code:'new-mandy',sourceRow:42,cost:100,paidAt:'2026-11-30',posted:false};
 const lad={code:'lad',campaign:'GTAQ2',sourceGid:697482283,sourceTab:'X Accounts 17 (GTA VI QRTs V2)',sourceRow:8,cost:500,paid:true,paidAt:'2026-11-30',reportingWeekStart:'2026-11-23',reportingWeekSource:'Owner-confirmed source sheet reporting week (29 Nov 2026)'};
 const future={...historical,code:'future',sourceRow:43,cost:80,paidAt:'2026-12-01'};
 const ov={campaigns:[campaign('gta-mandy',[historical,newPayment,future]),campaign('gta-qrts',[lad])]};
 for(const data of [applyPaymentDates(ov),assignReportingDates(ov,{},'2026-12-01').data]){
 const entries=data.campaigns.flatMap(c=>c.rows.map(r=>C.financeEntry(r)));
 assert.equal(C.financeSpend(entries,{from:'2026-11-23',to:'2026-11-29'}).value,220);
 assert.equal(C.financeSpend(entries,{from:'2026-11-30',to:'2026-12-06'}).value,580);
 assert.equal(C.financeSpend(entries).value,800);
 assert.equal(data.campaigns[0].rows[1].paidAt,'2026-11-30');
 assert.equal(data.campaigns[0].rows[1].reportingWeekStart,'2026-11-23');
 assert.equal(data.campaigns[1].rows[0].reportingWeekStart,'2026-11-30');
 assert.equal(data.campaigns[0].rows[2].reportingWeekStart,undefined);
 }
});


test('GTA X12, X14 and IG3 belong to 16–22 November; Mandy to last week; LADbible to current week',()=>{
 const row=(campaign,sourceGid,sourceTab,sourceRow,cost,paidAt)=>({code:campaign+'-'+sourceRow,campaign,sourceGid,sourceTab,sourceRow,cost,paid:true,posted:false,paidAt});
 const rows=[row('GTA1',274433746,'X Accounts 12 (GTA)',8,870.85,'2026-11-02'),row('GTA2',1074485134,'X Accounts 14 (GTA VI V2)',8,1730,'2026-11-15'),row('GTAIG',1589347864,'IG Accounts 3 (GTA VI)',8,1140,''),row('GTAQ',1636113127,'X Accounts 15 (GTA VI QRTs)',9,1840,'2026-11-20'),row('GTAM',1700251126,'X Accounts 16 (Mandy QRTs)',8,1370,'2026-11-27'),row('GTAM',1700251126,'X Accounts 16 (Mandy QRTs)',35,810,'2026-11-30'),row('GTAQ2',697482283,'X Accounts 17 (GTA VI QRTs V2)',8,500,'2026-11-30')];
 const ov={campaigns:[campaign('gta-originals',rows.slice(0,2)),campaign('gta-instagram',[rows[2]]),campaign('gta-qrts',[rows[3],rows[6],{...rows[3],code:'unpaid',sourceRow:35,cost:100,paid:false}]),campaign('gta-mandy',rows.slice(4,6))]};
 const periods=[['2026-11-09','2026-11-15'],['2026-11-16','2026-11-22'],['2026-11-23','2026-11-29'],['2026-11-30','2026-12-06']];
 for(const data of [applyPaymentDates(ov),assignReportingDates(ov,{},'2026-11-30').data,assignReportingDates(ov,{},'2026-12-07').data]){
 const entries=data.campaigns.flatMap(c=>c.rows.map(r=>C.financeEntry(r)));
 assert.deepEqual(periods.map(([from,to])=>C.financeSpend(entries,{from,to}).value),[0,3740.85,4020,500]);assert.equal(C.financeSpend(entries).value,8260.85);
 const appData=app(data);assert.deepEqual(periods.map(([from,to])=>appData.periodTotals(from,to).spend.value),[0,3740.85,4020,500]);
 assert.equal(data.campaigns[0].rows[0].paidAt,'2026-11-02');assert.equal(data.campaigns[1].rows[0].reportingWeekStart,'2026-11-16');
 }
});


test('Viral QRTs includes tab 17 and tab 16 but not older QRTs; paid costs appear once on Dashboard',()=>{
 const lad={code:'lad',campaign:'GTAQ2',sourceGid:697482283,sourceTab:'X Accounts 17 (GTA VI QRTs V2)',sourceRow:8,publisher:'LADbible test',paid:true,posted:false,cost:500,paidAt:'2026-11-30',trackingUrl:'https://example.com/lad'};
 const mandy={code:'mandy',campaign:'GTAM',sourceGid:1700251126,sourceTab:'X Accounts 16 (Mandy QRTs)',sourceRow:8,publisher:'Mandy test',paid:true,posted:false,cost:2180,paidAt:'2026-11-30',trackingUrl:'https://example.com/mandy'};
 const old={code:'old',campaign:'GTAQ',sourceGid:1636113127,sourceTab:'X Accounts 15 (GTA VI QRTs)',sourceRow:8,publisher:'Old test',paid:true,posted:false,cost:1840,paidAt:'2026-11-20'};
 const unpaid={...lad,code:'unpaid',sourceRow:9,publisher:'Unpaid test',trackingUrl:'https://example.com/unpaid',cost:100,paid:false};
 const ov=assignReportingDates({campaigns:[campaign('gta-qrts',[old,lad,unpaid]),campaign('gta-mandy',[mandy]),campaign('gta-originals',[]),campaign('gta-instagram',[]),campaign('x-articles',[]),campaign('article-rts',[]),campaign('of-terms',[]),campaign('guru-rts',[])]},{},'2026-11-30').data;
 const a=app(ov,{now:'2026-11-30T14:00:00Z'});
 for(const [period,amount,gt] of [['this-week',500,500],['last-week',2180,4020],['all-time',2680,4520]]){
   const html=a.pages['viral-qrts']({period}).body,strip=html.split('aria-label="Key metrics"')[1]?.split('</section>')[0]||html;
   assert.ok(strip.includes(C.money(amount)),period+' viral spend');
   assert.match(html,/LADbible test/);assert.match(html,/Mandy test/);assert.doesNotMatch(html,/Old test/);
   const gta=a.pages['gta-vi']({period,view:'overview'}).body.split('aria-label="Key metrics"')[1]?.split('</section>')[0]||'';
   assert.ok(gta.includes(C.money(gt)),period+' GTA spend');
 }
 assert.equal(a.periodTotals('2026-11-30','2026-11-30').spend.value,500);
 assert.equal(C.campaignSummary(ov,'gta-vi').spend.value,4520);
 assert.ok(!C.CAMPAIGNS.some(c=>c.key==='viral-qrts'));
});


test('all paid campaign views use explicit tracking links only, include Instagram and pending bookings, and reconcile with Dashboard',()=>{
 const current={code:'new',campaign:'GTAQ2',sourceTab:'X Accounts 17 (GTA VI QRTs V2)',sourceGid:697482283,sourceRow:8,publisher:'New QRT',paid:true,posted:false,cost:500,paidAt:'2026-11-30',trackingUrl:'https://example.com/new'};
 const tagged={...current,code:'tagged',campaign:'GTAM',sourceTab:'X Accounts 16 (Mandy QRTs)',sourceGid:1700251126,publisher:'Tracked Mandy',cost:2180,trackingUrl:'https://example.com/mandy'};
 const original={...current,code:'original',campaign:'GTA1',sourceTab:'X Accounts 12 (GTA)',sourceGid:274433746,publisher:'Untracked X',cost:2600.85,posted:true,postUrl:'https://x.com/p/status/2122351628162641901',trackingUrl:''};
 const instagram={...original,code:'ig',campaign:'GTAIG',sourceTab:'IG Accounts 3 (GTA VI)',sourceGid:1589347864,publisher:'Untracked Instagram',platform:'instagram',format:'story',cost:1140,postUrl:''};
 const legacy={...current,code:'legacy',campaign:'GTAQ',sourceTab:'X Accounts 15 (GTA VI QRTs)',sourceGid:1636113127,publisher:'Legacy QRT',paidAt:'2026-11-20',cost:1840,trackingUrl:'https://example.com/legacy'};
 const unpaid={...legacy,code:'unpaid',sourceRow:9,publisher:'Unpaid QRT',cost:100,paid:false,trackingUrl:''};
 const pending={...current,code:'pending',sourceRow:10,publisher:'Link only',cost:null,paid:false,trackingUrl:'https://example.com/pending'};
 const ov=assignReportingDates({campaigns:[campaign('gta-qrts',[current,legacy,unpaid,pending]),campaign('gta-originals',[original]),campaign('gta-mandy',[tagged]),campaign('gta-instagram',[instagram]),campaign('x-articles',[]),campaign('article-rts',[]),campaign('of-terms',[]),campaign('guru-rts',[],{paidReposts:[]})]},{},'2026-11-30').data;
 const a=app(ov,{now:'2026-11-30T14:00:00Z'});
 for(const page of ['home','gta-vi','x-articles','of-terms','guru-promotion']){
   const html=a.pages[page]({}).body;
   assert.deepEqual([...html.matchAll(/data-view="(overview|tracked|untracked)"/g)].map(m=>m[1]),['overview','tracked','untracked'],page);
   assert.deepEqual([...html.matchAll(/data-period="([^"]+)"/g)].map(m=>m[1]),['all-time','this-week','last-week'],page);
   assert.match(html,new RegExp('data-period="'+'all-time'+'" aria-pressed="true"'));
 }
 const spend=(page,view,period)=>a.pages[page]({view,period}).body.split('aria-label="Key metrics"')[1].split('</section>')[0];
 for(const page of ['home','gta-vi'])for(const [scope,all,week,last] of [['overview',8260.85,500,4020],['tracked',4520,500,4020],['untracked',3740.85,0,0]]){
   for(const [period,value] of [['all-time',all],['this-week',week],['last-week',last]])assert.ok(spend(page,scope,period).includes(C.money(value)),page+' '+scope+' '+period+' '+value);
 }
 const tracked=a.pages['gta-vi']({view:'tracked'}).body,untracked=a.pages['gta-vi']({view:'untracked'}).body;
 for(const name of ['New QRT','Tracked Mandy','Legacy QRT','Link only'])assert.ok(tracked.includes(name),name);
 for(const name of ['Untracked X','Untracked Instagram','Unpaid QRT']){assert.ok(untracked.includes(name),name);assert.ok(!tracked.includes(name));}
 assert.ok(!untracked.includes('New QRT'));
 assert.equal(a.periodTotals('2026-11-16','2026-11-22').spend.value,3740.85);
});
test('promotion directory merges only public handles across master tabs',()=>{
 const w=new ExcelJS.Workbook();for(const name of ['X Accounts 17 (GTA VI QRTs V2)','IG Accounts 3 (GTA VI)']){const s=w.addWorksheet(name);s.getRow(7).values=['','ACCOUNT','LINK','PRIVATE'];s.getRow(8).values=['','NewAccount',name.startsWith('IG')?'https://www.instagram.com/NewAccount/':'https://x.com/NewAccount','SECRET'];}
 const rows=parsePromotionDirectory(w);assert.equal(rows.length,2);assert.ok(rows.some(r=>r.platform==='Instagram'));assert.ok(rows.some(r=>r.platform==='X'));assert.ok(!JSON.stringify(rows).includes('SECRET'));
});

 test('bare routes open Tracked / All Time and preserve explicit alternate scopes',()=>{
 const a=app(null),home=a.parseHash('#home');assert.equal(home.view,'tracked');assert.equal(home.period,'all-time');assert.equal(a.parseHash('').view,'tracked');
 for(const key of ['gta-vi','x-articles','of-terms','guru-promotion']){assert.equal(a.parseHash('#'+key).view,'tracked');assert.equal(a.parseHash('#'+key+'/overview').view,'overview');assert.equal(a.parseHash('#'+key+'/untracked').view,'untracked');}
 for(const hash of ['#home/overview','#home/untracked','#home/this-week','#home/overview/last-week']){const route=a.parseHash(hash),round=a.parseHash('#'+route.canonical);assert.equal(round.view,route.view);assert.equal(round.period,route.period);}
 });

test('paid post KPI includes pending paid bookings in their spend week and excludes unpaid, planned and prior-week rows',()=>{
 const week={from:'2026-11-30',to:'2026-12-06'};
 const make=(n,extra={})=>({code:'book-'+n,campaign:'GTAQ2',sourceTab:'X Accounts 17 (GTA VI QRTs V2)',sourceRow:n+8,publisher:'Publisher '+n,paid:true,posted:false,cost:100,paidAt:'2026-11-30',trackingUrl:'https://example.com/book-'+n,...extra});
 const rows=[...Array.from({length:5},(_,i)=>make(i)),make(5,{paid:false}),make(6,{planned:true}),make(7,{campaign:'GTAQ',sourceTab:'X Accounts 15 (GTA VI QRTs)',paidAt:'2026-11-20'})];
 const a=app({campaigns:[campaign('gta-qrts',rows),campaign('gta-originals',[]),campaign('gta-mandy',[]),campaign('x-articles',[]),campaign('of-terms',[]),campaign('guru-rts',[])]},{now:'2026-11-30T16:00:00Z'});
 const t=a.periodTotals(week.from,week.to);assert.equal(t.paidPosts.value,5);assert.equal(t.posts.value,0);assert.equal(t.spend.value,500);
 const paid=a.paidPostReport([rows[0],rows[0],make(8,{purchasedPosts:2})].map(raw=>({raw,platform:'X',type:'QRT',account:raw.publisher,parent:'GTA VI'})),week);
 assert.equal(paid.metric.value,3);assert.equal(paid.series.reduce((n,r)=>n+r.value,0),3);
 assert.equal(a.paidPostReport([make(9,{paidAt:'',reportingWeekStart:'2026-11-30',purchasedPosts:2})].map(raw=>({raw,platform:'X',type:'QRT',account:raw.publisher,parent:'GTA VI'})),week).series.find(r=>r.week==='assigned').value,2);
 for(const key of ['home','gta-vi'])assert.match(a.pages[key]({view:'tracked',period:'this-week'}).body,/>Paid Posts</);
});

test('every daily measure and its table use the same selected week and reporting cutoff',()=>{
 const now='2026-11-30T12:00:00Z',date='2026-11-30',prior='2026-11-23';
 const a=app({campaigns:[]},{now});
 const points=[{week:prior,label:'old',value:3},{week:date,label:'new',value:17},{week:'2026-12-01',label:'future',value:99}];
 const make=(key)=>({key,label:key,title:key,period:'Day',unit:key,series:points});
 for(const [from,to,value] of [[prior,'2026-11-29',3],[date,date,17]]){
  a.ui.chartPanel({id:'scope-test',allowEmptyWeek:true,dailyRange:{from,to},measures:['clicks','gained','posts'].map(make)},{});
  for(const key of ['clicks','gained','posts']){
   const m=a.ui.getMeasure('scope-test',key);
   assert.equal(m.weekFrom,from);assert.equal(m.weekTo,to);
   assert.deepEqual(Array.from(m.series,p=>p.value),[value]);
   const slots=a.ui.chartPoints(m,Date.parse(now));assert.equal(slots.length,7);assert.equal(slots[0].value,value);assert.equal(slots[1].value,null);
   const table=a.ui.chartBody(m,'table');assert.equal((table.match(/<tr>/g)||[]).length,8);assert.doesNotMatch(table,/>99</);
  }
 }
});
test('campaign daily click and view scopes use renderer period and tracking classification',()=>{
 const day='2026-11-30',prior='2026-11-23',now=day+'T12:00:00Z';
 const pid=n=>String((BigInt(Date.parse(prior+'T12:00:00Z')-1288834974657)<<22n)+BigInt(n));
 const tracked={code:'T',campaign:'GTAQ',publisher:'Tracked',trackingUrl:'https://example.com/t',postUrl:url(pid(1)),paid:true,posted:true,cost:100,paidAt:prior};
 const untracked={...tracked,code:'U',publisher:'Untracked',trackingUrl:'',postUrl:url(pid(2))};
 const history=[{id:pid(1),at:prior+'T20:00:00Z',views:10},{id:pid(1),at:day+'T10:00:00Z',views:25},{id:pid(2),at:prior+'T20:00:00Z',views:70},{id:pid(2),at:day+'T10:00:00Z',views:80}];
 const clickHistory=[{code:'T',trackingUrl:tracked.trackingUrl,date:prior,clicks:4},{code:'T',trackingUrl:tracked.trackingUrl,date:day,clicks:9},{code:'U',date:day,clicks:100}];
 const a=app({campaigns:[campaign('gta-qrts',[tracked,untracked],{history,clickHistory,clickHistoryReady:true})]},{now});
 for(const [period,from,to,clicks] of [['last-week',prior,'2026-11-29',4],['this-week',day,day,0],['all-time',day,day,0]]){
   for(const view of ['overview','tracked','untracked']){
    a.pages['gta-vi']({view,period});
    for(const key of ['clicks','gained','posts']){
      const m=a.ui.getMeasure('gta-chart',key);assert.equal(m.weekFrom,from);assert.equal(m.weekTo,to);
      assert.ok(m.series.every(p=>p.week==='assigned'||(p.week>=from&&p.week<=to)));
    }
    const m=a.ui.getMeasure('gta-chart','clicks');
    assert.equal(m.series.reduce((sum,p)=>sum+p.value,0),view==='untracked'?0:clicks);
   }
 }
});

test('paid posts are the sole visible post-count measure, including accounts with pending paid bookings',()=>{
 const a=app({campaigns:[]},{now:'2026-11-30T12:00:00Z'});
 for(const page of ['home','gta-vi','x-articles','of-terms','viral-qrts','guru-promotion']){
   for(const view of ['overview','tracked','untracked']){
     const html=a.pages[page]({view,period:'this-week'}).body;
     assert.doesNotMatch(html,/Published Posts|option value="published"/,page+' '+view);
   }
 }
 const make=(id,paid,posted,qty=1)=>({raw:{code:'book-'+id,paid,posted,purchasedPosts:qty,cost:100,publisher:'Example'},account:'Example',platform:'X',parent:'GTA VI',type:'QRT',live:posted,clicks:C.M.na('No clicks')});
 const records=[make(1,true,false,2),make(2,true,true),make(3,false,true)];
 assert.equal(a.accountRows(records)[0].posts,3);
});


test('assigned campaign sheets control tracked weekly spend across rollover and stale row dates',()=>{
 const metadata=(week,cutoff)=>({sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:week,sourceReportingWeekCutoff:cutoff});
 const q=Array.from({length:7},(_,i)=>({code:'q2-'+i,campaign:'GTAQ2',sourceGid:697482283,sourceTab:'X Accounts 17 (GTA VI QRTs V2)',sourceRow:8+i,trackingUrl:'https://example.com/q2-'+i,publisher:'Account '+i,cost:100,paid:true,posted:i<5,paidAt:i===6?'2026-12-07':'2026-11-30',...metadata('2026-11-30','2026-12-06'),reportingNoSpendWeeks:['2026-11-30']}));
 const mandy={code:'mandy',campaign:'GTAM',sourceGid:1700251126,sourceTab:'X Accounts 16 (Mandy QRTs)',sourceRow:8,trackingUrl:'https://example.com/mandy',paid:true,cost:1980,paidAt:'2026-12-01',...metadata('2026-11-23','2026-11-30')};
 const guru={id:'rt1',sourceGid:1800113026,sourceTab:'X Accounts 18 (Guru RTs V2)',sourceRow:8,paid:true,cost:200,posted:false,paidAt:'2026-12-01',...metadata('2026-11-30','2026-12-06')};
 const ov={reportingDatePolicyVersion:2,campaigns:[campaign('gta-qrts',q),campaign('gta-mandy',[mandy]),campaign('gta-originals',[]),campaign('gta-instagram',[]),campaign('x-articles',[]),campaign('article-rts',[]),campaign('of-terms',[]),campaign('guru-rts',[],{paidReposts:[guru]})]};
 const a=app(ov,{now:'2026-12-01T12:00:00Z'});
 const spendTile=(a,view,period)=>a.pages.home({view,period}).body.split('aria-label="Key metrics"')[1].split('</section>')[0].split(/<span>(?:Live )?Spend<\/span>/)[1].split('</div></div>')[0];
 assert.ok(spendTile(a,'tracked','this-week').includes(C.money(700)),'tracked this week');
 assert.ok(spendTile(a,'untracked','this-week').includes(C.money(200)),'untracked this week');
 assert.ok(spendTile(a,'overview','this-week').includes(C.money(900)),'overview this week');
 assert.ok(spendTile(a,'tracked','last-week').includes(C.money(1980)),'tracked last week');
 assert.equal(applyPaymentDates(ov).campaigns[0].rows[6].paidAt,'2026-12-07');
 const stale={...ov,stale:true,campaigns:ov.campaigns.map(c=>c.id==='gta-qrts'?{...c,rows:[],sourceStale:true}:c)};
 const missing=spendTile(app(stale,{now:'2026-12-01T12:00:00Z'}),'tracked','this-week');
 assert.match(missing,/>\$0\.00</);
 assert.match(missing,/unavailable|not verified/i);
});


test('weekly Dashboard and GTA VI CPC share paid reporting-week cohort and real click dates',()=>{
 const now='2026-12-01T12:00:00Z',week='2026-11-30',last='2026-11-23',day='2026-12-01';
 const meta=(start,cutoff)=>({sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:start,sourceReportingWeekCutoff:cutoff});
 const make=(i,extra={})=>({code:'Q2-'+i,campaign:'GTAQ2',sourceTab:'X Accounts 17 (GTA VI QRTs V2)',sourceRow:i+8,publisher:'Current '+i,paid:true,posted:i<5,cost:100,paidAt:week,trackingUrl:'https://example.com/q2-'+i,postUrl:i<5?url(String((BigInt(Date.parse(week+'T10:00:00Z')-1288834974657)<<22n)+BigInt(i))):'',...meta(week,'2026-12-06'),...extra});
 const q=Array.from({length:7},(_,i)=>make(i)),old=make(7,{code:'OLD',campaign:'GTAM',sourceTab:'X Accounts 16 (Mandy QRTs)',paidAt:week,posted:true,cost:1980,trackingUrl:'https://example.com/old',postUrl:url(String(BigInt(Date.parse(last+'T10:00:00Z')-1288834974657)<<22n)),...meta(last,week)}),unpaid=make(8,{paid:false,posted:true,postUrl:url(2127400000000000000n)});
 const of={code:'OF1',paid:true,posted:true,cost:1650,trackingUrl:'https://example.com/of',paidAt:'2026-11-16',...meta('2026-11-16','2026-11-29')};
 const art={code:'A1',paid:true,posted:true,cost:250,trackingUrl:'https://example.com/article',paidAt:'2026-11-16'};
 const guru={id:'guru',paid:true,cost:200,posted:false,...meta(week,'2026-12-06')};
 const events=[{code:q[0].code,date:week,clicks:14},{code:q[0].code,date:day,clicks:6},{code:q[1].code,date:day,clicks:15},{code:unpaid.code,date:day,clicks:90},{code:old.code,date:day,clicks:55},{code:old.code,date:last,clicks:20}];
 const ov={campaigns:[campaign('gta-qrts',[...q,unpaid],{clickHistory:events}),campaign('gta-mandy',[old],{clickHistory:events}),campaign('gta-originals',[]),campaign('gta-instagram',[]),campaign('x-articles',[art],{clickHistoryReady:true,clickHistory:[{code:'A1',date:day,clicks:40}],clickHistoryCheckedAt:now}),campaign('of-terms',[of],{clickHistoryReady:true,clickHistory:[{code:'OF1',date:day,clicks:60}],clickHistoryCheckedAt:now}),campaign('article-rts',[]),campaign('guru-rts',[],{paidReposts:[guru]})]};
 const a=app(ov,{now,gta:{activity:[...events]}});
 function numbers(page,view,period){const section=a.pages[page]({view,period}).body.split('aria-label="Key metrics"')[1].split('</section>')[0];return Object.fromEntries(section.split('class="fv-metric"').slice(1).map(card=>[card.match(/class="fv-metric-label"[^>]*>.*?<span>([^<]+)<\/span>/s)?.[1],card.match(/class="fv-num"[^>]*>([^<]+)</)?.[1]]));}
 for(const page of ['home','gta-vi','viral-qrts']){
   const n=numbers(page,'tracked','this-week');assert.equal(n.Spend,'$700.00',page);assert.equal(n.Clicks,'35',page);assert.equal(n.CPC,'$5.71',page);
   const chart=a.ui.getMeasure(page==='home'?'home-chart':page==='gta-vi'?'gta-chart':'viral-chart','clicks');
   assert.equal(chart.series.reduce((n,p)=>n+p.value,0),35,page+' chart');
 }
 const total=numbers('home','overview','this-week');assert.equal(total.Spend,'$900.00');assert.equal(total.Clicks,'35');assert.equal(total.CPC,'$5.71');
 const prior=numbers('gta-vi','tracked','last-week');assert.equal(prior.Spend,'$1,980.00');assert.equal(prior.Clicks,'20');assert.equal(prior.CPC,'$99.00');
 const t=a.periodTotals(week,day);assert.equal(t.clicks.value,35);assert.equal(t.spend.value,900);
 assert.equal(numbers('of-terms','tracked','this-week').Clicks,'0');
 assert.equal(numbers('x-articles','tracked','this-week').Clicks,'0');
});


test('Discord monthly growth resets at the calendar month boundary and preserves weekly reports',()=>{
 const history=[{date:'2026-11-20',memberCount:24000},{date:'2026-11-29',memberCount:24400},{date:'2026-11-30',memberCount:24474},{date:'2026-12-01',memberCount:24668}];
 const now='2026-12-01T18:00:00Z',members={history,latest:history.at(-1)};
 const x=app({campaigns:[]},{now,discord:{members,clicks:{total:483,days:{'2026-12-01':12}}}});
 const d=x.discordStats('2026-11-30','2026-12-01','2026-11-23','2026-11-29');
 assert.equal(d.all.growth.value,194);assert.equal(d.all.growth.state,'value');assert.equal(d.all.growthFrom,'2026-11-30');assert.equal(d.week.growth.value,268);
 for(const page of ['home','discord']){
  const h=x.pages[page]({view:'tracked',period:'all-time'}).body;
  assert.match(h,/Monthly Growth/);assert.doesNotMatch(h,/>Total Growth</);
  assert.match(h,/\+194/);
  assert.match(x.pages[page]({view:'tracked',period:'this-week'}).body,/Weekly Growth/);
 }
 const missing=app({campaigns:[]},{now,discord:{members:{history:history.filter(h=>h.date!=='2026-11-30'),latest:history.at(-1)}}}).discordStats('2026-11-30','2026-12-01','2026-11-23','2026-11-29');
 assert.equal(missing.all.growth.value,null);assert.equal(missing.all.growth.strictMissing,true);
 const partial=app({campaigns:[]},{now:'2026-12-03T18:00:00Z',discord:{members:{history:[{date:'2026-12-01',memberCount:100},{date:'2026-12-03',memberCount:97}]}}}).discordStats('2026-11-30','2026-12-03','2026-11-23','2026-11-29');
 assert.equal(partial.all.growth.value,-3);assert.equal(partial.all.growth.state,'partial');
 const noCurrent=app({campaigns:[]},{now,discord:{members:{history:history.slice(0,3)}}}).discordStats('2026-11-30','2026-12-01','2026-11-23','2026-11-29');
 assert.equal(noCurrent.all.growth.value,null);
});


test('strict paid-row ledger reconciles cached aggregates, paid unpublished rows and Guru originals',()=>{
 const now='2026-12-01T19:00:00Z',week='2026-11-30',period={from:week,to:'2026-12-01'};
 const meta={sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:week,sourceReportingWeekCutoff:'2026-12-06'};
 const mk=(i,extra={})=>({code:'paid-'+i,publisher:'Publisher '+i,campaign:'GTAQ2',sourceTab:'X Accounts 17 (GTA VI QRTs V2)',sourceGid:697482283,sourceRow:i+8,cost:100,paid:true,posted:false,paidAt:week,trackingUrl:'https://example.com/p'+i,...meta,...extra});
 const paid=Array.from({length:7},(_,i)=>mk(i)),unpaid=mk(7,{cost:500,paid:false,posted:true}),planned=mk(8,{paid:true,planned:true,cost:900}),truthy=mk(9,{paid:'TRUE',cost:1000}),missing=mk(10,{cost:null}),negative=mk(11,{cost:-50});
 const q=[...paid,unpaid,planned,truthy];
 const boost={id:'original',paid:true,posted:true,cost:5000,postUrl:url(2127410000000000000n)};
 const rt={id:'rt',paid:true,posted:false,cost:200,...meta,sourceGid:1800113026,sourceRow:8};
 const ov={campaigns:[campaign('gta-qrts',q,{paidSpendKnown:99999,paidCount:99}),campaign('gta-originals',[]),campaign('gta-mandy',[]),campaign('gta-instagram',[]),campaign('x-articles',[],{paidSpendKnown:9999}),campaign('article-rts',[]),campaign('of-terms',[]),campaign('guru-rts',[boost],{paidReposts:[rt,{...rt,id:'unpaid-rt',sourceRow:9,paid:false,cost:600}],paidSpendKnown:5600,paidCount:3})]};
 const sum=C.campaignSummary(ov,'gta-vi');assert.equal(sum.spend.value,700);
 assert.equal(C.campaignSummary(ov,'guru-promotion').spend.value,200);
 assert.equal(C.campaignSummary(ov,'x-articles').spend.value,null);
 assert.equal(C.paidLedger([...q,...paid]).known,700);
 assert.equal(C.paidLedger([...q,missing,negative]).unknown,2);
 assert.equal(C.paidLedger([...q,missing,negative]).paidCount,9);
 assert.equal(C.spendOf(campaign('gta-qrts',[...q,missing,negative])).state,'partial');
 assert.equal(C.financeSpend(q.map(r=>C.financeEntry({...r,reportingWeekStart:week})),period).value,700);
 const a=app(ov,{now});
 const spend=(page,view,period)=>a.pages[page]({view,period}).body.split('aria-label="Key metrics"')[1].split('</section>')[0].split(/<span>(?:Live )?Spend<\/span>/)[1].split('</div></div>')[0];
 for(const p of ['all-time','this-week']){
  assert.ok(spend('home','overview',p).includes('$900.00'),p+' global overview');
  assert.ok(spend('home','tracked',p).includes('$700.00'),p+' tracked');
  assert.ok(spend('home','untracked',p).includes('$200.00'),p+' untracked');
  assert.ok(spend('gta-vi','overview',p).includes('$700.00'),p+' GTA');
  assert.ok(spend('guru-promotion','overview',p).includes('$200.00'),p+' Guru');
 }
 const normalized=withReportedSpend(ov);
 assert.equal(normalized.campaigns.find(c=>c.id==='gta-qrts').paidSpendKnown,700);
 assert.equal(normalized.campaigns.find(c=>c.id==='gta-qrts').paidCount,7);
 assert.equal(normalized.campaigns.find(c=>c.id==='guru-rts').paidSpendKnown,200);
 assert.equal(normalized.campaigns.find(c=>c.id==='x-articles').paidSpendKnown,null);
 const group=groupArticleRtSpend([{...rt,sourcePostUrl:boost.postUrl},{...rt,sourcePostUrl:boost.postUrl},{...rt,id:'plan-rt',sourceRow:10,planned:true,cost:400,sourcePostUrl:boost.postUrl}]);
 assert.equal(group.summary.paidSpendKnown,200);assert.equal(group.summary.paidCount,1);
});


test('Louis Experiments: source rows, distinct bookings, package replies, paid ledger and global reports',()=>{
 const w=new ExcelJS.Workbook(),s=w.addWorksheet('X Accounts 19 (Louis Experiments)');
 s.getCell('D2').value='CAMPAIGN DETAILS';s.getCell('D3').value='CAMPAIGN ID: LOUIS_EXPERIMENTS';s.getCell('D4').value='WEEK START: 2026-11-30';s.getCell('D5').value='WEEK CUTOFF: 2026-12-06';
 s.getRow(7).values=['','ACCOUNT','LINK','UTM LINK','TYPE','FOLLOWERS','NOTES','MESSAGED?','RT','QRT','ARTICLE','POST','CUSTOM',1,2,3,4,5,'ACCOUNT SUM','METHOD','PAYMENT DETAILS','PAID?','POSTED?','LINK','PAID DATE'];
 const replyIds=[1,2,3].map(n=>String((BigInt(Date.parse('2026-12-01T08:00:00Z')-1288834974657)<<22n)+BigInt(n)));
 const set=(i,name,tracking,notes,cost,paid,posted,urls='')=>{
   const r=s.getRow(i);for(const [k,v] of [[2,name],[3,'https://x.com/'+name],[4,tracking],[7,notes],[19,cost],[22,paid],[23,posted],[24,urls]])r.getCell(k).value=v;
 };
 set(8,'kyronis_talks','https://createmyai.app/kyronis','Video post',200,true,false);
 set(9,'kyronis_talks','','Weekly reply links | Target 6 replies/week ($50 each)',300,false,false);
 set(10,'ridark_eth','https://createmyai.app/ridarkai','Weekly reply links | 6 replies/week',400,true,false);
 const parsed=parseLouisExperiments(w);
 assert.equal(parsed.length,3);assert.equal(new Set(parsed.map(p=>p.code)).size,3);
 assert.equal(parsed[0].format,'video-post');assert.equal(parsed[1].format,'reply-package');assert.equal(parsed[1].packageTarget,6);assert.equal(parsed[2].purchasedPosts,6);
 assert.equal(parsed.reduce((n,r)=>n+r.cost,0),900);assert.equal(C.paidLedger(parsed).known,600);
 assert.ok(parsed.every(r=>inGroup(r,'experiments')&&!inGroup(r,'qrts')&&!inGroup(r,'mandy')));
 const now='2026-12-01T19:00:00Z',meta={sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:'2026-11-30',sourceReportingWeekCutoff:'2026-12-06'};
 const prior={...parsed[0],code:'old-qrt',campaign:'GTAQ2',sourceTab:'X Accounts 17 (GTA VI QRTs V2)',sourceGid:697482283,sourceRow:8,cost:700,trackingUrl:'https://example.com/old',...meta};
 const groups=[campaign('gta-qrts',[prior]),campaign('gta-originals',[]),campaign('gta-mandy',[]),campaign('gta-instagram',[]),campaign('x-articles',[]),campaign('article-rts',[]),campaign('of-terms',[]),campaign('guru-rts',[],{paidReposts:[]})];
 const ov={campaigns:[...groups,campaign('louis-experiments',parsed)]};
 const a=app(ov,{now});
 const strip=(a,page,view,period)=>a.pages[page]({view,period}).body.split('aria-label="Key metrics"')[1].split('</section>')[0];
 for(const p of ['all-time','this-week']){
   assert.match(strip(a,'home','tracked',p),/\$1,300\.00/);
   assert.match(strip(a,'gta-vi','tracked',p),/\$700\.00/);
   assert.match(strip(a,'louis-experiments','overview',p),/\$600\.00/);
 }
 assert.match(strip(a,'louis-experiments','overview','last-week'),/\$0\.00/);
 assert.equal(a.parseHash('#louis-experiments').key,'louis-experiments');
 const html=a.pages['louis-experiments']({view:'overview'}).body;
 assert.doesNotMatch(html,/is-placement-list|>Listings</);assert.match(html,/Conversions/);
 const kyronis=a.accountRows(parsed.filter(r=>r.publisher==='kyronis_talks').map(raw=>({raw,account:raw.publisher,platform:'X',parent:'Louis Experiments',campaign:'Louis Experiments',type:raw.format==='video-post'?'Video Post':'Reply Package',price:raw.cost,paid:raw.paid,live:raw.posted,clicks:C.M.na('No clicks')})))[0];
 const details=a.accountHistory(kyronis);assert.match(details,/Video Post/);assert.match(details,/Reply Package/);assert.match(details,/\$300\.00/);assert.match(details,/0\/6 replies/);
 assert.equal(a.periodTotals('2026-11-30','2026-12-01').spend.value,1300);
 assert.equal(a.periodTotals('2026-11-30','2026-12-01').paidPosts.value,8);
 const urls=replyIds.map(id=>'https://x.com/ridark_eth/status/'+id);
 s.getCell('X10').value=[urls[2],urls[0],urls[1],urls[0]].join('\n');
 const next=parseLouisExperiments(w),reply=next[2];
 assert.equal(reply.publishedReplyCount,3);assert.equal(reply.sheetPosted,false);assert.equal(reply.posted,true);assert.equal(reply.postUrl,urls[0]);assert.equal(reply.postUrls.length,3);
 assert.equal(C.paidLedger(next).known,600);
 const enriched={...reply,clicks:15,postViews:Object.fromEntries(replyIds.map(id=>[id,100])),postMetricAt:Object.fromEntries(replyIds.map(id=>[id,now]))};
 const activity=[{code:reply.code,trackingUrl:reply.trackingUrl,postId:replyIds[0],date:'2026-12-01',clicks:15},{code:reply.code,trackingUrl:reply.trackingUrl,postId:replyIds[0],date:'2026-12-01',clicks:15}];
 const live=app({campaigns:[...groups,campaign('louis-experiments',[next[0],next[1],enriched],{postPublicationClicks:15,clickHistory:activity})]},{now});
 assert.match(strip(live,'louis-experiments','tracked','all-time'),/\$13\.33/);
 assert.match(strip(live,'louis-experiments','tracked','this-week'),/\$13\.33/);
 assert.equal(live.periodTotals('2026-11-30','2026-12-01').clicks.value,15);
 assert.equal(C.viewsOf([{rows:[enriched,enriched],source:'CONNECTED'}]).value,300);
 assert.equal(C.paidLedger([enriched,enriched]).known,400);
});


test('Louis reply package provider calls use one tracking link, earliest reply, and separate view IDs',async()=>{
 const now=Date.now(),born=now-60*60*1000,ids=[1,2,3].map(i=>String((BigInt(born-1288834974657)<<22n)+BigInt(i)));
 const urls=ids.map(id=>'https://x.com/example/status/'+id),at=new Date(now).toISOString();
 const row={code:'LOUIS_EXPERIMENTS-1',campaign:'LOUIS_EXPERIMENTS',sourceGid:1900192026,sourceRow:8,sourceTab:'X Accounts 19 (Louis Experiments)',paid:true,posted:true,sheetPosted:false,cost:400,format:'reply-package',publisher:'example',trackingUrl:'https://example.com/replies',postUrl:urls[0],postUrls:urls,purchasedPosts:6,publishedReplyCount:3};
 const cache=new Map(),store={get:async k=>cache.get(k),setJSON:async(k,v)=>cache.set(k,v)},calls=[];
 const fetcher=async url=>{const u=new URL(url);calls.push(u);if(u.pathname.includes('/expand'))return Response.json({idString:'reply-link'});const a=u.searchParams.get('startDate'),b=u.searchParams.get('endDate');return Response.json({humanClicks:20,interval:{startDate:a,endDate:b}});};
 const metric={metrics:Object.fromEntries(ids.map(id=>[id,{at,views:100,likes:2,reposts:1,replies:1}])),history:[]};
 const source={rows:[row],source:'GOOGLE_SHEETS_LIVE',at};
 const result=await groupReport(source,metric,{cacheOnly:false,clickOptions:{key:'test-key',store,fetcher,now}});
 assert.equal(result.publishers.length,1);assert.equal(result.summary.paidSpend,400);assert.equal(result.publishers[0].clicks,20);assert.equal(result.publishers[0].views,300);assert.equal(result.shortIo.linkCount,1);assert.equal(result.shortIo.postPublicationTotal,20);assert.equal(calls.filter(u=>u.pathname.includes('/expand')).length,2);
 assert.equal(result.publishers[0].postUrls.length,3);
 const dup={...row,sourceRow:9,code:'LOUIS_EXPERIMENTS-2',postUrl:urls[1],postUrls:[urls[1]],cost:100};
 const shared=await groupReport({...source,rows:[row,dup]},metric,{cacheOnly:true,clickOptions:{key:'test-key',store,fetcher,now}});
 assert.equal(shared.summary.paidSpend,500);assert.equal(shared.shortIo.linkCount,1);assert.equal(shared.shortIo.postPublicationTotal,null);assert.ok(shared.publishers.every(r=>r.clicks===null));
 const ov=assembleCampaignOverview({gta:{data:{ready:true,publishers:[],originals:{ready:true,publishers:[]},experiments:{...result,id:'LOUIS_EXPERIMENTS',ready:true}}}});
 const c=ov.campaigns.find(c=>c.id==='louis-experiments');assert.equal(c.paidSpendKnown,400);assert.equal(c.publishedPosts,3);assert.equal(c.views,300);assert.equal(c.postPublicationClicks,20);
});


test('dashboard Discord clicks use nested UK 1, 7 and 30-day windows across month boundaries',()=>{
 const now='2026-12-01T21:07:00Z',today='2026-12-01',ws='2026-11-30',lws='2026-11-23',lwe='2026-11-29';
 const clicks={total:200,last7Days:80,daysTotal:100,checkedAt:now,days:{'2026-11-20':10,'2026-11-24':20,'2026-11-29':30,'2026-11-30':15,'2026-12-01':25,'2026-12-02':999}};
 const a=app({campaigns:[]},{now,discord:{clicks}});
 const d=a.discordStats(ws,today,lws,lwe);
 for(const stats of [d.all,d.week]){
  assert.equal(stats.dailyCourseClicks.value,25);assert.equal(stats.weeklyCourseClicks.value,70);assert.equal(stats.monthlyCourseClicks.value,100);
  assert.ok(stats.dailyCourseClicks.value<=stats.weeklyCourseClicks.value&&stats.weeklyCourseClicks.value<=stats.monthlyCourseClicks.value);
  assert.equal(stats.weeklyCourseClicks.state,'partial');
 }
 assert.equal(d.last.dailyCourseClicks.value,30);assert.equal(d.last.weeklyCourseClicks.value,50);assert.equal(d.last.monthlyCourseClicks.value,60);
 assert.equal(d.all.clicks.value,200);
 const html=a.pages.home({view:'overview',period:'all-time'}).body.split('aria-label="Discord metrics"')[1].split('</section>')[0];
 for(const label of ['Members','Daily Growth','Monthly Growth','Daily Clicks','7-Day Clicks','30-Day Clicks'])assert.ok(html.includes('>'+label+'<'));
 assert.equal((html.match(/class="fv-metric"/g)||[]).length,6);
 assert.doesNotMatch(html,/>Total Course Clicks</);
 for(const value of ['+25','+70','+100'])assert.ok(html.includes('>'+value+'<'),value);
 const missing=app({campaigns:[]},{now,discord:{clicks:{total:200,checkedAt:'2026-11-30T20:00:00Z',days:{'2026-11-30':15},daysTotal:15}}}).discordStats(ws,today,lws,lwe);
 assert.equal(missing.all.dailyCourseClicks.value,null);assert.equal(missing.all.weeklyCourseClicks.value,15);assert.equal(missing.all.monthlyCourseClicks.value,15);assert.equal(missing.all.monthlyCourseClicks.state,'partial');
});
test('current server click histories are authoritative across device-local caches',()=>{
 const now='2026-12-01T21:00:00Z',date='2026-12-01',link='https://createmyai.app/test',post='https://x.com/publisher/status/'+String((BigInt(Date.parse(date+'T10:00:00Z')-1288834974657)<<22n)+1n);
 const r={code:'new-code',campaign:'GTAM',publisher:'Publisher',paid:true,posted:true,postUrl:post,trackingUrl:link,cost:35,clicks:16,paidAt:date};
 const fresh={code:r.code,trackingUrl:link,date,clicks:16,end:date+'T20:00:00Z',at:date+'T20:01:00Z'};
 const ov={clickHistoryVersion:2,campaigns:[campaign('gta-mandy',[r],{clickHistory:[fresh],clickHistoryReady:true,clickHistoryCheckedAt:fresh.at})]};
 const desktop=app(ov,{now,gta:{mandy:{activity:[{...fresh,clicks:999,end:date+'T21:00:00Z',at:date+'T21:00:00Z'}]}}});
 const mobile=app(ov,{now});
 assert.deepEqual(JSON.parse(JSON.stringify(desktop.dashboardClickSources())),JSON.parse(JSON.stringify(mobile.dashboardClickSources())));
 assert.equal(desktop.dashboardClickSources()[0][1].find(p=>p.week===date)?.value,16);
 const ar={code:'A01-P01',paid:true,posted:true,cost:50,clicks:8,postUrl:post,trackingUrl:'https://example.com/article'};
 const article={clickHistoryVersion:2,campaigns:[campaign('x-articles',[ar],{trackedClicks:8,clickHistoryReady:true,clickHistoryCheckedAt:fresh.at,clickHistory:[{code:ar.code,date,clicks:8}]})]};
 const ad=app(article,{now,dashboard:{activityReady:true,checkedAt:date+'T21:00:00Z',activity:[{code:ar.code,date,clicks:888}]}});
 assert.deepEqual(JSON.parse(JSON.stringify(ad.dashboardClickSources())),JSON.parse(JSON.stringify(app(article,{now}).dashboardClickSources())));
 assert.equal(ad.dashboardClickSources()[1][1].find(p=>p.week===date)?.value,8);
});


test('compact conversion panels replace placement listings while keeping verified scope and accounts',()=>{
 const now='2026-12-01T21:00:00Z',row={code:'test-paid',publisher:'Example',campaign:'GTAQ2',paid:true,posted:false,cost:100,trackingUrl:'https://example.com/paid',paidAt:'2026-12-01'};
 const ov={campaigns:[campaign('gta-qrts',[row],{conversionSource:'VERIFIED',signups:13,kyc:7,earningCreators:2}),campaign('gta-originals',[]),campaign('gta-mandy',[]),campaign('x-articles',[]),campaign('article-rts',[]),campaign('of-terms',[]),campaign('guru-rts',[],{paidReposts:[]}),campaign('louis-experiments',[])]};
 const a=app(ov,{now});
 const panel=html=>html.split('aria-label="Conversions"')[1]?.split('</section>')[0]||'';
 for(const key of ['home','gta-vi','viral-qrts','x-articles','of-terms','guru-promotion','louis-experiments','discord']){
  for(const period of ['all-time','this-week','last-week']){
   const html=a.pages[key]({view:'overview',period}).body,p=panel(html);
   assert.ok(p,key+' '+period+' conversions');assert.doesNotMatch(html,/is-placement-list|>All-Time Listings<|>Listings</);
   for(const field of ['Signups','KYC','Earning Creators'])assert.ok(p.includes('>'+field+'<'),key+' '+field);
   assert.equal((html.match(/aria-label="Conversions"/g)||[]).length,1);
  }
 }
 const all=panel(a.pages['gta-vi']({view:'overview',period:'all-time'}).body);
 for(const v of [13,7,2])assert.match(all,new RegExp('>'+v+'<'));
 const week=panel(a.pages['gta-vi']({view:'tracked',period:'this-week'}).body);
 assert.equal((week.match(/>0</g)||[]).length,3);assert.match(week,/No verified dated conversion data/);
 const noSource=panel(a.pages['louis-experiments']({view:'overview',period:'all-time'}).body);
 assert.equal((noSource.match(/>0</g)||[]).length,3);assert.match(noSource,/Not connected/);
 const home=panel(a.pages.home({view:'overview',period:'all-time'}).body);assert.match(home,/deduplicated/);assert.equal((home.match(/>0</g)||[]).length,3);
 assert.match(a.pages['all-accounts']({}).body,/id="acc-table"/);
 assert.match(a.pages.discord({}).body,/Weekly History/);
 assert.equal(a.periodTotals('2026-11-30','2026-12-01').spend.value,100);
});


test('explicit unpaid sheet flag vetoes a stale paid flag in every scope and summary',()=>{
 const now='2026-12-02T14:00:00Z',week='2026-11-30',meta={sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:week,sourceReportingWeekCutoff:'2026-12-06'};
 const make=(n,cost,extra={})=>({code:'fixture-'+n,publisher:'Fixture '+n,campaign:'LOUIS_EXPERIMENTS',sourceTab:'Fixture',sourceRow:n,cost,paid:true,sheetPaid:true,posted:false,trackingUrl:'https://example.com/fixture-'+n,...meta,...extra});
 const rows=[make(1,200),make(2,400),make(3,300,{sheetPaid:false}),make(4,250,{paid:false,sheetPaid:false}),make(5,125,{planned:true})];
 assert.equal(C.paidLedger(rows).known,600);assert.equal(C.financeEntry(rows[2]),null);
 assert.equal(C.financeSpend([{paid:false,cost:999}],{from:week,to:'2026-12-02'}).value,0);
 const a=app({campaigns:[campaign('louis-experiments',rows)]},{now});
 assert.equal(a.periodTotals(week,'2026-12-02').spend.value,600);
 assert.equal(a.periodTotals(week,'2026-12-02').paidPosts.value,0);
 for(const page of ['home','louis-experiments'])for(const p of ['this-week','all-time']){
  const liveOnly=p==='this-week',label=liveOnly?'Live Spend':'Spend';
  const strip=a.pages[page]({view:'tracked',period:p}).body.split('aria-label="Key metrics"')[1].split('</section>')[0];
  const spend=strip.split('<span>'+label+'</span>')[1].match(/class="fv-num"[^>]*>([^<]+)/)[1];
  assert.equal(spend,liveOnly?'$0.00':'$600.00');
 }
});


test('Louis Experiments tracking badges count paid quantities in the selected period, not all bookings',()=>{
 const now='2026-12-02T15:00:00Z',week='2026-11-30',meta={sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:week,sourceReportingWeekCutoff:'2026-12-06'};
 const row=(i,extra={})=>({code:'badge-'+i,campaign:'LOUIS_EXPERIMENTS',sourceTab:'Experiments',sourceRow:i,publisher:'Creator '+i,cost:100,paid:false,posted:false,...meta,...extra});
 const rows=[row(1,{paid:true}),row(2),row(3,{planned:true}),row(4,{paid:true,trackingUrl:'https://example.com/reply',purchasedPosts:6})];
 const a=app({campaigns:[campaign('louis-experiments',rows)]},{now});
 for(const period of ['this-week','all-time']){const h=a.pages['louis-experiments']({view:'untracked',period}).body;assert.match(h,/>Untracked<span class="fv-subnav-n">0<\/span>/);assert.match(h,/>Tracked<span class="fv-subnav-n">0<\/span>/);const card=h.split('<span>Live Posts</span>')[1].split('</button>')[0];assert.match(card,/>0<\/span>/);}
 const last=a.pages['louis-experiments']({view:'untracked',period:'last-week'}).body;assert.match(last,/>Untracked<span class="fv-subnav-n">0<\/span>/);
});

test('click hover breakdowns reconcile to the actual daily and headline totals',()=>{
 const now='2026-12-02T15:00:00Z',date='2026-12-02',meta={sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:'2026-11-30',sourceReportingWeekCutoff:'2026-12-06'};
 const post=(i)=>url(String((BigInt(Date.parse(date+'T08:00:00Z')-1288834974657)<<22n)+BigInt(i)));
 const row=(i,publisher,camp)=>({code:'click-'+i,campaign:camp,sourceTab:camp,sourceRow:i,publisher,trackingUrl:'https://example.com/link'+i,postUrl:post(i),paid:true,posted:true,cost:100,...meta});
 const r1=row(1,'Alpha','GTAQ2'),r2=row(2,'Beta','GTAQ2'),r3=row(3,'Gamma','LOUIS_EXPERIMENTS');
 const ev=(r,clicks)=>({code:r.code,trackingUrl:r.trackingUrl,date,clicks,end:now,at:now});
 const a=app({clickHistoryVersion:2,campaigns:[campaign('gta-qrts',[r1,r2],{clickHistory:[ev(r1,7),ev(r1,7),ev(r2,5)]}),campaign('louis-experiments',[r3],{clickHistory:[ev(r3,4)]})]},{now});
 const home=a.pages.home({view:'tracked',period:'this-week'}).body;
 const d=a.ui.getMeasure('home-chart','clicks').series.find(p=>p.week===date);assert.equal(d.value,16);assert.deepEqual(JSON.parse(JSON.stringify(d.contributors)),[{label:'GTA VI',value:12},{label:'Louis Experiments',value:4}]);assert.match(home,/data-click-breakdown="true" data-reason="GTA VI: 12\nLouis Experiments: 4"/);
 const gta=a.pages['gta-vi']({view:'tracked',period:'this-week'}).body;
 const g=a.ui.getMeasure('gta-chart','clicks').series.find(p=>p.week===date);assert.equal(g.value,12);assert.deepEqual(JSON.parse(JSON.stringify(g.contributors)),[{label:'Alpha',value:7},{label:'Beta',value:5}]);assert.match(gta,/data-click-breakdown="true" data-reason="Alpha: 7\nBeta: 5"/);
 const plot={clientWidth:600,clientHeight:190,innerHTML:''};a.ui.drawChart({querySelector:()=>plot},a.ui.getMeasure('gta-chart','clicks'),'bar');assert.match(plot.innerHTML,/data-click-breakdown="true" data-tip="Alpha: 7\nBeta: 5"/);assert.doesNotMatch(plot.innerHTML,/Human clicks since/);
});


test('all metric and chart hover cards use compact UI values, not diagnostic prose',()=>{
 const a=app({campaigns:[]},{now:'2026-12-02T15:00:00Z'}),reason='Recorded payments only; unpaid bookings and allocations are excluded. '+('Diagnostic detail. '.repeat(20));
 const html=a.ui.strip([{label:'CPC',icon:'cursor',metric:C.M.partial(17.14,reason),format:'money'},{label:'Spend',icon:'wallet',metric:C.M.value(600,{reason}),format:'money'},{label:'Views',icon:'eye',metric:C.M.value(248123),format:'compact'}]);
 assert.deepEqual([...html.matchAll(/data-compact-tip="([^"]+)"/g)].map(x=>x[1]),['Partial data','248,123']);
 assert.match(a.ui.zeroCell(reason),/data-compact-tip="No verified data"/);
 const plot={clientWidth:600,clientHeight:190,innerHTML:''};
 a.ui.drawChart({querySelector:()=>plot},{key:'gained',label:'Daily Views',unit:'Views',title:'Daily Views',period:'Day',weekFrom:'2026-11-30',series:[{week:'2026-12-02',label:'2 Dec',range:'2 Dec 2026',value:248123,extra:reason}]},'bar');
 assert.match(plot.innerHTML,/data-tip="2 Dec 2026\nViews: 248,123"/);assert.doesNotMatch(plot.innerHTML,/Diagnostic detail|Recorded payments/);
});


test('live CPC excludes pending, deleted, unpaid and untracked bookings across dashboard, campaign and account pages',()=>{
 const now='2026-12-02T15:13:00Z',date='2026-12-02',week='2026-11-30',meta={sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:week,sourceReportingWeekCutoff:'2026-12-06'};
 const mk=(i,extra={})=>({code:'live-cpc-'+i,campaign:'LOUIS_EXPERIMENTS',sourceTab:'Experiments',sourceRow:i,publisher:'Same account',paid:true,posted:true,cost:200,trackingUrl:'https://example.com/link'+i,postUrl:url(String((BigInt(Date.parse(date+'T08:00:00Z')-1288834974657)<<22n)+BigInt(i))),...meta,...extra});
 const live=mk(1,{clicks:35}),pending=mk(2,{cost:400,posted:false,postUrl:'',clicks:90}),unpaid=mk(3,{paid:false,clicks:200}),deleted=mk(4,{metricErrorCategory:'not_found',cost:100,clicks:50}),untracked=mk(5,{cost:100,trackingUrl:'',clicks:60});
 const events=[live,pending,unpaid,deleted,untracked].map(r=>({code:r.code,trackingUrl:r.trackingUrl,date,clicks:r.clicks,end:now,at:now}));
 const a=app({clickHistoryVersion:2,campaigns:[campaign('louis-experiments',[live,pending,unpaid,deleted,untracked],{clickHistory:events})]},{now});
 for(const page of ['home','louis-experiments'])for(const period of ['all-time','this-week']){const h=a.pages[page]({view:'tracked',period}).body;assert.match(h.split('<span>CPC</span>')[1].split('</div></div>')[0],/>\$5\.71</);}
 assert.equal(a.dashboardCpc().value,200/35);assert.equal(a.dashboardCpc({from:week,to:date}).value,200/35);assert.equal(a.periodTotals(week,date).spend.value,800);
 const recs=[live,pending,unpaid,deleted,untracked].map(raw=>({raw,parent:'Louis Experiments',platform:'X',type:'Post',account:'Same account',live:raw.posted,clicks:C.M.value(raw.clicks),views:C.M.na('None')}));
 assert.equal(a.accountRows(recs)[0].cpc.value,200/35);assert.equal(C.efficiency([{rows:[live,pending,unpaid,deleted,untracked]}]).cpc.value,200/35);
});


test('live spend is limited to This Week on Dashboard and campaigns; historical periods retain all paid costs',()=>{
 const now='2026-12-02T15:30:00Z',date='2026-12-02',week='2026-11-30';
 const meta={sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:week,sourceReportingWeekCutoff:'2026-12-06'};
 const post=(i)=>'https://x.com/publisher'+i+'/status/'+String((BigInt(Date.parse(date+'T08:00:00Z')-1288834974657)<<22n)+BigInt(i));
 const mk=(i,extra={})=>({code:'live-only-'+i,campaign:'LOUIS_EXPERIMENTS',sourceTab:'Experiments',sourceRow:i,publisher:'Publisher '+i,paid:true,posted:true,cost:200,trackingUrl:'https://example.com/live-'+i,postUrl:post(i),clicks:35,views:100,metricAt:now,...meta,...extra});
 const live=mk(1),pending=mk(2,{cost:400,posted:false,postUrl:'',clicks:90}),unpaid=mk(3,{paid:false,clicks:200}),deleted=mk(4,{metricErrorCategory:'not_found',cost:100,clicks:50}),untracked=mk(5,{cost:100,trackingUrl:'',views:50});
 const rows=[live,pending,unpaid,deleted,untracked],ev=r=>({code:r.code,trackingUrl:r.trackingUrl,date,clicks:r.clicks,end:now,at:now});
 const ov={clickHistoryVersion:2,campaigns:[campaign('louis-experiments',rows,{clickHistory:rows.map(ev)})]};
 const a=app(ov,{now});
 for(const page of ['home','louis-experiments'])for(const period of ['all-time','this-week'])for(const view of ['overview','tracked','untracked']){
   const strip=a.pages[page]({view,period}).body.split('aria-label="Key metrics"')[1].split('</section>')[0];
   const v=label=>strip.split('<span>'+label+'</span>')[1].match(/class="fv-num"[^>]*>([^<]+)/)[1];
   const liveOnly=period==='this-week';
   assert.equal(v(liveOnly?'Live Spend':'Spend'),view==='tracked'?(liveOnly?'$200.00':'$700.00'):view==='untracked'?'$100.00':liveOnly?'$300.00':'$800.00');
   assert.equal(v('Live Posts'),view==='overview'?'2':'1');
   assert.equal(v('Clicks'),view==='untracked'?'0':'35');
   assert.equal(v('CPC'),view==='untracked'?'$0.00':'$5.71');
 }
 assert.equal(a.periodTotals(week,date).spend.value,800);assert.equal(C.paidLedger(rows).known,800);
 const pkg=mk(6,{format:'reply-package',purchasedPosts:6,publishedReplyCount:3,cost:400,postUrls:[post(6),post(7),post(8)],clicks:30});
 const b=app({clickHistoryVersion:2,campaigns:[campaign('louis-experiments',[pkg,pending],{clickHistory:[ev(pkg),ev(pending)]})]},{now});
 for(const period of ['all-time','this-week']){const strip=b.pages['louis-experiments']({view:'tracked',period}).body.split('aria-label="Key metrics"')[1].split('</section>')[0];assert.match(strip,period==='all-time'?/>\$800\.00</:/>\$200\.00</);assert.match(strip,/>\$6\.67</);assert.match(strip.split('<span>Live Posts</span>')[1],/>3<\/span>/);}
});


test('Last Week uses full confirmed payments while current-week campaigns use Live Spend',()=>{
 const now='2026-12-02T15:30:00Z',date='2026-11-27';
 const row={code:'prior-paid',campaign:'LOUIS_EXPERIMENTS',sourceTab:'Experiments',sourceRow:8,publisher:'Paid pending',paid:true,sheetPaid:true,posted:false,cost:250,trackingUrl:'https://example.com/paid',paidAt:date};
 const unpaid={...row,code:'prior-unpaid',sourceRow:9,publisher:'Unpaid',cost:900,paid:false,sheetPaid:false};
 const a=app({campaigns:[campaign('louis-experiments',[row,unpaid])]},{now});
 for(const page of ['home','louis-experiments']){
  const strip=a.pages[page]({view:'tracked',period:'last-week'}).body.split('aria-label="Key metrics"')[1].split('</section>')[0];
  assert.equal(strip.split('<span>Spend</span>')[1].match(/class="fv-num"[^>]*>([^<]+)/)[1],'$250.00');
  assert.doesNotMatch(strip,/<span>Live Spend<\/span>/);
 }
});
