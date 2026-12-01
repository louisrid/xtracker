(function(){
  'use strict';
  const state={accounts:[],loaded:false,error:false,stale:false};
  let loading=null,lastAttemptAt=0;
  const signature=()=>JSON.stringify([state.accounts,state.loaded,state.error,state.stale]);
  function load(){
    if(loading)return loading;
    lastAttemptAt=Date.now();
    const before=signature();
    loading=(async()=>{
      try{
        const res=await fetch('/.netlify/functions/publisher-directory',{cache:'no-store',signal:AbortSignal.timeout(20000)});
        const data=await res.json();if(!res.ok||!data.ok)throw Error('Directory unavailable');
        state.accounts=(data.accounts||[]).filter(a=>a.platform==='X'||a.platform==='Instagram');state.stale=!!data.stale;state.error=false;
        return true;
      }catch{state.error=true;return false;}
      finally{state.loaded=true;loading=null;if(before!==signature())window.FanvueApp?.rerender?.();}
    })();
    return loading;
  }
  function syncIfDue(){if(document.hidden||!state.loaded||Date.now()-lastAttemptAt<60_000)return loading||Promise.resolve(!state.error);return load();}
  window.FanvueDirectory=Object.freeze({state,load,syncIfDue});
})();
