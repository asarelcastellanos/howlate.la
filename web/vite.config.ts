import { inDowntown } from './src/projection.ts';
import { readFile, writeFile } from 'node:fs/promises';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [{
    name: 'local-fleet',
    configureServer(server) {
      for (const name of ['positions','downtown']) server.middlewares.use('/'+name+'.json', async (_, response) => {
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        await writeFile('.preview/request', '').catch(() => {});
        const data = await readFile('.preview/positions.json', 'utf8').catch(() => '[]');
        if (name === 'positions') return response.end(data);
        const rows = JSON.parse(data).filter(([, , , x,y]:number[]) =>
          inDowntown([x,y]));
        response.end(JSON.stringify(rows));
      });
    }
  }, sveltekit({adapter:adapter()})]
});
