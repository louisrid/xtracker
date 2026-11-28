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
 let ready=false;for(let i=0;i<45;i++){try{const res=await fetch(base+'/?qa='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(10000)});if((await res.text()).includes('v71-decimal-precision')){ready=true;break}}catch{}await sleep(3000)}assert.ok(ready,'new production build');
 await page.goto(base+'/#home',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.XTrackerCampaignReporting?.getData()?.viewHistoryVersion===2&&window.XTrackerApp?.gta()?.report?.ready&&window.XTrackerApp?.of()?.report?.ready,{},{timeout:120000});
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
     const incorrect=await page.locator('#fvPage .fv-num').evaluateAll(es=>es.map(e=>e.textContent.trim()).filter(s=>/^-?\$\d/.test(s)&&! /^-?\$[\d,]+\.\d{2}$/.test(s)));
     assert.deepEqual(incorrect,[],route+' '+period+' two-decimal currency');
     if(vals.CPC){
       const s=vals.Spend,c=vals.Clicks,p=vals.CPC,spend=number(s.reason.match(/Exact: (\$[\d,.]+)/)?.[1]||s.value),clicks=number(c.value);
       if(spend!==null&&Number.isFinite(spend)&&clicks>0){
         const expected=await page.evaluate(({spend,clicks})=>window.FanvueCore.money(spend/clicks),{spend,clicks});
         assert.equal(p.value,expected,route+' '+period+' CPC');ratios++;
       }else{assert.equal(p.value,null,route+' '+period+' unavailable CPC');assert.ok(p.status);missing++;}
       console.log('RATIO '+JSON.stringify({route,period,spend,clicks,cpc:p.value??p.status}));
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
 console.log('RECONCILED '+JSON.stringify({views,ratios,missing,rowRatios,accounts:accounts.length,blockedWrites}));
}finally{await browser.close();}
