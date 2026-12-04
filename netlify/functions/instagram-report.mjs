import {adminKey} from '../lib/shared.mjs';
import {authorised} from '../lib/campaign-registry.mjs';
import {noStoreHeaders} from '../lib/shared-snapshot.mjs';
import {readInstagramConfig,publicAllowed,refreshInstagramReport} from '../lib/instagram-reporting.mjs';
const json=(d,status=200)=>Response.json(d,{status,headers:{...noStoreHeaders,'vary':'Authorization'}});
export function makeInstagramHandler({config=readInstagramConfig,secret=adminKey,refresh=refreshInstagramReport,clock=Date.now}={}){
 return async request=>{
  if(request.method!=='GET')return json({ok:false},405);
  const cfg=config(),admin=authorised(request,secret());
  if(!cfg||(!admin&&!publicAllowed(cfg,clock)))return json({ok:false,available:false},404);
  try{
    const params=new URL(request.url).searchParams,force=(admin||publicAllowed(cfg,clock))&&params.has('refresh');
    // Only enabled reporting configurations expose campaign metadata.
    if(params.has('meta'))return json({ok:true,identity:{title:cfg.title,adjacent:cfg.adjacent}});
    const report=await refresh({cfg,force,clock});
    if(!report?.data?.ok)return json({ok:false},503);
    return json({ok:true,revision:report.revision,checkedAt:report.data.checkedAt,...(params.get('revision')===report.revision?{}:{data:report.data})});
  }catch(error){console.warn('Instagram report unavailable: '+String(error.message).slice(0,150));return json({ok:false},503);}
 };
}
export default makeInstagramHandler();
