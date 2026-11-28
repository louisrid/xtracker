import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';
const base='https://elegant-swan-98c20a.netlify.app';
const routes=[['home','Dashboard'],['gta-vi','GTA VI'],['gta-vi/lucia','GTA VI'],['gta-vi/mandy','GTA VI'],['viral-qrts','Viral QRTs'],['x-articles','X Articles'],['x-articles/articles','X Articles'],['x-articles/rts','X Articles'],['of-terms','OF Terms'],['guru-promotion','Guru RTs'],['discord','Discord'],['all-accounts','Accounts']];
const periods=['this-week','last-week','all-time'];
const phones=[{width:320,height:568},{width:375,height:667},{width:390,height:844},{width:430,height:932}];
await mkdir('mobile-live-screens',{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
const ctx=await browser.newContext({viewport:phones[2],isMobile:true,hasTouch:true,deviceScaleFactor:1});
let blocked=0;
await ctx.route('**/*',r=>{
 const u=new URL(r.request().url()),method=r.request().method();
 // Read-only requests to the dashboard and its data API; never follow tracking links or submit a manual refresh.
 const safe=(method==='GET'||method==='HEAD')&&((u.origin===base&&!/^\/(?:r|s|of|p)\//.test(u.pathname)&&!u.searchParams.has('source'))||u.hostname==='fonts.googleapis.com'||u.hostname.endsWith('.gstatic.com'));
 if(!safe){blocked++;return r.abort();}return r.continue();
});
const page=await ctx.newPage(),errors=[],issues=[];
page.on('pageerror',e=>errors.push(e.message));
const waitReady=()=>page.waitForFunction(()=>!document.querySelector('#fvPage')?.classList.contains('is-kpi-refreshing')&&!document.querySelector('#fvPage>.fv-strip .fv-skel'),{},{timeout:90000});
try{
 // Verify that the exact mobile fix is deployed before measuring.
 let version=false;for(let i=0;i<25;i++){try{const response=await fetch(base+'/?mobileqa='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(10000)});if((await response.text()).includes('v69-time-scope')){version=true;break;}}catch{}await new Promise(r=>setTimeout(r,3000));}
 assert.ok(version,'fixed production CSS is deployed');
 await page.goto(base+'/#home',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.XTrackerCampaignReporting?.getData()?.viewHistoryVersion===2&&window.XTrackerApp?.gta()?.report?.ready&&window.XTrackerApp?.of()?.report?.ready&&window.XTrackerCampaignReporting?.discord()?.members?.ok&&window.XTrackerCampaignReporting?.discord()?.clicks?.ok,{},{timeout:120000});
 await page.evaluate(()=>document.fonts.ready);
 console.log('LIVE_CSS '+await page.locator('link[href*="/fanvue.css"]').getAttribute('href'));
 const sharedStatus=async context=>(await (await context.request.get(base+'/.netlify/functions/tracker-refresh',{headers:{'cache-control':'no-store'}})).json()).refresh;
 const desktop=await browser.newContext({viewport:{width:1440,height:900}});const laptopJob=await sharedStatus(desktop),phoneJob=await sharedStatus(ctx);assert.equal(laptopJob?.id,phoneJob?.id,'isolated desktop and phone read the same server refresh job');await desktop.close();
 const memberData=await (await ctx.request.get(base+'/.netlify/functions/discord-members',{headers:{'cache-control':'no-store'}})).json();
 console.log('DISCORD_SNAPSHOTS '+JSON.stringify({source:memberData.source,latest:memberData.latest,previous:memberData.previous,dailyChange:memberData.dailyChange,history:memberData.history?.map(({date,memberCount,source,capturedAt})=>({date,memberCount,source,capturedAt})),sharedJobId:laptopJob?.id||null,sharedJobState:laptopJob?.state||null}));
 for(const viewport of phones){
   const communityByPeriod={};
   await page.setViewportSize(viewport);
   for(const [route,title] of routes){
     await page.evaluate(route=>{location.hash=route;window.scrollTo(0,0)},route);
     await page.waitForFunction(({route,title})=>location.hash==='#'+route&&document.querySelector('#fvTitle')?.textContent===title&&document.querySelector('#fvPage')?.children.length>0,{route,title});
     if(route==='all-accounts')await page.waitForFunction(()=>document.querySelectorAll('#acc-table tr.fv-row').length>0,{},{timeout:90000});
     const selections=route==='all-accounts'?['accounts']:periods;
     for(const period of selections){
       if(period!=='accounts'){
         const selector=route==='home'?'#fvPage [data-view="'+period+'"]':'#fvPage>.fv-kpi-periods [data-period="'+period+'"]';
         await page.locator(selector).tap();
         await page.waitForFunction(s=>document.querySelector(s)?.getAttribute('aria-pressed')==='true',selector);
         await waitReady();
       }
       await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
       const result=await page.evaluate(()=>{
         const q=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)],rect=e=>e.getBoundingClientRect(),vis=e=>rect(e).width>0&&rect(e).height>0&&getComputedStyle(e).visibility!=='hidden';
         const inside=(e,p)=>{const a=rect(e),b=rect(p);return a.left>=b.left-1&&a.right<=b.right+1&&a.top>=b.top-1&&a.bottom<=b.bottom+1};
         const page=q('#fvPage'),bad=[];
         if(document.documentElement.scrollWidth>innerWidth+1)bad.push('document horizontal overflow');
         const title=q('#fvTitle'),back=q('#fvBack');if(back&&!back.hidden&&rect(title).right>rect(back).left+1&&rect(title).bottom>rect(back).top&&rect(title).top<rect(back).bottom)bad.push('title/back overlap');
         for(const e of all('#fvPage>.fv-strip .fv-metric-value .fv-num,.fv-home-community-strip .fv-metric-value .fv-num'))if(vis(e)&&(!inside(e,e.closest('.fv-metric'))||e.scrollWidth>e.clientWidth+1))bad.push('KPI clipped '+e.textContent);
         for(const e of all('#fvPage>.fv-kpi-periods button,#fvPage.fv-dashboard-layout>.fv-subnav button'))if(!vis(e)||!inside(e,e.parentElement)||e.scrollWidth>e.clientWidth+1||rect(e).height<40)bad.push('period button fit '+e.textContent);
         const period=q('#fvPage>.fv-kpi-periods');const tabs=q('#fvPage>.fv-subnav,#fvPage>.fv-view-slot');if(period&&tabs&&rect(period).top<rect(tabs).bottom-1)bad.push('period and campaign controls overlap');
         for(const e of all('#fvPage .fv-table>tbody>tr.fv-row>td[data-column]'))if(vis(e)&&!inside(e,e.closest('tr')))bad.push('listing cell outside row '+e.dataset.column);
         for(const e of all('#fvPage .fv-table>tbody>tr.fv-row .fv-num'))if(vis(e)&&(!inside(e,e.closest('td'))||e.scrollWidth>e.clientWidth+1))bad.push('listing number clipped '+e.textContent);
         for(const e of all('#fvPage .fv-panel-head .fv-control,#fvPage .fv-panel-head select,#fvPage .fv-table-tools .fv-search,#fvPage .fv-table-tools select'))if(vis(e)&&!inside(e,e.closest('.fv-panel')))bad.push('panel control clipped: '+e.tagName+' '+(e.dataset.chartMeasure||e.className));
         const h=q('.fv-home-discord .fv-discord-heading'),b=q('.fv-home-discord-link');if(h&&b&&(rect(h).right>rect(b).left+1||h.scrollWidth>h.clientWidth+1))bad.push('Discord heading overlap');
         const cards=all('.fv-home-community-strip>.fv-metric');if(cards.length&&(cards.length!==4||cards.some((e,i)=>!inside(e,e.parentElement)||Math.abs(rect(e).top-rect(cards[Math.floor(i/2)*2]).top)>1)))bad.push('Discord cards not aligned');
         const pad=parseFloat(getComputedStyle(q('#mainContent')).paddingTop);if(pad!==48)bad.push('unexpected mobile top padding '+pad);
         return {rows:all('#fvPage tr.fv-row').length,kpis:all('#fvPage>.fv-strip>.fv-metric').length,violations:[...new Set(bad)]};
       });
       if(route==='home'||route==='discord'){
         const selector=route==='home'?'.fv-home-community-strip>.fv-metric':'#fvPage>.fv-strip>.fv-metric';
         const metrics=await page.locator(selector).evaluateAll(es=>Object.fromEntries(es.map(e=>[e.querySelector('.fv-metric-label>span:last-child').textContent.trim(),e.querySelector('.fv-num')?.textContent.trim()||null])));
         assert.deepEqual(Object.keys(metrics),['Members','Daily Growth',period==='all-time'?'Total Growth':'Weekly Growth',period==='all-time'?'Total Course Clicks':'Weekly Course Clicks']);
         if(route==='home')communityByPeriod[period]=metrics;
         else {if(JSON.stringify(metrics)!==JSON.stringify(communityByPeriod[period]))issues.push({key:viewport.width+'-discord-'+period,violations:['dashboard/Discord metric disagreement']});console.log('DISCORD_METRICS '+JSON.stringify({width:viewport.width,period,metrics}));}
       }
       if(route!=='all-accounts'){
         const scope=await page.locator('#fvPage>.fv-chart-panel .fv-chart-scope').innerText();
         assert.equal(scope,period==='last-week'?'Last Week':'This Week',route+' '+period+' chart scope');
         if(route!=='home'){
           const title=await page.locator('#fvPage>.fv-table-panel>.fv-panel-head h2').innerText();
           assert.equal(title,route==='discord'?'Weekly History':'All-Time Listings');
         }
       }
       const key=viewport.width+'-'+route.replaceAll('/','-')+'-'+period;
       if(result.violations.length)issues.push({key,...result});
       console.log('PHONE '+JSON.stringify({key,...result}));
       if(period==='all-time'||route==='home'||period==='accounts')await page.screenshot({path:'mobile-live-screens/'+key+'.png'});
       if(period==='all-time'&&(route==='home'||route==='discord')){
         const select=page.locator('#fvPage>.fv-chart-panel select[data-chart-measure]');
         if(await select.count()){
           const first=await select.inputValue(),options=await select.locator('option').evaluateAll(es=>es.map(e=>e.value));
           for(const option of options.filter(v=>v!==first)){
             await select.selectOption(option);await page.waitForFunction(v=>document.querySelector('#fvPage>.fv-chart-panel .fv-chart')?.dataset.measure===v,option);
             const fit=await page.locator('#fvPage>.fv-chart-panel>.fv-panel-head').evaluate(e=>{const r=n=>n.getBoundingClientRect(),h=r(e),t=r(e.querySelector('h2')),s=r(e.querySelector('.fv-select')),n=r(e.querySelector('.fv-chart-scope'));return s.top>=h.top+4&&s.bottom<=h.bottom-4&&t.right<=s.left+1&&n.right<=s.left+1&&n.top>=t.bottom-1&&n.bottom<=h.bottom+1;});
             if(!fit)issues.push({key:key+'-'+option,violations:['alternate metric controls overlap']});
             await page.screenshot({path:'mobile-live-screens/'+key+'-'+option+'.png'});
           }
           await select.selectOption(first);
         }
       }
     }
   }
   await page.evaluate(()=>{location.hash='home';window.scrollTo(0,0)});
   await page.waitForFunction(()=>document.querySelector('#fvTitle')?.textContent==='Dashboard');
   const menu=page.locator('#fvMenu');
   const button=await menu.count()?menu:page.locator('.fv-menu-button').first();
   await button.tap();await page.waitForFunction(()=>document.querySelector('#fvShell').classList.contains('is-nav-open'));
   const fits=await page.locator('#fvSidebar').evaluate(e=>e.scrollHeight<=e.clientHeight+1&&e.getBoundingClientRect().bottom<=innerHeight+1);
   if(!fits)issues.push({key:viewport.width+'-menu',violations:['navigation clipped']});
   await page.waitForTimeout(200);await page.screenshot({path:'mobile-live-screens/'+viewport.width+'-menu.png'});
   await button.tap();await page.waitForFunction(()=>!document.querySelector('#fvShell').classList.contains('is-nav-open'));
   console.log('PHONE_WIDTH_COMPLETE '+viewport.width);
 }
 console.log('LIVE_MOBILE_SUMMARY '+JSON.stringify({widths:phones.map(p=>p.width),routes:routes.length,checks:phones.length*(11*3+1),issues,errors,blockedNonReadOnlyOrExternalRequests:blocked}));
 assert.deepEqual(errors,[],'browser script errors');assert.deepEqual(issues,[],'live mobile layout issues');
}finally{await browser.close();}
