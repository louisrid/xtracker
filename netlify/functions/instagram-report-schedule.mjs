import {refreshInstagramReport} from '../lib/instagram-reporting.mjs';
export default async function(){try{await refreshInstagramReport();}catch{console.warn('Instagram report refresh unavailable');}}
export const config={schedule:'*/5 * * * *'};
