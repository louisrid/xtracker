/* Release-wide report-cache reset. Keep preferences and authoritative server history.
   Runs before any deferred application scripts. Old tabs cannot seed new report state. */
(()=>{
 'use strict';
 const generation='20261203-v1.61-restore-delivered-spend';
 const marker='xtracker-cache-generation';
 const preference=/^xtracker-(?:owner|section-order|dashboard-week-choice)(?:-|$)/;
 const staleKey=k=>typeof k==='string'&&k.startsWith('xtracker-')&&k!==marker&&!preference.test(k);
 let first=true;
 try{first=localStorage.getItem(marker)!==generation;}catch{}
 const sweep=()=>{
 for(const get of [()=>localStorage,()=>sessionStorage]){
   try{
     const storage=get(),keys=[];
     for(let i=0;i<storage.length;i++){const key=storage.key(i);if(staleKey(key))keys.push(key);}
     for(const key of keys)storage.removeItem(key);
   }catch{}
 }
 };
 sweep();
 window.addEventListener?.('pageshow',sweep);
 window.addEventListener?.('focus',sweep);
 window.addEventListener?.('storage',event=>{if(staleKey(event.key))sweep();});
 if(typeof document!=='undefined'){
   document.addEventListener('DOMContentLoaded',sweep,{once:true});
   document.addEventListener('visibilitychange',()=>{if(!document.hidden)sweep();});
 }
 // The browser HTTP cache is bypassed by no-store headers and new asset URLs.
 // CacheStorage is scoped to this site. No cookies, credentials, or source records are removed.
 const cleanup=async()=>{
   if(!first)return;
   try{if(typeof caches!=='undefined')await Promise.all((await caches.keys()).map(key=>caches.delete(key)));}catch{}
   try{localStorage.setItem(marker,generation);}catch{}
 };
 window.XTrackerCacheGeneration=generation;
 window.XTrackerCacheReset=cleanup();
})();
