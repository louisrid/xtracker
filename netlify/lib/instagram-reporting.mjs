import ExcelJS from 'exceljs';
import {getStore} from '@netlify/blobs';
import {acquireBuild,publishSnapshot,snapshotRevision} from './shared-snapshot.mjs';
import '../../public/fanvue-instagram-core.js';
const I=globalThis.FanvueInstagramCore;
const KEY='latest-v1',TTL=60000;
const val=c=>{const v=c?.value;if(v==null)return null;if(v instanceof Date)return v;if(typeof v!=='object')return v;return v.result??v.text??v.richText?.map(x=>x.text).join('')??null;};
const str=v=>String(v??'').trim();
const text=c=>str(val(c));
const yes=c=>val(c)===true||text(c).toUpperCase()==='TRUE';
const amount=(v,currency='')=>{
 if(typeof v==='number')return I.num(v);
 let s=str(v);if(!s)return null;
 if(currency==='GBP'&&/^\$|USD/i.test(s)||currency==='USD'&&/^£|GBP/i.test(s))return null;
 s=s.replace(/^(?:£|\$|GBP\s*|USD\s*)/i,'').replace(/,/g,'').trim();
 return /^\d+(?:\.\d+)?$/.test(s)?I.num(Number(s)):null;
};
const date=v=>{
 if(v instanceof Date&&!isNaN(v))return v.toISOString().slice(0,10);
 if(typeof v==='number'&&v>=30000&&v<=80000)return new Date(Date.UTC(1899,11,30)+Math.floor(v)*86400000).toISOString().slice(0,10);
 const s=str(v);if(I.validDay(s))return s;
 if(/^\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}$/.test(s)&&Number.isFinite(Date.parse(s+' UTC')))return new Date(Date.parse(s+' UTC')).toISOString().slice(0,10);
 return '';
};
function url(v){try{const u=new URL(str(v));return u.protocol==='https:'?u.href:'';}catch{return '';}}
function ig(v,post=false){
 try{const u=new URL(url(v));if(!['instagram.com','www.instagram.com'].includes(u.hostname))return '';
 const parts=u.pathname.split('/').filter(Boolean);
 if(post?!['p','reel','tv'].includes(parts[0])||!/^[\w-]+$/.test(parts[1]||''):parts.length!==1||!/^[\w.]+$/.test(parts[0]))return '';
 return 'https://www.instagram.com/'+(post?parts.slice(0,2).join('/'):parts[0])+'/';
 }catch{return '';}
}
const postId=v=>v?new URL(v).pathname.split('/').filter(Boolean)[1]:'';
const cellLink=c=>c?.hyperlink||c?.value?.hyperlink||val(c);
export function readInstagramConfig(raw=process.env.INSTAGRAM_REPORT_CONFIG_V1){
 try{
 const c=JSON.parse(raw||'null');
 if(!c||!str(c.title)||!str(c.campaignId)||!str(c.tab)||!/^[\w-]{20,}$/.test(c.spreadsheetId)||!Number.isSafeInteger(c.gid)||!I.validDay(c.launchDate))return null;
 return {title:str(c.title),adjacent:str(c.adjacent),campaignId:str(c.campaignId),tab:str(c.tab),gid:c.gid,spreadsheetId:c.spreadsheetId,launchDate:c.launchDate,public:c.public===true,reportingOpen:c.reportingOpen===true};
 }catch{return null;}
}
export function publicAllowed(c,clock=Date.now){return c?.public===true&&(c.reportingOpen===true||I.day(clock())>=c.launchDate);}
export function parseInstagramWorkbook(workbook,cfg,checkedAt=new Date().toISOString()){
 const sheet=workbook.getWorksheet(cfg.tab);if(!sheet)throw Error('Instagram sheet missing');
 if(text(sheet.getCell('D3'))!=='CAMPAIGN ID: '+cfg.campaignId)throw Error('Instagram campaign identity mismatch');
 const launchDate=date(val(sheet.getCell('V2')));if(launchDate!==cfg.launchDate)throw Error('Launch date mismatch');
 const budget=amount(val(sheet.getCell('X2')),'GBP'),target=amount(val(sheet.getCell('Z2')));
 if(budget===null||!Number.isSafeInteger(target)||target<=0)throw Error('Campaign budget or target missing');
 const format=text(sheet.getCell('AB4')),duration=Number(format.match(/(?:min(?:imum)?\s*)?(\d+)\s*days/i)?.[1]);
 if(!Number.isSafeInteger(duration)||duration<=0)throw Error('Minimum duration missing');
 const split=text(sheet.getCell('Z4')),creatives=['C1','C2'].map((id,i)=>{
  const match=split.match(new RegExp('(\\d+(?:\\.\\d+)?)\\s*%\\s*'+id+'\\b','i'));
  const reverse=split.match(new RegExp(id+'\\b[^%/]{0,20}?(\\d+(?:\\.\\d+)?)\\s*%','i'));
  const percent=match?Number(match[1]):reverse?Number(reverse[1]):null;
  return {id,label:text(sheet.getCell(i?'X4':'V4')),percent,planned:percent===null?null:Math.round(target*percent/100)};
 });
 const headers={};sheet.getRow(7).eachCell((c,i)=>{headers[text(c).toUpperCase()]=i;});
 const required=['ACCOUNT','LINK','UTM LINK','TYPE','FOLLOWERS','NOTES','ACCOUNT SUM','PAID?','UP?','PAID DATE','OUTREACH STATUS','CREATIVE','LIVE POST URL','POSTED DATE','KEEP LIVE UNTIL','ACTUAL PAID GBP','VIEWS','CLICKS','CONVERSIONS','OUTREACH DONE?','PUBLIC RATE (USD)'];
 for(const key of required)if(!headers[key])throw Error('Missing Instagram column: '+key);
 const seen=new Set(),seenPosts=new Set(),rows=[],diagnostics={duplicateAccounts:0,duplicatePosts:0,missingPaidGbp:0};
 for(let n=8;n<=sheet.rowCount;n++){
   const row=sheet.getRow(n),c=k=>headers[k]?row.getCell(headers[k]):null;
   const account=text(c('ACCOUNT')).replace(/^@/,'').toLowerCase();
   if(!account)continue;
   if(!/^[a-z0-9_.]+$/.test(account))throw Error('Invalid Instagram account');
   if(seen.has(account)){diagnostics.duplicateAccounts++;continue;}seen.add(account);
   const profile=ig(cellLink(c('LINK')))||'https://www.instagram.com/'+account+'/';
   if(new URL(profile).pathname.split('/').filter(Boolean)[0].toLowerCase()!==account)throw Error('Profile identity mismatch');
   let postUrl=ig(cellLink(c('LIVE POST URL')),true),pid=postId(postUrl);
   if(pid&&seenPosts.has(pid)){diagnostics.duplicatePosts++;postUrl='';pid='';}
   if(pid)seenPosts.add(pid);
   const historicalPrepaid=/historical prepaid|existing prepaid|historic(?:al)? payment|previously paid/i.test([text(c('NOTES')),text(c('PUBLIC RATE (USD)')),text(c('PAYMENT DETAILS'))].join(' '));
   const paid=yes(c('PAID?')),up=yes(c('UP?')),actualGbp=amount(val(c('ACTUAL PAID GBP')),'GBP'),postedDate=date(val(c('POSTED DATE')));
   if(paid&&!historicalPrepaid&&actualGbp===null)diagnostics.missingPaidGbp++;
   const creative=text(c('CREATIVE')).toUpperCase();
   rows.push({id:'ig:'+cfg.gid+':'+account,account:'@'+account,profile,trackingUrl:url(cellLink(c('UTM LINK'))),type:text(c('TYPE')),followers:amount(val(c('FOLLOWERS')), ''),status:text(c('OUTREACH STATUS')),outreachDone:yes(c('OUTREACH DONE?')),batch:text(c('BATCH')),quotedUsd:amount(val(c('ACCOUNT SUM')),'USD'),publicRate:text(c('PUBLIC RATE (USD)')),paid,up,actualGbp,paidDate:date(val(c('PAID DATE'))),postUrl,postId:pid,postedDate,keepUntil:postedDate?I.add(postedDate,duration):'',creative:['C1','C2'].includes(creative)?creative:'',historicalPrepaid,views:pid?amount(val(c('VIEWS'))):null,clicks:pid?amount(val(c('CLICKS'))):null,conversions:pid?amount(val(c('CONVERSIONS'))):null,kyc:pid?amount(val(c('KYC'))):null,sourceRow:n,sourceUrl:'https://docs.google.com/spreadsheets/d/'+cfg.spreadsheetId+'/edit#gid='+cfg.gid+'&range=B'+n+':AJ'+n});
 }
 // Sheet counters are supplied by the campaign owner, not inferred from X. Shared tracking links
 // are not summed more than once or assigned to multiple creative variants.
 const usage=new Map();for(const r of rows)if(r.trackingUrl){const a=usage.get(r.trackingUrl)||[];a.push(r);usage.set(r.trackingUrl,a);}
 for(const group of usage.values())if(group.length>1)for(const r of group){r.clicks=null;r.conversions=null;r.kyc=null;}
 if(!rows.length)throw Error('Instagram sheet has no publisher rows');
 return {ok:true,version:1,title:cfg.title,adjacent:cfg.adjacent,campaignId:cfg.campaignId,checkedAt,plan:{launchDate,budget,target,duration,creatives,split,sourceUrl:'https://docs.google.com/spreadsheets/d/'+cfg.spreadsheetId+'/edit#gid='+cfg.gid},rows,diagnostics};
}
export async function refreshInstagramReport({cfg=readInstagramConfig(),store,fetcher=fetch,force=false,clock=Date.now}={}){
 if(!cfg)return null;
 store=store||getStore({name:'fanvue-instagram-report-v1',consistency:'strong'});
 const key=KEY+'-'+cfg.gid,prior=await store.get(key,{type:'json'}).catch(()=>null);
 const fresh=prior?.data?.campaignId===cfg.campaignId&&prior.data.version===1;
 if(!force&&fresh&&clock()-Date.parse(prior.at)<TTL)return prior;
 const startedAt=clock();
 if(!await acquireBuild(store,key,startedAt))return fresh?prior:null;
 try{
  const resp=await fetcher('https://docs.google.com/spreadsheets/d/'+cfg.spreadsheetId+'/export?format=xlsx',{cache:'no-store',signal:AbortSignal.timeout(19000)});
  if(!resp.ok)throw Error('Workbook unavailable');
  const bytes=await resp.arrayBuffer();if(bytes.byteLength>13000000)throw Error('Workbook too large');
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(Buffer.from(bytes));
  const data=parseInstagramWorkbook(wb,cfg,new Date(clock()).toISOString()),today=I.day(data.checkedAt);
  const history=(fresh?prior.data.history||[]:[]).filter(h=>h.day!==today&&h.day>=I.add(today,-400));
  data.history=[...history,{day:today,rows:I.snapshot(data.rows)}].sort((a,b)=>a.day.localeCompare(b.day));
  return await publishSnapshot(store,key,data,{startedAt,clock});
 }catch(error){if(fresh&&snapshotRevision(prior)&&!force)return prior;throw error;}
}
