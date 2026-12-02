import test from 'node:test';
import assert from 'node:assert/strict';
import {pageRelease,sameRelease} from '../scripts/production-release.mjs';
test('deployment verification checks the HTML and API identity',()=>{
 const commit='a'.repeat(40),deployment='deploy-a';
 const page=pageRelease('<meta name="xtracker-deployment" content="'+deployment+'"><meta name="xtracker-commit" content="'+commit+'">');
 assert.deepEqual(page,{commit,deployment});
 const s={ok:true,protocol:1,deployment,commit:''};
 assert.equal(sameRelease(page,s,commit),true);
 assert.equal(sameRelease(page,{...s,commit},commit),true);
 assert.equal(sameRelease(page,{...s,deployment:'deploy-b'},commit),false);
 assert.equal(sameRelease(page,{...s,commit:'b'.repeat(40)},commit),false);
 assert.equal(sameRelease(pageRelease(''),s,commit),false);
 assert.equal(sameRelease(page,{...s,deployment:''},commit),false);
});
