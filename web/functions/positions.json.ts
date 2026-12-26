import { matches, type Context } from '../src/server/access';

const key = 'positions.json';
// About ten times the busiest weekday fleet.
const limit = 1_000_000;

export async function onRequestGet({env}:Context) {
  const snapshot = await env.LIVE.get(key);
  return new Response(snapshot ? snapshot.body : '[]',{
    headers:{'Content-Type':'application/json','Cache-Control':'private, no-store'},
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
