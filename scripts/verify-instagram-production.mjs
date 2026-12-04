import assert from 'node:assert/strict';
const origin='https://elegant-swan-98c20a.netlify.app',version='v1.62';
let last='';
for(let i=0;i<15;i++){
 try{
  const html=await fetch(origin+'/?verify='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(8000)});
  assert.ok(html.ok);const body=await html.text();
  if(!body.includes('>'+version+'</span>'))throw Error('Awaiting '+version);
  const res=await fetch(origin+'/.netlify/functions/instagram-report',{cache:'no-store',signal:AbortSignal.timeout(29000)});
  if(!res.ok)throw Error('Report HTTP '+res.status);
  const {data,ok}=await res.json();assert.ok(ok&&data?.ok&&data.campaignId==='SKAI_JACKSON_IG');
  assert.ok(data.rows.length>=61);assert.equal(data.plan.budget,5000);assert.equal(data.plan.target,20);
  assert.ok(data.rows.every(r=>r.profile?.startsWith('https://www.instagram.com/')));
  assert.ok(data.checkedAt&&Number.isFinite(Date.parse(data.checkedAt)));
  console.log('PRODUCTION PASS: '+data.rows.length+' accounts; '+data.rows.filter(r=>r.outreachDone).length+' processed; checked '+data.checkedAt);
  process.exit(0);
 }catch(e){last=String(e.message);console.log('Production check: '+last);}
 await new Promise(r=>setTimeout(r,8000));
}
throw Error('Production report verification failed: '+last);
