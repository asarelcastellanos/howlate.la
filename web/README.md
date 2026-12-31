# HowLate.LA route explorer

Use Node 24 or newer. Run these commands in `web`.

```sh
npm ci
npm run dev
```

Run `npm run check`, then `VITE_POSITIONS_URL=/ npm run build && VITE_POSITIONS_URL=/ npm test` (without `VITE_POSITIONS_URL=/`, live-vehicle specs skip). The tests launch installed Google Chrome and serve the static build on port 4182. Map tiles require internet access. The build output is in `build/`.

External links open in a new tab. Use `target="_blank" rel="noopener"` for links to other sites, including links generated from reports or map credits.

## Map data

The full map draws OpenFreeMap's tiles with `static/map-style.json`. It is OpenFreeMap's Positron style with this site's changes: the background, park and water colors, a `light`, no shaded relief source, and highway shield filters that skip roads with no reference length. The style's licenses ask for their notices to be kept and for changes to be stated, so both are in `static/credits.txt`, which the footer links to. Change the style and that list together.

Every build writes `licenses.txt`. Vite lists the packages whose files it bundles. `scripts/licenses.ts` adds what Vite cannot see: the libraries compiled into `maplibre-gl`, which its source maps name, and Vite's own loader.

The hero and preview share a vector drawing of Downtown LA. `node scripts/build-dtla-map.mjs` generates it from OpenFreeMap street data (© OpenStreetMap contributors) and LA Metro GTFS rail shapes. It writes the street geometry to `src/dtla-basemap.svg` and the frame, tracks, bus corridors and stations to `src/downtownMap.ts`. Commit both together: the bus corridors follow the streets of the same run. The build gives the street file a hashed name. `City.svelte` draws its shapes by reference, so the streets download once, stay cached, and are in neither the page's HTML nor its scripts. Its trains and buses are animated, not live. They pause while scrolled out of view or covered by the full map. Opening the map loads MapLibre and a saved copy of LA Metro's scheduled route shapes. The homepage downloads neither: the map code, MapLibre's stylesheet and worker, and the 3D vehicle model each load on first use. The map includes both directions and service variants, so a selected line may branch.

