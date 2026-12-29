# HowLate.LA route explorer

Use Node 24 or newer. Run these commands in `web`.

```sh
npm ci
npm run dev
```

Run `npm run check`, then `VITE_POSITIONS_URL=/ npm run build && VITE_POSITIONS_URL=/ npm test` (without `VITE_POSITIONS_URL=/`, live-vehicle specs skip). The tests launch installed Google Chrome and serve the static build on port 4182. Map tiles require internet access. The build output is in `build/`.

## Map data

The full map draws OpenFreeMap's tiles with `static/map-style.json`. It uses a muted version of OpenFreeMap's Positron style. Road widths scale with zoom at street level. Colors and road widths are illustrative. The style adds a light, drops shaded relief and skips highway shields without a reference length. The style's licenses ask for their notices to be kept and for changes to be stated, so both are in `static/credits.txt`, which the footer links to. Change the style and that list together.

Every build writes `licenses.txt`. Vite lists the packages whose files it bundles. `scripts/licenses.ts` adds what Vite cannot see: the libraries compiled into `maplibre-gl`, which its source maps name, and Vite's own loader.

The hero and preview share a vector drawing of Downtown LA. `node scripts/build-dtla-map.mjs` generates it from OpenFreeMap street data (© OpenStreetMap contributors) and LA Metro GTFS rail shapes. It writes the street geometry to `src/dtla-basemap.svg` and the frame, tracks, bus corridors and stations to `src/downtownMap.ts`. Commit both together: the bus corridors follow the streets of the same run. The build gives the street file a hashed name. `City.svelte` draws its shapes by reference, so the streets download once, stay cached, and are in neither the page's HTML nor its scripts. Its trains and buses are animated, not live. They pause while scrolled out of view or covered by the full map. Opening the map loads MapLibre and a saved copy of LA Metro's scheduled route shapes. The homepage downloads neither: the map code, MapLibre's stylesheet and worker, and the 3D vehicle model each load on first use. The map includes both directions and service variants, so a selected line may branch.

