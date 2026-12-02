import test from 'node:test';
import assert from 'node:assert/strict';
import {renderReporting,headline} from '../scripts/reporting-render-harness.mjs';
const now='2026-12-02T16:30:00Z';
test('known partial and cached readings preserve numbers without status tooltips or warning chips',()=>{
 const {ui,C}=renderReporting({ok:true,campaigns:[]},{now});
 const m=C.M.partial(123456,'Inconsistent diagnostic details');
 const html=ui.strip([{label:'Views',icon:'eye',format:'compact',metric:m},{label:'Spend',icon:'wallet',format:'money',metric:C.M.partial(200,'Partial data')},{label:'Clicks',icon:'cursor',metric:C.M.na('Provider failed')}]);
 assert.ok(html.includes('>123K<'));assert.ok(html.includes('>$200.00<'));
 assert.doesNotMatch(html,/data-compact-tip="[^"]*(?:Partial data|Inconsistent|No verified data|Last verified)/i);
 assert.match(html,/aria-label="Unavailable"/);
 assert.equal(ui.chipFor(m),'');
 assert.doesNotMatch(ui.zeroCell('Inconsistent data'),/data-compact-tip/);
 const click=ui.strip([{label:'Clicks',icon:'cursor',metric:C.M.value(9,{contributors:[{label:'Example',value:9}]})}]);
 assert.match(click,/Example: 9/);
});
test('unavailable campaign source does not create extra report banners',()=>{
 const ov={ok:true,stale:true,campaigns:[{id:'louis-experiments',source:'UNAVAILABLE',unavailable:true,rows:[]}]};
 const {api}=renderReporting(ov,{now});
 const h=api.pages['louis-experiments']({view:'tracked',period:'all-time'}).body;
 assert.doesNotMatch(h,/class="fv-notice/);
 assert.match(h,/aria-label="Conversions"/);
});
