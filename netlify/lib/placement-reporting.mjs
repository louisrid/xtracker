import '../../public/fanvue-core.js';
const Finance=globalThis.FanvueCore;
// Financial source rows remain independent of publication/analytics eligibility.
export function summarisePlacements(rows=[]){
  const valid=p=>typeof p.cost==='number'&&Number.isFinite(p.cost)&&p.cost>=0;
  const round=n=>Math.round(n*100)/100;
  const sum=items=>round(items.filter(valid).reduce((n,p)=>n+p.cost,0));
  const paid=rows.filter(p=>p.paid===true&&p.sheetPaid!==false&&p.planned!==true);
  const publication=p=>/^https:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/\w+\/status\/\d+(?:[/?#]|$)/i.test(p.postUrl||'');
  const delivery=p=>p.format==='reply-package'?Finance.liveCostFraction(p):p.posted===true?1:0;
  // Legacy publishedSpend is the live financial total. Fixed paid weekly
  // packages belong here in full; publishedPosts still measures delivery.
  const spendFraction=p=>Finance.isFixedWeeklyReplyDeal(p)?Finance.liveSpendFraction(p):delivery(p);
  const paidTotal=sum(paid),publishedSpend=round(paid.filter(valid).reduce((n,p)=>n+p.cost*spendFraction(p),0));
  const publishedPosts=rows.reduce((n,p)=>{
    if(p.format!=='reply-package')return n+(p.posted===true&&publication(p)?1:0);
    const target=Finance.num(p.purchasedPosts??p.packageTarget);
    return n+(target>0?Math.round(target*delivery(p)):0);
  },0);
  return {totalSpend:paidTotal,paidSpend:paidTotal,agreedSpend:sum(rows),publishedSpend,
    pendingPaidSpend:round(paidTotal-publishedSpend),publishedPosts,
    paidCount:paid.length,unpaidCount:rows.length-paid.length,
    missingPaidCosts:paid.filter(p=>!valid(p)).length};
}
