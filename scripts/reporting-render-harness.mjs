import vm from 'node:vm';
import {readFileSync} from 'node:fs';
export function renderReporting(overview,{now,discord={}}={}){
 const time=typeof now==='number'?now:Date.parse(now);
 class Clock extends Date{constructor(...args){super(...(args.length?args:[time]));}static now(){return time;}}
 const window={FanvueDirectory:{state:{accounts:[]},load(){}},XTrackerCampaignReporting:{getData:()=>overview,status:()=>({}),ensure(){},discord:()=>discord,refreshDiscord(){},serverNow:()=>time},XTrackerApp:{dashboard:()=>null,gta:()=>({report:null}),of:()=>({report:null}),loadGta(){},loadOf(){}}};
 const context=vm.createContext({window,location:{hash:'#home'},document:{readyState:'loading',addEventListener(){}},URL,URLSearchParams,Intl,Date:Clock,Math,Map,Set,Number,String,Array,Object,JSON,console,setTimeout,clearTimeout});
 // Core and payment-date modules expose their globals in the isolated JS context.
 for(const file of ['fanvue-core.js','fanvue-payment-dates.js']){
   vm.runInContext(readFileSync('public/'+file,'utf8'),context);
   if(context.FanvueCore)window.FanvueCore=context.FanvueCore;
   if(context.FanvuePaymentDates)window.FanvuePaymentDates=context.FanvuePaymentDates;
 }
 for(const file of ['fanvue-ui.js','fanvue-app.js'])vm.runInContext(readFileSync('public/'+file,'utf8'),context);
 const a=window.FanvueApp.reporting;
 return {api:a,tableState:window.FanvueApp.tableState,ui:window.FanvueUI,C:window.FanvueCore,parseHash:window.FanvueApp.parseHash,normalize:window.FanvuePaymentDates.applyPaymentDates};
}
export function headline(html){
 const strip=html.split('aria-label="Key metrics"')[1]?.split('</section>')[0]||'';
 const cards={};
 for(const m of strip.matchAll(/class="fv-metric-label"[\s\S]*?<span>([^<]+)<\/span><\/(?:div|span)>[\s\S]*?class="fv-num"[^>]*>([^<]+)<\/span>/g))cards[m[1]]=m[2];
 return cards;
}
export const numeric=s=>Number(String(s).replace(/[$,]/g,''));
