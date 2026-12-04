import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync,existsSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
const root=path.resolve('public');
const clock=String.raw`
window.XTrackerCampaignReporting={getData:()=>({ok:true,checkedAt:new Date().toISOString(),campaigns:[]}),status:()=>({}),ensure(){},refreshDiscord(){},discord:()=>({}),serverNow:()=>Date.now()};
let igAdmin=false;
window.XTrackerApp={dashboard:()=>({settled:true,adminConfigured:true,activity:[],history:[],activityReady:true}),gta:()=>({report:null}),of:()=>({report:null}),loadGta(){},loadOf(){},showRecords(){},isUnlocked:()=>igAdmin,requestUnlock:async()=>{igAdmin=true;window.dispatchEvent(new CustomEvent('xtracker:unlocked'));return true;},readInstagramReport:({revision,force,meta})=>fetch('/.netlify/functions/instagram-report?revision='+encodeURIComponent(revision||'')+(force?'&refresh=1':'')+(meta?'&meta=1':''),{headers:igAdmin?{authorization:'Bearer fixture'}:{}})};
window.FanvueDirectory={state:{accounts:[],loaded:true},load(){}};
`;
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const now=new Date().toISOString();
const row=(i,extra)=>({id:'fixture-'+i,account:'@sample'+i,profile:'https://www.instagram.com/sample'+i+'/',trackingUrl:'https://example.com/track'+i,type:'MEME',followers:100000,status:'Processed',outreachDone:true,quotedUsd:300,publicRate:'$300',paid:false,up:false,actualGbp:null,paidDate:'',postUrl:'',postId:'',postedDate:'',keepUntil:'',creative:'C1',historicalPrepaid:false,views:null,clicks:null,conversions:null,kyc:null,sourceRow:i+7,sourceUrl:'https://docs.google.com/spreadsheets/d/example/edit#range=B'+(i+7)+':AJ'+(i+7),...extra});
const rows=[row(1,{paid:true,up:true,actualGbp:250,paidDate:today,postUrl:'https://www.instagram.com/p/fixture1/',postId:'fixture1',postedDate:today,keepUntil:'2026-12-17',views:12000,clicks:20,conversions:2}),row(2,{status:'Contact unconfirmed',outreachDone:false,creative:'C2'}),row(3,{historicalPrepaid:true,paid:true,actualGbp:500,creative:'C2'})];
const report={ok:true,version:1,title:'Example IG',adjacent:'Example X',campaignId:'EXAMPLE_IG',checkedAt:now,plan:{launchDate:today,budget:5000,target:20,duration:14,creatives:[{id:'C1',label:'Creative one',percent:30,planned:6},{id:'C2',label:'Creative two',percent:70,planned:14}]},rows,history:[]};
let rev='fixture-v1';
const template=readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="[^"]+" defer><\/script>/g,m=>/\/fanvue-(?:core|ui|app|campaigns|payment-dates|instagram-core|instagram)\.js/.test(m)?m:'').replace('</head>','<script>'+clock+'</script></head>');
const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json'};
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1');
 const json=(x,status=200)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(x));};
 if(u.pathname==='/.netlify/functions/instagram-report'){
  if(u.searchParams.has('meta'))return json({ok:true,identity:{title:report.title,adjacent:report.adjacent}});
  return json({ok:true,revision:rev,checkedAt:report.checkedAt,...(u.searchParams.get('revision')===rev?{}:{data:report})});
 }
 if(u.pathname==='/.netlify/functions/campaign-registry')return json({ok:true,campaigns:[{slug:'example-x',name:'Skai Jackson X',icon:'megaphone',color:'blue',links:[]},{slug:'another',name:'Another',icon:'star',color:'green',links:[]}],builtIns:{}});
 if(u.pathname==='/.netlify/functions/tracker-refresh')return json({ok:true,refresh:null});
 if(u.pathname==='/'){res.writeHead(200,{'content-type':'text/html'});return res.end(template);}
 const p=path.resolve(root,'.'+u.pathname);
 if(!p.startsWith(root+path.sep)||!existsSync(p)){res.writeHead(404);return res.end();}
 res.writeHead(200,{'content-type':types[path.extname(p)]||'application/octet-stream'});res.end(readFileSync(p));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
