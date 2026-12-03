// Read-only audit of the actual deployed reporting UI, shared snapshot and arithmetic.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {pageRelease,sameRelease} from './production-release.mjs';
import {renderReporting,headline,numeric} from './reporting-render-harness.mjs';
const base='https://elegant-swan-98c20a.netlify.app',expected=process.env.GITHUB_SHA;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let snapshot;
for(let i=0;i<90;i++){
 try{
  const [h,r]=await Promise.all([fetch(base+'/?audit_release='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(20000)}),fetch(base+'/.netlify/functions/tracker-snapshot',{cache:'no-store',signal:AbortSignal.timeout(25000)})]);
  if(h.ok&&r.ok){const p=pageRelease(await h.text()),d=await r.json();if(sameRelease(p,d,expected)){snapshot=d;break;}}
 }catch{}
 await sleep(3000);
}
assert.ok(snapshot?.feeds.overview?.data?.ok,'Expected live release/snapshot unavailable');
for(const name of ['overview','members','clicks'])assert.ok(snapshot.feeds[name]?.available&&snapshot.feeds[name]?.data?.ok&&snapshot.feeds[name]?.revision,name+' shared feed available');
const ov=snapshot.feeds.overview.data,discord={members:snapshot.feeds.members.data,clicks:snapshot.feeds.clicks.data};
const {api,C,normalize,ui}=renderReporting(ov,{now:snapshot.serverNow,discord});
const normalized=normalize(ov),today=C.londonDay(snapshot.serverNow),monday=C.weekStart(today),prior=C.addDays(monday,-1);
const sources={
 'gta-vi':['gta-qrts','gta-originals','gta-mandy','gta-instagram'],
 'x-articles':['x-articles','article-rts'],
 'of-terms':['of-terms'],
 'guru-promotion':['guru-rts'],
 'louis-experiments':['louis-experiments']
};
sources.home=Object.values(sources).flat();
const charts={'home':'home-chart','gta-vi':'gta-chart','x-articles':'xa-chart','of-terms':'of-chart','guru-promotion':'guru-chart','louis-experiments':'experiments-chart'};
const ranges={'all-time':null,'this-week':{from:monday,to:today},'last-week':{from:C.addDays(monday,-7),to:prior}};
const views=['overview','tracked','untracked'],periods=Object.keys(ranges);
const close=(a,b,msg,tolerance=.011)=>assert.ok(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tolerance,msg+': '+a+' != '+b);
const tracked=r=>{try{return new URL(r.trackingUrl).protocol==='https:';}catch{return false;}};
const isPaid=r=>r.paid===true&&r.sheetPaid!==false&&r.planned!==true;
const isLive=r=>r.posted===true&&r.deleted!==true&&!/not_found/i.test(r.metricErrorCategory||'')&&!/HTTP 404/.test(r.metricError||'');
const ids=r=>[...new Set((r.postUrls?.length?r.postUrls:[r.postUrl]).map(C.postId).filter(Boolean))];
const fraction=(r,to)=>{
 if(!isLive(r))return 0;
 if(r.format!=='reply-package')return 1;
 const n=C.num(r.purchasedPosts??r.packageTarget);if(!n||n<=0)return 0;
 const p=ids(r),qty=to&&p.length?p.filter(id=>C.londonDay(C.xPublicationTime(id))<=to).length:(C.num(r.publishedReplyCount)??p.length);
 return Math.max(0,Math.min(n,qty))/n;
};
const rowAmount=(e,p)=>{
 if(!p)return e.cost;
 const inside=d=>d&&d>=p.from&&d<=p.to&&!(e.noSpendWeeks||[]).includes(C.weekStart(d));
 if(e.reportingWeek)return inside(e.reportingWeek)?e.cost:0;
 const confirmed=e.day?e.amount??e.cost:0,remainder=Math.max(0,e.cost-confirmed);
 return (inside(e.day)?confirmed:0)+(inside(e.assumedDay)?remainder:0);
};
const getRows=page=>sources[page].flatMap(id=>{const c=normalized.campaigns.find(x=>x.id===id);return (id==='guru-rts'?c?.paidReposts:c?.rows)||[];});
const ledger=(page,scope,period)=>{
 const seen=new Set(),p=ranges[period],live=period==='this-week';let sum=0,missing=0;
 for(const r of getRows(page)){
  if(!isPaid(r)||scope!=='overview'&&tracked(r)!==(scope==='tracked'))continue;
  const fixed=r.format==='reply-package'&&r.campaign==='LOUIS_EXPERIMENTS';
  const f=live&&!fixed?fraction(r,p.to):1;if(!f)continue;
  if(live&&!fixed&&r.postedAt&&C.validDay(String(r.postedAt).slice(0,10))&&String(r.postedAt).slice(0,10)>p.to)continue;
  const e=C.financeEntry(r);if(!e)continue;
  if(e.key&&seen.has(e.key))continue;if(e.key)seen.add(e.key);
  if(e.cost===null){missing++;continue;}
  sum+=rowAmount(e,p)*f;
 }
 return {cost:Math.round(sum*100)/100,missing};
};
const audit={},failures=[];
const check=(name,fn)=>{try{fn();}catch(e){failures.push(name+': '+e.message);}};
const sumSeries=m=>m.series.reduce((n,r)=>n+(C.num(r.value)||0),0);
for(const page of Object.keys(sources))for(const period of periods)for(const view of views){
 const key=page+' '+period+' '+view,p=ranges[period],live=period==='this-week',body=api.pages[page]({view,period}).body,c=headline(body),label=live?'Live Spend':'Paid Spend',count=page==='guru-promotion'?(live?'Live RTs':'Paid RTs'):'Live Posts',e=ledger(page,view,period);
 audit[key]={spend:c[label],clicks:c.Clicks,views:c.Views,cpc:c.CPC,posts:c[count],missingCosts:e.missing};
 check(key+' spend',()=>{assert.equal(c[live?'Paid Spend':'Live Spend'],undefined);assert.equal(c.Spend,undefined);close(numeric(c[label]),e.cost,'independent paid ledger');});
 check(key+' conversion panel',()=>{assert.match(body,/aria-label="Conversions"/);for(const name of ['Signups','KYC','Earning Creators'])assert.ok(body.includes(name),name);assert.doesNotMatch(body,/is-placement-list|is-summary|fv-account-history/);});
 check(key+' CPC',()=>{const x=body.match(/data-cpc-cost="([^"]+)" data-cpc-clicks="([^"]+)"/);if(x)close(numeric(c.CPC),Number(x[1])/Number(x[2]),'matched CPC',.005000001);});
 if(p){
  const m=ui.getMeasure(charts[page],'clicks');
  if(m&&c.Clicks!==undefined&&/^\d[\d,]*$/.test(c.Clicks))check(key+' clicks vs chart',()=>close(numeric(c.Clicks),sumSeries(m),'dated clicks',0));
  const posts=ui.getMeasure(charts[page],'posts');
  if(posts&&c[count]!==undefined)check(key+' post count vs chart',()=>close(numeric(c[count]),sumSeries(posts),'same paid/delivery scope',0));
  const viewsMetric=ui.getMeasure(charts[page],'gained');
  if(viewsMetric&&c.Views!==undefined&&/^\d/.test(c.Views))check(key+' weekly views vs chart',()=>assert.equal(c.Views,C.compact(sumSeries(viewsMetric))));
 }
 if(page==='louis-experiments'||page==='guru-promotion')check(key+' badges',()=>{
  if(view==='overview')return;
  const badge=body.match(new RegExp('>'+ (view==='tracked'?'Tracked':'Untracked')+'<span class="fv-subnav-n">([\\d,]+)<\\/span>'));
  assert.ok(badge,'badge exists');assert.equal(numeric(badge[1]),numeric(c[count]));
 });
}
for(const page of Object.keys(sources))for(const period of periods)check(page+' '+period+' scope reconciliation',()=>{
 const get=view=>numeric(audit[page+' '+period+' '+view].spend);
 close(get('overview'),get('tracked')+get('untracked'),'overview = tracked + untracked');
});
for(const period of periods)for(const view of views)check('campaign reconciliation '+period+' '+view,()=>{
 close(numeric(audit['home '+period+' '+view].spend),Object.keys(sources).filter(k=>k!=='home').reduce((n,k)=>n+numeric(audit[k+' '+period+' '+view].spend),0),'Dashboard = five campaigns');
});
const windows={};
for(const period of periods){
 const body=api.pages.home({view:'tracked',period}).body,stat=api.discordStats(monday,today,C.addDays(monday,-7),prior)[period==='all-time'?'all':period==='this-week'?'week':'last'];
 const end=period==='last-week'?prior:today;
 const checked=C.londonDay(discord.clicks.checkedAt)||end;
 const vals=[1,7,30].map(n=>Object.entries(discord.clicks.days||{}).filter(([d,v])=>d>=C.addDays(end,1-n)&&d<=end&&d<=checked&&Number.isSafeInteger(v)&&v>=0).reduce((a,[,v])=>a+v,0));
 const labels=['Daily Clicks','7-Day Clicks','30-Day Clicks'],keys=['dailyCourseClicks','weeklyCourseClicks','monthlyCourseClicks'];
 check('Discord '+period,()=>{
  assert.ok(vals[0]<=vals[1]&&vals[1]<=vals[2],'nested non-negative windows');
  for(let i=0;i<3;i++){assert.equal(stat[keys[i]].value,vals[i]);assert.ok(body.includes('<span>'+labels[i]+'</span>'));if(vals[i]>0)assert.ok(body.includes('>'+C.signed(vals[i])+'</span>'));}
 });
 windows[period]=vals;
}
console.log('SNAPSHOT '+snapshot.feeds.overview.checkedAt+'; 54 campaign/scope/period combinations; 3 shared feeds');
console.log('LEDGER '+JSON.stringify(audit));
console.log('DISCORD '+JSON.stringify(windows));
console.log('ARITHMETIC FAILURES '+JSON.stringify(failures));
// The actual deployed JavaScript/CSS is exercised in a real browser. Freeze one
// real server revision to compare both devices without timing-dependent drift.
// Do not click tracking links, trigger refresh jobs, or log publisher data.
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
const layouts=[],browserFailures=[],routeCards={};
const frozen=structuredClone(snapshot);for(const f of Object.values(frozen.feeds))f.refreshDue=false;
const names={'home':'Dashboard','gta-vi':'GTA VI','x-articles':'X Articles','of-terms':'OF Terms','guru-promotion':'Guru RTs','louis-experiments':'Louis Experiments','discord':'Discord','all-accounts':'Accounts'};
try{
 for(const width of [1440,1024,430,390,375,320]){
  const context=await browser.newContext({viewport:{width,height:width<768?844:900},isMobile:width<768,hasTouch:width<768,deviceScaleFactor:1});
  await context.addInitScript(()=>{try{if(window.top!==window||sessionStorage.getItem('qa-seeded'))return;sessionStorage.setItem('qa-seeded','1');localStorage.setItem('xtracker-dashboard-cache-v1',JSON.stringify({ok:true,clicks:9999999}));localStorage.setItem('xtracker-last-good-v2:discord-members',JSON.stringify({ok:true,latest:{memberCount:9999999}}));}catch{}});
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin===base&&u.pathname==='/.netlify/functions/tracker-snapshot')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(frozen)});
   if(u.origin===base&&u.pathname==='/.netlify/functions/tracker-refresh')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,deployment:snapshot.deployment,refresh:null})});
   if(u.origin===base&&!/^\/(?:r|s|of)\//.test(u.pathname)&&route.request().method()==='GET')return route.continue();
   if(u.protocol==='https:'&&['fonts.googleapis.com','fonts.gstatic.com'].includes(u.hostname))return route.continue();
   return route.abort();
  });
  const page=await context.newPage();let errors=0;page.on('pageerror',()=>errors++);
  const open=async key=>{
   await page.evaluate(k=>window.FanvueApp.go(k),key);
   await page.waitForFunction(name=>document.querySelector('#fvTitle')?.textContent===name&&document.querySelector('#fvPage')?.children.length>0,names[key]);
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  };
  const read=()=>page.locator('#fvPage>.fv-strip .fv-metric').evaluateAll(es=>Object.fromEntries(es.map(e=>[e.querySelector('.fv-metric-label>span:last-child')?.textContent,e.querySelector('.fv-metric-value .fv-num')?.textContent])));
  try{
   await page.goto(base+'/#home',{waitUntil:'domcontentloaded',timeout:30000});
   await page.waitForFunction(()=>window.FanvueApp?.reporting&&window.XTrackerCampaignReporting?.getData?.()?.campaigns?.length,{},{timeout:45000});
   await page.evaluate(()=>Promise.race([document.fonts?.ready||Promise.resolve(),new Promise(r=>setTimeout(r,2500))]));
   await page.evaluate(()=>window.XTrackerCacheReset);
   assert.equal(await page.evaluate(()=>window.XTrackerCacheGeneration),'20261202-v1.51-clean-ui','production reset script loaded');
   assert.equal(await page.evaluate(()=>localStorage.getItem('xtracker-dashboard-cache-v1')),null,'private reporting cache removed at boot');
   await page.evaluate(()=>{localStorage.setItem('xtracker-dashboard-cache-v1','old tab');window.dispatchEvent(new Event('focus'));});
   assert.equal(await page.evaluate(()=>localStorage.getItem('xtracker-dashboard-cache-v1')),null,'old tab cache removed on resume');
   assert.equal(await page.evaluate(()=>localStorage.getItem('xtracker-last-good-v2:discord-members')),null,'private Discord cache removed');
   assert.equal(await page.locator('#fvBack').isVisible(),false,'Back hidden on Dashboard');
   await page.locator('#fvPage>.fv-subnav [data-view="tracked"]').click();
   await page.locator('#fvPage>.fv-kpi-periods [data-period="this-week"]').click();
   await page.waitForFunction(()=>document.querySelector('#fvPage>.fv-kpi-periods [data-period="this-week"]')?.getAttribute('aria-pressed')==='true');
   const cards=await read();routeCards[width]=cards;
   assert.equal(cards['Live Spend'],audit['home this-week tracked'].spend);
   assert.equal(cards.Clicks,audit['home this-week tracked'].clicks);
   assert.equal(cards.CPC,audit['home this-week tracked'].cpc);
   assert.equal(cards['Live Posts'],audit['home this-week tracked'].posts);
   const geometry=()=>page.evaluate(()=>({title:document.querySelector('#fvTitle').getBoundingClientRect().top,header:document.querySelector('#fvHeader').getBoundingClientRect().top,page:document.querySelector('#fvPage').getBoundingClientRect().top,overflow:document.documentElement.scrollWidth>innerWidth+1}));
   const home=await geometry();
   for(const key of Object.keys(names).filter(k=>k!=='home')){
    await open(key);const g=await geometry();
    // The Accounts and Discord pages may have a different content body,
    // but all route headers must share the Dashboard's vertical grid.
    const result={width,page:key,dy:Math.round((g.title-home.title)*10)/10,headerDy:Math.round((g.header-home.header)*10)/10,pageDy:Math.round((g.page-home.page)*10)/10,overflow:g.overflow};
    layouts.push(result);
    if(Math.abs(result.dy)>1.5||Math.abs(result.headerDy)>1.5||Math.abs(result.pageDy)>1.5||g.overflow)browserFailures.push('Alignment '+JSON.stringify(result));
    assert.equal(await page.locator('#fvBack').isVisible(),true,key+' Back visible');
    const back=await page.locator('#fvBack').evaluate(e=>{const s=getComputedStyle(e);return [s.backgroundColor,s.color,s.borderTopColor];});
    assert.deepEqual(back,['rgb(0, 0, 0)','rgb(255, 255, 255)','rgb(255, 255, 255)'],key+' Back colours');
    if(sources[key]){
     assert.equal(await page.locator('#fvPage [aria-label="Conversions"]').count(),1,key+' conversion panel');
     assert.equal(await page.locator('#fvPage .is-placement-list').count(),0,key+' no long placement listing');
     // Exhaust every filter on desktop and iPhone-sized mobile; other widths
     // still check all routes, cache reset and layout.
     if(width===1440||width===390)for(const view of views)for(const period of periods){
      await page.locator('#fvPage>.fv-subnav [data-view="'+view+'"]').click();
      await page.waitForFunction(v=>document.querySelector('#fvPage>.fv-subnav [data-view="'+v+'"]')?.getAttribute('aria-pressed')==='true',view);
      await page.locator('#fvPage>.fv-kpi-periods [data-period="'+period+'"]').click();
      await page.waitForFunction(v=>document.querySelector('#fvPage>.fv-kpi-periods [data-period="'+v+'"]')?.getAttribute('aria-pressed')==='true',period);
      const actual=await read(),want=audit[key+' '+period+' '+view],label=period==='this-week'?'Live Spend':'Paid Spend';
      if(actual[label]!==want.spend||actual.Clicks!==want.clicks||actual.CPC!==want.cpc||actual.Views!==want.views||actual[key==='guru-promotion'?(period==='this-week'?'Live RTs':'Paid RTs'):'Live Posts']!==want.posts)browserFailures.push('Rendered mismatch '+width+' '+key+' '+period+' '+view+' '+JSON.stringify(actual)+' expected '+JSON.stringify(want));
     }
    }
   }
   await open('home');
   assert.equal(await page.locator('#fvBack').isVisible(),false);
   const discordLabels=await page.locator('.fv-home-community-strip .fv-metric-label>span:last-child').allTextContents();
   assert.deepEqual(discordLabels.slice(-3),['Daily Clicks','7-Day Clicks','30-Day Clicks']);
   assert.equal(await page.locator('#fvPage .fv-notice:visible,#fvPage .fv-chip.is-warn:visible').count(),0,'no diagnostic banners');
   assert.equal(await page.locator('#fvPage [data-compact-tip]').evaluateAll(es=>es.filter(e=>/partial data|inconsistent|no verified data|last verified/i.test(e.dataset.compactTip||'')).length),0,'no diagnostic tooltips');
   assert.equal(errors,0,'No uncaught page errors');
  }catch(e){browserFailures.push('Browser '+width+': '+e.message);}
  finally{await context.close();}
 }
}finally{await browser.close();}
console.log('LAYOUT '+JSON.stringify(layouts));
console.log('DEVICE HEADLINES '+JSON.stringify(routeCards));
console.log('BROWSER FAILURES '+JSON.stringify(browserFailures));
assert.equal(failures.length+browserFailures.length,0,'See audit failures above');
console.log('PASS: All arithmetic, route, layout, current labels, conversion panels and cache checks.');
