import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as lib from '../netlify/lib/shared-snapshot.mjs';
import {makeSnapshotHandler} from '../netlify/functions/tracker-snapshot.mjs';
const clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
const browserSource=readFileSync('public/campaign-reporting.js','utf8');

test('shared snapshot protocol is authoritative, conditional, and race-safe',async()=>{
 const memory=()=>{const entries=new Map();let serial=0;return {
  async get(key){return clone(entries.get(key)?.data??null)},
  async getWithMetadata(key){return clone(entries.get(key)??null)},
  async setJSON(key,data,opts={}){const old=entries.get(key);if((opts.onlyIfNew&&old)||(opts.onlyIfMatch&&old?.etag!==opts.onlyIfMatch))return {modified:false};entries.set(key,{data:clone(data),etag:String(++serial)});return {modified:true}}}};
 const overview=memory(),discord=memory();
 let now=Date.parse('2026-12-02T13:45:00Z');
 const report=n=>({ok:true,checkedAt:new Date(now).toISOString(),reportingDatePolicyVersion:2,clickHistoryVersion:2,viewHistoryVersion:2,campaigns:[{id:'gta-qrts',paidSpendKnown:n,rows:[]} ]});
 const member=n=>({ok:true,checkedAt:new Date(now).toISOString(),latest:{memberCount:n},history:[]});
 const click=n=>({ok:true,checkedAt:new Date(now).toISOString(),total:n,last7Days:n});
 const clock=()=>now;
 const [one,two]=await Promise.all([lib.acquireBuild(overview,'latest',now),lib.acquireBuild(overview,'latest',now)]);
 assert.equal(Number(one)+Number(two),1,'Only one automatic build can acquire the shared lease');
 const first=await lib.publishSnapshot(overview,'latest',report(600),{startedAt:now,clock});
 await lib.publishSnapshot(discord,'members',member(25000),{startedAt:now,clock});
 await lib.publishSnapshot(discord,'clicks',click(550),{startedAt:now,clock});
 const handler=makeSnapshotHandler({overviewStore:()=>overview,discordStore:()=>discord,clock,deployment:()=>'deploy-a',commit:()=>'commit-a'});
 const endpoint='https://tracker.example/.netlify/functions/tracker-snapshot';
 const read=async q=>(await handler({url:endpoint+(q?'?'+q:''),method:'GET'})).json();
 const a=await read(),b=await read();
 assert.deepEqual(a,b);assert.equal(a.feeds.overview.data.campaigns[0].paidSpendKnown,600);
 const q=new URLSearchParams(Object.fromEntries(Object.entries(a.feeds).map(([k,v])=>[k,v.revision]))).toString();
 const same=await read(q);assert.equal(same.feeds.overview.data,undefined);assert.equal(same.feeds.members.data,undefined);assert.equal(same.feeds.clicks.data,undefined);assert.equal(same.feeds.overview.revision,first.revision);
 const meta=await read('meta=1');assert.equal(meta.feeds.overview.data,undefined);assert.equal(meta.feeds.overview.checkedAt,a.feeds.overview.checkedAt);
 assert.match((await handler({url:endpoint,method:'GET'})).headers.get('cache-control'),/no-store/);
 now+=120000;
 const newer=await lib.publishSnapshot(overview,'latest',report(900),{startedAt:now,clock});
 now+=5000;
 const delayed=await lib.publishSnapshot(overview,'latest',report(100),{startedAt:now-130000,clock});
 assert.equal(delayed.revision,newer.revision);assert.equal((await read()).feeds.overview.data.campaigns[0].paidSpendKnown,900);
 let builds=0;
 const build=()=>{builds++;return Response.json(member(25100))};
 const result=await Promise.all([lib.sharedFeedResponse({store:discord,key:'members',build,valid:x=>x.ok,clock}),lib.sharedFeedResponse({store:discord,key:'members',build,valid:x=>x.ok,clock})]);
 assert.equal(builds,1);assert.ok(result.every(r=>r.ok));assert.equal((await read()).feeds.members.data.latest.memberCount,25100);
 const bad=await lib.sharedFeedResponse({store:discord,key:'members',force:true,build:()=>Response.json({ok:false},{status:503}),valid:x=>x.ok,clock});
 assert.equal(bad.status,503);assert.equal((await read()).feeds.members.data.latest.memberCount,25100);
});
test('mobile and desktop ignore private caches, converge on wake and replace suspended reads',async()=>{
 const now0=Date.parse('2026-12-02T13:45:00Z');let now=now0;
 const report=(n,at)=>({ok:true,checkedAt:new Date(at).toISOString(),campaigns:[{id:'gta-qrts',paidSpendKnown:n,rows:[]}]});
 const makeFeed=(name,value)=>({available:true,revision:name+'-'+value,checkedAt:new Date(now).toISOString(),ageMs:0,refreshDue:false,data:name==='overview'?report(value,now):name==='members'?{ok:true,latest:{memberCount:value},history:[]}:{ok:true,total:value,last7Days:value}});
 let payload={ok:true,protocol:1,deployment:'deploy-a',commit:'commit-a',serverNow:now,feeds:{overview:makeFeed('overview',600),members:makeFeed('members',25000),clicks:makeFeed('clicks',550)}};
 let requests=[],held=null;
 const fetcher=async(url,opts)=>{requests.push({url,opts});assert.match(url,/tracker-snapshot/);const snapshot=clone(payload);const p=new URLSearchParams(url.split('?')[1]);for(const [key,feed] of Object.entries(snapshot.feeds))if(p.get(key)===feed.revision)delete feed.data;
  if(held){const h=held;held=null;return new Promise(resolve=>{h.resolve=()=>resolve(Response.json(snapshot));});}
  return Response.json(snapshot);
 };
 function client(old){
  const docListeners={},winListeners={},intervals=[],events=[],replacements=[];
  let privateReads=0;
  const location={href:'https://tracker.example/#home',hash:'#home',replace:v=>replacements.push(v)};
  const document={readyState:'complete',hidden:false,getElementById:()=>null,querySelector:s=>s.includes('xtracker-deployment')?{content:'deploy-a'}:s.includes('xtracker-commit')?{content:'commit-a'}:null,addEventListener:(k,v)=>{docListeners[k]=v;}};
  const window={XTrackerLastGood:{read:()=>{privateReads++;return {payload:report(old,now0-86400000)};}},addEventListener:(k,v)=>{winListeners[k]=v;},dispatchEvent:e=>events.push(e.type)};
  class Clock extends Date{static now(){return now;}}
  const AbortController=class{constructor(){this.signal={aborted:false}}abort(){this.signal.aborted=true}};
  const Event=class{constructor(type){this.type=type}};
  new Function('window','document','location','fetch','Date','URL','URLSearchParams','AbortController','Event','setInterval','setTimeout','clearTimeout',browserSource)(window,document,location,fetcher,Clock,URL,URLSearchParams,AbortController,Event,(fn,ms)=>intervals.push({fn,ms}),()=>1,()=>{});
  return {api:window.XTrackerCampaignReporting,document,docListeners,winListeners,intervals,replacements,privateReads:()=>privateReads};
 }
 const desktop=client(111),mobile=client(222);
 assert.equal(desktop.api.getData(),null);assert.equal(mobile.api.getData(),null);
 await Promise.all([desktop.api.ensure(),mobile.api.ensure()]);
 assert.equal(desktop.privateReads()+mobile.privateReads(),0);assert.deepEqual(desktop.api.getData(),mobile.api.getData());assert.deepEqual(desktop.api.discord().members,mobile.api.discord().members);
 assert.equal(mobile.api.getData().campaigns[0].paidSpendKnown,600);
 assert.ok(requests.every(r=>r.opts.cache==='no-store'));
 const oldRequest={};held=oldRequest;now+=12000;
 const stale=mobile.api.ensure();await Promise.resolve();await Promise.resolve();assert.ok(oldRequest.resolve);
 const aborted=requests.at(-1).opts.signal;mobile.document.hidden=true;mobile.docListeners.visibilitychange();
 assert.equal(aborted.aborted,true);
 now+=60000;payload={...payload,serverNow:now,feeds:{...payload.feeds,overview:makeFeed('overview',900),members:makeFeed('members',25100),clicks:makeFeed('clicks',600)}};
 await desktop.api.ensure();mobile.document.hidden=false;mobile.docListeners.visibilitychange();await mobile.api.ensure();
 oldRequest.resolve();await stale;
 assert.equal(mobile.api.getData().campaigns[0].paidSpendKnown,900);assert.deepEqual(mobile.api.getData(),desktop.api.getData());assert.deepEqual(mobile.api.revisions(),desktop.api.revisions());assert.equal(mobile.api.serverNow(),now);
 assert.equal(mobile.intervals[0].ms,12000);
 now+=12000;payload={...payload,deployment:'deploy-b',serverNow:now};
 await mobile.api.ensure();assert.equal(mobile.replacements.length,1);assert.match(mobile.replacements[0],/_xt_release=deploy-b/);assert.match(mobile.replacements[0],/#home$/);
});
