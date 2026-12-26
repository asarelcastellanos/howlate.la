import { gzipSync } from 'node:zlib';
import { test, expect } from '@playwright/test';
import { onRequestGet, onRequestPut } from '../functions/positions.json';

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

test('positions sent by the collector come back to any reader',async()=>{
  const open = site({INGEST_TOKEN:'token'});
  expect(await (await open()).json()).toEqual([]);
  const rows = [[1,'720',1798280000,-118.25,34.05,1]];
  expect((await open(send('token',new Uint8Array(gzipSync(JSON.stringify(rows))),gzip))).status).toBe(204);
  const read = await open();
  expect(read.headers.get('Cache-Control')).toBe('no-store');
  expect(await read.json()).toEqual(rows);
});

test('only the collector token can send positions, and only a list is kept',async()=>{
  const open = site({INGEST_TOKEN:'token'});
  expect((await open({method:'PUT',body:'[[1]]'})).status).toBe(401);
  expect((await open(send('wrong','[[1]]'))).status).toBe(401);
  expect((await site({})(send('undefined','[[1]]'))).status).toBe(401);
  expect((await open(send('token','{"a":1}'))).status).toBe(400);
  expect((await open(send('token','not json'))).status).toBe(400);
  const large = new Uint8Array(gzipSync(JSON.stringify(['x'.repeat(1_000_000)])));
  expect((await open(send('token',large,gzip))).status).toBe(413);
  expect(await (await open()).json()).toEqual([]);
});
