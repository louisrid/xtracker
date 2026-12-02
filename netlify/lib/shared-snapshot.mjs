// Strong, shared published snapshots. Devices read these instead of rebuilding
// data independently. Optimistic writes prevent a slower rebuild from replacing
// a more recently started report. The lease only limits automatic refreshes.
import {randomUUID} from 'node:crypto';
export const SNAPSHOT_TTL=60000, BUILD_LEASE_MS=90000;
export function snapshotRevision(record){
  return record?.data?.ok===true?String(record.revision||record.at||record.data.checkedAt||''):'';
}
export function snapshotEnvelope(record,known='',now=Date.now()){
  const revision=snapshotRevision(record);
  if(!revision)return {available:false,revision:'',refreshDue:true};
  const at=Date.parse(record.at||record.data.checkedAt||'');
  const ageMs=Number.isFinite(at)?Math.max(0,now-at):null;
  return {available:true,revision,checkedAt:record.data.checkedAt||null,ageMs,
    refreshDue:ageMs===null||ageMs>=SNAPSHOT_TTL,
    ...(known===revision?{}:{data:record.data})};
}
export async function acquireBuild(store,key,now=Date.now()){
  const lockKey=key+'-automatic-build-lease';
  for(let i=0;i<3;i++){
    const prior=await store.getWithMetadata(lockKey,{type:'json'});
    if(Number(prior?.data?.until)>now)return false;
    const r=await store.setJSON(lockKey,{until:now+BUILD_LEASE_MS},prior?{onlyIfMatch:prior.etag}:{onlyIfNew:true});
    if(r.modified!==false)return true;
  }
  return false;
}
export async function publishSnapshot(store,key,data,{startedAt,clock=Date.now}={}){
  if(data?.ok!==true||!Number.isFinite(Date.parse(data.checkedAt||'')))throw Error('Unverified snapshot');
  const began=Number.isFinite(startedAt)?startedAt:clock();
  for(let i=0;i<5;i++){
    const prior=await store.getWithMetadata(key,{type:'json'}),old=prior?.data;
    const previousStart=Number.isFinite(old?.startedAt)?old.startedAt:Date.parse(old?.at||'');
    if(snapshotRevision(old)&&previousStart>began)return old;
    const finished=clock(),at=new Date(finished).toISOString();
    const record={at,startedAt:began,revision:began+'-'+randomUUID(),data};
    const result=await store.setJSON(key,record,prior?{onlyIfMatch:prior.etag}:{onlyIfNew:true});
    if(result.modified!==false)return record;
  }
  const last=await store.get(key,{type:'json'});
  if(snapshotRevision(last))return last;
  throw Error('Snapshot publication unavailable');
}
export const noStoreHeaders={'cache-control':'no-store, no-cache, max-age=0, must-revalidate','cdn-cache-control':'no-store','netlify-cdn-cache-control':'no-store','x-content-type-options':'nosniff'};
export async function sharedFeedResponse({store,key,force=false,build,valid,clock=Date.now}){
  let prior;
  try{
    prior=await store.get(key,{type:'json'});
    const saved=snapshotEnvelope(prior,'',clock());
    if(!force&&saved.available&&!saved.refreshDue)return Response.json(prior.data,{headers:noStoreHeaders});
    const startedAt=clock();
    if(!force&&!await acquireBuild(store,key,startedAt)){
      return saved.available?Response.json(prior.data,{headers:noStoreHeaders}):Response.json({ok:false,error:'Shared feed is being initialised.'},{status:503,headers:noStoreHeaders});
    }
    const response=await build();
    if(!response.ok)throw Error('Source unavailable');
    const data=await response.json();
    if(!valid(data))throw Error('Unverified feed');
    const published=await publishSnapshot(store,key,data,{startedAt,clock});
    return Response.json(published.data,{headers:noStoreHeaders});
  }catch{
    if(!force&&snapshotRevision(prior))return Response.json(prior.data,{headers:noStoreHeaders});
    return Response.json({ok:false,error:'Shared feed temporarily unavailable.'},{status:503,headers:noStoreHeaders});
  }
}
