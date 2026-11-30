// Fixed native Google Sheets metadata block, separate from payment dates.
import {paymentDay} from './payment-dates.mjs';
const raw=c=>{const v=c?.value;if(v==null)return '';if(v instanceof Date)return v;if(typeof v!=='object')return v;return v.result??v.text??v.richText?.map(x=>x.text).join('')??'';};
const text=c=>String(raw(c)).trim();
export function readPromotionSheetMetadata(sheet,expectedId){
 const labels=['CAMPAIGN ID','WEEK START','WEEK CUTOFF'];
 const actual=[3,4,5].map(n=>text(sheet.getCell('F'+n)).toUpperCase());
 // Old snapshots and fixtures without this block retain their existing rules.
 if(!actual.some((v,i)=>v===labels[i]))return {};
 if(!actual.every((v,i)=>v===labels[i]))throw Error('Incomplete promotion metadata: '+sheet.name);
 const sourceBatchId=text(sheet.getCell('G3'));
 if(sourceBatchId!==expectedId)throw Error('Unexpected promotion campaign ID: '+sheet.name);
 const start=raw(sheet.getCell('G4')),end=raw(sheet.getCell('G5'));
 if(String(start).trim()==='UNASSIGNED'&&String(end).trim()==='UNASSIGNED')
   return {sourceBatchId,sourceReportingWeekPolicy:'unassigned'};
 const week=paymentDay(start),cutoff=paymentDay(end);
 if(!week||!cutoff||new Date(week+'T12:00:00Z').getUTCDay()!==1||cutoff<week)
   throw Error('Invalid promotion reporting week or cutoff: '+sheet.name);
 return {sourceBatchId,sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:week,sourceReportingWeekCutoff:cutoff};
}
