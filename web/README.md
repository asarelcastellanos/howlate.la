# HowLate.LA route explorer

Use Node 24 or newer. Run these commands in `web`.

```sh
npm ci
npm run dev
```

Run `npm run check`, then `npm run build && npm test`. The tests launch installed Google Chrome and serve the static build on port 4182. OpenStreetMap tiles require internet access. The build output is in `build/`.

## Map data

The hero places SVG markers on a georeferenced Sketch export. Opening the map loads MapLibre and a December 2026 snapshot of LA Metro scheduled route shapes. The map includes both directions and service variants, so a selected line may branch.

To refresh, download the [rail](https://gitlab.com/LACMTA/gtfs_rail/-/raw/master/gtfs_rail.zip) and [bus](https://gitlab.com/LACMTA/gtfs_bus/-/raw/master/gtfs_bus.zip) schedules. With Python 3 and Shapely 2 installed, run:

```sh
python3 routes.py gtfs_rail.zip gtfs_bus.zip
```

Review the generated route list and geometry together. The generator keeps rail coordinates at feed precision in the full map. It orders bus points by GTFS sequence and simplifies them at 0.00008 degrees before rounding to five decimal places. It includes numbered bus lines plus G and J, excluding unnamed event shuttles. Route colors come from Metro with orange as the fallback.

Street tiles come from OpenStreetMap's public service for local evaluation. Review the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) and choose hosting for expected traffic before public launch.

## Live preview

With authorized SSH access to the collector, run `sh scripts/preview.sh` alongside the local dev server. This uses a compressed SSH connection to read the current spool. It sends compact positions to the local machine every 10 seconds while the site is in use. It stops streaming after about a minute without requests. Stop the script with Ctrl+C. VM outbound bandwidth may incur charges.

The browser requests only the downtown subset until expansion. It drops fixes after 60 seconds, pauses polling when hidden, and polls every 30 seconds when the browser reports Data Saver or a 2G connection. The hero projects fixes into the cropped downtown map. Rail fixes match the GTFS shape for the reported direction, or the nearer direction when unknown. The hero hides fixes farther than 50 meters from that shape. Each service uses its direction 0 shape for display, with corner rounding under 2 meters and a separate 4.5 CSS pixel offset on either side of shared corridors. These are drawing adjustments only. Both views move buses and trains along their scheduled paths between validated reports. Playback follows report timestamps 30 seconds behind wall time. Both views use the same history and interpolate distance along the route, holding at the last confirmed point when a report is late. A cold start with only one fix holds that position until there is enough history. The local preview caches up to a minute of collector snapshots and includes available history on the first request for each view. Markers fade between 45 and 60 seconds without a usable report. Reduced motion shows discrete updates.

## Stops and direction

The downtown preview shows rail stations and vehicles. Bus stops are exclusive to the full map. On the full map, stations appear at zoom 12 and bus stops at 14. The full stop list loads on demand. Tap a vehicle or stop for details. On the full map, tap a vehicle again to inspect a stop beneath it. Escape dismisses details before closing the map.

The route generator groups platforms by parent station. It uses Metro’s stop times to list services and shows a destination only when the line and direction have one distinct scheduled destination. Chevrons follow the tangent of the matched directional shape. The compass label follows the displayed position. A missing direction leaves the marker without a chevron.

Level labels describe infrastructure. Metro documents the [B and D subways and Regional Connector](https://www.metro.net/about/project-delivery/tunneling/) and [D Line extension](https://www.metro.net/projects/westside/). On A and E, the downtown bounds in `src/details.ts` approximate the underground segment from 7th Street to Little Tokyo. The [City of Los Angeles](https://planning.lacity.gov/staffrpt/mnd/Pub_061418/ENV-2017-5.pdf#page=217) identifies the Pico platform and adjacent Flower Street tracks as at grade. The map limits this label to 120 meters around Pico. Other unverified rail segments remain unlabeled by elevation. Road service identifies the mode of travel. The feed supplies no live altitude.

## Snapshot configuration

Static builds show scheduled routes unless `VITE_POSITIONS_URL` points to a public snapshot directory with a trailing slash. Keep credentials out of this public build variable. The directory needs `downtown.json` and `positions.json` containing rows of temporary numeric ID, Metro route code string, Unix seconds, longitude, latitude and optional numeric GTFS direction ID. A production publisher is not deployed by this PR.

To exercise stale-data rejection using a browser fixture, run:

```sh
VITE_POSITIONS_URL=/ npm run build && VITE_POSITIONS_URL=/ npm test
```
