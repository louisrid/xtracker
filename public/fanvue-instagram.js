/* Native Instagram campaign reporting. Report data is delivered by the shared server feed. */
(function(){
 'use strict';
 const A=window.FanvueApp,C=window.FanvueCore,U=window.FanvueUI,I=window.FanvueInstagramCore,M=C.M,esc=C.escapeHtml;
 if(!A||!I)return;
 const slug='instagram-report',key='added:'+slug,title='Skai Jackson IG',adjacent='Skai Jackson X';
 let data=null,revision='',busy=null,attempt=0,forceQueued=false;
 const state=()=>A.state(key);
 const isRoute=s=>s===slug;
 const current=()=>A.parseHash().kind==='added'&&isRoute(A.parseHash().key);
 const value=(n,format='count')=>U.value(n===null||n===undefined?M.na('Not recorded'):M.value(n),format);
 const metric=(label,icon,n,format='count')=>({label,icon,metric:n===null||n===undefined?M.na('Not recorded'):M.value(n),format});
 const gbp=n=>U.formatValue(n,'gbp');
 const clear=()=>{data=null;revision='';};
 async function reload(force=false){
   if(busy){if(force)forceQueued=true;return busy;}
   if(!force&&Date.now()-attempt<8000)return !!data;
   attempt=Date.now();
   busy=(async()=>{
    const before=revision;
    try{
      const read=window.XTrackerApp?.readInstagramReport;
      const res=read?await read({revision,force}):await fetch('/.netlify/functions/instagram-report?'+new URLSearchParams({revision,...(force?{refresh:'1'}:{})}),{cache:'no-store',signal:AbortSignal.timeout(28000)});
      if(res.status===404||res.status===401){clear();return false;}
      if(!res.ok)return false;
      const result=await res.json();if(!result.ok)return false;
      if(result.data?.ok&&Array.isArray(result.data.rows)){data=result.data;revision=result.revision||revision;}
      return !!data;
    }catch{return false;}
    finally{busy=null;if(before!==revision||(current()&&(force||!data)))A.rerender();if(forceQueued){forceQueued=false;void reload(true);}}
   })();
   if(force&&current())A.rerender();
   return busy;
 }
 const entry=()=>({slug,name:title,adjacent,icon:'instagram',color:'neon-red'});
 function period(){
  const s=state(),today=I.day(data?.checkedAt||Date.now()),p=s.igPeriod||'all-time',ws=I.week(today);
  if(p==='this-week')return {from:ws,to:today};
  if(p==='last-week')return {from:I.add(ws,-7),to:I.add(ws,-1)};
  if(p==='custom'&&I.validDay(s.igFrom)&&I.validDay(s.igTo)&&s.igFrom<=s.igTo&&s.igTo<=today&&s.igFrom>=I.add(today,-365))return {from:s.igFrom,to:s.igTo};
  return null;
 }
 function controls(){
  const s=state(),today=I.day(data?.checkedAt||Date.now()),active=s.igPeriod||'all-time';
  return '<nav class="fv-segments fv-kpi-periods" aria-label="Instagram reporting period">'+[['all-time','All Time'],['this-week','This Week'],['last-week','Last Week'],['custom','Custom']].map(([k,n])=>'<button type="button" data-ig-period="'+k+'" aria-pressed="'+(active===k)+'"'+(active===k?' aria-current="page"':'')+'>'+n+'</button>').join('')+'</nav>'+
  (active==='custom'?'<form class="fv-ig-dates" data-ig-dates><label>From <input required type="date" name="from" min="'+I.add(today,-365)+'" max="'+today+'" value="'+esc(s.igFrom||I.week(today))+'"></label><label>To <input required type="date" name="to" min="'+I.add(today,-365)+'" max="'+today+'" value="'+esc(s.igTo||today)+'"></label><button class="fv-control" type="submit">Apply</button></form>':'');
 }
 function publisherDetails(r){
   return U.detailGrid([
    ['Instagram',U.extLink(r.profile,'Open profile')],['Followers',value(r.followers)],['Outreach',esc(r.status||'Unconfirmed')],['Source',U.extLink(r.sourceUrl,'Open sheet row '+r.sourceRow)],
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
   return U.tablePanel({id:'instagram-publishers',title:'Accounts',icon:'users',rows,rowKey:r=>r.id,rowLabel:r=>r.account,search:true,searchText:r=>[r.account,r.type,r.status,r.creative].join(' '),filters,hideEmpty:false,reserveEmpty:true,cls:'is-list is-placement-list is-instagram-publishers',minWidth:760,expand:publisherDetails,columns:[
    {key:'campaign',label:'Campaign',type:'text',keep:true,html:()=>esc(title)},
    {key:'platform',label:'Platform',type:'text',keep:true,nosort:true,html:()=> 'Instagram'},
    {key:'type',label:'Type',type:'text',keep:true,html:()=> 'Post'},
    {key:'account',label:'Account',type:'name',keep:true,html:r=>'<span class="fv-name">'+U.accountMark(r.account)+'<a class="fv-ext" href="'+esc(r.profile)+'" target="_blank" rel="noopener noreferrer">'+esc(r.account)+'</a></span>',sort:r=>r.account},
    {key:'price',label:'Price',format:'gbp',keep:true,get:r=>r.actualGbp===null?M.na('No actual GBP payment recorded.'):M.value(I.paid(r)&&r.paidInPeriod?r.actualGbp:0)},
    {key:'live',label:'Live?',type:'status',keep:true,html:r=>U.status(r.postedInPeriod?'Yes':'No',r.postedInPeriod?'good':''),sort:r=>Number(r.postedInPeriod)},
    {key:'link',label:'Link',type:'link',keep:true,nosort:true,html:r=>r.postUrl?U.extLink(r.postUrl,'View post',{iconOnly:true}):'0'},
    {key:'views',label:'Views',keep:true,get:r=>r.views===null?M.na('Not recorded'):M.value(r.views)},
    {key:'clicks',label:'Clicks',keep:true,get:r=>r.clicks===null?M.na('Not recorded'):M.value(r.clicks)}
   ]},A.tableState(key,'instagram-publishers'));
 }
 function creativeTable(report){
   const rows=report.creative.map(r=>({...r,...(data?.plan.creatives||[]).find(c=>c.id===r.id)}));
   return U.tablePanel({id:'instagram-creatives',title:'Creative Performance',icon:'image',rows,rowKey:r=>r.id,rowLabel:r=>r.id,hideEmpty:false,cls:'is-list is-instagram-creatives',minWidth:620,expand:r=>U.detailGrid([['Creative',esc(r.label||r.id)],['Planned allocation',r.percent===null?'0':esc(r.percent+'%')]]),columns:[
    {key:'id',label:'Creative',type:'name',html:r=>'<span class="fv-name"><span class="fv-ig-creative '+r.id.toLowerCase()+'"></span><span>'+r.id+'</span></span>'},
    {key:'planned',label:'Target Posts',get:r=>r.planned===null?M.na('Not recorded'):M.value(r.planned)},
    {key:'posts',label:'Posted',type:'count'},
    {key:'paidSpend',label:'Paid Spend',format:'gbp',get:r=>M.value(r.paidSpend)},
    ...['views','clicks','conversions','kyc'].map(k=>({key:k,label:k==='kyc'?'KYC':k[0].toUpperCase()+k.slice(1),get:r=>r[k]===null?M.na('Not recorded'):M.value(r[k])})),
    {key:'cpc',label:'CPC',format:'gbp',get:r=>r.cpc===null?M.na('Not recorded'):M.value(r.cpc)}
   ]},A.tableState(key,'instagram-creatives'));
 }
 function chart(p,source){
   const today=I.day(source?.checkedAt||Date.now()),range=p||{from:I.week(today),to:today},daily=I.daily(source?.history||[],range.from,range.to);
   const days=(Date.parse(range.to)-Date.parse(range.from))/86400000+1,step=days>31?7:1,measures=[];
   for(const [name,label,format] of [['clicks','Daily Clicks','count'],['views','Daily Views','count'],['posts','Daily Posts','count'],['paid','Paid Spend','gbp'],['conversions','Conversions','count'],['kyc','KYC','count']]){
    const points=[];for(let from=range.from;from<=range.to;from=I.add(from,step)){
      const to=I.add(from,step-1)>range.to?range.to:I.add(from,step-1),rows=source?.rows||[];
      const n=!source?null:name==='posts'?rows.filter(r=>I.live(r,to)&&I.inside(r.postedDate,{from,to})).length:name==='paid'?I.report(source,{from,to}).paidSpend:I.sum(daily.filter(d=>d.day>=from&&d.day<=to).flatMap(d=>d.events),name);
      points.push({week:from,label:C.dayShort(from),range:C.dayShort(from)+(step>1?' – '+C.dayShort(to):''),value:n});
    }
    measures.push({key:name,label,title:label.startsWith('Daily ')?label:label+' by '+(step===1?'Day':'Week'),format,series:points,unit:label,...(step===1&&days<=7?{period:'Day',weekFrom:range.from,weekTo:range.to}:{period:step===1?'Day range':'Week'})});
   }
   return U.chartPanel({id:'instagram-performance-chart',allowEmptyWeek:true,measures,headerNote:{text:p?'Selected Period':'This Week'}},(state().charts['instagram-performance-chart']||={}));
 }
 function page(){
  const p=period(),active=state().igPeriod||'all-time',all=data?.rows||[],tab=['overview','tracked','untracked'].includes(state().view)?state().view:'overview';
  const scope=rows=>tab==='overview'?rows:rows.filter(r=>!!r.trackingUrl===(tab==='tracked'));
  const selected=data?{...data,rows:scope(all),history:(data.history||[]).map(h=>({...h,rows:(h.rows||[]).filter(x=>scope(all).some(r=>r.id===x.id))}))}:null;
  const empty={rows:[],counts:{},creative:[],budget:null,allPaid:null,remaining:null,paidSpend:null,liveSpend:null,views:null,clicks:null,conversions:null,kyc:null};
  const r=selected?I.report(selected,p):empty,n=r.counts,overall=data?I.report(data):empty;
  const tabs=A.subTabs([{key:'overview',label:'Overview'},{key:'tracked',label:'Tracked',n:all.filter(r=>r.trackingUrl&&I.live(r,p?.to)).length},{key:'untracked',label:'Untracked',n:all.filter(r=>!r.trackingUrl&&I.live(r,p?.to)).length}],tab);
  const matched=r.rows.filter(x=>I.paid(x)&&I.live(x,p?.to)&&I.num(x.actualGbp)!==null&&I.num(x.clicks)>0&&(!p||x.paidInPeriod));
  const clicks=matched.reduce((s,x)=>s+x.clicks,0),cost=matched.reduce((s,x)=>s+x.actualGbp,0),cpc=clicks?cost/clicks:null;
  const periodMetrics=U.strip([metric('Clicks','cursor',r.clicks),metric('Views','eye',r.views,'compact'),metric(active==='this-week'?'Live Spend':'Paid Spend','wallet',active==='this-week'?r.liveSpend:r.paidSpend,'gbp'),metric('CPC','cursor',cpc,'gbp'),metric('Live Posts','doc',n.paidPosted)],{ariaLabel:'Key metrics'});
  const compact=(heading,icon,label,items)=>'<section class="fv-panel fv-support" aria-label="'+esc(label)+'">'+U.panelHead(heading,icon)+U.inlineMetrics(items.map(([l,v,format])=>[l,value(v,format)]))+'</section>';
  const finance=compact('All-Time Budget','wallet','Campaign budget',[['Budget',overall.budget,'gbp'],['Paid Spend',overall.allPaid,'gbp'],['Remaining Budget',overall.remaining,'gbp'],['Target Posts',data?.plan.target]]);
  const outcomes=compact('Conversions','user','Conversions',[['Signups',r.conversions],['KYC',r.kyc],['Earning Creators',null]]);
  const outreach=compact('Outreach','users','All-time outreach',[['Accounts',n.publishers],['Processed',n.outreach],['Unconfirmed',n.unconfirmed],['Selected',n.selected],['Agreed',n.agreed],['Paid',n.paid],['Posted',n.posted],['Followers',n.followers]]);
  return {title,themeColor:'neon-red',instagramIcon:true,navKey:'campaign/'+slug,refreshLabel:busy?'Refreshing':'Refresh',updated:data?.checkedAt,stale:false,body:tabs+controls()+periodMetrics+chart(p,selected)+outcomes+finance+outreach+creativeTable(r)+publisherTable(r,p)};
 }
 document.addEventListener('click',async e=>{
   const t=e.target.closest('[data-ig-period]');
   if(!t)return;
   const s=state();s.igPeriod=t.dataset.igPeriod;const today=data?I.day(data.checkedAt):I.day(Date.now());if(s.igPeriod==='custom'&&!s.igFrom){s.igFrom=I.week(today);s.igTo=today;}A.rerender();
 });
 document.addEventListener('submit',e=>{
   if(!e.target.matches('[data-ig-dates]'))return;e.preventDefault();
   const d=new FormData(e.target),from=String(d.get('from')),to=String(d.get('to')),today=I.day(data?.checkedAt||Date.now());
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
 setInterval(()=>{if(!document.hidden&&(data||current()))void reload();},12000);
 void reload();
})();
