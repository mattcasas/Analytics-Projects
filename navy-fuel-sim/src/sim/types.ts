// Scenario file format. A scenario is plain JSON so planners can save, email and version it.
// Units: nautical miles, knots, hours, barrels (bbl). Fractions are 0..1.

import type { LatLon } from './geo';

export type FuelType = 'F76' | 'JP5';
export const FUEL_TYPES: FuelType[] = ['F76', 'JP5'];
export const FUEL_LABEL: Record<FuelType, string> = { F76: 'Ship fuel (F-76)', JP5: 'Aviation fuel (JP-5)' };

/** A ship that consumes fuel (combatant, carrier, amphib...). */
export interface ReceiverClass {
  id: string;
  name: string;
  /** Conventional propulsion burning F-76. Omit for nuclear-powered ships. */
  propulsion?: {
    capacityBbl: number;
    /** Burn with the ship stopped (generators, hotel load). */
    hotelBblPerHr: number;
    /** Burn at `refSpeedKts`; burn scales with the cube of speed above the hotel load. */
    refSpeedKts: number;
    refBurnBblPerHr: number;
  };
  /** Embarked aircraft burning JP-5 at a steady rate while operating. */
  aviation?: {
    capacityBbl: number;
    burnBblPerHr: number;
  };
  maxSpeedKts: number;
}

/** A Combat Logistics Force ship that carries fuel as cargo and delivers it underway. */
export interface ClfClass {
  id: string;
  name: string;
  cargo: Partial<Record<FuelType, { capacityBbl: number; pumpRateBblPerHr: number }>>;
  /** Ships it can refuel at once (one per side is typical). */
  stations: number;
  /** Its own engines burn from the F-76 cargo. */
  hotelBblPerHr: number;
  refSpeedKts: number;
  refBurnBblPerHr: number;
  maxSpeedKts: number;
}

export interface Policy {
  /** A receiver leaves station to refuel when any tank falls below this fraction. */
  refuelThreshold: number;
  /** A fuel source counts as reachable only if the ship arrives with at least this fraction left. */
  reserveFraction: number;
  /** A CLF ship heads to a depot when any of its cargo falls below this fraction. */
  clfReloadThreshold: number;
  receiverPatrolKts: number;
  receiverTransitKts: number;
  clfTransitKts: number;
  /** Speed a CLF ship steams at while holding its station. */
  clfStationKts: number;
  unrepApproachHrs: number;
  unrepBreakawayHrs: number;
  /** Mooring, paperwork and line handling at a depot, on top of pumping time. */
  depotPortHrs: number;
  /** Scales every receiver's fuel burn. 1.2 = 20% higher operating tempo. */
  opTempoMultiplier: number;
  /** Scales every CLF pump rate. */
  pumpRateMultiplier: number;
}

export interface Zone {
  id: string;
  name: string;
  /** 'clf' = area where CLF ships may hold station; 'threat' = keep-out area (display only for now). */
  kind: 'clf' | 'threat';
  polygon: LatLon[];
}

export interface Depot {
  id: string;
  name: string;
  position: LatLon;
  berths: number;
  reloadRateBblPerHr: number;
  /** Starting stock per fuel type. Omit a fuel type for unlimited stock. */
  inventoryBbl?: Partial<Record<FuelType, number>>;
  /** Who may dock here. */
  access: 'all' | 'clf-only' | 'navy-only';
}

export interface ClfShip {
  id: string;
  name: string;
  classId: string;
  zoneId: string;
  station: LatLon;
  initialCargoFraction?: number;
}

export interface Receiver {
  id: string;
  name: string;
  classId: string;
  /** Waypoints patrolled in a loop. A single point means "hold this area". */
  patrol: LatLon[];
  /** Starting fuel. Omit to draw a random value (65-100%) from the scenario seed. */
  initialFuelFraction?: number;
  /** Per-ship override of the scenario policy. */
  refuelThreshold?: number;
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  /** Shown as a banner. Demo scenarios are always NOTIONAL. */
  marking: string;
  startTime: string;
  durationDays: number;
  stepMinutes: number;
  seed: number;
  policy: Policy;
  /** Center and zoom for the initial map view. */
  view: { center: LatLon; zoom: number };
  zones: Zone[];
  depots: Depot[];
  clfShips: ClfShip[];
  receivers: Receiver[];
}

export type Severity = 'info' | 'warn' | 'critical';

export interface SimEvent {
  /** Hours since scenario start. */
  t: number;
  severity: Severity;
  shipId?: string;
  text: string;
}
