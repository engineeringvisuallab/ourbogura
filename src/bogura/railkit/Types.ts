import type * as THREE from 'three';

export type ProtoCategory = 'bridge' | 'interchange' | 'flyover' | 'expressway' | 'railway' | 'metro' | 'train';

/** One design in the prototype catalogue. */
export interface ProtoDef {
  /** Stable id, e.g. "bridge-14-padma". Use it to place the design later. */
  id: string;
  category: ProtoCategory;
  /** English name. */
  name: string;
  /** Bangla / Banglish name shown in the gallery. */
  bn: string;
  /** Material family for filters. */
  material: 'concrete' | 'steel' | 'mixed';
  /** One-line description. */
  about: string;
  /** Default / min / max length (m). For interchanges this is the main-road length through the junction. */
  defaultLength: number;
  minLength: number;
  maxLength: number;
  /**
   * Build the design. Local frame: the main axis runs along +x from x = 0 to x = length, centred on z = 0, ground / water = y 0.
   * Returns a group of merged meshes (one per material). Shared materials: dispose only the geometries.
   */
  build(length: number): THREE.Group;
}

/** Extra numbers a builder writes into group.userData so the game can join roads to it later. */
export interface ProtoInfo {
  id: string;
  length: number;
  /** Road surface height at both ends of the main axis (m). */
  deckY: number;
  /** Deck width (m). */
  width: number;
}
