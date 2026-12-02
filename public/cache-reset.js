/* Release-wide report-cache reset. Keep preferences and authoritative server history.
   Runs before any deferred application scripts. Old tabs cannot seed new report state. */
(()=>{
 'use strict';
 const generation='20261202-v1.47-shared-baseline';
 const marker='xtracker-cache-generation';
 const preference=/^xtracker-(?:owner|section-order|dashboard-week-choice)(?:-|$)/;
 const staleKey=k=>typeof k==='string'&&k.startsWith('xtracker-')&&k!==marker&&!preference.test(k);
 let first=true;
 try{first=localStorage.getItem(marker)!==generation;}catch{}
 for(const get of [()=>localStorage,()=>sessionStorage]){
   try{
     const storage=get(),keys=[];
     for(let i=0;i<storage.length;i++){const key=storage.key(i);if(staleKey(key))keys.push(key);}
     for(const key of keys)storage.removeItem(key);
   }catch{}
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
