import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {parseLouisExperiments,replyPackageTarget} from '../netlify/functions/gta-report.mjs';
import {summarisePlacements} from '../netlify/lib/placement-reporting.mjs';
import {renderReporting,headline,numeric} from '../scripts/reporting-render-harness.mjs';
const now='2026-12-02T19:00:00Z';
const url=(n,handle='sample')=>'https://x.com/'+handle+'/status/'+String((BigInt(Date.parse('2026-12-02T12:00:00Z')-1288834974657)<<22n)+BigInt(n));
function fixture(links,progress='1/5 posted',checkbox=false,{paid=true,notes,tracking='https://example.com/reply'}={}){
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('X Accounts 19 (Louis Experiments)');
 sheet.getCell('D2').value='CAMPAIGN DETAILS';
 sheet.getCell('D3').value='CAMPAIGN ID: LOUIS_EXPERIMENTS';
 sheet.getCell('D4').value='WEEK START: 2026-11-30';
 sheet.getCell('D5').value='WEEK CUTOFF: 2026-12-06';
 sheet.getRow(7).values=['ACCOUNT','LINK','UTM LINK','NOTES','ACCOUNT SUM','PAID?','POSTED?','LINK','PAID DATE'];
 sheet.getRow(8).values=['sample','https://x.com/sample',tracking,notes||'Reply package | '+progress+' | Originally recorded agreement: 6 replies/week, $400/week',400,paid,checkbox,links,paid?'2026-12-01':''];
 return parseLouisExperiments(book)[0];
}
test('current reply target overrides old agreement without changing confirmed payment or treating package as complete',()=>{
 assert.equal(replyPackageTarget('Reply package | 1/5 posted | Originally recorded agreement: 6 replies/week'),5);
 assert.equal(replyPackageTarget('Weekly reply package | 6 replies/week'),6);
 const r=fixture(url(1));
 assert.equal(r.packageTarget,5);assert.equal(r.purchasedPosts,5);assert.equal(r.publishedReplyCount,1);
 assert.equal(r.paid,true);assert.equal(r.cost,400);assert.equal(r.sheetPosted,false);assert.equal(r.posted,true);assert.equal(r.paidAt,'2026-12-01');
 assert.deepEqual(r.postUrls,[url(1)]);
});
test('unique linked replies advance delivery; duplicate URLs, other handles and note-only progress never inflate it',()=>{
 const r=fixture([url(1),url(1)+'?s=20',url(2),url(3,'other')].join('\n'),'2/5 posted');
 assert.equal(r.packageTarget,5);assert.equal(r.publishedReplyCount,2);assert.deepEqual(r.postUrls,[url(1),url(2)]);
 const noLink=fixture('','1/5 posted');assert.equal(noLink.posted,false);assert.equal(noLink.publishedReplyCount,0);
});
test('fixed weekly packages contribute full $400 once at every delivery stage across campaign and dashboard',()=>{
 for(const count of [0,1,2,5]){
  const r=fixture(Array.from({length:count},(_,i)=>url(i+1)).join('\n'),count+'/5 posted',count===5);
  const summary=summarisePlacements([r]);
  assert.equal(summary.paidSpend,400);assert.equal(summary.publishedSpend,400);assert.equal(summary.pendingPaidSpend,0);assert.equal(summary.publishedPosts,count);
  const overview={ok:true,reportingDatePolicyVersion:2,clickHistoryVersion:2,campaigns:[{id:'louis-experiments',source:'CONNECTED',rows:[r]}]};
  const {api}=renderReporting(overview,{now});
  for(const page of ['home','louis-experiments']){
   const body=api.pages[page]({view:'tracked',period:'this-week'}).body,c=headline(body);
   assert.equal(numeric(c['Live Spend']),400,page+' live cost '+count);
   assert.equal(numeric(c['Live Posts']),count,page+' live posts '+count);
   const all=headline(api.pages[page]({view:'tracked',period:'all-time'}).body);
   assert.equal(numeric(all['Paid Spend']),400);
   if(page==='louis-experiments'){assert.match(body,new RegExp(count+'/5 replies'));assert.match(body,new RegExp((5-count)+' left'));}
  }
 }
});


test('hyphenated reply-link packages are traceable, even before payment; each URL has a separate native link',()=>{
 const urls=[url(1),url(2)];
 const r=fixture(urls.join('\n'),'2/5 replies posted',false,{paid:false,notes:'Reply-link package | 2/5 replies posted | 3 remaining | 5 drops at $50 each ($250 agreed total)',tracking:''});
 assert.equal(r.format,'reply-package');assert.equal(r.packageTarget,5);assert.equal(r.publishedReplyCount,2);assert.equal(r.paid,false);assert.equal(r.sheetPosted,false);
 assert.match(r.sourceRowUrl,/#gid=1900192026&range=B8:Y8$/);
 const overview={ok:true,reportingDatePolicyVersion:2,campaigns:[{id:'louis-experiments',source:'CONNECTED',rows:[r]}]};
 const {api,tableState}=renderReporting(overview,{now});
 const view=api.pages['louis-experiments']({view:'untracked',period:'this-week'}).body;
 const panel=view.split('id="reply-packages"')[1];
 assert.ok(panel);assert.match(panel,/fv-table/);assert.match(panel,/2\/5 replies/);assert.match(panel,/3 left/);assert.match(panel,/Pending/);
 assert.equal(numeric(headline(view)['Live Spend']),0);
 for(const u of urls)assert.ok(panel.includes('href="'+u+'"'));
 const key='sheet-'+r.sourceGid+'-'+r.sourceRow;
 assert.ok(panel.includes('data-expand="'+key+'"'));
 tableState('louis-experiments','reply-packages').expanded.add(key);
 const expanded=api.pages['louis-experiments']({view:'untracked',period:'this-week'}).body;
 assert.match(expanded,/Open sheet row 8/);assert.match(expanded,/Open account/);
 assert.match(expanded,/Reply 1/);assert.match(expanded,/Reply 2/);
 const hist=api.pages['louis-experiments']({view:'untracked',period:'all-time'}).body.split('id="reply-packages"')[1];
 assert.doesNotMatch(hist,/>Live Spend</);
});


test('full weekly price is scoped to its assigned week, deduplicated and never includes unpaid deals',()=>{
 const r=fixture(url(1));
 const unpaid={...r,code:'unpaid-package',sourceRow:9,paid:false,sheetPaid:false,cost:250};
 const earlier={...r,code:'historical-package',sourceRow:10,cost:150,sourceReportingWeekStart:'2026-11-23',sourceReportingWeekCutoff:'2026-11-29',paidAt:'2026-11-25'};
 const other={...r,code:'unpublished-single',sourceRow:11,format:'post',purchasedPosts:1,cost:90,posted:false,postUrl:'',postUrls:[]};
 const overview={ok:true,reportingDatePolicyVersion:2,clickHistoryVersion:2,campaigns:[{id:'louis-experiments',source:'CONNECTED',rows:[r,{...r},unpaid,earlier,other]}]};
 const {api}=renderReporting(overview,{now});
 for(const page of ['home','louis-experiments']){
  const get=period=>headline(api.pages[page]({view:'tracked',period}).body);
  assert.equal(numeric(get('this-week')['Live Spend']),400);
  assert.equal(numeric(get('last-week')['Paid Spend']),150);
  assert.equal(numeric(get('all-time')['Paid Spend']),640);
 }
});
