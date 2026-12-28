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

const baseHeaders = {'X-Content-Type-Options':'nosniff'};
const encoder = new TextEncoder();

export async function onRequestGet({request,env}:Context) {
  if (!fromThisSite(request))
    return new Response('Positions are served to this site only.',{status:403,headers:{...baseHeaders,'Cache-Control':'no-store'}});
  const snapshot = await env.LIVE.get(key);
  return new Response(snapshot ? snapshot.body : '[]',{
    headers:{...baseHeaders,'Content-Type':'application/json','Cache-Control':'no-store'},
  });
}

export async function onRequestPut({request,env}:Context) {
  if (!env.INGEST_TOKEN || !await matches(request.headers.get('Authorization'),'Bearer '+env.INGEST_TOKEN))
    return new Response('Unauthorized',{status:401,headers:baseHeaders});
  if (Number(request.headers.get('Content-Length') ?? 0)>limit) return new Response('Too large',{status:413,headers:baseHeaders});
  const packed = request.headers.get('Content-Encoding')==='gzip';
  let text:string;
  try {
    if (!request.body) throw new Error('Empty body');
    text = await new Response(packed ? request.body.pipeThrough(new DecompressionStream('gzip')) : request.body).text();
    if (!Array.isArray(JSON.parse(text))) throw new Error('Not a list');
  } catch {
    return new Response('Expected a JSON list of positions',{status:400,headers:baseHeaders});
  }
  // The length above is the compressed one, and may be missing.
  if (encoder.encode(text).byteLength>limit) return new Response('Too large',{status:413,headers:baseHeaders});
  await env.LIVE.put(key,text);
  return new Response(null,{status:204,headers:baseHeaders});
}
