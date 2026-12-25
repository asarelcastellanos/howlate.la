# HowLate.LA route explorer

Use Node 24 or newer. Run these commands in `web`.

```sh
npm ci
npm run dev
```

Run `npm run check`, then `npm run build && npm test`. The tests launch installed Google Chrome and serve the static build on port 4182. OpenStreetMap tiles require internet access. The build output is in `build/`.

## Map data

The hero uses two fixed downtown illustrations exported from Sketch. Opening the map loads MapLibre and a December 2026 snapshot of LA Metro scheduled route shapes. The map includes both directions and service variants, so a selected line may branch. It does not track vehicles or report current service.

To refresh, download the [rail](https://gitlab.com/LACMTA/gtfs_rail/-/raw/master/gtfs_rail.zip) and [bus](https://gitlab.com/LACMTA/gtfs_bus/-/raw/master/gtfs_bus.zip) schedules. With Python 3 and Shapely 2 installed, run:

```sh
python3 routes.py gtfs_rail.zip gtfs_bus.zip
```

Review the generated route list and geometry together. The generator orders points by GTFS sequence and simplifies in degrees at 0.00008 tolerance before rounding to five decimal places. It includes numbered bus lines plus G and J, excluding unnamed event shuttles. Route colors come from Metro with orange as the fallback.

Street tiles come from OpenStreetMap's public service for local evaluation. Review the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) and choose hosting for expected traffic before public launch.
