/* Generic private Instagram campaign page. Configuration is delivered by the server
   only after authorised access; nothing is saved to browser persistent storage. */
(function(){
 'use strict';
 const A=window.FanvueApp,C=window.FanvueCore,U=window.FanvueUI,I=window.FanvueInstagramCore,M=C.M,esc=C.escapeHtml;
 if(!A||!I)return;
 const slug='instagram-report',key='added:'+slug;
 let data=null,identity=null,revision='',busy=null,allowed=false,attempt=0,forceQueued=false;
 const state=()=>A.state(key);
 const isRoute=s=>s===slug;
 const current=()=>A.parseHash().kind==='added'&&isRoute(A.parseHash().key);
 const value=(n,format='count')=>U.value(n===null||n===undefined?M.na('Not recorded'):M.value(n),format);
 const metric=(label,icon,n,format='count')=>({label,icon,metric:n===null||n===undefined?M.na('Not recorded'):M.value(n),format});
 const gbp=n=>U.formatValue(n,'gbp');
 const clear=()=>{data=null;identity=null;revision='';allowed=false;};
 async function reload(force=false){
   if(busy){if(force)forceQueued=true;return busy;}
   if(!window.XTrackerApp?.readInstagramReport)return false;
   if(!force&&Date.now()-attempt<8000)return !!data;
   attempt=Date.now();
   busy=(async()=>{
    const signature=()=>revision+'|'+allowed+'|'+(identity?.title||'');
    const before=signature();
    try{
      // Do not make the sidebar wait for workbook download or refresh.
      const meta=await window.XTrackerApp.readInstagramReport({meta:true});
      if(meta.status===404||meta.status===401){clear();return false;}
      if(!meta.ok)return false;
      const descriptor=await meta.json();
      if(!descriptor.ok||!descriptor.identity?.title)return false;
      identity=descriptor.identity;
      if(before!==signature())A.rerender();
      const res=await window.XTrackerApp.readInstagramReport({revision,force});
      if(res.status===404||res.status===401){clear();return false;}
      if(!res.ok)return false;
      const result=await res.json();if(!result.ok)return false;
      if(result.data?.ok&&Array.isArray(result.data.rows)){data=result.data;allowed=true;}
      if(data)revision=result.revision||revision;
      return !!data;
    }catch{return false;}
    finally{busy=null;if(before!==signature()||(force&&current()))A.rerender();if(forceQueued){forceQueued=false;void reload(true);}}
   })();
   if(force&&current())A.rerender();
   return busy;
 }
 // A real navigable sidebar row exists even for locked visitors. Identity and
 // operational data remain protected until the server validates access.
 const entry=()=>({slug,name:identity?.title||data?.title||'Instagram Campaign',adjacent:identity?.adjacent||data?.adjacent||'',icon:'instagram',color:'neon-red'});
 function period(){
  const s=state(),today=I.day(data.checkedAt),p=s.igPeriod||'all-time',ws=I.week(today);
  if(p==='this-week')return {from:ws,to:today};
  if(p==='last-week')return {from:I.add(ws,-7),to:I.add(ws,-1)};
  if(p==='custom'&&I.validDay(s.igFrom)&&I.validDay(s.igTo)&&s.igFrom<=s.igTo&&s.igTo<=today&&s.igFrom>=I.add(today,-365))return {from:s.igFrom,to:s.igTo};
  return null;
 }
 function controls(){
  const s=state(),today=I.day(data.checkedAt),active=s.igPeriod||'all-time';
  return '<nav class="fv-segments fv-kpi-periods" aria-label="Instagram reporting period">'+[['all-time','All Time'],['this-week','This Week'],['last-week','Last Week'],['custom','Custom']].map(([k,n])=>'<button type="button" data-ig-period="'+k+'" aria-pressed="'+(active===k)+'">'+n+'</button>').join('')+'</nav>'+
  (active==='custom'?'<form class="fv-ig-dates" data-ig-dates><label>From <input required type="date" name="from" min="'+I.add(today,-365)+'" max="'+today+'" value="'+esc(s.igFrom||I.week(today))+'"></label><label>To <input required type="date" name="to" min="'+I.add(today,-365)+'" max="'+today+'" value="'+esc(s.igTo||today)+'"></label><button class="fv-control" type="submit">Apply</button></form>':'');
 }
 function publisherDetails(r){
   return U.detailGrid([
    ['Instagram',U.extLink(r.profile,'Open profile')],['Source',U.extLink(r.sourceUrl,'Open sheet row '+r.sourceRow)],
    ['Tracking link',U.extLink(r.trackingUrl,'Open tracking link')],['Published post',U.extLink(r.postUrl,'View post')],
    ['Public USD rate',r.publicRate?esc(r.publicRate):'0'],['Quoted USD',r.quotedUsd===null?'$0.00':esc(C.money(r.quotedUsd))],
    ['Actual Paid GBP',value(I.paid(r)?r.actualGbp:null,'gbp')],['Payment',esc(r.historicalPrepaid?'Historical prepaid':r.paid?'Paid':'Pending')],
    ['Paid date',r.paidDate?esc(C.dayLong(r.paidDate)):'0'],['Posted date',r.postedDate?esc(C.dayLong(r.postedDate)):'0'],
    ['Keep live until',r.keepUntil?esc(C.dayLong(r.keepUntil)):'0'],['Creative',esc(r.creative||'Unassigned')],
    ['Views',value(r.views)],['Clicks',value(r.clicks)],['Conversions',value(r.conversions)],['KYC',value(r.kyc)]
   ]);
 }
 function publisherTable(report,p){
   const s=state(),rows=report.rows.filter(r=>s.igFilter==='paid'?r.paidInPeriod:s.igFilter==='posted'?r.postedInPeriod:s.igFilter==='outreach'?r.outreachDone:s.igFilter==='unconfirmed'?r.status==='Contact unconfirmed':s.igFilter==='selected'?r.status==='Selected':s.igFilter==='agreed'?r.status==='Agreed':true);
   const filters='<label class="fv-select"><span class="fv-sr">Publisher status</span><select data-ig-filter>'+[['all','All publishers'],['outreach','Outreach processed'],['unconfirmed','Contact unconfirmed'],['selected','Selected'],['agreed','Agreed'],['paid','Paid'],['posted','Posted']].map(([k,l])=>'<option value="'+k+'"'+((s.igFilter||'all')===k?' selected':'')+'>'+l+'</option>').join('')+'</select>'+U.icon('select',14)+'</label>';
   return U.tablePanel({id:'instagram-publishers',title:'Publishers',icon:'instagram',rows,rowKey:r=>r.id,rowLabel:r=>r.account,search:true,searchText:r=>[r.account,r.type,r.status,r.creative].join(' '),filters,hideEmpty:false,reserveEmpty:true,cls:'is-list is-instagram-publishers',minWidth:790,expand:publisherDetails,columns:[
    {key:'account',label:'Account',type:'name',html:r=>'<span class="fv-name">'+U.accountMark(r.account)+'<a class="fv-ext" href="'+esc(r.profile)+'" target="_blank" rel="noopener noreferrer">'+esc(r.account)+'</a></span>',sort:r=>r.account},
    {key:'followers',label:'Followers',get:r=>r.followers===null?M.na('Not recorded'):M.value(r.followers)},
    {key:'status',label:'Outreach',type:'status',html:r=>U.status(r.status||'Unconfirmed'),sort:r=>r.status},
    {key:'creative',label:'Creative',type:'text',html:r=>esc(r.creative||'0')},
    {key:'paid',label:'Paid Spend',format:'gbp',get:r=>M.value(I.paid(r)&&r.paidInPeriod?r.actualGbp||0:0)},
    {key:'posted',label:'Posted',type:'status',html:r=>U.status(r.postedInPeriod?'Yes':'No',r.postedInPeriod?'good':''),sort:r=>Number(r.postedInPeriod)},
    {key:'views',label:'Views',get:r=>r.views===null?M.na('Not recorded'):M.value(r.views)},
    {key:'clicks',label:'Clicks',get:r=>r.clicks===null?M.na('Not recorded'):M.value(r.clicks)},
    {key:'post',label:'Post',type:'link',html:r=>r.postUrl?U.extLink(r.postUrl,'View post',{iconOnly:true}):'0'}
   ]},A.tableState(key,'instagram-publishers'));
 }
 function creativeTable(report){
   const rows=report.creative.map(r=>({...r,...data.plan.creatives.find(c=>c.id===r.id)}));
   return U.tablePanel({id:'instagram-creatives',title:'Creative Performance',icon:'image',rows,rowKey:r=>r.id,rowLabel:r=>r.id,hideEmpty:false,cls:'is-list is-instagram-creatives',minWidth:620,expand:r=>U.detailGrid([['Creative',esc(r.label||r.id)],['Planned allocation',r.percent===null?'0':esc(r.percent+'%')]]),columns:[
    {key:'id',label:'Creative',type:'name',html:r=>'<span class="fv-name"><span class="fv-ig-creative '+r.id.toLowerCase()+'"></span><span>'+r.id+'</span></span>'},
    {key:'planned',label:'Target Posts',get:r=>r.planned===null?M.na('Not recorded'):M.value(r.planned)},
    {key:'posts',label:'Posted',type:'count'},
    {key:'paidSpend',label:'Paid Spend',format:'gbp',get:r=>M.value(r.paidSpend)},
    ...['views','clicks','conversions','kyc'].map(k=>({key:k,label:k==='kyc'?'KYC':k[0].toUpperCase()+k.slice(1),get:r=>r[k]===null?M.na('Not recorded'):M.value(r[k])})),
    {key:'cpc',label:'CPC',format:'gbp',get:r=>r.cpc===null?M.na('Not recorded'):M.value(r.cpc)}
   ]},A.tableState(key,'instagram-creatives'));
 }
 function chart(p){
   const today=I.day(data.checkedAt),range=p||{from:I.week(today),to:today},daily=I.daily(data.history,range.from,range.to);
   const days=(Date.parse(range.to)-Date.parse(range.from))/86400000+1,step=days>31?7:1,measures=[];
   for(const [name,label,format] of [['posts','Posts','count'],['paid','Paid Spend','gbp'],['views','Views','count'],['clicks','Clicks','count'],['conversions','Conversions','count'],['kyc','KYC','count']]){
    const points=[];for(let from=range.from;from<=range.to;from=I.add(from,step)){
      const to=I.add(from,step-1)>range.to?range.to:I.add(from,step-1),rows=data.rows;
      const n=name==='posts'?rows.filter(r=>I.live(r,to)&&I.inside(r.postedDate,{from,to})).length:name==='paid'?I.report(data,{from,to}).paidSpend:I.sum(daily.filter(d=>d.day>=from&&d.day<=to).flatMap(d=>d.events),name);
      points.push({week:from,label:C.dayShort(from),range:C.dayShort(from)+(step>1?' – '+C.dayShort(to):''),value:n??0});
    }
    measures.push({key:name,label,title:label+' by '+(step===1?'Day':'Week'),format,series:points,unit:label});
   }
   return U.chartPanel({id:'instagram-performance-chart',measures,headerNote:{text:p?'Selected Period':'This Week'}},(state().charts['instagram-performance-chart']||={}));
 }
 function page(){
  if(!allowed||!data)return {title:identity?.title||'Instagram Campaign',themeColor:'neon-red',instagramIcon:true,navKey:'campaign/'+slug,refreshLabel:identity?'Refresh':'',body:'<section class="fv-panel fv-notfound"><h2>'+ (identity?'Campaign data':'Campaign access')+'</h2>'+ (identity?'<button type="button" class="fv-control is-primary" data-ig-retry>'+ (busy?'Loading…':'Refresh data')+'</button>':'<button type="button" class="fv-control is-primary" data-ig-unlock>Unlock access</button>')+'</section>'};
  const p=period(),r=I.report(data,p),n=r.counts;
  const finance=U.strip([metric('Budget','wallet',r.budget,'gbp'),metric('Total Paid Spend','wallet',r.allPaid,'gbp'),metric('Remaining Budget','wallet',r.remaining,'gbp'),metric('Target Posts','target',data.plan.target)],{cls:'fv-ig-budget',ariaLabel:'Campaign budget'});
  const periodMetrics=U.strip([metric(state().igPeriod==='this-week'?'Live Spend':'Paid Spend','wallet',state().igPeriod==='this-week'?r.liveSpend:r.paidSpend,'gbp'),metric('Paid','check',n.paid),metric('Posted','instagram',n.posted),metric('Views','eye',r.views),metric('Clicks','cursor',r.clicks)],{ariaLabel:'Key metrics'});
  const outreach='<div class="fv-ig-section-head">'+U.panelHead('Outreach · All Time','users')+'</div>'+U.strip([metric('Publishers','users',n.publishers),metric('Outreach','check',n.outreach),metric('Unconfirmed','users',n.unconfirmed),metric('Selected','target',n.selected),metric('Agreed','check',n.agreed)],{ariaLabel:'All-time outreach'});
  const outcomes=U.strip([metric('Followers','users',n.followers),metric('Conversions','user',r.conversions),metric('KYC','shield',r.kyc),metric('Paid Posts','instagram',n.paidPosted)],{ariaLabel:'Conversions and reach'});
  return {title:data.title,themeColor:'neon-red',instagramIcon:true,navKey:'campaign/'+slug,refreshLabel:busy?'Refreshing':'Refresh',updated:data.checkedAt,stale:false,body:finance+'<div class="fv-ig-plan">'+esc('Launch: '+C.dayLong(data.plan.launchDate)+' · Minimum live: '+data.plan.duration+' days')+'</div>'+controls()+periodMetrics+chart(p)+outreach+outcomes+creativeTable(r)+publisherTable(r,p)};
 }
 document.addEventListener('click',async e=>{
   const t=e.target.closest('[data-ig-period],[data-ig-unlock],[data-ig-retry]');
   if(!t)return;
   if(t.hasAttribute('data-ig-retry')){await reload(true);return;}
   if(t.hasAttribute('data-ig-unlock')){if(await window.XTrackerApp?.requestUnlock?.())await reload(true);return;}
   const s=state();s.igPeriod=t.dataset.igPeriod;const today=data?I.day(data.checkedAt):I.day(Date.now());if(s.igPeriod==='custom'&&!s.igFrom){s.igFrom=I.week(today);s.igTo=today;}A.rerender();
 });
 document.addEventListener('submit',e=>{
   if(!e.target.matches('[data-ig-dates]'))return;e.preventDefault();
   const d=new FormData(e.target),from=String(d.get('from')),to=String(d.get('to')),today=I.day(data.checkedAt);
   if(!I.validDay(from)||!I.validDay(to)||from>to||to>today||from<I.add(today,-365))return;
   Object.assign(state(),{igPeriod:'custom',igFrom:from,igTo:to});A.rerender();
 });
 document.addEventListener('change',e=>{if(e.target.matches('[data-ig-filter]')){state().igFilter=e.target.value;A.rerender();}});
 window.addEventListener('xtracker:unlocked',()=>{attempt=0;void reload();});
 window.addEventListener('pageshow',()=>{attempt=0;void reload();});
 window.addEventListener('focus',()=>{void reload();});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){attempt=0;void reload();}});
 window.FanvueInstagram=Object.freeze({isRoute,entry,page,reload});
 // Render the navigation immediately, without relying on a successful API read.
 A.rerender();
 setInterval(()=>{if(!document.hidden&&(allowed||identity||current()||window.XTrackerApp?.isUnlocked?.()))void reload();},12000);
 void reload();
})();
