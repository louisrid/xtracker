// Read the visible campaign details box; retain support for old workbook snapshots.
import {paymentDay} from './payment-dates.mjs';
const raw=c=>{const v=c?.value;if(v==null)return '';if(v instanceof Date)return v;if(typeof v!=='object')return v;return v.result??v.text??v.richText?.map(x=>x.text).join('')??'';};
const text=c=>String(raw(c)).trim();
const labels=['CAMPAIGN ID','WEEK START','WEEK CUTOFF'];
function fields(sheet){
 const boxes=['D','E'].filter(col=>text(sheet.getCell(col+'2'))==='CAMPAIGN DETAILS');
 if(boxes.length>1)throw Error('Duplicate promotion metadata: '+sheet.name);
 if(boxes.length){
   const col=boxes[0];
   return labels.map((label,i)=>{
     const value=text(sheet.getCell(col+(3+i))),prefix=label+': ';
     if(!value.startsWith(prefix)||!value.slice(prefix.length).trim())throw Error('Incomplete promotion metadata: '+sheet.name);
     return value.slice(prefix.length).trim();
   });
 }
 const actual=[3,4,5].map(n=>text(sheet.getCell('F'+n)).toUpperCase());
 if(!actual.some((v,i)=>v===labels[i]))return null;
 if(!actual.every((v,i)=>v===labels[i]))throw Error('Incomplete promotion metadata: '+sheet.name);
 return [text(sheet.getCell('G3')),raw(sheet.getCell('G4')),raw(sheet.getCell('G5'))];
}
export function promotionBatchId(sheet){return fields(sheet)?.[0]||'';}
export function readPromotionSheetMetadata(sheet,expectedId){
 const values=fields(sheet);if(!values)return {};
 const [sourceBatchId,start,end]=values;
 if(sourceBatchId!==expectedId)throw Error('Unexpected promotion campaign ID: '+sheet.name);
 if(String(start).trim()==='UNASSIGNED'&&String(end).trim()==='UNASSIGNED')
   return {sourceBatchId,sourceReportingWeekPolicy:'unassigned'};
 const week=paymentDay(start),cutoff=paymentDay(end);
 if(!week||!cutoff||new Date(week+'T12:00:00Z').getUTCDay()!==1||cutoff<week)
   throw Error('Invalid promotion reporting week or cutoff: '+sheet.name);
 return {sourceBatchId,sourceReportingWeekPolicy:'assigned',sourceReportingWeekStart:week,sourceReportingWeekCutoff:cutoff};
}
