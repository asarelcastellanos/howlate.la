import { gzipSync } from 'node:zlib';
import { test, expect } from '@playwright/test';
import { onRequest } from '../functions/_middleware';
import { onRequestGet, onRequestPut } from '../functions/positions.json';

function site(env:{SITE_PASSWORD?:string;INGEST_TOKEN?:string}) {
  let stored:string|undefined;
  const LIVE = {
    get:async()=>stored===undefined ? null : {body:new Response(stored).body!},
    put:async(_key:string,value:string)=>{ stored = value; },
  };
  return (path:string, init?:RequestInit)=>{
    const request = new Request('https://preview.test'+path,init);
    const context = {request,env:{...env,LIVE},next:async()=>new Response('page')};
    if (path!=='/positions.json') return onRequest(context);
    return onRequest({...context,next:()=>request.method==='PUT' ? onRequestPut(context) : onRequestGet(context)});
  };
}
const login = (password:string)=>({headers:{Authorization:'Basic '+btoa('howlate:'+password)}});
const send = (token:string, body:BodyInit, headers = {})=>({method:'PUT',body,headers:{Authorization:'Bearer '+token,...headers}});

test('pages and positions need the password',async()=>{
  const open = site({SITE_PASSWORD:'right',INGEST_TOKEN:'token'});
  for (const path of ['/','/network.json','/positions.json']) {
    expect((await open(path)).status).toBe(401);
    expect((await open(path,login('wrong'))).status).toBe(401);
    expect((await open(path,login('right'))).status).toBe(200);
  }
});

test('a site with no password set refuses everyone',async()=>{
  const open = site({INGEST_TOKEN:'token'});
  expect((await open('/')).status).toBe(503);
  expect((await open('/positions.json',login('undefined'))).status).toBe(503);
});

test('positions sent by the collector come back to a signed-in reader',async()=>{
  const open = site({SITE_PASSWORD:'right',INGEST_TOKEN:'token'});
  expect(await (await open('/positions.json',login('right'))).json()).toEqual([]);
  const rows = [[1,'720',1798280000,-118.25,34.05,1]];
  const packed = send('token',new Uint8Array(gzipSync(JSON.stringify(rows))),{'Content-Encoding':'gzip'});
  expect((await open('/positions.json',packed)).status).toBe(204);
  expect(await (await open('/positions.json',login('right'))).json()).toEqual(rows);
});

test('only the collector token can send positions, and only a list is kept',async()=>{
  const open = site({SITE_PASSWORD:'right',INGEST_TOKEN:'token'});
  expect((await open('/positions.json',send('wrong','[[1]]'))).status).toBe(401);
  expect((await open('/positions.json',{...send('token','[[1]]'),...{headers:login('right').headers}})).status).toBe(401);
  expect((await site({SITE_PASSWORD:'right'})('/positions.json',send('undefined','[[1]]'))).status).toBe(401);
  expect((await open('/positions.json',send('token','{"a":1}'))).status).toBe(400);
  expect((await open('/positions.json',send('token','not json'))).status).toBe(400);
  const large = new Uint8Array(gzipSync(JSON.stringify(['x'.repeat(1_000_000)])));
  expect((await open('/positions.json',send('token',large,{'Content-Encoding':'gzip'}))).status).toBe(413);
  expect((await open('/',send('token','[[1]]'))).status).toBe(401);
  expect(await (await open('/positions.json',login('right'))).json()).toEqual([]);
});