To refresh, download the [rail](https://gitlab.com/LACMTA/gtfs_rail/-/raw/master/gtfs_rail.zip) and [bus](https://gitlab.com/LACMTA/gtfs_bus/-/raw/master/gtfs_bus.zip) schedules. With Python 3 and Shapely 2 installed, run:

```sh
python3 routes.py gtfs_rail.zip gtfs_bus.zip
```

The generator writes `src/routes.json`, `src/stations.json`, `src/mapData.json`, `static/network.json` and `static/bus-stops.json`. The last two are packed as integer differences: `src/network.ts` and `src/stopIndex.ts` read them, so change the generator and the reader together.

Review the generated route list and geometry together. The generator keeps rail coordinates at feed precision in the full map. It orders bus points by GTFS sequence and simplifies them at 0.00008 degrees before rounding to five decimal places. It includes numbered bus lines plus G and J, excluding unnamed event shuttles. Rail colors come from Metro's GTFS feed; bus colors come from `src/busColors.json`.

Street tiles come from [OpenFreeMap](https://openfreemap.org/)'s public service. If the basemap host is unavailable, the map notes it and keeps routes, stops, and live vehicles working.

## Homepage reports

The redesigned homepage is opt-in, described under [Redesigned homepage](#redesigned-homepage). Its bus and rail figures come only from the published reports at `https://data.howlate.la/site/`. `src/routes/homeData.ts` reads `current.json`, then that run's `status.json` and `network.json`.

The weekly chart needs the `week` array that the daily pipeline writes to `network.json`. When a run has no valid `week`, the section says weekly delays are unavailable, and it fills in when a run that has one is published. No site change is needed. A day with nothing measured says "No data". Days with less than 75% of scheduled arrivals measured are drawn faded and left out of the comparison between buses and trains.

## Live vehicles

The Downtown LA preview makes no live requests. The full map opens in downtown LA and requests live positions independently of location permission. Sharing location moves the camera to the rider. A search opens the selected route instead.

While the browser's permission prompt is open the map says "Allow location access to find you…". After 15 seconds without an answer it stops searching and says it is still waiting. Allowing access later resumes the search. A prompt closed without an answer reports that access was not allowed, and the next tap on My location asks again. A blocked permission points to the browser settings.

The full map requests positions the moment it opens, alongside the map code, route shapes and style, and uses that first answer once the map code arrives. Routes, vehicles, filters and controls work once the map style loads, without waiting for basemap tiles. Route shapes and the style each time out after 12 seconds, and the map code after 20. While they load the map shows "Loading map and routes…". A failed load reports "Routes could not load" with a Retry button that starts over in place. If only the basemap host fails, a note says the street map is unavailable and routes, vehicles and stops keep working.

Until the first usable fix arrives the map shows "Loading live vehicles…" and asks again every second, or every 3 seconds on Data Saver or 2G. After 15 seconds without one it reports that live data is unavailable and offers Retry, which asks again at once. During that time the first request times out after 3 seconds, later ones after 4, and each one revalidates instead of reading the browser cache. Afterward requests time out after 8 seconds and follow the snapshot's cache headers.

The browser polls every 10 seconds, drops fixes after 60 seconds, pauses polling when hidden, and polls every 30 seconds on Data Saver or 2G. Playback follows report timestamps 30 seconds behind wall time, so a vehicle holds its first reported position until a later report arrives. Reduced motion shows discrete updates.

## Stops and direction

The downtown preview shows rail stations and vehicles. Bus stops are exclusive to the full map. On the full map, stations appear at zoom 12 and bus stops at 14. Stations ship with the map code. Bus stops download the first time the map reaches zoom 14. On Data Saver or 2G they wait for a tap on "Load bus stops" at any zoom, including a 3D follow. A failed download offers Retry. Tap a vehicle or stop for details. On the full map, tap a vehicle again to inspect a stop beneath it. Escape dismisses details before closing the map.

The route generator groups platforms by parent station. It uses Metro’s stop times to list services and shows a destination on rail lines when the line and direction have one distinct scheduled destination (plus multi-branch fallbacks in `src/details.ts`). Bus details show the route corridor. Bus and train icons point along the matched route shape. The compass label follows the displayed position. When the feed gives no direction, the icon still follows the matched shape and its details say "Direction unavailable".

Level labels describe infrastructure. Metro documents the [B and D subways and Regional Connector](https://www.metro.net/about/project-delivery/tunneling/) and [D Line extension](https://www.metro.net/projects/westside/). On A and E, the downtown bounds in `src/details.ts` approximate the underground segment from 7th Street to Little Tokyo. The [City of Los Angeles](https://planning.lacity.gov/staffrpt/mnd/Pub_061418/ENV-2017-5.pdf#page=217) identifies the Pico platform and adjacent Flower Street tracks as at grade. The map limits this label to 120 meters around Pico. Other unverified rail segments remain unlabeled by elevation. Road service identifies the mode of travel. The feed supplies no live altitude.

## Snapshot configuration

The site shows scheduled routes unless `VITE_POSITIONS_URL` points to a snapshot directory with a trailing slash. Keep credentials out of this public build variable. The directory needs `positions.json` containing rows of temporary numeric ID, Metro route code string, Unix seconds, longitude, latitude and optional numeric GTFS direction ID and trip ID. The site ignores the trip ID.

To exercise stale-data rejection using a browser fixture, run:

```sh
VITE_POSITIONS_URL=/ npm run build && VITE_POSITIONS_URL=/ npm test
```

## Redesigned homepage

The default build serves the map-first homepage. Set `VITE_HIDE_MAP=1` to serve the redesigned one instead, which adds the Routes, Commute, Data & Methods and About pages and one page for each line. Data & Methods explains how the site grades an arrival with an interactive example. About explains why the creator built HowLate.LA and how to get in touch. Routes, individual lines and Commute are placeholders. Each is written as its own HTML file, so it opens, refreshes and goes Back at its own address. An unknown address gets the 404 page. The homepage's map plays simulated trips and says so.

```sh
VITE_HIDE_MAP=1 npm run dev
VITE_HIDE_MAP=1 npm run build && VITE_HIDE_MAP=1 npm test
```

Both builds write to `build/`, and `npm test` serves the newest one, so build and test with the same variables. With `VITE_HIDE_MAP=1` it runs `home.spec.ts`, `site.spec.ts` and `credits.spec.ts`. Without it, it runs every spec except `home.spec.ts`.

## Deployment

The site is deployed by hand to the Cloudflare Pages project `howlate-la`. Anyone can open it.

`functions/positions.json.ts` holds the newest snapshot in the R2 bucket `howlate-live`. It answers a read only when the request comes from a page of the site itself, so other sites and a pasted address get a 403. A program can imitate a browser, so this is not a login. Only the collector can replace the snapshot, with a `PUT` that carries its token.

To deploy a preview, from `web`:

```sh
VITE_POSITIONS_URL=/ npm run build
wrangler pages deploy build --project-name howlate-la --branch preview
```

To preview the redesigned homepage, build with `VITE_HIDE_MAP=1 VITE_POSITIONS_URL=/ npm run build` and deploy the same way. After a deploy, open `/`, `/routes` and `/routes/720` directly, then refresh and go Back. Compare the "Bus vs. Rail" and "This week on Metro" figures with the published run:

```sh
run=$(curl -s https://data.howlate.la/site/current.json | jq -r .run)
curl -s "https://data.howlate.la/site/runs/$run/status.json" | jq .last_day
curl -s "https://data.howlate.la/site/runs/$run/network.json" | jq '{bus: .bus.all, rail: .rail.all, week}'
```

A `week` of `null` means the run came from a pipeline version that did not write it.

Use `--branch main` for production. Both share one bucket, and each needs the secret `INGEST_TOKEN`, which the collector sends. Set it with `wrangler pages secret put INGEST_TOKEN --project-name howlate-la` (add `--preview` for preview deployments if configured).
