// Stamp the exact Netlify deployment into the HTML. A resumed browser can
// detect a new production release before trusting old in-memory JavaScript.
import {readFileSync,writeFileSync} from 'node:fs';
const path='public/index.html';
const clean=v=>/^[a-zA-Z0-9_-]{7,128}$/.test(v||'')?v:'';
let html=readFileSync(path,'utf8');
for(const [token,value] of [['__XTRACKER_DEPLOY_ID__',clean(process.env.DEPLOY_ID)],['__XTRACKER_COMMIT_REF__',clean(process.env.COMMIT_REF)]]){
 if(!html.includes(token))throw Error('Missing deployment stamp: '+token);
 html=html.replaceAll(token,value);
}
writeFileSync(path,html);

// Bundle build identity into functions, without relying on runtime build variables.
writeFileSync('netlify/lib/release-stamp.mjs','export const buildRelease=Object.freeze('+JSON.stringify({deployment:clean(process.env.DEPLOY_ID),commit:clean(process.env.COMMIT_REF)})+');\n');
