// Read only public publisher identities. Payment/contact columns are never returned.
import ExcelJS from 'exceljs';
import {getStore} from '@netlify/blobs';
import {saveDailyReport} from '../lib/reporting-history.mjs';
import snapshot from '../lib/publisher-directory-snapshot.mjs';
const SHEET='1NYULTB2NwUhMZvEBBbR6COy2tCHoZihcTwwJsGdkmrY';
const PROMOTIONS='1D8rI3BuuFHIemYZY92QFiHDMkj876F8oiwpDR6sMiTE';
const text=c=>{const v=c?.value;return String(v?.text??v?.result??(typeof v==='object'?'':v)??'').trim();};
export function parseDirectory(book){
  const accounts=new Map();
  for(const tab of book.worksheets){
    if(!/^(X|IG)(?:\s*[:_-]|\s)/.test(tab.name))continue;
    const platform=tab.name.startsWith('IG')?'Instagram':'X';
    for(let i=5;i<=tab.rowCount;i++){
      const cell=tab.getRow(i).getCell(1),label=text(cell);
      const raw=cell.hyperlink||cell.value?.hyperlink||label;
      const handle=String(raw).match(/(?:x\.com|twitter\.com|instagram\.com)\/([\w.]+)/i)?.[1]||label.match(/@([\w.]+)/)?.[1];
      if(!handle)continue;
      const key=platform+'|'+handle.toLowerCase();
      if(!accounts.has(key))accounts.set(key,{key,handle:'@'+handle,platform,profileUrl:'https://'+(platform==='X'?'x.com/':'www.instagram.com/')+handle});
    }
  }
  return [...accounts.values()];
}
// Merge public publisher identities from every numbered promotion sheet, including contact-only rows.
export function parsePromotionDirectory(book){
  const accounts=new Map();
  for(const tab of book.worksheets){
    if(!/^(X|IG) Accounts \d+\b/i.test(tab.name))continue;
    const platform=/^IG/i.test(tab.name)?'Instagram':'X';
    let col=0;tab.getRow(7).eachCell((c,i)=>{if(text(c).toUpperCase()==='ACCOUNT')col=i;});
    if(!col)continue;
    for(let i=8;i<=tab.rowCount;i++){
      const row=tab.getRow(i),cell=row.getCell(col+1),label=text(row.getCell(col)),raw=cell.hyperlink||cell.value?.hyperlink||text(cell);
      const handle=String(raw).match(/(?:x\.com|twitter\.com|instagram\.com)\/([\w.]+)(?:[/?#]|$)/i)?.[1]||label.match(/^@?([\w.]{1,30})$/)?.[1];
      if(!handle)continue;
      const key=platform+'|'+handle.toLowerCase();
      if(!accounts.has(key))accounts.set(key,{key,handle:'@'+handle,platform,profileUrl:'https://'+(platform==='X'?'x.com/':'www.instagram.com/')+handle});
    }
  }
  return [...accounts.values()];
}
export function createDirectoryHandler({storeFactory=()=>getStore({name:'fanvue-publisher-directory-v1',consistency:'strong'}),fetcher=fetch}={}){return async(request)=>{
  let store=null,saved=null;
  try{store=storeFactory();saved=await store.get('last-good',{type:'json'});}catch{}
  const force=!!request&&new URL(request.url).searchParams.has('refresh');
  if(!force&&saved?.schema===2&&Date.now()-Date.parse(saved.checkedAt)<7_200_000)return Response.json(saved);
  const read=async(id,parse)=>{
    const res=await fetcher('https://docs.google.com/spreadsheets/d/'+id+'/export?format=xlsx',{cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(!res.ok)throw Error('Directory unavailable');
    const bytes=await res.arrayBuffer();if(bytes.byteLength>13_000_000)throw Error('Directory exceeds size limit');
    const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(bytes));
    const accounts=parse(book);if(!accounts.length)throw Error('Directory has no verifiable identities');
    return accounts;
  };
  const results=await Promise.allSettled([read(SHEET,parseDirectory),read(PROMOTIONS,parsePromotionDirectory)]);
  const complete=results.every(r=>r.status==='fulfilled');
  if(results.every(r=>r.status==='rejected'))return Response.json({...snapshot,...saved,ok:true,stale:true});
  const merged=new Map();
  for(const a of complete?[]:saved?.accounts||snapshot.accounts||[])merged.set(a.key,a);
  for(const r of results)if(r.status==='fulfilled')for(const a of r.value)merged.set(a.key,a);
  const data={ok:true,schema:2,checkedAt:new Date().toISOString(),accounts:[...merged.values()],stale:!complete};
  if(complete)try{await store?.setJSON('last-good',data);}catch{}
  return Response.json(data);
};}
const liveHandler=createDirectoryHandler();
export default async function handler(request){
 const response=await liveHandler(request);
 if(response.ok)try{await saveDailyReport('directory',await response.clone().json());}catch{}
 return response;
}
