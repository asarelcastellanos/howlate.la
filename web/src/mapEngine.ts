// MapLibre with its stylesheet and worker, so the homepage loads none of them.
// SvelteKit links every stylesheet a page can import, even from a module loaded
// later. Importing the styles as text keeps them out of the homepage.
import styles from 'maplibre-gl/dist/maplibre-gl.css?inline';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { setWorkerUrl } from 'maplibre-gl';

const sheet = document.createElement('style');
sheet.textContent = styles;
document.head.append(sheet);
setWorkerUrl(workerUrl);

export { Map, LngLatBounds, MercatorCoordinate, AttributionControl } from 'maplibre-gl';
