/* Fanvue Marketing Dashboard: shell, router and the eight pages (DESIGN §4).
   Presentation only. Data comes from the existing adapters: campaign-reporting.js
   (campaign-overview and Discord feeds) and app.js (dashboard, OF, GTA and boosts
   feeds, record views, editors and refresh logic). Only the explicit refresh action starts a server job. */
(function(){
  'use strict';
  const C=window.FanvueCore,U=window.FanvueUI,esc=C.escapeHtml,M=C.M;
  const $=id=>document.getElementById(id);
  const APP_NAME='Fanvue Marketing Dashboard';
  const requestedLayout=typeof URLSearchParams==='function'&&typeof location!=='undefined'?new URLSearchParams(location.search||'').get('layout'):null;
  const dashboardLayout=/^[1-8]$/.test(requestedLayout||'')?requestedLayout:'1';
  if(document.documentElement?.dataset)document.documentElement.dataset.dashboardLayout=dashboardLayout;

  /* A single reporting clock for the entire site. Never change Date.now():
     refresh leases, polling, network timeouts and cache timestamps stay live. */
  let reportDate='',reportBundle=null,reportError='',reportLoading=false,reportGeneration=0;
  const reportCache=new Map();
  const liveClock=()=>window.XTrackerCampaignReporting?.serverNow?.()??Date.now();
  const realDay=()=>C.londonDay(liveClock());
  // The selected date only anchors weekly reports. All Time always uses the
  // ordinary live source data and clock, without changing the global selection.
  const selectedHistory=()=>!!reportDate;
  function liveAllTime(route=current){
    if(route.kind==='page'&&route.key==='home')return (route.period||selectedPeriod('home'))==='all-time';
    if(route.kind==='page'&&route.key==='discord')return (KPI_PERIODS.some(([key])=>key===route.view)?route.view:selectedPeriod('discord'))==='all-time';
    if(route.kind==='added')return selectedPeriod('added:'+route.key)==='all-time';
    return route.kind==='page'&&(NAV_ORDER.includes(route.key)||route.key==='all-accounts')&&(route.key==='all-accounts'||selectedPeriod(route.key)==='all-time');
  }
  const historical=()=>selectedHistory()&&!liveAllTime();
  function reportNow(){
    if(!historical())return liveClock();
    const captured=Date.parse(reportBundle?.capturedAt||'');
    if(Number.isFinite(captured)&&C.londonDay(captured)===reportDate)return captured;
    let end=Date.parse(C.addDays(reportDate,1)+'T00:00:00Z')-1;
    if(C.londonDay(end)!==reportDate)end-=3600000;
    return end;
  }
  const reportDay=()=>historical()?reportDate:realDay();
  const reconstruction=()=>historical()&&reportBundle?.mode==='reconstructed';
  /* ---------- data bridge (read-only) ---------- */
  const D={
    app:()=>window.XTrackerApp||null,
    rep:()=>window.XTrackerCampaignReporting||null,
    overview(){if(historical())return reportBundle?.overview||null;const data=this.rep()?.getData?.()||null,P=window.FanvuePaymentDates;if(!P||!data)return data;return data.reportingDatePolicyVersion===2?P.applyPaymentDates(data):P.assignReportingDates(data,{},P.POLICY_DAY).data;},
    overviewStatus(){return historical()?{loading:reportLoading,error:reportError}:this.rep()?.status?.()||{};},
    discord(){return historical()?reportBundle?.discord||{error:true}:this.rep()?.discord?.()||{};},
    dashboard(){return historical()?null:this.app()?.dashboard?.()||null;},
    of(){return historical()?{}:this.app()?.of?.()||{};},
    gta(){return historical()?{}:this.app()?.gta?.()||{};},
    campaign(id){return this.overview()?.campaigns?.find(c=>c.id===id)||null;}
  };
  const directoryState=window.FanvueDirectory.state;
  const reportDirectory=()=>historical()?(reportBundle?.directory||{accounts:[],loaded:true,error:true}):directoryState;
  const loadDirectory=()=>window.FanvueDirectory.load();
  const ensured=new Set();
  function ensure(name){
    if(historical()||ensured.has(name))return;ensured.add(name);
    try{
      if(name==='overview')void D.rep()?.ensure?.();
      if(name==='discord')void D.rep()?.refreshDiscord?.(false);
      if(name==='gta')void D.app()?.loadGta?.(false);
      if(name==='of')void D.app()?.loadOf?.(false);
      if(name==='directory')void loadDirectory();
    }catch(e){console.warn('Source load failed',name,e);}
  }

  /* ---------- routes ---------- */
  // Viral QRTs reuses the Mandy (tab 16) and LADbible (tab 17) bookings; counted only once in GTA VI.
  const VIRAL={key:'viral-qrts',name:'Viral QRTs',icon:'zap',color:'amber'};
  // Menu order (owner, 26 Nov): Dashboard; campaigns by size and kind; community; Accounts last.
  // Temporarily hide the redundant Viral QRTs page. Its renderer and source data are retained.
  const NAV_ORDER=['gta-vi','x-articles','of-terms','guru-promotion','louis-experiments'];
  const PAGES=[
    {key:'home',title:'Dashboard',icon:'home',group:'general'},
    ...NAV_ORDER.map(k=>k==='viral-qrts'?VIRAL:C.CAMPAIGNS.find(c=>c.key===k)).filter(Boolean).map(c=>({key:c.key,title:c.name,icon:c.icon,group:'paid',color:c.color})),
    {key:'discord',title:'Discord',icon:'discord',group:'community'},
    {key:'all-accounts',title:'Accounts',icon:'users',group:'more'}
  ];
  const RECORDS={
    placements:{title:'Article tracker',parent:'x-articles'},
    accounts:{title:'Accounts',parent:'x-articles'},
    campaigns:{title:'Campaigns',parent:'x-articles'},
    'x-rts':{title:'Promoted posts',parent:'guru-promotion'}
  };
  /* Every legacy hash keeps working: it opens the matching page, view or record list. */
  const LEGACY={
    '':'home',dashboard:'home',home:'home',stats:'home',historical:'home','report-all':'home',reporting:'home','report-other':'home',
    discord:'discord','report-discord':'discord',
    'report-articles':'x-articles','report-article-rt':'x-articles/paid-reposts',articles:'x-articles/original-posts',upcoming:'x-articles/original-posts',
    'gta-vi':'gta-vi','report-gta':'gta-vi','viral-qrts':'gta-vi/tracked',
    'campaign-C001':'of-terms','report-of':'of-terms',of:'of-terms',
    'report-harness':'home',
    'report-guru':'guru-promotion',
    'boosted-tweets':'x-rts'
  };
  function parseHash(raw=location.hash){
    let h=decodeURIComponent(String(raw||'').replace(/^#/,'')).trim();
    if(h in LEGACY)h=LEGACY[h];
    if(RECORDS[h])return {kind:'records',key:h,canonical:h};
    const [page,requestedView,requestedPeriod]=h.split('/');
    const validScope=v=>['overview','tracked','untracked'].includes(v);
    const validPeriod=v=>['all-time','this-week','last-week'].includes(v);
    if(page==='home'){
      const view=validScope(requestedView)?requestedView:'tracked',period=validPeriod(requestedView)?requestedView:validPeriod(requestedPeriod)?requestedPeriod:'all-time';
      return {kind:'page',key:'home',view,period,canonical:requestedView==='tracked'&&period==='all-time'?'home/tracked':homeHash(view,period)};
    }
    if(page==='viral-qrts')return {kind:'page',key:'gta-vi',view:'tracked',canonical:'gta-vi/tracked'};
    if(page==='campaign'&&requestedView)return {kind:'added',key:requestedView,canonical:'campaign/'+requestedView};
    if(PAGES.some(p=>p.key===page)){
      const aliases=page==='gta-vi'?{lucia:'overview',mandy:'tracked',instagram:'untracked','x-original-posts':'untracked','x-quote-posts':'tracked','mandy-qrts':'tracked'}:page==='x-articles'?{articles:'tracked',rts:'untracked','original-posts':'tracked','paid-reposts':'untracked'}:{};
      const view=NAV_ORDER.includes(page)?(validScope(aliases[requestedView]||requestedView)?aliases[requestedView]||requestedView:'tracked'):requestedView||'';
      return {kind:'page',key:page,view,canonical:view&&(view!=='tracked'||requestedView==='tracked')?page+'/'+view:page};
    }
    return {kind:'page',key:'home',view:'tracked',period:'all-time',canonical:'home'};
  }

  /* ---------- per-page interface state ---------- */
  function homeHash(view,period){return 'home'+(view&&view!=='tracked'?'/'+view:'')+(period&&period!=='all-time'?'/'+period:'');}
  const ui={};
  const pageState=key=>ui[key]||(ui[key]={chart:{},charts:{},tables:{},view:''});
  // Each chart keeps its own metric and display choice (a page can show a bar card and a main chart).
  const chartState=(page,id)=>{const s=pageState(page);return s.charts[id]||(s.charts[id]={});};
  const tableState=(page,id)=>{const s=pageState(page);return s.tables[id]||(s.tables[id]={sort:null,q:'',expanded:new Set(),filter:''});};

  /* ---------- shared formatting helpers ---------- */
  const metric=(label,iconName,m,format='count',note)=>({label,icon:iconName,metric:m,format,note});
  const outcomeItems=(c)=>[
    metric('Signups','user',c?.signups||M.na(C.OUTCOME_REASON)),
    metric('KYC','shield',c?.kyc||M.na(C.OUTCOME_REASON)),
    metric('Earning Creators','check',c?.earning||M.na(C.OUTCOME_REASON))
  ];
  // A compact, shared conversion panel. Lifetime counts must not masquerade as
  // dated or publisher-level attribution. Unknowns use the site's zero display.
  function conversionsPanel(summary,active='all-time',reason=''){
    const items=outcomeItems(summary).map(item=>{
      const reading=active!=='all-time'?M.na('No verified dated conversion data for this reporting period.'):reason?M.na(reason):item.metric;
      const m=C.hasValue(reading)?{...reading,reason:reading.reason||'Verified campaign-wide conversion total across all tracking scopes.'}:reading;
      return [item.label,U.value(m)];
    });
    return '<section class="fv-panel fv-support fv-conversions-panel" aria-label="Conversions">'+U.panelHead('Conversions','user')+U.inlineMetrics(items)+'</section>';
  }
  function linkedOutcomes(source){
    const get=key=>{const n=C.num(source?.[key]);return n!==null&&Number.isSafeInteger(n)&&n>=0&&source?.conversionSource&&source.conversionSource!=='NOT_CONNECTED'?M.value(n):M.na(C.OUTCOME_REASON);};
    return {signups:get('signups'),kyc:get('kyc'),earning:get('earningCreators')};
  }
  const feedDown=()=>Boolean(D.overviewStatus().error)&&!D.overview();
  const FEED_DOWN='Data unavailable. The reporting feed did not respond and this browser has no saved copy yet.';
  // Loading placeholders list only the figures each page can show, so the strip does not jump.
  const loadingStrip=labels=>U.strip(labels.map(([l,i])=>metric(l,i,feedDown()?M.na(FEED_DOWN):M.loading(),/^(Spend|CPC|Budget|Paid|Allocated|Committed|Planned|Remaining)$/i.test(l)?'money':'count')));
  const waiting=text=>feedDown()?'Data Unavailable':text;
  const money=v=>C.num(v)===null?'':esc(C.money(v));
  const count=v=>C.num(v)===null?'':esc(C.full(v));
  const when=v=>v?esc(C.stamp(v)):'';
  // One restrained dash for an unavailable cell; the reason is available on hover, focus and to screen readers.
  const dash=reason=>U.zeroCell(reason||'No verified reading.');
  const section=title=>'<h2 class="fv-section-title">'+esc(title)+'</h2>';
  const payState=r=>r.planned===true?'Planned':C.isPaidPlacement(r)?'Paid':C.isGtaRow(r)&&C.num(r.cost)>0?'Committed':C.num(r.cost)!==null?'Unpaid':'';
  const payStatus=r=>{const s=payState(r);return s==='Paid'?U.status('Paid','good'):s?U.status(s):'';};
  // A post X reports as not found (HTTP 404) was deleted or hidden by its publisher after going live.
  const isDeleted=r=>r?.posted===true&&(/not_found/i.test(String(r.metricErrorCategory||''))||/HTTP 404/.test(String(r.metricError||'')));
  const viewsOfRow=r=>{
    if(r.posted!==true)return M.na('Not live yet.');
    const entries=C.postViewEntries(r),measured=entries.filter(([,v])=>v!==null);
    if(!entries.length)return M.na('No X post link recorded.');
    if(!measured.length)return M.na(isDeleted(r)?'Deleted on X before a reading was taken.':r.metricError||'No verified X reading yet.');
    const total=measured.reduce((n,[,v])=>n+v,0);
    const reason='Lifetime public post views, not the selected week’s gains. '+(isDeleted(r)?'Last reading before the post became unavailable.':'Latest available readings for '+measured.length+' of '+entries.length+' distinct posts.');
    return measured.length<entries.length?M.partial(total,reason,{explain:true}):M.value(total,{reason,explain:true});
  };
  const accountLabel=r=>r.publisher||r.name||r.handle||(r.trackingUrl?'Pending · '+r.trackingUrl.replace(/^https:\/\//,''):'Pending publisher');
  const accountName=(r)=>{const name=accountLabel(r);return '<span class="fv-name" title="'+esc(name)+'">'+U.accountMark(name)+'<span>'+esc(name)+'</span></span>';};
  const trackingText=url=>url?'<span class="fv-mono">'+esc(url)+'</span>':'';
  const engagement=r=>{const l=C.num(r.likes??r.xLikes),rp=C.num(r.reposts??r.xShares),re=C.num(r.replies??r.xComments),v=C.num(r.views??r.xViews);
    if([l,rp,re].some(x=>x===null))return '';
    return esc(C.full(l)+' likes · '+C.full(rp)+' RTs · '+C.full(re)+' replies'+(v>0?' · '+((l+rp+re)/v*100).toFixed(2)+'%':''));};
  const ALIGNED=['24%','12.5%','12.5%','12.5%','12.5%','11.5%','11.5%','3%'];
  const rowKeyOf=r=>r.campaign==='GTAM'&&r.trackingUrl?'GTAM|'+r.trackingUrl:(r.code||r.id||'')+'@'+(r.sourceTab||'')+'#'+(r.sourceRow||'');
  const sourceRow=r=>r.sourceTab?esc(r.sourceTab+(r.sourceRow?' · row '+r.sourceRow:'')):'';

  /* ---------- universal X records: one schema and nine columns for every X placement ---------- */
  // Type is one of Post, RT, QRT or Article; threads are posts.
  const TYPE_NAMES={post:'Post',thread:'Post',original:'Post',rt:'RT',qrt:'QRT',article:'Article',story:'Story',both:'Post + Story','video-post':'Video Post','reply-package':'Reply Package'};
  const typeName=t=>TYPE_NAMES[String(t||'').toLowerCase()]||'Post';
  // A placement is a booking: it has a price, a payment, a live post, a planned stage or clicks. Contact-list rows are left out.
  // A recorded destination/UTM link is distinct from the publisher profile or public post URL.
  const hasTracking=r=>!!C.safeUrl(r?.trackingUrl);
  const isBooking=r=>C.num(r.cost)!==null||r.paid===true||r.posted===true||!!r.stage||hasTracking(r)||C.num(r.clicks)>0;
  const trackingScope=(records,scope)=>scope==='overview'?records:records.filter(x=>hasTracking(x.raw)===(scope==='tracked'));
  const trackingTabs=(records,counts=true,period=null)=>[{key:'overview',label:'Overview'},...['tracked','untracked'].map(key=>({key,label:key==='tracked'?'Tracked':'Untracked',...(counts?{n:paidPostReport(trackingScope(records,key),period).total}:{})}))];
  const unattributedClicks=r=>!!(r.sharedTracking||r.crossCampaignTracking||r.identityAmbiguous);
  function xRecord(r,{campaign,parent,platform='X',type,clicks,views,ownLink=true}){
    const deleted=isDeleted(r);
    const link=ownLink&&!deleted&&r.posted===true&&C.safeUrl(r.postUrl)&&C.postId(r.postUrl)?r.postUrl:'';
    return {raw:r,campaign,parent:parent||campaign,platform,type:typeName(type),account:accountLabel(r),price:C.num(r.cost),
      live:deleted?false:r.posted===true?true:r.posted===false?false:null,deleted,link,paid:C.isPaidPlacement(r),planned:r.planned===true,
      views:views?views(r):viewsOfRow(r),clicks:unattributedClicks(r)?M.na('Tracking is shared or its placement identity is unverified; individual clicks cannot be attributed.'):clicks?clicks(r):M.na('No tracked link for this placement.')};
  }
  // Only publication evidence is eligible; reposts may point to somebody else's original.
  function publicationAge(x){
    const r=x.raw||x;
    const own=x.type!=='RT'&&String(r.type||'').toLowerCase()!=='rt';
    if(!own)return null;
    const link=own&&x.live!==false&&r.posted!==false?C.postId(x.link||r.postUrl):null;
    const exact=link?postBorn(link):null;
    if(exact&&exact<=reportNow())return {at:exact,dayOnly:false};
    const v=r.postedAt;
    if(!v)return null;
    const dayOnly=typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v);
    const at=typeof v==='number'?v:Date.parse(v);
    return Number.isFinite(at)&&at>0&&at<=reportNow()?{at,dayOnly}:null;
  }
  const originalAge=id=>{const at=postBorn(id);return at&&at<=reportNow()?{at,dayOnly:false}:null;};
  const latestAge=rows=>rows.map(publicationAge).filter(Boolean).sort((a,b)=>b.at-a.at)[0]||null;
  const xState=(page,id)=>{const st=tableState(page,id);return st.xf||(st.xf={group:'',type:'',live:'',pay:''});};
  const xActive=f=>!!(f.group||f.type||f.live||f.pay);
  const xMatch=f=>x=>(!f.group||x.campaign===f.group)&&(!f.type||x.type===f.type)&&(!f.live||(f.live==='Yes'?x.live===true:f.live==='Deleted'?x.deleted:x.live!==true&&!x.deleted))&&
    (!f.pay||(f.pay==='Planned'?x.planned:f.pay==='Paid'?x.paid&&!x.planned:!x.paid));
  function xFilters(id,records,f,{groups=true}={}){
    const present=(key,order)=>order.filter(v=>records.some(x=>key(x)===v));
    const sel=(key,label,opts,min=2)=>opts.length<min&&!f[key]?'':'<label class="fv-select fv-filter"><span class="fv-sr">'+esc(label)+'</span><select data-xfilter="'+key+'" data-table="'+esc(id)+'">'+
      [['',label+': All'],...opts.map(o=>[o,label+': '+o])].map(([v,l])=>'<option value="'+esc(v)+'"'+(f[key]===v?' selected':'')+'>'+esc(l)+'</option>').join('')+'</select>'+U.icon('select',14)+'</label>';
    const groupOpts=groups?[...new Set(records.map(x=>x.campaign))].filter(g=>GROUPS_VERIFIED.has(g)):[];
    return (groupOpts.length>=1&&new Set(records.map(x=>x.campaign)).size>1?sel('group','Group',groupOpts,1):'')+
      sel('type','Type',present(x=>x.type,['Post','Article','RT','QRT','Story','Post + Story','Video Post','Reply Package']));
  }
  // Verified content groups only; unverified records stay under their parent campaign.
  const GROUPS_VERIFIED=new Set(['Mandy','Lucia','Partner Articles','Classic Articles','LADbible']);
  const X_COLUMNS=[
    {key:'campaign',label:'Campaign',type:'text',keep:true,html:x=>esc(x.campaign),sort:x=>x.campaign},
    {key:'platform',label:'Platform',type:'text',keep:true,nosort:true,html:x=>esc(x.platform||'X')},
    {key:'type',label:'Type',type:'text',keep:true,html:x=>esc(x.type),sort:x=>x.type},
    {key:'account',label:'Account',type:'name',keep:true,html:x=>accountName(x.raw),sort:x=>x.account.toLowerCase()},
    {key:'price',label:'Price',format:'money',keep:true,get:x=>x.price===null?M.na('No price recorded.'):M.value(x.price)},
    {key:'live',label:'Live?',type:'status',keep:true,html:x=>x.deleted?U.reasonButton('Deleted','Marked posted in the sheet, but X reports this post as not found: the publisher deleted or hid it.','fv-status is-bad'):x.live===true?U.status('Yes','good'):x.live===false?U.status('No'):dash('Publication not recorded.'),sort:x=>x.live===true?1:x.deleted?-1:0},
    {key:'link',label:'Link',type:'link',keep:true,nosort:true,html:x=>x.link?U.extLink(x.link,'Open post by '+x.account,{iconOnly:true}):dash(x.deleted?'Deleted on X.':x.type==='RT'?'No RT link is recorded.':x.live?'No post link recorded.':'Not live yet.')},
    {key:'views',label:'Views',keep:true,get:x=>x.views},
    {key:'clicks',label:'Clicks',keep:true,get:x=>x.clicks}
  ];
  // Record details, in a fixed order: booking, publication, tracking, results, history. Empty fields are left out.
  function xDetail(x,eff,{source,extra=[]}={}){
    const r=x.raw,spend=recordSpend(x),cpc=liveCpc([x]),cpm=C.reportedCpm(spend,x.views);
    return U.detailGrid([
      ['Payment',payStatus(r)],['Price',C.num(r.cost)!==null?U.value(M.value(C.num(r.cost)),'money'):''],['Paid Date',r.paidAt?when(r.paidAt):''],['Planned Date',r.plannedAt?when(r.plannedAt):''],['Quantity',C.num(r.purchasedPosts)!==null?U.value(M.value(C.num(r.purchasedPosts))):''],
      ['Published',r.postedAt?when(r.postedAt):''],['Source Post',source||''],['Profile',U.extLink(r.profileUrl,'Profile')||''],
      ...(r.postUrls?.length>1?[['Posts',r.postUrls.map((u,i)=>U.extLink(u,'Post '+(i+1))).join(' ')]]:[]),
      ['Tracking Link',trackingText(r.trackingUrl)],
      ['Views',U.value(x.views)],['Clicks',U.value(x.clicks)],['CPC',C.hasValue(cpc)?U.value(cpc,'money'):''],['CPM',C.hasValue(cpm)?U.value(cpm,'money'):''],['Engagement',engagement(r)],
      ...extra,
      ['Updated',r.metricAt||r.xUpdated?when(r.metricAt||r.xUpdated):''],['Source Row',sourceRow(r)]
    ]);
  }
  function xTable(page,id,{title,icon='layers',records,f,expand,empty,groups=true,includeType=true,columns=null}){
    const ts=tableState(page,id);if(!ts.sort)ts.sort={key:'age',dir:-1};
    return U.tablePanel({id,title,icon,age:publicationAge,hideEmpty:false,search:true,filters:xFilters(id,records,f,{groups}),filter:xMatch(f),rows:records,rowKey:x=>rowKeyOf(x.raw),rowLabel:x=>x.account,
      minWidth:820,cls:'is-list is-placement-list',searchText:x=>[x.account,x.campaign,x.raw.trackingUrl||'',x.raw.articleLabel||''].join(' '),empty,columns:columns||resultColumns(records,{includeType}),expand},ts);
  }
  const articleHeadline=r=>r.articleTitle||r.headline||(!/^ARTICLE\s*\d/i.test(r.articleLabel||'')?r.articleLabel:'')||'';
  function resultColumns(records,{article=false}={}){
    return [
      {key:'account',label:'Account',type:'name',html:x=>accountName(x.raw),sort:x=>x.account.toLowerCase()},
      {key:'type',label:'Type',type:'text',html:x=>esc(x.type),sort:x=>x.type},
      {key:'clicks',label:'Clicks',keep:true,get:x=>x.clicks},
      {key:'views',label:'Views',keep:true,get:x=>x.views},
      {key:'spend',label:'Paid Spend',format:'moneyShort',get:recordSpend},
      {key:'cpc',label:'CPC',format:'money',keep:true,get:x=>liveCpc([x])},
      {key:'post',label:'Post',type:'link',html:x=>x.link?U.extLink(x.link,'Open post',{iconOnly:true}):dash('No live post link.')}
    ];
  }
  function rtSummaryColumns({name,views,spend,rtCount,url}){
    return [
      {key:'account',label:'Account',type:'name',html:r=>accountName({publisher:name(r)}),sort:name},
      {key:'type',label:'Type',type:'text',html:()=> 'RT',sort:()=> 'RT'},
      {key:'rts',label:'RTs',get:r=>M.value(rtCount(r))},
      {key:'views',label:'Views',get:r=>{const m=views(r);return C.hasValue(m)?{...m,reason:'Views of the promoted post, including organic exposure. Separate RT impressions are not tracked.'}:m;}},
      {key:'spend',label:'Paid Spend',format:'moneyShort',get:spend},
      {key:'cost',label:'Cost/RT',format:'money',get:r=>C.reportedCostPerRt(spend(r),M.value(rtCount(r)))},
      {key:'post',label:'Post',type:'link',html:r=>U.extLink(url(r),'Original post',{iconOnly:true})||dash('No verified original post link.')}
    ];
  }
  function rtCosts(records){
    return '<div class="fv-publisher-costs">'+records.map(x=>'<div><b>'+esc(x.account)+'</b><span>'+esc(x.paid?'Paid':x.planned?'Planned':'Unpaid')+'</span><strong>'+(x.price===null?dash('No cost recorded.'):money(x.price))+'</strong></div>').join('')+'</div>';
  }
  // RT bookings contribute distinct measured original exposure, not reposter impressions.
  const gtaFinance=x=>x.parent==='GTA VI'||C.isGtaRow(x.raw);
  const actualPaid=x=>C.isPaidPlacement(x.raw);
  const financeEntry=x=>C.financeEntry(x.raw,gtaFinance(x));
  // Live reporting is a read-only projection of confirmed payment rows.
  function liveRecord(x,period=null){
    if(!x||x.deleted||x.live===false||!C.isPaidPlacement(x.raw)||!C.isLivePlacement(x.raw))return false;
    if(period){
      const at=publicationAge(x)?.at;
      if(at&&C.londonDay(at)>period.to)return false;
    }
    return C.liveCostFraction(x.raw,period?.to)>0;
  }
  const liveRecords=(records,period=null)=>(records||[]).filter(x=>liveRecord(x,period));
  function liveFinanceEntry(x,period=null){
    // Finance and publication eligibility are separate for fixed weekly deals.
    const fixed=C.isFixedWeeklyReplyDeal(x.raw);
    if(!fixed&&!liveRecord(x,period))return null;
    const e=financeEntry(x),fraction=C.liveSpendFraction(x.raw,period?.to);
    if(!e||!fraction)return null;
    return {...e,cost:e.cost===null?null:e.cost*fraction,amount:e.amount===null?null:e.amount*fraction};
  }
  const liveSpend=(records,period=null)=>C.financeSpend((records||[]).map(x=>liveFinanceEntry(x,period)),period||{});
  const paidSpend=(records,period=null)=>C.financeSpend((records||[]).map(financeEntry),period||{});
  const useLiveSpend=(page,active)=>page!=='all-accounts'&&active==='this-week';
  const spendLabel=(page,active)=>useLiveSpend(page,active)?'Live Spend':'Paid Spend';
  const spendFor=(page,active,records,period=null)=>useLiveSpend(page,active)?liveSpend(records,period):paidSpend(records,period);
  function liveQuantity(x,period=null){
    if(!liveRecord(x,period))return 0;
    const r=x.raw,qty=C.num(r.purchasedPosts??r.packageTarget);
    if(r.format==='reply-package')return Math.round((qty||0)*C.liveCostFraction(r,period?.to));
    if(x.type==='RT')return Number.isSafeInteger(qty)&&qty>0?qty:1;
    const ids=[...new Set(postIdsOfRecord(x))];
    return ids.length?ids.filter(id=>!period||!C.xPublicationTime(id)||C.londonDay(C.xPublicationTime(id))<=period.to).length:1;
  }
  function recordSpend(x){
    const entry=financeEntry(x);
    if(!entry)return M.na('Not paid.');
    return entry.cost===null?M.na('Cost missing.'):M.value(entry.cost,{reason:'Recorded payment.'});
  }
  // The same deduplicated click readings drive the displayed number and hover breakdown.
  const addContributor=(map,label,value)=>{
    const n=C.num(value);if(n===null||n<0)return;
    const name=String(label||'Unknown account').replace(/\s+/g,' ').trim()||'Unknown account';
    map.set(name,(map.get(name)||0)+n);
  };
  const contributorRows=map=>[...map].map(([label,value])=>({label,value})).filter(r=>r.value>0).sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label));
  const combineContributors=points=>{const out=new Map();for(const p of points)for(const r of p.contributors||[])addContributor(out,r.label,r.value);return contributorRows(out);};
  const contributorSource=name=>({'Short.io':'GTA VI','Article links':'X Articles','OF links':'OF Terms','Experiments Short.io':'Louis Experiments'}[name]||name);
  function recordClickTotal(records,{byCampaign=false}={}){
    records=liveRecords(records);
    const links=new Map();
    let stale=false,partial=false;
    for(const x of records){
      if(!C.liveClickEligible(x.raw)||!hasTracking(x.raw)||!C.hasValue(x.clicks)||unattributedClicks(x.raw))continue;
      const key=x.raw.trackingUrl||rowKeyOf(x.raw);
      const prior=links.get(key),value=x.clicks.value;
      if(!prior||value>prior.value)links.set(key,{value,label:byCampaign?x.parent:x.account});
      stale||=x.clicks.state==='stale';partial||=x.clicks.state==='partial';
    }
    const byName=new Map();for(const r of links.values())addContributor(byName,r.label,r.value);
    const contributors=contributorRows(byName);
    const clickValue=[...links.values()].reduce((n,r)=>n+r.value,0),missing=records.filter(x=>x.raw.trackingUrl&&x.live===true&&(!C.hasValue(x.clicks)||unattributedClicks(x.raw))).length;
    if(!links.size)return M.na('No attributable tracked clicks in this selection.');
    const reason='Verified clicks on distinct placement links. Shared counters are excluded.'+(missing?' '+missing+' live tracking links have missing or shared readings.':'')+(partial?' Some click readings are incomplete.':'');
    return stale?{state:'stale',value:clickValue,reason,contributors}:missing||partial?M.partial(clickValue,reason,{contributors}):M.value(clickValue,{reason,contributors});
  }
  // CPC uses the full fixed weekly deal cost for matched live clicks; bookings
  // without measurable live clicks remain outside matched CPC.
  const clickSourceKey=x=>({'GTA VI':'gta-vi','X Articles':'x-articles','OF Terms':'of-terms','Louis Experiments':'louis-experiments'}[x.parent]);
  function liveCpc(records,period=null,sourceKey){
    const unique=new Map(),links=new Map();
    for(const x of records||[]){
      const r=x.raw,key=financeEntry(x)?.key||rowKeyOf(r);
      if(x.type==='RT'||x.platform==='Instagram'||x.deleted||x.live===false||!C.liveClickEligible(r)||!hasTracking(r))continue;
      const id=key||r.trackingUrl;if(unique.has(id))continue;unique.set(id,x);
      links.set(r.trackingUrl,(links.get(r.trackingUrl)||0)+1);
    }
    const matchedEntries=[];let clicks=0,matched=0,missing=0,partial=false,stale=false;
    for(const x of unique.values()){
      const r=x.raw;if(links.get(r.trackingUrl)!==1){missing++;continue;}
      if(!liveRecord(x,period))continue;
      const entry=liveFinanceEntry(x,period);if(!entry||entry.cost===null){missing++;continue;}
      const spend=C.financeSpend([entry],period||{});
      if(!C.hasValue(spend)){missing++;continue;}
      if(period&&spend.value<=0)continue;
      const source=sourceKey||clickSourceKey(x);
      const reading=period?(source?datedClickMetric(datedClicks(source,[x]),period.from,period.to):M.na('No dated clicks.')):x.clicks;
      if(!C.hasValue(reading)||C.num(reading.value)===null||reading.value<0){missing++;continue;}
      matchedEntries.push(entry);clicks+=reading.value;matched++;
      partial||=spend.state==='partial'||reading.state==='partial';stale||=spend.state==='stale'||reading.state==='stale'||r.clickStale===true;
    }
    const cost=C.financeSpend(matchedEntries,period||{}).value||0;
    const reason='Live spend '+C.money(cost)+' / '+C.full(clicks)+' matched clicks.';
    const extra={liveSpend:Math.round(cost*100)/100,matchedClicks:clicks,matchedPlacements:matched};
    if(!matched||clicks<=0)return M.na('No verified live paid clicks.',{...extra,label:'No paid clicks'});
    const value=cost/clicks;
    return stale?{state:'stale',value,reason,...extra}:missing||partial?M.partial(value,reason,extra):M.value(value,{reason,...extra});
  }
  // Paid repost bookings identify the promoted ORIGINALS. Their actual X
  // counters are independent of delivery checkboxes on the repost bookings.
  // A target's original views are not impressions generated by each repost.
  function guruOriginals(records,cutoff=null){
    const ids=new Set();
    for(const x of records||[]){
      if(x.parent!=='Guru RTs'||x.type!=='RT'||!actualPaid(x))continue;
      const e=financeEntry(x),day=e?.reportingWeek||e?.day||e?.assumedDay;
      if(cutoff&&day&&day>cutoff)continue;
      const id=C.postId(x.raw.sourcePostUrl||x.raw.postUrl);if(id)ids.add(String(id));
    }
    const unique=new Map();
    for(const row of D.campaign('guru-rts')?.rows||[]){
      const id=String(row.id||C.postId(row.postUrl)||'');
      if(!ids.has(id)||!C.isLivePlacement(row))continue;
      const born=C.xPublicationTime(id);if(cutoff&&born!==null&&C.londonDay(born)>cutoff)continue;
      const prior=unique.get(id),at=Date.parse(row.metricAt||row.at||'')||0;
      if(!prior||at>(Date.parse(prior.metricAt||prior.at||'')||0))unique.set(id,row);
    }
    return [...unique.values()];
  }
  function xKpis(records){
    const originals=guruOriginals(records),spend=liveSpend(records);
    records=liveRecords(records);
    const own=records.filter(x=>x.platform!=='Instagram'&&x.raw?.platform!=='instagram'&&x.type!=='RT').map(x=>x.raw);
    const views=C.viewsOf([{source:'FILTER',rows:[...own,...originals]},{id:'article-rts',rows:records.filter(x=>x.type==='RT'&&x.parent!=='Guru RTs').map(x=>x.raw)}]);
    const clicks=recordClickTotal(records);
    return {spend,views,clicks,cpc:liveCpc(records)};
  }
  // Keep publication volume visible alongside performance. Weekly gains include
  // earlier posts; a spend allocation is not the date of the resulting views.
  function kpiStrip(k,{page,period=selectedPeriod(page||'home'),chartId}={}){
    const weekly=period!=='all-time',posts=k.paidPosts||k.posts||M.loading(),spend=k.spend;
    const postMetric={...metric(page==='guru-promotion'?(period==='this-week'?'Live RTs':'Paid RTs'):'Live Posts',page==='guru-promotion'?'refresh':'doc',posts),chartId};
    // Spend is scoped by page and period; CPC retains the matched live-click calculation.
    const cpc=k.cpc||(k.clicks?.state==='loading'?M.loading():M.na('No verified live paid clicks.'));
    const performanceCpc=spend?.strictMissing||((weekly||page==='louis-experiments')&&C.hasValue(spend)&&spend.value>0&&!C.hasValue(cpc))?M.na(cpc.reason||'CPC requires verified spend and clicks.',{displayDash:true,strictMissing:true}):cpc;
    const guru=page==='guru-promotion';
    const items=[guru?metric('Likes','heart',k.likes||k.clicks):metric('Clicks','cursor',k.clicks),metric('Views','eye',k.views,'compact',weekly?'Observed view gains in the selected week; listing rows show lifetime views.':'Latest lifetime public post views.'),metric(spendLabel(page||'home',period),'wallet',spend,'moneyShort'),guru?metric('Engagement Rate','trend',k.engagementRate||k.clicks,'percent'):metric('CPC','cursor',performanceCpc,'money'),postMetric];
    return U.strip(items);
  }
  const trafficLoading=(page,st,chartId)=>{const m=feedDown()?M.na(FEED_DOWN):M.loading();return kpiStrip({clicks:m,views:m,spend:m,posts:m},{page,period:selectedPeriod(page,st),chartId});};
  // Old view URLs open the equivalent filter.
  function applyLegacyView(page,id,view){
    const f=xState(page,id),map={'x-original-posts':{type:'Post'},'x-quote-posts':{type:'QRT'},'mandy-qrts':{group:'Mandy'},
      'original-posts':{type:'Article'},'paid-reposts':{type:'RT'}}[view];
    const st=tableState(page,id);
    if(map&&st.legacyView!==view){Object.assign(f,{group:'',type:'',live:'',pay:''},map);}
    st.legacyView=view;
  }

  /* ---------- pages ---------- */
  // The header timestamp communicates source freshness without extra banners.
  function overviewNotice(){return '';}
  const summaries=()=>{const ov=D.overview();return ov?C.CAMPAIGNS.map(c=>C.campaignSummary(ov,c.key,{gtaReport:D.gta().report})):null;};
  // Live Posts: distinct verified paid promotional X publications (each post once, extra posts on a booking included).
  const LIVE_SOURCES={'x-articles':['x-articles'],'gta-vi':['gta-qrts','gta-originals','gta-mandy'],'of-terms':['of-terms'],'louis-experiments':['louis-experiments']};
  function livePosts(ov,ids){
    const seen=new Set();
    for(const id of ids)for(const r of ov?.campaigns?.find(c=>c.id===id)?.rows||[]){
      if(r.paid!==true||r.posted!==true||isDeleted(r))continue;
      for(const u of r.postUrls?.length?r.postUrls:[r.postUrl]){const p=C.postId(u);if(p)seen.add(p);}
    }
    return seen.size;
  }

  /* One executive view at a time; the period applies to both totals and campaign rows. */
  function homePage(st){
    ensure('overview');ensure('discord');ensure('gta');ensure('of');
    const ov=D.overview(),S=summaries(),today=C.londonDay(reportNow()),ws=C.weekStart(today),lws=C.addDays(ws,-7),lwe=C.addDays(ws,-1);
    const all=allPromotionRecords(),records=all,tabs=trackingTabs(records,false),scope=pickTab(st.view,tabs);
    const active=KPI_PERIODS.some(([k])=>k===st.view)?st.view:selectedPeriod('home',st);
    const period=active==='all-time'?null:active==='this-week'?{from:ws,to:today}:{from:lws,to:lwe};
    const selected=scope==='overview'?null:trackingScope(records,scope);
    const dc=discordStats(ws,today,lws,lwe),community=active==='all-time'?dc.all:active==='this-week'?dc.week:dc.last;
    const load=M.loading();let paid={clicks:load,views:load,spend:load,cpc:load};
    if(S){
      const cohort=selected||records;
      paid=period?periodTotals(period.from,period.to,cohort):xKpis(cohort);
      paid.clicks=clickBreakdown(period?.from,period?.to,cohort);
      paid.spend=spendFor('home',active,trackingScope(all,scope),period);
    }
    // An incomplete source cannot establish zero spend in a live reporting period.
    if(S&&period&&!historical()){
      const incomplete=ov?.stale||D.overviewStatus().error||ov?.campaigns?.some(c=>c.source!=='NOT_CONNECTED'&&c.kind!=='planned'&&(c.unavailable||c.sourceStale));
      if((incomplete&&C.hasValue(paid.spend)&&paid.spend.value===0)||!C.hasValue(paid.spend)){
        paid={...paid,spend:M.na('Weekly spend is not verified yet. '+(paid.spend?.reason||''),{displayDash:true,strictMissing:true})};
      }else if(incomplete){paid={...paid,spend:M.partial(paid.spend.value,'Known paid spend; one or more campaign sources are stale.')};}
    }
    paid.cpc=S?liveCpc(selected||records,period):load;
    paid.paidPosts=S?paidPostReport(selected||records,period).metric:load;
    const header=subTabs(tabs,scope)+periodControls('home',{period:active},false);
    const figures=kpiStrip(paid,{page:'home',period:active,chartId:'home-chart'});
    const discordHeading=U.panelHead('Discord','discord','<a class="fv-control fv-home-discord-link" href="#discord/'+active+'">'+U.icon('discord',15)+'View Discord</a>').replace('<span>Discord</span>','<span class="fv-discord-heading">Discord <span class="fv-discord-scope" title="'+esc(discordScope(active,community))+'">'+esc(KPI_PERIODS.find(([k])=>k===active)[1])+'</span></span>');
    const discord='<section class="fv-panel fv-home-discord" aria-label="Discord">'+discordHeading+U.strip(discordMetrics(community,active,true),{cls:'fv-home-community-strip',ariaLabel:'Discord metrics'})+'</section>';
    const chart=dashboardChart(period,selected);
    // Only explicitly deduplicated aggregate attribution can populate global conversions.
    const aggregate=ov?.conversions?.deduplicated===true&&ov.conversions.liveOnly===true&&scope==='overview'?linkedOutcomes(ov.conversions):null;
    const outcomes=conversionsPanel(aggregate,active,aggregate?'':'No verified deduplicated cross-campaign creator attribution is connected.');
    const lower=dashboardLayout==='8'?discord+chart+outcomes:chart+outcomes+discord;
    return {title:'Dashboard',refreshLabel:'Refresh All',chipHtml:'<span class="fv-campaign-chip" aria-hidden="true">'+U.icon('home',15)+'</span>',updated:ov?.checkedAt,stale:!!(D.overviewStatus().error||ov?.stale),body:header+figures+lower+overviewNotice()};
  }
  // Weekly click reporting uses the same paid cohort as the finance ledger.
  // Event dates remain real dates. Earlier batches cannot reduce the CPC of
  // this week's spend merely because their links continue to receive traffic.
  function weeklyClickRecords(records,period){
    records=liveRecords(records,period).filter(x=>C.liveClickEligible(x.raw)&&hasTracking(x.raw)&&x.type!=='RT');
    if(!period)return records;
    return records.filter(x=>{
      const entry=liveFinanceEntry(x,period);
      if(!entry)return false;
      const spend=C.financeSpend([entry],period);
      return C.hasValue(spend)&&spend.value>0;
    });
  }
  function datedClicks(key,records,period=null){
    records=weeklyClickRecords(records,period);
    if(period&&!records.length)return [];
    if(key==='gta-vi'||key==='viral-qrts'||key==='louis-experiments')return shortIoDaily(gtaClickReport(D.gta()?.report),records);
    if(key==='guru-promotion')return [];
    const articles=key==='x-articles'||key.startsWith('added:');
    const source=articles?D.dashboard():D.of()?.report;
    const ready=articles?source?.activityReady:source?.ready;
    const campaign=D.campaign(articles?'x-articles':'of-terms');
    // Event history is a complete snapshot, not a cumulative list to append.
    const canonical=D.overview()?.clickHistoryVersion>=2;
    const candidates=[...(!canonical&&ready&&Array.isArray(source.activity)?[{rows:source.activity,at:source.checkedAt||source.raw?.checkedAt||'',rank:1}]:[]),
      ...(campaign?.clickHistoryReady&&Array.isArray(campaign.clickHistory)?[{rows:campaign.clickHistory,at:campaign.clickHistoryCheckedAt||'',rank:0}]:[])];
    const best=candidates.sort((a,b)=>(Date.parse(b.at)||0)-(Date.parse(a.at)||0)||b.rank-a.rank)[0];
    if(!best)return [];
    const accounts=new Map(records.filter(x=>x.type!=='RT'&&hasTracking(x.raw)&&!unattributedClicks(x.raw)&&x.raw.code).map(x=>[String(x.raw.code),x.account]));
    const byDay=new Map(),matched=best.rows.filter(r=>accounts.has(String(r.code||'')));
    for(const r of matched){if(!C.validDay(r.date))continue;const byName=byDay.get(r.date)||new Map();addContributor(byName,accounts.get(String(r.code)),r.clicks);byDay.set(r.date,byName);}
    const series=C.dailyEventSeries(matched,{days:14,now:reportNow()}).map(p=>({...p,contributors:contributorRows(byDay.get(p.week)||new Map())}));
    // Do not extend a previously checked snapshot with fabricated zero-click days.
    const checked=C.londonDay(best.at);
    return checked?series.filter(p=>p.week<=checked).map(p=>({...p,incomplete:p.incomplete||p.week===checked})):series;
  }
  function dashboardClickSources(records=null,period=null){
    const select=(name,build)=>weeklyClickRecords(records?records.filter(x=>x.parent===name&&hasTracking(x.raw)):build(),period);
    const sources=[['Short.io','gta-vi',select('GTA VI',gtaRecords)],['Article links','x-articles',select('X Articles',xaRecords)],['OF links','of-terms',select('OF Terms',ofRecords)],['Experiments Short.io','louis-experiments',select('Louis Experiments',experimentRecords)]];
    return sources.filter(([,key,rows])=>(key!=='louis-experiments'||D.campaign('louis-experiments'))&&(!period||rows.length>0)).map(([label,key,rows])=>[label,datedClicks(key,rows)]);
  }
  function datedClickMetric(series,from,to){
    const points=series.filter(p=>p.week>=from&&p.week<=to&&C.num(p.value)!==null);
    if(!points.length)return M.na('No verified dated clicks in this period.');
    const total=points.reduce((n,p)=>n+C.num(p.value),0);
    const expected=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
    const contributors=combineContributors(points);
    const extra=contributors.reduce((n,r)=>n+r.value,0)===total?{contributors}:{};
    return points.length<expected||points.some(p=>p.incomplete)?M.partial(total,'Recorded daily clicks only; some dates or link readings are incomplete.',extra):M.value(total,extra);
  }
  function dashboardChart(period,selected=null){
    const p=period||periodRange('this-week'),sources=dashboardClickSources(selected,p);
    const values=new Map();
    for(const [name,series] of sources)for(const p of series){const d=values.get(p.week)||{value:0,sources:[],byName:new Map(),incomplete:false};d.value+=p.value;d.sources.push(name+': '+C.full(p.value));addContributor(d.byName,contributorSource(name),p.value);d.incomplete||=p.incomplete===true;values.set(p.week,d);}
    const series=[...values].sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>({week:date,label:C.dayShort(date),range:C.dayLong(date),value:d.value,contributors:contributorRows(d.byName),incomplete:d.incomplete||d.sources.length<sources.length||date===C.londonDay(reportNow()),extra:d.sources.join(' · ')+'. Dated recorded clicks only; unavailable sources are excluded. Provider filtering differs.'}));
    const active=period?(period.from===C.weekStart(C.londonDay(reportNow()))?'this-week':'last-week'):'all-time';
    const records=selected||allPromotionRecords(),viewHistory=xHistory(records,{includeGuru:!selected,guruCutoff:p.to});
    const booked=paidPostReport(records,p),state=chartState('home','home-chart');
    if(state.measure==='published')state.measure='posts';
    const viewDays=C.reconcileDailyViews(C.dailySeries(viewHistory,{born:postBorn,days:21,now:reportNow()}).gained,C.periodViewMetric(viewHistory,p.from,p.to,{born:postBorn}),p).series;
    const chart=U.chartPanel({id:'home-chart',allowEmptyWeek:true,dailyRange:p,headerNote:dailyChartScope(active,p),measures:[{key:'clicks',label:'Daily Clicks',title:'Daily Clicks',series,period:'Day',weekFrom:p.from,unit:'Clicks'},{key:'gained',label:'Daily Views',title:'Daily Views',series:viewDays,period:'Day',weekFrom:p.from,unit:'Views',format:'compact',tipFormat:'count'},{key:'posts',label:'Live Posts',title:'Daily Live Posts',series:booked.series,period:'Day',weekFrom:p.from,unit:'Live Posts'}]},state);
    return chart;
  }
  function clickBreakdown(from,to,records=null){
    if(!from)return recordClickTotal(records||allPromotionRecords(),{byCampaign:true});
    if(records&&!records.some(x=>hasTracking(x.raw)))return M.na('No tracking links in this selection.');
    const s=summaries();if(!s)return M.loading();
    const get=k=>s.find(x=>x.key===k)?.clicks||M.na('Unavailable');
    const parts=from?dashboardClickSources(records,{from,to}).map(([name,series])=>[name,datedClickMetric(series,from,to)]):[['Short.io',get('gta-vi')],['Article links',get('x-articles')],['OF links',get('of-terms')],...(D.campaign('louis-experiments')?[['Experiments Short.io',get('louis-experiments')]]:[])];
    if(from&&!parts.length)return M.value(0,{reason:'No recorded paid tracked placements assigned to this reporting period.'});
    const known=parts.filter(([,m])=>C.hasValue(m));
    if(!known.length)return M.na('No verified click readings for this period.');
    const total=known.reduce((n,[,m])=>n+m.value,0);
    const reason=parts.map(([name,m])=>name+': '+(C.hasValue(m)?C.full(m.value):'not available')).join(' · ')+(from?'. Recorded clicks from live paid reporting-week placements.':'. Recorded clicks across separate campaign links; provider filtering differs.')+' This is not unique visitors or a human-only total.';
    const partial=known.length<parts.length||known.some(([,m])=>m.state==='partial'),detail=reason+(partial?' Only available readings are included.':'');
    const byName=new Map();for(const [name,m] of known)addContributor(byName,contributorSource(name),m.value);
    const contributors=contributorRows(byName);
    return known.some(([,m])=>m.state==='stale')?{state:'stale',value:total,reason:detail,contributors}:partial?M.partial(total,detail,{contributors}):M.value(total,{reason,contributors});
  }
  // CPC uses only live paid traffic.
  function dashboardCpc(period){
    return D.overview()?liveCpc(allPromotionRecords(),period):M.loading();
  }
  /* ---------- Home: This Week (owner, 26 Nov) ---------- */
  // UK week, Monday to today.
  const weekRange=ws=>{const we=C.addDays(ws,6);return C.dayShort(ws).split(' ')[0]+(ws.slice(5,7)===we.slice(5,7)?'':' '+C.dayShort(ws).split(' ')[1])+'–'+C.dayShort(we);};
  const postIdsOfRecord=x=>(x.raw.postUrls?.length?x.raw.postUrls:[x.raw.postUrl]).map(u=>C.postId(u)).filter(Boolean).map(String);
  // All campaigns use paid-only spend, with confirmed source reporting-week assignments.
  // Undated recorded costs use their persistent assumed reporting week.
  function periodTotals(from,to,records,financeOnly){
    const source=records||allPromotionRecords(),all=liveRecords(source,{from,to});
    const spend=paidSpend([...source,...(financeOnly||[])],{from,to});
    const history=xHistory(source,{includeGuru:!records,guruCutoff:to});
    return {clicks:records?M.na('Scoped clicks are calculated separately.'):clickBreakdown(from,to),
      spend,views:C.periodViewMetric(history,from,to,{born:postBorn}),
      posts:headlinePosts(all,{from,to},{includeGuru:!records,history}),paidPosts:paidPostReport(all,{from,to}).metric};
  }

  /* ---------- Home: Discord performance by period (This Week, Last Week, All Time) ---------- */
  // One presentation and one calculation for the Dashboard and dedicated Discord page.
  function discordMetrics(stats,period,dashboard=false){
    const memberMetrics=[metric('Members','users',stats.members,'count'),metric('Daily Growth','trend',stats.dailyGrowth,'signed'),metric(period==='all-time'?'Monthly Growth':'Weekly Growth','trend',stats.growth,'signed')];
    return [...memberMetrics,...(dashboard?[
      metric('Daily Clicks','graduation',stats.dailyCourseClicks,'signed'),
      metric('7-Day Clicks','graduation',stats.weeklyCourseClicks,'signed'),
      metric('30-Day Clicks','graduation',stats.monthlyCourseClicks,'signed')
    ]:[metric(period==='all-time'?'Total Course Clicks':'Weekly Course Clicks','graduation',stats.clicks)])];
  }
  function discordStats(ws,today,lws,lwe){
    const dd=D.discord(),members=dd.members,clicks=dd.clicks;
    const snaps=C.memberReadings(members).filter(h=>h.date<=today);
    const first=snaps[0],latest=snaps.at(-1);
    const began=first?' Member tracking began '+C.dayLong(first.date)+'.':'';
    const lastOnOrBefore=d=>snaps.filter(h=>h.date<=d).at(-1);
    const waiting=dd.loading||(!members&&!dd.error);
    const naM=r=>waiting?M.loading():M.na(r);
    // Members at the end of a period, and the change from the previous period's last snapshot (or from the first snapshot, if tracking began inside the period).
    // A missing observation is unknown, including periods before tracking began.
    const growthFallback=reason=>waiting?M.loading():M.na(reason);
    const byDate=new Map(snaps.map(h=>[h.date,h]));
    const dailyFor=end=>{
      if(!end)return growthFallback('No dated member reading in this period.');
      const previous=byDate.get(C.addDays(end.date,-1));
      if(!previous)return growthFallback('Daily growth needs a reading on '+C.dayLong(C.addDays(end.date,-1))+' and '+C.dayLong(end.date)+'. Missing days are not estimated.');
      const approximate=[end,previous].some(h=>h.source==='DISCORD_INVITE_APPROXIMATE');
      const reason='Member growth from '+C.dayLong(previous.date)+' to '+C.dayLong(end.date)+'. Not gross joins or a rolling 24-hour count.'+(end.source==='DISCORD_BOT_LIVE'?' Latest reading is live.':'')+(approximate?' Includes an approximate Discord invite snapshot.':'');
      return approximate?M.partial(end.memberCount-previous.memberCount,reason):M.value(end.memberCount-previous.memberCount,{reason});
    };
    const period=(from,to,isNow)=>{
      const end=lastOnOrBefore(to);
      if(!end||end.date<from){
        const unknown=naM('No member snapshot in this period.'+began);
        return {members:unknown,dailyGrowth:unknown,growth:unknown,startingMembers:unknown,growthFrom:'',growthTo:''};
      }
      const before=lastOnOrBefore(C.addDays(from,-1)),base=before||snaps.find(h=>h.date>=from&&h.date<=to);
      const reason=base?'Member growth between '+C.dayLong(base.date)+' and '+C.dayLong(end.date)+'. Not gross joins.':'Needs two member snapshots.';
      const partial=base&&(base.date!==C.addDays(from,-1)||end.date!==to);
      const growth=!base||base.date===end.date?growthFallback('Needs two member snapshots.'+began):
        partial?M.partial(end.memberCount-base.memberCount,reason+' Complete period boundaries are not recorded.'):M.value(end.memberCount-base.memberCount,{reason});
      return {members:M.value(end.memberCount,{reason:'Members at the latest verified snapshot in this period ('+C.dayLong(end.date)+').'}),
        dailyGrowth:dailyFor(end),growth,startingMembers:base?M.value(base.memberCount,{reason:'Starting snapshot: '+C.dayLong(base.date)+'.'}):growthFallback('No starting snapshot.'),
        growthFrom:C.hasValue(growth)?base.date:'',growthTo:C.hasValue(growth)?end.date:'',memberDate:end.date};
    };
    const days=clicks?.days&&typeof clicks.days==='object'?clicks.days:null;
    const clicksIn=(from,to)=>{
      if(!clicks)return dd.error?M.na('Course click counter is temporarily unavailable.'):M.loading();
      if(!days)return M.na('Daily course clicks are not available yet.');
      // Do not backfill the time before click tracking began.
      const entries=Object.entries(days).filter(([d,v])=>C.validDay(d)&&Number.isSafeInteger(v)&&v>=0).sort(([a],[b])=>a.localeCompare(b));
      const firstDay=entries[0]?.[0],checkedDay=clicks.checkedAt?C.londonDay(clicks.checkedAt):null;
      if(checkedDay&&from>checkedDay)return M.na('No course-click snapshot for this period yet.');
      if(!firstDay||to<firstDay)return M.na('No dated course click history in this period.');
      const end=checkedDay&&checkedDay<to?checkedDay:to;
      const n=entries.filter(([d])=>d>=from&&d<=end).reduce((a,[,v])=>a+v,0);
      const covered=C.num(clicks.daysTotal),total=C.num(clicks.total),gap=covered!==null&&total!==null&&covered<total;
      const range=C.dayLong(from)+' to '+C.dayLong(end)+'.';
      const reason='Course button clicks recorded '+range+' Not signups or enrolments.';
      const incomplete=(historical()&&total===null)||gap||firstDay>from||end<to||dd.error;
      return incomplete?M.partial(n,reason+' Only recorded dated clicks are included; complete period coverage is not verified.'):M.value(n,{reason});
    };
    // Dashboard click windows are nested UK calendar-day ranges ending at
    // the selected period cutoff, so month boundaries cannot reverse the totals.
    const clickWindows=end=>({
      dailyCourseClicks:clicksIn(end,end),
      weeklyCourseClicks:clicksIn(C.addDays(end,-6),end),
      monthlyCourseClicks:clicksIn(C.addDays(end,-29),end)
    });
    // Calendar month in Europe/London, measured from the last day of the previous
    // month. Never pass lifetime growth off as monthly growth.
    const monthStart=today.slice(0,7)+'-01',monthBoundary=C.addDays(monthStart,-1);
    const monthBase=byDate.get(monthBoundary)||snaps.find(h=>h.date>=monthStart);
    const monthHasPair=!!(monthBase&&latest&&latest.date>=monthStart&&latest.date>monthBase.date);
    const monthReason=monthHasPair?'Net member growth for the current calendar month, measured from '+C.dayLong(monthBase.date)+' to '+C.dayLong(latest.date)+'. Not gross joins.':'';
    const monthPartial=monthHasPair&&(monthBase.date!==monthBoundary||latest.date!==today||[monthBase,latest].some(h=>h.source==='DISCORD_INVITE_APPROXIMATE'));
    const monthlyGrowth=monthHasPair?(monthPartial?M.partial(latest.memberCount-monthBase.memberCount,monthReason+' Full month-to-date coverage is not verified.'):M.value(latest.memberCount-monthBase.memberCount,{reason:monthReason})):M.na('Monthly growth needs a previous-month closing snapshot and a current-month reading, or two readings within this month.',{strictMissing:true,displayDash:true});
    const recent=C.num(clicks?.last7Days);
    return {
      week:{...period(ws,today,true),...clickWindows(today),clicks:clicksIn(ws,today)},
      last:{...period(lws,lwe,false),...clickWindows(lwe),clicks:clicksIn(lws,lwe)},
      all:{...clickWindows(today),members:latest?M.value(latest.memberCount,{reason:'Latest verified member count ('+C.dayLong(latest.date)+').'}):naM('Member count unavailable.'),growth:monthlyGrowth,
        dailyGrowth:dailyFor(latest),startingMembers:monthBase?M.value(monthBase.memberCount,{reason:'Monthly baseline: '+C.dayLong(monthBase.date)+'.'}):naM('No monthly baseline.'),
        growthFrom:C.hasValue(monthlyGrowth)?monthBase.date:'',growthTo:C.hasValue(monthlyGrowth)?latest.date:'',memberDate:latest?.date||'',
        clicks:clicks?M.value(clicks.total,{reason:'All course button clicks since the counter was enabled. Not signups or enrolments.'+(recent!==null?' Last 7 days: '+C.full(recent)+'.':'')}):clicksIn('','')}
    };
  }
  function discordDateRange(from,to){
    if(!from||!to)return '';
    if(from===to)return C.dayShort(from);
    return from.slice(0,7)===to.slice(0,7)?C.dayShort(from).split(' ')[0]+'–'+C.dayShort(to):C.dayShort(from)+'–'+C.dayShort(to);
  }
  function discordScope(active,stats){
    const label=KPI_PERIODS.find(([key])=>key===active)?.[1]||'This Week',period=periodRange(active);
    if(!period)return label+(stats.growthFrom?' · Monthly growth '+discordDateRange(stats.growthFrom,stats.growthTo):' · Monthly growth unavailable');
    const span=discordDateRange(period.from,period.to);
    const partial=stats.growthFrom&&(stats.growthFrom!==C.addDays(period.from,-1)||stats.growthTo!==period.to);
    return label+' · '+span+(partial?' · Growth '+discordDateRange(stats.growthFrom,stats.growthTo):'');
  }
  function homeDetail(r){
    const b=r.budget;
    return U.detailGrid([
      b?['Budget',U.value(b.budget,'money')]:null,
      b?['Planned',U.value(M.value((r.planned||0)+(C.num(r.committed)||0)),'money')]:null,
      b?['Remaining',U.value(b.remaining,'money')]:null,
      ['CPM',C.hasValue(r.cpm)?esc(C.money(r.cpm.value)):''],
      ['Click Source',r.clicks?.provider?esc(r.clicks.provider):''],
      r.key==='gta-vi'&&r.clicks?.allTime!==undefined?['All-Time Clicks',esc(C.full(r.clicks.allTime))]:null,
      ['Coverage',r.views?.posts?esc(C.full(r.views.measured)+' of '+C.full(r.views.posts)+' live posts measured'):''],
      ['Source Updated',r.verifiedAt?esc(C.stamp(r.verifiedAt)):''],
      ['KYC',C.hasValue(r.kyc)?U.value(r.kyc):''],['Earning Creators',C.hasValue(r.earning)?U.value(r.earning):'']
    ].filter(Boolean))+(r.warnings.length?'<p class="fv-detail-note">'+r.warnings.map(esc).join(' ')+'</p>':'');
  }
  function netGrowth(members){
    const h=C.memberReadings(members);
    if(!members)return M.loading();
    if(h.length<2||h[0].date===h.at(-1).date)return M.na('Member Growth needs two dated daily snapshots. '+(h.length?'Snapshots began '+C.dayLong(h[0].date)+'.':'No snapshot recorded yet.'));
    return M.value(h.at(-1).memberCount-h[0].memberCount,{reason:'Change in members between the snapshots of '+C.dayLong(h[0].date)+' and '+C.dayLong(h.at(-1).date)+'. Not gross joins.'});
  }

  function discordPage(st){
    ensure('discord');
    const dd=D.discord(),members=dd.members,clicks=dd.clicks;
    const active=selectedPeriod('discord',st),todayUK=C.londonDay(reportNow()),startUK=C.weekStart(todayUK);
    const periodStats=discordStats(startUK,todayUK,C.addDays(startUK,-7),C.addDays(startUK,-1));
    const scoped=active==='all-time'?periodStats.all:active==='last-week'?periodStats.last:periodStats.week;
    const strip=U.strip(discordMetrics(scoped,active));
    const chartPeriod=periodRange(active)||{from:startUK,to:todayUK};
    const chartScope=dailyChartScope(active,chartPeriod);
    // The last four weeks that have snapshots. Earlier weeks are never back-filled.
    const readings=C.memberReadings(members),weeks=C.recentWeeks(readings,4,reportNow());
    const netSeries=weeks.filter(w=>w.value!==null);
    // Daily member growth: change between snapshots on consecutive UK days (last 14 days). Negative days are real.
    const byDay=new Map(readings.map(h=>[h.date,h.memberCount]));
    const today=C.londonDay(reportNow());
    const dailyMembers=readings.map(h=>({week:h.date,label:C.dayShort(h.date),range:C.dayLong(h.date),value:h.memberCount,incomplete:h.date===today||h.source==='DISCORD_INVITE_APPROXIMATE'})).slice(-21);
    const dailyNet=[...byDay].filter(([d])=>byDay.has(C.addDays(d,-1))).map(([d,v])=>({week:d,label:C.dayShort(d),range:C.dayLong(d),value:v-byDay.get(C.addDays(d,-1)),incomplete:d===today})).slice(-14);
    const courseSeries=C.eventSeries(Object.entries(clicks?.days||{}).map(([date,clicks])=>({date,clicks})),{now:reportNow()});
    const courseByWeek=new Map(courseSeries.map(p=>[p.week,p]));
    const dailyCourse=C.dailyEventSeries(Object.entries(clicks?.days||{}).map(([date,clicks])=>({date,clicks})),{now:reportNow()});
    const chart=campaignChart(U.chartPanel({id:'discord-chart',allowEmptyWeek:true,dailyRange:chartPeriod,headerNote:chartScope,measures:[
      {key:'daily',label:'Daily Growth',title:'Daily Member Growth',series:dailyNet,period:'Day',weekFrom:chartPeriod.from,format:'signed',unit:'Member Growth'},
      {key:'members',label:'Members',title:'Daily Members',series:dailyMembers,period:'Day',weekFrom:chartPeriod.from,unit:'Members',tipFormat:'count'},
      {key:'course',label:'Course Clicks',title:'Daily Course Clicks',series:dailyCourse,period:'Day',weekFrom:chartPeriod.from,unit:'Course Clicks'},
      // Owner (26 Nov): "Weekly X" naming, matching OF Terms' "Weekly Clicks"; no table view (line/bar only, per every other chart).

    ].filter(Boolean)},chartState('discord','discord-chart')),'Daily Member Growth');
    const ts=tableState('discord','discord-table');if(!ts.sort)ts.sort={key:'week',dir:-1};
    const table=U.tablePanel({id:'discord-table',title:'Weekly History',reserveEmpty:true,icon:'users',dropEmptyRows:true,hideEmpty:false,search:true,searchPlaceholder:'Search weeks',searchText:r=>r.range,cls:'is-list is-discord-history',empty:'No verified weekly history',
      rows:weeks.slice().reverse(),rowKey:r=>r.week,
      columns:[
        {key:'week',label:'Week',type:'name',html:r=>esc(r.range)+(r.incomplete?' (in progress)':''),sort:r=>r.week},
        {key:'end',label:'Members',get:r=>r.end===null?M.na('No snapshot this week.'):M.value(r.end)},
        {key:'net',label:'Weekly Growth',format:'signed',get:r=>r.value===null?M.na('Needs the previous week’s snapshot.'):M.value(r.value)},
        {key:'course',label:'Course Clicks',get:r=>courseByWeek.has(r.week)?M.value(courseByWeek.get(r.week).value):M.na('No dated course history in this week.')}
      ]},ts);
    // Owner (26 Nov): a short line saying what this page actually tracks, and the Weekly Stats table (previously built but never shown).
    const intro='<p class="fv-filter-note">'+U.icon('discord',14)+'<span>How the Fanvue Academy community is growing: member count, net new members, and clicks on the free course button.</span></p>';
    return {title:'Discord',chipHtml:'<span class="fv-campaign-chip" style="background:#5865F2" aria-hidden="true">'+U.icon('discord',15)+'</span>',refreshLabel:'Refresh',updated:members?.checkedAt||clicks?.checkedAt,stale:!!dd.error,body:periodControls('discord',st,true,periodStats)+strip+chart+conversionsPanel(linkedOutcomes(D.campaign('discord')),active)+table};
  }

  /* X Articles: every article redirect leads to the Fanvue partner (affiliates) page, so all
     verified placements are Partner Articles. RTs without a matched original stay under X Articles. */
  const articleGroup=r=>/fanvue\.com\/pages\/affiliates/i.test(r.destinationUrl||'')||/\/[rs]\/A\d+/i.test(r.trackingUrl||'')?'Partner Articles':'X Articles';
  /* ---------- shared record builders (campaign pages and Accounts use the same records) ---------- */
  function xaRecords(){
    const xa=D.campaign('x-articles'),rt=D.campaign('article-rts');
    return [
      ...(xa?.rows||[]).filter(isBooking).map(r=>xRecord(r,{campaign:articleGroup(r),parent:'X Articles',type:'article',clicks:r=>C.num(r.clicks)===null?M.na('Click storage unavailable.'):M.value(r.clicks,{reason:'Site redirect clicks (/r/ and /s/ links).'})})),
      ...(rt?.rows||[]).filter(isBooking).map(r=>xRecord(r,{campaign:'X Articles',parent:'X Articles',type:'rt',ownLink:false,views:()=>M.na('RT impressions are not measured; the original post’s views are in the details.'),clicks:()=>M.na('Paid RTs have no tracked link.')}))
    ];
  }
  const gtaClicks=r=>{const v=C.num(r.clicks);if(v!==null)return M.value(v,{reason:'Short.io human clicks since publication.'});return M.na(r.clickError||(r.trackingUrl?(r.posted?'No post-publication reading yet.':'Not live yet.'):'No tracking link in the source sheet.'));};
  function gtaRecords(){
    const qr=D.campaign('gta-qrts'),og=D.campaign('gta-originals'),mq=D.campaign('gta-mandy');
    return [
      ...(og?.rows||[]).filter(isBooking).map(r=>xRecord(r,{campaign:gtaGroup(r),parent:'GTA VI',type:'post',clicks:gtaClicks})),
      ...(qr?.rows||[]).filter(isBooking).map(r=>xRecord(r,{campaign:gtaGroup(r),parent:'GTA VI',type:'qrt',clicks:gtaClicks})),
      ...(mq?.rows||[]).filter(isBooking).map(r=>xRecord(r,{campaign:gtaGroup(r),parent:'GTA VI',type:'qrt',clicks:gtaClicks})),
      ...igSpendRecords()
    ];
  }
  // Instagram placements are visible listings and contribute spend once; no fabricated traffic metrics.
  function igSpendRecords(){
    return (D.campaign('gta-instagram')?.rows||[]).filter(isBooking).map(r=>xRecord(r,{campaign:gtaGroup(r),parent:'GTA VI',platform:'Instagram',type:r.format||'post',ownLink:false,
      views:()=>M.na('Instagram views are not measured.'),clicks:()=>M.na('No tracked link for this placement.')}));
  }
  const ofRecords=()=>(D.campaign('of-terms')?.rows||[]).filter(isBooking).map(r=>xRecord(r,{campaign:'OF Terms',parent:'OF Terms',type:r.type||r.format||'post',clicks:r=>C.num(r.clicks)===null?M.na('No /of/ link events recorded.'):M.value(r.clicks,{reason:'Events on the /of/ tracking link.'})}));
  const guruRecords=()=>(D.campaign('guru-rts')?.paidReposts||[]).map(r=>xRecord(r,{campaign:'Guru RTs',parent:'Guru RTs',type:'rt',ownLink:false,
    views:()=>M.na('RT impressions are not measured. The original post’s views are in its group.'),clicks:()=>M.na('Paid RTs have no tracked link.')}));

  const experimentRecords=()=>(D.campaign('louis-experiments')?.rows||[]).map(r=>xRecord(r,{campaign:'Louis Experiments',parent:'Louis Experiments',type:r.format||'post',clicks:gtaClicks}));
  const allPromotionRecords=()=>[...xaRecords(),...gtaRecords(),...ofRecords(),...guruRecords(),...experimentRecords()];

  /* ---------- campaign subpages ---------- */
  // Each campaign page opens on an Overview (totals, chart and one summary row per group).
  // Every group has its own tab with its own KPIs, chart and placement table.
  function subTabs(tabs,active){
    return '<nav class="fv-segments fv-subnav" aria-label="Campaign sections">'+tabs.map(t=>'<button type="button" data-view="'+esc(t.key)+'"'+' aria-pressed="'+(t.key===active)+'"'+(t.key===active?' aria-current="page"':'')+'>'+esc(t.label)+(t.n!==undefined?'<span class="fv-subnav-n">'+esc(C.full(t.n))+'</span>':'')+'</button>').join('')+'</nav>';
  }
  const KPI_PERIODS=[['all-time','All Time'],['this-week','This Week'],['last-week','Last Week']];
  const defaultPeriod=()=> 'all-time';
  const selectedPeriod=(page,st={})=>KPI_PERIODS.some(([k])=>k===st.period)?st.period:pageState(page).period||defaultPeriod(page);
  function periodRange(active){
    if(active==='all-time')return null;
    const today=C.londonDay(reportNow()),ws=C.weekStart(today);
    return active==='last-week'?{from:C.addDays(ws,-7),to:C.addDays(ws,-1)}:{from:ws,to:today};
  }
  // One explicit week and cutoff shared by every daily chart measure.
  // All Time retains live lifetime cards; its compact daily chart shows This Week.
  function dailyChartScope(active,range){
    return {text:active==='last-week'?'Last Week':'This Week',
      detail:C.dayLong(range.from)+' – '+C.dayLong(range.to)+(active==='all-time'?' · Weekly chart; headline metrics are all time.':' · Selected reporting period.')};
  }
  function periodControls(page,st={},only=true,discordPeriods=null){
    const active=selectedPeriod(page,st);
    return (only?overviewTabs():'')+'<nav class="fv-segments fv-kpi-periods" aria-label="KPI reporting period">'+KPI_PERIODS.map(([key,label])=>{
      const s=discordPeriods&&(key==='all-time'?discordPeriods.all:key==='last-week'?discordPeriods.last:discordPeriods.week);
      return '<button type="button" data-period="'+key+'"'+' aria-pressed="'+(active===key)+'"'+(discordPeriods?' title="'+esc(discordScope(key,s))+'"':'')+'>'+label+'</button>';
    }).join('')+'</nav>';
  }
  function scopedViews(history,period){
    return C.periodViewMetric(history,period.from,period.to,{born:postBorn});
  }
  function paidDay(row){
    const e=C.financeEntry(row);
    const day=e?.reportingWeek||e?.day||e?.assumedDay||'';
    return day&&(e?.noSpendWeeks||[]).includes(C.weekStart(day))?'':day;
  }
  // A pre-launch zero is valid only if the connected group has known published
  // posts, every published post is demonstrably later than the reporting window,
  // and there are no ambiguous publication records. No historical estimates.
  function beforeLaunch(records,period){
    const own=records.filter(x=>x.type!=='RT'&&x.platform==='X');
    const published=own.filter(x=>x.raw.posted===true);
    return published.length>0&&own.every(x=>x.raw.posted===true||x.raw.posted===false)&&published.every(x=>{
      const id=C.postId(x.raw.postUrl),at=id?postBorn(id):null;
      return !x.raw.identityAmbiguous&&Number.isFinite(at)&&at>0&&C.londonDay(at)>period.to;
    });
  }
  function scopedKpis(page,st,allTime,records,{finance=[],history,sourceKey=page}={}){
    const active=selectedPeriod(page,st),period=periodRange(active);
    if(!allTime)return allTime;
    const spend=spendFor(page,active,[...records,...finance],period);
    records=liveRecords(records,period);
    if(!period){
      return {...allTime,...xKpis(records),spend,posts:headlinePosts(records,null,{history}),paidPosts:paidPostReport(records,null).metric};
    }
    const t=periodTotals(period.from,period.to,records,finance);
    const cohort=weeklyClickRecords(records,period);
    const clicks=cohort.length?datedClickMetric(datedClicks(sourceKey,cohort),period.from,period.to):M.value(0,{reason:'No recorded paid tracked placements assigned to this reporting period.'}),views=history?scopedViews(history,period):t.views;
    const preLaunch=!records.some(x=>x.type==='RT')&&beforeLaunch(records,period),zero=()=>M.value(0,{reason:'Verified publication dates are after this reporting period; no live posts in this period.'});
    const resolvedClicks=!records.some(x=>hasTracking(x.raw))?M.na('No tracking links in this selection.'):preLaunch&&!C.hasValue(clicks)?zero():clicks;
    return {spend,views:preLaunch&&!C.hasValue(views)?zero():views,clicks:resolvedClicks,cpc:liveCpc(records,period,sourceKey),posts:t.posts,paidPosts:t.paidPosts};
  }
  function scopedRtKpis(page,st,records,history,allViews,allPosts){
    const period=periodRange(selectedPeriod(page,st)),total=xKpis(records);
    if(!period)return {rts:M.value(records.filter(actualPaid).reduce((n,x)=>n+(C.num(x.raw.purchasedPosts)||1),0)),views:allViews,spend:total.spend,posts:M.value(allPosts)};
    const paid=records.filter(x=>{const d=paidDay(x.raw);return actualPaid(x)&&d&&d>=period.from&&d<=period.to;});
    const excluded=x=>{const e=financeEntry(x);return (e?.noSpendWeeks||[]).includes(C.weekStart(period.from))&&C.weekStart(period.from)===C.weekStart(period.to);};
    const missing=records.some(x=>actualPaid(x)&&!paidDay(x.raw)&&!excluded(x)),ids=new Set(paid.map(x=>C.postId(x.raw.sourcePostUrl||x.raw.postUrl)).filter(Boolean));
    const metricCount=(n)=>missing?(paid.length?M.partial(n,'Only RT bookings with verified payment dates are included.'):M.na('Payment dates are not recorded for these RTs.')):M.value(n);
    return {rts:metricCount(paid.reduce((n,x)=>n+(C.num(x.raw.purchasedPosts)||1),0)),views:scopedViews(history,period),spend:periodTotals(period.from,period.to,records,[]).spend,posts:metricCount(ids.size)};
  }
  const overviewTabs=()=>'<div class="fv-view-slot"><span>Overview</span></div>';
  const campaignChart=(chart,title='Daily Clicks')=>chart||U.chartPanel({id:'empty-week-chart',allowEmptyWeek:true,measures:[{key:'empty',label:title,title,period:'Day',series:[],unit:title}]},{});
  const pickTab=(view,tabs,alias={})=>{const v=alias[view]||view;return tabs.some(t=>t.key===v)?v:'overview';};
  const livePostCount=records=>{const ids=new Set();let noLink=0;
    for(const x of records){if(x.live!==true)continue;const l=(x.raw.postUrls?.length?x.raw.postUrls:[x.link]).map(u=>C.postId(u)).filter(Boolean);if(l.length)l.forEach(i=>ids.add(i));else noLink++;}
    return ids.size+noLink;};
  const summaryRow=(key,name,records,extra={})=>({key,name,view:key,records,placements:records.length,live:livePostCount(records),k:{...xKpis(records),spend:paidSpend(records)},...extra});
  // One row per group: the four KPIs plus placements and live posts. The name opens that group's tab.
  function summaryTable(page,id,{title,icon,nameLabel='Group',rows,empty}){
    return U.tablePanel({id,title,icon,rows,rowKey:r=>r.key,rowLabel:r=>r.name,minWidth:760,empty,hideEmpty:false,cls:'is-summary',
      columns:[
        {key:'name',label:nameLabel,type:'name',html:r=>'<span class="fv-name">'+U.marker(r.icon||icon,'',{plain:true})+(r.view?'<a class="fv-sub-link" href="#'+esc(page+'/'+r.view)+'">'+esc(r.name)+'</a>':'<span>'+esc(r.name)+'</span>')+'</span>',sort:r=>r.name.toLowerCase()},
        {key:'placements',label:'Placements',type:'count',get:r=>r.placements},
        {key:'live',label:'Live Posts',type:'count',get:r=>r.live},
        {key:'spend',label:'Paid Spend',format:'moneyShort',get:r=>r.k.spend},
        {key:'views',label:'Views',get:r=>r.k.views},
        {key:'clicks',label:'Clicks',get:r=>r.k.clicks},
        {key:'cpc',label:'CPC',format:'money',get:r=>r.k.cpc}
      ]},tableState(page,id));
  }
  // Views chart from dated per-post readings (last 14 UK days): views gained each day.
  // Owner (25 Nov): graphs show per-period figures only; totals stay as numbers in the KPI strip.
  // A post's first reading is its starting point, never counted as one day's gain.
  // A publication count and view-gain breakdown share the exact post IDs and
  // dated readings used by the headline view metric. Never infer RT impressions.
  // Count paid Guru RT placements once per sheet booking, never per original.
  // The owner-confirmed reporting week takes precedence over source timestamps.
  function guruRtPlacements(records,period,{allTime=false}={}){
    const seen=new Set(),out=[];
    for(const x of records||[]){
      if(x.type!=='RT'||x.parent!=='Guru RTs'||!liveRecord(x,allTime?null:period))continue;
      const r=x.raw,e=liveFinanceEntry(x,allTime?null:period),key=e?.key||rowKeyOf(r),day=paidDay(r);
      if(seen.has(key))continue;seen.add(key);
      if(!allTime&&(!day||day<period.from||day>period.to))continue;
      const qty=C.num(r.purchasedPosts),quantity=Number.isSafeInteger(qty)&&qty>0?qty:1;
      const actualDate=e?.reportingWeek?'':day;
      out.push({id:'guru-rt:'+key,account:x.account,url:r.sourcePostUrl||r.postUrl||'',published:'',reportingWeek:e?.reportingWeek||'',countDay:actualDate,quantity,rt:true,paid:true,original:false,spend:e?.cost??null,gain:M.na('Individual RT views are not tracked.'),ending:M.na('Individual RT views are not tracked.')});
    }
    return out;
  }
  function postReport(records,history,period,{includeGuru=false,allTime=false,paidOnly=true,originalOnly=false,guruRtOnly=false}={}){
    const by=new Map(),readings=new Map(),today=C.londonDay(reportNow());
    // A confirmed campaign week controls reporting of published placements,
    // not their real publication timestamps or the timing of view readings.
    const add=(id,url,account,original=false,paid=false,reportingWeek='',publishedOverride='')=>{
      id=String(id||'');const at=postBorn(id),published=publishedOverride||(at?C.londonDay(at):'');
      const reportDay=reportingWeek||published;
      if(!reportDay||published>today||reportDay>today||(reportDay>period.to&&(!published||published>period.to)))return;
      const previous=by.get(id);
      if(!previous||previous.original&&!original)by.set(id,{id,url:C.safeUrl(url)?url:/^\d{15,20}$/.test(id)?'https://x.com/i/status/'+id:'',account:account||'Original post',original,published,reportingWeek,paid:paid||previous?.paid||false});
      else if(paid){previous.paid=true;if(reportingWeek&&!previous.reportingWeek)previous.reportingWeek=reportingWeek;}
    };
    const addRecord=(r,account,original=false)=>{
      if(r.posted!==true)return;
      const reportingWeek=original?'':window.FanvuePaymentDates?.ownerReportingWeek(r)||'';
      const eligible=!original&&C.isPaidPlacement(r);
      const urls=original?[r.sourcePostUrl||r.postUrl]:(r.postUrls?.length?r.postUrls:[r.postUrl]);
      let identified=false;
      for(const url of urls){
        const id=C.postId(url);if(!id)continue;identified=true;
        let name=account;
        if(original){try{name=new URL(url).pathname.split('/')[1]||'Original post';}catch{name='Original post';}}
        add(id,url,name,original,eligible,reportingWeek);
      }
      if(!original)for(const id of Object.keys(r.postViews||{})){identified=true;add(id,'https://x.com/i/status/'+id,account,false,eligible,reportingWeek);}
      // A posted checkbox in a specifically assigned source tab is publication
      // evidence even when its exact day/link is missing. Never count a plan.
      if(!identified&&reportingWeek&&eligible&&r.sourceTab&&r.sourceRow){
        const actual=C.londonDay(r.postedAt)||'';
        add('sheet:'+r.sourceTab+':'+r.sourceRow,'',account,false,true,reportingWeek,actual);
      }
    };
    for(const x of liveRecords(records,allTime?null:period)){if(x.platform!=='X')continue;if(x.type==='RT'){addRecord(x.raw,x.account,true);}else addRecord(x.raw,x.account);}
    if(includeGuru)for(const r of guruOriginals(records,period.to))addRecord(r,r.publisher||r.handle,true);
    for(const h of history||[]){
      const id=String(h.id||'');if(!id||!h.at||C.num(h.views)===null)continue;
      if(!by.has(id))add(id,'https://x.com/i/status/'+id,'Original post',true);
      if(!readings.has(id))readings.set(id,[]);readings.get(id).push(h);
    }
    const rows=[...by.values()].map(r=>{
      const h=(readings.get(r.id)||[]).filter(x=>C.londonDay(x.at)<=period.to).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
      const ending=h.length?M.value(C.num(h.at(-1).views),{reason:'Latest verified reading on or before '+period.to}):M.na('No verified reading by the end of this period.',{label:'No history'});
      const gain=allTime?ending:C.periodViewMetric(h,period.from,period.to,{born:postBorn});
      return {...r,gain,ending};
    });
    const rtRows=originalOnly?[]:guruRtPlacements(records,period,{allTime});
    const counted=guruRtOnly?[]:rows.filter(r=>originalOnly?r.original:!r.original&&(!paidOnly||r.paid));
    const inPeriod=r=>{const day=allTime?r.published||r.reportingWeek:r.reportingWeek||r.published;return !!day&&day>=period.from&&day<=period.to;};
    const countedInPeriod=counted.filter(inPeriod);
    const rtCount=rtRows.reduce((n,r)=>n+r.quantity,0),published=countedInPeriod.length+rtCount;
    const measured=rows.filter(r=>C.hasValue(r.gain)),total=measured.reduce((n,r)=>n+r.gain.value,0);
    const series=[];
    // If there is no verified post identity, keep the graph unavailable, not zero.
    if(!allTime&&(guruRtOnly||rtRows.length||by.size||(records||[]).some(x=>x.platform==='X'&&x.raw.posted===false)))for(let day=period.from;day<=period.to;day=C.addDays(day,1)){
      const n=countedInPeriod.filter(r=>r.published===day).length+rtRows.filter(r=>r.countDay===day).reduce((n,r)=>n+r.quantity,0);
      series.push({week:day,label:C.dayShort(day),range:C.dayLong(day),value:n,incomplete:day===today,extra:guruRtOnly?'Paid RTs with a recorded payment date.':originalOnly?'Original promoted X posts published on this day.':'Published campaign posts and paid Guru RTs counted on this date.'});
    }
    // An assigned-week post with a different or unknown actual date belongs in
    // the headline, but must not be plotted on an invented publication day.
    const assigned=allTime?0:countedInPeriod.filter(r=>!r.published||r.published<period.from||r.published>period.to).length+rtRows.filter(r=>!r.countDay).reduce((n,r)=>n+r.quantity,0);
    if(assigned)series.push({week:'assigned',label:'Assigned week',range:'Confirmed reporting week',value:assigned,extra:'Published campaign posts and paid Guru RTs assigned to this week without a matching exact day.'});
    const selectedIds=new Set(countedInPeriod.map(r=>r.id));
    return {rows:guruRtOnly?rtRows:[...rows.map(r=>({...r,count:selectedIds.has(r.id)?1:0})),...rtRows],published,measured:measured.length,total,series,originalOnly,guruRtOnly,rtCount};
  }
  // Paid post purchases and actual publications are different measurements.
  // Use the same finance identities and reporting weeks as spend; never infer
  // payment dates from publication dates, and never count unpaid/planned rows.
  function paidPostReport(records,period,{liveOnly=true}={}){
    const seen=new Set(),rows=[];let unknown=0;
    for(const x of records||[]){
      if(liveOnly?!liveRecord(x,period):!actualPaid(x))continue;
      const r=x.raw,e=liveOnly?liveFinanceEntry(x,period):financeEntry(x);if(!e)continue;
      if(e.key){if(seen.has(e.key))continue;seen.add(e.key);}
      const day=e.reportingWeek||e.day||e.assumedDay||'';
      const excluded=d=>d&&(e.noSpendWeeks||[]).includes(C.weekStart(d));
      if(period){
        const entirelyExcluded=C.weekStart(period.from)===C.weekStart(period.to)&&excluded(period.from);
        if(entirelyExcluded||(!day&&e.knownBefore&&period.from>=e.knownBefore))continue;
        if(!day){unknown++;continue;}
        if(day<period.from||day>period.to||excluded(day))continue;
      }
      const purchased=C.num(r.purchasedPosts??r.packageTarget);
      const quantity=liveOnly?liveQuantity(x,period):Number.isSafeInteger(purchased)&&purchased>0?purchased:1;if(!quantity)continue;
      rows.push({id:e.key||rowKeyOf(r)+'|'+rows.length,account:x.account,quantity,day:e.reportingWeek?'':day,reportingWeek:e.reportingWeek||'',cost:e.cost,rt:x.type==='RT',posted:r.posted===true,link:x.link||'',assumed:!e.reportingWeek&&!e.day&&!!e.assumedDay});
    }
    const total=rows.reduce((n,r)=>n+r.quantity,0),series=[];
    const reason=liveOnly?'Published paid placements only; reply packages count delivered replies. Reporting weeks are unchanged.':'Confirmed paid bookings, not a claim of verified repost delivery.';
    const metric=unknown?(rows.length?M.partial(total,reason+' '+unknown+' paid bookings have no usable payment reporting date.'):M.na(reason+' '+unknown+' paid bookings have no usable payment reporting date.')):M.value(total,{reason});
    if(period){
      for(let day=period.from;day<=period.to;day=C.addDays(day,1)){
        const n=rows.filter(r=>r.day===day).reduce((n,r)=>n+r.quantity,0);
        series.push({week:day,label:C.dayShort(day),range:C.dayLong(day),value:n,incomplete:day===C.londonDay(reportNow()),extra:(liveOnly?'Live':'Paid')+' placements assigned to this date.'});
      }
      const assigned=rows.filter(r=>!r.day).reduce((n,r)=>n+r.quantity,0);
      if(assigned)series.push({week:'assigned',label:'Assigned week',range:'Confirmed reporting week',value:assigned,extra:(liveOnly?'Live':'Paid')+' placements assigned to this reporting week.'});
    }
    return {rows,total,metric,series,unknown,liveOnly};
  }
  function paidPostsPanel(page,id,report,period){
    const ts=tableState(page,id+'-posts');if(!ts.sort||!['account','quantity','date','spend'].includes(ts.sort.key))ts.sort={key:'quantity',dir:-1};
    const label=!period?'All Time':period.from===C.weekStart(C.londonDay(reportNow()))?'This Week':'Last Week';
    const note='<p class="fv-filter-note">'+C.full(report.total)+' live posts / RTs</p>';
    return note+U.tablePanel({id:id+'-posts',title:'Live Post Breakdown · '+label,icon:'doc',rows:report.rows,rowKey:r=>r.id,rowLabel:r=>r.account,search:true,searchText:r=>r.account,cls:'is-list is-placement-list',reserveEmpty:true,hideEmpty:false,minWidth:760,empty:'No live posts in this period.',columns:[
      {key:'account',label:'Account',type:'name',html:r=>accountName({publisher:r.account}),sort:r=>r.account.toLowerCase()},
      {key:'quantity',label:'Count',get:r=>M.value(r.quantity)},
      {key:'date',label:'Payment / Week',type:'text',html:r=>r.reportingWeek?esc(C.weekLabel(r.reportingWeek)):r.day?esc(C.dayShort(r.day)+' '+r.day.slice(0,4))+(r.assumed?' (assigned)':''):dash('No verified date.'),sort:r=>r.reportingWeek||r.day},
      {key:'spend',label:report.liveOnly?(period?.from===C.weekStart(C.londonDay(reportNow()))?'Live Spend':'Delivered Cost'):'Paid Spend',format:'money',get:r=>r.cost===null?M.na('Cost missing.'):M.value(r.cost)},
      {key:'post',label:'Post',type:'link',html:r=>r.link?U.extLink(r.link,'Open post',{iconOnly:true}):dash('No verified post link.')}
    ]},ts);
  }
  const lifetimeRange=()=>({from:'2006-03-21',to:C.londonDay(reportNow())});
  function headlinePosts(records,period,{history,includeGuru=false}={}){
    const report=postReport(records,history||xHistory(records,{includeGuru}),period||lifetimeRange(),{includeGuru,allTime:!period});
    const unknown=records.some(x=>x.platform==='X'&&x.type!=='RT'&&actualPaid(x)&&x.raw.posted===true&&!postIdsOfRecord(x).length&&!Object.keys(x.raw.postViews||{}).length);
    const reason='Distinct published campaign posts '+(period?'in the selected reporting week; confirmed source-tab assignments take precedence over original publication dates':'across all time')+'. Unpublished plans are excluded. Paid Guru RTs count once per placement on the Dashboard; other RTs do not count as new posts.';
    return unknown?M.partial(report.published,reason+' Some published rows have no verified post identity.'):M.value(report.published,{reason});
  }
  function postsPanel(page,id,report,period,{allTime=false}={}){
    const ts=tableState(page,id+'-posts');if(!ts.sort)ts.sort={key:'gained',dir:-1};
    const label=allTime?'All Time':period.from===C.weekStart(C.londonDay(reportNow()))?'This Week':'Last Week';
    const note=report.guruRtOnly?'<p class="fv-filter-note">'+C.full(report.published)+' paid RTs · Individual RT views are not tracked.</p>':'<p class="fv-filter-note">'+C.full(report.published)+ (report.rtCount?' posts / RTs':report.originalOnly?(allTime?' original posts':' new original posts'):(allTime?' campaign posts':' new campaign posts'))+' · '+C.full(report.measured)+' of '+C.full(report.rows.filter(r=>!r.rt).length)+' posts with '+(allTime?'view readings':'measured gains')+' · '+(report.measured?C.full(report.total)+(allTime?' recorded views':' views gained'):'No verified readings')+'. Includes older posts; RTs use original post views.</p>';
    return note+U.tablePanel({id:id+'-posts',title:(report.guruRtOnly?'RT Breakdown':'Post Breakdown')+' · '+label,icon:'doc',rows:report.rows,rowKey:r=>r.id,rowLabel:r=>r.account,search:true,searchText:r=>r.account+' '+r.published,cls:'is-list is-placement-list',reserveEmpty:true,hideEmpty:false,minWidth:760,empty:report.guruRtOnly?'No paid RTs in this period.':'No verified X posts in this period.',
      columns:[
        {key:'account',label:'Account',type:'name',html:r=>accountName({publisher:r.account}),sort:r=>r.account.toLowerCase()},
        ...(report.guruRtOnly||report.rtCount?[{key:'kind',label:'Type',type:'text',html:r=>r.rt?'RT':r.original?'Original':'Post'},{key:'quantity',label:'Count',get:r=>M.value(r.rt?r.quantity:r.count)}]:[]),
        ...(!report.guruRtOnly?[{key:'published',label:'Published',type:'text',html:r=>r.published?esc(C.dayShort(r.published)+' '+r.published.slice(0,4)):dash('No verified date.'),sort:r=>r.published}]:[]),
        ...(report.rows.some(r=>r.reportingWeek)?[{key:'reportingWeek',label:'Reporting Week',type:'text',html:r=>r.reportingWeek?esc(C.weekLabel(r.reportingWeek)):dash('No verified date.'),sort:r=>r.reportingWeek||r.published}]:[]),
        ...(report.guruRtOnly?[{key:'spend',label:'Paid Spend',format:'money',get:r=>C.num(r.spend)===null?M.na('Cost missing.'):M.value(r.spend)}]:[{key:'gained',label:'Views',get:r=>r.gain}]),
        ...(!allTime&&!report.guruRtOnly?[{key:'ending',label:'End Views',get:r=>r.ending}]:[]),
        {key:'post',label:'Post',type:'link',html:r=>r.url?U.extLink(r.url,'Open original post',{iconOnly:true}):dash('No verified post link.')}
      ]},ts);
  }
  function viewsChart(id,page,history,{idOf=r=>r.id,at=r=>r.at,value=r=>r.views,extra=[],noun='Views',records=[],includeGuru=false,active=selectedPeriod(page)}={}){
    const d=C.dailySeries(history,{id:idOf,at,value,born:postBorn,now:reportNow()}),tip=p=>({...p,extra:p.count+' posts with a reading'+(p.fresh?' · '+p.fresh+' new '+(p.fresh===1?'post':'posts')+' counted from publication':'')});
    const period=periodRange(active)||periodRange('this-week'),weekFrom=period.from;
    const gained=C.reconcileDailyViews(d.gained.map(tip),C.periodViewMetric(history,period.from,period.to,{born:postBorn}),period).series;
    const guruRtOnly=page==='guru-promotion',liveRTs=active!=='last-week';
    const booked=paidPostReport(records,period,{liveOnly:!guruRtOnly||liveRTs}),state=chartState(page,id);
    if(state.measure==='published')state.measure='posts';
    const chart=U.chartPanel({id,allowEmptyWeek:true,dailyRange:period,headerNote:dailyChartScope(active,period),measures:[
      ...extra,
      {key:'gained',label:'Daily '+noun,title:'Daily '+noun,series:gained,period:'Day',weekFrom,format:'compact',tipFormat:'count',unit:noun},
      {key:'posts',label:guruRtOnly?(liveRTs?'Live RTs':'Paid RTs'):'Live Posts',title:guruRtOnly?(liveRTs?'Daily Live RTs':'Daily Paid RTs'):'Daily Live Posts',series:booked.series,period:'Day',weekFrom,unit:guruRtOnly?(liveRTs?'Live RTs':'Paid RTs'):'Live Posts'}
    ].filter(Boolean)},state);
    return chart;
  }
  // Publication time of an X post, from its ID (X IDs carry their creation time).
  const postBorn=key=>{const m=String(key||'').match(/(\d{15,20})/);if(!m)return null;try{return Number((BigInt(m[1])>>22n)+1288834974657n);}catch{return null;}};
  // Dated view readings for a set of placement records (GTA VI and X Articles posts), one id per post.
  function xHistory(records,{includeGuru=false,guruCutoff=null}={}){
    const gr=D.gta().report,dash=D.dashboard(),of=D.of().report;
    const exposure=guruOriginals(records,guruCutoff);
    records=liveRecords(records);
    for(const x of records){
      if(x.platform!=='X')continue;
      const r=x.raw;
      if(x.type!=='RT')exposure.push(r);
      else {const original=C.rtViewRow(r);if(original)exposure.push(original);}
    }
    // All sources are joined by the exact X status ID, not placement count.
    // One coherent reporting snapshot; only legacy feeds fall back to separate caches.
    const ov=D.overview(),canonical=C.campaignViewHistory(ov);
    const rows=ov?.viewHistoryVersion>=2?canonical:[...canonical,...(gr?.history||[]),...(gr?.originals?.history||[]),...(gr?.mandy?.history||[]),...(gr?.experiments?.history||[]),...(dash?.history||[]),...(dash?.metricHistory||[]),...(of?.history||[])];
    return C.collectViewHistory(exposure,rows);
  }
  const postIdsOf=records=>new Set(records.flatMap(x=>x.raw.postUrls?.length?x.raw.postUrls:[x.raw.postUrl]).map(u=>C.postId(u)).filter(Boolean).map(String));

  function xArticlesPage(st){
    ensure('overview');
    const ov=D.overview(),s=ov?C.campaignSummary(ov,'x-articles'):null,xa=D.campaign('x-articles');
    const records=xaRecords(),tabs=trackingTabs(records,true,periodRange(selectedPeriod('x-articles',st))),tab=pickTab(st.view,tabs,{articles:'tracked',rts:'untracked','original-posts':'tracked','paid-reposts':'untracked'});
    const shown=trackingScope(records,tab);
    const history=xHistory(shown),k=scopedKpis('x-articles',st,!s?null:tab==='overview'?{spend:s.spend,views:s.views,clicks:s.clicks,cpc:s.cpc}:xKpis(shown),shown,{history});
    const strip=k?kpiStrip(k,{page:'x-articles',period:selectedPeriod('x-articles',st),chartId:'xa-chart'}):trafficLoading('x-articles',st,'xa-chart');
    const series=datedClicks('x-articles',shown,periodRange(selectedPeriod('x-articles',st))||periodRange('this-week'));
    const chart=campaignChart(viewsChart('xa-chart','x-articles',history,{records:shown,active:selectedPeriod('x-articles',st),extra:[{key:'clicks',label:'Daily Clicks',title:'Daily Clicks',series,period:'Day',weekFrom:periodRange(selectedPeriod('x-articles',st))?.from,unit:'Clicks'}]}),tab==='untracked'?'Daily Views':'Daily Clicks');
    const outcomes=conversionsPanel(xa?.liveOnlyConversions===true&&tab==='overview'?s:null,selectedPeriod('x-articles',st));
    return {title:'X Articles',chip:'x-articles',refreshLabel:'Refresh',updated:ov?.checkedAt,stale:!!(D.overviewStatus().error||xa?.sourceStale||xa?.dataWarning),
      body:subTabs(tabs,tab)+periodControls('x-articles',st,false)+strip+chart+outcomes+overviewNotice()};
  }

  // Temporary display classification only. Raw campaign codes and the historic Mandy/Lucia data remain unchanged.
  const gtaGroup=r=>hasTracking(r)?'Tracked':'Untracked';
  function gtaPage(st){
    ensure('overview');ensure('gta');
    const ov=D.overview(),gr=D.gta().report,s=ov?C.campaignSummary(ov,'gta-vi',{gtaReport:gr}):null,qr=D.campaign('gta-qrts'),og=D.campaign('gta-originals'),mq=D.campaign('gta-mandy');
    const records=gtaRecords();
    const tabs=trackingTabs(records,true,periodRange(selectedPeriod('gta-vi',st))),tab=pickTab(st.view,tabs,{lucia:'overview',mandy:'tracked',instagram:'untracked','all-formats':'overview','x-original-posts':'untracked','x-quote-posts':'tracked','mandy-qrts':'tracked'});
    const shown=trackingScope(records,tab);
    let strip;
    if(!s)strip=trafficLoading('gta-vi',st,'gta-chart');
    else if(tab==='overview'){
      const k={spend:s.spend,views:s.views,clicks:s.clicks,cpc:s.cpc,spendNote:undefined,
        clicksChip:s.clicks&&C.hasValue(s.clicks)&&s.clicks.state!=='stale'&&s.clicks.allTime!==undefined?U.reasonButton(C.full(s.clicks.allTime)+' All-Time',s.clicks.reason,'fv-chip'):undefined};

      strip=kpiStrip(scopedKpis('gta-vi',st,k,records),{page:'gta-vi',period:selectedPeriod('gta-vi',st),chartId:'gta-chart'});
    }else strip=kpiStrip(scopedKpis('gta-vi',st,xKpis(shown),shown),{page:'gta-vi',period:selectedPeriod('gta-vi',st),chartId:'gta-chart'});
    // Compact, campaign-wide (All Time) budget and IG summary, on the Overview only.
    const b=s?.budget;
    const budget=tab==='overview'&&b?U.supportPanel('All-Time Budget','wallet',U.inlineMetrics([
      ['Budget',U.numericValue(b.budget,'money')],
      ['Paid Spend',U.numericValue(paidSpend(records),'money')],
    ].filter(Boolean))):'';
    // Views chart for the posts in this tab (every post, including extra posts on a booking); Spend by group on the Overview.
    const ids=postIdsOf(shown);
    const history=xHistory(shown);
    const clickDays=datedClicks('gta-vi',shown,periodRange(selectedPeriod('gta-vi',st))||periodRange('this-week'));
    const chart=campaignChart(viewsChart('gta-chart','gta-vi',history,{records:shown,active:selectedPeriod('gta-vi',st),extra:[{key:'clicks',label:'Daily Clicks',title:'Daily Clicks',series:clickDays,period:'Day',weekFrom:periodRange(selectedPeriod('gta-vi',st))?.from,unit:'Clicks'}]}));
    const body=chart+conversionsPanel(qr?.liveOnlyConversions===true&&tab==='overview'?s:null,selectedPeriod('gta-vi',st))+(tab==='overview'?budget:'');
    // Shown only when a spreadsheet tab could not be read, so its rows are missing from the totals.
    const tabWarning='';
    const label=tab==='overview'?'Campaign Performance':tabs.find(t=>t.key===tab).label+' Performance';
    return {title:'GTA VI',chip:'gta-vi',refreshLabel:'Refresh',updated:ov?.checkedAt,stale:!!(D.overviewStatus().error||qr?.sourceStale||og?.sourceStale||qr?.missingTabs?.length),
      body:subTabs(tabs,tab)+periodControls('gta-vi',st,false)+strip+body+overviewNotice()+tabWarning};
  }

  // Viral campaigns reuse their canonical placement objects; never add a second finance record.
  const gtaClickReport=gr=>({activity:[...(gr?.activity||[]),...(gr?.originals?.activity||[]),...(gr?.mandy?.activity||[]),...(gr?.experiments?.activity||[])]});
  function shortIoDaily(report,records){
    const links=new Map(),byCode=new Map();
    for(const x of records){
      const r=x.raw;if(!hasTracking(r)||(x.live!==true&&r.posted!==true)||r.sharedTracking||r.crossCampaignTracking||r.identityAmbiguous)continue;
      const key=r.trackingUrl||String(r.code||'');if(!key)continue;
      links.set(key,x);if(r.code)byCode.set(String(r.code),key);
    }
    const overview=['gta-qrts','gta-originals','gta-mandy','louis-experiments'].flatMap(id=>D.campaign(id)?.clickHistory||[]);
    const selected=new Map();
    // Merge duplicate link/day readings, never sum snapshots of the same interval.
    // Prefer a complete interval over a partial one, then the newest verification.
    for(const r of [...overview,...(D.overview()?.clickHistoryVersion>=2?[]:(report?.activity||[]))]){
      const key=links.has(r.trackingUrl)?r.trackingUrl:(r.trackingUrl&&String(r.code||'').startsWith('LOUIS_EXPERIMENTS-')?null:byCode.get(String(r.code)));
      if(!key||C.num(r.clicks)===null||!C.validDay(r.date)||r.date>reportDay())continue;
      const x=links.get(key),postId=C.postId(x.raw.postUrl);
      if(r.postId&&postId&&String(r.postId)!==String(postId))continue;
      const id=key+'|'+r.date,prior=selected.get(id);
      const end=Date.parse(r.end)||0,prevEnd=Date.parse(prior?.end)||0,at=Date.parse(r.at)||0,prevAt=Date.parse(prior?.at)||0;
      if(!prior||end>prevEnd||end===prevEnd&&(at>prevAt||at===prevAt&&prior.stale&&!r.stale))selected.set(id,{...r,key});
    }
    const sums=new Map();
    for(const r of selected.values()){
      const d=sums.get(r.date)||{value:0,codes:new Set(),byName:new Map(),stale:false};d.codes.add(r.key);d.value+=C.num(r.clicks);addContributor(d.byName,links.get(r.key)?.account,C.num(r.clicks));
      const last=r.end?C.londonDay(Date.parse(r.end)+1):'';
      d.stale||=r.stale===true||!!(last&&last===r.date);sums.set(r.date,d);
    }
    return [...sums].sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>{
      const expected=[...links.values()].filter(x=>{const born=C.londonDay(postBorn(x.raw.postUrl));return born&&born<=date;}).length;
      return {week:date,label:C.dayShort(date),range:C.dayLong(date),value:d.value,contributors:contributorRows(d.byName),incomplete:date===C.londonDay(reportNow())||d.codes.size<expected||d.stale,extra:d.codes.size+' tracked links with a verified daily reading'+(d.codes.size<expected?' of '+expected:'')+'. Human clicks since each post was published.'};
    });
  }
  function viralPage(st){
    ensure('overview');ensure('gta');
    const ov=D.overview(),gr=D.gta().report;
    const sources=(ov?.campaigns||[]).filter(c=>c.id==='gta-mandy'||c.id==='gta-qrts');
    // This legacy view reuses a subset of GTA VI; it has no independent conversion feed.
    // The LADbible QRT batch shares the main GTA QRT source, not the Mandy source.
    // Reuse the canonical objects; only change its display group within this view.
    const records=gtaRecords().filter(x=>x.raw.campaign==='GTAM'||x.raw.campaign==='GTAQ2').map(x=>({...x,campaign:x.raw.campaign==='GTAQ2'?'LADbible':'Mandy'}));
    const shown=records;
    const ids=postIdsOf(shown),daily=datedClicks('viral-qrts',shown,periodRange(selectedPeriod('viral-qrts',st))||periodRange('this-week')),chart=campaignChart(viewsChart('viral-chart','viral-qrts',xHistory(shown),{records:shown,active:selectedPeriod('viral-qrts',st),extra:[{key:'clicks',label:'Daily Clicks',title:'Daily Clicks',series:daily,period:'Day',weekFrom:periodRange(selectedPeriod('viral-qrts',st))?.from,unit:'Clicks'}]}));
    const outcomes=conversionsPanel(null,selectedPeriod('viral-qrts',st),'No verified attribution for this GTA VI subset.');
    const l=look(VIRAL.key);
    return {title:'Viral QRTs',chipHtml:'<span class="fv-campaign-chip" style="background:'+C.PALETTE[l.color].fill+'">'+U.icon(l.icon,15)+'</span>',refreshLabel:'Refresh',updated:ov?.checkedAt,
      body:periodControls('viral-qrts',st)+(ov?kpiStrip(scopedKpis('viral-qrts',st,xKpis(shown),shown),{page:'viral-qrts',period:selectedPeriod('viral-qrts',st),chartId:'viral-chart'}):trafficLoading('viral-qrts',st,'viral-chart'))+chart+outcomes+overviewNotice()};
  }

  function ofPage(st){
    ensure('overview');ensure('of');
    const ov=D.overview(),s=ov?C.campaignSummary(ov,'of-terms'):null,c=D.campaign('of-terms'),rep=D.of().report;
    const all=ofRecords(),tabs=trackingTabs(all,true,periodRange(selectedPeriod('of-terms',st))),tab=pickTab(st.view,tabs),shown=trackingScope(all,tab);
    const k=scopedKpis('of-terms',st,s?(tab==='overview'?s:xKpis(shown)):null,shown);
    const codes=new Set(shown.map(x=>String(x.raw.code)));
    const series=datedClicks('of-terms',shown,periodRange(selectedPeriod('of-terms',st))||periodRange('this-week'));
    const chart=campaignChart(viewsChart('of-chart','of-terms',xHistory(shown),{records:shown,active:selectedPeriod('of-terms',st),extra:[{key:'clicks',label:'Daily Clicks',title:'Daily Clicks',series,period:'Day',weekFrom:periodRange(selectedPeriod('of-terms',st))?.from,unit:'Clicks'}]}));
    const outcomes=conversionsPanel(c?.liveOnlyConversions===true&&tab==='overview'?s:null,selectedPeriod('of-terms',st));
    return {title:'OF Terms',chip:'of-terms',refreshLabel:'Refresh',updated:ov?.checkedAt,stale:!!c?.sourceStale,
      body:subTabs(tabs,tab)+periodControls('of-terms',st,false)+(!k?trafficLoading('of-terms',st,'of-chart'):kpiStrip(k,{page:'of-terms',period:selectedPeriod('of-terms',st),chartId:'of-chart'}))+chart+outcomes+overviewNotice()};
  }

  function guruPage(st){
    ensure('overview');
    const ov=D.overview(),g=D.campaign('guru-rts'),s=ov?C.campaignSummary(ov,'guru-promotion'):null,all=guruRecords();
    const active=selectedPeriod('guru-promotion',st),period=periodRange(active),liveOnly=active==='this-week';
    const tabs=trackingTabs(all,false).map(t=>t.key==='overview'?t:{...t,n:paidPostReport(trackingScope(all,t.key),period,{liveOnly}).total});
    const tab=pickTab(st.view,tabs),records=trackingScope(all,tab);
    const originals=guruOriginals(records,period?.to),guruHistory=xHistory(records,{guruCutoff:period?.to});
    const rtReport=paidPostReport(records,period,{liveOnly});
    const engagementHistory=[];
    const originalIds=new Set();
    for(const row of originals){
      const id=String(row.id||C.postId(row.postUrl)||'');if(!id)continue;
      originalIds.add(id);
      for(const h of row.history||[])engagementHistory.push({...h,id});
      engagementHistory.push({...row,id,at:row.metricAt||row.at});
    }
    for(const h of g?.history||[]){const id=String(h.postId||h.id||h.tweet_id||'');if(originalIds.has(id))engagementHistory.push({...h,id});}
    // Guru Likes and Engagement Rate describe the promoted originals' actual
    // engagement as of the selected date, not the change in counters this week.
    // The Views card and daily graph retain measured within-period gains.
    const engagement=C.originalEngagementMetrics(engagementHistory,period,{born:postBorn,ids:[...originalIds],snapshot:true});
    const k=s?{spend:spendFor('guru-promotion',selectedPeriod('guru-promotion',st),records,period),
      views:period?scopedViews(guruHistory,period):C.viewsOf([{source:'FILTER',rows:originals}]),
      clicks:s.clicks,...engagement,
      posts:rtReport.metric}:null;
    const outcomes=conversionsPanel(g?.liveOnlyConversions===true&&tab==='overview'?s:null,selectedPeriod('guru-promotion',st));
     const chart=campaignChart(viewsChart('guru-chart','guru-promotion',guruHistory,{noun:'Views',records,includeGuru:tab==='overview',active:selectedPeriod('guru-promotion',st)}),'Daily Views');
    return {title:'Guru RTs',chip:'guru-promotion',refreshLabel:'Refresh',updated:ov?.checkedAt,
      body:subTabs(tabs,tab)+periodControls('guru-promotion',st,false)+(k?kpiStrip(k,{page:'guru-promotion',period:selectedPeriod('guru-promotion',st),chartId:'guru-chart'}):trafficLoading('guru-promotion',st,'guru-chart'))+
      chart+outcomes+overviewNotice()};
  }
  // Two promoted posts by the same account are told apart by their post date.
  const postDay=id=>{try{return C.dayShort(C.londonDay(Number((BigInt(String(id))>>22n)+1288834974657n)));}catch{return '';}};
  const guruName=(r,rows)=>{const n=r.publisher||r.handle||'Original post';return (rows||[]).filter(x=>(x.publisher||x.handle)===n).length>1?n+' · '+postDay(r.id):n;};

  /* Placement columns for custom linked campaigns: the same nine columns over raw rows. */
  function placementColumns({clicks}={}){
    return X_COLUMNS.map(c=>({...c,html:c.html?r=>c.html(r.__x||(r.__x=xRecord(r,{campaign:'',type:r.type||'post',clicks}))):undefined,
      get:c.get?r=>c.get(r.__x||(r.__x=xRecord(r,{campaign:'',type:r.type||'post',clicks}))):undefined,
      sort:c.sort?r=>c.sort(r.__x||(r.__x=xRecord(r,{campaign:'',type:r.type||'post',clicks}))):undefined}));
  }

  /* ---------- Accounts: every account across the site's own promotion and article sources ---------- */
  // One account = one platform + handle (from the profile link), else the recorded name.
  function accountKey(x){
    if(!x.raw.publisher&&!x.raw.handle&&x.raw.trackingUrl)return {key:x.platform+'|pending|'+x.raw.trackingUrl,handle:x.account};
    const u=String(x.raw.profileUrl||x.link||''),m=u.match(/^https:\/\/(?:www\.)?(x\.com|twitter\.com|instagram\.com)\/([A-Za-z0-9_.]+)/i);
    const handle=m?m[2]:String(x.raw.handle||x.account||'').match(/@([A-Za-z0-9_.]+)/)?.[1]||String(x.raw.handle||x.account||'').replace(/^@/,'').trim();
    return {key:x.platform+'|'+handle.toLowerCase().replace(/\s+/g,''),handle:m?'@'+m[2]:(x.account||handle)};
  }
  function accountRows(records){
    const by=new Map();
    for(const x of liveRecords(records)){const k=accountKey(x);if(!by.has(k.key))by.set(k.key,{key:k.key,name:k.handle,platform:x.platform,records:[]});by.get(k.key).records.push(x);}
    return [...by.values()].map(a=>{
      // Count the same paid bookings as the Dashboard; tracking links and views remain deduplicated independently.
      const seen=new Set(),recs=a.records.filter(x=>{const k=rowKeyOf(x.raw)+'|'+x.parent;if(seen.has(k))return false;seen.add(k);return true;});
      const own=recs.filter(x=>x.type!=='RT'&&x.platform==='X').map(x=>x.raw);
      const matchedClicks=liveCpc(recs).matchedClicks||0;
      const totalPosts=paidPostReport(recs,null).total,clicks=recordClickTotal(recs);
      // All efficiency values use the same account totals shown in the table.
      const spend=paidSpend(records.filter(x=>accountKey(x).key===a.key));
      const views=xKpis(recs).views;
      const cpc=liveCpc(recs),perPost=C.reportedClicksPerPost(clicks,M.value(totalPosts)),perDollar=C.reportedClicksPerDollar(clicks,spend);
      return {...a,records:recs,campaigns:[...new Set(recs.map(x=>x.parent))],posts:totalPosts,
        spend,
        views,
        clicks,perPost,perDollar,matchedClicks,cpc,cpm:C.reportedCpm(spend,views)};
    });
  }
  function markAccountValue(rows){
    const eligible=rows.filter(a=>a.matchedClicks>=20&&C.hasValue(a.cpc)&&a.cpc.value>0).sort((a,b)=>a.cpc.value-b.cpc.value);
    const best=new Set(eligible.length>=4?eligible.slice(0,Math.ceil(eligible.length/4)).map(a=>a.key):[]);
    return rows.map(a=>({...a,bestValue:best.has(a.key)}));
  }
  function accountHistory(account){
    if(!account.records.length)return '<p class="fv-detail-note">No placements recorded for this account.</p>';
    const rows=liveRecords(account.records).sort((a,b)=>(publicationAge(b)?.at||0)-(publicationAge(a)?.at||0));
    const stat=m=>C.hasValue(m)?esc(C.full(m.value)):dash(m?.reason||'Not recorded');
    const history=rows.map(x=>{
      const date=publicationAge(x),cost=U.value(recordSpend(x),'money'),r=x.raw;
      const reply=r.format==='reply-package',urls=reply?[...new Set((r.postUrls?.length?r.postUrls:[r.postUrl]).filter(u=>C.safeUrl(u)&&C.postId(u)))]:[];
      const post=reply?urls.map((url,i)=>U.extLink(url,'Reply '+(i+1))).join(' '):x.link?U.extLink(x.link,'View'):x.type==='RT'?U.extLink(r.sourcePostUrl,'Source post'):'';
      const progress=reply?' ('+String(r.publishedReplyCount??0)+(C.num(r.packageTarget)!==null?'/'+r.packageTarget:'')+' replies'+(r.sheetPosted?' · complete':'')+')':'';
      return '<div class="fv-account-history-row"><span class="fv-account-history-date">'+(date?esc(U.ageText(date.at,date.dayOnly)):dash('No publication date recorded.'))+'</span><span class="fv-account-history-campaign">'+esc(x.campaign)+'</span><span>'+esc(x.type+progress)+'</span><span data-label="Clicks">'+stat(x.clicks)+'</span><span data-label="Paid Spend">'+cost+'</span><span>'+esc(x.paid?'Paid':x.planned?'Planned':'Unpaid')+'</span><span>'+(post||dash('No link recorded.'))+'</span></div>';
    }).join('');
    return '<div class="fv-account-history"><div class="fv-account-history-title"><strong>Post history</strong>'+(C.hasValue(account.perDollar)?'<span>'+esc(C.rate(account.perDollar.value))+' clicks per $</span>':'')+'</div><div class="fv-account-history-head"><span>Posted</span><span>Campaign</span><span>Type</span><span>Clicks</span><span>Paid Spend</span><span>Payment</span><span>Post</span></div>'+history+'</div>';
  }
  function accountsPage(st){
    ensure('overview');ensure('gta');ensure('directory');
    const directory=reportDirectory();
    const ov=D.overview();
    const all=ov?allPromotionRecords():[];
    const ts=tableState('all-accounts','acc-table');
    // Accounts uses the shared table controls. No extra filters or preselected sort arrow.
    // Keep every publisher available, and apply numeric colour only on explicit sorting.
    const rows=accountRows(all);
    // Only publishers with live paid placements are shown in reporting.
    rows.sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:'base'}));
    const table=U.tablePanel({id:'acc-table',title:'Listings',icon:'users',age:a=>latestAge(a.records),ageLabel:'Last Post',search:true,searchPlaceholder:'Search accounts',rows,cls:'is-list is-accounts',hideEmpty:false,rowKey:a=>a.key,rowLabel:a=>a.name,minWidth:820,searchText:a=>[a.name,...a.records.map(x=>x.account)].join(' '),empty:ov?'No accounts found':waiting('Loading…'),
      expand:accountHistory,
      columns:[
        {key:'name',label:'Account',type:'name',html:a=>{const raw=a.records.find(r=>r.raw?.profileUrl||r.link||r.raw?.handle||String(r.account||'').startsWith('@')),candidate=String(raw?.raw?.profileUrl||raw?.link||a.profileUrl||''),match=candidate.match(/^https:\/\/(?:www\.)?(?:x\.com|twitter\.com|instagram\.com)\/([A-Za-z0-9_.]{1,30})(?:[/?#]|$)/i),explicit=String(raw?.raw?.handle||a.name||'').match(/^@([A-Za-z0-9_.]{1,30})$/),handle=match?.[1]||explicit?.[1],url=handle?(a.platform==='Instagram'?'https://www.instagram.com/':'https://x.com/')+handle:'';const label='<span class="fv-name">'+U.accountMark(a.name)+'<span class="fv-account-plain" title="'+esc(a.name)+'">'+esc(a.name)+'</span></span>';return url?'<a class="fv-account-link" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>':label;},sort:a=>a.name.toLowerCase()},
        {key:'clicks',label:'Clicks',get:a=>a.clicks},{key:'views',label:'Views',get:a=>a.views},{key:'spend',label:'Paid Spend',format:'moneyShort',get:a=>a.spend},{key:'cpc',label:'CPC',format:'money',get:a=>a.cpc},{key:'posts',label:'Live Posts',get:a=>a.records.length?M.value(a.posts):M.na('No recorded placements.')},{key:'campaigns',label:'Campaigns',get:a=>a.records.length?M.value(a.campaigns.length):M.na('No recorded campaigns.')}
      ]},ts);
    const note='';
    return {title:'Accounts',chipHtml:'<span class="fv-campaign-chip" style="background:#475569" aria-hidden="true">'+U.icon('users',15)+'</span>',refreshLabel:'Refresh All',updated:ov?.checkedAt,stale:!!(D.overviewStatus().error||ov?.stale),body:table+overviewNotice()+note};
  }

  // Linked or empty custom campaigns use the same frame as built-in campaigns.
  function customCampaignBody(slug,raw,linked,name){
    const page='added:'+slug,all=raw.filter(isBooking).map(r=>xRecord(r,{campaign:name,parent:name,type:r.type||'article',clicks:r=>C.num(r.clicks)===null?M.na('No verified click count.'):M.value(r.clicks)})),tabs=trackingTabs(all,true,periodRange(selectedPeriod(page))),tab=pickTab(pageState(page).view||'tracked',tabs),records=trackingScope(all,tab);
    const nc=M.notConnected('No linked data source.'),k=linked?xKpis(all):{clicks:nc,views:nc,spend:nc,cpc:nc};
    const shown=records,series=datedClicks(page,shown,periodRange(selectedPeriod(page))||periodRange('this-week'));
    const chart=viewsChart('added-chart',page,xHistory(shown),{records:shown,extra:[{key:'clicks',label:'Daily Clicks',title:'Daily Clicks',series,period:'Day',weekFrom:periodRange(selectedPeriod(page))?.from,unit:'Clicks'}]});
    const customHist=xHistory(shown);
    return subTabs(tabs,tab)+periodControls(page,{},false)+(linked?kpiStrip(scopedKpis(page,{},tab!=='overview'?xKpis(shown):k,shown,{history:customHist}),{page,chartId:'added-chart'}):kpiStrip({...k,posts:nc},{page}))+chart+conversionsPanel(linked?.liveOnlyConversions===true&&tab==='overview'?linkedOutcomes(linked):null,selectedPeriod(page));
  }
  // The native table preserves the campaign theme, phone layout, sorting and
  // expandable row controls. Delivery evidence is visible even before payment.
  function replyPackageLinks(raw,cutoff=C.londonDay(reportNow())){
    const urls=raw.postUrls?.length?raw.postUrls:[raw.postUrl],byId=new Map();
    for(const url of urls){
      const id=C.postId(url),at=id?C.xPublicationTime(id):null;
      if(!id||!C.safeUrl(url)||byId.has(id)||(at&&C.londonDay(at)>cutoff))continue;
      byId.set(id,{url,at,id});
    }
    return [...byId.values()];
  }
  function replyPackageDetails(item){
    const r=item.record.raw,links=item.links;
    const source=r.sourceRowUrl?U.extLink(r.sourceRowUrl,'Open sheet row '+r.sourceRow):'';
    const refs=links.map((p,i)=>'<div class="fv-reply-evidence"><span>'+U.extLink(p.url,'Reply '+(i+1))+'</span><span>'+ (p.at?when(p.at):'')+'</span></div>').join('');
    return U.detailGrid([
      ['Profile',U.extLink(r.profileUrl,'Open account')],
      ['Source row',source||(r.sourceTab?sourceRow(r):'')],
      ['Tracking link',U.extLink(r.trackingUrl,'Open tracking link')],
      ['Payment',esc(item.paid?'Paid':'Pending')],
      ['Agreed price',C.num(r.cost)!==null?money(r.cost):''],
      ['Paid date',r.paidAt?when(r.paidAt):''],
      ['Package clicks',C.hasValue(item.record.clicks)?U.value(item.record.clicks):''],
      ['Reply links',refs||'No replies recorded']
    ]);
  }
  function replyPackagesPanel(records,active,period){
    const page='louis-experiments',id='reply-packages',rows=[],seen=new Set();
    for(const x of records){
      const r=x.raw,target=C.num(r.packageTarget??r.purchasedPosts);
      if(r.format!=='reply-package'||!Number.isSafeInteger(target)||target<=0)continue;
      const key=r.sourceGid&&r.sourceRow?'sheet-'+r.sourceGid+'-'+r.sourceRow:rowKeyOf(r);
      if(seen.has(key))continue;
      const paid=actualPaid(x),entry=financeEntry(x);
      const day=entry?.reportingWeek||entry?.day||entry?.assumedDay||r.reportingWeekStart||r.sourceReportingWeekStart||C.londonDay(r.paidAt);
      if(period&&(!day||day<period.from||day>period.to))continue;
      seen.add(key);
      const links=replyPackageLinks(r,period?.to||C.londonDay(reportNow()));
      const delivered=Math.min(target,links.length);
      rows.push({key,record:x,account:accountKey(x).handle,target,delivered,remaining:target-delivered,links,paid,
        paidCost:paidSpend([x],period),liveCost:liveSpend([x],period)});
    }
    if(!rows.length)return '';
    const columns=[
      {key:'account',label:'Account',type:'name',html:r=>'<span class="fv-name">'+U.accountMark(r.account)+'<span>'+esc(r.account)+'</span></span>',sort:r=>r.account.toLowerCase()},
      {key:'delivered',label:'Delivered',type:'count',get:r=>r.delivered,html:r=>'<span class="fv-num">'+esc(r.delivered+'/'+r.target+' replies')+'</span>'},
      {key:'remaining',label:'Remaining',type:'count',get:r=>r.remaining,html:r=>'<span class="fv-num">'+esc(r.remaining+' left')+'</span>'},
      {key:'payment',label:'Payment',type:'status',html:r=>U.status(r.paid?'Paid':'Pending',r.paid?'good':''),sort:r=>r.paid?1:0},
      {key:'paidCost',label:'Paid Spend',format:'money',get:r=>r.paidCost},
      ...(active==='this-week'?[{key:'liveCost',label:'Live Spend',format:'money',get:r=>r.liveCost}]:[]),
      {key:'replies',label:'Replies',type:'text',nosort:true,html:r=>r.links.length?'<span class="fv-reply-links">'+r.links.map((p,i)=>U.extLink(p.url,'Reply '+(i+1))).join('')+'</span>':'0'}
    ];
    return U.tablePanel({id,title:'Reply Packages',icon:'doc',rows,rowKey:r=>r.key,rowLabel:r=>r.account,
      cls:'is-list is-reply-packages',minWidth:640,hideEmpty:false,columns,expand:replyPackageDetails},tableState(page,id));
  }
  function experimentsPage(st){
    ensure('overview');ensure('gta');
    const key='louis-experiments',chartId='experiments-chart',ov=D.overview(),source=D.campaign(key),records=experimentRecords();
    const active=selectedPeriod(key,st),period=periodRange(active);
    // The badges use the exact same paid quantities and period as Paid Posts, never planned bookings.
    const tabs=trackingTabs(records,false).map(t=>t.key==='overview'?t:{...t,n:paidPostReport(trackingScope(records,t.key),period).total});
    const tab=pickTab(st.view,tabs),shown=trackingScope(records,tab),history=xHistory(shown);
    let k=source&&!C.unavailable(source)?scopedKpis(key,st,xKpis(shown),shown,{history}):null;
    if(k){const strict=m=>C.hasValue(m)||m?.state==='loading'?m:{...m,strictMissing:true,displayDash:true};k={...k,clicks:strict(k.clicks),views:strict(k.views)};}
    const strip=k?kpiStrip(k,{page:key,period:active,chartId}):source?kpiStrip({clicks:M.na('Experiment source unavailable.',{strictMissing:true,displayDash:true}),views:M.na('Experiment source unavailable.',{strictMissing:true,displayDash:true}),spend:M.na('Experiment source unavailable.',{strictMissing:true,displayDash:true}),paidPosts:M.na('Experiment source unavailable.',{strictMissing:true,displayDash:true})},{page:key,period:active,chartId}):trafficLoading(key,st,chartId);
    const series=datedClicks(key,shown,period||periodRange('this-week'));
    const chart=campaignChart(viewsChart(chartId,key,history,{records:shown,active,extra:[{key:'clicks',label:'Daily Clicks',title:'Daily Clicks',series,period:'Day',weekFrom:period?.from,unit:'Clicks'}]}),tab==='untracked'?'Daily Views':'Daily Clicks');
    const outcomes=conversionsPanel(source?.liveOnlyConversions===true&&tab==='overview'?C.campaignSummary(ov,key):null,active);
    const notice='';
    return {title:'Louis Experiments',chip:key,refreshLabel:'Refresh',updated:ov?.checkedAt,stale:!!(D.overviewStatus().error||source?.sourceStale||C.unavailable(source)),body:subTabs(tabs,tab)+periodControls(key,st,false)+strip+chart+outcomes+replyPackagesPanel(shown,active,period)+notice+overviewNotice()};
  }

  const RENDER={home:homePage,'all-accounts':accountsPage,discord:discordPage,'x-articles':xArticlesPage,'gta-vi':gtaPage,'viral-qrts':viralPage,'of-terms':ofPage,'guru-promotion':guruPage,'louis-experiments':experimentsPage};

  /* ---------- shell rendering ---------- */
  let current=parseHash(),recordsShown=false;
  const hooks={addedRoute:null,navExtra:null,headerExtra:null};  // extension points (campaign manager)
  function navHtml(active){
    const item=p=>{
      const o=p.group==='paid'?look(p.key):null;
      const color=p.key==='home'?'#F0357C':o?C.PALETTE[o.color]?.icon:p.key==='discord'?'var(--fv-discord)':'#FFFFFF';
      return '<a class="fv-nav-item" href="#'+esc(p.key)+'" style="--fv-icon:'+esc(color)+'"'+(p.key===active?' aria-current="page"':'')+'>'+U.icon(o?o.icon:p.icon,17)+'<span>'+esc(p.title)+'</span></a>';
    };
    return '<div class="fv-nav" role="group" aria-label="General">'+PAGES.filter(p=>p.group==='general').map(item).join('')+'</div>'+
      '<div class="fv-nav-group"><span class="fv-nav-group-label" id="fvPaidLabel">Campaigns</span>'+(hooks.navAddButton?hooks.navAddButton():'')+'</div>'+
      '<div class="fv-nav" role="group" aria-labelledby="fvPaidLabel">'+PAGES.filter(p=>p.group==='paid').map(item).join('')+(hooks.navExtra?hooks.navExtra(active):'')+'</div>'+
      '<div class="fv-nav-group"><span class="fv-nav-group-label" id="fvCommunityLabel">Extras</span></div>'+
      '<div class="fv-nav" role="group" aria-labelledby="fvCommunityLabel">'+PAGES.filter(p=>p.group==='community').map(item).join('')+'</div>'+
      '<div class="fv-nav fv-nav-more" role="group" aria-label="More">'+PAGES.filter(p=>p.group==='more').map(item).join('')+'</div>';
  }
  // Keep navigation nodes stable across data refreshes and active-route changes.
  // If a very short viewport or a long custom campaign list would overflow, page
  // the menu rather than scrolling it or silently clipping any destinations.
  let navPage=0,navPageSize=0,navActive='',navFitPending=false;
  function navLinks(){return [...$('fvNav').querySelectorAll('a.fv-nav-item')];}
  function showNavPage(page){
    const links=navLinks(),pager=$('fvNav').querySelector('.fv-nav-pager');
    if(!pager||!navPageSize)return;
    const total=Math.max(1,Math.ceil(links.length/navPageSize));
    navPage=Math.max(0,Math.min(total-1,page));
    links.forEach((a,i)=>{a.hidden=i<navPage*navPageSize||i>=(navPage+1)*navPageSize;});
    pager.querySelector('[data-fv-nav-page="prev"]').disabled=navPage===0;
    pager.querySelector('[data-fv-nav-page="next"]').disabled=navPage>=total-1;
    pager.querySelector('.fv-nav-page-label').textContent=(navPage+1)+' / '+total;
  }
  function fitNav(){
    const nav=$('fvNav'),sidebar=$('fvSidebar'),links=navLinks();
    nav.querySelector('.fv-nav-pager')?.remove();
    links.forEach(a=>{a.hidden=false;});
    sidebar.classList.remove('is-nav-compact','is-nav-paged');
    navPageSize=0;
    const fits=()=>sidebar.scrollHeight<=sidebar.clientHeight+1;
    if(fits()){navPage=0;return;}
    sidebar.classList.add('is-nav-compact');
    if(fits()){navPage=0;return;}
    sidebar.classList.add('is-nav-paged');
    const pager=document.createElement('div');pager.className='fv-nav-pager';
    pager.innerHTML='<button type="button" data-fv-nav-page="prev" aria-label="Previous navigation page">'+U.icon('left',15)+'</button><span class="fv-nav-page-label" aria-live="polite"></span><button type="button" data-fv-nav-page="next" aria-label="Next navigation page">'+U.icon('right',15)+'</button>';
    nav.append(pager);links.forEach(a=>{a.hidden=true;});
    for(const a of links){a.hidden=false;if(!fits()){a.hidden=true;break;}navPageSize++;}
    navPageSize=Math.max(1,navPageSize);
    const activeIndex=links.findIndex(a=>a.getAttribute('aria-current')==='page');
    showNavPage(activeIndex>=0?Math.floor(activeIndex/navPageSize):navPage);
  }
  function queueNavFit(){if(navFitPending)return;navFitPending=true;requestAnimationFrame(()=>{navFitPending=false;fitNav();});}
  function setNav(active){
    const el=$('fvNav'),markup=navHtml(''),changed=el.dataset.renderedNav!==markup;
    if(changed){el.innerHTML=markup;el.dataset.renderedNav=markup;}
    const links=navLinks();
    for(const a of links){const selected=a.getAttribute('href')==='#'+active;if(selected)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}
    if(changed)fitNav();
    else if(active!==navActive&&navPageSize){const i=links.findIndex(a=>a.getAttribute('aria-current')==='page');if(i>=0)showNavPage(Math.floor(i/navPageSize));}
    navActive=active;
  }
  // Built-in campaign icon and colour, with any saved override from the campaign manager.
  function look(key){const d=C.CAMPAIGNS.find(c=>c.key===key)||(key===VIRAL.key?VIRAL:null);const o=hooks.override?.(key);return {icon:o?.icon?glyphName(o.icon):(d.icon==='x'?'xmark':d.icon),color:['gta-vi','guru-promotion','louis-experiments'].includes(key)?d.color:(o?.color||d.color)};}
  // Use the saved campaign colour on every subpage and record view.
  function setTheme(shell,key,customColor){
    const color=customColor||(key==='home'?'pink':key==='discord'?'discord':key==='all-accounts'?'slate':NAV_ORDER.includes(key)?look(key).color:'slate');
    if(shell.dataset)shell.dataset.campaignTheme=color==='discord'||Object.prototype.hasOwnProperty.call(C.PALETTE,color)?color:'slate';
  }
  const glyphName=n=>({'trending-up':'trend','user-plus':'userplus','graduation-cap':'graduation'}[n]||n);
  function setTitle(text){document.title=text+' · '+APP_NAME;}

  function captureFocus(){
    const a=document.activeElement;if(!a||!$('fvPage').contains(a))return null;
    const attrs=['data-search','data-sort','data-expand','data-view','data-period','data-chart-type','data-chart-measure','data-filter','data-xfilter','data-mobile-sort','data-reset'];
    const attr=attrs.find(x=>a.hasAttribute(x));if(!attr)return null;
    return {attr,value:a.getAttribute(attr),table:a.getAttribute('data-table'),start:a.selectionStart,end:a.selectionEnd};
  }
  function restoreFocus(f){
    if(!f)return;
    const sel='['+f.attr+'="'+CSS.escape(f.value)+'"]'+(f.table?'[data-table="'+CSS.escape(f.table)+'"]':'');
    const n=$('fvPage').querySelector(sel);if(!n)return;
    n.focus({preventScroll:true});if(f.attr==='data-search'&&typeof f.start==='number')try{n.setSelectionRange(f.start,f.end);}catch{}
  }

  let lastHeader='',renderedRoute='',activeRefresh=null;
  const renderedSections=new WeakMap();
  // Preserve unchanged sections during feed updates, filters and sorting.
  const sectionSignature=el=>el.outerHTML.replace(/(<time\b[^>]*data-age-at="[^"]+"[^>]*>)[^<]*(<\/time>)/g,'$1$2');
  function mountPage(host,html,route){
    const template=document.createElement('template');template.innerHTML=html;
    const incoming=[...template.content.children],existing=[...host.children];
    if(renderedRoute!==route||!existing.length){host.replaceChildren(...incoming);for(const el of incoming)renderedSections.set(el,sectionSignature(el));renderedRoute=route;return;}
    const ordered=incoming.map((next,i)=>{const old=existing[i],sig=sectionSignature(next);if(old&&renderedSections.get(old)===sig)return old;renderedSections.set(next,sig);return next;});
    for(let i=0;i<ordered.length;i++)if(host.children[i]!==ordered[i])host.insertBefore(ordered[i],host.children[i]||null);
    for(const el of [...host.children])if(!ordered.includes(el))el.remove();
  }
  // Reveal the shell only after the route, theme, controls and first view are mounted.
  // No artificial delay, no dependency on remote data or web fonts.
  function finishBoot(shell){
    if(!shell.hasAttribute('data-booting'))return;
    shell.removeAttribute('data-booting');shell.classList.add('is-mounted');
  }
  function render(){
    U.hideTip();
    if(selectedHistory()&&current.kind==='records'){
      history.replaceState(history.state,'','#'+RECORDS[current.key].parent);
      current=parseHash();
    }
    const r=current;
    const shell=$('fvShell');
    shell.dataset.reportDate=reportDate||'today';
    shell.dataset.reportScope=historical()?'historical':liveAllTime()?'all-time':'live';
    shell.classList.toggle('is-home',r.kind==='page'&&r.key==='home');
    // Owner (26 Nov): a small back control, top-left, above every page but the Dashboard itself.
    $('fvBack').hidden=r.kind==='page'&&r.key==='home';
    // Page colour for tiles, graphs and pills (owner, 26 Nov, style 74).
    shell.className=shell.className.replace(/\bpg-[\w-]+/g,'').trim()+' pg-'+(r.kind==='page'?r.key:r.kind);
    setTheme(shell,r.kind==='records'?RECORDS[r.key].parent:r.kind==='page'?r.key:'');
    if(r.kind==='records'){
      const rec=RECORDS[r.key];
      setNav(rec.parent);setTitle(rec.title);
      $('fvHeader').hidden=true;$('fvPage').hidden=true;$('fvPage').innerHTML='';$('fvRecords').hidden=false;
      D.app()?.showRecords?.(r.key);recordsShown=true;
      finishBoot(shell);syncRefreshUI();return;
    }
    // Leave the record views only on navigation; re-renders must not close an open editor.
    if(recordsShown||!$('fvRecords').hidden){D.app()?.showRecords?.('');recordsShown=false;}
    $('fvRecords').hidden=true;
    $('fvHeader').hidden=false;$('fvPage').hidden=false;
    let page;
    if(r.kind==='added'){page=window.FanvueInstagram?.isRoute(r.key)?window.FanvueInstagram.page():hooks.addedRoute?hooks.addedRoute(r.key):null;
      if(!page)page={title:'Campaign not found',refreshLabel:'',body:'<section class="fv-panel fv-notfound"><h2>Campaign not found</h2><p>This campaign does not exist or has been archived.</p><a class="fv-control" href="#home">'+U.icon('home',15)+'Go to Dashboard</a></section>'};
      setTheme(shell,'',page.themeColor);
      setNav(page.navKey||'');
    }else{
      page=RENDER[r.key]({view:r.view,period:r.period});
      setNav(r.key);
    }
    setTitle(page.title);
    const chipDef=C.CAMPAIGNS.find(c=>c.key===page.chip);
    $('fvTitleChip').innerHTML=page.instagramIcon?U.chipIcon('instagram'):'';
    if(chipDef&&hooks.extraBody)page.body+=hooks.extraBody(chipDef.key)||'';
    $('fvTitle').textContent=page.title;
    $('fvTitle').title=page.title;
    const upd=$('fvUpdated');
    const stamp=page.updated?C.stamp(page.updated):'';
    const updateLabel=page.stale||(!historical()&&D.overviewStatus().error&&r.key!=='discord')?'Last verified ':'Updated ';
    upd.textContent=stamp?updateLabel+stamp.replace(/\s\d{4},/,','):'';
    upd.title=stamp?updateLabel+stamp:'';
    upd.classList.toggle('is-stale',!!page.stale);
    const refresh=$('fvRefresh');
    refresh.hidden=!page.refreshLabel;$('fvRefreshLabel').textContent=page.refreshLabel||'Refresh';
    refresh.setAttribute('aria-label',(page.refreshLabel||'Refresh')+' '+page.title+' data');
    $('fvHeaderExtra').innerHTML=!selectedHistory()&&hooks.headerExtra?hooks.headerExtra(r,page):'';
    syncReportDateControl();
    // The selected reporting date already appears in the header.
    if(selectedHistory()&&!liveAllTime()&&(reportLoading||reportError))page.body='<p class="fv-report-note" role="status">'+(reportLoading?'Loading…':'No saved report')+'</p>'+page.body;
    const key=r.kind+':'+r.key;
    if(lastHeader!==key){$('fvRefreshStatus').textContent='';$('fvRefreshStatus').className='fv-refresh-status';lastHeader=key;}
    const focus=captureFocus();
    const scrolls=new Map([...$('fvPage').querySelectorAll('.fv-table-wrap')].map(el=>[el.closest('.fv-table-panel')?.id,el.scrollLeft]));
    $('fvPage').classList.toggle('fv-campaign-layout',r.kind==='added'||(r.kind==='page'&&(NAV_ORDER.includes(r.key)||r.key==='discord'||r.key==='home')));
    $('fvPage').classList.toggle('fv-accounts-layout',r.kind==='page'&&r.key==='all-accounts');
    $('fvPage').classList.toggle('fv-dashboard-layout',r.kind==='page'&&r.key==='home');
    mountPage($('fvPage'),page.body,r.kind==='page'?'page:'+r.key:r.canonical);
    finishBoot(shell);
    for(const el of $('fvPage').querySelectorAll('.fv-table-wrap')){const id=el.closest('.fv-table-panel')?.id;if(scrolls.has(id))el.scrollLeft=scrolls.get(id);}
    drawCharts();
    restoreFocus(focus);
    syncRefreshUI();
  }
  // Dashboard tiles: all figures share one size, shrunk just enough for the longest to fit on one line.
  // Figures shrink together until the longest fits on one line; labels keep the same proportion to the figures,
  // so every tile looks the same whatever its size. Dashboard tiles share one size; each key-number card has its own.
  function fitGroup(vals,labels){
    // Skip until laid out (a hidden or not-yet-sized tile would read as zero width).
    if(!vals.length||vals.some(v=>!v.clientWidth))return;
    const set=px=>{vals.forEach(v=>{v.style.fontSize=px?px+'px':'';v.querySelectorAll('*:not(.fv-coverage)').forEach(c=>c.style.fontSize=px?px+'px':'');});
      labels.forEach(l=>l.style.fontSize='');};
    set(0);
    let size=parseFloat(getComputedStyle(vals[0].firstElementChild||vals[0]).fontSize)||25;
    const over=()=>vals.some(v=>{const w=v.clientWidth;return [...v.children].some(c=>c.getBoundingClientRect().width>w+0.5)||v.scrollWidth>w+0.5;});
    set(size);
    for(let i=0;i<40&&over();i++){size-=0.5;set(size);}
  }
  function runFitTiles(){
    const page=$('fvPage');
    // Each period card sizes its own tiles (owner, 26 Nov): a short "Last Week" figure shouldn't be
    // shrunk to match a longer "All Time" one three cards away.
    const cards=[...page.querySelectorAll('.fv-period-card')];
    if(cards.length)cards.forEach(card=>fitGroup([...card.querySelectorAll('.fv-tile-value')],[...card.querySelectorAll('.fv-tile-label')]));
    else fitGroup([...page.querySelectorAll('.fv-tile-value')],[...page.querySelectorAll('.fv-tile-label')]);
    for(const strip of page.querySelectorAll('.fv-panel.fv-strip'))for(const value of strip.querySelectorAll('.fv-metric-value')){
      value.style.fontSize='';for(const el of value.querySelectorAll('*:not(.fv-coverage)'))el.style.fontSize='';
      // Use the shared type scale; shrink only an unusually long individual value.
      if(value.scrollWidth>value.clientWidth+1)fitGroup([value],[]);
    }
  }
  // Several independent background refreshes (GTA, Discord, boosts) can all resolve within the
  // same tick after a tab regains focus, each calling fitTiles. Coalesce them into one pass so
  // they can't pile up redundant synchronous reflow work on the page (owner, 26 Nov: this was
  // making the site freeze after visiting Discord, switching tabs, then opening a campaign).
  let fitPending=false;
  function fitTiles(){
    if(fitPending)return;
    fitPending=true;
    requestAnimationFrame(()=>{fitPending=false;runFitTiles();});
  }
  const drawnCharts=new WeakMap();
  function drawCharts(){
    fitTiles();setTimeout(fitTiles,400);
    for(const host of $('fvPage').querySelectorAll('.fv-chart')){
      if(host.dataset.type==='table')continue;
      const m=U.getMeasure(host.id,host.dataset.measure),plot=host.querySelector('.fv-plot');if(!m||!plot)continue;
      const sig=JSON.stringify([plot.clientWidth,plot.clientHeight,U.chartPoints(m,reportNow()),m.key,m.format,m.unit]);
      if(drawnCharts.get(host)!==sig){U.drawChart(host,m,host.dataset.type);drawnCharts.set(host,sig);}
    }
  }
  function rerender(){if(current.kind==='records'){setNav(RECORDS[current.key].parent);return;}render();}

  /* ---------- events ---------- */
  function go(hash){if(location.hash==='#'+hash)rerender();else location.hash=hash;}
  function onHash(){
    const next=parseHash();
    if(next.canonical!==decodeURIComponent(location.hash.replace(/^#/,'')))history.replaceState(history.state,'','#'+next.canonical);
    const changedPage=next.kind!==current.kind||next.key!==current.key;
    current=next;
    if(next.kind==='page'){
      const state=pageState(next.key);state.view=next.view;
      if(next.key==='home')state.period=next.period||'all-time';
      else if(next.key==='discord')state.period=KPI_PERIODS.some(([key])=>key===next.view)?next.view:'all-time';
      else if(changedPage)state.period=selectedHistory()?'this-week':'all-time';
    }else if(next.kind==='added'&&changedPage){
      const state=pageState('added:'+next.key);state.view='tracked';state.period=selectedHistory()?'this-week':'all-time';
    }
    render();
    if(changedPage)window.scrollTo({top:0,behavior:'instant'in window?'instant':'auto'});
  }
  // The server owns every manual refresh. The browser only starts, observes and
  // displays it; closing/reloading a tab never owns or cancels provider work.
  const refreshEndpoint='/.netlify/functions/tracker-refresh';
  const refreshScopes={'home':'all','all-accounts':'accounts','gta-vi':'gta','viral-qrts':'gta','x-articles':'x','of-terms':'of','guru-promotion':'boosts','louis-experiments':'gta','discord':'discord'};
  const scopeForRoute=()=>current.kind==='added'?'registry':refreshScopes[current.kind==='records'?RECORDS[current.key]?.parent:current.key]||'summary';
  const busyJob=j=>!!j&&['queued','running'].includes(j.state);
  const REFRESH_RESET_MS=5*60_000,REFRESH_STALE_MS=30_000,REFRESH_SYNC_MS=90000;
  const finishedRecently=j=>{const at=Date.parse(j?.finishedAt||'');return Number.isFinite(at)&&Date.now()-at<REFRESH_RESET_MS;};
  const currentJob=j=>busyJob(j)&&(!Number.isFinite(j.expiresAt)||j.expiresAt>Date.now());
  const allJob=j=>j?.scope==='all'||j?.scope==='accounts';
  const relevantJob=j=>!!j&&(allJob(j)||j.scope===scopeForRoute()||(j.scope==='x'&&['of','boosts'].includes(scopeForRoute())));
  const legacySelectors='#refreshXStats,#reloadAllButton,#gtaRefreshButton,#discordRefreshButton,#reportingRefreshButton,[data-refresh]';
  const scopeForLegacy=e=>e.id==='reloadAllButton'?'all':e.id==='gtaRefreshButton'?'gta':e.id==='discordRefreshButton'?'discord':e.id==='reportingRefreshButton'?'summary':e.dataset.refresh==='boosts'?'boosts':e.dataset.refresh==='of'?'of':'x';
  let refreshStarting=false,refreshReading=null,lastRefreshRead=0,lastRefreshConfirmed=0,syncedRefreshId='',syncedRefreshResult=null,refreshSync=null,refreshGeneration=0,refreshDeployment='',refreshHiddenAt=0;
  let retryRefreshId='',retryRefreshAt=0,retriedRefreshId='';
  function resetRefreshState(){
    refreshGeneration++;
    if(refreshSync?.id===syncedRefreshId)syncedRefreshId='';
    refreshReading?.controller.abort();refreshReading=null;
    refreshStarting=false;refreshSync=null;activeRefresh=null;lastRefreshRead=0;lastRefreshConfirmed=0;
    syncRefreshUI();
  }
  function observeDeployment(deployment){
    if(!deployment)return;
    if(refreshDeployment&&deployment!==refreshDeployment)resetRefreshState();
    refreshDeployment=deployment;
  }
  let refreshStatusTimer=0;
  function syncRefreshUI(){
    clearTimeout(refreshStatusTimer);refreshStatusTimer=0;
    const run=activeRefresh,busy=busyJob(run),here=!!run&&current.kind!=='records',affected=relevantJob(run);
    const page=$('fvPage'),btn=$('fvRefresh'),progress=$('fvRefreshProgress'),track=$('fvRefreshTrack'),status=$('fvRefreshStatus');
    btn.disabled=busy;btn.classList.toggle('is-busy',busy&&here);
    if(busy&&here)btn.setAttribute('aria-busy','true');else btn.removeAttribute('aria-busy');
    page.classList.toggle('is-kpi-refreshing',busy&&here&&affected);
    for(const strip of page.querySelectorAll(':scope>.fv-panel.fv-strip')){
      if(busy&&here&&affected)strip.setAttribute('aria-busy','true');else strip.removeAttribute('aria-busy');
    }
    // Legacy record views use the same job and must not launch separate POSTs.
    for(const button of document.querySelectorAll(legacySelectors)){
      if(busy){button.disabled=true;button.dataset.durableRefresh='1';button.classList.toggle('is-refreshing',scopeForLegacy(button)===run.scope||allJob(run));button.setAttribute('aria-busy','true');}
      else if(button.dataset.durableRefresh){delete button.dataset.durableRefresh;button.disabled=false;button.classList.remove('is-refreshing');button.removeAttribute('aria-busy');}
    }
    for(const node of document.querySelectorAll('[data-x-refresh-status],#xRefreshStatus,#reloadAllStatus,#gtaRefreshStatus,#ofRefreshStatus,#boostRefreshStatus,#discordRefreshStatus')){
      if(!run){node.textContent='';node.removeAttribute('title');node.classList.remove('is-error','is-success');continue;}
      node.textContent=busy?'Updating…':(run.state==='complete'?'Updated':'');
      node.removeAttribute('title');
      node.classList.toggle('is-error',run.state==='failed');node.classList.toggle('is-success',run.state==='complete');
    }
    progress.hidden=!(busy&&here&&!btn.hidden);
    if(progress.hidden){
      $('fvRefreshFill').style.width='0%';$('fvRefreshCount').textContent='';$('fvRefreshStage').textContent='';track.setAttribute('aria-valuemax','1');track.setAttribute('aria-valuenow','0');track.removeAttribute('aria-valuetext');
      const ok=run?.state==='complete',remaining=ok?Date.parse(run.finishedAt||'')+5000-Date.now():0;
      if(run&&!busy&&affected&&ok&&remaining>0){status.textContent='Updated';status.className='fv-refresh-status is-ok';status.removeAttribute('title');status.setAttribute('aria-label','Updated');refreshStatusTimer=setTimeout(syncRefreshUI,remaining+25);}
      else{status.textContent='';status.className='fv-refresh-status';status.removeAttribute('title');status.removeAttribute('aria-label');}
      return;
    }
    const total=Math.max(1,run.total||1),completed=Math.min(total,Math.max(0,run.completed||0));
    $('fvRefreshStage').textContent=run.state==='queued'?'Starting…':'Updating…';
    $('fvRefreshStage').removeAttribute('title');
    $('fvRefreshCount').textContent=completed+' / '+total;
    track.setAttribute('aria-valuemax',String(total));track.setAttribute('aria-valuenow',String(completed));track.setAttribute('aria-valuetext',completed+' of '+total+' refresh tasks completed');
    $('fvRefreshFill').style.width=(100*completed/total)+'%';
    status.textContent='';
  }
  function acceptRefresh(job,{submitted=false}={}){
    if(!job||!job.id||!job.scope||!['queued','running','complete','failed'].includes(job.state)){
      if(!refreshStarting){activeRefresh=null;syncRefreshUI();}return;
    }
    if(currentJob(job)){
      // All tasks settled, even if an older deployment missed its terminal write.
      if(job.total>0&&job.completed>=job.total&&job.done?.length>=job.total){
        job={...job,state:job.issues?.length?'failed':'complete',finishedAt:job.finishedAt||job.startedAt};
      }else{activeRefresh=job;syncRefreshUI();return;}
    }
    if(busyJob(job)){activeRefresh=null;syncRefreshUI();return;}
    const observed=submitted||activeRefresh?.id===job.id;
    if(!observed&&!finishedRecently(job)){activeRefresh=null;syncRefreshUI();return;}
    // Report hydration is read-only and never holds the progress bar at 6/6.
    // A newly opened page starts idle, even when a recent job completed.
    activeRefresh=observed?(job.id===syncedRefreshId?syncedRefreshResult||job:job):null;
    syncRefreshUI();
    // A device may lose its connection while downloading a completed job's
    // saved reports. Allow one read-only retry; never restart provider work.
    const retry=job.id===retryRefreshId&&Date.now()>=retryRefreshAt&&job.id!==retriedRefreshId;
    if((job.id===syncedRefreshId&&!retry)||refreshSync?.id===job.id)return;
    if(retry){retriedRefreshId=job.id;retryRefreshId='';}
    const token={id:job.id,generation:refreshGeneration};
    refreshSync=token;syncedRefreshId=job.id;syncedRefreshResult=job;
    void (async()=>{
      let result=job,timer,hydrationFailed=false;
      try{
        const scopes=job.scope==='all'||job.scope==='accounts'?['x','gta','of','boosts']:job.scope==='x'?['x','of','boosts']:['gta','of','boosts'].includes(job.scope)?[job.scope]:[];
        const calls=[];
        if(scopes.length&&D.app()?.syncVerifiedRefresh)calls.push(D.app().syncVerifiedRefresh(scopes));
        if(job.scope!=='discord'&&D.rep()?.syncVerifiedRefresh)calls.push(D.rep().syncVerifiedRefresh());
        if(job.snapshot&&D.rep()?.acceptDiscordRefresh)calls.push(D.rep().acceptDiscordRefresh(job.snapshot));
        if(job.scope==='accounts'||job.scope==='all')calls.push(loadDirectory());
        if(job.scope==='registry'||job.scope==='all'||job.scope==='accounts')calls.push(window.FanvueCampaigns?.load?.());
        const outcomes=await Promise.race([Promise.allSettled(calls),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),REFRESH_SYNC_MS);})]);
        if(!outcomes||outcomes.some(x=>x.status==='rejected'||x.value===false)){hydrationFailed=true;result={...job,state:'failed',issues:[...(job.issues||[]),'Saved reports could not all be reloaded in this tab.']};}
      }catch{hydrationFailed=true;result={...job,state:'failed',issues:[...(job.issues||[]),'Saved reports could not all be reloaded in this tab.']};}
      finally{clearTimeout(timer);}
      if(refreshSync!==token||token.generation!==refreshGeneration)return;
      refreshSync=null;syncedRefreshResult=result;
      if(hydrationFailed&&!retry){retryRefreshId=job.id;retryRefreshAt=Date.now()+30_000;}else if(retryRefreshId===job.id){retryRefreshId='';}
      if(activeRefresh?.id===job.id&&!busyJob(activeRefresh))activeRefresh=result;
      try{rerender();}finally{syncRefreshUI();}
    })();
  }
  function pullRefreshStatus(){
    if(refreshStarting)return Promise.resolve(null);
    if(refreshReading)return refreshReading.promise;
    lastRefreshRead=Date.now();
    const token={generation:refreshGeneration,controller:new AbortController(),promise:null};
    refreshReading=token;
    token.promise=(async()=>{
      const timer=setTimeout(()=>token.controller.abort(),12000);
      try{
        const res=await fetch(refreshEndpoint,{cache:'no-store',signal:token.controller.signal});
        const data=await res.json();if(!res.ok||!data.ok)throw Error('Refresh status unavailable');
        if(!refreshStarting&&token.generation===refreshGeneration){
          observeDeployment(data.deployment);lastRefreshConfirmed=Date.now();acceptRefresh(data.refresh||null);
        }
        return data.refresh||null;
      }catch{
        if(token.generation===refreshGeneration&&!refreshStarting&&busyJob(activeRefresh)&&
           (!lastRefreshConfirmed||Date.now()-lastRefreshConfirmed>=REFRESH_STALE_MS||!currentJob(activeRefresh))){
          activeRefresh=null;syncRefreshUI();
        }
        return undefined;
      }finally{clearTimeout(timer);if(refreshReading===token)refreshReading=null;}
    })();
    return token.promise;
  }
  async function onRefresh(scope=scopeForRoute()){
    if(typeof scope!=='string')scope=scopeForRoute();
    if(current.kind==='added'&&window.FanvueInstagram?.isRoute(current.key)&&scope==='registry'){await window.FanvueInstagram.reload(true);return;}
    // An explicit refresh always leaves historical viewing first. Passive
    // provider updates never change the selected date.
    if(refreshStarting||busyJob(activeRefresh))return;
    if(selectedHistory())returnToToday();
    refreshStarting=true;const generation=++refreshGeneration;
    refreshReading?.controller.abort();refreshReading=null;refreshSync=null;
    const previous=activeRefresh;
    activeRefresh={scope,state:'queued',completed:0,total:scope==='all'||scope==='accounts'?7:scope==='summary'?1:2,label:'Starting refresh…',issues:[]};
    syncRefreshUI();
    try{
      const res=await fetch(refreshEndpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scope}),cache:'no-store',keepalive:true,signal:AbortSignal.timeout(20000)});
      const data=await res.json();if(!res.ok||!data.ok||!data.refresh)throw Error('Refresh could not start');
      if(generation!==refreshGeneration)return;
      refreshStarting=false;observeDeployment(data.deployment);lastRefreshConfirmed=Date.now();acceptRefresh(data.refresh,{submitted:true});
    }catch{
      if(generation!==refreshGeneration)return;
      refreshStarting=false;const job=await pullRefreshStatus();
      if(generation!==refreshGeneration)return;
      if(!job||(!busyJob(job)&&job.id===previous?.id)){
        activeRefresh={scope,state:'failed',completed:0,total:1,label:'Latest available data',issues:['Refresh could not be confirmed. Retry when connected.']};syncRefreshUI();
      }
    }finally{if(generation===refreshGeneration)refreshStarting=false;}
  }
  // Table interactions do not destroy or redraw the chart, header, KPI cards or sidebar.
  function rerenderTable(id){
    const host=$('fvPage'),old=host.querySelector('#'+CSS.escape(id));
    if(!old||!['page','added'].includes(current.kind)){rerender();return;}
    const focus=captureFocus(),wrap=old.querySelector('.fv-table-wrap'),left=wrap?.scrollLeft||0;
    const page=current.kind==='added'?(window.FanvueInstagram?.isRoute(current.key)?window.FanvueInstagram.page():hooks.addedRoute?.(current.key)):RENDER[current.key]({view:current.view}),tpl=document.createElement('template');
    if(!page){rerender();return;}
    tpl.innerHTML=page.body;
    const next=tpl.content.querySelector('#'+CSS.escape(id));
    if(!next){rerender();return;}
    const signature=sectionSignature(next);
    U.hideTip();
    // Retain the actual scroll container and controls whenever the schema is unchanged.
    const nextWrap=next.querySelector('.fv-table-wrap'),table=wrap?.querySelector('table'),fresh=nextWrap?.querySelector('table');
    const stable=table&&fresh&&table.querySelector('colgroup')?.outerHTML===fresh.querySelector('colgroup')?.outerHTML;
    if(stable){
      table.querySelector('thead').replaceWith(fresh.querySelector('thead'));
      table.querySelector('tbody').replaceWith(fresh.querySelector('tbody'));
      const a=old.querySelector('[data-mobile-sort]'),b=next.querySelector('[data-mobile-sort]');if(a&&b){a.value=b.value;a.toggleAttribute('data-user-sort',b.hasAttribute('data-user-sort'));}
       renderedSections.set(old,signature);
    }else{renderedSections.set(next,signature);old.replaceWith(next);}
    const w=host.querySelector('#'+CSS.escape(id)+' .fv-table-wrap');if(w)w.scrollLeft=left;
    restoreFocus(focus);
  }
  function onClick(e){
    const t=e.target;
    const postTile=t.closest('[data-posts-chart]');
    if(postTile){const state=chartState(pageKey(),postTile.dataset.postsChart);state.measure='posts';state.type='';rerender();return;}
    const sort=t.closest('[data-sort]');
    if(sort){const st=tableState(pageKey(),sort.dataset.table),k=sort.dataset.sort;st.sort=st.sort?.key===k?{key:k,dir:-st.sort.dir,user:true}:{key:k,dir:k==='account'||k==='name'||k==='week'||k==='cpc'?1:-1,user:true};rerenderTable(sort.dataset.table);return;}
    const exp=t.closest('[data-expand]');
    if(exp){const st=tableState(pageKey(),exp.dataset.table),k=exp.dataset.expand;if(st.expanded.has(k))st.expanded.delete(k);else st.expanded.add(k);rerenderTable(exp.dataset.table);return;}
    const replyRow=t.closest('#reply-packages tr.fv-row');
    if(replyRow&&!t.closest('a,button,input,select,textarea')){replyRow.querySelector('[data-expand]')?.click();return;}
    const instagramRow=t.closest('#instagram-publishers tr.fv-row');
    if(instagramRow&&!t.closest('a,button,input,select,textarea')){instagramRow.querySelector('[data-expand]')?.click();return;}
    const period=t.closest('[data-period]');
    if(period&&KPI_PERIODS.some(([key])=>key===period.dataset.period)){pageState(pageKey()).period=period.dataset.period;if(pageKey()==='home')go(homeHash(current.view,period.dataset.period));else if(pageKey()==='discord')go('discord/'+period.dataset.period);else rerender();return;}
    const view=t.closest('[data-view]');
    if(view&&current.kind==='added'){pageState(pageKey()).view=view.dataset.view;rerender();return;}
    if(view&&current.kind==='page'){if(current.key==='home')go(homeHash(view.dataset.view,selectedPeriod('home')));else{const def=defaultView(current.key);go(current.key+(view.dataset.view===def?'':'/'+view.dataset.view));}return;}
    const ct=t.closest('[data-chart-type]');
    if(ct){const st=chartState(pageKey(),ct.dataset.chart);st.type=ct.dataset.chartType;rerender();return;}
     const reset=t.closest('[data-reset]');
    if(reset){const st=tableState(pageKey(),reset.dataset.reset);st.q='';st.filter='';if(st.xf)for(const k of Object.keys(st.xf))st.xf[k]='';rerender();return;}
    if(t.closest('[data-retry]')){void onRefresh('summary');return;}
  }
  const pageKey=()=>current.kind==='page'?current.key:'added:'+current.key;
  const defaultView=k=>k==='home'||NAV_ORDER.includes(k)?'tracked':k==='discord'?'weekly-history':'';
  function onInput(e){
    const s=e.target.closest('[data-search]');
    if(s){tableState(pageKey(),s.dataset.search).q=s.value;rerenderTable(s.dataset.search);}
  }
  function onChange(e){
    const sort=e.target.closest('[data-mobile-sort]');
    if(sort){const [key,dir]=sort.value.split(':');if(key&&[1,-1].includes(Number(dir))){tableState(pageKey(),sort.dataset.mobileSort).sort={key,dir:Number(dir),user:true};rerenderTable(sort.dataset.mobileSort);}return;}
    const m=e.target.closest('[data-chart-measure]');
    if(m){const st=chartState(pageKey(),m.dataset.chartMeasure);st.measure=m.value;st.type='';rerender();return;}
    const xf=e.target.closest('[data-xfilter]');
    if(xf){const st=tableState(pageKey(),xf.dataset.table);(st.xf||(st.xf={group:'',type:'',live:'',pay:''}))[xf.dataset.xfilter]=xf.value;rerender();return;}
    const f=e.target.closest('[data-filter]');
    if(f){tableState(pageKey(),f.dataset.filter).filter=f.value;rerender();}
  }


  let rerenderQueued=false;
  function queueRerender(){if(rerenderQueued)return;rerenderQueued=true;requestAnimationFrame(()=>{rerenderQueued=false;rerender();});}

  function resetReportPeriods(){
    const period=selectedHistory()?'this-week':'all-time';
    for(const s of Object.values(ui))s.period=period;
    pageState(current.kind==='added'?'added:'+current.key:current.key).period=period;
    if(current.kind==='page'&&current.key==='home'){
      history.replaceState(history.state,'','#'+homeHash(current.view,period));current=parseHash();
    }else if(current.kind==='page'&&current.key==='discord'&&KPI_PERIODS.some(([k])=>k===current.view)){
      history.replaceState(history.state,'','#discord/'+period);current=parseHash();
    }
  }
  function syncReportDateControl(){
    const button=$('fvReportDateButton'),input=$('fvReportDateInput');
    if(!button||!input)return;
    input.max=realDay();input.value=reportDate||realDay();
    $('fvReportDateLabel').textContent=reportDate?C.dayShort(reportDate):'Today';
    button.title=reportDate?'Weekly reporting date: '+C.dayLong(reportDate):'Weekly reporting date: Today';
    button.setAttribute('aria-label',button.title);
    button.classList.toggle('is-historical',selectedHistory());
  }
  function closeReportDate(){
    const pop=$('fvReportDatePopover'),button=$('fvReportDateButton');
    if(pop)pop.hidden=true;if(button)button.setAttribute('aria-expanded','false');
  }
  function returnToToday(){
    reportGeneration++;reportDate='';reportBundle=null;reportError='';reportLoading=false;
    resetReportPeriods();closeReportDate();render();
  }
  async function chooseReportDate(date){
    if(date===realDay()||!date){returnToToday();return;}
    if(!C.validDay(date)||C.londonDay(date+'T12:00:00Z')!==date||date>realDay())return;
    const token=++reportGeneration;
    reportDate=date;reportBundle=reportCache.get(date)||null;reportError='';reportLoading=!reportBundle;
    resetReportPeriods();closeReportDate();render();
    if(reportBundle)return;
    try{
      const response=await fetch('/.netlify/functions/reporting-history?date='+encodeURIComponent(date),{cache:'no-store',signal:AbortSignal.timeout(30000)});
      const data=await response.json();
      if(!response.ok||!data.ok||data.date!==date||!Array.isArray(data.overview?.campaigns))throw Error(data.error||'Historical report unavailable.');
      if(token!==reportGeneration)return;
      reportBundle=data;reportCache.set(date,data);
      if(reportCache.size>12)reportCache.delete(reportCache.keys().next().value);
    }catch(e){if(token===reportGeneration)reportError=String(e.message||'Historical report unavailable.');}
    finally{if(token===reportGeneration){reportLoading=false;render();}}
  }
  let liveRenderDay=realDay();
  function checkLiveRollover(){
    const d=realDay();if(d===liveRenderDay)return;
    const weekChanged=C.weekStart(d)!==C.weekStart(liveRenderDay);liveRenderDay=d;
    if(!selectedHistory()){if(weekChanged)resetReportPeriods();render();}
    else if(liveAllTime())render();
  }
  function init(){
    // Header icons are injected so static HTML stays text-only.
    $('fvRefresh').insertAdjacentHTML('afterbegin',U.icon('refresh',15));
    $('fvReportDateButton').insertAdjacentHTML('afterbegin',U.icon('calendar',15));
    $('fvReportDateButton').addEventListener('click',()=>{
      const pop=$('fvReportDatePopover');pop.hidden=!pop.hidden;$('fvReportDateButton').setAttribute('aria-expanded',String(!pop.hidden));
      if(!pop.hidden)syncReportDateControl();
    });
    $('fvReportDateInput').addEventListener('change',e=>void chooseReportDate(e.target.value));
    $('fvReportYesterday').addEventListener('click',()=>void chooseReportDate(C.addDays(realDay(),-1)));
    $('fvReportToday').addEventListener('click',returnToToday);
    document.addEventListener('click',e=>{if(!e.target.closest?.('#fvReportDateControl'))closeReportDate();});
    document.addEventListener('keydown',e=>{if(e.key==='Escape')closeReportDate();});
    $('fvMenu').innerHTML=U.icon('menu',26);$('fvDrawerClose').innerHTML=U.icon('close',20);
    $('fvBack').innerHTML=U.icon('arrowLeft',16)+'<span>Back</span>';
    $('fvBack').setAttribute('aria-label','Back to Dashboard');
    $('fvBack').addEventListener('click',()=>go('home'));
    U.bindTips(document.body);
    const page=$('fvPage');
    page.addEventListener('click',onClick);page.addEventListener('input',onInput);page.addEventListener('change',onChange);
    window.setInterval(()=>U.refreshAges(page),1000);
    $('fvRefresh').addEventListener('click',()=>void onRefresh());
    document.addEventListener('click',e=>{const button=e.target.closest?.(legacySelectors);if(!button)return;e.preventDefault();e.stopImmediatePropagation();void onRefresh(scopeForLegacy(button));},true);
    // Registry and publisher directory were previously only loaded on entry.
    // Re-read shared saved state on visible devices without launching refresh jobs.
    const syncPassiveMetadata=()=>{
      if(document.hidden||historical()||refreshStarting||currentJob(activeRefresh))return;
      void window.FanvueCampaigns?.syncIfDue?.();
      void window.FanvueDirectory?.syncIfDue?.();
    };
    const wakeRefresh=()=>{
      if(document.hidden){if(!refreshHiddenAt)refreshHiddenAt=Date.now();return;}
      checkLiveRollover();
      const now=Date.now();
      if((refreshHiddenAt&&now-refreshHiddenAt>=REFRESH_RESET_MS)||(lastRefreshRead&&now-lastRefreshRead>=REFRESH_RESET_MS))resetRefreshState();
      refreshHiddenAt=0;
      syncPassiveMetadata();
      void pullRefreshStatus();
    };
    document.addEventListener('visibilitychange',wakeRefresh);
    window.addEventListener('pagehide',()=>{refreshHiddenAt=Date.now();});
    window.addEventListener('pageshow',wakeRefresh);window.addEventListener('focus',wakeRefresh);window.addEventListener('online',wakeRefresh);
    window.setInterval(()=>{
      if(document.hidden){if(!refreshHiddenAt)refreshHiddenAt=Date.now();return;}
      checkLiveRollover();
      if((refreshHiddenAt&&Date.now()-refreshHiddenAt>=REFRESH_RESET_MS)||(lastRefreshRead&&Date.now()-lastRefreshRead>=REFRESH_RESET_MS)){wakeRefresh();return;}
      if(activeRefresh&&!busyJob(activeRefresh)&&activeRefresh.finishedAt&&!finishedRecently(activeRefresh)){activeRefresh=null;syncRefreshUI();}
      syncPassiveMetadata();
      if(Date.now()-lastRefreshRead>=(busyJob(activeRefresh)?2000:12000))void pullRefreshStatus();
    },2000);
    void pullRefreshStatus();
    // Feed updates keep the menu open; selecting a destination closes it.
    const setMenuOpen=(open,focus=false)=>{
      $('fvShell').classList.toggle('is-nav-open',open);
      $('fvMenu').setAttribute('aria-expanded',String(open));
      $('fvMenu').setAttribute('aria-label',open?'Close menu':'Open menu');
      if(focus&&!open)$('fvMenu').focus({preventScroll:true});
    };
    const close=()=>setMenuOpen(false,true);
    $('fvMenu').addEventListener('click',()=>setMenuOpen(!$('fvShell').classList.contains('is-nav-open')));
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('fvShell').classList.contains('is-nav-open'))close();});
    $('fvNav').addEventListener('click',e=>{const pager=e.target.closest?.('[data-fv-nav-page]');if(pager){showNavPage(navPage+(pager.dataset.fvNavPage==='next'?1:-1));return;}const link=e.target.closest?.('a[href^="#"]');if(link){const dest=parseHash(link.hash);if(dest.kind==='page'&&dest.key!=='home'){pageState(dest.key).period='all-time';}else if(dest.kind==='added'){const state=pageState('added:'+dest.key);state.period='all-time';state.view='tracked';}if(link.hash===location.hash){e.preventDefault();onHash();}if($('fvShell').classList.contains('is-nav-open'))close();}});
    $('fvDrawerClose').addEventListener('click',close);
    $('fvScrim').addEventListener('click',close);
    window.addEventListener('hashchange',onHash);
    window.addEventListener('xtracker:campaign-overview',queueRerender);
    window.addEventListener('xtracker:data',queueRerender);
    window.addEventListener('xtracker:discord',queueRerender);
    // Tile figures are re-fitted once the display font has loaded (it is wider than the fallback).
    document.fonts?.ready?.then(()=>{if(current.kind!=='records')fitTiles();});document.fonts?.load?.('900 25px Montserrat').then(()=>{if(current.kind!=='records')fitTiles();}).catch(()=>{});document.fonts?.addEventListener?.('loadingdone',()=>{if(current.kind!=='records')fitTiles();});
    let w=window.innerWidth;
    window.addEventListener('resize',()=>{queueNavFit();if(window.innerWidth>=768&&$('fvShell').classList.contains('is-nav-open'))setMenuOpen(false);if(Math.abs(window.innerWidth-w)<2)return;w=window.innerWidth;U.hideTip();if(current.kind!=='records')drawCharts();},{passive:true});
    // Reload-all reports Discord status through these hooks; they reuse the
    // validated Discord adapter instead of the superseded standalone scripts.
    window.XTrackerDiscordMembers={refresh:()=>D.rep()?.refreshDiscord?.(true)};
    window.XTrackerDiscordCourse={refresh:()=>D.rep()?.refreshDiscord?.(true)};
    // Browser reload is a fresh landing view, not a continuation of an old filter URL.
    // Keep intentional deep links when opened normally and leave record pages untouched.
    const navigation=window.performance?.getEntriesByType?.('navigation')?.[0];
    if(navigation?.type==='reload'||(!navigation&&window.performance?.navigation?.type===1)){
      const route=parseHash();
      const landing=route.kind==='added'?'campaign/'+route.key:route.kind==='page'&&(route.key==='home'||NAV_ORDER.includes(route.key)||route.key==='discord')?route.key:'';
      if(landing)history.replaceState(history.state,'','#'+landing);
    }
    onHash();
    document.fonts?.ready?.then(queueNavFit);
  }
  window.FanvueApp=Object.freeze({hooks,rerender,go,parseHash,RECORDS,LEGACY,PAGES,data:D,state:pageState,tableState,
    reportingDate:Object.freeze({day:reportDay,now:reportNow,historical,selectedHistory,reconstruction,registry:()=>historical()?reportBundle?.registry||{campaigns:[],builtIns:{},loaded:true}:null}),
    placementColumns,publicationAge,metric,outcomeItems,overviewTabs,campaignChart,customCampaignBody,reporting:Object.freeze({liveRecords,liveSpend,paidSpend,spendFor,liveQuantity,xKpis,periodTotals,dashboardCpc,accountRows,accountHistory,conversionsPanel,markAccountValue,discordStats,datedClicks,dashboardClickSources,shortIoDaily,xHistory,postReport,paidPostReport,pages:RENDER})});
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
