// Everything the full map runs besides MapLibre itself. The homepage never loads it.
import rideStyles from './ridePanel.css?inline';
if (typeof document !== 'undefined') {
  const sheet = document.createElement('style');
  sheet.textContent = rideStyles;
  document.head.append(sheet);
}
export { vehicleInfo, stopInfo, railSections, tunnelMask } from './details';
export { stopLayer } from './mapStops';
export { registerVehicleIcons, vehicleIconName, vehicleSize } from './mapVehicles';
export { guessed, heading, opacity, playing, position, modelScale, trainCars, offset, playbackDelay } from './motion';
export { subscribe } from './live';
export { mapNetwork } from './network';
export { explore } from './explore';
export { readView, shareHash, sendLink } from './mapLink';
export { railLabels } from './trainLabels';
export { createTimetableLoader, buildRideView } from './ridePanel';
export { default as BottomBar } from './routes/BottomBar.svelte';
export { default as RidePanel } from './routes/RidePanel.svelte';
