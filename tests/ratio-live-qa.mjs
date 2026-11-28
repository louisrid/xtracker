import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base='https://elegant-swan-98c20a.netlify.app';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
const ctx=await browser.newContext({viewport:{width:1440,height:900}});
const errors=[];let blockedWrites=0;
await ctx.route('**/*',r=>{
 const u=new URL(r.request().url()),method=r.request().method();
 if(method!=='GET'&&method!=='HEAD'){blockedWrites++;return r.abort();}
 const safe=(u.origin===base&&!/^\/(?:r|s|of|p)\//.test(u.pathname)&&!u.searchParams.has('source'))||u.hostname==='fonts.googleapis.com'||u.hostname.endsWith('.gstatic.com');
 return safe?r.continue():r.abort();
});
const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
try{
 let ready=false;for(let i=0;i<45;i++){try{const res=await fetch(base+'/?qa='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(10000)});if((await res.text()).includes('v77-attributed-cost')){ready=true;break}}catch{}await sleep(3000)}assert.ok(ready,'new production build');
 await page.goto(base+'/#home',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.XTrackerCampaignReporting?.getData()?.viewHistoryVersion===2&&window.XTrackerApp?.gta()?.report?.ready&&window.XTrackerApp?.of()?.report?.ready,{},{timeout:120000});
 const readOverview=async()=>{const r=await fetch(base+'/.netlify/functions/campaign-overview',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(60000)});assert.ok(r.ok,'overview fetch');return r.json();};
 const first=await readOverview(),second=await readOverview();assert.equal(first.reportingDatePolicyVersion,2);assert.equal(second.reportingDatePolicyVersion,2);
 const checkDates=ov=>ov.campaigns.flatMap(c=>(c.id==='guru-rts'?c.paidReposts||[]:c.rows||[]).filter(r=>(r.paid===true&&r.planned!==true)||(/^gta-/.test(c.id)&&Number(r.cost)>0)).map(r=>({group:c.id,key:r.code||r.id||r.sourceRow,confirmed:r.plannedAt||r.bookedAt||r.paidAt||null,assumed:r.reportingAssumedDay||null,cost:r.cost,source:r.reportingDateSource,basis:r.reportingDateBasis})));
 const assigned=checkDates(first),again=checkDates(second);
 for(const r of assigned){assert.ok(r.confirmed||r.assumed,'undated eligible row '+r.group+' '+r.key);if(r.assumed)assert.match(r.source,/Assumed reporting week/);}
 const lookup=new Map(again.map(r=>[r.group+'|'+r.key,r]));for(const r of assigned.filter(r=>r.assumed)){const newer=lookup.get(r.group+'|'+r.key);if(newer?.assumed)assert.equal(newer.assumed,r.assumed,'persisted assignment');}
 const finance=await page.evaluate(({ov})=>{
   const C=window.FanvueCore,today=C.londonDay(Date.now()),ws=C.weekStart(today),prior=C.addDays(ws,-7),last=C.addDays(ws,-1);
   return ov.campaigns.filter(c=>['x-articles','article-rts','of-terms','guru-rts','gta-qrts','gta-originals','gta-mandy','gta-instagram'].includes(c.id)).map(c=>{
     const rows=c.id==='guru-rts'?c.paidReposts||[]:c.rows||[];
     const entries=rows.map(r=>C.financeEntry(r,C.isGtaSource(c))).filter(Boolean);
     const week=C.financeSpend(entries,{from:ws,to:today}),previous=C.financeSpend(entries,{from:prior,to:last}),all=C.financeSpend(entries);
     const basis={};for(const e of entries.filter(e=>e.assumedDay)){const label=e.assumedBasis||'First observed reporting week';const x=basis[label]||{count:0,amount:0};x.count++;x.amount+=Math.max(0,(e.cost||0)-(e.day?e.amount||0:0));basis[label]=x;}
     return {id:c.id,week:week.value,previous:previous.value,all:all.value,basis};
   });
 },{ov:first});
 console.log('FINANCE_RECONCILIATION '+JSON.stringify(finance));
 console.log('ASSUMED_DATES '+JSON.stringify({records:assigned.length,assumed:assigned.filter(r=>r.assumed).length,dates:[...new Set(assigned.map(r=>r.assumed).filter(Boolean))]}));
 await page.evaluate(()=>location.hash='x-articles');await page.waitForFunction(()=>document.querySelector('#fvTitle')?.textContent==='X Articles');
 const attribution=await page.evaluate(({ov})=>{
  const C=window.FanvueCore,A=window.FanvueApp.reporting,today=C.londonDay(Date.now()),ws=C.weekStart(today),prior=C.addDays(ws,-7),last=C.addDays(ws,-1),rows=ov.campaigns.filter(c=>c.id==='x-articles'||c.id==='article-rts').flatMap(c=>c.rows||[]),records=rows.map(r=>({raw:r,platform:'X',type:ov.campaigns.find(c=>c.id==='article-rts')?.rows?.includes(r)?'RT':'Article',parent:'X Articles'})),hist=A.xHistory(records);
  const born=id=>{try{return Number((BigInt(id)>>22n)+1288834974657n)}catch{return null}};
  return [...new Set(hist.map(h=>h.id))].map(id=>{
   const h=hist.filter(r=>r.id===id).sort((a,b)=>a.at.localeCompare(b.at)),r=rows.find(r=>C.postId(r.postUrl||r.sourcePostUrl)===id),a=C.periodViewMetric(h,ws,today,{born}),b=C.periodViewMetric(h,prior,last,{born});
   return {id,publisher:r?.publisher||null,published:C.londonDay(born(id)),thisWeek:a.value,lastWeek:b.value,snapshots:h.map(x=>[x.at,x.views]),lifetime:r?.views??null};
  }).sort((a,b)=>(b.lastWeek||0)-(a.lastWeek||0));
 },{ov:first});console.log('ARTICLE_VIEW_ATTRIBUTION '+JSON.stringify(attribution));
 const routes=[['home','Dashboard'],['gta-vi','GTA VI'],['gta-vi/lucia','GTA VI'],['gta-vi/mandy','GTA VI'],['viral-qrts','Viral QRTs'],['x-articles','X Articles'],['x-articles/articles','X Articles'],['x-articles/rts','X Articles'],['of-terms','OF Terms'],['guru-promotion','Guru RTs'],['discord','Discord']];
 const periods=['this-week','last-week','all-time'];let ratios=0,missing=0,views=0,rowRatios=0;
 const number=s=>s===null?null:Number(s.replace(/[$,]/g,''));
 for(const [route,title] of routes){
   await page.evaluate(r=>location.hash=r,route);
   await page.waitForFunction(({route,title})=>location.hash==='#'+route&&document.querySelector('#fvTitle')?.textContent===title,{route,title});
   for(const period of periods){
     const sel=route==='home'?'#fvPage [data-view="'+period+'"]':'#fvPage>.fv-kpi-periods [data-period="'+period+'"]';
     await page.locator(sel).click();
     await page.waitForFunction(s=>document.querySelector(s)?.getAttribute('aria-pressed')==='true'&&!document.querySelector('#fvPage>.fv-strip .fv-skel'),sel,{timeout:60000});
     const vals=await page.locator('#fvPage>.fv-strip>.fv-metric').evaluateAll(es=>Object.fromEntries(es.map(e=>{
       const label=e.querySelector('.fv-metric-label>span:last-child').textContent.trim(),value=e.querySelector('.fv-num')?.textContent.trim()||null,reason=e.querySelector('.fv-metric-value')?.getAttribute('data-reason')||'',status=e.querySelector('.fv-metric-missing')?.firstChild?.textContent.trim()||null;
       return [label,{value,reason,status}];
     })));
     views++;
     assert.equal(await page.getByText('Dates missing',{exact:true}).count(),0,route+' '+period+' no missing-date card');
     const incorrect=await page.locator('#fvPage .fv-num').evaluateAll(es=>es.map(e=>e.textContent.trim()).filter(s=>/^-?\$\d/.test(s)&&! /^-?\$[\d,]+\.\d{2}$/.test(s)));
     assert.deepEqual(incorrect,[],route+' '+period+' two-decimal currency');
     if(vals.CPC||vals['Est. CPC']){
       const s=vals.Spend||vals['Est. Cost'],c=vals.Clicks,p=vals.CPC||vals['Est. CPC'],spend=number(s.reason.match(/Exact: (\$[\d,.]+)/)?.[1]||s.value),clicks=number(c.value);
       const note=await page.locator('#fvPage>.fv-kpi-context').count()?await page.locator('#fvPage>.fv-kpi-context').textContent():null;
       const matched=period==='all-time'?clicks:Number((note?.match(/CPC covers ([\d,]+) of/)?.[1]||String(clicks)).replaceAll(',',''));
       if(spend!==null&&Number.isFinite(spend)&&matched>0){
         const expected=await page.evaluate(({spend,matched})=>window.FanvueCore.money(spend/matched),{spend,matched});
         assert.equal(p.value,expected,route+' '+period+' CPC');ratios++;
       }else{assert.equal(p.value,null,route+' '+period+' unavailable CPC');assert.ok(p.status);missing++;}
       console.log('RATIO '+JSON.stringify({route,period,spend,clicks,matched,views:(vals['Views Gained']||vals.Views)?.value,posts:(vals['New Posts']||vals.Posts)?.value,cpc:p.value??p.status,note}));
     }
   }
   if(route!=='home'&&route!=='discord'){
     const rows=await page.locator('#fvPage tr').evaluateAll(es=>es.flatMap(e=>{
       const get=k=>e.querySelector('td[data-column="'+k+'"] .fv-num')?.textContent.trim()||null;
       const n=s=>s===null?null:Number(s.replace(/[$,]/g,''));
       const spend=n(get('spend')),cpc=get('cpc'),rt=get('cost');
       if(cpc!==null&&spend!==null&&n(get('clicks'))>0)return [{kind:'CPC',actual:cpc,expected:window.FanvueCore.money(spend/n(get('clicks')))}];
       if(rt!==null&&spend!==null&&n(get('rts'))>0)return [{kind:'Cost/RT',actual:rt,expected:window.FanvueCore.money(spend/n(get('rts')))}];
       return [];
     }));
     for(const r of rows)assert.equal(r.actual,r.expected,route+' row '+r.kind);
     rowRatios+=rows.length;
   }
 }
 await page.evaluate(()=>location.hash='all-accounts');await page.waitForFunction(()=>document.querySelector('#fvTitle')?.textContent==='Accounts');
 assert.deepEqual(await page.locator('#fvPage .fv-num').evaluateAll(es=>es.map(e=>e.textContent.trim()).filter(s=>/^-?\$\d/.test(s)&&! /^-?\$[\d,]+\.\d{2}$/.test(s))),[],'Accounts two-decimal currency');
 const accounts=await page.locator('#acc-table tr').evaluateAll(es=>es.flatMap(e=>{
   const g=k=>e.querySelector('td[data-column="'+k+'"] .fv-num')?.textContent.trim()||null;
   const n=s=>s===null?null:Number(s.replace(/[$,]/g,''));
   const spend=n(g('spend')),clicks=n(g('clicks')),cpc=g('cpc');
   if(spend!==null&&clicks>0)return [{actual:cpc,expected:window.FanvueCore.money(spend/clicks)}];return [];
 }));
 for(const r of accounts)assert.equal(r.actual,r.expected,'account CPC');
 assert.ok(ratios>0&&rowRatios>0&&accounts.length>0,'live values checked');
 assert.deepEqual(errors,[],'no page exceptions');
 await page.evaluate(()=>location.hash='x-articles');await page.waitForFunction(()=>document.querySelector('#fvTitle')?.textContent==='X Articles');
 const postChoice=page.locator('select[data-chart-measure="xa-chart"]');
 await postChoice.selectOption('gained');await page.waitForFunction(()=>document.querySelector('#xa-chart')?.dataset.measure==='gained');
 assert.ok(await page.evaluate(()=>window.FanvueUI.getMeasure('xa-chart','gained')?.series.some(p=>p.value>0)),'article daily view readings present');
 await page.locator('#fvPage>.fv-strip [data-posts-chart="xa-chart"]').click();await page.waitForFunction(()=>document.querySelector('#xa-chart-posts'));
 for(const period of ['last-week','this-week']){
  await page.locator('#fvPage>.fv-kpi-periods [data-period="'+period+'"]').click();
  await page.waitForFunction(p=>document.querySelector('#xa-chart-posts-t')?.textContent.includes(p==='last-week'?'Last Week':'This Week'),period);
  const breakdown=await page.locator('#xa-chart-posts tr.fv-row').evaluateAll(es=>es.map(e=>({account:e.querySelector('[data-column="account"]')?.innerText,published:e.querySelector('[data-column="published"]')?.innerText,gained:e.querySelector('[data-column="gained"] .fv-num')?.textContent||null})));
  const total=breakdown.reduce((n,r)=>n+(r.gained?Number(r.gained.replaceAll(',','')):0),0);
  const expected=await page.evaluate(p=>{const C=window.FanvueCore,today=C.londonDay(Date.now()),w=C.weekStart(today),r=p==='last-week'?{from:C.addDays(w,-7),to:C.addDays(w,-1)}:{from:w,to:today};return window.FanvueApp.reporting.periodTotals(r.from,r.to,window.XTrackerCampaignReporting.getData().campaigns.filter(c=>c.id==='x-articles'||c.id==='article-rts').flatMap(c=>(c.rows||[]).map(raw=>({raw,platform:'X',type:c.id==='article-rts'?'RT':'Article',parent:'X Articles',live:raw.posted===true,paid:raw.paid===true})))).views.value;},period);
  assert.equal(total,expected,period+' post contribution total');
  const headline=await page.locator('#fvPage>.fv-strip').evaluate(e=>Object.fromEntries([...e.children].map(c=>[c.querySelector('.fv-metric-label>span:last-child').textContent,c.querySelector('.fv-num')?.textContent])));assert.equal(Object.keys(headline).length,5);assert.ok('New Posts' in headline&&'Views Gained' in headline);
  const note=await page.locator('#fvPage>.fv-kpi-context').innerText();console.log('HEADLINE_POSTS '+JSON.stringify({period,headline,note}));
  console.log('POST_BREAKDOWN '+JSON.stringify({period,total,count:breakdown.length,top:breakdown.slice(0,3)}));
 }
 await postChoice.selectOption('clicks');
 for(const width of [320,390,1440]){await page.setViewportSize({width,height:900});await page.waitForTimeout(250);assert.ok(await page.locator('#fvPage>.fv-strip').evaluate(e=>[...e.children].every(c=>c.getBoundingClientRect().right<=innerWidth+1&&c.getBoundingClientRect().bottom<=e.getBoundingClientRect().bottom+1)),'headline containment '+width);}
 console.log('RECONCILED '+JSON.stringify({views,ratios,missing,rowRatios,accounts:accounts.length,blockedWrites}));
}finally{await browser.close();}
