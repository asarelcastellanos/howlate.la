import { inDowntown } from './src/projection.ts';
import { watchFile, unwatchFile } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [{
    name: 'local-fleet',
    configureServer(server) {
      // A newly opened tab can start with real history from the local collector.
      const file = '.preview/positions.json';
      type Row = [number,string,number,number,number,number?];
      const history = new Map<number,Row[]>();
      async function snapshot() {
        const rows:Row[] = JSON.parse(await readFile(file,'utf8').catch(()=>'[]'));
        const now = Date.now();
        for (const [stamp] of history) if (stamp<now-60000) history.delete(stamp);
        for (const row of rows) {
          const stamp = row[2]*1000;
          if (stamp<now-60000) continue;
          const batch = history.get(stamp) ?? [];
          if (!batch.some(v=>v[0]===row[0])) batch.push(row);
          history.set(stamp,batch);
        }
        return rows;
      }
      watchFile(file,{interval:2000,persistent:false},snapshot);
      server.httpServer?.once('close',()=>unwatchFile(file,snapshot));
      for (const name of ['positions','downtown']) server.middlewares.use('/'+name+'.json', async (request, response) => {
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        await writeFile('.preview/request', '').catch(() => {});
        const latest = await snapshot();
        const rows = request.url?.includes('history=1') ?
          [...history.entries()].sort(([a],[b])=>a-b).flatMap(([,batch])=>batch) : latest;
        response.end(JSON.stringify(name==='positions' ? rows : rows.filter(([, , , x,y])=>inDowntown([x,y]))));
      });
    }
  }, sveltekit({adapter:adapter()})]
});
