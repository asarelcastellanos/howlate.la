import { previewPage } from './routes/pages';

// The development previews share the home route until each page ships.
export const reroute = ({url}:{url:URL}) => {
  if (import.meta.env.DEV && import.meta.env.VITE_HIDE_MAP === '1' &&
      previewPage(url.pathname)) return '/';
};
