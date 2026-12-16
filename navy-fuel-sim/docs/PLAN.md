# Product plan

## Purpose

Help Military Sealift Command planners, analysts and leadership understand how well Combat
Logistics Force ships can keep Navy ships fueled across one or more theaters, for decision briefs
and exercise planning, without needing operations research or coding skills.

## Questions it should answer

- **Coverage:** with this CLF laydown, does every ship stay above its required fuel level?
- **Capacity:** how many CLF ships does a zone need for a given force and operating tempo?
- **Bottlenecks:** is the limit pumping rate, queues, transit distance or depot round trips?
- **Resilience:** what happens if a depot closes, a CLF ship is lost or tempo surges?
- **Comparison:** is layout A better than layout B, and by how much?

## Decisions so far

| Topic | Decision |
|---|---|
| Users | Planners, analysts and leadership; outputs feed decision briefs and exercise planning |
| Scale | Theater and multi-theater (Indo-Pacific, Middle East, others); hundreds of ships |
| Platform | Runs entirely in the browser; static files, no server |
| Deployment | Open-internet demo first (GitHub Pages), later SharePoint or an NMCI laptop |
| CLF behavior | CLF ships wait on station; Navy ships come to them |
| No CLF reachable | Navy ships divert to the nearest depot they may use |
| Maintainer | Unknown, so: strict TypeScript, tests, plain-English model doc, pinned dependencies |
| Data | Notional and unclassified only in this repo; real data loaded from files on the target network |

## Roadmap

| Phase | Deliverable | Status |
|---|---|---|
| 1. Core engine | Ship and CLF state machines, fuel burn, depots, ocean routing, tests with hand calculations | Done |
| 2. Map and playback | Chart, playback, timeline, fleet list, event log, ship detail, plain-language summary, what-if settings with comparison | Done |
| 3. Scenario editor | Drag ships, CLF stations and depots on the map; draw zones; edit patrol routes; add ships from a class library; ship classes stored in the scenario file | Next |
| 4. Ocean environment | Currents change speed over ground; sea state stops refueling at sea; bathymetry and current layers on the chart | |
| 5. Analysis | Many runs per scenario with random weather, breakdowns and demand; results as ranges ("in 9 of 10 runs..."); side-by-side scenario comparison; export to PDF and CSV for briefs | |
| 6. Hardening | Offline package for SharePoint and NMCI, user guide, validation report signed off by SMEs | |

Later candidates: CLF ships moving to meet customers, shuttle ships restocking station ships,
munitions and stores as additional commodities, towing or rescue of ships out of fuel.

## Risks

- **Credibility:** results are ignored if not validated. Have SMEs review `MODEL.md` and the
  hand-calculation tests before results are briefed.
- **Scope creep:** keep the engine general (commodities, not just fuel) but deliver fuel first.
- **False precision:** until phase 5, every run is a single sample. Present results as indicative.
- **Data spillage:** never commit real figures. Keep the public demo notional.
