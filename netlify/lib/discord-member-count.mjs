// Trusted Academy bot endpoint. No credentials, invite clicks or tracking requests are made.
export const BOT_HEALTH='https://fanvue-academy-invite-bot.onrender.com/healthz';
export async function readBotMemberCount(fetcher=fetch){
  const response=await fetcher(BOT_HEALTH,{headers:{accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(7000)});
  if(!response.ok)return null;
  const data=await response.json();
  return data?.ok===true&&Number.isSafeInteger(data.memberCount)&&data.memberCount>=0?data.memberCount:null;
}
export function previousDay(date){const t=new Date(date+'T12:00:00Z');t.setUTCDate(t.getUTCDate()-1);return t.toISOString().slice(0,10);}
