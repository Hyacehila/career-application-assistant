export function sameJob(original, next) {
  const from=new URL(original), to=new URL(next);
  if(to.protocol!=='https:' || from.origin!==to.origin || to.username || to.password)return false;
  if(from.href===to.href)return true;
  function identity(url){
    const route=url.hash.startsWith('#/')?new URL(url.hash.slice(1),url.origin):url;
    if(route.origin!==url.origin || route.searchParams.getAll('jobId').length>1)return;
    const match=route.pathname.match(/^(.*?)\/(?:jobs?|positions?|postings?|apply|application)\/([\w-]+)(?:\/(?:apply|application))?\/?$/i);
    const id=route.searchParams.get('jobId');
    if(match && id && id!==match[2])return;
    const params=new URLSearchParams(route.search);
    params.delete('jobId');params.sort();
    const scope=JSON.stringify([route===url?null:url.pathname+url.search,params.toString(),route===url?url.hash:'']);
    if(match)return [scope,match[1],match[2]];
    if(id)return [scope,route.pathname.replace(/\/(?:apply|application|detail)\/?$/i,''),id];
  }
  const a=identity(from), b=identity(to);
  return !!a && !!b && a.every((value,index)=>value===b[index]);
}
