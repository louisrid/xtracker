import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {parseInstagramWorkbook,parseInstagramCsv,readInstagramSource,publicAllowed} from '../netlify/lib/instagram-reporting.mjs';
import {makeInstagramHandler} from '../netlify/functions/instagram-report.mjs';
import '../public/fanvue-instagram-core.js';
const I=globalThis.FanvueInstagramCore;
const cfg={title:'Example IG',adjacent:'Example X',campaignId:'EXAMPLE_IG',tab:'Example IG Tab',gid:123,spreadsheetId:'abcdefghijklmnopqrstuv',launchDate:'2026-12-04',public:false};
const now='2026-12-05T13:00:00Z';
function fixture(){
 const book=new ExcelJS.Workbook(),s=book.addWorksheet(cfg.tab);
 s.getCell('D3').value='CAMPAIGN ID: '+cfg.campaignId;s.getCell('V2').value='4 DEC 2026';s.getCell('X2').value=5000;s.getCell('Z2').value=20;s.getCell('AB4').value='IG feed; min 14 days';
 s.getCell('V4').value='Example creative one';s.getCell('X4').value='Example creative two';s.getCell('Z4').value='70% C2 orange (14 posts) / 30% C1 green (6 posts)';
 s.getRow(7).values=[null,'ACCOUNT','LINK','UTM LINK','TYPE','FOLLOWERS','NOTES','LLM?','POST','STORY','BOTH','1','2','3','ACCOUNT SUM','METHOD','PAYMENT DETAILS','PAID?','UP?','PAID DATE','OUTREACH STATUS','BATCH','CONTACT','LATEST POST','PUBLIC RATE (USD)','CREATIVE','LIVE POST URL','POSTED DATE','KEEP LIVE UNTIL','ACTUAL PAID GBP','NEXT ACTION','AUDIENCE / AFFILIATION','VIEWS','CLICKS','CONVERSIONS','OUTREACH DONE?'];
 const rows=[
 ['one',true,true,200,300,'C1','',1000,10,1,true],
 ['two',false,true,100,400,'C2','',2000,20,2,true],
 ['three',true,true,500,600,'C2','Existing prepaid arrangement; do not count historic payment',3000,30,3,true],
 ['four',true,false,250,null,'C2','',null,null,null,true],
 ['five',true,false,null,1000,'','',null,null,null,false]
 ];
 for(const [i,[name,paid,up,gbp,usd,creative,note,views,clicks,conversions,done]] of rows.entries()){
  const n=i+8,put=(col,v)=>s.getCell(col+n).value=v;
  put('B',name);put('C','https://instagram.com/'+name+'/');put('D','https://example.com/'+name);
  put('F',10000);put('G',note);put('O',usd);put('R',paid);put('S',up);put('T',paid?'2026-12-04':null);
  put('U',done?'Processed':'Contact unconfirmed');put('Z',creative);put('AA',up?'https://instagram.com/p/post'+i+'/':'');put('AB',up?'2026-12-04':null);put('AD',gbp);
  put('AG',views);put('AH',clicks);put('AI',conversions);put('AJ',done);
 }
 return book;
}
test('strict sheet identity, quote/GBP separation, publication duration, prepaid exclusion and creative split',()=>{
 const d=parseInstagramWorkbook(fixture(),cfg,now);
 assert.equal(d.rows.length,5);assert.equal(d.plan.creatives[0].planned,6);assert.equal(d.plan.creatives[1].planned,14);
 assert.equal(d.rows[0].keepUntil,'2026-12-18');assert.equal(d.rows[0].quotedUsd,300);assert.equal(d.rows[0].actualGbp,200);
 const r=I.report(d);assert.equal(r.allPaid,450);assert.equal(r.remaining,4550);assert.equal(r.liveSpend,200);assert.equal(r.counts.paid,4);assert.equal(r.counts.posted,3);assert.equal(r.counts.outreach,4);assert.equal(r.counts.unconfirmed,1);
 assert.equal(r.views,6000);assert.equal(r.clicks,60);assert.equal(r.conversions,6);assert.equal(r.kyc,null);assert.equal(d.diagnostics.missingPaidGbp,1);
 assert.throws(()=>parseInstagramWorkbook(fixture(),{...cfg,campaignId:'WRONG'},now));
});
test('dated observations use measured deltas, not lifetime counters or assumed events',()=>{
 const d=parseInstagramWorkbook(fixture(),cfg,now),baseline=I.snapshot(d.rows);
 const latest=I.snapshot(d.rows.map(r=>({...r,views:r.views===null?null:r.views+100})));
 d.history=[{day:'2026-12-04',rows:baseline},{day:'2026-12-05',rows:latest}];
 const r=I.report(d,{from:'2026-12-05',to:'2026-12-05'});assert.equal(r.views,300);assert.equal(r.paidSpend,0);assert.equal(r.counts.posted,0);assert.equal(r.remaining,4550);
 const unknown=I.report({...d,history:[d.history[1]]},{from:'2026-12-05',to:'2026-12-05'});assert.equal(unknown.views,null);
});
test('pre-launch and private configuration never disclose data to anonymous requests',async()=>{
 let reads=0;
 const handler=makeInstagramHandler({config:()=>cfg,secret:()=> 'secret',clock:()=>Date.parse(now),refresh:async()=>{reads++;return {revision:'rev',data:{ok:true,checkedAt:now}};}});
 let r=await handler(new Request('https://example.com/report'));assert.equal(r.status,404);assert.equal(reads,0);
 assert.deepEqual(await r.json(),{ok:false,available:false});
 r=await handler(new Request('https://example.com/report',{headers:{authorization:'Bearer secret'}}));assert.equal(r.status,200);assert.equal(reads,1);
 assert.match(r.headers.get('cache-control'),/no-store/);
 assert.equal(publicAllowed({...cfg,public:true},()=>Date.parse('2026-12-03T23:59:00Z')),false);
 assert.equal(publicAllowed({...cfg,public:true},()=>Date.parse(now)),true);
});


