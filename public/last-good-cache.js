/* Tab-local, verified last-good readings for standalone views.
   Every reload starts from the shared server. No persistent reporting cache. */
(()=>{
 'use strict';
 const memory=new Map();
 function read(name,valid){
   if(!/^[a-z0-9-]{2,60}$/.test(name))return null;
   const record=memory.get(name);
   if(!record||typeof valid==='function'&&!valid(record.payload))return null;
   return {payload:record.payload,savedAt:record.savedAt};
 }
 function write(name,data,valid){
   if(!/^[a-z0-9-]{2,60}$/.test(name)||typeof valid!=='function'||!valid(data))return false;
   memory.set(name,{payload:data,savedAt:Date.now()});
   return true;
 }
 window.XTrackerLastGood=Object.freeze({read,write});
})();
