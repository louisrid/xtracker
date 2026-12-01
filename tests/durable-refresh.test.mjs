import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeCoordinator,scopes} from '../netlify/lib/durable-refresh.mjs';
function memory(){
 let data=null,version=0;
 return {get:async()=>structuredClone(data),getWithMetadata:async()=>data?{data:structuredClone(data),etag:String(version)}:null,
 setJSON:async(key,value,options)=>{if(options?.onlyIfNew&&data||options?.onlyIfMatch!==undefined&&options.onlyIfMatch!==String(version))return {modified:false};data=structuredClone(value);version++;return {modified:true};}};
}
test('durable job survives loss of its initiating client, joins concurrent requests and runs each source once',async()=>{
 const store=memory(),dispatches=[],seen=[];
 const starter=makeCoordinator({store,uuid:()=>crypto.randomUUID(),dispatch:async id=>{dispatches.push(id);}});
 const [a,b]=await Promise.all([starter.start('all'),starter.start('gta')]);
 assert.equal(a.id,b.id);assert.equal(dispatches.length,1);assert.equal(a.scope,'all');
 const worker=makeCoordinator({store,execute:async(name)=>{seen.push(name);if(name==='overview')assert.ok(['directory','x','gta','discord','of-read','boosts-read'].every(n=>seen.includes(n)));return {ok:true,...(name==='discord'?{snapshot:{members:{ok:true},clicks:{ok:true}}}:{})};}});
 await Promise.all([worker.run(a.id),worker.run(a.id)]);
 const reopened=makeCoordinator({store,dispatch:async()=>{throw Error('must not redispatch');}});
 const finished=await reopened.status();assert.equal(finished.id,a.id);assert.equal(finished.state,'complete');assert.equal(finished.completed,7);assert.equal(new Set(seen).size,7);assert.equal(seen.length,7);assert.ok(finished.snapshot.members.ok);
});
test('every refresh scope is executable, partial failures preserve successful Discord snapshot',async()=>{
 const store=memory();let count=0;
 for(const scope of scopes){
  const c=makeCoordinator({store,uuid:()=>String(++count),dispatch:async()=>{},execute:async name=>name==='discord-clicks'?{ok:false,issue:'clicks unavailable'}:{ok:true,...(name==='discord-members'?{snapshot:{members:{ok:true}}}:{})}});
  const job=await c.start(scope);await c.run(job.id);const result=await c.status();assert.equal(result.completed,result.total);assert.equal(result.scope,scope);assert.equal(result.state,scope==='discord'?'failed':'complete');if(scope==='discord')assert.ok(result.snapshot.members.ok);
 }
});
test('expired jobs cannot execute and a new refresh may start',async()=>{
 const store=memory();let now=1000,ids=0,executed=0;
 const c=makeCoordinator({store,clock:()=>now,uuid:()=>String(++ids),dispatch:async()=>{},execute:async()=>{executed++;return {ok:true};}});
 const old=await c.start('gta');now+=17*60_000;assert.equal((await c.status()).state,'failed');await c.run(old.id);assert.equal(executed,0);
 const fresh=await c.start('discord');assert.notEqual(fresh.id,old.id);await c.run(fresh.id);assert.equal(executed,2);
});

test('finished and expired jobs age out without deleting saved data, and old fully settled jobs never remain busy',async()=>{
 const store=memory();let now=1000,ids=0;
 const c=makeCoordinator({store,clock:()=>now,uuid:()=>String(++ids),dispatch:async()=>{},execute:async()=>({ok:true})});
 const job=await c.start('all');await c.run(job.id);
 const done=await c.status();assert.equal(done.state,'complete');assert.equal(done.completed,done.total);
 now+=5*60_000;assert.equal(await c.status(),null);assert.equal((await store.get()).id,job.id);
 const next=await c.start('gta');
 await store.setJSON('latest-v1',{...next,state:'running',completed:2,done:['gta','overview'],issues:[],lastProgressAt:new Date(now).toISOString()});
 assert.equal((await c.status()).state,'complete');
 const another=await c.start('discord');assert.notEqual(another.id,next.id);
 now=another.expiresAt+1000;const expired=await c.status();assert.equal(expired.state,'failed');
 now+=5*60_000;assert.equal(await c.status(),null);
});

test('visible mobile and desktop clients converge on shared registry and directory data without starting refresh jobs',async()=>{
 const sources=['public/fanvue-directory.js','public/fanvue-campaigns.js'].map(p=>readFileSync(p,'utf8'));
 let now=Date.parse('2026-12-01T21:05:00Z'),fail=false;
 class TestDate extends Date{static now(){return now;}}
 const docs={hidden:false},requests=[];
 let accounts=[{key:'a',platform:'X'}],registry={ok:true,campaigns:[{slug:'one'}],builtIns:{}};
 const fetcher=async(url,options)=>{
   requests.push({url,options});
   if(fail)throw Error('Offline');
   const data=url.includes('publisher-directory')?{ok:true,accounts}:registry;
   return {ok:true,json:async()=>JSON.parse(JSON.stringify(data))};
 };
 const clients=Array.from({length:2},()=>{
   const window={FanvueCore:{escapeHtml:String,M:{}},FanvueUI:{},FanvueApp:null};
   for(const source of sources)new Function('window','document','fetch','Date','AbortSignal',source)(window,docs,fetcher,TestDate,{timeout:()=>null});
   return window;
 });
 const initial=()=>Promise.all(clients.flatMap(w=>[w.FanvueDirectory.load(),w.FanvueCampaigns.load()]));
 const sync=()=>Promise.all(clients.flatMap(w=>[w.FanvueDirectory.syncIfDue(),w.FanvueDirectory.syncIfDue(),w.FanvueCampaigns.syncIfDue(),w.FanvueCampaigns.syncIfDue()]));
 const sizes=(n)=>clients.every(w=>w.FanvueDirectory.state.accounts.length===n&&w.FanvueCampaigns.state.campaigns.length===n);
 await initial();assert.ok(sizes(1));
 accounts=[...accounts,{key:'b',platform:'Instagram'}];registry={...registry,campaigns:[...registry.campaigns,{slug:'two'}]};
 now+=60_001;const before=requests.length;await sync();
 assert.equal(requests.length-before,4);assert.ok(sizes(2));
 const after=requests.length;await sync();assert.equal(requests.length,after);
 now+=60_001;docs.hidden=true;await sync();assert.equal(requests.length,after);
 docs.hidden=false;fail=true;await sync();assert.ok(sizes(2));
 now+=60_001;fail=false;accounts=accounts.slice(1);registry={...registry,campaigns:registry.campaigns.slice(1)};
 await sync();assert.ok(sizes(1));assert.ok(clients.every(w=>w.FanvueCampaigns.state.campaigns[0].slug==='two'));
 assert.ok(requests.every(r=>r.options.cache==='no-store'&&!r.options.method&&!r.url.includes('refresh=')));
 const shell=readFileSync('public/fanvue-app.js','utf8');
 assert.match(shell,/if\(hydrationFailed&&!retry\)/);assert.match(shell,/job\.id!==retriedRefreshId/);
 assert.match(shell,/document\.hidden\|\|historical\(\)\|\|refreshStarting\|\|currentJob\(activeRefresh\)/);
});
