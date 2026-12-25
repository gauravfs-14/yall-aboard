# Y'all Aboard

Public transit, planes and highway traffic across Texas, moving on a 3D map. Pick any bus or train and ride along.

![Downtown Houston by day](docs/houston.jpg)

| | |
|---|---|
| ![Riding METRORail](docs/ride.jpg) | ![Austin at night](docs/austin-night.jpg) |
| ![A bus in Austin](docs/bus.jpg) | ![Window seat on a plane](docs/window.jpg) |

## Run it

Needs Node 22.18 or newer.

```sh
npm install
npm run data     # downloads timetables and the map of Texas, then compiles both
npm run build
npm start        # http://localhost:8787
```

The first `npm run data` downloads 730 MB of OpenStreetMap from Geofabrik. After that a run takes five to eight minutes. It needs up to 12 GB of memory and about 1 GB of disk. Downloads are kept in `data/cache`, timetables for a day and the map for 30 days.

For development, `npm run dev` starts the server and Vite with hot reload on http://localhost:5173. `npm test` runs the tests and `npm run typecheck` the type checker.

Run `npm run data` again every few weeks. Agencies replace their timetables, and an expired one shows no vehicles.

## Put it online

The public version runs on Cloudflare, without a server of its own. Visitors download the timetables and their browser works out where everything is, with the same code the Node server uses (`server/station.ts`). A small Worker (`cloud/relay.ts`) passes on the live feeds and keeps each for a few seconds, so the agencies get the same load however many people watch.

```sh
npm run preview   # the cloud version on http://localhost:8788
npm run deploy    # to the address in wrangler.jsonc, after `npx wrangler login`
```

Online, planes are refreshed every 90 seconds and glide along their course in between, because adsb.lol allows 500 requests a day without a key. A free key from them goes in with `npx wrangler secret put ADSB_KEY`.

To refresh the timetables online, run `npm run data` and then `npm run deploy`.

## What you can do

- Ride any vehicle from behind, up front, out of the window or from above. Drag to look around, scroll to move closer.
- Click a stop for its departures, a route for every bus on it, or a plane for its height and speed.
- Drag the timeline to any hour, step to another day, and speed time up.
- Copy a link to a ride and send it to someone.
- Let the light follow the real sun, or keep it at day, dusk or night.

Keys: `/` search, `R` ride or get off, `V` next view, `L` back to live, `Space` pause, `H` hide controls.

## What is real

| Source | What you see |
|---|---|
| CapMetro, VIA, Amtrak | GPS positions. Between reports, vehicles move along their route. |
| DART, METRO, Trinity Metro, Sun Metro, and the smaller agencies | The timetable only. They offer no open live feed that works without a key, so vehicles run exactly on schedule. |
| Planes | Positions broadcast by the aircraft, from adsb.fi, or adsb.lol in the online version. |
| Highways | Speeds and incidents from TxDOT. The cars match the measured speed but are not real cars. |
| Streets and tracks | OpenStreetMap: lanes, crossings, signals, bridges, platforms, car parks. |

Every vehicle panel says which kind it is.

Illustrated, not measured: vehicle models and interiors, liveries, facades, trees, parked cars, and the height of bridges, which is worked out from what they cross. Traffic lights stand where they are mapped, but their timing is invented and buses do not wait for them. The ground is flat close up.

Two sources are unofficial and may stop working without notice: TxDOT's endpoints are the ones behind its own traffic site and are not documented, and Amtrak positions come through the community-run Amtraker. When one fails, that layer goes away and the rest carries on.

Not included: Corpus Christi, Brownsville, Denton, Amarillo, Tyler and Texas State. Their feeds were missing, empty or expired when this was built. The HOP in Killeen is configured but its download returns 404.

## How it works

`server/` compiles each GTFS feed into a small file of routes, simplified shapes and stop times. For the vehicles on the road it works out key frames, which are pairs of time and distance along the route, and corrects them with live data. `web/` only has to interpolate between key frames, so a thousand vehicles stay smooth on little data.

Vehicles stay on the road because the road they drive on and the road you see are the same data. `npm run data` reads every street and track near a route out of OpenStreetMap, builds a network with lane counts, junctions and bridge heights, and finds the most plausible path through it for each line an agency has drawn (a hidden Markov model, `server/match.ts`). The path is then moved into the right-hand lane and its corners are rounded. The same network is cut into tiles (`server/roads.ts`) from which the browser builds pavement, markings, rails, bridges and signals (`web/src/engine/streets.ts`). Outside that network, for example at Cadillac Ranch, roads come from the vector map and have no junction detail.

The ground is MapLibre. Everything that stands up is one three.js scene inside a MapLibre layer: buildings built in web workers from vector tiles, trees, water, bridges, landmarks and vehicles, all lit by the same sun.

```
server/   feeds, timetable engine, live data, API
shared/   types and geometry used on both sides
cloud/    relay for the live feeds, and packing for Cloudflare
web/src/engine/   map, city, light, vehicles, camera
web/src/ui/       signs, panels, timeline
```

To add an agency, add an entry to `server/agencies.ts` and run `npm run data`.

## Credits

Timetables from each agency. Streets, tracks and map © OpenStreetMap contributors (ODbL), through Geofabrik, OpenFreeMap and OpenMapTiles. Aircraft from adsb.fi and adsb.lol (ODbL), trains from Amtraker (ODC-By), traffic from TxDOT, relief from Terrain Tiles, state outline from the US Census Bureau.

The idea comes from [OVNL](https://ovnl.matttimmermans.com) by Matt Timmermans, which does this for the Netherlands. This is a separate project with its own code, not affiliated with it or with any agency.
