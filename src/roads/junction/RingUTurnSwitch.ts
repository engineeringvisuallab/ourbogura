// RING U-TURN (Step 5 / 6): ONE switch for the ring U-turn units (Config flag or URL ?ringuturn=1, same rule as J300Switch). No three.js, safe for headless scripts (no location there = Config flag only).
import { Config } from '../../core/Config';
import { RU_NOSE } from './RingUTurnGeometry';

export function ringUTurnOn(): boolean {
  if (Config.roads.ringUTurn.enabled) return true;
  try { return typeof location !== 'undefined' && new URLSearchParams(location.search).get('ringuturn') === '1'; } catch { return false; }
}

/**
 * STEP S9: is the ring median at arc length `s` of road `roadName` inside the sight zone of a ring U-turn unit? Median trees and hedges (Roadside.ts) must not stand there:
 * the median openings would have a trunk or a hedge in the car path. Zone = from the unit middle to the nose tip (RU_NOSE) plus `sight` m. Always false while the switch is OFF (the ring keeps its old planting).
 */
export function ringUTurnMedianBlocked(roadName: string, s: number, sight: number): boolean {
  if (roadName !== 'M8' || !ringUTurnOn()) return false;
  for (const S0 of Config.roads.ringUTurn.stations) if (Math.abs(s - S0) <= RU_NOSE + sight) return true;
  return false;
}
