/**
 * SHIPS - SH-0: data only. Every ship type of the port (real-world sizes, metres / tonnes).
 * Local ship frame (see ShipModel): bow = +Z, starboard = -X, port = +X, y = 0 at the waterline, origin = midship.
 */
export type ShipKind = 'trawler' | 'ferry' | 'cruise' | 'container' | 'bulk' | 'tanker';

/** Where the ship ties up in the sea port (see port/PortPlan BERTHS and OIL). */
export type ShipBerth = 'fishing' | 'passenger' | 'container' | 'bulk' | 'oil';

export interface ShipSpec {
  id: ShipKind;
  nameBn: string;
  nameEn: string;
  /** Length overall, beam, draft (keel below water), freeboard (deck above water) in m. */
  L: number;
  B: number;
  draft: number;
  freeboard: number;
  /** Cruising speed (knots). */
  speedKn: number;
  berth: ShipBerth;
  /** Passenger decks above the main deck (0 = cargo ship). */
  decks: number;
  /** Capacity: passengers / vehicles / TEU containers / deadweight tonnes / cubic metres of oil. */
  cap: { pax?: number; cars?: number; teu?: number; dwt?: number; oilM3?: number; fishT?: number };
  /** Hull colours: below the waterline, above it, superstructure, accent (funnel band). */
  color: { lower: number; upper: number; house: number; accent: number };
  /** The player can walk inside (SH-2 builds the interior of the types with `true`). */
  enterable: boolean;
  /** Build state of the model: 'model' = SH-1 done. */
  built: boolean;
}

export const SHIPS: Readonly<Record<ShipKind, ShipSpec>> = {
  trawler: {
    id: 'trawler', nameBn: 'মাছ ধরার ট্রলার', nameEn: 'Fishing trawler', L: 32, B: 7.5, draft: 2.8, freeboard: 2.2, speedKn: 10,
    berth: 'fishing', decks: 0, cap: { fishT: 60 }, color: { lower: 0x6b1f1a, upper: 0x1f4e79, house: 0xf1f1ee, accent: 0xd9a21b }, enterable: true, built: false,
  },
  ferry: {
    id: 'ferry', nameBn: 'যাত্রীবাহী ফেরি', nameEn: 'Passenger ferry', L: 78, B: 16, draft: 3.0, freeboard: 4.2, speedKn: 16,
    berth: 'passenger', decks: 3, cap: { pax: 600, cars: 60 }, color: { lower: 0x2b2f36, upper: 0xf4f4f0, house: 0xf4f4f0, accent: 0x1f7a4d }, enterable: true, built: true,
  },
  cruise: {
    id: 'cruise', nameBn: 'বড় যাত্রীবাহী জাহাজ (ক্রুজ)', nameEn: 'Passenger cruise ship', L: 230, B: 32, draft: 7.5, freeboard: 12, speedKn: 20,
    berth: 'passenger', decks: 8, cap: { pax: 3000 }, color: { lower: 0x7a1f1f, upper: 0xf6f6f3, house: 0xf6f6f3, accent: 0x14407a }, enterable: true, built: true,
  },
  container: {
    id: 'container', nameBn: 'কনটেইনার জাহাজ', nameEn: 'Container ship', L: 300, B: 42, draft: 12, freeboard: 9, speedKn: 22,
    berth: 'container', decks: 0, cap: { teu: 8000 }, color: { lower: 0x8a1c14, upper: 0x15294a, house: 0xf2f2ee, accent: 0xc0392b }, enterable: false, built: true,
  },
  bulk: {
    id: 'bulk', nameBn: 'বাল্ক ক্যারিয়ার (খোলা মালবাহী)', nameEn: 'Bulk carrier', L: 190, B: 32, draft: 9.5, freeboard: 7, speedKn: 14,
    berth: 'bulk', decks: 0, cap: { dwt: 50000 }, color: { lower: 0x1d4d2b, upper: 0x1b1b1b, house: 0xf2f2ee, accent: 0xc0392b }, enterable: true, built: false,
  },
  tanker: {
    id: 'tanker', nameBn: 'তেলবাহী ট্যাংকার', nameEn: 'Product tanker', L: 170, B: 30, draft: 10.5, freeboard: 7.5, speedKn: 14,
    berth: 'oil', decks: 0, cap: { dwt: 40000, oilM3: 45000 }, color: { lower: 0x8a1c14, upper: 0x1b1b1b, house: 0xf2f2ee, accent: 0xc0392b }, enterable: true, built: false,
  },
};

export const SHIP_KINDS: readonly ShipKind[] = ['trawler', 'ferry', 'cruise', 'container', 'bulk', 'tanker'];
