// Ship class presets.
//
// NOTIONAL VALUES. These are rough figures derived from publicly available, unclassified
// sources and rounded. They are good enough to demonstrate the tool, not to plan with.
// Replace them with authoritative data on the target network; never commit real figures here.

import type { ClfClass, ReceiverClass } from './types';

export const RECEIVER_CLASSES: ReceiverClass[] = [
  {
    id: 'DDG',
    name: 'Guided-missile destroyer',
    propulsion: { capacityBbl: 11000, hotelBblPerHr: 8, refSpeedKts: 20, refBurnBblPerHr: 50 },
    maxSpeedKts: 30,
  },
  {
    id: 'CG',
    name: 'Guided-missile cruiser',
    propulsion: { capacityBbl: 13000, hotelBblPerHr: 10, refSpeedKts: 20, refBurnBblPerHr: 60 },
    maxSpeedKts: 30,
  },
  {
    id: 'LCS',
    name: 'Littoral combat ship',
    propulsion: { capacityBbl: 3500, hotelBblPerHr: 5, refSpeedKts: 20, refBurnBblPerHr: 40 },
    maxSpeedKts: 40,
  },
  {
    id: 'LHD',
    name: 'Amphibious assault ship',
    propulsion: { capacityBbl: 40000, hotelBblPerHr: 30, refSpeedKts: 20, refBurnBblPerHr: 150 },
    aviation: { capacityBbl: 7000, burnBblPerHr: 15 },
    maxSpeedKts: 22,
  },
  {
    id: 'CVN',
    name: 'Aircraft carrier (nuclear)',
    aviation: { capacityBbl: 70000, burnBblPerHr: 150 },
    maxSpeedKts: 30,
  },
];

export const CLF_CLASSES: ClfClass[] = [
  {
    id: 'T-AO',
    name: 'Fleet replenishment oiler',
    cargo: {
      F76: { capacityBbl: 110000, pumpRateBblPerHr: 2500 },
      JP5: { capacityBbl: 50000, pumpRateBblPerHr: 1500 },
    },
    stations: 2,
    hotelBblPerHr: 15,
    refSpeedKts: 15,
    refBurnBblPerHr: 70,
    maxSpeedKts: 20,
  },
  {
    id: 'T-AKE',
    name: 'Dry cargo / ammunition ship (limited fuel)',
    cargo: {
      F76: { capacityBbl: 18000, pumpRateBblPerHr: 1500 },
      JP5: { capacityBbl: 5000, pumpRateBblPerHr: 1000 },
    },
    stations: 2,
    hotelBblPerHr: 12,
    refSpeedKts: 15,
    refBurnBblPerHr: 55,
    maxSpeedKts: 20,
  },
];

export function findReceiverClass(id: string): ReceiverClass | undefined {
  return RECEIVER_CLASSES.find((c) => c.id === id);
}

export function findClfClass(id: string): ClfClass | undefined {
  return CLF_CLASSES.find((c) => c.id === id);
}
