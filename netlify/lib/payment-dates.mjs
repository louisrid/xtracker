// The same confirmed payment rules apply to server responses and old browser caches.
import '../../public/fanvue-payment-dates.js';
export const {paymentDay,paymentDetailsDate,confirmedPayment,confirmedPlan,applyPaymentDates,assignReportingDates,ukDay,POLICY_DAY}=globalThis.FanvuePaymentDates;

// A single strongly consistent ledger survives refreshes, removals and week rollover.
// Compare-and-swap prevents concurrent requests from overwriting earlier assumptions.
export async function persistReportingDates(store,overview,{legacy=null,now=Date.now()}={}){
 const key='reporting-assumed-dates-v1';
 for(let attempt=0;attempt<6;attempt++){
  const prior=await store.getWithMetadata(key,{type:'json'});
  const existing=prior?.data?.assignments||{};
  const seeded=legacy?assignReportingDates(legacy,existing,POLICY_DAY).ledger:existing;
  const result=assignReportingDates(overview,seeded,ukDay(now));
  if(prior?.data?.version===2&&JSON.stringify(result.ledger)===JSON.stringify(existing))return result.data;
  const saved=await store.setJSON(key,{version:2,assignments:result.ledger},prior?{onlyIfMatch:prior.etag}:{onlyIfNew:true});
  if(saved.modified)return result.data;
 }
 throw Error('Reporting date ledger changed during refresh');
}
