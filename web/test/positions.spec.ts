import { gzipSync } from 'node:zlib';
import { test, expect } from '@playwright/test';
import { onRequestGet, onRequestPut } from '../functions/positions.json';
import { matches } from '../src/server/access';

function site(env:{INGEST_TOKEN?:string}) {
  let stored:string|undefined;
  const LIVE = {
    get:async()=>stored===undefined ? null : {body:new Response(stored).body!},
    put:async(_key:string,value:string)=>{ stored = value; },
  };
  return (init?:RequestInit)=>{
    const request = new Request('https://preview.test/positions.json',init);
    const context = {request,env:{...env,LIVE}};
    return request.method==='PUT' ? onRequestPut(context) : onRequestGet(context);
  };
}
const send = (token:string, body:BodyInit, headers = {})=>({method:'PUT',body,headers:{Authorization:'Bearer '+token,...headers}});
const gzip = {'Content-Encoding':'gzip'};

const own = {headers:{'Sec-Fetch-Site':'same-origin'}};

test('positions sent by the collector come back to the site',async()=>{
  const open = site({INGEST_TOKEN:'token'});
  expect(await (await open(own)).json()).toEqual([]);
  const rows = [[1,'720',1798280000,-118.25,34.05,1]];
  expect((await open(send('token',new Uint8Array(gzipSync(JSON.stringify(rows))),gzip))).status).toBe(204);
  const read = await open(own);
  expect(read.headers.get('Cache-Control')).toBe('no-store');
  expect(read.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(await read.json()).toEqual(rows);
  // Plain uncompressed JSON PUT also works.
  const plain = [[2,'20',1798280010,-118.26,34.06,0]];
  expect((await open(send('token',JSON.stringify(plain)))).status).toBe(204);
  expect(await (await open(own)).json()).toEqual(plain);
});

test('positions are read only from the pages of the site itself',async()=>{
  const open = site({INGEST_TOKEN:'token'});
  const from = (headers:Record<string,string>)=>open({headers}).then(response=>response.status);
  // A pasted address, another site, and a sibling address under the same domain.
  for (const relation of ['none','cross-site','same-site']) expect(await from({'Sec-Fetch-Site':relation})).toBe(403);
  expect(await from({})).toBe(403);
  // A refusal must not be kept and shown to the site's own pages later.
  expect((await open({})).headers.get('Cache-Control')).toBe('no-store');
  // What the browser states wins over the page a request names.
  expect(await from({'Sec-Fetch-Site':'cross-site',Referer:'https://preview.test/'})).toBe(403);
  expect(await from({'Sec-Fetch-Site':'',Referer:'https://preview.test/'})).toBe(403);
  // Browsers too old to state it still name the page.
  expect(await from({Referer:'https://preview.test/#map'})).toBe(200);
  expect(await from({Referer:'https://elsewhere.test/'})).toBe(403);
  expect(await from({Referer:'https://preview.test.elsewhere.test/'})).toBe(403);
  expect(await from({Referer:'http://preview.test/'})).toBe(403);
  expect(await from({Referer:'not an address'})).toBe(403);
});

test('only the collector token can send positions, and only a list is kept',async()=>{
  const open = site({INGEST_TOKEN:'token'});
  expect((await open({method:'PUT',body:'[[1]]'})).status).toBe(401);
  expect((await open({method:'PUT',body:'[[1]]',...own})).status).toBe(401);
  expect((await open(send('wrong','[[1]]'))).status).toBe(401);
  expect((await site({})(send('undefined','[[1]]'))).status).toBe(401);
  expect((await open(send('token','{"a":1}'))).status).toBe(400);
  expect((await open(send('token','not json'))).status).toBe(400);
  expect((await open(send('token',new Uint8Array([1,2,3]),gzip))).status).toBe(400);
  expect((await open({method:'PUT',headers:{Authorization:'Bearer token'}})).status).toBe(400);
  expect((await open(send('token','[[1]]',{'Content-Length':'1000001'}))).status).toBe(413);
  const large = new Uint8Array(gzipSync(JSON.stringify(['x'.repeat(1_000_000)])));
  expect((await open(send('token',large,gzip))).status).toBe(413);
  expect(await (await open(own)).json()).toEqual([]);
  expect(await matches('Bearer abc','Bearer abc')).toBe(true);
  expect(await matches('Bearer abc','Bearer abd')).toBe(false);
  expect(await matches(null,'Bearer abc')).toBe(false);
});
