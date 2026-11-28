import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base='https://elegant-swan-98c20a.netlify.app',fn=base+'/.netlify/functions/',endpoint=fn+'tracker-refresh';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const get=async name=>{const r=await fetch(fn+name,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(60000)});if(!r.ok)throw Error(name+' HTTP '+r.status);return r.json();};
const status=async()=> (await get('tracker-refresh')).refresh;
const busy=j=>j&&['queued','running'].includes(j.state);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
const ctx=await browser.newContext({viewport:{width:1440,height:900}});
let submitted=0;
const errors=[];
await ctx.route('**/*',r=>{
 const u=new URL(r.request().url()),method=r.request().method();
 if(u.href===endpoint&&method==='POST'){submitted++;return r.continue();}
 const safe=(method==='GET'||method==='HEAD')&&((u.origin===base&&!/^\/(?:r|s|of|p)\//.test(u.pathname)&&!u.searchParams.has('source'))||u.hostname==='fonts.googleapis.com'||u.hostname.endsWith('.gstatic.com'));
 return safe?r.continue():r.abort();
});
const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
try{
 let ready=false;for(let i=0;i<45;i++){try{const res=await fetch(base+'/?qa='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(10000)});if((await res.text()).includes('v69-clear-metrics')){ready=true;break}}catch{}await sleep(3000)}assert.ok(ready,'new production build');
 await page.goto(base+'/#home',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.FanvueApp&&document.querySelector('#fvRefresh')&&!document.querySelector('#fvRefresh').hidden,{},{timeout:60000});
 let job=await status(),waitUntil=Date.now()+240000;
 while(busy(job)&&Date.now()<waitUntil){await sleep(3000);job=await status();}
 assert.ok(!busy(job),'prior refresh settled');
 await page.waitForFunction(()=>!document.querySelector('#fvRefresh').disabled,{},{timeout:60000});
 const responsePromise=page.waitForResponse(r=>r.url()===endpoint&&r.request().method()==='POST');
 await page.locator('#fvRefresh').click();
 const response=await responsePromise;assert.ok(response.ok());job=(await response.json()).refresh;assert.equal(job.scope,'all');const id=job.id;
 console.log('CACHE_REFRESH_STARTED '+JSON.stringify({id,state:job.state,total:job.total}));
 let deadline=Date.now()+260000;
 while(busy(job)&&Date.now()<deadline){await sleep(3000);job=await status();assert.equal(job.id,id);}
 assert.ok(!busy(job),'full server refresh completed');assert.equal(job.completed,job.total);assert.equal(submitted,1);
 console.log('CACHE_REFRESH_SETTLED '+JSON.stringify({id,state:job.state,completed:job.completed,total:job.total,done:job.done,issues:job.issues}));
 await page.waitForFunction(()=>!document.querySelector('#fvRefresh').disabled&&!document.querySelector('#fvPage')?.classList.contains('is-kpi-refreshing'),{},{timeout:120000});
 const readSources=await Promise.allSettled(['campaign-overview','dashboard','gta-report','of-report','discord-members','discord-course-clicks','boosts'].map(async name=>{
  const d=await get(name);return {name,ok:d.ok,ready:d.ready,checkedAt:d.checkedAt||d.updatedAt||d.generatedAt||null,cachedAt:d.cachedAt||null,cached:d.cached??null,warning:d.warning||null,stale:d.stale||false};
 }));
 console.log('CACHE_SOURCES '+JSON.stringify(readSources));
 const routes=[['home','Dashboard'],['gta-vi','GTA VI'],['gta-vi/lucia','GTA VI'],['gta-vi/mandy','GTA VI'],['viral-qrts','Viral QRTs'],['x-articles','X Articles'],['x-articles/articles','X Articles'],['x-articles/rts','X Articles'],['of-terms','OF Terms'],['guru-promotion','Guru RTs'],['discord','Discord']];
 const periods=['this-week','last-week','all-time'];
 const capture=async(label)=>{
   await page.waitForFunction(()=>window.XTrackerCampaignReporting?.getData()?.viewHistoryVersion===2&&window.XTrackerApp?.gta()?.report?.ready&&window.XTrackerApp?.of()?.report?.ready&&window.XTrackerCampaignReporting?.discord()?.members?.ok&&window.XTrackerCampaignReporting?.discord()?.clicks?.ok,{},{timeout:120000});
   const entries=[];
   for(const [route,title] of routes){
     await page.evaluate(r=>location.hash=r,route);
     await page.waitForFunction(({route,title})=>location.hash==='#'+route&&document.querySelector('#fvTitle')?.textContent===title,{route,title});
     for(const period of periods){
       const sel=route==='home'?'#fvPage [data-view="'+period+'"]':'#fvPage>.fv-kpi-periods [data-period="'+period+'"]';
       await page.locator(sel).click();
       await page.waitForFunction(s=>document.querySelector(s)?.getAttribute('aria-pressed')==='true'&&!document.querySelector('#fvPage')?.classList.contains('is-kpi-refreshing')&&!document.querySelector('#fvPage>.fv-strip .fv-skel'),sel,{timeout:60000});
       const values=await page.locator('#fvPage>.fv-strip>.fv-metric').evaluateAll(es=>es.map(e=>({label:e.querySelector('.fv-metric-label>span:last-child').textContent.trim(),value:e.querySelector('.fv-num')?.textContent.trim()||null,status:e.querySelector('.fv-metric-missing')?.firstChild?.textContent?.trim()||null,reason:e.querySelector('.fv-metric-value')?.getAttribute('data-reason')||e.querySelector('.fv-metric-missing')?.getAttribute('data-reason')||null})));
       assert.equal(values.length,4,route+' '+period+' four metrics');
       assert.ok(values.every(v=>v.value!==null||!!v.status),route+' '+period+' no empty metric cards');
       assert.equal(await page.locator('#fvPage .fv-metric-value .fv-dash').count(),0,'no dash placeholders');
       const chart=await page.locator('#fvPage>.fv-chart-panel .fv-chart-scope').innerText();
       assert.equal(chart,period==='last-week'?'Last Week':'This Week');
       entries.push({route,period,values,chart});
       console.log('WEEKLY_CACHE '+JSON.stringify({pass:label,route,period,values:values.map(({label,value,status})=>[label,value??status]),chart}));
     }
   }
   return entries;
 };
 const first=await capture('after-refresh');
 await page.reload({waitUntil:'domcontentloaded'});
 const second=await capture('after-reload');
 assert.equal(submitted,1,'navigation and reload did not trigger extra refresh');
 assert.deepEqual(errors,[],'no browser exceptions');
 console.log('CACHE_VERIFIED '+JSON.stringify({routeViews:routes.length,periods,first:first.length,reloaded:second.length,unavailable:second.flatMap(x=>x.values.filter(v=>v.value===null).map(v=>({route:x.route,period:x.period,label:v.label,status:v.status,reason:v.reason}))),refresh:job.state,issues:job.issues}));
}finally{await browser.close();}
