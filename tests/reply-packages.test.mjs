import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {parseLouisExperiments,replyPackageTarget} from '../netlify/functions/gta-report.mjs';
import {summarisePlacements} from '../netlify/lib/placement-reporting.mjs';
import {renderReporting,headline,numeric} from '../scripts/reporting-render-harness.mjs';
const now='2026-12-02T19:00:00Z';
const url=(n,handle='sample')=>'https://x.com/'+handle+'/status/'+String((BigInt(Date.parse('2026-12-02T12:00:00Z')-1288834974657)<<22n)+BigInt(n));
function fixture(links,progress='1/5 posted',checkbox=false){
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('X Accounts 19 (Louis Experiments)');
 sheet.getCell('D2').value='CAMPAIGN DETAILS';
 sheet.getCell('D3').value='CAMPAIGN ID: LOUIS_EXPERIMENTS';
 sheet.getCell('D4').value='WEEK START: 2026-11-30';
 sheet.getCell('D5').value='WEEK CUTOFF: 2026-12-06';
 sheet.getRow(7).values=['ACCOUNT','LINK','UTM LINK','NOTES','ACCOUNT SUM','PAID?','POSTED?','LINK','PAID DATE'];
 sheet.getRow(8).values=['sample','https://x.com/sample','https://example.com/reply','Reply package | '+progress+' | Originally recorded agreement: 6 replies/week, $400/week',400,true,checkbox,links,'2026-12-01'];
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
test('one of five delivered replies is $80 Live Spend, $400 Paid Spend and one live post across campaign and dashboard',()=>{
 for(const count of [0,1,2,5]){
  const r=fixture(Array.from({length:count},(_,i)=>url(i+1)).join('\n'),count+'/5 posted',count===5);
  const summary=summarisePlacements([r]);
  assert.equal(summary.paidSpend,400);assert.equal(summary.publishedSpend,80*count);assert.equal(summary.pendingPaidSpend,400-80*count);assert.equal(summary.publishedPosts,count);
  const overview={ok:true,reportingDatePolicyVersion:2,clickHistoryVersion:2,campaigns:[{id:'louis-experiments',source:'CONNECTED',rows:[r]}]};
  const {api}=renderReporting(overview,{now});
  for(const page of ['home','louis-experiments']){
   const body=api.pages[page]({view:'tracked',period:'this-week'}).body,c=headline(body);
   assert.equal(numeric(c['Live Spend']),80*count,page+' live cost '+count);
   assert.equal(numeric(c['Live Posts']),count,page+' live posts '+count);
   const all=headline(api.pages[page]({view:'tracked',period:'all-time'}).body);
   assert.equal(numeric(all['Paid Spend']),400);
   if(page==='louis-experiments'){assert.match(body,new RegExp(count+'/5 replies'));assert.match(body,new RegExp((5-count)+' left'));}
  }
 }
});