test('sidebar metadata is authorised separately from report retrieval and never exposes identity anonymously',async()=>{
 let reads=0;
 const handler=makeInstagramHandler({config:()=>cfg,secret:()=> 'secret',clock:()=>Date.parse(now),refresh:async()=>{reads++;throw Error('Workbook unavailable');}});
 const u='https://example.com/report?meta=1';
 const anonymous=await handler(new Request(u));assert.equal(anonymous.status,404);assert.equal(reads,0);assert.deepEqual(await anonymous.json(),{ok:false,available:false});
 const authenticated=await handler(new Request(u,{headers:{authorization:'Bearer secret'}}));assert.equal(authenticated.status,200);assert.deepEqual(await authenticated.json(),{ok:true,identity:{title:cfg.title,adjacent:cfg.adjacent}});assert.equal(reads,0);
 const unavailable=await handler(new Request('https://example.com/report',{headers:{authorization:'Bearer secret'}}));assert.equal(unavailable.status,503);assert.equal(reads,1);
});


test('explicit dashboard access permits ordinary reporting before launch without changing the launch date',async()=>{
 const c={...cfg,public:true,reportingOpen:true};let reads=0;
 const handler=makeInstagramHandler({config:()=>c,secret:()=> 'secret',clock:()=>Date.parse('2026-12-03T16:00:00Z'),refresh:async({force})=>{reads++;return {revision:'rev',data:{ok:true,checkedAt:now,plan:{launchDate:c.launchDate},force}};}});
 const response=await handler(new Request('https://example.com/report'));assert.equal(response.status,200);assert.equal((await response.json()).data.plan.launchDate,'2026-12-04');
 const refresh=await handler(new Request('https://example.com/report?refresh=1'));assert.equal(refresh.status,200);assert.equal((await refresh.json()).data.force,true);assert.equal(reads,2);
 assert.equal(publicAllowed({...c,public:false}),false);
});


test('tab CSV reader parses actual formatted spreadsheet conventions without full workbook export',async()=>{
 const book=fixture(),s=book.getWorksheet(cfg.tab);
 s.getCell('V2').value='4 DEC 2026';s.getCell('X2').value='£5,000.00';s.getCell('T8').value='04/12/2026';s.getCell('AB8').value='04/12/2026';s.getCell('G8').value='Quoted, "agreed"\nline two';
 const quote=v=>'"'+String(v??'').replaceAll('"','""')+'"';
 const csv=Array.from({length:s.rowCount},(_,i)=>Array.from({length:36},(_,j)=>quote(s.getCell(i+1,j+1).value)).join(',')).join('\r\n');
 const result=parseInstagramCsv(csv,cfg,now);assert.equal(result.rows.length,5);assert.equal(result.plan.budget,5000);assert.equal(result.rows[0].paidDate,'2026-12-04');
 let requests=0;const source=await readInstagramSource(cfg,async u=>{requests++;assert.ok(u.endsWith('csv&gid=123'));return new Response(csv);},()=>Date.parse(now));
 assert.equal(source.rows.length,5);assert.equal(requests,1);assert.equal(I.report(source).allPaid,450);
 assert.throws(()=>parseInstagramCsv('<html>Login</html>',cfg,now));
});
