# CLF Fuel Distribution Simulator

A browser-based simulation of how Combat Logistics Force (CLF) ships keep Navy ships fueled.
Planners, analysts and leadership can watch a scenario play out on a chart, change settings and
compare results without any operations research or coding background.

> **All bundled data is notional and unclassified.** Ship figures, stations and force laydown are
> illustrative. Do not commit real capacities, rates or locations to this repository. See
> [Data handling](#data-handling).

## What it does

- Plays a scenario on a flat ocean chart: Navy ships patrol, leave station when fuel runs low,
  refuel from a CLF ship holding station in its zone, and return. CLF ships go back to a depot
  to reload when their cargo runs low.
- If no CLF ship can be reached with a safe reserve, a Navy ship diverts to the nearest depot it
  is allowed to use.
- Ships route around land through real straits (Malacca, Hormuz, Bab el-Mandeb, Suez and others)
  and across the antimeridian.
- Tracks ship fuel (F-76) and aviation fuel (JP-5) separately. Nuclear carriers only need JP-5.
- Summarizes each run in plain sentences, with a before/after comparison when you change a setting.
- Runs entirely in the browser. No server, no map tiles, no API keys. The built site is a folder of
  static files that works on GitHub Pages, SharePoint or an offline laptop.

## Using it

1. Pick a scenario from the list (Indo-Pacific, Middle East or both).
2. The run plays automatically. Use the speed buttons or drag the timeline. Yellow and red marks
   on the timeline are warnings and failures.
3. Click any ship for its fuel history and statistics.
4. Open **What if**, change a setting (refuel threshold, operating tempo, pumping rate...) and run
   again. The summary compares the new run against the scenario defaults.
5. **Save file** downloads the scenario with your settings so you can share it. **Open file** loads one.

## Running it locally

Requires Node.js 20 or later.

```bash
cd navy-fuel-sim
npm install
npm run dev        # http://localhost:5173
npm test           # engine, routing and scenario tests
npm run build      # static site in dist/
```

## Project layout

```
src/sim/            Simulation engine: no browser or UI code, fully unit-tested
  engine.ts         Ship state machines, fuel burn, refueling, depots
  routing.ts        Ocean routing (A* on a 0.25° land/water grid)
  types.ts          Scenario file format
  shipClasses.ts    Notional ship class figures
  metrics.ts        Run summary and plain-language headlines
  recorder.ts       Runs a scenario and records hourly snapshots for playback
  worker.ts         Runs the simulation off the main thread
src/ui/             React interface and MapLibre chart
src/data/           Coastline, routing grid and bundled scenarios
scripts/            Rebuilds the coastline and routing grid from Natural Earth
docs/MODEL.md       How the model works, in plain English (for validation)
docs/PLAN.md        Product plan and roadmap
```

## Data handling

- Real fuel capacities, pump rates, CLF stations and depot agreements may be CUI or classified.
  Keep them out of this repository and out of any public deployment.
- The tool is designed so real data arrives as a scenario file opened on the target network.
  Ship class figures live in `src/sim/shipClasses.ts`. A later phase will move them into the
  scenario file so nothing sensitive is ever compiled into the app.
- The app makes no outside network requests once loaded, so an offline build is possible.

## Maintaining it

- Start with `docs/MODEL.md`. Every rule in the engine is described there. Change the doc and the
  code together.
- `npm test` must pass before anything is deployed. The tests include hand calculations that an
  analyst can check on paper.
- Library versions are pinned exactly in `package.json`. Upgrade deliberately, one at a time.
- Coastline: Natural Earth (public domain). Run `npm run build:data` to regenerate the routing
  grid. Narrow straits and canals are forced open in `scripts/build-landmask.mjs`.
