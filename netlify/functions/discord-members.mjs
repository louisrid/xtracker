import {getStore} from '@netlify/blobs';
import {saveDailyReport} from '../lib/reporting-history.mjs';
import {sharedFeedResponse} from '../lib/shared-snapshot.mjs';
const STORE='fanvue-discord-member-history-v1';
import {readBotMemberCount,previousDay} from '../lib/discord-member-count.mjs';

const londonDate=()=>new Intl.DateTimeFormat('en-CA',{
  timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'
}).format(new Date());

const readLiveMembers=async req=>{
  if(req.method!=='GET'&&req.method!=='HEAD')return Response.json({ok:false,error:'Method not allowed'},{status:405});
  try{
    const store=getStore({name:STORE,consistency:'strong'});
    const keys=[];
    for await(const page of store.list({paginate:true})){
      for(const blob of page.blobs||[])if(/^day-\d{4}-\d{2}-\d{2}$/.test(blob.key))keys.push(blob.key);
    }
    // Bound reads without dropping the lifetime starting snapshot after 60 days.
    const ordered=keys.sort();
    const latestKeys=[...new Set([ordered[0],...ordered.slice(-60)].filter(Boolean))];
    const items=await Promise.all(latestKeys.map(key=>store.get(key,{type:'json'})));
    const history=items.filter(row=>row&&/^\d{4}-\d{2}-\d{2}$/.test(row.date)&&Number.isSafeInteger(row.memberCount)&&row.memberCount>=0)
      .sort((a,b)=>a.date.localeCompare(b.date));

    let liveCount=null;
    try{
      liveCount=await readBotMemberCount();
    }catch(error){
      console.warn('Live Discord member count unavailable; using snapshots:',error?.message||error);
    }

    const historyLatest=history.at(-1)||null;
    const latest=liveCount!==null
      ?{date:londonDate(),memberCount:liveCount,source:'DISCORD_BOT_LIVE',capturedAt:new Date().toISOString()}
      :historyLatest;
    // Never compare today's live count with today's noon snapshot as if it were yesterday.
    const previous=latest?history.find(h=>h.date===previousDay(latest.date))||null:null;
    const dailyChange=latest&&previous?latest.memberCount-previous.memberCount:null;

    const data={
      ok:true,
      source:liveCount!==null?'DISCORD_BOT_LIVE':historyLatest?.source||'DISCORD_INVITE_APPROXIMATE',
      latest,
      previous,
      dailyChange,
      history,
      checkedAt:new Date().toISOString()
    };
    await saveDailyReport('discord-members',data);
    return Response.json(data,{headers:{'cache-control':'no-store'}});
  }catch(error){
    console.error('Discord member history unavailable:',error);
    return Response.json({ok:false,error:'Discord member history temporarily unavailable'},{status:503});
  }
};

export default async req=>{
 if(req.method!=='GET'&&req.method!=='HEAD')return readLiveMembers(req);
 return sharedFeedResponse({store:getStore({name:'fanvue-live-discord-v1',consistency:'strong'}),key:'members',force:new URL(req.url).searchParams.has('refresh'),build:()=>readLiveMembers(req),valid:d=>d?.ok===true&&Array.isArray(d.history)&&Number.isSafeInteger(d.latest?.memberCount)&&d.latest.memberCount>=0});
};
