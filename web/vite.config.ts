import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [sveltekit({adapter:adapter()})],
  // The licenses of every library in the bundle, published with the site as their terms ask.
  build: {license:{fileName:'licenses.txt'}}
});
