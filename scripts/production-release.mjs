export function pageRelease(html){
 const read=name=>String(html).match(new RegExp('<meta\\s+name="'+name+'"\\s+content="([^"]*)"','i'))?.[1]||'';
 return {commit:read('xtracker-commit'),deployment:read('xtracker-deployment')};
}
export function sameRelease(page,snapshot,expected){
 if(!expected||page.commit!==expected||snapshot?.ok!==true||snapshot.protocol!==1)return false;
 if(snapshot.commit&&snapshot.commit!==expected)return false;
 if(page.deployment&&snapshot.deployment&&page.deployment!==snapshot.deployment)return false;
 return !!(snapshot.commit||page.deployment&&snapshot.deployment===page.deployment);
}