To refresh, download the [rail](https://gitlab.com/LACMTA/gtfs_rail/-/raw/master/gtfs_rail.zip) and [bus](https://gitlab.com/LACMTA/gtfs_bus/-/raw/master/gtfs_bus.zip) schedules. With Python 3 and Shapely 2 installed, run:

```sh
python3 routes.py gtfs_rail.zip gtfs_bus.zip
```

The generator writes `src/routes.json`, `src/stations.json`, `src/mapData.json`, `static/network.json` and `static/bus-stops.json`. The last two are packed as integer differences: `src/network.ts` and `src/stopIndex.ts` read them, so change the generator and the reader together.

Review the generated route list and geometry together. The generator keeps rail coordinates at feed precision in the full map. It orders bus points by GTFS sequence and simplifies them at 0.00008 degrees before rounding to five decimal places. It includes numbered bus lines plus G and J, excluding unnamed event shuttles. Rail colors come from Metro's GTFS feed; bus colors come from `src/busColors.json`.

Trip timetables are separate, because Metro replaces its rail schedule every week or two. Refresh them from the same two files:

```sh
python3 scripts/trips.py gtfs_rail.zip gtfs_bus.zip
```

This writes one file per line to `static/trips/`, and the usual running time between rail stations to `src/stationLegs.json`. `src/arrivals.ts` matches a live vehicle's trip ID and position to that file to find its next stops and how late it runs. A vehicle standing at its first stop before departure counts as waiting, not early. A trip missing from the file, or a report far from its route or times, has no status. Selecting a vehicle on the map loads its line's timetable on demand, once per line per visit, and opens a ride panel showing its destination, lateness or departure wait, progress between stops, upcoming stop times in Los Angeles time, and an expandable whole-line list. Passed stops show their scheduled times only.

Street tiles come from [OpenFreeMap](https://openfreemap.org/)'s public service. If the basemap host is unavailable, the map notes it and keeps routes, stops, and live vehicles working.

## Live vehicles

The Downtown LA preview makes no live requests. The full map opens in downtown LA and requests live positions independently of location permission. Sharing location moves the camera to the rider. A search opens the selected route instead.

While the browser's permission prompt is open the map says "Allow location access to find you…". After 15 seconds without an answer it stops searching and says it is still waiting. Allowing access later resumes the search. A prompt closed without an answer reports that access was not allowed, and the next tap on Near me asks again. A blocked permission points to the browser settings.

The full map requests positions the moment it opens, alongside the map code, route shapes and style, and uses that first answer once the map code arrives. Routes, vehicles, filters and controls work once the map style loads, without waiting for basemap tiles. Route shapes and the style each time out after 12 seconds, and the map code after 20. While they load the map shows "Loading map and routes…". A failed load reports "Routes could not load" with a Retry button that starts over in place. If only the basemap host fails, a note says the street map is unavailable and routes, vehicles and stops keep working.

Until the first usable fix arrives the map shows "Loading live vehicles…" and asks again every second, or every 3 seconds on Data Saver or 2G. After 15 seconds without one it reports that live data is unavailable and offers Retry, which asks again at once. During that time the first request times out after 3 seconds, later ones after 4, and each one revalidates instead of reading the browser cache. Afterward requests time out after 8 seconds and follow the snapshot's cache headers.

The browser polls every 10 seconds, drops fixes after 60 seconds, pauses polling when hidden, and polls every 30 seconds on Data Saver or 2G. Playback follows report timestamps 30 seconds behind wall time, which hides most gaps between reports.

When a report is later than that, `src/coast.ts` estimates where the vehicle went. A train keeps its speed, evened out with the scheduled speed between those stations, and brakes into the next station. It leaves a station only after a report says so. A bus rolls to a halt within a few seconds, since a light or a stop can hold it anywhere. A train with a single report so far appears on its way to that point. When the next report lands, the vehicle glides to it, or waits if the estimate ran ahead. Captions name a station as reached only after a report from there, and the ride panel says when a position is estimated. The scheduled speeds ship with the map, so none of this downloads anything. Reduced motion shows reported positions only.

## Stops and direction

The downtown preview shows rail stations and vehicles. Bus stops are exclusive to the full map. On the full map, stations appear at zoom 12 and bus stops at 14. Station labels give transfers priority and keep the line badges when the name does not fit. Tap the label or marker for details. Stations ship with the map code. Bus stops download the first time the map reaches zoom 14. On Data Saver or 2G they wait for a tap on "Load bus stops" at any zoom, including a 3D follow. A failed download offers Retry. Tap a vehicle or stop for details. On the full map, tap a vehicle again to inspect a stop beneath it. Escape dismisses details before closing the map.

Overhead trains carry a line badge where space allows. Tilted and followed trains also show the next station and distance along the matched trip. The map projects stations on that line within 100 metres of the path and treats a train within 65 metres along the path as at the station. Missing direction, reverse movement or no station ahead leaves only the badge between stations. Labels point to their station or train, hold their side while moving, yield to vehicles, controls, street names and other labels, and hide during Explore. The followed train always keeps its label.

The route generator groups platforms by parent station. It uses Metro’s stop times to list services and shows a destination on rail lines when the line and direction have one distinct scheduled destination (plus multi-branch fallbacks in `src/details.ts`). Bus details show the route corridor. Bus and train icons point along the matched route shape. The compass label follows the displayed position. A report behind the last one is treated as a GPS correction: the vehicle keeps facing its direction of travel and, within 100 metres, waits in place until its reports catch up. A followed vehicle stays centered in both the flat and tilted views. When the feed gives no direction, the icon still follows the matched shape and its details say "Direction unavailable".

Trains and stations read "Underground" or "Above ground" from the mapped track in `static/rail-tracks.json`, the same track the map draws. Above ground covers street, elevated and open-cut track. A station whose lines differ names each one. When a position matches no mapped track, or for buses and bus stops, no level line is shown. Metro documents the [B and D subways](https://www.metro.net/about/project-delivery/tunneling/), so every B and D station reads as underground. The feed supplies no live altitude.

## Snapshot configuration

The site shows scheduled routes unless `VITE_POSITIONS_URL` points to a snapshot directory with a trailing slash. Keep credentials out of this public build variable. The directory needs `positions.json` containing rows of temporary numeric ID, Metro route code string, Unix seconds, longitude, latitude and optional numeric GTFS direction ID and trip ID. Shared vehicle links use the trip ID and line because the feed can reuse temporary vehicle numbers.

To exercise stale-data rejection using a browser fixture, run:

```sh
VITE_POSITIONS_URL=/ npm run build && VITE_POSITIONS_URL=/ npm test
```

## Deployment

The site is deployed by hand to the Cloudflare Pages project `howlate-la`. Anyone can open it.

`functions/positions.json.ts` holds the newest snapshot in the R2 bucket `howlate-live`. It answers a read only when the request comes from a page of the site itself, so other sites and a pasted address get a 403. A program can imitate a browser, so this is not a login. Only the collector can replace the snapshot, with a `PUT` that carries its token.

To deploy a preview, from `web`:

```sh
VITE_POSITIONS_URL=/ npm run build
wrangler pages deploy build --project-name howlate-la --branch preview
```

Use `--branch main` for production. Both share one bucket, and each needs the secret `INGEST_TOKEN`, which the collector sends. Set it with `wrangler pages secret put INGEST_TOKEN --project-name howlate-la` (add `--preview` for preview deployments if configured).

## Street-level transit detail

Routes and live vehicles share an ordered street and track graph. Every trip keeps its Metro direction index. Shared streets use one centerline and divided roads use separate one-way paths. The bus matcher prefers streets on the route's OpenStreetMap relation and searches connected roads near each Metro shape. It retains timetable geometry across unmatched gaps. Rail directions follow the ordered ways in Metro Rail relations. The map uses the original timetable shapes if the graph cannot load.

Surface tracks use a charcoal bed with a pale lip and a shaded inner edge. Underground beds are lighter. Shared services use the same bed. Zoom 15 adds platform footprints. Zoom 16 adds translucent tunnel covers and entrances at mapped transitions between open and covered track. Zoom 15 adds stop signs and mapped benches and shelters. Stop models grow up to 4.25 times their nominal size at wider zooms. Nearby markers share screen space, with rail stations taking priority. Zoom in to separate them.

The map enlarges vehicles and stop furniture at wider zooms. Overhead icons blend a minimum screen size with the width of the street or track. Tilting past 8 degrees replaces the icons with shared 3D meshes. Every zoom uses the same wheels, doors and roof equipment. The model grows more slowly than the map at wider zooms. Its proportions and paint stay constant. Each train car follows its own stretch of track. At zoom 19 and above, the tilted view uses 1.22 times nominal size for buses and 1.1 times for trains. The generator uses the nearest road to orient signs and seats, reserves space around the largest furniture footprints and fits canopy bays inside platform edges. Dimensions and placement are illustrative. The map does not model bridge heights.

The generator pairs nearby, parallel tunnel mouths into a single entrance. The track geometry comes from OpenStreetMap. The walls and covers illustrate the [Regional Connector portals](https://libraryarchives.metro.net/dpgtl/StatusReports/2015-january-regional-connector-transit-corridor.pdf), [Expo trench](https://libraryarchives.metro.net/dpgtl/employeenews/mymetro/20080800-mta-report-august-2008.pdf) and [Crenshaw/LAX segments](https://boardarchives.metro.net/Items/2014/05_May/20140522rbmitem36.pdf). The beds continue through the portal at map elevation. The translucent cover darkens them, and the covered part of each train takes on its line color with a light outline. A selected train reports its mapped tunnel and shared service from the nearest track on its own line.

The bottom bar groups Near me, the Los Angeles clock and live status dot, Layers, Explore, Share, and the 2D/3D switch, leaving Back on its own at top left and zoom and reset north on the right. Layers is the single place that controls what appears on the map: it searches all lines by number or street, switches Rail, Busways, Rapid, and Local on or off (with live vehicle counts when positions are available), opens each layer to pick or solo individual lines, offers Rail only, Buses only, Show all, and Clear all, and holds the level selector (All levels, Surface, Underground). When a subset of lines or a single level is active with the panel closed, the bar (or a pill directly above it on phones) names the active selection alongside a one-tap clear button. Actionable notices such as Retry, Load bus stops, and location messages appear above the bar only when needed. All levels draws buses with a white casing above the tunnel cover. Surface hides underground tracks and stops. Underground removes surface traffic and lightens the tunnel cover. These are visual layers, not measured depths. A shared curved roof mesh spans portal openings, station platforms and bus shelters.

Review Wilshire/Vermont at `/?place=ktown#map`, the shared downtown tracks at `/?place=shared#map` and entrances at `/?place=flower#map`, `/?place=tokyo#map`, `/?place=crenshaw#map` and `/?place=airport#map`.

For local reviews use `/?place=split#map` for the Sunset Boulevard median, `/?place=subway#map` for the B and D tunnels, or `/?place=pico#map`, `/?place=usc#map` and `/?place=hill#map` for station details. These views use the configured feed. To hold a labeled sample E train at the entrance in development, use `/?place=tokyo&demo=portal#map` and select the train.

Regenerate both filesets after updating Metro shapes. Use the same [Geofabrik Southern California extract](https://download.geofabrik.de/north-america/us/california/socal.html) for both commands. The checked-in data uses the December 27, 2026 extract and Python 3.14 with osmium 4.4 and Shapely 2.2.

```sh
python scripts/infrastructure.py /path/to/socal.osm.pbf
python scripts/corridors.py /path/to/socal.osm.pbf
```

The aligned paths, rail geometry and furniture data use [OpenStreetMap contributors' data](https://www.openstreetmap.org/copyright) under ODbL 1.0. Furniture matches use the nearest mapped bus stop within 10 metres. An absent shelter on this map does not establish that a stop lacks shade.

## Vehicle camera

Tap a vehicle in the tilted view to follow it. From overhead, tap a vehicle and choose 3D. The camera eases into the side view over 500 ms. Side and Behind changes take 420 ms. Both aim along the same buffered trip as the vehicle, looking along a longer stretch of the route to soften turns. Buildings fade to 18% opacity during follow. Return to 2D to keep following from overhead, or dismiss the vehicle to stop following. Reduced motion skips camera and building transitions.

## Explore

Explore chooses a vehicle on the selected lines and level after two recent reports show movement. It favors a train for the first view, then alternates trains and buses where possible and favors new lines and locations. Tap, drag, scroll or press any key to stop at the current view. Reduced motion uses still views. Data Saver stays overhead, holds each view longer and redraws less often. Switching tabs pauses the tour.

## Share

Share opens the system share sheet or copies a link. If neither is available, select the displayed link to copy it. The map and the vehicle card share the same view. Within 150 metres of an enabled location, Share rounds the camera center to three decimal places (about 100 metres). The link omits the location marker and page query parameters.

The map accepts `#map` for all lines, `#map=A,B` for a selection, `#map=none` for no lines and `#map=!A` for all lines except A. Share appends `;v=` with longitude, latitude, zoom, pitch, bearing and level (0 for all, 1 for surface, 2 for underground). Pitch above 8 degrees shows the 3D models. Panning leaves the address unchanged.

When a trip ID is available, `;t=` adds the line, trip ID, report time in Unix seconds and camera angle (0 for Side, 1 for Behind). A link can resume following within four hours of the report. If the trip has ended or stopped reporting, the map keeps the saved view.
