import type { PageLoad } from './$types';

export const prerender = true;

// Load each explainer's script only on its own page. Their styles still ship with every redesigned page.
export const load:PageLoad = async ({url}) => {
  if (import.meta.env.VITE_HIDE_MAP === '1') {
    if (url.pathname === '/data') return { article:(await import('./Methods.svelte')).default };
    if (url.pathname === '/about') return { article:(await import('./About.svelte')).default };
  }
  return { article:null };
};
