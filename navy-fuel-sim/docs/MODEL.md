# How the model works

This document describes every rule the simulation follows. It is written so a subject matter
expert can check the logic without reading code. If you change a rule in `src/sim/engine.ts`,
change it here too.

## Time and units

- The simulation advances in fixed steps (15 minutes by default). Each step every ship moves, burns
  fuel and may change what it is doing.
- Distances are nautical miles measured on the globe (great-circle). The flat map is only for display.
- Fuel is in barrels (bbl). Speeds are knots.
- Results are recorded hourly for playback.

## Ships and what they carry

**Navy ships (receivers)** have up to two tanks:
- Ship fuel (F-76) for propulsion. Nuclear ships have none.
- Aviation fuel (JP-5) for embarked aircraft (carriers and amphibs), burned at a steady rate.

**CLF ships** carry F-76 and JP-5 as cargo and transfer it underway. Their own engines burn from
the F-76 cargo, so transits to port eat into what they can deliver.

**Depots** are ports with a number of berths, a reload rate, optional limited stock, and an access
rule: all ships, CLF ships only, or Navy ships only.

## Fuel burn

Burn per hour = hotel load + (burn at reference speed − hotel load) × (speed ÷ reference speed)³

The cube law is the standard approximation for displacement hulls: doubling speed costs roughly
eight times the propulsion fuel. Each ship class gives its hotel load and one reference point.
The **operating tempo** setting multiplies every Navy ship's burn.

## What a Navy ship does

1. **On station.** It patrols its waypoints in a loop at patrol speed (a single waypoint means
   holding an area, still steaming at patrol speed).
2. When **any tank** drops below the **refuel threshold** it chooses a fuel source (below) and sets off
   at transit speed.
3. At a CLF ship it **waits** if both refueling stations are busy, then **refuels at sea**:
   approach time, pumping until full (or the CLF runs out), then breakaway time. Pumping happens
   at the CLF class's rate per fuel type, both fuels at once.
4. At a depot it waits for a berth, then refuels at the depot's rate. It stays at least the fixed
   port time (mooring, paperwork).
5. It **returns** to its next patrol waypoint and resumes patrolling.
6. If its F-76 reaches zero while under way it is **out of fuel** (dead in the water) and stays put
   for the rest of the run. Being towed or refueled where it lies is not modeled yet.

A tank counts as full within 1% of capacity, because the ship keeps burning while it fills.

## Choosing a fuel source

1. **Candidates:** CLF ships on station (and not about to leave) or on their way back to station,
   that carry at least one fuel the ship needs.
2. **Reachable** means the ship can get there and still have the **arrival reserve** in *every*
   tank, counting fuel burned waiting for the CLF to arrive. This is why a nuclear carrier will
   not cross an ocean for JP-5.
3. Among reachable CLF ships it picks the lowest score: transit hours + expected wait. The
   expected wait is ships ahead (queued, being served, or en route) ÷ stations × a typical service
   time, or the CLF's time to get back on station if that is longer.
4. If **no CLF ship is reachable**, it picks the closest reachable depot it is allowed to use.
   This is logged as a warning.
5. If **nothing is reachable** it heads for the closest option anyway. This is logged as critical,
   and the ship may run out of fuel on the way.
6. If a CLF ship leaves for port while ships are waiting for it or heading to it, those ships
   choose again.

## What a CLF ship does

1. **On station** at a fixed point in its zone, steaming slowly. It refuels up to its number of
   stations (usually two) at once, first come first served.
2. When **any cargo** drops below the **CLF reload point** it stops taking new customers, finishes
   the ones alongside, and heads to the nearest depot that accepts CLF ships.
3. It reloads to full, then **returns** to its station.

CLF ships do not move to meet customers yet (planned).

## Routing

Ships follow the shortest water-only path on a 0.25° grid (about 15 nm cells) built from the
Natural Earth 1:50m coastline. In open water the route is a straight great-circle line. Narrow
straits and canals that the grid would close are forced open: the Singapore Strait, Hormuz,
Bab el-Mandeb, Lombok, Sunda, Gibraltar, Suez and Panama. Ocean currents do not affect movement
yet (planned).

## What is random

Only Navy ships' starting fuel (65–100%) when a scenario does not set it, drawn from the scenario's
seed. The same seed always gives the same result. Weather, breakdowns and demand surges are planned,
along with multiple runs per scenario to show how much results vary.

## Measures reported

| Measure | Definition |
|---|---|
| Time on station | Share of the run a Navy ship spent in the on-station state |
| Hours away per ship per week | Hours not on station, averaged over ships, scaled to a week |
| Average wait | Hours between arriving at a CLF ship and starting to refuel |
| Diversions to port | Depot visits by Navy ships |
| Ships out of fuel | Navy ships that went dead in the water |
| Lowest fuel reached | Lowest tank level of any Navy ship, as a share of capacity |
| CLF busy while on station | Station-hours in use ÷ (stations × hours on station) |

## Known simplifications

- CLF ships hold a fixed point. Receivers come to them.
- No currents, weather or sea state limits on refueling at sea.
- A ship that runs out of fuel stays out of fuel.
- Depot stock is unlimited unless a scenario sets it.
- Refueling at sea transfers both fuels at once, at full rate, with no hose limits or pauses.
- Ship figures are notional (see `src/sim/shipClasses.ts`).
