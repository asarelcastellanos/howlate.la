import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { licenses } from './scripts/licenses.ts';

export default defineConfig({
  // The licenses of the libraries that reach the site, published with it as their terms ask.
  plugins: [sveltekit({adapter:adapter()}), licenses('licenses.txt')]
});
