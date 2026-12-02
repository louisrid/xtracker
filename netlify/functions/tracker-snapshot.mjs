import {getStore} from '@netlify/blobs';
import {snapshotEnvelope,noStoreHeaders} from '../lib/shared-snapshot.mjs';
import {buildRelease} from '../lib/release-stamp.mjs';
export function makeSnapshotHandler({overviewStore,discordStore,clock=Date.now,deployment=()=>'',commit=()=>''}){
 return async (req,context)=>{
  if(req.method!=='GET'&&req.method!=='HEAD')return Response.json({ok:false},{status:405,headers:noStoreHeaders});
  try{
   const params=new URL(req.url).searchParams;
   const feeds=[['overview',overviewStore(),'latest'],['members',discordStore(),'members'],['clicks',discordStore(),'clicks']];
   const records=await Promise.all(feeds.map(([,store,key])=>store.get(key,{type:'json'})));
   const now=clock(),metadataOnly=params.get('meta')==='1';
   return Response.json({ok:true,protocol:1,deployment:context?.deploy?.id||deployment(),commit:commit(),serverNow:now,
     feeds:Object.fromEntries(feeds.map(([name],i)=>[name,snapshotEnvelope(records[i],metadataOnly?String(records[i]?.revision||records[i]?.at||records[i]?.data?.checkedAt||''):params.get(name)||'',now)]))},{headers:noStoreHeaders});
  }catch{
   return Response.json({ok:false,error:'Shared reporting snapshot temporarily unavailable.'},{status:503,headers:noStoreHeaders});
  }
 };
}
const store=name=>getStore({name,consistency:'strong'});
export default makeSnapshotHandler({overviewStore:()=>store('fanvue-campaign-overview-v1'),discordStore:()=>store('fanvue-live-discord-v1'),deployment:()=>buildRelease.deployment||process.env.DEPLOY_ID||'',commit:()=>buildRelease.commit||process.env.COMMIT_REF||''});
