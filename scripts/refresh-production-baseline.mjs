// One owner-requested full refresh. Do not erase event blobs, reporting history, or payment rows.
// Wait for the intended deploy, join the existing durable worker, then verify the new shared baseline.
// Never log payloads or publisher data.
import assert from 'node:assert/strict';
import {pageRelease,sameRelease} from './production-release.mjs';
const base='https://elegant-swan-98c20a.netlify.app',fn=base+'/.netlify/functions/';
const commit=process.env.GITHUB_SHA;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function read(path,options={}){
 const r=await fetch(fn+path,{cache:'no-store',signal:AbortSignal.timeout(25000),...options});
 assert.ok(r.ok,path+' HTTP '+r.status);
 const d=await r.json();assert.equal(d.ok,true,path+' response verified');return d;
}
assert.ok(/^[a-f0-9]{40}$/.test(commit||''),'Expected GitHub commit missing');
async function getPageRelease(){
 const res=await fetch(base+'/?qa_release='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(20000)});
 assert.ok(res.ok,'Production HTML HTTP '+res.status);
 return pageRelease(await res.text());
}
let before,initialPage,lastObservation='No response';
for(let i=0;i<90;i++){
 try{
  const [page,s]=await Promise.all([getPageRelease(),read('tracker-snapshot?meta=1')]);
  lastObservation='HTML '+(page.commit||'(missing)')+' / API '+(s.commit||'(missing)')+' / deployment '+(s.deployment||'(missing)');
  if(sameRelease(page,s,commit)){before=s;initialPage=page;break;}
 }catch(e){lastObservation=String(e?.message||e);}
 if(i%10===0)console.log('Deployment preflight: '+lastObservation);
 await sleep(3000);
}
assert.ok(before,'Requested deploy not yet available: '+lastObservation);
console.log('Verified deployment '+before.deployment+' '+initialPage.commit);
const start=()=>read('tracker-refresh',{method:'POST',headers:{'content-type':'application/json',origin:base,'sec-fetch-site':'same-origin'},body:JSON.stringify({scope:'all'})});
let job=(await start()).refresh;
assert.ok(job?.id,'Refresh request accepted');
console.log('Refresh accepted: '+job.scope+' '+job.id+' '+job.state);
const deadline=Date.now()+17*60_000;
while(Date.now()<deadline){
 if(job?.scope==='all'&&['complete','failed'].includes(job.state))break;
 if(job&&job.scope!=='all'&&['complete','failed'].includes(job.state)){job=(await start()).refresh;console.log('Full refresh accepted: '+job?.id);}
 await sleep(3000);
 try{const s=await read('tracker-refresh');const next=s.refresh;if(next){if(next.id!==job?.id||next.completed!==job?.completed||next.state!==job?.state)console.log('Refresh '+next.scope+' '+next.state+' '+next.completed+'/'+next.total);job=next;}}catch{}
}
assert.ok(job?.scope==='all'&&['complete','failed'].includes(job.state),'Full refresh not finished within worker lease');
const after=await read('tracker-snapshot?meta=1');
const feedStatus=Object.fromEntries(Object.entries(after.feeds).map(([name,f])=>[name,{available:f.available,changed:f.revision!==before.feeds[name]?.revision,checkedAt:f.checkedAt,fresh:Date.parse(f.checkedAt)>=Date.parse(job.startedAt)}]));
console.log('Shared baseline: '+JSON.stringify(feedStatus));
assert.equal(job.state,'complete','Refresh incomplete: '+JSON.stringify(job.issues||[]));
assert.ok(sameRelease(await getPageRelease(),after,commit),'Production changed during verification');
assert.ok(Object.values(feedStatus).every(f=>f.available&&f.changed&&f.fresh),'All three shared feeds must have fresh revisions');
// A clean new device requests all three current feeds. Another client using those
// same revisions receives only metadata unless the server has published newer data.
const fresh=await read('tracker-snapshot');
for(const [name,f] of Object.entries(fresh.feeds)){assert.ok(f.available&&f.data?.ok===true,name+' clean bootstrap data');}
const query=new URLSearchParams(Object.entries(fresh.feeds).map(([name,f])=>[name,f.revision]));
const second=await read('tracker-snapshot?'+query);
for(const [name,f] of Object.entries(second.feeds)){
 if(f.revision===fresh.feeds[name].revision)assert.equal(f.data,undefined,name+' shared revision reused');
 else assert.ok(f.data?.ok===true,name+' newer verified snapshot');
}
const ov=fresh.feeds.overview.data;
assert.equal(ov.stale!==true,true,'Overview is not stale');
console.log('Verified fresh shared first-load baseline; '+ov.campaigns.length+' campaigns. No client-local or tracking history changes.');
