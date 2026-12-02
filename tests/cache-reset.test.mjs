import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(path,'utf8');
const storage=values=>{
 const m=new Map(Object.entries(values));
 return {get length(){return m.size},key:i=>[...m.keys()][i]??null,getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};
};
test('first load clears old reporting caches, preserves preferences, and ignores private readings on every reload',async()=>{
 const old={'xtracker-dashboard-cache-v1':'old','xtracker-gta-report-qrts-v1':'old','xtracker-last-good-v2:discord-members':'old','xtracker-boosts-v1-last-good':'old','xtracker-owner-v4':'ALL','xtracker-section-order-v5':'[]','other':'untouched'};
 const localStorage=storage(old),sessionStorage=storage(old),removed=[];
 const window={},context=vm.createContext({window,localStorage,sessionStorage,caches:{keys:async()=>['old-report','old-assets'],delete:async k=>{removed.push(k);return true}},Date});
 vm.runInContext(read('public/cache-reset.js'),context);await window.XTrackerCacheReset;
 assert.deepEqual(removed.sort(),['old-assets','old-report']);
 for(const s of [localStorage,sessionStorage]){
  assert.equal(s.getItem('xtracker-dashboard-cache-v1'),null);
  assert.equal(s.getItem('xtracker-gta-report-qrts-v1'),null);
  assert.equal(s.getItem('xtracker-last-good-v2:discord-members'),null);
  assert.equal(s.getItem('xtracker-boosts-v1-last-good'),null);
  assert.equal(s.getItem('xtracker-owner-v4'),'ALL');
  assert.equal(s.getItem('other'),'untouched');
 }
 localStorage.setItem('xtracker-gta-report-qrts-v1','older tab wrote again');
 vm.runInContext(read('public/cache-reset.js'),context);await window.XTrackerCacheReset;
 assert.equal(localStorage.getItem('xtracker-gta-report-qrts-v1'),null);
 vm.runInContext(read('public/last-good-cache.js'),context);
 const a=window.XTrackerLastGood,valid=d=>d?.ok===true;
 assert.equal(a.read('discord-members',valid),null);
 assert.equal(a.write('discord-members',{ok:true,total:3},valid),true);
 assert.equal(a.read('discord-members',valid).payload.total,3);
 vm.runInContext(read('public/last-good-cache.js'),context);
 assert.equal(window.XTrackerLastGood.read('discord-members',valid),null);
 assert.match(read('public/app.js'),/const tabReports=new Map\(\)/);
 assert.doesNotMatch(read('public/xtracker-tables.js'),/localStorage\.getItem\('xtracker-gta-report/);
 const html=read('public/index.html');assert.ok(html.indexOf('/cache-reset.js')<html.indexOf('/app.js'));
 assert.ok([...html.matchAll(/(?:src|href)="\/[^"]+\.(?:js|css)\?v=([^"]+)"/g)].every(m=>m[1]==='20261202-v1.48-shared-baseline'||m[0].includes('/fanvue-app.js?')&&m[1]==='20261202-v1.50-guru-metrics'));
});
