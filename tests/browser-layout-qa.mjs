// Browser-level regression checks with synthetic data only; no live campaign data or secrets.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFileSync,mkdirSync,existsSync,copyFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
// Temporary read-only production audit; no mutations, no redirect requests,
// no source row contents or sensitive identifiers in CI logs. Never merge this branch.
import ExcelJS from 'exceljs';
const production='https://elegant-swan-98c20a.netlify.app';
const auditFailures=[];
const auditCheck=(label,ok)=>{console.log((ok?'AUDIT PASS ':'AUDIT FAIL ')+label);if(!ok)auditFailures.push(label);};
const auditFetch=async path=>{const r=await fetch(production+path,{cache:'no-store',signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error('source request failed');return r.json()};
const auditMoney=(a,b)=>typeof a==='number'&&typeof b==='number'&&Math.abs(a-b)<.011;
const auditRows=(c)=>c.id==='guru-rts'?c.paidReposts||[]:c.rows||[];
const auditPaid=r=>r.paid===true&&r.planned!==true;
const auditTracked=r=>{try{return /^https?:$/.test(new URL(r.trackingUrl).protocol)}catch{return false}};
// Retrieve only public original-post identifiers for the requested Amini RT batch.
try{
 const boosts=await auditFetch('/.netlify/functions/boosts');
 const targets=(boosts.tweets||[]).filter(t=>String(t.handle||'').toLowerCase()==='its1amini').map(t=>({url:'https://x.com/its1amini/status/'+String(t.id),added:t.added_at||null}));
 console.log('AMINI ORIGINAL TARGETS '+JSON.stringify(targets));
}catch{console.log('AMINI ORIGINAL TARGETS unavailable');}
// Allow the tested release to publish. This is a read-only check, never a deploy trigger.
let releaseReady=false;
for(let i=0;i<30;i++){
 try{const r=await fetch(production+'/',{cache:'no-store',signal:AbortSignal.timeout(12000)});releaseReady=r.ok&&(await r.text()).includes('v1.26-visible-campaign-box');}catch{}
 if(releaseReady)break;
 await new Promise(r=>setTimeout(r,3000));
}
auditCheck('production V1.26 release available',releaseReady);
const auditRaw=await Promise.allSettled(['/ .netlify/functions/campaign-overview'.replace('/ ','/'),'/.netlify/functions/gta-report','/.netlify/functions/dashboard','/.netlify/functions/of-report','/.netlify/functions/publisher-directory','/.netlify/functions/discord-members','/.netlify/functions/discord-course-clicks'].map(auditFetch));
const [auditOverview,auditGta,auditArticle,auditOf,auditDirectory,auditMembers,auditCourse]=auditRaw.map(v=>v.status==='fulfilled'?v.value:null);
auditCheck('all seven live reporting feeds returned successful JSON',auditRaw.every(r=>r.status==='fulfilled'&&r.value.ok===true));
if(auditOverview?.campaigns){
 const campaigns=auditOverview.campaigns;
 const rows=campaigns.flatMap(auditRows);
 auditCheck('canonical campaign sources loaded', ['gta-qrts','gta-originals','gta-mandy','x-articles','of-terms','guru-rts'].every(id=>campaigns.some(c=>c.id===id)));
 auditCheck('no source reported stale or missing required tabs',campaigns.every(c=>!c.sourceStale&&!c.missingTabs?.length));
 auditCheck('every paid placement has a recorded cost',rows.filter(auditPaid).every(r=>typeof r.cost==='number'&&r.cost>=0));
 const expectedGroups={'gta-qrts':['X Accounts 15 (GTA VI QRTs)','X Accounts 17 (GTA VI QRTs V2)'],'gta-originals':['X Accounts 12 (GTA)','X Accounts 14 (GTA VI V2)'],'gta-instagram':['IG Accounts 3 (GTA VI)'],'gta-mandy':['X Accounts 16 (Mandy QRTs)'],'of-terms':['X Accounts 13 (OF Terms)'],'guru-rts':['X Accounts 11 (Guru RTs)','X Accounts 18 (Guru RTs V2)']};
 try{
 const response=await fetch('https://docs.google.com/spreadsheets/d/1D8rI3BuuFHIemYZY92QFiHDMkj876F8oiwpDR6sMiTE/export?format=xlsx',{signal:AbortSignal.timeout(45000)});
 if(!response.ok)throw Error('sheet export unavailable');
 const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
 const supported=workbook.worksheets.filter(s=>/^(X|IG) Accounts \d+\b/.test(s.name)||/^(X|IG) TEMPLATE$/.test(s.name));
 auditCheck('all promotion tabs have visible, well-formed campaign boxes',supported.length===23&&supported.every(s=>{const c=s.name==='X Accounts 13 (OF Terms)'?'E':'D';return s.getCell(c+'2').value==='CAMPAIGN DETAILS'&&['CAMPAIGN ID: ','WEEK START: ','WEEK CUTOFF: '].every((p,i)=>String(s.getCell(c+(i+3)).value||'').startsWith(p))&&!s.getColumn(c).hidden;}));
 const val=c=>{const x=c.value;return x&&typeof x==='object'?(x.result??x.text??x.hyperlink??''):x};
 for(const [id,tabs] of Object.entries(expectedGroups)){
  const c=campaigns.find(x=>x.id===id);let total=0,paid=0,matched=true;
  for(const tab of tabs){const sheet=workbook.getWorksheet(tab);if(!sheet){matched=false;continue}const headers={};sheet.getRow(7).eachCell((cell,i)=>headers[String(val(cell)).trim()]=i);
   for(let row=8;row<=sheet.rowCount;row++){
    if(String(val(sheet.getRow(row).getCell(headers['PAID?']))).toLowerCase()!=='true')continue;
    const v=val(sheet.getRow(row).getCell(headers['ACCOUNT SUM']));const cost=Number(String(v).replace(/[$,]/g,''));if(!Number.isFinite(cost)){matched=false;continue}
    paid++;total+=cost;
    const api=auditRows(c||{}).filter(r=>r.sourceTab===tab&&r.sourceRow===row&&auditPaid(r));
    if(api.length!==1||!auditMoney(api[0].cost,cost))matched=false;
    else if(api[0].sourceReportingWeekPolicy!=='assigned')matched=false;
    else if(id==='guru-rts'&&tab==='X Accounts 18 (Guru RTs V2)'&&api[0].sourceBatchId!=='GURU_RTS_V2')matched=false;
   }
  }
  console.log('AUDIT GROUP '+JSON.stringify({id,paid,spend:Math.round(total*100)/100,apiPaid:c?.paidCount,apiSpend:c?.paidSpendKnown}));
  auditCheck(id+' source sheet paid rows and amounts reconcile',!!c&&matched&&auditMoney(c.paidSpendKnown,total)&&auditRows(c).filter(auditPaid).length===paid);
 }
 }catch{auditCheck('live source-sheet export accessible',false)}
 auditCheck('article endpoint and overview contain the same placement counters',!!auditArticle?.placements&&auditArticle.placements.every(p=>campaigns.find(c=>c.id==='x-articles')?.rows.some(r=>r.code===p.code&&r.clicks===p.clicks&&r.paid===p.paid&&r.cost===p.cost)));
 auditCheck('GTA endpoint and overview booking identities agree',!!auditGta&&[[auditGta,'gta-qrts'],[auditGta.originals,'gta-originals'],[auditGta.mandy,'gta-mandy']].every(([g,id])=>g?.publishers&&g.publishers.length===campaigns.find(c=>c.id===id)?.rows.length&&g.publishers.every(p=>campaigns.find(c=>c.id===id).rows.some(r=>r.code===p.code&&r.paid===p.paid&&r.cost===p.cost))));
 auditCheck('OF endpoint and overview paid records agree',!!auditOf?.publishers&&auditOf.publishers.every(p=>campaigns.find(c=>c.id==='of-terms')?.rows.some(r=>r.code===p.code&&r.paid===p.paid&&r.cost===p.cost)));
}
const auditBrowser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox']});
try{
 const page=await auditBrowser.newPage({viewport:{width:1440,height:900}});
 const errors=[];page.on('pageerror',()=>errors.push(1));
 await page.route('**/*',r=>{const u=new URL(r.request().url());return r.request().method()==='GET'&&u.origin===production&&!/^\/(?:r|s|of)\//.test(u.pathname)?r.continue():r.abort()});
 await page.goto(production+'/#home',{waitUntil:'domcontentloaded',timeout:45000});
 await page.waitForFunction(()=>window.FanvueApp?.reporting&&window.XTrackerCampaignReporting?.getData()?.campaigns?.length&&document.querySelector('#fvPage .fv-metric-value .fv-num'),{},{timeout:90000});
 auditCheck('live V1.26 and default Tracked All Time',await page.evaluate(()=>document.querySelector('#fvReleaseVersion').textContent==='v1.26'&&document.querySelector('#fvPage>.fv-subnav [aria-pressed="true"]')?.dataset.view==='tracked'&&document.querySelector('#fvPage>.fv-kpi-periods [aria-pressed="true"]')?.dataset.period==='all-time'));
 const defs=[['home','Dashboard','home-chart'],['gta-vi','GTA VI','gta-chart'],['x-articles','X Articles','xa-chart'],['of-terms','OF Terms','of-chart'],['guru-promotion','Guru RTs','guru-chart']];
 for(const [key,title,chart] of defs){
  for(const scope of ['overview','tracked','untracked']){
   const route=key+'/'+scope;
   await page.evaluate(route=>{location.hash=route},route);
   await page.waitForFunction(({title,scope})=>document.querySelector('#fvTitle')?.textContent===title&&document.querySelector('#fvPage>.fv-subnav [aria-pressed="true"]')?.dataset.view===scope,{title,scope},{timeout:30000});
   for(const period of ['all-time','this-week','last-week']){
    await page.locator('#fvPage>.fv-kpi-periods [data-period="'+period+'"]').click();
    await page.waitForFunction(period=>document.querySelector('#fvPage>.fv-kpi-periods [aria-pressed="true"]')?.dataset.period===period,period);
    const valid=await page.evaluate(({chart,period,scope,key})=>{
     const U=window.FanvueUI,C=window.FanvueCore,clock=window.FanvueApp.reportingDate.now(),today=C.londonDay(clock),week=C.weekStart(today),from=period==='last-week'?C.addDays(week,-7):week,to=period==='last-week'?C.addDays(week,-1):today;
     const cards=Object.fromEntries([...document.querySelectorAll('#fvPage>.fv-strip .fv-metric')].map(e=>[e.querySelector('.fv-metric-label>span:last-child')?.textContent,e.querySelector('.fv-metric-value .fv-num')?.textContent]));
     const opts=[...document.querySelectorAll('#fvPage>.fv-chart-panel select[data-chart-measure] option')].map(e=>e.value);
     const proper=opts.length&&!opts.includes('published')&&opts.every(k=>{const m=U.getMeasure(chart,k);return m?.period!=='Day'||(m.weekFrom===from&&m.weekTo===to&&m.series.every(p=>p.week==='assigned'||(p.week>=from&&p.week<=to)))});
     const numeric=s=>Number(String(s).replace(/[$,]/g,''));const clicks=numeric(cards.Clicks),spend=numeric(cards.Spend),cpc=numeric(cards.CPC);
     const cp=!Number.isFinite(clicks)||!Number.isFinite(spend)||!Number.isFinite(cpc)||Math.abs(cpc-(clicks>0?spend/clicks:0))<=0.011;
     const untracked=scope!=='untracked'||!(U.getMeasure(chart,'clicks')?.series||[]).some(p=>p.value>0);
     return proper&&cp&&untracked&&Object.hasOwn(cards,key==='guru-promotion'?'RTs':'Paid Posts');
    },{chart,period,scope,key});
    auditCheck(key+' '+scope+' '+period+' KPI and daily measure consistency',valid);
   }
  }
 }
 await page.evaluate(()=>{location.hash='gta-vi/tracked'});
 await page.waitForFunction(()=>document.querySelector('#fvTitle')?.textContent==='GTA VI');
 await page.locator('#fvPage>.fv-kpi-periods [data-period="last-week"]').click();
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('#fvPage>.fv-kpi-periods [aria-pressed="true"]')?.dataset.period==='all-time'&&document.querySelector('#fvPage>.fv-subnav [aria-pressed="true"]')?.dataset.view==='tracked',{},{timeout:30000});
 auditCheck('reload returns to Tracked All Time',true);
 auditCheck('no live browser JavaScript errors',errors.length===0);
}catch{auditCheck('complete read-only live browser route audit',false)}
finally{await auditBrowser.close()}
console.log('AUDIT RESULT '+(auditFailures.length?'FAIL '+auditFailures.length:'PASS all checks'));
if(auditFailures.length)throw Error('One or more read-only production audit checks failed; see named checks.');