mkdirSync('artifacts/instagram-reporting',{recursive:true});
try{
 for(const width of [1440,1024,430,390,320]){
  const context=await browser.newContext({viewport:{width,height:900},deviceScaleFactor:1,isMobile:width<768,hasTouch:width<768});
  await context.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/#home');
  const link=page.locator('#fvNav a[href="#campaign/instagram-report"]');
  await link.waitFor({state:'attached'});
  assert.equal(await link.textContent(),'Skai Jackson IG');
  // Navigate with the actual sidebar link, including the mobile drawer.
  if(width<768)await page.locator('#fvMenu').click();
  // Short viewports paginate the existing navigation; advance until visible.
  for(let i=0;i<5&&!await link.isVisible();i++){const next=page.locator('[data-fv-nav-page="next"]');if(await next.count()&&await next.isEnabled())await next.click();else break;}
  await link.click();
  await page.waitForFunction(()=>document.querySelector('#fvTitle')?.textContent==='Skai Jackson IG');
  assert.equal(await page.locator('[data-ig-unlock]').count(),0);
  assert.equal(await page.evaluate(()=>window.XTrackerApp.isUnlocked()),false);
  await page.waitForFunction(()=>document.querySelector('#instagram-publishers tbody')?.querySelectorAll('tr.fv-row').length===3);
  assert.deepEqual(await page.locator('[aria-label="Key metrics"] .fv-metric-label span:last-child').allTextContents(),['Clicks','Views','Paid Spend','CPC','Live Posts']);
  assert.match(await page.locator('.fv-subnav').innerText(),/Overview[\s\S]*Tracked[\s\S]*Untracked/);
  assert.equal(await page.locator('#instagram-publishers h2').innerText(),'Accounts');
  assert.match(await page.locator('#instagram-publishers thead').innerText(),/Campaign[\s\S]*Platform[\s\S]*Type[\s\S]*Account[\s\S]*Price[\s\S]*Live\?[\s\S]*Link[\s\S]*Views[\s\S]*Clicks/);
  await page.locator('[aria-label="Campaign budget"]').waitFor();
  assert.equal(await page.locator('#fvShell').getAttribute('data-campaign-theme'),'neon-red');
  await page.waitForFunction(()=>window.FanvueCampaigns?.state?.loaded);
  const nav=await page.locator('#fvNav a.fv-nav-item').allTextContents();
  assert.equal(nav.indexOf('Skai Jackson IG'),nav.indexOf('Skai Jackson X')+1);
  const finance=page.locator('[aria-label="Campaign budget"]');assert.match(await finance.innerText(),/£5,000\.00/);assert.match(await finance.innerText(),/£250\.00/);assert.match(await finance.innerText(),/£4,750\.00/);
  assert.equal(await page.locator('#instagram-publishers tbody tr.fv-row').count(),3);
  await page.locator('[data-view="tracked"]').click();assert.equal(await page.locator('#instagram-publishers tbody tr.fv-row').count(),3);
  await page.locator('[data-view="overview"]').click();
  assert.equal(await page.locator('#instagram-publishers a[href="https://www.instagram.com/sample1/"]').count(),1);
  assert.equal(await page.locator('#instagram-publishers a[href="https://www.instagram.com/p/fixture1/"]').count(),1);
  await page.locator('#instagram-publishers [data-expand="fixture-1"]').click();
  await page.locator('#instagram-publishers a:has-text("Open sheet row 8")').waitFor();
  await page.locator('[data-ig-period="this-week"]').click();
  assert.match(await page.locator('[aria-label="Key metrics"]').innerText(),/Live Spend/);
  assert.match(await page.locator('[aria-label="Key metrics"]').innerText(),/£250\.00/);
  assert.ok(await page.locator('[data-ig-period="custom"]').evaluate(b=>{
    const r=b.getBoundingClientRect(),p=b.parentElement.getBoundingClientRect(),k=document.querySelector('[aria-label="Key metrics"]').getBoundingClientRect();
    return r.bottom<=p.bottom+1&&(innerWidth>=768||p.bottom<=k.top+1);
  }),'period controls do not overlap the next panel');
  await page.locator('[data-ig-period="custom"]').click();
  await page.locator('[data-ig-dates] input[name="from"]').fill(today);
  await page.locator('[data-ig-dates] input[name="to"]').fill(today);
  await page.locator('[data-ig-dates] button').click();
  assert.match(await page.locator('[aria-label="Key metrics"]').innerText(),/Paid Spend/);
  await page.locator('[data-ig-period="all-time"]').click();
  await page.locator('#instagram-publishers [data-search]').fill('sample2');
  assert.equal(await page.locator('#instagram-publishers tbody tr.fv-row').count(),1);
  await page.locator('#instagram-publishers [data-search]').fill('');
  assert.equal(await page.locator('#instagram-publishers tbody tr.fv-row').count(),3);
  await page.locator('#instagram-publishers [data-expand="fixture-1"]').click().catch(()=>{});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page does not overflow at '+width);
  await page.screenshot({path:'artifacts/instagram-reporting/'+width+'.png',fullPage:true});
  assert.deepEqual(errors,[]);
  await page.goto(base+'/#home');await page.waitForFunction(()=>document.querySelector('#fvTitle')?.textContent==='Dashboard');
  assert.equal(await page.locator('#fvShell').getAttribute('data-campaign-theme'),'pink');
  await context.close();
  console.log('PASS Instagram access, sidebar, GBP, date controls, traceable rows, layout and existing dashboard at '+width+'px');
 }
}finally{await browser.close();await new Promise(r=>server.close(r));}
