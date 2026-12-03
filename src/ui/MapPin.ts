/** One pin on the minimap (race start / next checkpoint). */
export type MapPinKind = 'field' | 'meeting' | 'presentation' | 'hall';

/** What the minimap needs for one pin. */
export interface MapPin {
  id: string;
  x: number;
  z: number;
  kind: MapPinKind;
  /** The pin being tracked: pulsing ring, dashed line and an edge arrow with the distance. */
  active: boolean;
  done: boolean;
  /** Metres from the player to the pin (only for the active one). */
  distance?: number;
}
