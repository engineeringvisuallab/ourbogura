import { ZQ_CONT } from '../port/PortPlan';
import { buildShipPath } from './ShipPath';
import type { ShipRoute } from './ShipTraffic';
import { SHIPS, type ShipSpec } from './ShipSpec';
import type { Gangway } from './ShipPhysics';
import type { ShipLike } from './ShipTypes';

/** Gap between the quay face and the ship's side (fenders) in m. */
const FENDER = 1.6;

/** The sailing line in the basin (m): the ferry's 7+ m deep line, and the dredged channel for the big ships (see PortPlan CHANNEL). */
const FERRY_LINE_Z = 3100;
const BIG_LINE_Z = 3110;

/**
 * Passenger ferry at the east end of the container quay (x 2050..2190 is free of the container ship).
 * Comes in from the open sea (south), passes between the end of the breakwater and the oil jetty, swings west along z = 3100 to a stop in front of its berth,
 * then moves sideways (thrusters + tugs) onto the quay (starboard side to the quay, so the starboard gangway door lands on the quay); leaves the other way (turns round in the basin).
 */
export function ferryRoute(): ShipRoute {
  const spec = SHIPS.ferry;
  const stopX = 2128;
  const entryX = 2260; // between the end of the breakwater mound (x ~2190) and the oil jetty head (x 2305)
  const quayZ = ZQ_CONT + FENDER + (spec.B / 2) * 1.04; // centre line of the ship at the quay
  const inPath = buildShipPath([[entryX, 3900], [entryX, FERRY_LINE_Z], [stopX, FERRY_LINE_Z]], 70);
  const outPath = buildShipPath([[stopX, FERRY_LINE_Z], [entryX, FERRY_LINE_Z], [entryX, 3900]], 70);
  return {
    inPath, outPath,
    side: { x0: stopX, z0: FERRY_LINE_Z, x1: stopX, z1: quayZ },
    dwell: 240, away: 120,
    vSea: spec.speedKn * 0.514, vHarbour: 3.0, harbourDist: 700, vSide: 1.0,
    aAcc: 0.12, aDec: 0.1, pivotRate: 0.06,
  };
}

/** The gangway of the ferry: from the starboard door sill over the hull side and the fender gap onto the quay (+0.4 m). */
export function ferryGangway(model: ShipLike, route: ShipRoute): Gangway {
  const door = model.doors.find((x) => x.side === 'starboard')!;
  return { fromX: door.x + 0.15, toX: -(route.side.z1 - ZQ_CONT) - 0.4, y0: door.y + 0.03, y1: 5.04, z: door.z, width: 2.2 };
}

/**
 * Container ship (300 m) on the container quay, x 1740..2040 (where the old static ship lay), stern to the east (it arrives heading west, starboard side to the quay).
 * It cannot turn round in the basin (232 m between quay and breakwater is less than its length), so it goes in forward, and leaves STERN FIRST back along the
 * channel to the open sea, turns round there and sails out.
 */
export function containerRoute(): ShipRoute {
  const spec: ShipSpec = SHIPS.container;
  const stopX = 1890; // ship centre: the hull spans x 1740..2040
  const entryX = 2240; // the middle of the gap between the end of the breakwater (x ~2190) and the tanker berth (x >= 2290)
  const quayZ = ZQ_CONT + FENDER + (spec.B / 2) * 1.04;
  const inPath = buildShipPath([[entryX, 3900], [entryX, BIG_LINE_Z], [stopX, BIG_LINE_Z]], 170);
  const outPath = buildShipPath([[entryX, 3900], [entryX, 4500]], 100);
  return {
    inPath, outPath,
    side: { x0: stopX, z0: BIG_LINE_Z, x1: stopX, z1: quayZ },
    dwell: 900, away: 600,
    vSea: spec.speedKn * 0.514, vHarbour: 3.0, harbourDist: 900, vSide: 0.8,
    aAcc: 0.05, aDec: 0.05, pivotRate: 0.03,
    astern: { v: 2.0 },
  };
}
