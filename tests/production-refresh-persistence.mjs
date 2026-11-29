import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base='https://elegant-swan-98c20a.netlify.app',endpoint=base+'/.netlify/functions/tracker-refresh';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const expectedRelease=process.env.EXPECTED_RELEASE||'v1.10';
const releaseMarker='id="fvReleaseVersion">'+expectedRelease+'</span>';
const auditEndpoint=base+'/.netlify/functions/campaign-overview?view-audit=1&detail=1&through=2026-11-29';
async function audit(label){
 const res=await fetch(auditEndpoint,{cache:'no-store',signal:AbortSignal.timeout(90000)});
 assert.ok(res.ok,label+' audit HTTP '+res.status);const d=await res.json();
 assert.ok(d.ok&&!d.stale&&d.results?.dashboard,label+' live audit available');
 assert.ok(Object.values(d.sourceHealth).every(s=>s.ok),label+' all six source feeds healthy');
 for(const [key,periods] of Object.entries(d.results))for(const period of periods){
  assert.equal(period.value,period.reconciledChartViews,label+' '+key+' chart/KPI reconciliation');
  assert.ok(Array.isArray(period.postsMeasured),label+' detailed post readings');
  const seen=new Set();let sum=0;
  for(const x of period.postsMeasured){
   assert.ok(!seen.has(x.id),label+' unique status ID per scope');seen.add(x.id);
   assert.ok(Number.isFinite(Date.parse(x.baselineAt))&&Number.isFinite(Date.parse(x.lastAt))&&Date.parse(x.lastAt)>=Date.parse(x.baselineAt),label+' observation times');
   assert.equal(x.gain,Math.max(0,x.lastViews-x.baseline),label+' individual arithmetic '+x.id);
   sum+=x.gain;
  }
  if(period.value!==null)assert.equal(sum,period.value,label+' independently recalculated post sum');
  if(period.value!==null)assert.equal(period.dailyMeasuredViews+period.undatedOrAdjustment,period.value,label+' '+key+' exact daily reconciliation');
 }
 for(let i=0;i<2;i++){
  const v=k=>d.results[k][i].value??0;
  assert.equal(v('gta-vi'),v('gta-qrts')+v('gta-originals')+v('viral-qrts'),label+' GTA VI includes Mandy exactly once');
  assert.equal(v('dashboard'),v('gta-vi')+v('x-articles')+v('of-terms')+v('guru-rts'),label+' disjoint campaign view totals');
 }
 console.log('LIVE VIEW AUDIT '+label+' '+JSON.stringify({checkedAt:d.checkedAt,results:Object.fromEntries(Object.entries(d.results).map(([k,ps])=>[k,ps.map(p=>({value:p.value,measured:p.measured,missing:p.missing,dailyMeasuredViews:p.dailyMeasuredViews,undatedOrAdjustment:p.undatedOrAdjustment}))]))}));
 return d;
}
const busy=j=>j&&['queued','running'].includes(j.state);
async function status(){const r=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error('Refresh API '+r.status);return (await r.json()).refresh;}
let ready=false;
for(let i=0;i<50;i++){try{const r=await fetch(base+'/?qa='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(10000)});if((await r.text()).includes(releaseMarker)){await status();ready=true;break;}}catch{}await pause(3000);}
assert.ok(ready,'new production version and refresh endpoint available');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
let ctx,page,posts=0;
async function open(hash){
 ctx=await browser.newContext({viewport:{width:430,height:932},isMobile:true,hasTouch:true});
 await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.href===endpoint&&r.request().method()==='POST')posts++;return (u.origin===base&&!/^\/(?:r|s|of|p)\//.test(u.pathname))||u.hostname==='fonts.googleapis.com'||u.hostname.endsWith('gstatic.com')?r.continue():r.abort();});
 page=await ctx.newPage();await page.goto(base+'/#'+hash,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.FanvueApp&&document.querySelector('#fvRefresh')&&!document.querySelector('#fvRefresh').hidden);
}
// Reconcile the live v1.3 finance policy before and after Refresh All.
async function checkReporting(label){
 await page.waitForFunction(()=>window.FanvueCore&&window.FanvuePaymentDates&&window.XTrackerCampaignReporting?.getData?.()?.campaigns?.some(c=>c.id==='gta-mandy'&&c.rows?.length),{},{timeout:90000});
 const info=await page.evaluate(()=>{
  const C=window.FanvueCore,P=window.FanvuePaymentDates,A=window.FanvueApp.reporting;
  const ov=P.applyPaymentDates(window.XTrackerCampaignReporting.getData()),cs=ov.campaigns;
  const ranges=[{from:'2026-11-16',to:'2026-11-22'},{from:'2026-11-23',to:'2026-11-29'}];
  const tabWeek=new Map([[1700251126,1],[697482283,1],[1636113127,1],[1074485134,0],[1589347864,1],[510249882,0]]);
  const names=new Map([['X Accounts 17 (Mandy QRTs)',1],['X Accounts 16 (GTA VI QRTs)',1],['X Accounts 15 (GTA VI QRTs)',1],['X Accounts 14 (GTA VI V2)',0],['IG Accounts 3 (GTA VI)',1],['X Accounts 13 (OF Terms)',0]]);
  const rows=(ids)=>cs.filter(c=>ids.includes(c.id)).flatMap(c=>c.id==='guru-rts'?c.paidReposts||[]:c.rows||[]);
  const gta=rows(['gta-qrts','gta-originals','gta-mandy','gta-instagram']),mandy=rows(['gta-mandy']),of=rows(['of-terms']),guru=rows(['guru-rts']),article=rows(['x-articles','article-rts']);
  const sum=(rs,gta=false)=>rs.reduce((n,r)=>n+(Number.isFinite(Number(r.cost))&&(gta||r.paid===true&&r.planned!==true)?Number(r.cost):0),0);
  const week=r=>tabWeek.get(Number(r.sourceGid))??names.get(r.sourceTab);
  const expectedGta=ranges.map((_,i)=>sum(gta.filter(r=>week(r)===i),true));
  const expectedMandy=ranges.map((_,i)=>sum(mandy.filter(r=>week(r)===i),true));
  const expectedOf=ranges.map((_,i)=>sum(of.filter(r=>week(r)===i)));
  const expectedGuru=[0,sum([...guru,...article.filter(r=>r.sourceTab==='X Accounts 11 (Article RTs)')].filter(r=>r.paid===true&&(!P.paymentDay(r.paidAt)||P.paymentDay(r.paidAt)<='2026-11-29')))];
  const totals=(rs,gta=false)=>ranges.map(p=>C.financeSpend(rs.map(r=>C.financeEntry(r,gta)),p).value);
  // Independent expected counts: a sheet-posted placement counts in its
  // assigned campaign week, otherwise use the original publication date.
  const postCount=(rs,p,allowGta=false,original=false)=>{
   const ids=new Set();
   for(const r of rs){
    if(r.posted!==true||(!original&&r.paid!==true&&!(allowGta&&Number(r.cost)>0))||r.platform==='instagram')continue;
    const links=r.postUrls?.length?r.postUrls:[r.postUrl],postIds=[...new Set([...links.map(u=>C.postId(u)),...Object.keys(r.postViews||{})].filter(Boolean))];
    const fixed=original?undefined:week(r),assigned=fixed===undefined?'':ranges[fixed].from;
    if(!postIds.length&&assigned&&r.sourceRow&&r.sourceTab){if(assigned>=p.from&&assigned<=p.to)ids.add('sheet:'+r.sourceTab+':'+r.sourceRow);continue;}
    for(const id of postIds){
      let day=assigned;try{if(!day)day=C.londonDay(Number((BigInt(id)>>22n)+1288834974657n));}catch{}
      if(day>=p.from&&day<=p.to)ids.add(id);
    }
   }
   return ids;
  };
  const ownArticles=rows(['x-articles']),guruOriginals=cs.find(c=>c.id==='guru-rts')?.rows||[];
  const expectedRtCount=p=>guru.filter(r=>r.paid===true&&r.planned!==true&&r.reportingWeekStart>=p.from&&r.reportingWeekStart<=p.to).reduce((n,r)=>n+(Number(r.purchasedPosts)||1),0);
  const expectedPosts={gta:ranges.map(p=>postCount(gta,p,true).size),mandy:ranges.map(p=>postCount(mandy,p,true).size),of:ranges.map(p=>postCount(of,p).size),articles:ranges.map(p=>postCount(ownArticles,p).size),guru:ranges.map(expectedRtCount),
   dashboard:ranges.map(p=>new Set([...postCount(gta,p,true),...postCount(of,p),...postCount(ownArticles,p)]).size+expectedRtCount(p))};
  // Independently reconcile Guru's displayed original-post engagement against
  // the actual source snapshot counters, not against zero weekly deltas.
  const latestOriginals=(to)=>{
   let likes=0,views=0,interactions=0,hasLikes=0,complete=0;
   const valid=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0;
   const ids=new Set(),snapshots=new Map();
   for(const row of guruOriginals){
    const id=String(row.id||C.postId(row.postUrl)||'');if(!id)continue;
    ids.add(id);
    const entries=[...(row.history||[]),{...row,at:row.metricAt||row.at}];
    snapshots.set(id,[...(snapshots.get(id)||[]),...entries]);
   }
   for(const h of cs.find(c=>c.id==='guru-rts')?.history||[]){
    const id=String(h.postId||h.id||h.tweet_id||'');
    if(ids.has(id))snapshots.get(id).push(h);
   }
   for(const id of ids){
    const merged=new Map();
    for(const h of snapshots.get(id)){
     const at=Date.parse(h.at);if(!Number.isFinite(at)||C.londonDay(at)>to)continue;
     const item=merged.get(at)||{at};for(const k of ['views','likes','reposts','replies'])if(valid(h[k]))item[k]=Number(h[k]);merged.set(at,item);
    }
    const values=[...merged.values()].sort((a,b)=>b.at-a.at);
    const l=values.find(x=>valid(x.likes)),m=values.find(x=>['views','likes','reposts','replies'].every(k=>valid(x[k])));
    if(l){likes+=l.likes;hasLikes++;}
    if(m){views+=m.views;interactions+=m.likes+m.reposts+m.replies;complete++;}
   }
   return {likes:hasLikes?likes:null,engagementRate:complete&&views>0?100*interactions/views:null,views,interactions,complete,hasLikes};
  };
  const expectedEngagement=ranges.map(p=>latestOriginals(p.to));
  return {version:document.querySelector('#fvReleaseVersion')?.textContent,checkedAt:ov.checkedAt,expectedPosts,expectedEngagement,
   dashboardPosts:ranges.map(p=>A.periodTotals(p.from,p.to).posts.value),
   expected:{gta:expectedGta,mandy:expectedMandy,of:expectedOf,guru:expectedGuru,articles:[0,0]},
   actual:{gta:totals(gta,true),mandy:totals(mandy,true),of:totals(of),guru:totals(guru),articles:totals(article)},
   dashboard:ranges.map(p=>A.periodTotals(p.from,p.to).spend.value),
   planned:gta.filter(r=>r.planned===true||r.paid!==true).reduce((n,r)=>n+(Number(r.cost)||0),0),
   missing:cs.filter(c=>c.id.startsWith('gta-')||['of-terms','guru-rts','x-articles','article-rts'].includes(c.id)).filter(c=>c.unavailable===true).map(c=>c.id),
   tabs:[...new Set([...gta,...of].filter(r=>week(r)!==undefined).map(r=>r.sourceTab||String(r.sourceGid)))]};
 });
 console.log('LIVE v1.8 finance, posts, Guru RTs and engagement '+label+' '+JSON.stringify(info));
 assert.equal(info.version,expectedRelease);
 assert.equal(info.tabs.length,6,'all six confirmed source tabs present');
 assert.deepEqual(info.missing,[],'all reporting sources available');
 for(const k of ['gta','mandy','of','guru','articles'])assert.deepEqual(info.actual[k],info.expected[k],label+' '+k+' exact source-week reconciliation');
 assert.deepEqual(info.dashboard,info.actual.gta.map((n,i)=>n+info.actual.of[i]+info.actual.guru[i]+info.actual.articles[i]),label+' dashboard does not double-count Mandy');
 assert.deepEqual(info.dashboardPosts,info.expectedPosts.dashboard,label+' Dashboard post count reconciles with source-tab publication records');
 const dates=await page.evaluate(()=>{const C=window.FanvueCore,day=C.londonDay(Date.now());return C.weekStart(day)});
 if(dates==='2026-11-23'){
  for(const [route,key] of [['gta-vi','gta'],['viral-qrts','mandy'],['of-terms','of'],['x-articles','articles'],['guru-promotion','guru']]){
   await page.evaluate(route=>{location.hash=route},route);
   await page.waitForFunction(()=>document.querySelectorAll('#fvPage>.fv-kpi-periods [data-period]').length===3);
   for(const [period,i] of [['last-week',0],['this-week',1]]){
    await page.locator('#fvPage>.fv-kpi-periods [data-period="'+period+'"]').click();
    const cards=await page.locator('#fvPage>.fv-strip .fv-metric').evaluateAll(es=>Object.fromEntries(es.map(e=>[e.querySelector('.fv-metric-label>span:last-child')?.textContent,e.querySelector('.fv-num')?.textContent])));
    assert.equal(Number(cards.Spend?.replace(/[$,]/g,'')),info.expected[key][i],label+' '+route+' '+period+' display spend');
    assert.ok('Views' in cards&&!('Views Gained' in cards),label+' standard Views label');
    assert.equal(Number(cards[key==='guru'?'RTs':'New Posts']?.replace(/,/g,'')),info.expectedPosts[key][i],label+' '+route+' '+period+' New Posts matches source records');
    if(key==='guru'){
      assert.deepEqual(Object.keys(cards),['Likes','Views','Spend','Engagement Rate','RTs']);
      const expected=info.expectedEngagement[i];assert.ok(expected.likes>0&&expected.engagementRate>0,'Guru source provides real nonzero original-post engagement');
      assert.equal(Number(cards.Likes?.replace(/,/g,'')),expected.likes,label+' Guru Likes matches original-post counters');
      assert.equal(cards['Engagement Rate'],expected.engagementRate.toFixed(2)+'%',label+' Guru Engagement Rate matches original-post counters');
      console.log('LIVE Guru '+label+' '+period+' '+JSON.stringify(cards));
    }
   }
  }
 }
 // Sweep each live reporting view in all three periods. Reconcile the
 // headline ratio using displayed values, and log every displayed KPI.
 const views=['gta-vi','gta-vi/lucia','gta-vi/mandy','viral-qrts','x-articles','x-articles/articles','x-articles/rts','of-terms','guru-promotion','discord'];
 for(const route of views){
  await page.evaluate(route=>{location.hash=route},route);
  await page.waitForFunction(()=>document.querySelectorAll('#fvPage>.fv-kpi-periods [data-period]').length===3);
  for(const period of ['last-week','all-time','this-week']){
   await page.locator('#fvPage>.fv-kpi-periods [data-period="'+period+'"]').click();
   await page.waitForFunction(p=>document.querySelector('#fvPage>.fv-kpi-periods [aria-pressed="true"]')?.dataset.period===p,period);
   const cards=await page.locator('#fvPage>.fv-strip .fv-metric').evaluateAll(es=>Object.fromEntries(es.map(e=>[e.querySelector('.fv-metric-label>span:last-child')?.textContent,e.querySelector('.fv-num')?.textContent])));
   const parse=s=>Number(String(s||'').replace(/[$,%]/g,''));
   const special=route==='discord'||route==='x-articles/rts';
   assert.equal(Object.keys(cards).length,special?4:5,route+' KPI count');
   assert.ok(!('Views Gained' in cards),route+' standard Views label');
   if(!special&&route!=='guru-promotion'){
    assert.deepEqual(Object.keys(cards),['Clicks','Views','Spend','CPC',period==='all-time'?'Posts':'New Posts']);
    const [cost,clicks,cpc]=[cards.Spend,cards.Clicks,cards.CPC].map(parse);
    assert.ok(Math.abs(cpc-(clicks>0?cost/clicks:0))<=.005001,route+' '+period+' displayed CPC');
   }
   if(route==='guru-promotion'){
    assert.deepEqual(Object.keys(cards),['Likes','Views','Spend','Engagement Rate','RTs']);
    await page.locator('#fvPage>.fv-strip [data-posts-chart="guru-chart"]').click();
    await page.waitForSelector('#guru-chart-posts');
    assert.match(await page.locator('#guru-chart-posts-t').textContent(),/RT Breakdown/);
    const breakdown=await page.locator('#guru-chart-posts').textContent();
    assert.doesNotMatch(breakdown,/Posted\?|Published|Not confirmed/);
    await page.locator('select[data-chart-measure="guru-chart"]').selectOption('gained');
   }
   const scope={'gta-vi':'gta-vi','gta-vi/mandy':'viral-qrts','viral-qrts':'viral-qrts','x-articles':'x-articles','of-terms':'of-terms','guru-promotion':'guru-rts'}[route];
   if(scope&&period!=='all-time'){
    const view=await page.evaluate(({scope,period})=>{
     const C=window.FanvueCore,ov=window.XTrackerCampaignReporting.getData();
     const m=C.campaignViewAudit(ov,{through:C.londonDay(Date.now()),detail:true}).results[scope][period==='last-week'?0:1];
     const node=[...document.querySelectorAll('#fvPage>.fv-strip .fv-metric')].find(e=>e.querySelector('.fv-metric-label>span:last-child')?.textContent==='Views');
     const value=node?.querySelector('.fv-metric-value'),shown=value?.querySelector('.fv-num')?.textContent||'';
     const reason=value?.getAttribute('data-reason')||'',exact=reason.match(/Exact: ([\d,]+)/)?.[1];
     return {expected:m.value,actual:Number((exact||shown).replace(/,/g,'')),shown,reason,independent:m.postsMeasured.reduce((n,p)=>n+Math.max(0,p.lastViews-p.baseline),0)};
    },{scope,period});
    if(view.expected!==null){assert.equal(view.expected,view.independent,route+' independent post sum');assert.equal(view.actual,view.expected,label+' '+route+' '+period+' exact displayed views');}
    console.log('LIVE VIEW DISPLAY '+label+' '+route+' '+period+' '+JSON.stringify(view));
   }
   console.log('LIVE KPI '+label+' '+route+' '+period+' '+JSON.stringify(cards));
  }
 }
 await page.evaluate(()=>{location.hash='all-accounts'});
 await page.waitForFunction(()=>document.querySelector('#acc-table .fv-account-plain'));
 console.log('LIVE Accounts '+label+' '+await page.locator('#acc-table .fv-row').count()+' rows');
 await page.evaluate(()=>{location.hash='home'});
 await page.waitForSelector('#fvPage.fv-dashboard-layout');
 return info;
}
try{
 let old=await status();
 for(let i=0;busy(old)&&i<120;i++){await pause(2500);old=await status();}
 assert.ok(!busy(old),'no overlapping production refresh before test');
 await open('home');
 const beforeAudit=await audit('before refresh');
 const before=await checkReporting('before refresh');
 await page.waitForFunction(()=>!document.querySelector('#fvRefresh').disabled,{},{timeout:90000});
 const responsePromise=page.waitForResponse(r=>r.url()===endpoint&&r.request().method()==='POST');
 await page.locator('#fvRefresh').click();
 const response=await responsePromise;assert.ok(response.ok());const job=(await response.json()).refresh;
 assert.equal(job.scope,'all');assert.ok(job.id);assert.equal(posts,1);
 console.log('LIVE refresh accepted '+JSON.stringify({id:job.id,scope:job.scope,state:job.state,completed:job.completed,total:job.total}));
 await page.evaluate(()=>{location.hash='gta-vi';});
 await page.waitForFunction(()=>location.hash==='#gta-vi'&&document.querySelector('#fvTitle')?.textContent==='GTA VI');
 await ctx.close();ctx=null;
 let detached=await status();assert.equal(detached.id,job.id);
 console.log('LIVE after all tabs closed '+JSON.stringify({id:detached.id,state:detached.state,completed:detached.completed}));
 await pause(3500);
 await open('viral-qrts');
 const resumed=await status();assert.equal(resumed.id,job.id);
 if(busy(resumed))await page.waitForFunction(()=>!document.querySelector('#fvRefreshProgress').hidden&&document.querySelector('#fvRefresh').disabled,{},{timeout:30000});
 assert.equal(posts,1,'reopening does not submit another refresh');
 await page.reload({waitUntil:'domcontentloaded'});
 const afterReload=await status();assert.equal(afterReload.id,job.id);
 assert.equal(posts,1,'browser reload does not resubmit');
 await ctx.close();ctx=null;
 const deadline=Date.now()+850000;let final;
 do{final=await status();assert.equal(final.id,job.id);if(!busy(final))break;await pause(2500);}while(Date.now()<deadline);
 assert.ok(!busy(final),'server completes even with every browser tab closed');
 assert.equal(final.completed,final.total,'all source operations settled');
 assert.equal(final.total,6);
 assert.equal(final.state,'complete','Refresh All must succeed, not merely settle: '+JSON.stringify(final.issues));
 assert.deepEqual(final.issues,[],'no failed sources');
 console.log('LIVE terminal job '+JSON.stringify({id:final.id,state:final.state,completed:final.completed,total:final.total,issues:final.issues,done:final.done}));
 await open('home');
 await page.waitForFunction(()=>document.querySelector('#fvRefreshProgress').hidden&&!document.querySelector('#fvRefresh').disabled&&document.querySelector('#fvRefreshCount').textContent==='',{},{timeout:120000});
 const afterAudit=await audit('after refresh');
 assert.ok(Date.parse(afterAudit.checkedAt)>=Date.parse(beforeAudit.checkedAt),'overview timestamp must not regress');
 const after=await checkReporting('after refresh and fresh browser context');
 assert.ok(Date.parse(after.checkedAt)>=Date.parse(before.checkedAt),'fresh cache timestamp does not regress');
 assert.equal(posts,1,'completion rehydration is read-only');
 console.log('PASS live refresh continued through navigation, full tab closure, reopening, browser reload and detached completion');
}finally{if(ctx)await ctx.close();await browser.close();}
