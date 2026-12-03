/* Fanvue dashboard core: formatting, Europe/London week bucketing and the
   data-honesty rules shared by every page. Pure functions only: no DOM and no
   network, so the same file runs in the browser and in node tests.

   Rules enforced here (SPECS §5-6, DESIGN §4.1 and §5):
   - Missing values are never shown as zero. Every metric is a descriptor with a
     state: value, partial, stale, na (Not available), notConnected, notTracked
     or loading, plus a reason that the interface shows on demand.
   - Overlapping campaign-overview objects are never summed. Home totals are only
     built from records proven disjoint at runtime; otherwise they are labelled.
   - Click providers retain their counting definitions. A mixed-source recorded
     click aggregate must disclose those definitions and cannot imply unique or human-only visitors.
   - Weekly series come only from dated events or dated snapshots, bucketed into
     Monday-Sunday Europe/London weeks, with the current week marked incomplete. */
(function(root){
  'use strict';
  const TZ='Europe/London';
  const blank=v=>v===null||v===undefined||v==='';
  const num=v=>blank(v)||!Number.isFinite(Number(v))?null:Number(v);
  const nf=new Intl.NumberFormat('en-GB',{maximumFractionDigits:0});
  const sig3=v=>{const s=Number(v).toPrecision(3);return String(Number(s));};

  /* ---------- formatting ---------- */
  const full=v=>num(v)===null?'':nf.format(Math.round(num(v)));
  function compact(v){
    const n=num(v);if(n===null)return '';
    const a=Math.abs(n);
    // Owner (26 Nov): at most one decimal place, and none when it is .0 (2.65M -> 2.7M, 10.0K -> 10K).
    const d1=x=>String(Math.abs(x)>=100?Math.round(x):Math.round(x*10)/10);
    if(a>=1e9)return d1(n/1e9)+'B';
    if(a>=1e6)return d1(n/1e6)+'M';
    if(a>=1e4)return d1(n/1e3)+'K';
    return nf.format(Math.round(n));
  }
  // Currency displays preserve original recorded amounts; no synthetic spend or rounding.
  const decimal2=new Intl.NumberFormat('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
  function money(v){
    const n=num(v);if(n===null)return '';
    return (n<0?'-':'')+'$'+decimal2.format(Math.abs(n));
  }
  const moneyShort=money;
  const rate=v=>{const n=num(v);return n===null?'':decimal2.format(n);};
  const signed=v=>{const n=num(v);if(n===null)return '';return (n>0?'+':n<0?'−':'')+full(Math.abs(n));};

  /* ---------- dates (Europe/London) ---------- */
  const dayFmt=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'});
  function londonDay(value){
    const d=value instanceof Date?value:new Date(value);
    if(Number.isNaN(d.getTime()))return '';
    const p=Object.fromEntries(dayFmt.formatToParts(d).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
    return p.year+'-'+p.month+'-'+p.day;
  }
  const validDay=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s||''));
  const utcNoon=s=>new Date(s+'T12:00:00Z');
  function addDays(s,n){const d=utcNoon(s);d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
  function weekStart(s){const d=utcNoon(s);return addDays(s,-((d.getUTCDay()+6)%7));}
  const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const parts=s=>{const [y,m,d]=s.split('-').map(Number);return {y,m,d};};
  const dayShort=s=>{if(!validDay(s))return '';const p=parts(s);return p.d+' '+months[p.m-1];};
  const dayLong=s=>{if(!validDay(s))return '';const p=parts(s);return p.d+' '+months[p.m-1]+' '+p.y;};
  function weekLabel(ws){
    const we=addDays(ws,6),a=parts(ws),b=parts(we);
    if(a.y!==b.y)return dayLong(ws)+' – '+dayLong(we);
    if(a.m!==b.m)return a.d+' '+months[a.m-1]+' – '+b.d+' '+months[b.m-1]+' '+b.y;
    return a.d+'–'+b.d+' '+months[b.m-1]+' '+b.y;
  }
  const timeFmt=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,hour:'2-digit',minute:'2-digit',hour12:false});
  function stamp(value){
    const d=value instanceof Date?value:new Date(value);
    if(!value||Number.isNaN(d.getTime()))return '';
    return dayLong(londonDay(d))+', '+timeFmt.format(d)+' UK';
  }
  function weeksFrom(first,now=Date.now()){
    const out=[],end=weekStart(londonDay(now));
    if(!validDay(first))return out;
    for(let w=weekStart(first);w<=end&&out.length<520;w=addDays(w,7))out.push(w);
    return out;
  }
  const point=(week,value,current,extra={})=>({week,label:dayShort(week),range:weekLabel(week),value,incomplete:week===current,...extra});

  /* Weekly sums of dated events (clicks). A week inside the counting period with
     no events is a verified zero; nothing is reported before the first counted day. */
  function eventSeries(rows,{day=r=>r.date,value=r=>r.clicks,include=()=>true,from='',now=Date.now()}={}){
    const totals=new Map();let first=validDay(from)?from:'';
    for(const r of rows||[]){
      if(!include(r))continue;
      const d=day(r),v=num(value(r));
      if(!validDay(d)||v===null)continue;
      if(!first||d<first)first=d;
      const w=weekStart(d);totals.set(w,(totals.get(w)||0)+v);
    }
    if(!first)return [];
    const current=weekStart(londonDay(now));
    return weeksFrom(first,now).map(w=>point(w,totals.get(w)||0,current));
  }

  // Daily event counts from verified dated counters. Never a running total and
  // never backfilled before the first observed tracking date.
  function dailyEventSeries(rows,{day=r=>r.date,value=r=>r.clicks,include=()=>true,now=Date.now(),days=14}={}){
    const totals=new Map();let first='';
    for(const r of rows||[]){if(!include(r))continue;const d=day(r),v=num(value(r));if(!validDay(d)||v===null)continue;if(!first||d<first)first=d;totals.set(d,(totals.get(d)||0)+v);}
    if(!first)return [];
    const today=londonDay(now),start=addDays(today,-days+1)>first?addDays(today,-days+1):first,out=[];
    for(let d=start;d<=today;d=addDays(d,1))out.push({week:d,label:dayShort(d),range:dayLong(d),value:totals.get(d)||0,incomplete:d===today});
    return out;
  }

  /* Cumulative latest-reading totals at each week end, from dated snapshots of
     individual posts (e.g. X view readings). Never derived from a lifetime total. */
  function snapshotSeries(rows,{id=r=>r.id,at=r=>r.at,value=r=>r.views,now=Date.now()}={}){
    const readings=[];
    for(const r of rows||[]){
      const key=id(r),d=londonDay(at(r)),v=num(value(r)),t=Date.parse(at(r));
      if(blank(key)||!d||v===null||!Number.isFinite(t))continue;
      readings.push({key:String(key),day:d,t,v});
    }
    if(!readings.length)return [];
    readings.sort((a,b)=>a.t-b.t);
    const current=weekStart(londonDay(now));
    const latest=new Map();let i=0;
    return weeksFrom(readings[0].day,now).map(w=>{
      const end=addDays(w,6);
      while(i<readings.length&&readings[i].day<=end){latest.set(readings[i].key,readings[i].v);i++;}
      let total=0;for(const v of latest.values())total+=v;
      return point(w,total,current,{count:latest.size});
    });
  }

  /* Daily view readings from dated per-post snapshots (Europe/London days).
     total: sum of each post's latest reading at the end of each day.
     gained: views added that day, from each post's last reading the day before. A post published
     that day or the day before (born) starts from 0, so a new post's first views count on the day it
     is first read. An older post first read late starts from its first reading, so its lifetime views
     never show as one day's gain. */
  function dailySeries(rows,{id=r=>r.id,at=r=>r.at,value=r=>r.views,born=()=>null,now=Date.now(),days=14}={}){
    const readings=[];
    for(const r of rows||[]){
      const key=id(r),d=londonDay(at(r)),v=num(value(r)),t=Date.parse(at(r));
      if(blank(key)||!d||v===null||!Number.isFinite(t))continue;
      readings.push({key:String(key),day:d,t,v});
    }
    if(!readings.length)return {total:[],gained:[]};
    readings.sort((a,b)=>a.t-b.t);
    const today=londonDay(now),first=readings[0].day,start=addDays(today,-(days-1))>first?addDays(today,-(days-1)):first;
    const latest=new Map(),firstRead=new Map(),readDay=new Map();let i=0,prev=null;const total=[],gained=[];
    const dayPoint=(d,value,extra)=>({week:d,label:dayShort(d),range:dayLong(d),value,incomplete:d===today,...extra});
    for(let d=first;d<=today;d=addDays(d,1)){
      while(i<readings.length&&readings[i].day<=d){const r=readings[i];if(!firstRead.has(r.key))firstRead.set(r.key,r);latest.set(r.key,r.v);readDay.set(r.key,r.day);i++;}
      const snap=new Map(latest);
      if(d>=start){
        let sum=0;for(const v of snap.values())sum+=v;
        total.push(dayPoint(d,sum,{count:snap.size}));
        // Baseline: the post's last reading the day before, or its first reading if it was first read that day.
        let g=0,n=0,fresh=0;
        for(const [k,v] of snap){
          if(readDay.get(k)!==d)continue;
          let base=null;
          if(prev?.has(k)&&readings.some(r=>r.key===k&&r.day===addDays(d,-1)))base=prev.get(k);
          else if(firstRead.get(k).day===d){
            const b=num(born(k)),bd=b!==null?londonDay(b):'';
            if(bd===d){base=0;fresh++;}
          }
          if(base!==null){g+=Math.max(0,v-base);n++;}
        }
        gained.push(dayPoint(d,n?g:null,{count:n,fresh}));
      }
      prev=snap;
    }
    return {total,gained};
  }

  // Within-period increases between verified readings are real, even if no
  // reading exists on every intervening day. Do not assign them to single days.
  // Original-post engagement metrics use comparable, dated snapshots.
  function originalEngagementMetrics(rows,period,{born=()=>null,ids=[],snapshot=false}={}){
    const fields=['views','likes','reposts','replies'],by=new Map(ids.map(id=>[String(id),new Map()]));
    for(const row of rows||[]){
      const id=String(row.id||''),at=Date.parse(row.at||''),day=londonDay(at);
      if(!id||!Number.isFinite(at)||!day||(period&&day>period.to))continue;
      if(!by.has(id))by.set(id,new Map());
      const snaps=by.get(id),snap=snaps.get(at)||{at,day};
      for(const f of fields){const n=num(row[f]);if(n!==null&&n>=0)snap[f]=n;}
      snaps.set(at,snap);
    }
    function measure(keys){
      const totals=Object.fromEntries(keys.map(k=>[k,0]));
      let measured=0,missing=0;
      for(const [id,map] of by){
        const snaps=[...map.values()].filter(s=>keys.every(k=>num(s[k])!==null)).sort((a,b)=>a.at-b.at);
        if(!snaps.length){missing++;continue;}
        const last=snaps.at(-1);
        let base=null;
        if(!period||snapshot)base=Object.fromEntries(keys.map(k=>[k,0]));
        else{
          const inside=snaps.filter(s=>s.day>=period.from&&s.day<=period.to);
          if(!inside.length){missing++;continue;}
          const prior=snaps.filter(s=>s.day<period.from).at(-1),published=born(id)?londonDay(born(id)):'';
          if(prior?.day===addDays(period.from,-1))base=prior;
          else if(published&&published>=period.from&&published<=inside[0].day)base=Object.fromEntries(keys.map(k=>[k,0]));
          else if(inside.length>1){base=inside[0];missing++;}
          else{missing++;continue;}
        }
        for(const k of keys)totals[k]+=Math.max(0,last[k]-base[k]);
        measured++;
      }
      return {totals,measured,missing};
    }
    const l=measure(['likes']),r=measure(fields);
    const descriptor=(n,m,reason)=>!m.measured?M.na('No verified original-post readings for this period.'):m.missing?M.partial(n,reason+' Some posts lack comparable readings.'):M.value(n,{reason});
    const snapshotScope=snapshot&&period?' as of '+dayLong(period.to):'';
    const likes=descriptor(l.totals.likes,l,period&&!snapshot?'Measured likes gained on original posts within the selected period.':'Latest verified total likes on the original posts'+snapshotScope+', counted once per post. Not additional likes gained this week.');
    const interactions=r.totals.likes+r.totals.reposts+r.totals.replies;
    const engagementRate=r.measured&&r.totals.views>0?descriptor(100*interactions/r.totals.views,r,period&&!snapshot?'Likes, RTs and replies gained divided by views gained from the same original posts and matching snapshots, multiplied by 100. Includes organic engagement.':'Total likes, RTs and replies divided by '+full(r.totals.views)+' total original-post views'+snapshotScope+' (not weekly view increases), using matching snapshots. Includes organic engagement.'):M.na('No comparable original-post views and engagement readings for this period.');
    return {likes,engagementRate};
  }
  function periodViewMetric(rows,from,to,{born=()=>null,details=false}={}){
    const by=new Map();
    for(const r of rows||[]){
      const id=String(r.id||'');if(!id)continue;
      const bornAt=born(id),published=bornAt?londonDay(bornAt):'';
      if(published&&published>to)continue;
      // Keep known posts even when all their readings occur after the selected
      // period; they represent missing historical coverage, not nonexistent posts.
      if(!by.has(id))by.set(id,new Map());
      const at=Date.parse(r.at||''),day=londonDay(at),v=num(r.views);
      if(!day||!Number.isFinite(at)||v===null||v<0||day>to)continue;
      const days=by.get(id),prior=days.get(day);
      if(!prior||at>prior.at)days.set(day,{at,day,v});
    }
    let total=0,measured=0,missing=0,missingBaseline=0,missingEnd=0,unmeasured=0;
    const contributions=[];
    for(const [id,days] of by){
      const sorted=[...days.values()].sort((a,b)=>a.at-b.at);
      const inRange=sorted.filter(r=>r.day>=from&&r.day<=to);
      if(!inRange.length){missing++;unmeasured++;missingEnd++;continue;}
      const first=inRange[0],last=inRange.at(-1),prior=sorted.filter(r=>r.day<from).at(-1);
      const bornAt=born(id),published=bornAt?londonDay(bornAt):'';
      let base=null,basis='',startDay='',baselineAt=null;
      if(prior&&prior.day===addDays(from,-1)){base=prior.v;basis='prior-day';startDay=prior.day;baselineAt=new Date(prior.at).toISOString();}
      else if(published&&published>=from&&published<=first.day){base=0;basis='new-post';startDay=published;baselineAt=new Date(bornAt).toISOString();}
      else if(inRange.length>1){base=first.v;basis='first-in-period';startDay=first.day;baselineAt=new Date(first.at).toISOString();}
      const missingStart=base===null||basis==='first-in-period';
      const missingFinish=last.day!==to;
      if(missingStart)missingBaseline++;
      if(missingFinish)missingEnd++;
      if(missingStart||missingFinish)missing++;
      if(base===null){unmeasured++;continue;}
      const gain=Math.max(0,last.v-base);
      total+=gain;measured++;
      if(details)contributions.push({id,published,baseline:base,startDay,baselineAt,lastViews:last.v,lastDay:last.day,lastAt:new Date(last.at).toISOString(),basis,gain,missingBaseline:missingStart,missingEnd:missingFinish});
    }
    const extra={measured,missing,missingBaseline,missingEnd,unmeasured,posts:by.size,...(details?{contributions}:{})};
    const coverage=measured+' of '+by.size+' known posts have measurable view gains; '+missing+' lack a full reporting-window baseline or end reading.';
    return measured?M.partial(total,'Observed gains in cumulative public X post counters during the UK reporting window. '+coverage+' These are timestamped snapshots, not exact midnight totals or paid-only impressions. Undated gains are shown separately.',extra):M.na('No verified view gains for this period. '+coverage,extra);
  }


  // Weekly totals can contain real measured gains whose precise calendar day
  // is unknown (first reads after publication, gaps) or net counter corrections.
  // Keep the original dated bars and expose their difference separately.
  function reconcileDailyViews(series,metric,{from,to}){
    const dated=(series||[]).filter(p=>p.week>=from&&p.week<=to);
    const dailyMeasuredViews=dated.reduce((n,p)=>n+(num(p.value)??0),0);
    const value=num(metric?.value),difference=value===null?null:value-dailyMeasuredViews;
    if(difference!==null&&difference!==0){
      dated.push({week:'assigned',label:difference>0?'Undated':'Adjustment',
        range:'Weekly view reconciliation',value:difference,
        extra:'Difference between the verified weekly view gain and the sum of dated daily increases. May include multi-day gaps, first readings after publication, or corrections to X counters. Not assigned to a specific day.'});
    }
    return {series:dated,dailyMeasuredViews,difference,reconciledViews:value===null?null:dailyMeasuredViews+difference};
  }

  /* Discord membership: point-in-time snapshots, never summed. End members is the
     last snapshot in the week; net growth needs the previous week's last snapshot. */
  function memberWeeks(history,now=Date.now()){
    const rows=(history||[]).filter(h=>validDay(h?.date)&&Number.isSafeInteger(h.memberCount)).slice().sort((a,b)=>a.date.localeCompare(b.date));
    if(!rows.length)return [];
    const current=weekStart(londonDay(now)),byWeek=new Map();
    for(const h of rows){const w=weekStart(h.date);const e=byWeek.get(w)||{first:h,last:h,count:0};e.last=h;e.count++;byWeek.set(w,e);}
    let prev=null;
    return weeksFrom(rows[0].date,now).map(w=>{
      const e=byWeek.get(w);
      const start=prev&&weekStart(prev.date)===addDays(w,-7)?prev.memberCount:null,end=e?e.last.memberCount:null;
      const out=point(w,start!==null&&end!==null?end-start:null,current,{start,end,snapshots:e?.count||0,lastDate:e?.last.date||''});
      if(e)prev=e.last;
      return out;
    });
  }

  // The latest verified count supersedes an older reading on the same day.
  // Approximate invite counts are a different source and never replace bot history.
  function memberReadings(members){
    const rows=(members?.history||[]).filter(h=>validDay(h?.date)&&Number.isSafeInteger(h.memberCount));
    const byDay=new Map(rows.map(h=>[h.date,{...h}]));
    const latest=members?.latest,last=[...byDay.keys()].sort().at(-1);
    if(members?.source!=='DISCORD_INVITE_APPROXIMATE'&&validDay(latest?.date)&&Number.isSafeInteger(latest.memberCount)&&(!last||latest.date>=last))byDay.set(latest.date,{...latest});
    return [...byDay.values()].sort((a,b)=>a.date.localeCompare(b.date));
  }

  /* The most recent weeks that have at least one snapshot. Earlier weeks are never back-filled. */
  const recentWeeks=(history,n=4,now=Date.now())=>memberWeeks(history,now).filter(w=>w.snapshots).slice(-n);

  /* ---------- metric descriptors ---------- */
  const M={
    value:(value,extra={})=>({state:'value',value:num(value),...extra}),
    partial:(value,reason,extra={})=>({state:'partial',value:num(value),reason,...extra}),
    na:(reason,extra={})=>({state:'na',value:null,reason,...extra}),
    notConnected:(reason,extra={})=>({state:'notConnected',value:null,reason,...extra}),
    notTracked:(reason,extra={})=>({state:'notTracked',value:null,reason,...extra}),
    loading:()=>({state:'loading',value:null})
  };
  const hasValue=m=>m&&m.value!==null&&['value','partial','stale'].includes(m.state);

  /* ---------- campaign-overview helpers ---------- */
  const postId=url=>String(url||'').match(/^https:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/[A-Za-z0-9_]{1,15}\/status\/(\d+)(?:[/?#]|$)/i)?.[1]||null;

  // A booking can identify several distinct posts. A placement-level total
  // cannot be assigned to each post; preserve every known ID even if its
  // current reading is absent or only present in the historical feed.
  function postViewEntries(row){
    const entries=new Map();
    for(const url of [row?.postUrl,...(Array.isArray(row?.postUrls)?row.postUrls:[])]){
      const id=postId(url);if(id)entries.set(String(id),null);
    }
    for(const [id,value] of Object.entries(row?.postViews||{})){
      if(!/^\d+$/.test(id))continue;
      const n=num(value);entries.set(id,n!==null&&n>=0?n:null);
    }
    if(entries.size===1){
      const [id,v]=entries.entries().next().value,n=num(row.views??row.xViews);
      if(v===null&&n!==null&&n>=0)entries.set(id,n);
    }
    return [...entries];
  }
  // A timestamp must describe this exact post, not another post on its booking.
  function postViewTimestamp(row,id,entries=postViewEntries(row)){
    const specific=row?.postMetricAt?.[id];
    if(specific&&Number.isFinite(Date.parse(specific)))return specific;
    if(entries.length!==1||row?.postMetricAt&&Object.prototype.hasOwnProperty.call(row.postMetricAt,id))return null;
    const at=row?.metricAt||row?.xUpdated||row?.metricLastVerifiedAt||row?.at;
    return at&&Number.isFinite(Date.parse(at))?at:null;
  }
  // One history per X post, not per booking or source. Code-only legacy
  // readings can be resolved only when that code identifies exactly one post.
  function collectViewHistory(rows,snapshots){
    const ids=new Set(),codes=new Map(),latest=[];
    for(const r of rows||[]){
      if(r?.posted!==true)continue;
      const entries=postViewEntries(r);
      if(r.code){
        const code=String(r.code),id=entries.length===1?entries[0][0]:null;
        if(codes.has(code)&&codes.get(code)!==id)codes.set(code,null);
        else if(!codes.has(code))codes.set(code,id);
      }
      for(const [id,v] of entries){const at=postViewTimestamp(r,id,entries);ids.add(id);if(at&&v!==null)latest.push({id,at,views:v});}
    }
    const out=new Map(),conflicts=new Set();
    for(const h of [...(snapshots||[]),...latest]){
      const explicit=String(h.postId||h.id||'');
      // Do not reassign an explicitly identified observation via a tracking code.
      const id=/^\d+$/.test(explicit)?explicit:(!explicit||explicit===String(h.code||'')?codes.get(String(h.code||'')):explicit);
      const at=Date.parse(h.at||''),views=num(h.views);
      if(!ids.has(id)||!Number.isFinite(at)||views===null||views<0)continue;
      const key=id+'|'+at,prior=out.get(key);
      if(conflicts.has(key))continue;
      if(prior&&prior.views!==views){out.delete(key);conflicts.add(key);continue;}
      if(!prior)out.set(key,{id,at:h.at,views});
    }
    const measured=new Set([...out.values()].map(r=>r.id));
    // These rows make absent readings visible to coverage calculations,
    // but never contribute numerical views or fabricated graph points.
    for(const id of ids)if(!measured.has(id))out.set(id+'|missing',{id,at:null,views:null});
    return [...out.values()];
  }
  function rtViewRow(r){
    if(r?.paid!==true||r.posted!==true)return null;
    return {posted:true,postUrl:r.sourcePostUrl||r.postUrl,
      views:r.sourceViews===true?r.sourceOriginalViews:null,
      metricAt:r.metricAt||r.xUpdated||r.metricLastVerifiedAt||r.at};
  }
  function xPublicationTime(id){
    try{return /^\d{15,20}$/.test(String(id))?Number((BigInt(id)>>22n)+1288834974657n):null;}catch{return null;}
  }
  // Compact read-only diagnostic using the very same post and period
  // calculations as the dashboard. No payment identifiers or tracking
  // credentials are included. Mandy is not added separately to Dashboard.
  function campaignViewHistory(overview){
    const byId=new Map((overview?.campaigns||[]).map(c=>[c.id,c]));
    return ['gta-qrts','gta-originals','gta-mandy','x-articles','article-rts','of-terms','guru-rts','louis-experiments'].flatMap(id=>byId.get(id)?.history||[]).concat((byId.get('guru-rts')?.rows||[]).flatMap(r=>(r.history||[]).map(h=>({...h,id:r.id}))));
  }
  function campaignViewAudit(overview,{through=londonDay(Date.now()),detail=false}={}){
    const cs=overview?.campaigns||[],byId=new Map(cs.map(c=>[c.id,c]));
    const ids=['gta-qrts','gta-originals','gta-mandy','x-articles','article-rts','of-terms','guru-rts','louis-experiments'];
    const groups={dashboard:ids,'gta-vi':ids.slice(0,3),'gta-qrts':['gta-qrts'],'gta-originals':['gta-originals'],'viral-qrts':['gta-mandy','gta-qrts'],'x-articles':['x-articles','article-rts'],'of-terms':['of-terms'],'guru-rts':['guru-rts'],'louis-experiments':['louis-experiments']};
    const snapshots=campaignViewHistory(overview);
    const ws=weekStart(through),periods=[{from:addDays(ws,-7),to:addDays(ws,-1)},{from:ws,to:through}];
    const results={};
    for(const [key,scope] of Object.entries(groups)){
      const rows=scope.flatMap(id=>{
        const rs=byId.get(id)?.rows||[];
        if(key==='viral-qrts'&&id==='gta-qrts')return rs.filter(r=>r.campaign==='GTAQ2');
        return id==='article-rts'?rs.map(rtViewRow).filter(Boolean):rs;
      });
      const labels=new Map();
      for(const r of rows)if(r.posted===true)for(const [id] of postViewEntries(r))labels.set(id,r.publisher||r.handle||'');
      const history=collectViewHistory(rows,snapshots);
      results[key]=periods.map(p=>{
        const metric=periodViewMetric(history,p.from,p.to,{born:xPublicationTime,details:true});
        const {contributions=[],...coverage}=metric;
        const daily=dailySeries(history,{born:xPublicationTime,now:utcNoon(through),days:21}).gained.filter(d=>d.week>=p.from&&d.week<=p.to);
        const reconciled=reconcileDailyViews(daily,metric,p);
        const ranked=contributions.sort((a,b)=>b.gain-a.gain).map(r=>({...r,account:labels.get(r.id)||''}));
        const measuredIds=new Set(ranked.map(r=>r.id));
        const unmeasuredPosts=[...labels].filter(([id])=>!measuredIds.has(id)&&(!xPublicationTime(id)||londonDay(xPublicationTime(id))<=p.to)).map(([id,account])=>({id,account}));
        return {...p,...coverage,dailyMeasuredViews:reconciled.dailyMeasuredViews,undatedOrAdjustment:reconciled.difference,reconciledChartViews:reconciled.reconciledViews,top:ranked.slice(0,5),...(detail?{postsMeasured:ranked,postsUnmeasured:unmeasuredPosts}:{})};
      });
    }
    return {ok:overview?.ok===true,checkedAt:overview?.checkedAt||null,sourceHealth:overview?.sourceHealth||{},stale:!!overview?.stale,measurement:'Public cumulative X counters from timestamped observations, primarily via FxTwitter; not authenticated paid impressions or exact midnight analytics.',periods,results};
  }

  const notConnected=c=>!c||c.source==='NOT_CONNECTED';
  const unavailable=c=>!c||c.unavailable===true||c.source==='UNAVAILABLE';
  const OUTCOME_REASON='Not connected: Orion creator outcomes (signups, KYC, earning creators) are not connected yet.';

  function sourceReason(c,what){
    if(!c)return what+' source is not loaded.';
    if(notConnected(c))return 'Not connected: '+(typeof c.unavailable==='string'?c.unavailable:'no campaign-specific feed is linked')+'.';
    if(unavailable(c))return (typeof c.unavailable==='string'?c.unavailable:'Source unavailable')+'.';
    return '';
  }

  // Paid row evidence is the only authority for spend. Cached totals, budgets,
  // publication state and planned commitments cannot create a payment.
  function campaignPaymentRows(c){
    if(!c)return null;
    // Boosted originals are exposure records, not Guru RT payments.
    if(c.id==='guru-rts')return Array.isArray(c.paidReposts)?c.paidReposts:null;
    return Array.isArray(c.rows)?c.rows:null;
  }
  function paidLedger(rows){
    if(!Array.isArray(rows))return null;
    const seen=new Set();let paidCount=0,unknown=0,total=0;
    for(const row of rows){
      const e=financeEntry(row);
      if(!e)continue;
      if(e.key){if(seen.has(e.key))continue;seen.add(e.key);}
      paidCount++;
      if(e.cost===null)unknown++;else total+=e.cost;
    }
    return {known:paidCount>unknown?Math.round(total*100)/100:null,unknown,paidCount};
  }
  function spendOf(c,{noSpendReason='No paid costs are recorded in this source.'}={}){
    if(notConnected(c)||unavailable(c))return M.na(sourceReason(c,'Spend'));
    const ledger=paidLedger(campaignPaymentRows(c));
    if(!ledger){
      if(c.id==='guru-rts'&&num(c.paidCount)===0)return {...M.na(noSpendReason),noSpend:true};
      return M.na('Paid placement rows are unavailable; an aggregate without payment evidence cannot establish spend.',{strictMissing:true,displayDash:true});
    }
    const {known,unknown,paidCount:paid}=ledger;
    if(known===null&&paid===0)return {...M.na(noSpendReason),noSpend:true};
    if(known===null)return M.na(paid+' paid placements have no recorded cost.',{strictMissing:true,displayDash:true});
    if(unknown>0)return M.partial(known,'Known subtotal: '+unknown+' of '+paid+' paid placements have no recorded cost.');
    return M.value(known,{paidCount:paid,reason:'Sum of verified paid placement rows only.'});
  }
  const isGtaSource=c=>['gta-qrts','gta-originals','gta-mandy','gta-instagram'].includes(c?.id);
  const isGtaRow=r=>['GTA1','GTA2','GTAQ','GTAQ2','GTAM','GTAIG'].includes(r?.campaign);
  // Shared paid-only financial ledger. Preserve verified historical reporting weeks
  // and source payment dates; a planned or committed placement is never spend.
  const isPaidPlacement=row=>row?.paid===true&&row?.sheetPaid!==false&&row?.planned!==true;
  const isLivePlacement=row=>row?.posted===true&&row.deleted!==true&&!/not_found/i.test(String(row.metricErrorCategory||''))&&!/HTTP 404/.test(String(row.metricError||''));
  const liveClickEligible=row=>isPaidPlacement(row)&&isLivePlacement(row)&&!!row.trackingUrl&&row.clickTracked!==false&&!row.sharedTracking&&!row.crossCampaignTracking&&!row.identityAmbiguous;
  // Delivery fraction is for publication counts only. A paid weekly experiment
  // package is a single fixed-price booking, not a per-reply purchase.
  function liveCostFraction(row,cutoff){
    if(!isLivePlacement(row))return 0;
    if(row.format!=='reply-package')return 1;
    const target=num(row.purchasedPosts??row.packageTarget);
    if(!Number.isSafeInteger(target)||target<=0)return 0;
    const ids=[...new Set((row.postUrls?.length?row.postUrls:[row.postUrl]).map(postId).filter(Boolean))];
    let published=num(row.publishedReplyCount);
    if(cutoff&&ids.length)published=ids.filter(id=>{const at=xPublicationTime(id);return at!==null&&londonDay(at)<=cutoff;}).length;
    else if(published===null)published=ids.length;
    return Math.max(0,Math.min(target,published||0))/target;
  }
  const isFixedWeeklyReplyDeal=row=>row?.format==='reply-package'&&row?.campaign==='LOUIS_EXPERIMENTS';
  // Full confirmed cost belongs to the booking's original reporting week even
  // if no replies have been published. No change to actual live post counts.
  function liveSpendFraction(row,cutoff){
    if(!isPaidPlacement(row))return 0;
    return isFixedWeeklyReplyDeal(row)?1:liveCostFraction(row,cutoff);
  }
  function financeEntry(row,gta=isGtaRow(row)){
    const paid=isPaidPlacement(row),cost=num(row?.cost);
    const valid=cost!==null&&cost>=0;
    if(!paid)return null;
    const date=row.paidAt||'';
    const day=validDay(date)?String(date):date?londonDay(date):'';
    const recorded=num(row.datedPaidAmount);
    const amount=valid?(recorded===null?cost:Math.max(0,Math.min(cost,recorded))):null;
    const key=row.campaign==='GTAM'&&row.trackingUrl?'GTAM|'+row.trackingUrl:
      row.sourceTab&&row.sourceRow?'sheet|'+row.sourceTab+'|'+row.sourceRow:row.code?'code|'+row.code:row.id?'id|'+row.id:null;
    const assumedBasis=row.reportingDateBasis||'First observed reporting week';
    const knownBefore=!gta&&validDay(row.reportingPaidBefore)?row.reportingPaidBefore:'';
    // Do not treat the date an old row was imported (or an unrelated original
    // RT's publication date) as a non-GTA payment. Historical date evidence remains intact.
    const evidence=gta||!['First observed reporting week','Original post publication week (RT estimate)'].includes(assumedBasis);
    const assumedDay=evidence&&validDay(row.reportingAssumedDay)&&(!knownBefore||row.reportingAssumedDay<knownBefore)&&!row.reportingUndatedHistorical?row.reportingAssumedDay:'';
    const reportingWeek=validDay(row.reportingWeekStart)?row.reportingWeekStart:'';
    const noSpendWeeks=(Array.isArray(row.reportingNoSpendWeeks)?row.reportingNoSpendWeeks:[]).filter(validDay);
    return {key,cost:valid?cost:null,paid,gta,day,amount,assumedDay,assumedBasis,knownBefore,reportingWeek,noSpendWeeks,undatedHistorical:row.reportingUndatedHistorical===true};
  }
  function financeSpend(entries,{from,to}={}){
    const seen=new Set(),scoped=!!from&&!!to;let total=0,known=0,dated=0,unknown=0,assumed=0,unallocated=0,classified=0;const assumedByBasis=new Map();
    for(const e of entries.filter(e=>e?.paid===true&&e?.planned!==true&&e?.sheetPaid!==false)){
      if(e.key){if(seen.has(e.key))continue;seen.add(e.key);}
      const excluded=d=>!!d&&(e.noSpendWeeks||[]).includes(weekStart(d));
      if(scoped&&(e.noSpendWeeks||[]).length){
        let covered=true;
        for(let d=from;d<=to;d=addDays(d,1)){if(!excluded(d)){covered=false;break;}}
        if(covered){known++;dated++;continue;}
      }
      if(e.cost===null){unknown++;continue;}
      known++;
      if(!scoped){total+=e.cost;continue;}
      // Count the full eligible cost once in the confirmed reporting week.
      // Do not change the underlying payment date or all-time amount.
      if(e.reportingWeek){
        dated++;
        if(e.reportingWeek>=from&&e.reportingWeek<=to){total+=e.cost;classified+=e.cost;}
        continue;
      }
      const confirmed=e.day?e.amount??e.cost:0,remainder=Math.max(0,e.cost-confirmed);
      if(e.day){dated++;if(e.day>=from&&e.day<=to&&!excluded(e.day))total+=confirmed;}
      if(!e.day||remainder>0){
        if(e.assumedDay){dated++;if(e.assumedDay>=from&&e.assumedDay<=to&&!excluded(e.assumedDay)){total+=remainder;assumed+=remainder;assumedByBasis.set(e.assumedBasis,(assumedByBasis.get(e.assumedBasis)||0)+remainder);}}
        else if(e.knownBefore&&from>=e.knownBefore){dated++;}
        else {unknown++;if((!e.gta||e.undatedHistorical)&&remainder>0)unallocated+=remainder;}
      }
    }
    total=Math.round(total*100)/100;
    if(scoped&&!dated&&unknown&&!unallocated)return M.na('Payment dates are not recorded for these payments. Weekly spend cannot be inferred from publication dates.',{displayDash:true});
    if(!scoped&&!known&&unknown)return M.na('No recorded costs for eligible placements.',{displayDash:true});
    const reason='Recorded payments only; unpaid bookings and allocations are excluded.'+(classified>0?' '+money(classified)+' follows the owner-confirmed source sheet reporting weeks.':'')+(assumed>0?' Includes '+money(assumed)+' assigned to an assumed reporting week using '+[...assumedByBasis].map(([basis,amount])=>basis.toLowerCase()+' ('+money(amount)+')').join(', ')+'. Actual payment dates are unconfirmed.':'');
    return unknown?M.partial(total,reason+(unallocated>0?' '+money(unallocated)+' of undated recorded costs remain in All Time only; they are not assigned to any week without evidence.':' Some costs or dates are unknown.'),{assumedSpend:assumed,unallocatedSpend:unallocated}):M.value(total,{reason,assumedSpend:assumed});
  }
  // Compatibility for older consumers: reported GTA spend now means paid spend.
  function allocatedGtaSpend(c){return spendOf(c);}
  function addSpend(parts,label){
    const all=parts.filter(Boolean),valid=all.filter(p=>!p.noSpend);
    if(!valid.length||valid.every(p=>!hasValue(p)))return (valid.length?valid:all).find(p=>p.reason)||M.na('No spend recorded.');
    const total=valid.filter(hasValue).reduce((s,p)=>s+p.value,0);
    const missing=valid.filter(p=>!hasValue(p)||p.state==='partial');
    if(missing.length)return M.partial(total,(label?label+': ':'')+'known subtotal. '+missing.map(p=>p.reason).filter(Boolean).join(' '));
    return M.value(total);
  }
  // Include originals amplified by verified published paid RTs, once per original.
  // Organic exposure is included; individual reposter impressions are not known.
  function rtOriginalRows(c){
    const groups=c?.articleRtGroups;
    if(Array.isArray(groups))return groups.filter(g=>g.paidCount>0&&g.postedCount>0&&g.postId).map(g=>({postUrl:g.postUrl,posted:true,views:g.views,metricAt:g.metricAt}));
    return (c?.rows||[]).filter(r=>r.paid===true&&r.posted===true&&r.sourceViews===true).map(r=>({...r,postUrl:r.sourcePostUrl||r.postUrl,views:r.sourceOriginalViews}));
  }
  function exposureRows(c){return c?.id==='article-rts'?rtOriginalRows(c):c?.rows||[];}
  // Post views, deduplicated by post ID across rows; coverage noted when partial.
  function viewsOf(objects,{scope='Post views'}={}){
    const list=objects.filter(Boolean);
    if(!list.length||list.every(c=>notConnected(c)||unavailable(c)))return M.na(sourceReason(list[0],scope));
    const seen=new Map();let withUrl=0,measured=0;
    // A row can carry several posts (r.postViews by post ID); each post is counted once.
    const entries=postViewEntries;
    for(const c of list)for(const r of exposureRows(c))for(const [id,v] of (r.posted===true?entries(r):[])){
      if(!id)continue;
      const prior=seen.get(id),at=Date.parse(postViewTimestamp(r,id)||'')||0;
      if(!prior){withUrl++;if(v!==null)measured++;seen.set(id,{v,at});}
      else if(v!==null&&(prior.v===null||at>prior.at)){if(prior.v===null)measured++;seen.set(id,{v,at});}
    }
    let total=0;for(const x of seen.values())if(x.v!==null)total+=x.v;
    if(!withUrl)return M.na('No published posts with an X post link yet.');
    if(!measured)return M.na('No verified X view reading yet for '+withUrl+' published posts.');
    const extra={posts:withUrl,measured};
    if(measured<withUrl)return M.partial(total,measured+' of '+withUrl+' published posts measured.',extra);
    return M.value(total,extra);
  }
  const outcome=(c,key)=>{
    const v=num(c?.[key]);
    if(v!==null&&c?.conversionSource&&c.conversionSource!=='NOT_CONNECTED')return M.value(v);
    return M.na(OUTCOME_REASON);
  };
  const costPerSignup=(spend,signups)=>reportedRatio(spend,signups,{name:'CPS',bottom:'signups'});

  /* Built-in campaign definitions: presentation names only; source IDs unchanged. */
  const CAMPAIGNS=[
    {key:'x-articles',name:'X Articles',icon:'x',color:'white',ids:['x-articles','article-rts']},
    {key:'gta-vi',name:'GTA VI',icon:'gamepad',color:'purple',ids:['gta-qrts','gta-originals','gta-instagram','gta-mandy']},
    {key:'of-terms',name:'OF Terms',icon:'layers',color:'blue',ids:['of-terms']},
    {key:'guru-promotion',name:'Guru RTs',icon:'megaphone',color:'neon-green',ids:['guru-rts']},
    {key:'louis-experiments',name:'Louis Experiments',icon:'zap',color:'neon-yellow',ids:['louis-experiments']}
  ];
  const PALETTE={
    'neon-red':{icon:'#FF1744',fill:'#FF1744',label:'Neon Red'},
    slate:{icon:'#94A3B8',fill:'#475569',label:'Slate'},blue:{icon:'#6AA8F0',fill:'#1D5FB8',label:'Blue'},
    cyan:{icon:'#4FC3D9',fill:'#0E7490',label:'Cyan'},teal:{icon:'#3CC7B0',fill:'#0F766E',label:'Teal'},
    green:{icon:'#5FC98A',fill:'#15803D',label:'Green'},amber:{icon:'#E9B44C',fill:'#B45309',label:'Amber'},
    pink:{icon:'#EE7DB8',fill:'#BE185D',label:'Pink'},violet:{icon:'#A994F0',fill:'#6D28D9',label:'Violet'},
    purple:{icon:'#C084FC',fill:'#9333EA',label:'Purple'},'neon-yellow':{icon:'#EFFF00',fill:'#EFFF00',label:'Neon Yellow'},'neon-green':{icon:'#39FF14',fill:'#39FF14',label:'Neon Green'},white:{icon:'#FFFFFF',fill:'#000000',label:'White'}
  };

  // All displayed efficiency metrics use exactly the reported inputs, not a
  // different subset of placements. Keep source coverage and missing states.
  function reportedRatio(numerator,denominator,{name='Ratio',top='spend',bottom='clicks',format=money,scale=1}={}){
    if(numerator?.state==='loading'||denominator?.state==='loading')return M.loading();
    const n=hasValue(numerator)?num(numerator.value):null,d=hasValue(denominator)?num(denominator.value):null;
    if(d===0)return M.na('No recorded '+bottom+' in this selection; '+name+' cannot be calculated.',{label:'No '+bottom});
    if(n===null||n<0)return M.na(name+' requires the recorded '+top+' for this selection. '+(numerator?.reason||''),{label:top==='spend'?'Spend unavailable':top[0].toUpperCase()+top.slice(1)+' unavailable'});
    if(d===null||d<0)return M.na(name+' requires recorded '+bottom+' for this selection. '+(denominator?.reason||''),{label:bottom[0].toUpperCase()+bottom.slice(1)+' missing'});
    const reason='Reported '+top+' '+format(n)+' ÷ '+(bottom==='spend'?money(d):full(d))+' recorded '+bottom+(scale!==1?' × '+full(scale):'')+' for the same selection. '+(numerator.reason||'')+(denominator.reason?' '+denominator.reason:'');
    const value=n/d*scale,partial=numerator.state==='partial'||denominator.state==='partial',stale=numerator.state==='stale'||denominator.state==='stale';
    const detail=reason+(partial?' Some recorded inputs may be incomplete.':'');
    if(stale)return {state:'stale',value,reason:'Uses last verified readings. '+detail};
    return partial?M.partial(value,detail):M.value(value,{reason:detail});
  }
  // CPC uses actual dated paid placement costs and the same placements' recorded
  // clicks in that period. Never distribute lifetime cost by click share.
  function matchedPeriodCost(groups,clicks){
    if(clicks?.state==='loading')return {cost:M.loading(),cpc:M.loading(),matched:0};
    if(!hasValue(clicks))return {cost:M.na('No verified period clicks.'),cpc:M.na('No verified period clicks.'),matched:0};
    const total=num(clicks.value);
    let cost=0,matched=0,known=0,partial=false;
    for(const g of groups){
      const n=num(g.periodClicks);
      if(n===null||n<0||!hasValue(g.cost)||g.cost.value<=0)continue;
      cost+=g.cost.value;matched+=n;known++;
      partial||=g.cost.state==='partial'||g.cost.state==='stale'||g.partial===true;
    }
    if(!known||matched>total){
      const reason='No verified paid placement costs dated to this period with matched click readings. Older or unpaid placements may still generate clicks.';
      return {cost:M.na(reason,{label:'No paid match'}),cpc:M.na(reason,{label:total===0?'No clicks':'No paid match'}),matched:0};
    }
    const amount=Math.round(cost*100)/100;
    const reason='Recorded paid placement costs assigned to the selected period, matched to the same published placements’ recorded period clicks. No lifetime cost is split by click share. Covers '+full(matched)+' of '+full(total)+' recorded clicks.';
    const opts={matchedClicks:matched,totalClicks:total};
    const m=partial||matched!==total?M.partial(amount,reason,opts):M.value(amount,{reason,...opts});
    const cpc=matched===0?M.na('No recorded clicks from these paid placements during the selected period.',{label:'No paid clicks'}):partial||matched!==total?M.partial(amount/matched,reason,opts):M.value(amount/matched,{reason,...opts});
    return {cost:m,cpc,matched,complete:matched===total&&!partial};
  }
  const reportedCpc=(spend,clicks)=>reportedRatio(spend,clicks,{name:'CPC'});
  const reportedCpm=(spend,views)=>reportedRatio(spend,views,{name:'CPM',bottom:'views',scale:1000});
  const reportedCostPerRt=(spend,rts)=>reportedRatio(spend,rts,{name:'Cost/RT',bottom:'RTs'});
  const reportedClicksPerDollar=(clicks,spend)=>reportedRatio(clicks,spend,{name:'Clicks per $',top:'clicks',bottom:'spend',format:full});
  const reportedClicksPerPost=(clicks,posts)=>reportedRatio(clicks,posts,{name:'Clicks per post',top:'clicks',bottom:'posts',format:full});

  /* Cost per click and cost per 1,000 views from matched rows only. A placement counts when it
     is paid with a recorded cost, published, and has its own verified reading. Untracked or
     shared readings are left out of both sides of the division, never treated as zero. */
  function matchedRows(objects){
    const rows=objects.filter(c=>c&&!unavailable(c)&&!notConnected(c)).flatMap(c=>c.rows||[]);
    const links=new Map(),posts=new Map();
    for(const r of rows){if(!isLivePlacement(r))continue;
      if(r.trackingUrl)links.set(r.trackingUrl,(links.get(r.trackingUrl)||0)+1);
      const id=postId(r.postUrl);if(id)posts.set(id,(posts.get(id)||0)+1);}
    const paid=r=>isPaidPlacement(r)&&num(r.cost)!==null&&num(r.cost)>=0&&isLivePlacement(r);
    const clickRow=r=>paid(r)&&liveClickEligible(r)&&links.get(r.trackingUrl)===1&&num(r.clicks)!==null&&num(r.clicks)>=0&&liveCostFraction(r)>0;
    // CPM only when every post on the payment has a reading, so views are never understated.
    const viewRow=r=>paid(r)&&!!postId(r.postUrl)&&num(r.views??r.xViews)!==null&&!(r.postViews&&Object.values(r.postViews).some(v=>num(v)===null));
    return {rows,clickRow,viewRow,sharedPost:r=>posts.get(postId(r.postUrl))>1};
  }
  function efficiency(objects){
    const {rows,clickRow,viewRow}=matchedRows(objects);
    const cr=rows.filter(clickRow),spendC=cr.reduce((n,r)=>n+num(r.cost)*liveSpendFraction(r),0),clicks=cr.reduce((n,r)=>n+num(r.clicks),0);
    const cpc=!cr.length?M.na('No placements have both a recorded cost and tracked clicks.'):clicks>0?
      M.value(spendC/clicks,{reason:'Matched spend '+money(spendC)+' ÷ '+full(clicks)+' tracked clicks, from '+full(cr.length)+' published placements that have both.'}):M.na('Matched placements have no clicks yet.');
    const byPost=new Map();
    for(const r of rows.filter(viewRow)){const id=postId(r.postUrl),g=byPost.get(id)||{cost:0,views:num(r.views??r.xViews)};g.cost+=num(r.cost);byPost.set(id,g);}
    const spendV=[...byPost.values()].reduce((n,g)=>n+g.cost,0),views=[...byPost.values()].reduce((n,g)=>n+g.views,0);
    const cpm=!byPost.size?M.na('No placements have both a recorded cost and verified views.'):views>0?
      M.value(spendV/views*1000,{reason:'Matched spend '+money(spendV)+' ÷ '+full(views)+' views × 1,000, from '+full(byPost.size)+' published posts that have both. Each post is counted once.'}):M.na('Matched posts have no views yet.');
    return {cpc,cpm};
  }
  /* Per-placement CPC and CPM for a table of rows (same matching rules). */
  function placementEfficiency(rows){
    const {clickRow,viewRow,sharedPost}=matchedRows([{rows}]),out=new Map();
    for(const r of rows){
      const c=num(r.clicks),v=num(r.views??r.xViews);
      out.set(r,{
        cpc:clickRow(r)&&c>0?M.value(num(r.cost)*liveSpendFraction(r)/c):M.na('Needs a recorded cost and tracked clicks on this placement.'),
        cpm:viewRow(r)&&!sharedPost(r)&&v>0?M.value(num(r.cost)/v*1000):M.na('Needs a recorded cost and verified views on its own post.')
      });
    }
    return out;
  }
  /* Budget view for a campaign: spend, committed (agreed, not yet paid) and what is left. */
  function budgetOf(spend,committed,budget){
    const amount=num(budget?.amount);
    if(amount===null)return null;
    const left=hasValue(spend)&&spend.state!=='partial'?amount-spend.value-(num(committed)||0):null;
    return {budget:M.value(amount),spend,planned:null,committed:num(committed)===null?M.na('No committed placements recorded.'):M.value(num(committed)),
      remaining:left===null?M.na('Needs the full spend figure.'):spend.state==='partial'?M.partial(left,'Spend is a known subtotal.'):M.value(left)};
  }

  /* One campaign's comparable summary, from campaign-overview objects. */
  function campaignSummary(overview,key,extras={}){
    const find=id=>overview?.campaigns?.find(c=>c.id===id)||null;
    const out={key,objects:{}};
    for(const id of CAMPAIGNS.find(c=>c.key===key)?.ids||[])out.objects[id]=find(id);
    const o=out.objects;
    if(key==='x-articles'){
      out.spend=addSpend([spendOf(o['x-articles']),spendOf(o['article-rts'],{noSpendReason:'No paid RTs are recorded.'})],'Articles and paid RTs');
      if(hasValue(out.spend))out.spend.parts={articles:spendOf(o['x-articles']),reposts:spendOf(o['article-rts'])};
      out.views=viewsOf([o['x-articles'],o['article-rts']]);
      if(hasValue(out.views))out.views.reason=(out.views.reason?out.views.reason+' ':'')+'Unique original article views, including originals amplified by published paid RTs. Includes organic exposure; not incremental paid impressions.';
      const c=o['x-articles'];
      const tracked=num(c?.trackedClicks);
      out.clicks=unavailable(c)?M.na(sourceReason(c,'Clicks')):tracked===null?M.na('Click storage is temporarily unavailable.'):
        M.value(tracked,{provider:'Site redirect clicks (/r/ and /s/ links)'});
      out.published=unavailable(c)?null:num(c?.published);
      out.paidCount=(num(c?.paidCount)||0)+(num(o['article-rts']?.paidCount)||0);
      // Paid reposts carry the original post's views and no clicks, so they are not matched.
      Object.assign(out,efficiency([c]));
    }else if(key==='gta-vi'){
      // The legacy non-X source contributes to financial totals, not traffic or publication metrics.
      const parts=[o['gta-qrts'],o['gta-originals'],o['gta-mandy']].filter((c,i)=>c||i<2);
      const financeParts=[...parts,...(o['gta-instagram']?[o['gta-instagram']]:[])];
      out.paidSpend=addSpend(financeParts.map(c=>spendOf(c)),'Recorded payments');
      out.spend=out.paidSpend;
      out.allocatedSpend=out.paidSpend; // Legacy field, no unpaid allocations.
      out.views=viewsOf([o['gta-qrts'],o['gta-originals'],o['gta-mandy']]);
      const pp=parts.map(c=>num(c?.postPublicationClicks)).filter(v=>v!==null);
      const all=parts.map(c=>num(c?.allTimeHumanClicks)).filter(v=>v!==null);
      const gr=extras.gtaReport;
      const stale=!!(gr&&(gr.shortIo?.stale||gr.originals?.shortIo?.stale||gr.mandy?.shortIo?.stale));
      if(!pp.length)out.clicks=M.na(unavailable(o['gta-qrts'])?sourceReason(o['gta-qrts'],'Clicks'):'No Short.io reading yet.');
      else{
        const post=pp.reduce((a,b)=>a+b,0),allTime=all.reduce((a,b)=>a+b,0);
        const reason='Short.io human clicks. '+full(post)+' since each post was published; '+full(allTime)+' all-time on the same links. Shared links are not individually attributed.';
        const extra={provider:'Short.io human clicks',allTime,postPublication:post,
          lastVerified:gr?.shortIo?.lastSuccessfulAt||null};
        out.clicks=stale?{state:'stale',value:post,reason:reason+' Short.io refresh is overdue; showing the last verified reading'+(gr?.shortIo?.lastSuccessfulAt?' from '+stamp(gr.shortIo.lastSuccessfulAt):'')+'.',...extra}:M.value(post,{...extra,reason});
      }
      out.published=parts.every(unavailable)?null:parts.reduce((n,c)=>n+(num(c?.published)||0),0);
      out.paidCount=parts.reduce((n,c)=>n+(num(c?.paidCount)||0),0);
      out.committed=financeParts.every(unavailable)?null:Math.round(financeParts.reduce((n,c)=>n+(num(c?.committedUnpaidKnown)||0),0)*100)/100;
      // Unpaid plans and commitments are retained as separate source metadata only.
      out.planned=Math.round(financeParts.reduce((n,c)=>n+(num(c?.plannedSpendKnown)||0),0)*100)/100;

      out.budget=budgetOf(out.paidSpend,0,o['gta-qrts']?.budget);
      if(out.budget)out.budget.committed=M.value(out.committed||0);
      Object.assign(out,efficiency(parts));
    }else if(key==='louis-experiments'){
      const c=o['louis-experiments'];
      out.spend=spendOf(c);out.views=viewsOf([c]);
      const clicks=num(c?.postPublicationClicks);
      out.clicks=unavailable(c)||clicks===null?M.na('No verified post-publication Short.io clicks for Louis Experiments.',{strictMissing:true,displayDash:true}):M.value(clicks,{provider:'Short.io human clicks',reason:'Each distinct experiment link is counted once from its first recorded publication.'});
      out.published=unavailable(c)?null:num(c?.published);out.paidCount=num(c?.paidCount)||0;
      Object.assign(out,efficiency([c]));
    }else if(key==='of-terms'){
      const c=o['of-terms'];
      out.spend=spendOf(c);out.views=viewsOf([c]);
      const t=num(c?.trackedClicks);
      out.clicks=unavailable(c)?M.na(sourceReason(c,'Clicks')):t===null?M.na('No OF click events recorded yet.'):
        M.value(t,{provider:'OF link events (/of/ links)',reason:'Events recorded by the /of/ tracking links. A different definition from Short.io human clicks; never combined.'});
      out.published=unavailable(c)?null:num(c?.published);out.paidCount=num(c?.paidCount)||0;
      Object.assign(out,efficiency([c]));
    }else if(key==='guru-promotion'){
      const c=o['guru-rts'];
      // Spend = paid RTs of the Guru accounts' posts (Article RTs tab). X boost spend is separate.
      out.spend=spendOf(c,{noSpendReason:'No paid RTs are recorded for these posts.'});
      if(hasValue(out.spend))out.spend.reason=full(num(c.paidCount))+' paid RTs of the promoted posts.';
      out.views=viewsOf([c]);if(out.views)out.views.scope='original';
      out.clicks=unavailable(c)?M.na(sourceReason(c,'Clicks')):M.notTracked('Promoted original posts have no tracked link.');
      out.published=unavailable(c)?null:num(c?.published);out.paidCount=num(c?.paidCount)||0;
      Object.assign(out,efficiency([c]));
    }else{
      const c=Object.values(o)[0];
      const reason='Not connected: no spend or placement source is linked for this campaign yet.';
      out.spend=M.na(reason);out.views=M.na(reason);out.clicks=M.na('Not connected: no click source is linked for this campaign yet.');
      out.published=null;out.paidCount=null;out.notConnected=notConnected(c);
      out.cpc=M.na(reason);out.cpm=M.na(reason);
    }
    // CPC is computed from matched live placements, not headline paid spend.
    out.cpm=reportedCpm(out.spend,out.views);
    const lead=Object.values(o).find(Boolean);
    out.signups=outcome(lead,'signups');out.kyc=outcome(lead,'kyc');out.earning=outcome(lead,'earningCreators');
    out.cps=costPerSignup(out.spend,out.signups);
    out.verifiedAt=Object.values(o).map(c=>c?.sourceVerifiedAt).filter(Boolean).sort().at(-1)||null;
    out.warnings=Object.values(o).flatMap(c=>[c?.dataWarning,c?.trackingWarning,c?.sourceStale?'Source is showing its last verified data.':null]).filter(Boolean);
    return out;
  }

  /* Home totals. Spend is summed only when every paid row is proven unique across
     campaigns (sheet tab + row, or tracker code). Post views only cover paid
     placement posts, deduplicated by post ID. Clicks are never combined. */
  function homeTotals(overview,summaries){
    const rowKey=r=>r.sourceTab&&r.sourceRow?('sheet|'+r.sourceTab+'|'+r.sourceRow):r.code?('code|'+r.code):r.id?('id|'+r.id):null;
    const keys=new Map();let duplicates=0,keyless=0;
    for(const s of summaries)for(const c of Object.values(s.objects)){
      if(!c)continue;
      for(const r of campaignPaymentRows(c)||[]){
        if(!financeEntry(r,isGtaSource(c)))continue;
        const k=rowKey(r);if(!k){keyless++;continue;}
        if(keys.has(k)&&keys.get(k)!==c.id)duplicates++;keys.set(k,c.id);
      }
    }
    let spend;
    const parts=summaries.map(s=>s.spend);
    if(duplicates||keyless)spend=M.na('Spend rows could not be proven unique across campaigns ('+(duplicates+keyless)+' ambiguous), so no total is shown.');
    else{
      const known=parts.filter(hasValue).reduce((a,p)=>a+p.value,0);
      const gaps=summaries.filter(s=>!hasValue(s.spend)||s.spend.state==='partial').map(s=>CAMPAIGNS.find(c=>c.key===s.key)?.name);
      spend=gaps.length?M.partial(known,'Known subtotal of recorded payments. Not included or incomplete: '+gaps.join(', ')+'.',{chip:'Known subtotal'}):M.value(known,{reason:'Recorded payments only, counted once.',chip:'Campaign costs'});
    }
    const placementObjects=['x-articles','article-rts','gta-qrts','gta-originals','gta-mandy','of-terms','guru-rts','louis-experiments'].map(id=>overview?.campaigns?.find(c=>c.id===id)).filter(Boolean);
    const views=viewsOf(placementObjects);
    if(hasValue(views)){
      views.chip='Promoted post exposure';
      views.reason=(views.reason?views.reason+' ':'')+'Deduplicated by post ID across X Articles (including paid RT originals), GTA VI, OF Terms and Guru promoted originals. Includes organic exposure; excludes the external viral originals behind purchased QRTs. This is exposure, not unique reach or paid-only impressions.';
    }
    const clicks=M.na('Click providers differ (site redirects, Short.io human clicks and OF events), so they are not added together. See each campaign.');
    return {spend,views,clicks};
  }

  /* Sorting: explicit, stable, unavailable values always last. */
  function sortRows(rows,get,dir=1){
    return rows.map((row,i)=>({row,i,v:get(row)})).sort((a,b)=>{
      const am=a.v===null||a.v===undefined||a.v==='',bm=b.v===null||b.v===undefined||b.v==='';
      if(am!==bm)return am?1:-1;if(am)return a.i-b.i;
      const c=typeof a.v==='number'&&typeof b.v==='number'?a.v-b.v:String(a.v).localeCompare(String(b.v),'en-GB',{numeric:true,sensitivity:'base'});
      return c*dir||a.i-b.i;
    }).map(x=>x.row);
  }
  const escapeHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function safeUrl(value){try{const u=new URL(String(value||''));return u.protocol==='https:'?u.href:'';}catch{return '';}}

  root.FanvueCore=Object.freeze({TZ,num,full,compact,money,moneyShort,rate,signed,londonDay,addDays,weekStart,validDay,dailySeries,periodViewMetric,reconcileDailyViews,originalEngagementMetrics,weekLabel,dayShort,dayLong,stamp,
    eventSeries,dailyEventSeries,snapshotSeries,memberWeeks,recentWeeks,memberReadings,M,hasValue,postId,postViewEntries,postViewTimestamp,collectViewHistory,rtViewRow,xPublicationTime,campaignViewHistory,campaignViewAudit,campaignPaymentRows,paidLedger,spendOf,allocatedGtaSpend,isGtaRow,isGtaSource,isPaidPlacement,isLivePlacement,liveClickEligible,liveCostFraction,isFixedWeeklyReplyDeal,liveSpendFraction,financeEntry,financeSpend,addSpend,viewsOf,rtOriginalRows,exposureRows,campaignSummary,homeTotals,matchedPeriodCost,reportedCpc,reportedCpm,reportedCostPerRt,reportedClicksPerDollar,reportedClicksPerPost,efficiency,placementEfficiency,budgetOf,
    CAMPAIGNS,PALETTE,OUTCOME_REASON,sortRows,escapeHtml,safeUrl,notConnected,unavailable});
})(typeof globalThis!=='undefined'?globalThis:window);
