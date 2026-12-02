/* Confirmed payment dates and separately stored reporting-week assumptions. */
(function(root){
'use strict';
// Finance date ingestion: calendar dates are UK day labels, not inferred publication dates.
function paymentDay(value){
 if(value===null||value===undefined||value==='')return '';
 let y,m,d;
 if(value instanceof Date){if(!Number.isFinite(value.getTime()))return '';return value.toISOString().slice(0,10);}
 if(typeof value==='number'&&Number.isFinite(value)&&value>=35000&&value<=80000){return new Date(Date.UTC(1899,11,30)+Math.floor(value)*86400000).toISOString().slice(0,10);}
 const s=String(value).trim();let match=s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
 if(match){[,y,m,d]=match.map(Number);}else{match=s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);if(!match)return '';[,d,m,y]=match.map(Number);}
 const date=new Date(Date.UTC(y,m-1,d));if(date.getUTCFullYear()!==y||date.getUTCMonth()!==m-1||date.getUTCDate()!==d)return '';
 return date.toISOString().slice(0,10);
}
// Explicit dates from ordinary spreadsheet cells, never cell pop-up notes.
function paymentDetailsDate(value,cost){
 const text=String(value??'');
 const months={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
 const dates=[...text.matchAll(/\bpaid\s*(?:\(\s*user confirmed\s+|confirmed by user\s+|on\s+)?(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})\b/gi)].map(m=>{const month=months[m[2].slice(0,3).toLowerCase()];return month?paymentDay(m[3]+'-'+String(month).padStart(2,'0')+'-'+m[1].padStart(2,'0')):'';}).filter(Boolean);
 dates.push(...[...text.matchAll(/\bpaid\s+(?:on\s+)?(\d{4}-\d{2}-\d{2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{4})\b/gi)].map(m=>paymentDay(m[1])).filter(Boolean));
 if(new Set(dates).size!==1)return {};
 const paidAt=dates[0],out={paidAt,paymentDateSource:'Spreadsheet Payment Details'};
 const explicit=[...text.matchAll(/\$([\d,]+(?:\.\d{1,2})?)\s*(?:USD\s*)?(?:crypto\s+|PayPal\s+|USDT\s+)?paid\s+(?:on\s+)?(?:\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{4})\b/gi)];
 if(explicit.length===1&&typeof cost==='number'){const amount=Number(explicit[0][1].replace(/,/g,''));if(Number.isFinite(amount)&&amount>=0&&amount<cost)out.datedPaidAmount=amount;}
 return out;
}
// Explicit owner payment confirmations (not post publication dates).
// 25 Nov: all six unpaid at 16:38 UTC, then confirmed paid at 16:53 UTC.
// 16 Nov 15:19–15:39 UTC: explicit Aaliyah $80, Insomnia $70 and Alina $50 QRT payments.
// 20 Nov 16:35 UTC: exact payment confirmations for Quam, Yashal, AI Doctor, Zoey, Arkav, NetKlips, Zoraiz and Elise; ambiguous Obsrvate amount excluded.
// The source sheet remains authoritative for total cost; changed amounts retain an undated remainder.
const confirmed={
 'GTAM|kyronis_talks':['2026-11-25',180],
 'GTAM|doctoramna11':['2026-11-25',50],
 'GTAM|insomnia_vip':['2026-11-25',100],
 'GTAM|aiwithaman':['2026-11-25',30],
 'GTAM|nekt_0':['2026-11-25',70],
 'GTAM|_yashalali':['2026-11-25',50],
 'GTAQ|alinadavy20':['2026-11-16',50],
 'GTAQ|iluv_papi':['2026-11-16',50],
 'GTAQ|aaliyah | ai':['2026-11-16',80],
 'GTAQ|insomnia_vip':['2026-11-16',70],
 'GTAQ|quam':['2026-11-20',75],
 'GTAQ|yashal ai':['2026-11-20',50],
 'GTAQ|ai doctor':['2026-11-20',50],
 'GTAQ|zoey bennett':['2026-11-20',100],
 'GTAQ|arkavx':['2026-11-20',100],
 'GTAQ|netklips':['2026-11-20',120],
 'GTAQ|zoraiz ai':['2026-11-20',40],
 'GTAQ|elise perry':['2026-11-20',70]
};
function confirmedPayment(row){
 if(row.paid!==true||row.planned===true||paymentDay(row.paidAt))return row;
 const key=row.campaign+'|'+String(row.publisher||'').trim().replace(/^@/,'').toLowerCase(),p=confirmed[key];
 if(!p||row.identityAmbiguous||typeof row.cost!=='number'||row.cost<p[1])return row;
 return {...row,paidAt:p[0],datedPaidAmount:p[1],paymentDateSource:'Owner-confirmed payment'};
}

// Remove the legacy synthetic allocation date without changing genuine source dates.
function confirmedPlan(row){
 if(row.planDateSource!=='Owner-confirmed separate QRT allocation')return row;
 const {plannedAt,datedPlannedAmount,planDateSource,...source}=row;
 return source;
}
// Owner confirmed on 28 Nov that no existing OF Terms payment was made
// in the reporting week starting 23 Nov. This is an upper bound, NOT a date.
// In particular OF5 has no own publication or explicit payment date.
// Owner-confirmed reporting weeks, 29–30 November 2026. These are fixed
// calendar-week classifications, not fabricated individual payment dates.
const ownerWeeks=[
 {gid:1700251126,tabs:['X Accounts 16 (Mandy QRTs)','X Accounts 17 (Mandy QRTs)','X Accounts 17 (Article QRTs V2)'],week:'2026-11-23',cutoff:'2026-11-30',confirmedOn:'30 Nov 2026'},
 {gid:697482283,tabs:['X Accounts 17 (GTA VI QRTs V2)','X Accounts 16 (GTA VI QRTs V2)','X Accounts 16 (GTA VI QRTs)'],week:'2026-11-30',cutoff:'2026-12-06',confirmedOn:'30 Nov 2026'},
 {gid:1636113127,tabs:['X Accounts 15 (GTA VI QRTs)'],week:'2026-11-23'},
 {gid:1074485134,tabs:['X Accounts 14 (GTA VI V2)'],week:'2026-11-16'},
 {gid:1589347864,tabs:['IG Accounts 3 (GTA VI)'],week:'2026-11-16',cutoff:'2026-11-30',confirmedOn:'30 Nov 2026'},
 {gid:510249882,tabs:['X Accounts 13 (OF Terms)'],week:'2026-11-16'},
 {gid:274433746,tabs:['X Accounts 12 (GTA)'],week:'2026-11-16',cutoff:'2026-11-30',confirmedOn:'30 Nov 2026'}
];
function ownerWeekRule(row){
 if(row?.sourceReportingWeekPolicy==='unassigned')return null;
 if(row?.sourceReportingWeekPolicy==='assigned'){
   const week=paymentDay(row.sourceReportingWeekStart),cutoff=paymentDay(row.sourceReportingWeekCutoff);
   if(!week||!cutoff||new Date(week+'T12:00:00Z').getUTCDay()!==1||cutoff<week)return null;
   // An explicitly assigned sheet is a reporting batch, not an individual payment-date filter.
   return {week,cutoff,confirmedOn:'spreadsheet metadata'};
 }
 const gid=Number(row?.sourceGid),tab=String(row?.sourceTab||'').trim().toLowerCase();
 const rule=ownerWeeks.find(w=>w.gid===gid)||ownerWeeks.find(w=>w.tabs.some(t=>t.toLowerCase()===tab));
 // These are historical classifications, not a permanent assignment for new payments.
 const paid=paymentDay(row?.paidAt),cutoff=rule?.cutoff||(rule?.gid===274433746?'2026-11-30':'2026-11-29');
 return rule&&paid&&paid>cutoff?null:rule;
}
function ownerReportingWeek(row){return ownerWeekRule(row)?.week||'';}
const ownerArticleNoSpendWeeks=['2026-11-16','2026-11-23'];
function reconcileRow(row,campaign,paidRepost=false){
 // The explicit source checkbox vetoes a stale or synthetic paid flag.
 const verified=row.sheetPaid===false&&row.paid!==false?{...row,paid:false}:row;
 const source=confirmedPlan(confirmedPayment(verified)),rule=ownerWeekRule(source),week=rule?.week||'';
 // Remove stale historical classification from cached rows when a later real payment is known.
 const {reportingWeekStart,reportingWeekSource,...rest}=source;
 const tagged=['assigned','unassigned'].includes(source.sourceReportingWeekPolicy);
 const oldWeek=String(reportingWeekSource||'').startsWith('Owner-confirmed source sheet reporting week')||(tagged&&String(reportingWeekSource||'').startsWith('Owner-confirmed Guru RT batch'));
 const r=!week&&oldWeek?rest:source;
 // Owner confirmed the existing Guru RT batch belongs to 23–29 November.
 // Classify only sheet-paid repost bookings; preserve real original-post dates.
 if(!tagged&&campaign.id==='guru-rts'&&paidRepost&&(['X Accounts 11 (Article RTs)','X Accounts 11 (Guru RTs)'].includes(r.sourceTab)||Number(r.sourceGid)===1132065121)&&r.paid===true&&(!paymentDay(r.paidAt)||paymentDay(r.paidAt)<='2026-11-29'))
   return {...r,reportingWeekStart:'2026-11-23',reportingWeekSource:'Owner-confirmed Guru RT batch (29 Nov 2026)',reportingNoSpendWeeks:[]};
 if(week){
   const {reportingUndatedHistorical,...classified}=r;
   return {...classified,reportingWeekStart:week,reportingWeekSource:'Owner-confirmed source sheet reporting week ('+(rule.confirmedOn||'29 Nov 2026')+')',...(tagged?{reportingNoSpendWeeks:[]}: {})};
 }
 // Fixed owner-confirmed zero spend weeks, not a deletion of historical costs.
 if((campaign.id==='x-articles'&&campaign.source==='ARTICLE_TRACKER')||
    (campaign.id==='article-rts'&&r.sourceTab==='X Accounts 11 (Article RTs)'))
   return {...r,reportingNoSpendWeeks:ownerArticleNoSpendWeeks};
 if(campaign.id==='of-terms'&&r.paid===true&&!paymentDay(r.paidAt)&&r.code==='OF5'&&String(r.publisher||'').trim().toLowerCase()==='eyeingai'&&Number(r.cost)===200)
   return {...r,reportingPaidBefore:'2026-11-23',reportingPaidBeforeSource:'Owner-confirmed no OF Terms spend in week starting 23 Nov 2026'};
 return r;
}
function applyPaymentDates(overview){
 if(!overview||!Array.isArray(overview.campaigns))return overview;
 return {...overview,campaigns:overview.campaigns.map(c=>({...c,...(Array.isArray(c.rows)?{rows:c.rows.map(r=>reconcileRow(r,c))}:{}),...(Array.isArray(c.paidReposts)?{paidReposts:c.paidReposts.map(r=>reconcileRow(r,c,true))}:{})}))};
}
// Retain first-observed dates as provenance only for non-GTA financial records.
// Existing owner-confirmed historical week classifications remain unchanged. Never change source paidAt.
const POLICY_DAY='2026-11-28';
const ukDay=value=>{const d=new Date(value);if(!Number.isFinite(d.getTime()))return POLICY_DAY;const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;};
const normal=v=>String(v??'').trim().toLowerCase();
function reportingIdentity(row,source){
 const group=normal(row.campaign||source);
 if(group==='gtam'&&row.trackingUrl)return 'gtam|'+normal(row.trackingUrl);
 if(row.code)return group+'|code|'+normal(row.code);
 // RT IDs generated from sheet row numbers can change when sorted.
 const publisher=normal(row.profileUrl||row.publisher),post=normal(row.sourcePostUrl||row.postUrl);
 if(publisher&&(post||row.sourceTab))return normal(row.sourceTab||source)+'|publisher|'+publisher+'|post|'+post+'|link|'+normal(row.trackingUrl);
 return group+'|id|'+normal(row.id||row.sourceRow||row.trackingUrl||publisher);
}
// A post timestamp provides a reporting-week proxy, not a confirmed payment.
// The original post of a paid RT is a weaker proxy: the RT may have been bought later.
function publishedXDay(url,today){
 try{
  const u=new URL(url);if(!['x.com','www.x.com','twitter.com','www.twitter.com','mobile.twitter.com'].includes(u.hostname.toLowerCase()))return '';
  const m=u.pathname.match(/\/status\/(\d{15,20})(?:\/|$)/);if(!m)return '';
  const at=Number((BigInt(m[1])>>22n)+1288834974657n);
  if(!Number.isFinite(at)||at<1288834974657)return '';
  const day=ukDay(at);return day<=today?day:'';
 }catch{return '';}
}
function reportingEvidence(row,c,today){
 const valid=v=>{const d=paymentDay(v);return d&&d<=today?d:'';};
 const booking=valid(row.bookedAt)||valid(row.plannedAt);
 if(booking)return {day:booking,basis:'Recorded booking or allocation date',rank:3};
 if(row.posted!==true)return null;
 const posted=valid(row.postedAt);
 if(posted)return {day:posted,basis:'Recorded placement publication date',rank:3};
 const rt=c.id==='article-rts'||c.id==='guru-rts'||String(row.type||'').toLowerCase()==='rt';
 const links=rt?[row.sourcePostUrl||row.postUrl]:[row.postUrl,...(Array.isArray(row.postUrls)?row.postUrls:[])];
 const days=links.map(u=>publishedXDay(u,today)).filter(Boolean).sort();
 if(days.length)return {day:days[0],basis:rt?'Original post publication week (RT estimate)':'X placement publication week',rank:rt?1:2};
 return null;
}
function savedAssignment(value){
 const day=paymentDay(typeof value==='string'?value:value?.day);
 return day?{day,basis:typeof value==='object'&&value.basis||'First observed reporting week',rank:typeof value==='object'?Number(value.rank)||0:0}:null;
}
function assignReportingDates(overview,existing={},day=POLICY_DAY){
 const data=applyPaymentDates(overview);
 if(!data||!Array.isArray(data.campaigns))return {data,ledger:existing};
 const ledger={...existing},today=paymentDay(day)||POLICY_DAY;
 const campaigns=data.campaigns.map(c=>{
  const mapRows=rows=>{
   const occurrences=new Map(),identities=new Map();
   for(const row of rows){const id=reportingIdentity(row,c.id);identities.set(id,(identities.get(id)||0)+1);}
   return rows.map(row=>{
    const gta=['gta-qrts','gta-originals','gta-mandy','gta-instagram'].includes(c.id)||['GTA1','GTA2','GTAQ','GTAQ2','GTAM','GTAIG'].includes(row.campaign);
    const paid=row.paid===true&&row.planned!==true,cost=row.cost===null||row.cost===undefined||row.cost===''?null:Number(row.cost);
    const base=reportingIdentity(row,c.id),observationKey='unpaid-observation|'+base;
    // A paid checkbox changing from false to true inside the same week is
    // real evidence of that week's payment, unlike a legacy import date.
    if(!paid){
      if(!gta&&row.paid===false&&Number.isFinite(cost)&&cost>0&&identities.get(base)===1)ledger[observationKey]={day:today,basis:'Observed unpaid',rank:0};
      return row;
    }
    const occ=(occurrences.get(base)||0)+1;occurrences.set(base,occ);
    const key=base+'|'+occ;
    if(ownerReportingWeek(row)||row.reportingWeekSource==='Owner-confirmed Guru RT batch (29 Nov 2026)'){
      // Owner week classification supersedes estimates, including old cached
      // assumptions. Exact payment and allocation dates remain untouched.
      delete ledger[observationKey];
      const {reportingAssumedDay,reportingDateSource,reportingDateBasis,reportingDateRank,...classified}=row;
      return classified;
    }
    const confirmed=paymentDay(row.paidAt);
    const recorded=row.datedPaidAmount;
    const knownAmount=recorded===null||recorded===undefined||recorded===''?cost:Number(recorded);
    const remainder=Number.isFinite(cost)&&Number.isFinite(knownAmount)&&knownAmount<cost;
    // Upgrade old blanket assumptions when historical placement evidence exists.
    // Retain the assigned date across refreshes and rollover unless stronger evidence appears.
    if(!confirmed||remainder){
      const prior=savedAssignment(ledger[key])||savedAssignment(row.reportingAssumedDay?{day:row.reportingAssumedDay,basis:row.reportingDateBasis,rank:row.reportingDateRank}:null);
      let evidence=reportingEvidence(row,c,today);
      const before=paymentDay(row.reportingPaidBefore);
      if(before&&evidence?.day>=before)evidence=null;
      const unpaid=savedAssignment(ledger[observationKey]);
      const week=d=>{const t=new Date(d+'T12:00:00Z');t.setUTCDate(t.getUTCDate()-(t.getUTCDay()+6)%7);return t.toISOString().slice(0,10);};
      if(!gta&&!before&&unpaid&&unpaid.day<=today&&week(unpaid.day)===week(today)&&identities.get(base)===1&&(!prior||prior.rank<4))
        evidence={day:today,basis:'Observed unpaid-to-paid transition within reporting week',rank:4};
      if(!gta)delete ledger[observationKey];
      const chosen=evidence&&(!prior||evidence.rank>prior.rank)?evidence:prior||{day:today,basis:'First observed reporting week',rank:0};
      ledger[key]=chosen;
      return {...row,reportingAssumedDay:chosen.day,reportingDateBasis:chosen.basis,reportingDateRank:chosen.rank,reportingDateSource:'Assumed reporting week: '+chosen.basis+'; not a confirmed payment date'};
    }
    const {reportingAssumedDay,reportingDateSource,reportingDateBasis,reportingDateRank,...confirmedRow}=row;
    return confirmedRow;
   });
  };
  return {...c,...(Array.isArray(c.rows)&&c.id!=='guru-rts'?{rows:mapRows(c.rows)}:{}),...(Array.isArray(c.paidReposts)?{paidReposts:mapRows(c.paidReposts)}:{})};
 });
 return {data:{...data,campaigns,reportingDatePolicyVersion:2},ledger};
}
root.FanvuePaymentDates=Object.freeze({paymentDay,paymentDetailsDate,confirmedPayment,confirmedPlan,applyPaymentDates,assignReportingDates,ownerReportingWeek,ukDay,POLICY_DAY});
})(globalThis);
