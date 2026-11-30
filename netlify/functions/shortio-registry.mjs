import {workerAuth} from '../lib/metrics.mjs';
import {trackingLink,readRegistryMetadata} from '../lib/gta-shortio.mjs';
import {getReport} from './gta-report.mjs';

const campaigns=new Set(['GTAQ','GTAQ2','GTAM']);
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'};
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
export function createRegistryHandler({authorise=workerAuth,loadReport=getReport,loadMetadata=readRegistryMetadata}={}){
  return async request=>{
    if(!authorise(request))return reply({ok:false,error:'UNAUTHORISED'},401);
    if(request.method!=='GET')return reply({ok:false,error:'METHOD_NOT_ALLOWED'},405);
    try{
      // Read existing source rows and cached statistics only. Never expand arbitrary
      // caller-supplied URLs and never fetch a publisher's redirect.
      const report=await loadReport({cacheOnly:true}),byLink=new Map();
      for(const row of [...(report.publishers||[]),...(report.mandy?.publishers||[])]){
        if(!campaigns.has(row.campaign))continue;
        const link=trackingLink(row.trackingUrl);if(!link)continue;
        if(!byLink.has(link.url))byLink.set(link.url,[]);
        byLink.get(link.url).push({code:row.code,campaign:row.campaign,publisher:row.publisher,sourceGid:row.sourceGid,sourceRow:row.sourceRow,posted:row.posted===true});
      }
      const rows=[];let readErrors=0;
      for(const [trackingUrl,placements] of byLink){
        let metadata=null,readError=false;
        try{metadata=await loadMetadata(trackingUrl);}catch{readError=true;readErrors++;}
        rows.push({trackingUrl,placements,metadata,verificationStatus:metadata?'provider_metadata_observed':readError?'registry_read_failed':'awaiting_provider_refresh'});
      }
      return reply({ok:true,asOf:new Date().toISOString(),sourceStale:!!report.sourceStale,total:rows.length,verified:rows.filter(r=>r.metadata).length,readErrors,rows,note:'Current destination as observed at the provider. Previous observations are not complete historical Short.io audit logs.'});
    }catch{return reply({ok:false,error:'Registry source unavailable'},503);}
  };
}
export default createRegistryHandler();
export const config={path:['/api/private/shortio-registry','/.netlify/functions/shortio-registry']};
