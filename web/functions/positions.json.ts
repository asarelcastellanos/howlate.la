import { matches, type Context } from '../src/server/access';

const key = 'positions.json';
// About ten times the busiest weekday fleet.
const limit = 1_000_000;

// Current browsers state in Sec-Fetch-Site where a request came from, and a page cannot set it.
// Older ones only name the page. A program that is not a browser can send either, so this keeps
// out other sites and casual copying, not someone set on copying.
function fromThisSite(request:Request) {
  const relation = request.headers.get('Sec-Fetch-Site');
  if (relation!==null) return relation==='same-origin';
  const page = request.headers.get('Referer');
  return page!==null && URL.canParse(page) && new URL(page).origin===new URL(request.url).origin;
}

export async function onRequestGet({request,env}:Context) {
  if (!fromThisSite(request))
    return new Response('Positions are served to this site only.',{status:403,headers:{'Cache-Control':'no-store'}});
  const snapshot = await env.LIVE.get(key);
  return new Response(snapshot ? snapshot.body : '[]',{
    headers:{'Content-Type':'application/json','Cache-Control':'no-store'},
  });
}

export async function onRequestPut({request,env}:Context) {
  if (!env.INGEST_TOKEN || !await matches(request.headers.get('Authorization'),'Bearer '+env.INGEST_TOKEN))
    return new Response('Unauthorized',{status:401});
  if (Number(request.headers.get('Content-Length') ?? 0)>limit) return new Response('Too large',{status:413});
  const packed = request.headers.get('Content-Encoding')==='gzip';
  let text:string;
  try {
    text = await new Response(packed ? request.body!.pipeThrough(new DecompressionStream('gzip')) : request.body).text();
    if (!Array.isArray(JSON.parse(text))) throw new Error('Not a list');
  } catch {
    return new Response('Expected a JSON list of positions',{status:400});
  }
  // The length above is the compressed one, and may be missing.
  if (text.length>limit) return new Response('Too large',{status:413});
  await env.LIVE.put(key,text);
  return new Response(null,{status:204});
}
