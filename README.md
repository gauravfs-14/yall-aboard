# Y'all Aboard

Public transit, planes and highway traffic across Texas, moving on a 3D map. Pick any bus or train and ride along.

![Downtown Houston by day](docs/houston.jpg)

| | |
|---|---|
| ![Riding METRORail](docs/ride.jpg) | ![Austin at night](docs/austin-night.jpg) |

## Run it

Needs Node 22.18 or newer.

```sh
npm install
npm run data     # downloads and compiles the timetables, one to two minutes
npm run build
npm start        # http://localhost:8787
```

For development, `npm run dev` starts the server and Vite with hot reload on http://localhost:5173. `npm test` runs the tests and `npm run typecheck` the type checker.

Run `npm run data` again every few weeks. Agencies replace their timetables, and an expired one shows no vehicles.

## What you can do

- Ride any vehicle from behind, up front, out of the window or from above. Drag to look around, scroll to move closer.
- Click a stop for its departures, a route for every bus on it, or a plane for where it is going.
- Drag the timeline to any hour, step to another day, and speed time up.
- Copy a link to a ride and send it to someone.
- Let the light follow the real sun, or keep it at day, dusk or night.

Keys: `/` search, `R` ride or get off, `V` next view, `L` back to live, `Space` pause, `H` hide controls.

## What is real

| Source | What you see |
|---|---|
| CapMetro, VIA, Amtrak | GPS positions. Between reports, vehicles move along their route. |
| DART, METRO, Trinity Metro, Sun Metro, and the smaller agencies | The timetable only. They offer no open live feed that works without a key, so vehicles run exactly on schedule. |
| Planes | Positions broadcast by the aircraft, from adsb.lol. Routes are looked up by flight number and can be out of date. |
| Highways | Speeds and incidents from TxDOT. The cars match the measured speed but are not real cars. |

Every vehicle panel says which kind it is. Vehicle models, liveries, windows and trees are illustrations.

Two sources are unofficial and may stop working without notice: TxDOT's endpoints are the ones behind its own traffic site and are not documented, and Amtrak positions come through the community-run Amtraker. When one fails, that layer goes away and the rest carries on.

Not included: Corpus Christi, Brownsville, Denton, Amarillo, Tyler and Texas State. Their feeds were missing, empty or expired when this was built. The HOP in Killeen is configured but its download returns 404.

## How it works

`server/` compiles each GTFS feed into a small file of routes, simplified shapes and stop times. For the vehicles on the road it works out key frames, which are pairs of time and distance along the route, and corrects them with live data. `web/` only has to interpolate between key frames, so a thousand vehicles stay smooth on little data.

The ground is MapLibre. Everything that stands up is one three.js scene inside a MapLibre layer: buildings built in web workers from vector tiles, trees, water, bridges, landmarks and vehicles, all lit by the same sun.

```
server/   feeds, timetable engine, live data, API
shared/   types and geometry used on both sides
web/src/engine/   map, city, light, vehicles, camera
web/src/ui/       signs, panels, timeline
```

To add an agency, add an entry to `server/agencies.ts` and run `npm run data`.

## Credits

Timetables from each agency. Map tiles from OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors. Aircraft from adsb.lol (ODbL), flight routes from adsbdb, trains from Amtraker, traffic from TxDOT, relief from Terrain Tiles, state outline from the US Census Bureau.

The idea comes from [OVNL](https://ovnl.matttimmermans.com) by Matt Timmermans, which does this for the Netherlands. This is a separate project with its own code, not affiliated with it or with any agency.
