/* Independent, currency-safe Instagram reporting. No operational campaign identifiers. */
(function(root){
 'use strict';
 const money=n=>Math.round((n+Number.EPSILON)*100)/100;
 const num=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
 const day=d=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(d));
 const validDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
 const add=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
 const week=d=>add(d,-((new Date(d+'T12:00:00Z').getUTCDay()+6)%7));
 const inside=(d,p)=>validDay(d)&&(!p||(d>=p.from&&d<=p.to));
 const keys=['views','clicks','conversions','kyc'];
 const paid=r=>r.paid===true&&r.historicalPrepaid!==true;
 const live=(r,to)=>r.up===true&&!!r.postUrl&&(!to||validDay(r.postedDate)&&r.postedDate<=to);
 const sum=(rows,key)=>{const values=rows.map(r=>num(r[key])).filter(n=>n!==null);return values.length?values.reduce((a,b)=>a+b,0):null;};
 const spend=(rows,filter)=>money(rows.filter(r=>paid(r)&&filter(r)).reduce((s,r)=>s+(num(r.actualGbp)||0),0));
 function snapshot(rows){return rows.map(r=>({id:r.id,postId:r.postId,creative:r.creative,postedDate:r.postedDate,metrics:Object.fromEntries(keys.map(k=>[k,num(r[k])]))}));}
 function daily(history,from,to){
   const byDay=new Map((history||[]).map(h=>[h.day,h.rows||[]])),result=[];
   for(let d=from;d<=to;d=add(d,1)){
     const now=byDay.get(d),previous=new Map((byDay.get(add(d,-1))||[]).map(r=>[r.id,r])),events=[];
     for(const r of now||[]){
       if(!r.postId||!validDay(r.postedDate)||r.postedDate>d)continue;
       const old=previous.get(r.id),same=old&&old.postId===r.postId&&old.creative===r.creative;
       const metrics={};
       for(const k of keys){
         const n=num(r.metrics?.[k]),p=same?num(old.metrics?.[k]):null;
         metrics[k]=n===null?null:p!==null&&n>=p?n-p:r.postedDate===d&&!old?n:null;
       }
       events.push({id:r.id,creative:r.creative,...metrics});
     }
     result.push({day:d,events});
   }
   return result;
 }
 function report(data,period=null){
   const rows=data.rows||[],today=day(data.checkedAt),to=period?.to||today;
   const dated=period?daily(data.history,period.from,to):[];
   const allPaid=spend(rows,()=>true),paidSpend=spend(rows,r=>!period||inside(r.paidDate,period));
   const liveSpend=spend(rows,r=>live(r,to)&&(!period||inside(r.paidDate,period)));
   const byId=new Map();
   for(const d of dated)for(const e of d.events){const a=byId.get(e.id)||[];a.push(e);byId.set(e.id,a);}
   const scoped=rows.map(r=>{
     const metric=Object.fromEntries(keys.map(k=>[k,period?sum(byId.get(r.id)||[],k):num(r[k])]));
     return {...r,...metric,paidInPeriod:r.paid===true&&(!period||inside(r.paidDate,period)),postedInPeriod:live(r,to)&&(!period||inside(r.postedDate,period))};
   });
   const counts={publishers:rows.length,outreach:rows.filter(r=>r.outreachDone).length,unconfirmed:rows.filter(r=>!r.outreachDone&&r.status==='Contact unconfirmed').length,selected:rows.filter(r=>r.status==='Selected').length,agreed:rows.filter(r=>r.status==='Agreed').length,paid:scoped.filter(r=>r.paidInPeriod).length,posted:scoped.filter(r=>r.postedInPeriod).length,paidPosted:scoped.filter(r=>r.postedInPeriod&&r.paid).length,followers:sum(rows,'followers')};
   const creative=['C1','C2'].map(id=>{
     const subset=scoped.filter(r=>r.creative===id),original=rows.filter(r=>r.creative===id),metrics={};
     for(const k of keys)metrics[k]=period?sum(dated.flatMap(d=>d.events).filter(e=>e.creative===id),k):sum(subset,k);
     const matched=subset.filter(r=>paid(r)&&live(r,to)&&num(r.actualGbp)!==null&&num(r.clicks)!==null&&r.clicks>0&&(!period||inside(r.paidDate,period)));
     const matchedClicks=matched.reduce((s,r)=>s+r.clicks,0);
     return {id,posts:subset.filter(r=>r.postedInPeriod).length,paidSpend:spend(original,r=>!period||inside(r.paidDate,period)),...metrics,cpc:matchedClicks?money(matched.reduce((s,r)=>s+r.actualGbp,0)/matchedClicks):null};
   });
   return {rows:scoped,counts,budget:data.plan.budget,remaining:money(data.plan.budget-allPaid),allPaid,paidSpend,liveSpend,creative,...Object.fromEntries(keys.map(k=>[k,sum(scoped,k)])),daily:dated};
 }
 root.FanvueInstagramCore=Object.freeze({day,validDay,add,week,inside,num,money,paid,live,sum,snapshot,daily,report,keys});
})(typeof window!=='undefined'?window:globalThis);
