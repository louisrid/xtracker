// Browser-level regression checks with synthetic data only; no live campaign data or secrets.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync,mkdirSync,existsSync,copyFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
const publicDir=path.resolve('public');
const fixture=String.raw`
const qaToday=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const qaNow=Date.now(),qaPost=(i)=>String((BigInt(qaNow-86400000-i*3600000-1288834974657)<<22n)+BigInt(i));
const qaRow=(i,c,type='post')=>({code:'QA'+i,campaign:c,campaignId:'qa-linked',type,publisher:'@qa'+i,paid:true,posted:true,cost:30+i,clicks:8+i*3,views:1000+i*500,sourceTab:c,sourceRow:i+5,trackingUrl:'https://example.com/qa'+i,postUrl:'https://x.com/qa'+i+'/status/'+qaPost(i),postedAt:qaToday,paidAt:qaToday,articleLabel:'Synthetic headline '+i,articleTitle:'Synthetic headline '+i});
const qaA=qaRow(1,'XA','article'),qaB=qaRow(2,'XA','article'),qaO={...qaRow(3,'GTA1'),trackingUrl:'',clicks:null},qaQ=qaRow(4,'GTAQ','qrt'),qaM=qaRow(5,'GTAM','qrt'),qaF=qaRow(6,'OF'),qaR={...qaRow(7,'XA','rt'),trackingUrl:'',clicks:null,sourcePostUrl:qaA.postUrl},qaG={...qaRow(8,'GURU','rt'),trackingUrl:'',clicks:null,sourcePostUrl:qaB.postUrl};
const qaCampaign=(id,name,rows,extra={})=>({id,name,source:'CONNECTED',rows,paidSpendKnown:rows.reduce((s,r)=>s+r.cost,0),paidCount:rows.length,unknownPaidCosts:0,...extra});
const qaOverview={checkedAt:new Date().toISOString(),campaigns:[
 qaCampaign('x-articles','X Articles',[qaA,qaB],{sourceCampaigns:[{id:'qa-linked',name:'QA source',placements:2,paidSpendKnown:63,xViews:3500,trackedClicks:25}]}),
 qaCampaign('article-rts','Paid RTs',[qaR]),
 qaCampaign('gta-originals','Original Posts',[qaO]),
 qaCampaign('gta-qrts','GTA QRTs',[qaQ]),
 qaCampaign('gta-mandy','Mandy',[qaM],{quotedOriginals:{rows:[{originalPostId:qaPost(20),originalUrl:'https://x.com/qa/status/'+qaPost(20),handle:'qa',views:1000000,qrts:[{postUrl:qaM.postUrl}]}]}}),
 qaCampaign('gta-instagram','Instagram',[{...qaRow(9,'GTAIG','story'),publisher:'@qa_ig',platform:'instagram',format:'story',trackingUrl:'',postUrl:'',clicks:null,views:null,posted:false,cost:99}]),
 qaCampaign('of-terms','OF Terms',[qaF]),
 qaCampaign('guru-rts','Guru RTs',[],{paidReposts:[qaG],rows:[{id:qaPost(2),publisher:'@qa2',postUrl:qaB.postUrl,views:2000,history:[]}]})
]};
const qaActivity=(rows)=>rows.map(r=>({code:r.code,date:qaToday,clicks:r.clicks}));
const qaMembers={latest:{date:qaToday,memberCount:24400},history:[{date:new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London'}).format(new Date(qaNow-86400000)),memberCount:24395},{date:qaToday,memberCount:24400}],checkedAt:qaOverview.checkedAt};
window.XTrackerCampaignReporting={getData:()=>qaOverview,status:()=>({}),ensure(){},refreshDiscord(){},discord:()=>({members:qaMembers,clicks:{total:100,last7Days:25,days:{[qaToday]:25},checkedAt:qaOverview.checkedAt}})};
window.XTrackerApp={dashboard:()=>({activityReady:true,activity:qaActivity([qaA,qaB]),history:[]}),gta:()=>({report:{activity:qaActivity([qaQ]),originals:{activity:qaActivity([qaO])},mandy:{activity:qaActivity([qaM])}}}),of:()=>({report:{ready:true,activity:qaActivity([qaF])}}),loadGta(){},loadOf(){},showRecords(){},isUnlocked:()=>false};
window.FanvueDirectory={state:{accounts:[{key:'X|unused',handle:'@unused',platform:'X'},{key:'Instagram|hidden',handle:'@hidden',platform:'Instagram'}],loaded:true},load(){}};
`;
const custom={slug:'qa-campaign',name:'QA Campaign',icon:'megaphone',color:'blue',status:'Live',dataLink:'qa-linked',links:[]};
const template=readFileSync(path.join(publicDir,'index.html'),'utf8').replace(/<script src="[^"]+" defer><\/script>/g,match=>/\/fanvue-(core|ui|app|campaigns|payment-dates)\.js/.test(match)?match:'').replace('</head>','<script>'+fixture+'</script></head>');
const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json'};
let qaJob=null,qaRefreshCalls=0,qaDeployment='qa-v1';
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 if(url.pathname==='/.netlify/functions/tracker-refresh'){
   res.setHeader('content-type','application/json');res.setHeader('cache-control','no-store');
   if(req.method==='POST'){
     let raw='';for await(const chunk of req)raw+=chunk;
     const {scope}=JSON.parse(raw);
     if(!qaJob||!['queued','running'].includes(qaJob.state)){
       qaRefreshCalls++;
       qaJob={id:'qa-job-'+qaRefreshCalls,scope,state:'running',completed:0,total:scope==='all'||scope==='accounts'?7:scope==='summary'?1:2,label:'Refreshing sources…',issues:[],startedAt:new Date().toISOString(),expiresAt:Date.now()+16*60_000};
     }
   }
   return res.end(JSON.stringify({ok:true,deployment:qaDeployment,refresh:qaJob}));
 }
 if(url.pathname==='/.netlify/functions/campaign-registry'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({ok:true,campaigns:[custom],builtIns:{}}));}
 if(url.pathname==='/'){res.writeHead(200,{'content-type':'text/html'});return res.end(template);}
 const p=path.resolve(publicDir,'.'+url.pathname);
 if(!p.startsWith(publicDir+path.sep)||!existsSync(p)){res.writeHead(404);return res.end();}
 res.writeHead(200,{'content-type':types[path.extname(p)]||'application/octet-stream'});res.end(readFileSync(p));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
