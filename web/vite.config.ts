import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { licenses } from './scripts/licenses.ts';

export default defineConfig({
  // The licenses of the libraries that reach the site, published with it as their terms ask.
  // Each page has a few small styles of its own. Inlined, they cost no request beside the shared stylesheet.
  plugins: [sveltekit({adapter:adapter(),inlineStyleThreshold:4096}), licenses('licenses.txt')]
});