const routes=[['gta-vi/overview','GTA VI'],['gta-vi/tracked','GTA VI'],['gta-vi/untracked','GTA VI'],['x-articles/overview','X Articles'],['x-articles/tracked','X Articles'],['x-articles/untracked','X Articles'],['of-terms/overview','OF Terms'],['guru-promotion/overview','Guru RTs'],['discord','Discord'],['campaign/qa-campaign','QA Campaign']];
const dir='artifacts/browser-layout';mkdirSync(dir,{recursive:true});
const preview=dir+'/preview';mkdirSync(preview,{recursive:true});
for(const name of ['fanvue.css','fanvue-records.css','fanvue-core.js','fanvue-ui.js','fanvue-app.js','fanvue-campaigns.js'])copyFileSync(path.join(publicDir,name),path.join(preview,name));
writeFileSync(path.join(preview,'index.html'),template);writeFileSync(path.join(preview,'registry.json'),JSON.stringify({ok:true,campaigns:[custom],builtIns:{}}));
function close(a,b,label){for(let i=0;i<a.length;i++)assert.ok(Math.abs(a[i]-b[i])<=1.1,label+': '+a+' vs '+b);}
try{
 for(const viewport of [{width:430,height:932},{width:390,height:844},{width:375,height:812},{width:320,height:740},{width:1440,height:900},{width:1024,height:768}]){
  qaJob=null;qaRefreshCalls=0;qaDeployment='qa-v1';
  const context=await browser.newContext({viewport,deviceScaleFactor:1,isMobile:viewport.width<768,hasTouch:viewport.width<768});
  let page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',route=>/^(https:\/\/fonts\.(googleapis|gstatic)\.com\/)/.test(route.request().url())||route.request().url().startsWith(base)?route.continue():route.abort());
  // Hold the application script to inspect the actual uninitialised first paint.
  let releaseBoot;const bootGate=new Promise(resolve=>{releaseBoot=resolve;});
  const appScript=/\/fanvue-app\.js(?:\?|$)/;
  await page.route(appScript,async route=>{await bootGate;await route.continue();});
  try{
   await page.goto(base+'/#gta-vi',{waitUntil:'commit'});
   await page.locator('#fvBoot').waitFor({state:'visible'});
   assert.equal(await page.locator('#fvRefresh').isVisible(),false,'no default pink refresh button before route/theme');
   assert.equal(await page.locator('#fvHeader').isVisible(),false,'no uninitialised header');
   assert.equal(await page.locator('#fvBoot').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(0, 0, 0)','pure black startup');
   assert.equal(await page.locator('#fvBoot .fv-boot-track').count(),0,'no startup loading bar');
   assert.equal(await page.locator('#fvSidebar').isVisible(),false,'no sidebar flash');
   await page.screenshot({path:dir+'/cold-start-'+viewport.width+'.png'});
  }finally{releaseBoot();}
  await page.waitForFunction(()=>window.FanvueCampaigns?.state?.loaded&&!document.querySelector('#fvShell').hasAttribute('data-booting')&&document.querySelector('#fvTitle')?.textContent==='GTA VI');
  await page.unroute(appScript);
  assert.equal(await page.locator('#fvBoot').isVisible(),false);
  const version=page.locator('#fvReleaseVersion');
  assert.equal(await version.count(),1,'one shared version label');
  assert.match(await version.textContent(),/^v\d+\.\d+$/);
  assert.ok(await version.evaluate(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return s.color==='rgb(255, 255, 255)'&&s.fontWeight==='400'&&parseFloat(s.fontSize)<=12&&r.top>=0&&r.right<=innerWidth&&r.left>innerWidth/2;}),'small thin white version in top-right');
  if(viewport.width<768)assert.ok(await version.evaluate(e=>{const a=e.getBoundingClientRect(),b=document.querySelector('#fvMenu').getBoundingClientRect(),c=document.querySelector('.fv-mobile-top .fv-wordmark').getBoundingClientRect();return a.right<=b.left&&a.left>=c.right;}),'version fits between wordmark and menu');
  assert.equal(await page.locator('#fvShell').evaluate(e=>getComputedStyle(e).animationDuration),'0.38s','smooth initial fade');
  assert.equal(await page.locator('#fvRefresh').isVisible(),true);
  assert.equal(await page.locator('#fvRefresh').evaluate(e=>getComputedStyle(e).backgroundColor),await page.locator('#fvShell').evaluate(e=>{const probe=document.createElement('i');probe.style.color=getComputedStyle(e).getPropertyValue('--fv-theme-fill').trim();e.append(probe);const color=getComputedStyle(probe).color;probe.remove();return color;}),'correct route theme from first visible frame');
  assert.equal(qaRefreshCalls,0,'cold start never starts a manual refresh');
  const checkReportControl=async(route)=>{
   const button=page.locator('#fvReportDateButton');
   assert.equal(await button.isVisible(),true,route+' reporting date visible');
   const bounds=await page.evaluate(()=>{
    const b=document.querySelector('#fvReportDateButton').getBoundingClientRect(),r=document.querySelector('#fvRefresh').getBoundingClientRect(),h=document.querySelector('#fvHeader').getBoundingClientRect();
    return {fits:b.width>=85&&b.height>=28&&b.left>=Math.max(0,h.left)-1&&b.right<=Math.min(innerWidth,h.right)+1&&b.top>=h.top-1&&b.bottom<=h.bottom+1,adjacent:b.right<=r.left+1&&r.left-b.right<=16&&Math.abs((b.top+b.bottom-r.top-r.bottom)/2)<=2};
   });
   assert.ok(bounds.fits&&bounds.adjacent,route+' date fits shared header beside refresh: '+JSON.stringify(bounds));
   assert.equal(await button.locator('#fvReportDateLabel').isVisible(),true);
   assert.ok(await button.evaluate(e=>parseFloat(getComputedStyle(e).borderRadius)>=8),route+' rounded reporting date button');
   assert.ok(await page.locator('#fvUpdated').evaluate(e=>{const s=getComputedStyle(e);return parseFloat(s.fontSize)<=11&&Number(s.fontWeight)<=400;}),route+' small thin update text');
  };
  const open=async(route,title)=>{
   await page.mouse.move(0,0);
   await page.evaluate(route=>{if(location.hash==='#'+route)window.FanvueApp.go(route);else location.hash=route;},route);
   await page.waitForFunction(({route,title})=>location.hash.slice(1)===route&&document.getElementById('fvTitle')?.textContent===title&&document.querySelector('#fvPage .fv-chart .fv-hit'),{route,title});
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.deepEqual(await page.locator('#fvPage .fv-num').evaluateAll(es=>es.map(e=>e.textContent.trim()).filter(s=>/^\-?\$\d/.test(s)&&!/^\-?\$[\d,]+\.\d{2}$/.test(s))),[],route+' currency precision');
   await checkReportControl(route);
   assert.equal(await page.locator('#fvTitleChip svg').count(),0,route+' no page-title icon');
   assert.ok(await page.locator('#fvTitle').evaluate(e=>parseFloat(getComputedStyle(e).fontSize)>=(innerWidth<768?30:44)),route+' larger title');
  };
  // Verify actual landing defaults before exercising explicit Overview metrics.
  for(const [route,title] of [['home','Dashboard'],['gta-vi','GTA VI'],['x-articles','X Articles'],['of-terms','OF Terms'],['guru-promotion','Guru RTs'],['campaign/qa-campaign','QA Campaign']]){
   await open(route,title);
   assert.equal(await page.locator('#fvPage>.fv-subnav [aria-pressed="true"]').getAttribute('data-view'),'tracked',route+' default tracked');
   assert.equal(await page.locator('#fvPage>.fv-kpi-periods [aria-pressed="true"]').getAttribute('data-period'),'all-time',route+' default lifetime');
  }
  // Browser reload must discard old scope/period hashes while preserving the page.
  if(viewport.width===430||viewport.width===1440){
   for(const [route,title] of [['home','Dashboard'],['gta-vi','GTA VI'],['x-articles','X Articles'],['of-terms','OF Terms'],['guru-promotion','Guru RTs'],['campaign/qa-campaign','QA Campaign']]){
    await open(route,title);
    await page.locator('#fvPage>.fv-subnav [data-view="overview"]').click();
    await page.waitForFunction(()=>document.querySelector('#fvPage>.fv-subnav [data-view="overview"]')?.getAttribute('aria-pressed')==='true');
    await page.locator('#fvPage>.fv-kpi-periods [data-period="last-week"]').click();
    await page.waitForFunction(()=>document.querySelector('#fvPage>.fv-kpi-periods [data-period="last-week"]')?.getAttribute('aria-pressed')==='true');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(route=>location.hash==='#'+route&&document.querySelector('#fvPage>.fv-subnav [data-view="tracked"]')?.getAttribute('aria-pressed')==='true'&&document.querySelector('#fvPage>.fv-kpi-periods [data-period="all-time"]')?.getAttribute('aria-pressed')==='true',route);
   }
  }
  // Manual refresh: test the real UI against a deliberately controlled asynchronous source.
  await open('home/overview','Dashboard');
  const geometryBefore=await page.locator('#fvPage>.fv-strip .fv-metric').evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}));
  assert.ok(await page.locator('#fvPage .fv-metric-value,.fv-inline-metrics b').evaluateAll(es=>es.length>0&&es.every(e=>/^[+−-]?\$?[\d,.]+(?:[KMB%])?$/.test(e.textContent.trim()))),'number boxes contain numeric values only');
  const valuesBefore=await page.locator('#fvPage>.fv-strip .fv-metric-value').allTextContents();
  const buttonBefore=await page.locator('#fvRefresh').boundingBox();
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/tracker-refresh')&&r.request().method()==='POST'),page.locator('#fvRefresh').click()]);
  await page.waitForFunction(()=>document.querySelector('#fvPage').classList.contains('is-kpi-refreshing')&&!document.querySelector('#fvRefreshProgress').hidden);
  assert.equal(await page.locator('#fvRefreshTrack').getAttribute('aria-valuenow'),'0');
  assert.equal(await page.locator('#fvRefreshTrack').getAttribute('aria-valuemax'),'7');
  assert.deepEqual(await page.locator('#fvPage>.fv-strip .fv-metric-value').allTextContents(),valuesBefore,'cached values survive manual refresh');
  assert.ok(await page.locator('#fvPage>.fv-strip .fv-metric-value').evaluateAll(es=>es.length>0&&es.every(e=>getComputedStyle(e,'::after').animationName!=='fv-spin'&&[...e.children].every(c=>getComputedStyle(c).visibility!=='hidden'))),'no KPI spinners or obscured numbers');
  assert.deepEqual(await page.locator('#fvRefresh').boundingBox(),buttonBefore,'refresh button stays the same size and position');
  assert.equal(await page.locator('#fvRefresh').evaluate(e=>getComputedStyle(e).opacity),'1','no disabled-state flash');
  assert.equal(await page.locator('#fvRefreshStage').innerText(),'Updating…');
  assert.ok(await page.evaluate(()=>{const a=document.querySelector('#fvRefreshProgress').getBoundingClientRect(),b=document.querySelector('#fvPage').getBoundingClientRect();return a.bottom<=b.top+1;}),'compact progress fits existing header gap');
  assert.ok(await page.locator('#fvPage>.fv-strip .fv-metric-label').first().isVisible());
  assert.equal(await page.locator('#home-comparison').count(),0);
  assert.ok(await page.locator('.fv-home-discord').isVisible());
  assert.deepEqual(await page.locator('#fvPage>.fv-strip .fv-metric').evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})),geometryBefore,'refresh preserves KPI geometry');
  qaJob={...qaJob,completed:3,label:'Updating sources…'};
  await page.waitForFunction(()=>document.querySelector('#fvRefreshTrack').getAttribute('aria-valuenow')==='3');
  assert.ok(Math.abs(await page.locator('#fvRefreshFill').evaluate(e=>parseFloat(e.style.width))-300/7)<.001,'refresh reflects all seven sources');
  assert.equal(await page.locator('#fvRefreshFill').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 255, 255)','neutral manual refresh indicator');
  await page.screenshot({path:dir+'/refresh-'+viewport.width+'.png',fullPage:true});
  if(viewport.width===430||viewport.width===1440){
   await open('gta-vi/overview','GTA VI');assert.equal(await page.locator('#fvRefreshProgress').isVisible(),true);assert.equal(await page.locator('#fvRefresh').isDisabled(),true);
   await open('home/overview','Dashboard');assert.equal(await page.locator('#fvRefreshTrack').getAttribute('aria-valuenow'),'3');
   await page.reload({waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>document.querySelector('#fvRefreshTrack').getAttribute('aria-valuenow')==='3');
   assert.equal(qaRefreshCalls,1,'reload attaches without restarting');
   await page.close();page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
   await page.goto(base+'/#gta-vi');
   await page.waitForFunction(()=>document.querySelector('#fvRefreshTrack').getAttribute('aria-valuenow')==='3');
   assert.equal(await page.locator('#fvRefresh').isDisabled(),true);
   assert.equal(qaRefreshCalls,1,'closing and reopening tab resumes the same server job');
   await open('home/overview','Dashboard');
  }
  if(viewport.width===430){
    // A deployment change must reattach a genuinely running job.
    qaDeployment='qa-v2';
    const reply=page.waitForResponse(r=>r.url().endsWith('/tracker-refresh')&&r.request().method()==='GET');
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await reply;
    await page.waitForFunction(()=>document.querySelector('#fvRefreshTrack').getAttribute('aria-valuenow')==='3');
    assert.equal(qaRefreshCalls,1,'deployment change never restarts a real job');
  }
  // A stuck report download must not keep a completed server job at 7/7.
  await page.evaluate(()=>{window.XTrackerApp.syncVerifiedRefresh=()=>new Promise(()=>{});});
  qaJob={...qaJob,state:'complete',completed:7,label:'Updated',finishedAt:new Date().toISOString()};
  await page.waitForFunction(()=>document.querySelector('#fvRefreshProgress').hidden&&!document.querySelector('#fvRefresh').disabled);
  assert.equal(await page.locator('#fvPage').evaluate(e=>e.classList.contains('is-kpi-refreshing')),false);
  assert.equal(await page.locator('#fvRefreshTrack').getAttribute('aria-valuenow'),'0');
  assert.equal(await page.locator('#fvRefreshStatus').innerText(),'Updated');
  if(viewport.width===430){
    // Simulate a suspended tab waking after six minutes.
    await page.evaluate(()=>{const real=Date.now.bind(Date);Date.now=()=>real()+6*60_000;window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>document.querySelector('#fvRefreshStatus').textContent===''&&document.querySelector('#fvRefreshProgress').hidden);
    assert.equal(await page.locator('#fvRefreshCount').innerText(),'');
    assert.equal(await page.locator('#fvRefresh').isDisabled(),false);
    // The same completed job on a newly opened document must start idle.
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#fvRefreshProgress').hidden&&!document.querySelector('#fvRefresh').disabled);
    const reply=page.waitForResponse(r=>r.url().endsWith('/tracker-refresh')&&r.request().method()==='GET');
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await reply;
    await page.waitForFunction(()=>document.querySelector('#fvRefreshStatus').textContent===''&&document.querySelector('#fvRefreshProgress').hidden);
    assert.equal(await page.locator('#fvRefreshCount').innerText(),'');
    assert.equal(qaRefreshCalls,1,'fresh load never starts a job');
  }
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/tracker-refresh')&&r.request().method()==='POST'),page.locator('#fvRefresh').click()]);
  await page.waitForFunction(()=>document.querySelector('#fvPage').classList.contains('is-kpi-refreshing'));
  await page.waitForFunction(()=>document.querySelector('#fvRefreshTrack').getAttribute('aria-valuenow')==='0');
  qaJob={...qaJob,state:'failed',completed:7,label:'Latest available data',issues:['Saved readings retained'],finishedAt:new Date().toISOString()};
  await page.waitForFunction(()=>document.querySelector('#fvRefreshProgress').hidden&&!document.querySelector('#fvRefresh').disabled);
  assert.equal(await page.locator('#fvRefreshStatus').innerText(),'Latest available data');
  assert.ok(await page.evaluate(()=>{const status=document.querySelector('#fvRefreshStatus'),r=status.getBoundingClientRect(),b=document.querySelector('#fvRefresh').getBoundingClientRect(),p=document.querySelector('#fvPage').getBoundingClientRect(),s=getComputedStyle(status);return Number(s.fontWeight)<=500&&r.top>=b.bottom+5&&r.bottom<=p.top+1;}),'light refresh status stays below button and above content');
  assert.equal(await page.locator('#fvPage').evaluate(e=>e.classList.contains('is-kpi-refreshing')),false,'failure restores numbers');
  assert.equal(qaRefreshCalls,2);
  if(viewport.width===430){
    for(const [route,title,scope] of [['gta-vi','GTA VI','gta'],['x-articles','X Articles','x'],['of-terms','OF Terms','of'],['guru-promotion','Guru RTs','boosts'],['discord','Discord','discord'],['campaign/qa-campaign','QA Campaign','registry']]){
      await open(route,title);const calls=qaRefreshCalls;
      await Promise.all([page.waitForResponse(r=>r.url().endsWith('/tracker-refresh')&&r.request().method()==='POST'),page.locator('#fvRefresh').click()]);await page.waitForFunction(()=>!document.querySelector('#fvRefreshProgress').hidden);
      assert.equal(qaJob.scope,scope);assert.equal(qaRefreshCalls,calls+1);
      await page.close();page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
      await page.goto(base+'/#'+route);await page.waitForFunction(()=>!document.querySelector('#fvRefreshProgress').hidden&&document.querySelector('#fvRefresh').disabled);
      assert.equal(qaRefreshCalls,calls+1,'reopen never restarts '+route);
      qaJob={...qaJob,state:'complete',completed:qaJob.total,label:'Updated',finishedAt:new Date().toISOString()};
      await page.waitForFunction(()=>document.querySelector('#fvRefreshProgress').hidden&&!document.querySelector('#fvRefresh').disabled);
    }
  }
  // Same selector across the shell. A selected historical date persists across
  // routes, is unaffected by live updates, and is cleared by explicit refresh.
  await open('home/overview','Dashboard');
  const liveAllTimeCards={};
  const readCards=()=>page.locator('#fvPage>.fv-strip .fv-metric-value').allTextContents();
  // Capture today's real lifetime presentation before applying a historical
  // date. Use a deliberately different historical fixture to catch leakage.
  for(const [route,title] of [['home/overview','Dashboard'],...routes]){
    await open(route,title);
    const selector='[data-period="all-time"]';
    await page.locator('#fvPage '+selector).click();
    await page.waitForFunction(sel=>document.querySelector('#fvPage '+sel)?.getAttribute('aria-pressed')==='true',selector);
    liveAllTimeCards[route]=await readCards();
  }
  await open('home/overview','Dashboard');
  const historic=await page.evaluate(()=>{
    const C=window.FanvueCore,date=C.addDays(C.londonDay(Date.now()),-1),stamp=date+'T23:00:00Z';
    const ov=JSON.parse(JSON.stringify(window.XTrackerCampaignReporting.getData()));
    ov.checkedAt=stamp;ov.ok=true;ov.viewHistoryVersion=2;
    for(const c of ov.campaigns)for(const r of c.rows||[]){r.paidAt=date;r.postedAt=date;r.metricAt=stamp;r.clicks=0;r.views=0;}
    return {ok:true,date,mode:'saved',capturedAt:stamp,overview:ov,discord:window.XTrackerCampaignReporting.discord(),directory:{accounts:[]},registry:{campaigns:[],builtIns:{},loaded:true},coverage:{campaigns:'saved',members:'saved',clicks:'saved'}};
  });
  await context.route('**/.netlify/functions/reporting-history?*',async route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(historic)}));
  const priorCalls=qaRefreshCalls;
  await page.locator('#fvReportDateButton').click();
  assert.ok(await page.locator('#fvReportDatePopover').evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.height>0;}),'date popover fits viewport');
  await page.locator('#fvReportYesterday').click();
  await page.waitForFunction(date=>document.querySelector('#fvShell').dataset.reportDate===date&&document.querySelector('.fv-report-note')?.textContent.includes('Saved report'),historic.date);
  const previous=await page.locator('#fvPage>.fv-strip .fv-metric-value').allTextContents();
  assert.equal(await page.evaluate(()=>window.FanvueUI.getMeasure('home-chart','clicks').weekTo),historic.date,'daily chart stops on the selected historical day');
  await page.evaluate(()=>window.dispatchEvent(new Event('xtracker:campaign-overview')));
  assert.deepEqual(await page.locator('#fvPage>.fv-strip .fv-metric-value').allTextContents(),previous,'live updates cannot replace the selected archive');
  for(const [route,title] of [['home/overview','Dashboard'],...routes]){
    await open(route,title);
    const selector='[data-period="all-time"]';
    await page.locator('#fvPage '+selector).click();
    await page.waitForFunction(sel=>document.querySelector('#fvPage '+sel)?.getAttribute('aria-pressed')==='true'&&document.querySelector('#fvShell').dataset.reportScope==='all-time',selector);
    assert.deepEqual(await readCards(),liveAllTimeCards[route],route+' All Time independent of reporting date');
    assert.equal(await page.locator('#fvShell').getAttribute('data-report-date'),historic.date,route+' retains global reporting date');
  }
  await open('gta-vi/overview','GTA VI');
  assert.equal(await page.locator('#fvShell').getAttribute('data-report-date'),historic.date,'global date across pages');
  assert.equal(qaRefreshCalls,priorCalls,'history selection never starts provider work');
  await page.locator('#fvPage>.fv-kpi-periods [data-period="last-week"]').click();
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/tracker-refresh')&&r.request().method()==='POST'),page.locator('#fvRefresh').click()]);
  await page.waitForFunction(()=>document.querySelector('#fvShell').dataset.reportDate==='today'&&document.querySelector('#fvPage>.fv-kpi-periods [aria-pressed="true"]')?.dataset.period==='all-time');
  assert.equal(await page.locator('#fvReportDateLabel').innerText(),'Today');
  assert.equal(qaRefreshCalls,priorCalls+1);
  qaJob={...qaJob,state:'complete',completed:qaJob.total,label:'Updated',finishedAt:new Date().toISOString()};
  await page.waitForFunction(()=>document.querySelector('#fvRefreshProgress').hidden&&!document.querySelector('#fvRefresh').disabled);
  await open('home/overview','Dashboard');assert.equal(await page.locator('#fvShell').getAttribute('data-report-date'),'today');
  const earlier=await page.evaluate(d=>window.FanvueCore.addDays(d,-1),historic.date);
  await context.unroute('**/.netlify/functions/reporting-history?*');
  await context.route('**/.netlify/functions/reporting-history?*',async route=>route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({ok:false,error:'No saved report for this date.'})}));
  await page.locator('#fvReportDateButton').click();
  await page.locator('#fvReportDateInput').fill(earlier);
  await page.waitForFunction(()=>document.querySelector('.fv-report-note')?.textContent.includes('No saved report'));
  await page.locator('#fvPage [data-period="all-time"]').click();
  await page.waitForFunction(()=>document.querySelector('#fvShell').dataset.reportScope==='all-time');
  assert.deepEqual(await readCards(),liveAllTimeCards['home/overview'],'All Time remains available even if weekly history is missing');
  await page.locator('#fvReportDateButton').click();await page.locator('#fvReportToday').click();
  assert.equal(await page.locator('#fvReportDateLabel').innerText(),'Today');
  await open('gta-vi/overview','GTA VI');
  const trafficRoute=route=>route!=='discord';
  const reconcileHeadlineCpc=async(label)=>{
    const cards=await page.locator('#fvPage>.fv-strip .fv-metric').evaluateAll(es=>Object.fromEntries(es.map(e=>[e.querySelector('.fv-metric-label>span:last-child')?.textContent,e.querySelector('.fv-metric-value .fv-num')?.textContent])));
    const spendLabel=cards['Live Spend']===undefined?'Spend':'Live Spend';
    assert.ok(cards[spendLabel]!==undefined,label+' Spend exists');
    assert.equal(spendLabel,label.endsWith(' this-week')?'Live Spend':'Spend',label+' correct period spend basis');
    if(cards.Clicks===undefined||cards.CPC===undefined)return;
    const numeric=v=>Number(v.replace(/[$,]/g,''));
    const cpc=numeric(cards.CPC);
    assert.ok([numeric(cards[spendLabel]),numeric(cards.Clicks),cpc].every(Number.isFinite),label+' numeric KPI values');
    const matched=await page.locator('#fvPage>.fv-strip [data-cpc-cost][data-cpc-clicks]').evaluateAll(es=>es.map(e=>({cost:Number(e.dataset.cpcCost),clicks:Number(e.dataset.cpcClicks)})));
    if(!matched.length){assert.equal(cpc,0,label+' unavailable CPC display');return;}
    assert.equal(matched.length,1,label+' one matched CPC cohort');
    const {cost,clicks}=matched[0];
    assert.ok(Number.isFinite(cost)&&cost>=0&&Number.isFinite(clicks)&&clicks>0,label+' valid matched cohort');
    assert.ok(Math.abs(cpc-cost/clicks)<=.005000001,label+' CPC equals matched paid live cost / attributed clicks');
    if(label==='gta-vi/overview all-time'){assert.equal(cost,69);assert.equal(clicks,43);assert.equal(cards.CPC,'$1.60');}
  };
  // Period controls on every KPI page use real period state without altering the listing scope.
  for(const [route,title] of routes){
    await open(route,title);
    const controls=page.locator('#fvPage>.fv-kpi-periods button');
    assert.deepEqual(await controls.evaluateAll(es=>es.map(e=>e.dataset.period)),['all-time','this-week','last-week'],route+' period order');
    for(const period of ['last-week','all-time','this-week']){
      await page.locator('#fvPage>.fv-kpi-periods [data-period="'+period+'"]').click();
      await page.waitForFunction(period=>document.querySelector('#fvPage>.fv-kpi-periods [aria-pressed="true"]')?.dataset.period===period,period);
      assert.equal(await page.locator('#fvPage>.fv-kpi-periods [aria-pressed="true"]').getAttribute('data-period'),period);
      const scopeAudit=await page.evaluate(period=>{
        const C=window.FanvueCore,U=window.FanvueUI,clock=window.FanvueApp.reportingDate.now(),today=C.londonDay(clock),week=C.weekStart(today);
        const from=period==='last-week'?C.addDays(week,-7):week,to=period==='last-week'?C.addDays(week,-1):today;
        const host=document.querySelector('#fvPage>.fv-chart-panel .fv-chart');
        const select=document.querySelector('#fvPage>.fv-chart-panel select[data-chart-measure]');
        const keys=select?[...select.options].map(o=>o.value):[host.dataset.measure];
        if(keys.includes('published'))throw Error('Separate Published Posts measure must not appear');
        return keys.filter(k=>U.getMeasure(host.id,k)?.period==='Day').map(k=>{
          const m=U.getMeasure(host.id,k),points=U.chartPoints(m,clock);
          return {key:k,ok:m.weekFrom===from&&m.weekTo===to&&m.series.every(p=>p.week==='assigned'||(p.week>=from&&p.week<=to))&&points.filter(p=>p.week!=='assigned'&&p.week>to).every(p=>p.value===null),from:m.weekFrom,to:m.weekTo};
        });
      },period);
      assert.ok(scopeAudit.length&&scopeAudit.every(m=>m.ok),route+' '+period+' every daily measure uses selected bounds '+JSON.stringify(scopeAudit));
      if(route.endsWith('/untracked'))assert.equal(await page.evaluate(()=>{const host=document.querySelector('#fvPage>.fv-chart-panel .fv-chart');return (window.FanvueUI.getMeasure(host.id,'clicks')?.series||[]).some(p=>p.value>0)}),false,route+' does not inherit tracked click history');
      assert.equal(await page.locator('#fvPage>.fv-strip .fv-metric').count(),trafficRoute(route)?5:4);
      if(trafficRoute(route)&&route!=='guru-promotion/overview')await reconcileHeadlineCpc(route+' '+period);
      if(route==='guru-promotion/overview'){assert.deepEqual(await page.locator('#fvPage>.fv-strip .fv-metric-label>span:last-child').allTextContents(),['Likes','Views',period==='this-week'?'Live Spend':'Spend','Engagement Rate',period==='this-week'?'Live RTs':'Paid RTs']);assert.match(await page.locator('#fvPage>.fv-strip .fv-metric').nth(3).locator('.fv-num').innerText(),/^\d+[.,]\d{2}%$/);}
      assert.deepEqual(await page.locator('#fvPage .fv-num').evaluateAll(es=>es.map(e=>e.textContent.trim()).filter(s=>/^\-?\$\d/.test(s)&&!/^\-?\$[\d,]+\.\d{2}$/.test(s))),[],route+' '+period+' currency precision');
      assert.ok(await page.locator('#fvPage>.fv-kpi-periods').evaluate(e=>e.scrollWidth<=e.clientWidth+1),route+' period controls fit');
    }
  }
  await open('gta-vi/overview','GTA VI');
  // Capture every page at every tested width before detailed assertions, even if later QA fails.
  {
   await page.evaluate(()=>Promise.race([document.fonts?.ready||Promise.resolve(),new Promise(r=>setTimeout(r,2000))]));
   for(const [route,title] of routes){
    await open(route,title);
    await page.screenshot({path:dir+'/sweep-'+viewport.width+'-'+route.replaceAll('/','-')+'.png',fullPage:true});
   }
   await page.evaluate(()=>location.hash='all-accounts');
   await page.waitForFunction(()=>document.querySelector('#acc-table .fv-account-plain'));
   await page.screenshot({path:dir+'/sweep-'+viewport.width+'-accounts.png',fullPage:true});
   await open('home/overview','Dashboard');
   for(const period of ['this-week','last-week','all-time']){
    await page.locator('[data-period="'+period+'"]').click();
    await page.waitForFunction(p=>document.querySelector('[data-period="'+p+'"]')?.getAttribute('aria-pressed')==='true',period);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await page.screenshot({path:dir+'/sweep-'+viewport.width+'-dashboard-'+period+'.png',fullPage:true});
   }
   await open('gta-vi/overview','GTA VI');
  }
  if(viewport.width<768){
   const menu=page.locator('#fvMenu'),sidebar=page.locator('#fvSidebar');
   assert.equal(await menu.locator('svg path').getAttribute('d'),'M4 7h16M4 12h16M4 17h16','standard hamburger');
   await menu.click();
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('#fvSidebar')).opacity==='1');
   assert.equal(await menu.getAttribute('aria-expanded'),'true');
   const animation=await sidebar.evaluate(e=>({duration:getComputedStyle(e).transitionDuration,timing:getComputedStyle(e).transitionTimingFunction}));
   assert.ok(animation.duration.split(',').every(v=>parseFloat(v)<=.2),'short dropdown animation');
   await page.evaluate(()=>window.dispatchEvent(new Event('xtracker:data')));
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.equal(await menu.getAttribute('aria-expanded'),'true','menu stays open during feed refresh');
   assert.equal(await sidebar.evaluate(e=>getComputedStyle(e).visibility),'visible');
   await page.locator('#fvNav a[href="#home"]').click();
   await page.waitForFunction(()=>document.querySelector('#fvTitle').textContent==='Dashboard');
   assert.equal(await menu.getAttribute('aria-expanded'),'false','menu closes on destination selection');
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('#fvSidebar')).visibility==='hidden');
   assert.ok(await sidebar.evaluate(e=>!e.closest('#fvShell').classList.contains('is-nav-open')));
   await menu.click();await page.screenshot({path:dir+'/'+viewport.width+'-menu-open.png'});
   await menu.click();await page.waitForFunction(()=>getComputedStyle(document.querySelector('#fvSidebar')).visibility==='hidden');
   await menu.click();await page.keyboard.press('Escape');
   assert.equal(await menu.getAttribute('aria-label'),'Open menu');
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('#fvSidebar')).visibility==='hidden');
   await page.emulateMedia({reducedMotion:'reduce'});
   await menu.click();
   assert.ok((await sidebar.evaluate(e=>getComputedStyle(e).transitionDuration)).split(',').every(v=>parseFloat(v)<=.001),'respect reduced motion');
   await menu.click();await page.emulateMedia({reducedMotion:'no-preference'});
   await open('gta-vi/overview','GTA VI');
  }
  // Back is an explicit Dashboard destination, even after visiting a different page.
  await open('x-articles/overview','X Articles');
  assert.equal(await page.locator('#fvTitleChip svg').count(),0,'no X title logo');
  const postChoice=page.locator('select[data-chart-measure="xa-chart"]');
  await postChoice.selectOption('gained');await page.waitForFunction(()=>document.querySelector('#xa-chart')?.dataset.measure==='gained');
  await page.locator('#fvPage>.fv-strip [data-posts-chart="xa-chart"]').click();await page.waitForFunction(()=>document.querySelector('#xa-chart')?.dataset.measure==='posts'&&document.querySelector('#xa-chart-posts'));
  assert.ok(await page.locator('#xa-chart-posts').isVisible(),'period post breakdown visible');
  assert.equal(await page.locator('#xa-chart-posts').evaluate(e=>e.getBoundingClientRect().right<=innerWidth+1),true,'post breakdown fits viewport');
  await page.locator('#fvPage>.fv-kpi-periods [data-period="last-week"]').click();
  await page.waitForFunction(()=>document.querySelector('#xa-chart-posts-t')?.textContent.includes('Last Week'));
  await page.locator('#fvPage>.fv-kpi-periods [data-period="this-week"]').click();
  await page.waitForFunction(()=>document.querySelector('#xa-chart-posts-t')?.textContent.includes('This Week'));
  await postChoice.selectOption('clicks');await page.waitForFunction(()=>!document.querySelector('#xa-chart-posts'));
  await open('gta-vi/tracked','GTA VI');
  assert.equal(await page.locator('#fvBack svg path').getAttribute('d'),'M19 12H5m6-6-6 6 6 6');
  await page.locator('#fvBack').click();
  await page.waitForFunction(()=>location.hash==='#home'&&document.querySelector('#fvTitle')?.textContent==='Dashboard');
  assert.equal(await page.locator('#fvBack').isVisible(),false,'Back hidden on Dashboard');
  await open('gta-vi/overview','GTA VI');
  // The sidebar must never become a scroll container or shift during route changes.
  const sidebarState=()=>page.evaluate(()=>{
   const s=document.querySelector('#fvSidebar'),r=s.getBoundingClientRect(),c=getComputedStyle(s);
   return {x:r.x,y:r.y,width:r.width,position:c.position,overflow:c.overflowY,scroll:s.scrollTop,fits:s.scrollHeight<=s.clientHeight+1,main:document.querySelector('#mainContent').getBoundingClientRect().left};
  });
  const navBefore=await sidebarState();
  assert.equal(navBefore.position,'fixed');assert.equal(navBefore.overflow,'clip');assert.equal(navBefore.scroll,0);assert.ok(navBefore.fits,'all navigation links fit or paginate');
  await page.evaluate(()=>{window.__stableNav=document.querySelector('#fvNav a.fv-nav-item');window.dispatchEvent(new Event('xtracker:data'));});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(()=>window.__stableNav===document.querySelector('#fvNav a.fv-nav-item')),true,'refresh must preserve navigation nodes');
  if(viewport.width>=768){
   assert.ok(navBefore.main>=navBefore.width-1,'content stays outside fixed sidebar');
   await page.evaluate(()=>{document.body.style.minHeight='2400px';window.scrollTo(0,600);});
   const afterScroll=await sidebarState();close([navBefore.x,navBefore.y],[afterScroll.x,afterScroll.y],'sidebar fixed while content scrolls');assert.equal(afterScroll.scroll,0);
   await page.evaluate(()=>{document.body.style.minHeight='';window.scrollTo(0,0);});
  }
  const geometry=()=>page.evaluate(()=>{
   const box=el=>{const r=el.getBoundingClientRect();return [r.x,r.y+scrollY,r.width,r.height].map(n=>Math.round(n*10)/10);};
   const q=s=>document.querySelector(s);
   const top='#fvPage > ';
   const chart=q(top+'.fv-chart-panel'),table=q(top+'.fv-table-panel'),strip=q(top+'.fv-strip');
   const contained=(el,outer)=>{const a=el.getBoundingClientRect(),b=outer.getBoundingClientRect();return a.left>=b.left-1&&a.top>=b.top-1&&a.right<=b.right+1&&a.bottom<=b.bottom+1;};
   const heads=[chart,table].filter(Boolean).every(panel=>{const header=panel.querySelector('.fv-panel-head'),title=header.querySelector('h2');return contained(header,panel)&&contained(title,header)&&title.getBoundingClientRect().left>=panel.getBoundingClientRect().left+(innerWidth<768&&panel.classList.contains('fv-table-panel')?0:10);});
   return {heads,title:box(q('#fvHeader .fv-title')).slice(0,2),header:box(q('#fvHeader')),strip:box(strip),card:box(strip.querySelector('.fv-metric')),chart:box(chart),plot:box(chart.querySelector('.fv-plot')),list:table?box(table).slice(0,3):[],toolbar:table?box(table.querySelector('.fv-table-tools')):[],cols:table?[...table.querySelectorAll('thead th')].map(e=>box(e)[2]):[],overflow:document.documentElement.scrollWidth>innerWidth+1,slots:chart.querySelectorAll('.fv-hit').length,bars:chart.querySelectorAll('[data-bar]').length,labels:chart.querySelectorAll('.fv-bar-value').length,cards:strip.querySelectorAll('.fv-metric').length};
  });
  const auditContrast=async(route)=>{
   const violations=await page.evaluate(()=>{
    const mobile=innerWidth<768,all=s=>[...document.querySelectorAll(s)],css=e=>getComputedStyle(e),rect=e=>e.getBoundingClientRect();
    const lum=color=>{const x=color.match(/[0-9.]+/g).slice(0,3).map(n=>{const v=Number(n)/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return x.reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);};
    const ratio=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
    const cards=all('#fvPage>.fv-strip>.fv-metric,#fvPage>.fv-chart-panel,#fvPage>.fv-home-discord,#fvPage>.fv-support'+(mobile?',#fvPage .fv-table-panel tbody>tr.fv-row':',#fvPage>.fv-table-panel'));
    const nums=all('#fvPage :is(.fv-metric-value,.fv-tile-value,.fv-inline-metrics,.fv-detail-grid,.fv-original-context) .fv-num'+(mobile?',#fvPage .fv-table-panel tbody>tr.fv-row .fv-num':''));
    const bad=[];
    for(const e of cards){const s=css(e),width=parseFloat(s.borderTopWidth),key=e.classList.contains('fv-metric');if(e.classList.contains('fv-home-discord')){if(width!==(mobile?1:2)||s.borderTopColor!=='rgb(114, 125, 255)')bad.push({border:e.className,width,color:s.borderTopColor});continue;}if(key?(width!==(mobile?1:3)||ratio(s.borderTopColor,s.backgroundColor)<3):(width>0&&(!mobile&&e.classList.contains('fv-table-panel')?(width!==1||!['rgb(53, 53, 53)','rgb(64, 64, 64)'].includes(s.borderTopColor)):(width!==(mobile?1:2)||!(mobile?['rgb(58, 58, 61)']:['rgb(73, 73, 73)','rgb(90, 90, 90)']).includes(s.borderTopColor)))))bad.push({border:e.className,width,color:s.borderTopColor,bg:s.backgroundColor});}
    for(const e of nums){const s=css(e),p=rect(e.parentElement),r=rect(e);if(s.backgroundColor!=='rgba(0, 0, 0, 0)'||parseFloat(s.borderTopLeftRadius)!==0||e.scrollWidth>e.clientWidth+1||r.width>p.width+1)bad.push({number:e.textContent,bg:s.backgroundColor,radius:s.borderTopLeftRadius,width:e.clientWidth,scroll:e.scrollWidth,parent:p.width});}
    if(!mobile)for(const e of all('#fvPage .fv-table-panel tr.fv-row .fv-num'))if(css(e).backgroundColor!=='rgba(0, 0, 0, 0)')bad.push({desktopTablePill:e.textContent});
    return bad;
   });
   assert.equal(violations.length,0,route+' contrast / plain numeric text contract '+JSON.stringify(violations));
  };
  const auditPhone=async(route)=>{
   await auditContrast(route);
   assert.equal(await page.locator('#mainContent').evaluate(e=>parseFloat(getComputedStyle(e).paddingTop)),viewport.width<768?48:52,route+' shared page top padding');
   assert.ok(await page.locator('#fvPage .fv-num').evaluateAll(es=>es.every(e=>getComputedStyle(e).fontVariantNumeric.includes('tabular-nums'))),route+' consistent numeric alignment');
   if(viewport.width<768)assert.ok(await page.locator('#fvPage :is(.fv-subnav button,.fv-kpi-periods button,.fv-home-discord-link)').evaluateAll(es=>es.every(e=>getComputedStyle(e).touchAction==='manipulation')),route+' phone controls respond to taps');
   if(viewport.width>=768){
    assert.ok(await page.locator('#fvPage>.fv-kpi-periods').evaluateAll(es=>es.every(e=>{const last=e.lastElementChild;return last&&Math.abs(last.getBoundingClientRect().right-e.closest('#fvPage').getBoundingClientRect().right)<=1.1;})),route+' right-aligned desktop period selectors (visible button geometry)');
    assert.ok(await page.evaluate(()=>{const p=document.querySelector('#fvPage'),r=p.querySelector(':scope > .fv-kpi-periods'),l=p.querySelector(':scope > .fv-subnav,:scope > .fv-view-slot');if(!r||!l)return true;const a=l.getBoundingClientRect(),b=r.getBoundingClientRect(),c=p.getBoundingClientRect();const f=l.firstElementChild?.getBoundingClientRect(),z=r.lastElementChild?.getBoundingClientRect();return !!f&&!!z&&Math.abs(f.top+f.height/2-z.top-z.height/2)<=2&&f.right<=z.left&&Math.abs(f.left-c.left)<=2&&Math.abs(z.right-c.right)<=2;}),route+' shared left/right desktop toolbar (button geometry)');
    assert.equal(await page.locator('#fvBack').evaluate(e=>getComputedStyle(e).height),'34px',route+' compact desktop Back slot');
    assert.equal(await page.locator('#fvHeader').evaluate(e=>getComputedStyle(e).marginBottom),'32px',route+' compact shared desktop header');
    return;
   }
   const result=await page.evaluate(()=>{
    const home=document.querySelector('#fvPage').classList.contains('fv-dashboard-layout');
    const q=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)],rect=e=>e.getBoundingClientRect(),style=e=>getComputedStyle(e);
    const white=e=>style(e).color==='rgb(255, 255, 255)',visible=e=>style(e).display!=='none'&&rect(e).width>0&&rect(e).height>0;
    const accent=e=>{const v=style(e).getPropertyValue('--fv-hover-outline').trim();return /^#[\da-f]{6}$/i.test(v)?'rgb('+[1,3,5].map(i=>parseInt(v.slice(i,i+2),16)).join(', ')+')':v;};
    const title=q('#fvTitle'),head=q('#fvHeader'),top=q('.fv-mobile-top'),body=q('#fvPage');
    const panels=all('#fvPage>.fv-panel:not(.fv-strip),#fvPage>.fv-strip>.fv-metric');
    const nums=all('#fvPage>.fv-strip .fv-metric-value .fv-num'),labels=all('#fvPage>.fv-strip .fv-metric-label');
    const cells=all('#fvPage .fv-table tbody>tr.fv-row>td[data-column]');
    const filters=all('#fvPage .fv-table-tools .fv-select select,#fvPage .fv-table-tools .fv-search,#fvPage .fv-mobile-sort select');
    const rows=all('#fvPage .fv-table tbody>tr.fv-row');
    const inside=(e,o)=>rect(e).left>=rect(o).left-1&&rect(e).right<=rect(o).right+1;
    return {
     titleGap:rect(title).top-rect(top).bottom,belowTitle:rect(q('.fv-head-tools')).top-rect(title).bottom,
     afterHeader:rect(body).top-rect(head).bottom,sideMargins:[rect(body).left,innerWidth-rect(body).right],
     borders:panels.every(e=>e.classList.contains('fv-table-panel')?parseFloat(style(e).borderTopWidth)===0:parseFloat(style(e).borderTopWidth)===1&&parseFloat(style(e).borderTopLeftRadius)>=10),
     labelTheme:labels.every(e=>white(e.lastElementChild)&&style(e.lastElementChild).backgroundColor==='rgba(0, 0, 0, 0)'),valueWhite:nums.every(white),heavy:nums.every(e=>Number(style(e).fontWeight)>=850),
     numericSizes:nums.filter(e=>e.textContent.trim().length<=5).map(e=>parseFloat(style(e).fontSize)),
     tableNumbers:all('#fvPage .fv-table tbody>tr.fv-row .fv-num').every(e=>Number(style(e).fontWeight)>=850&&parseFloat(style(e).fontSize)>=(e.hasAttribute('data-num-length')?12:14)),
     rowBorders:rows.every(e=>parseFloat(style(e).borderTopWidth)===1&&parseFloat(style(e).borderTopLeftRadius)>=10&&inside(e,e.closest('.fv-table-panel'))),
     cellVisible:cells.every(e=>visible(e)&&inside(e,e.closest('tr'))),
     cellWhite:cells.every(e=>white(e)||e.classList.contains('is-highlighted-number')),
     labelsTheme:cells.filter(e=>!e.classList.contains('is-name')&&e.dataset.column!=='age').every(e=>getComputedStyle(e,'::before').color==='rgb(255, 255, 255)'&&getComputedStyle(e,'::before').backgroundColor==='rgba(0, 0, 0, 0)'),
     filtersVisible:filters.every(e=>visible(e)&&inside(e,e.closest('.fv-table-panel'))&&rect(e).height>=44),
     noOverflow:document.documentElement.scrollWidth<=innerWidth+1
    };
   });
   assert.ok(result.titleGap>=40&&result.titleGap<=72,route+' comfortable black spacing above title '+JSON.stringify(result));
   assert.ok(result.belowTitle>=10&&Math.abs(result.afterHeader-20)<=1,route+' space below title and header');
   assert.ok(Math.abs(result.sideMargins[0]-result.sideMargins[1])<=2,route+' balanced page margins');
   assert.ok(result.borders&&result.labelTheme&&result.valueWhite&&result.heavy,route+' bold white metrics and stronger borders '+JSON.stringify(result));
   assert.ok(result.numericSizes.every(n=>n>=(viewport.width>=360?28:24)),route+' large short KPI figures '+result.numericSizes);
   assert.ok(result.tableNumbers&&result.rowBorders&&result.cellVisible&&result.cellWhite&&result.labelsTheme&&result.filtersVisible&&result.noOverflow,route+' readable full-width listings '+JSON.stringify(result));
   const hierarchy=await page.evaluate(()=>{
    const nodes=[...document.querySelectorAll('#fvPage .fv-table tbody>tr.fv-row td[data-column]:not(.is-name):not([data-column="age"])')];
    return nodes.filter(e=>{const s=getComputedStyle(e),l=getComputedStyle(e,'::before'),v=e.querySelector('.fv-num');return s.boxShadow!=='none'||parseFloat(s.borderBottomWidth)!==0||(v&&!(Number(l.fontWeight)<Number(getComputedStyle(v).fontWeight)&&(v.hasAttribute('data-num-length')?parseFloat(l.fontSize)<=parseFloat(getComputedStyle(v).fontSize):parseFloat(l.fontSize)<parseFloat(getComputedStyle(v).fontSize))));}).map(e=>({column:e.dataset.column,shadow:getComputedStyle(e).boxShadow,border:getComputedStyle(e).borderBottomWidth,label:getComputedStyle(e,'::before').fontWeight,value:e.querySelector('.fv-num')?getComputedStyle(e.querySelector('.fv-num')).fontWeight:null}));
   });
   assert.equal(hierarchy.length,0,route+' quiet labels and single-layer cards '+JSON.stringify(hierarchy));
  };
  const kpiStyle=()=>page.evaluate(()=>{const card=document.querySelector('#fvPage>.fv-strip>.fv-metric'),label=card.querySelector('.fv-metric-label'),tag=label.lastElementChild,value=card.querySelector('.fv-metric-value'),style=e=>getComputedStyle(e),rect=e=>e.getBoundingClientRect();return {height:rect(card).height,radius:style(card).borderTopLeftRadius,padding:style(card).padding,align:style(card).alignItems,justify:style(card).justifyContent,labelFont:style(label).fontSize,labelAlign:style(label).justifyContent,tagPadding:style(tag).padding,tagRadius:style(tag).borderTopLeftRadius,tagBackground:style(tag).backgroundColor,valueAlign:style(value).justifyContent,valueTextAlign:style(value).textAlign,valueWeight:style(value).fontWeight};});
   let reference,cols,kpiReference;
  for(const [route,title] of routes){
   await open(route,title);await page.screenshot({path:dir+'/'+viewport.width+'-'+route.replaceAll('/','-')+'.png',fullPage:true});const g=await geometry();
   const visual=await page.evaluate(()=>{const panel=document.querySelector('#fvPage>.fv-table-panel'),rows=[...panel.querySelectorAll('tbody>tr.fv-row')],bounds=panel.getBoundingClientRect();return {yellow:panel.querySelectorAll('th.is-user-sorted,td.is-highlighted-number,[data-user-sort]').length,clipped:rows.some(row=>{const r=row.getBoundingClientRect();return r.left<bounds.left-1||r.right>bounds.right+1||[...row.children].some(cell=>{const b=cell.getBoundingClientRect();return getComputedStyle(cell).display!=='none'&&(b.right>r.right+1||b.left<r.left-1);});})};});
   assert.equal(visual.yellow,0,route+' default sort must be neutral');
   if(route==='gta-vi/tracked'){
    assert.equal(await page.locator('#fvNav a[href="#viral-qrts"]').count(),0,'redundant Viral QRTs navigation hidden');
    assert.ok(await page.locator('#gta-tracked .fv-row').filter({hasText:'@qa5'}).count()>0,'Mandy remains in tracked listings');
    assert.equal(await page.locator('#gta-tracked .fv-row').filter({hasText:'@qa_ig'}).count(),0,'untracked Instagram excluded');
   }
   if(route==='gta-vi/untracked')assert.ok(await page.locator('#gta-untracked .fv-row').filter({hasText:'@qa_ig'}).count()>0,'Instagram included in Untracked');
   if(viewport.width>=768)assert.ok(await page.locator('#fvPage>.fv-table-panel tbody>tr.fv-row').evaluateAll(rows=>rows.every(r=>r.getBoundingClientRect().height<=40)),'compact desktop campaign rows');
   assert.equal(await page.locator('#fvPage .fv-list-headline').count(),0,'no captions in listings');
   if(viewport.width<768)assert.equal(visual.clipped,false,route+' mobile rows must fit');
   const inset=await page.evaluate(()=>[...document.querySelectorAll('#fvPage>.fv-chart-panel>.fv-panel-head select[data-chart-measure],#fvPage>.fv-panel>.fv-panel-head .fv-control')].filter(e=>e.getBoundingClientRect().width>0).every(e=>{const a=e.getBoundingClientRect(),b=e.closest('.fv-panel-head').getBoundingClientRect(),p=e.closest('.fv-panel').getBoundingClientRect();return a.top-b.top>=6&&b.bottom-a.bottom>=6&&a.left-p.left>=8&&p.right-a.right>=8;}));
   assert.ok(inset,route+' nested controls have breathing room');
   assert.ok(await page.locator('#fvPage>.fv-chart-panel .fv-chart-scope').isVisible(),route+' explicit daily chart period');
   assert.match(await page.locator('#fvPage>.fv-table-panel>.fv-panel-head h2').innerText(),route==='discord'?/Weekly History/:/All-Time Listings/);
   if(viewport.width<768&&route==='discord'){
    assert.ok(await page.locator('#fvPage>.fv-chart-panel select[data-chart-measure]').isVisible(),'Discord live-style multi-metric control');
    const result=await page.locator('#fvPage>.fv-chart-panel>.fv-panel-head').evaluate(e=>{const rect=n=>n.getBoundingClientRect(),h=rect(e),t=rect(e.querySelector('h2')),s=rect(e.querySelector('.fv-select')),n=rect(e.querySelector('.fv-chart-scope'));return t.right<=s.left+1&&n.right<=s.left+1&&s.top>=h.top+5&&s.bottom<=h.bottom-5&&n.top>=t.bottom-1&&n.bottom<=h.bottom+1;});
    assert.ok(result,'Discord chart metric and week scope fit without clipping');
   }
   const finish=await page.evaluate(()=>{const card=document.querySelector('#fvPage>.fv-strip>.fv-metric'),label=card.querySelector('.fv-metric-label'),value=card.querySelector('.fv-metric-value'),s=getComputedStyle(card),v=getComputedStyle(value),rect=card.getBoundingClientRect(),a=label.getBoundingClientRect(),z=value.getBoundingClientRect();return {background:s.backgroundColor,gradient:s.backgroundImage,radius:parseFloat(s.borderTopLeftRadius),weight:Number(v.fontWeight),center:Math.abs((a.top+z.bottom)/2-(rect.top+rect.bottom)/2),aligned:s.alignItems,justify:s.justifyContent};});
   if(viewport.width<768){
    assert.ok(["rgb(53, 23, 37)","rgb(38, 27, 61)","rgb(51, 35, 15)","rgb(34, 37, 42)","rgb(25, 43, 67)","rgb(33, 26, 61)","rgb(32, 40, 52)","rgb(18, 49, 58)","rgb(21, 52, 46)","rgb(24, 51, 34)"].includes(finish.background),route+' campaign-tinted KPI card '+JSON.stringify(finish));
    assert.equal(finish.radius,14);assert.ok(['flex-start','start','flow-start'].includes(finish.aligned),'left aligned card '+JSON.stringify(finish));assert.equal(finish.justify,'space-between');assert.ok(finish.weight>=850);
   }else{assert.ok(["rgb(53, 23, 37)","rgb(38, 27, 61)","rgb(51, 35, 15)","rgb(34, 37, 42)","rgb(25, 43, 67)","rgb(33, 26, 61)","rgb(32, 40, 52)","rgb(18, 49, 58)","rgb(21, 52, 46)","rgb(24, 51, 34)"].includes(finish.background),route+' campaign-tinted card');assert.equal(finish.gradient,'none');assert.equal(finish.radius,12);assert.ok(finish.weight>=850);const surfaces=await page.evaluate(()=>[...document.querySelectorAll('#fvPage>.fv-chart-panel,#fvPage>.fv-chart-panel>.fv-chart,#fvPage>.fv-table-panel,#fvPage>.fv-table-panel>.fv-table-tools,#fvPage .fv-table th,#fvPage .fv-table tbody tr.fv-row td')].every(e=>['rgb(0, 0, 0)','rgba(0, 0, 0, 0)'].includes(getComputedStyle(e).backgroundColor)));assert.equal(surfaces,true,route+' black surfaces');assert.ok(['flex-start','start','flow-start'].includes(finish.aligned),route+' left aligned card');assert.equal(finish.justify,'space-between');}
   assert.equal(g.heads,true,route+' headings must stay inside panels');assert.equal(g.cards,trafficRoute(route)?5:4,route+' headline cards');assert.equal(g.slots,7,route+' seven dates');assert.ok(g.bars<=7);assert.equal(g.labels,0);assert.equal(g.overflow,false,route+' document overflow');
   const signature=await kpiStyle();if(!kpiReference)kpiReference=signature;else assert.deepEqual(signature,kpiReference,route+' shared KPI styling');
    if(!reference)reference=g;
   for(const k of ['title','header'])close(g[k],reference[k],viewport.width+' '+route+' '+k);
   for(const k of ['strip','chart','plot','list'])close([g[k][0],g[k][2]],[reference[k][0],reference[k][2]],viewport.width+' '+route+' '+k+' horizontal alignment');
   if(route!=='discord'&&viewport.width>=768){if(!cols)cols=g.cols;close(g.cols,cols,route+' column widths');}
   await auditPhone(route);
   await page.screenshot({path:dir+'/'+viewport.width+'-'+route.replaceAll('/','-')+'.png',fullPage:true});
  }
  await open('gta-vi/overview','GTA VI');
  const before=await geometry();
  await page.evaluate(()=>{window.__qaChart=document.querySelector('#fvPage .fv-chart');window.__qaCard=document.querySelector('#fvPage .fv-metric');});
  if(viewport.width>=768)await page.locator('#gta-overview [data-sort="views"]').click();
  else await page.locator('#gta-overview [data-mobile-sort]').selectOption('views:-1');
  const after=await geometry();
  const highlight=await page.evaluate(()=>{
    const table=document.querySelector('#gta-overview'),cells=[...table.querySelectorAll('tbody>tr.fv-row td[data-column="views"] .fv-num')];
    const yellow=el=>getComputedStyle(el).color==='rgb(199, 181, 255)';
    return {numeric:cells.length,selected:cells.every(yellow),others:[...table.querySelectorAll('tbody>tr.fv-row td:not([data-column="views"]) .fv-num')].some(yellow),missing:[...table.querySelectorAll('tbody>tr.fv-row td.is-highlighted-number .fv-dash')].length,
      wrongColumn:table.querySelectorAll('td.is-highlighted-number:not([data-column="views"])').length,
      dividers:[...table.querySelectorAll('tbody>tr.fv-row td:not(:last-child)')].every(td=>getComputedStyle(td).borderRightWidth==='1px'&&getComputedStyle(td).borderRightColor==='rgb(37, 37, 37)')};
  });
  assert.ok(highlight.numeric>0&&highlight.selected&&!highlight.others&&!highlight.missing&&!highlight.wrongColumn,'only explicitly selected numeric values use the campaign colour');
  if(viewport.width>=768)assert.ok(highlight.dividers,'subtle vertical cell dividers');
  assert.equal(await page.locator(viewport.width>=768?'#gta-overview th.is-user-sorted':'#gta-overview [data-user-sort]').count(),1,'only explicit sort indicated');
  for(const k of ['strip','chart','plot','list','toolbar','cols'])close(after[k],before[k],viewport.width+' sort '+k);
  assert.equal(await page.evaluate(()=>window.__qaChart===document.querySelector('#fvPage .fv-chart')&&window.__qaCard===document.querySelector('#fvPage .fv-metric')),true,'sort preserves chart and cards');
  const type=page.locator('#gta-overview [data-xfilter="type"]');
  if(await type.count()){await type.selectOption('QRT');const filtered=await geometry();for(const k of ['strip','chart','plot','list','toolbar','cols'])close(filtered[k],before[k],viewport.width+' filter '+k);}
  await page.evaluate(()=>location.hash='all-accounts');
  await page.waitForFunction(()=>document.querySelector('#acc-table .fv-account-plain'));
  assert.equal(await page.locator('#acc-table .fv-account-tag,#acc-table .fv-value-badge,#acc-table .is-best-value').count(),0);
  await checkReportControl('Accounts');
  const accountBounds=await page.evaluate(()=>{const panel=document.querySelector('#acc-table'),head=panel.querySelector('.fv-panel-head'),title=head.querySelector('h2'),a=panel.getBoundingClientRect(),b=head.getBoundingClientRect(),c=title.getBoundingClientRect();return {contained:b.left>=a.left-1&&b.top>=a.top-1&&b.right<=a.right+1&&c.left>=a.left+(innerWidth<768?0:10)&&c.top>=b.top-1&&c.bottom<=b.bottom+1,title:[document.querySelector('#fvHeader .fv-title').getBoundingClientRect().x,document.querySelector('#fvHeader .fv-title').getBoundingClientRect().y+scrollY],header:[...['x','y','width','height'].map(k=>document.querySelector('#fvHeader').getBoundingClientRect()[k])]};});
  assert.ok(accountBounds.contained,'Accounts heading must stay inside its panel');
  assert.ok(await page.locator('#acc-table .fv-account-mark').count()>0,'account initials are present');
  assert.equal(await page.locator('#acc-table .fv-account-tag,#acc-table .fv-value-badge').count(),0,'no account tags');
  if(viewport.width<768){
   const cards=await page.evaluate(()=>[...document.querySelectorAll('#acc-table tbody>tr.fv-row')].map(r=>({width:r.getBoundingClientRect().width,clipped:[...r.querySelectorAll('td[data-column]')].some(c=>getComputedStyle(c).display==='none'||c.getBoundingClientRect().right>r.getBoundingClientRect().right+1)})));
   assert.ok(cards.every(r=>r.width<=viewport.width-20&&!r.clipped),'mobile Accounts fits its panel');
  }
  close(accountBounds.title,reference.title,viewport.width+' Accounts title');
  await auditPhone('Accounts');
  const accountHeader=await page.locator('#acc-table thead').innerText().catch(()=> '');
  if(viewport.width>=768)assert.match(accountHeader,/Last Post/);
  await page.locator('#acc-table [data-search]').fill('unused');assert.equal(await page.locator('#acc-table .fv-account-plain').innerText(),'@unused');
  assert.equal(await page.locator('#acc-table .fv-filter,#acc-table [data-xfilter],#acc-table [data-filter]').count(),0,'no separate Accounts filters');
  await page.locator('#acc-table [data-search]').fill('');
  assert.equal(await page.locator('#acc-table th.is-user-sorted,#acc-table td.is-highlighted-number').count(),0,'neutral default Accounts order');
  assert.equal(await page.locator('#acc-table th[data-column="age"]').getAttribute('aria-sort'),'descending','Accounts default newest first');
  if(viewport.width>=768)await page.locator('#acc-table [data-sort="clicks"]').click();
  else await page.locator('#acc-table [data-mobile-sort]').selectOption('clicks:-1');
  const accountSort=await page.evaluate(()=>{
   const t=document.querySelector('#acc-table'),cells=[...t.querySelectorAll('td.is-highlighted-number')],selected=getComputedStyle(t).getPropertyValue('--fv-selection').trim();
   const rgb='rgb('+[1,3,5].map(i=>parseInt(selected.slice(i,i+2),16)).join(', ')+')';
   return cells.length>0&&cells.every(e=>e.dataset.column==='clicks'&&e.querySelector('.fv-num')&&getComputedStyle(e.querySelector('.fv-num')).color===rgb);
  });
  assert.ok(accountSort,'Accounts uses shared explicit metric sort colour');
  await page.screenshot({path:dir+'/'+viewport.width+'-accounts.png',fullPage:true});
  const usedRow=page.locator('#acc-table .fv-row').filter({hasText:'@qa'}).first();
  if(await usedRow.count()){
   await usedRow.locator('[data-expand]').click();
   assert.ok(await page.locator('#acc-table .fv-account-history-row').count()>0,'account details contain actual placement history');
   assert.equal(await page.locator('#acc-table .fv-detail-grid,#acc-table .fv-publisher-costs').count(),0,'no duplicate detail cards');
   await usedRow.locator('[data-expand]').click();
  }
  await open('home/overview','Dashboard');
  assert.deepEqual(await page.locator('#fvPage>.fv-subnav [data-view]').evaluateAll(buttons=>buttons.map(b=>b.dataset.view)),['overview','tracked','untracked'],'Dashboard tracking scopes');
  assert.deepEqual(await page.locator('#fvPage>.fv-kpi-periods [data-period]').evaluateAll(buttons=>buttons.map(b=>b.dataset.period)),['all-time','this-week','last-week'],'period order');
  assert.equal(await page.locator('#fvPage>.fv-kpi-periods [aria-pressed="true"]').getAttribute('data-period'),'all-time','Dashboard defaults to All Time');
  let homeReference;
  for(const period of ['this-week','last-week','all-time','this-week','all-time']){
   await page.locator('[data-period="'+period+'"]').click();
   await page.waitForFunction(period=>location.hash===(period==='all-time'?'#home/overview':'#home/overview/'+period),period);
   await page.waitForFunction(period=>{const C=window.FanvueCore,m=window.FanvueUI.getMeasure('home-chart','clicks'),week=C.weekStart(C.londonDay(Date.now()));return document.querySelector('[data-period="'+period+'"]')?.getAttribute('aria-pressed')==='true'&&m&&m.weekFrom===(period==='last-week'?C.addDays(week,-7):week)&&m.weekTo===(period==='last-week'?C.addDays(week,-1):C.londonDay(Date.now()));},period);
   assert.deepEqual(await page.locator('#fvPage .fv-num').evaluateAll(es=>es.map(e=>e.textContent.trim()).filter(s=>/^-?\$\d/.test(s)&&! /^-?\$[\d,]+\.\d{2}$/.test(s))),[],'Dashboard '+period+' currency precision');
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   await page.screenshot({path:dir+'/'+viewport.width+'-dashboard-'+period+'.png',fullPage:true});const g=await geometry();assert.equal(g.heads,true,'Dashboard headings are contained');assert.equal(g.cards,5);assert.equal(g.slots,7);assert.ok(g.bars<=7);assert.equal(g.labels,0);assert.equal(g.overflow,false);
   for(const k of ['title','header'])close(g[k],reference[k],viewport.width+' dashboard '+period+' '+k);
   assert.deepEqual(await kpiStyle(),kpiReference,'Dashboard and campaign headline card styling match');
    // Dashboard retains the common page alignment, but restores its compact card and chart sizes.
   for(const k of ['strip','chart'])close([g[k][0],g[k][2]],[reference[k][0],reference[k][2]],viewport.width+' Dashboard '+k+' width');
   if(viewport.width<768){assert.equal(g.card[3],92);assert.equal(g.chart[3],216);}else{assert.equal(g.card[3],104);assert.equal(g.chart[3],310);}
   await auditPhone('Dashboard '+period);
   if(!homeReference)homeReference=g;else for(const k of ['strip','chart','plot'])close([g[k][0],g[k][2],g[k][3]],[homeReference[k][0],homeReference[k][2],homeReference[k][3]],viewport.width+' dashboard period '+period+' '+k);
   assert.equal(await page.locator('#home-comparison').count(),0);
   assert.deepEqual(await page.locator('#fvPage>.fv-strip .fv-metric-label>span:last-child').allTextContents(),['Clicks','Views','Spend','CPC','Paid Posts']);
   await reconcileHeadlineCpc('Dashboard '+period);
   assert.equal(await page.locator('.fv-home-discord .fv-home-community-strip>.fv-metric').count(),4);
   assert.deepEqual(await page.locator('.fv-home-community-strip .fv-metric-label>span:last-child').allTextContents(),['Members','Daily Growth',period==='all-time'?'Total Growth':'Weekly Growth',period==='all-time'?'Total Course Clicks':'Weekly Course Clicks']);
   const expectedDiscordLabel=period==='last-week'?'Last Week':period==='all-time'?'All Time':'This Week';
   assert.equal(await page.locator('.fv-home-discord .fv-panel-head .fv-discord-scope').innerText(),expectedDiscordLabel);
   assert.equal(await page.locator('.fv-home-discord > .fv-discord-scope').count(),0,'no extra Discord scope row');
   assert.ok(await page.locator('.fv-home-discord-link').evaluate(e=>{const s=getComputedStyle(e);return s.boxShadow==='none'&&s.filter==='none'&&s.textShadow==='none'&&s.borderTopColor===s.backgroundColor;}),'flat Discord button');
   assert.equal(await page.locator('#fvPage').getByText('Undated',{exact:true}).count(),0,'no visible undated tag');
   assert.ok(await page.locator('.fv-home-discord .fv-panel-head').evaluate(e=>{const h=e.querySelector('.fv-discord-heading'),b=e.querySelector('.fv-home-discord-link'),x=h.getBoundingClientRect(),y=b.getBoundingClientRect();return h.scrollWidth<=h.clientWidth+1&&x.right<=y.left+1;}),'compact Discord heading fits beside button');
   assert.equal(await page.locator('.fv-home-discord-link').getAttribute('href'),'#discord/'+period);
   assert.ok((await page.locator('.fv-home-community-strip').innerText()).includes(period==='all-time'?'Total Growth':'Weekly Growth'));
   const flat=await page.evaluate(()=>{
    const p=document.querySelector('.fv-home-discord'),strip=p.querySelector('.fv-home-community-strip'),cards=[...strip.children],s=e=>getComputedStyle(e),mobile=innerWidth<768;
    return {outer:s(p).borderTopWidth===(mobile?'1px':'2px')&&s(p).borderTopColor==='rgb(114, 125, 255)'&&s(p).boxShadow==='none',inner:s(strip).borderTopWidth==='0px'&&s(p).backgroundColor==='rgb(70, 82, 217)'&&parseFloat(s(p).paddingLeft)>=7&&parseFloat(s(p).paddingRight)>=7&&parseFloat(s(strip).columnGap)>=5&&cards.every(e=>s(e).borderTopWidth===(mobile?'1px':'2px')&&s(e).borderLeftWidth===(mobile?'2px':'3px')&&s(e).borderTopColor==='rgb(137, 146, 255)'&&s(e).backgroundColor==='rgb(45, 50, 125)'&&s(e).boxShadow==='none'&&['flex-start','start','flow-start'].includes(s(e).alignItems)&&e.querySelector('.fv-metric-label').getBoundingClientRect().width<=e.clientWidth+1&&[...e.querySelectorAll('.fv-num')].every(n=>n.scrollWidth<=n.clientWidth+1&&n.getBoundingClientRect().right<=e.getBoundingClientRect().right+1)),details:{padding:s(p).padding,gap:s(strip).columnGap,stripBorder:s(strip).borderTopWidth,cards:cards.map(e=>({bg:s(e).backgroundColor,top:s(e).borderTopWidth,left:s(e).borderLeftWidth,color:s(e).borderTopColor,align:s(e).alignItems,labelWidth:e.querySelector('.fv-metric-label').getBoundingClientRect().width,width:e.clientWidth,nums:[...e.querySelectorAll('.fv-num')].map(n=>({text:n.textContent,scroll:n.scrollWidth,width:n.clientWidth,right:n.getBoundingClientRect().right,cardRight:e.getBoundingClientRect().right}))}))}};
   });
   assert.ok(flat.outer&&flat.inner,'Discord uses padded darker blue inset KPI cards with matching bright borders '+JSON.stringify(flat));
   const homeVisual=await page.evaluate(()=>{
    const q=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)],rect=e=>e.getBoundingClientRect(),css=e=>getComputedStyle(e);
    const nav=q('#fvPage>.fv-subnav'),active=nav.querySelector('[aria-current="page"]'),summary=q('.fv-home-community-strip'),cards=[...summary.children],main=q('#fvPage>.fv-strip>.fv-metric');
    return {singleRow:!q('#fvPage>.fv-executive-controls')&&all('#fvPage>.fv-subnav button').every(e=>Math.abs(rect(e).top-rect(active).top)<1),active:css(active).backgroundColor==='rgb(199, 22, 103)',tabFit:nav.scrollWidth<=nav.clientWidth+1,scope:q('#home-chart-t')?.parentElement.querySelector('.fv-chart-scope')?.textContent,restored:['rgb(55, 24, 40)','rgb(53, 23, 37)'].includes(css(main).backgroundColor)&&parseFloat(css(main).borderTopLeftRadius)===(innerWidth<768?14:12)&&['flex-start','start','flow-start'].includes(css(main).alignItems)&&parseFloat(css(main).borderLeftWidth)===(innerWidth<768?2:3),restoredDetails:{bg:css(main).backgroundColor,radius:css(main).borderTopLeftRadius,align:css(main).alignItems,left:css(main).borderLeftWidth},compactCommunity:cards.every(e=>rect(e).height<=100)&&cards.every((e,i)=>Math.abs(rect(e).top-rect(cards[innerWidth<768?Math.floor(i/2)*2:0]).top)<1)&&new Set(cards.map(e=>Math.round(rect(e).top))).size===(innerWidth<768?2:1),
     summaryFits:cards.every(e=>rect(e).right<=rect(summary).right+1&&rect(e).left>=rect(summary).left-1)};
   });
   assert.ok(homeVisual.singleRow&&homeVisual.active&&homeVisual.tabFit, 'Home period row matches campaign layout '+JSON.stringify(homeVisual));
   assert.equal(homeVisual.scope,period==='last-week'?'Last Week':'This Week','visible chart scope');
   assert.equal(await page.locator('#fvPage select[data-chart-measure] option[value="published"]').count(),0,'Dashboard has only Paid Posts');
   assert.ok(homeVisual.restored&&homeVisual.compactCommunity&&homeVisual.summaryFits,'Restored rounded rose KPI cards and compact Discord strip '+JSON.stringify(homeVisual));
   await page.screenshot({path:dir+'/'+viewport.width+'-dashboard-'+period+'.png',fullPage:true});
  }
  if(viewport.width>=768){
   await page.evaluate(()=>location.hash='all-accounts');
   const accountCell=page.locator('#acc-table tbody tr.fv-row td[data-column="clicks"]').first();
   await accountCell.hover();
   assert.ok(await accountCell.evaluate(e=>{const t=e.closest('table'),col=[...t.querySelectorAll('tbody>tr.fv-row td[data-column="clicks"]')],other=[...t.querySelectorAll('tbody>tr.fv-row td[data-column="views"]')];return col.every(x=>getComputedStyle(x).backgroundColor===(x===e?'rgb(25, 31, 39)':'rgb(7, 8, 9)'))&&other.every(x=>getComputedStyle(x).backgroundColor==='rgb(0, 0, 0)');}),'Accounts metric hover matches shared column rule');
   await page.mouse.move(0,0);
   for(const route of ['discord']){
    await page.evaluate(r=>{location.hash=r},route);
    const panel=route==='discord'?'#discord-table':'#acc-table';
    const recordCell=page.locator(panel+' tbody tr.fv-row td:not(.is-left):not(.fv-x-col)').first();
    await recordCell.hover();
    const rowHover=await recordCell.evaluate(e=>{
     const table=e.closest('table'),row=e.closest('tr'),bg=x=>getComputedStyle(x).backgroundColor;
     const discord=!!e.closest('#discord-table');return bg(e)===(discord?'rgb(25, 24, 46)':'rgb(25, 31, 39)')&&[...row.cells].filter(x=>x!==e).every(x=>bg(x)===(discord?'rgb(6, 6, 9)':'rgb(7, 8, 9)'))&&[...table.querySelectorAll('tbody tr.fv-row')].filter(r=>r!==row).every(r=>[...r.cells].every(x=>bg(x)==='rgb(0, 0, 0)'));
    });
    assert.ok(rowHover,route+' record-oriented row hover');
    await page.mouse.move(0,0);
   }
  }
  assert.deepEqual(errors,[],'browser errors at '+viewport.width);
  console.log('PASS '+viewport.width+'px: '+routes.length+' campaign/community views, Accounts, Dashboard, sorting, filters, seven-day charts');
  await context.close();
 }
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
