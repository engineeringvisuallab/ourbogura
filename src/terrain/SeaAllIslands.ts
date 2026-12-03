import type { IslandDef } from './SeaIslands';

/**
 * SEA ALL ISLANDS (HANDOFF_SEA_ALL_BN.md, step S5-3): islands of the NEW sea (x -10000..10000, z -10000..20000, outside the old square + old south sea).
 * Same IslandDef shape as the south sea islands (SeaIslands.ts), but written in FINAL coordinates (no layout scaling) and numbered on from there: Island 14 ... 25.
 * Every island keeps its whole influence (shore + shelf + wobble) at least 750 m away from the old core (old square + old south sea; the 700 m blend zone stays untouched)
 * and away from every other island: scripts/sea-all-islands-test.ts checks that.
 *
 *   Island 14  BIG hilly island, 12 km2 (north)        Island 22  mangrove island with creeks (south-west corner)
 *   Island 15  barrier island chain + lagoon (NE)      Island 23  sand spit (south)
 *   Island 16  rock stack, five sea stacks (east)      Island 24  sand chars (south)
 *   Island 17  ROCK MOUNTAIN, sheer cliffs (east)      Island 25  small hilly island (north-west)
 *   Island 18  CITY island, flat (south-east)          Island 26  CITY island, flat (east)
 *   Island 19  barrier island chain + lagoon (west)    Island 27  ROCK MOUNTAIN, sheer cliffs (west)
 *   Island 20  CITY island, flat, with a lake (west)   Island 28  ROCK MOUNTAIN, highest, sheer cliffs (south-west)
 *   Island 21  HIGH hilly island (south)               Island 29  ROCK MOUNTAIN, sheer cliffs (south-east corner)
 * Step S6-1 (island upgrade): no island is under water any more (the old reef ring of Island 17 is gone), Islands 14 / 18 / 20 / 26 are big enough for a city,
 * Islands 17 / 27 / 28 / 29 are real rock mountains with sheer cliffs (kind 'cliff'). Bridges to the city come in a later step.
 */
export const SEA_ALL_ISLAND_DEFS: ReadonlyArray<IslandDef> = [
  {
    // Island 14: the BIG island of the north (about 12 km2): a long ridge of green hills, bays and headlands, a bit higher than before
    id: 'island14', nameBn: 'দ্বীপ ১৪', nameEn: 'Island 14', kind: 'hilly',
    paths: [[[-4300, -7800, 620], [-3300, -7650, 930], [-2100, -7850, 1000], [-900, -7600, 860], [0, -7850, 470]]],
    wobble: 240, peak: 140, beachW: 110, beachH: 1.3, coreW: 650, shelf: 700,
  },
  {
    // Island 15: barrier island chain (north-east): five thin sand bars with wide inlets (about 400-650 m) between them, a shallow lagoon behind
    id: 'island15', nameBn: 'দ্বীপ ১৫', nameEn: 'Island 15', kind: 'dune',
    paths: [
      [[2300, -7700, 110], [3100, -7900, 140]],
      [[4000, -8100, 120], [4800, -8250, 160]],
      [[5700, -8290, 110], [6400, -8220, 150]],
      [[7300, -8050, 90], [7800, -7800, 130]],
      [[8350, -7600, 80], [8700, -7300, 110]],
    ],
    wobble: 55, peak: 6, beachW: 70, beachH: 1.0, coreW: 110, shelf: 520,
    shallows: [[3300, -7300, 900, -1.2], [5700, -7300, 1000, -1.5], [7700, -6900, 800, -1.2]],
  },
  {
    // Island 16: rock stack: five steep sea stacks with cliffs standing in the open sea
    id: 'island16', nameBn: 'দ্বীপ ১৬', nameEn: 'Island 16', kind: 'rock',
    paths: [[[8200, 2500, 90]], [[8420, 2780, 65]], [[8040, 2980, 110]], [[8480, 3240, 55]], [[8260, 2260, 48]]],
    wobble: 25, peak: 42, beachW: 12, beachH: 1.4, coreW: 55, shelf: 260,
  },
  {
    // Island 17: ROCK MOUNTAIN (was a reef ring under water): a long limestone ridge with sheer cliffs, 260 m high, gently rolling top (S6-2b: 6 km2)
    id: 'island17', nameBn: 'দ্বীপ ১৭', nameEn: 'Island 17', kind: 'cliff',
    paths: [[[7180, 5000, 672], [7660, 6280, 832], [8060, 7720, 752]]],
    wobble: 89, peak: 260, beachW: 10, beachH: 0.5, coreW: 672, shelf: 220, wallW: 28,
  },
  {
    // Island 18: CITY ISLAND (south-east, about 8 km2): flat green ground (peak 11 m) with a creek, room for a whole city
    id: 'island18', nameBn: 'দ্বীপ ১৮', nameEn: 'Island 18', kind: 'flat',
    paths: [[[7400, 11100, 800], [7800, 12300, 1100], [7900, 13600, 950]]],
    wobble: 120, peak: 11, beachW: 80, beachH: 1.2, coreW: 520, shelf: 520,
    creeks: [[[7600, 11800], [8000, 12300], [8000, 12900]]], creekW: 45,
  },
  {
    // Island 19: barrier island chain (west): five sand bars along a north-south line, lagoon on the east side
    id: 'island19', nameBn: 'দ্বীপ ১৯', nameEn: 'Island 19', kind: 'dune',
    paths: [
      [[-8700, 5300, 110], [-8780, 6200, 140]],
      [[-8900, 7100, 120], [-8950, 7900, 160]],
      [[-9000, 8800, 110], [-8950, 9600, 150]],
      [[-8900, 10400, 90], [-8700, 11000, 130]],
      [[-8550, 11700, 80], [-8350, 12400, 110]],
    ],
    wobble: 55, peak: 6, beachW: 70, beachH: 1.0, coreW: 110, shelf: 520,
    shallows: [[-7950, 6100, 900, -1.2], [-7950, 8800, 1000, -1.5], [-7650, 11600, 800, -1.2]],
  },
  {
    // Island 20: CITY ISLAND (west, about 12 km2): a long flat island (peak 10 m) with a lake in the middle
    id: 'island20', nameBn: 'দ্বীপ ২০', nameEn: 'Island 20', kind: 'flat',
    paths: [[[-7800, -700, 1000], [-7700, 700, 1200], [-7650, 2000, 1150], [-7800, 3000, 850]]],
    wobble: 130, peak: 10, beachW: 80, beachH: 1.2, coreW: 520, shelf: 520,
    lakes: [[-7700, 1300, 200, -1.6]],
  },
  {
    // Island 21: the HIGH island of the south: steep green hills (peak 230 m), bays and a long beach
    id: 'island21', nameBn: 'দ্বীপ ২১', nameEn: 'Island 21', kind: 'hilly',
    paths: [[[1800, 17700, 520], [2900, 17500, 800], [4100, 17800, 850], [5300, 17600, 640], [6200, 17900, 350]]],
    wobble: 240, peak: 230, beachW: 110, beachH: 1.3, coreW: 600, shelf: 700,
  },
  {
    // Island 22: a low island of mangrove forest with creeks and a mud flat (south-west corner; S6-2b: moved 450 m south to make room for Island 28)
    id: 'island22', nameBn: 'দ্বীপ ২২', nameEn: 'Island 22', kind: 'mangrove',
    paths: [[[-7400, 17850, 600], [-6600, 18150, 700]]],
    wobble: 170, peak: 4.5, beachW: 70, beachH: 0.9, coreW: 330, shelf: 560,
    creeks: [[[-7700, 17650], [-7200, 17950], [-6900, 18250]], [[-6100, 17850], [-6500, 18150]]], creekW: 40,
    shallows: [[-6900, 18950, 450, -0.5]],
  },
  {
    // Island 23: a low spit of sand and scrub (south)
    id: 'island23', nameBn: 'দ্বীপ ২৩', nameEn: 'Island 23', kind: 'dune',
    paths: [[[-3900, 17300, 160], [-3500, 17750, 200], [-3000, 18350, 130]]],
    wobble: 50, peak: 4.5, beachW: 55, beachH: 1.0, coreW: 130, shelf: 400,
  },
  {
    // Island 24: sand chars (sand banks) in the open sea
    id: 'island24', nameBn: 'দ্বীপ ২৪', nameEn: 'Island 24', kind: 'dune',
    paths: [[[-1700, 18600, 120]], [[-1500, 18800, 85]], [[500, 18900, 130], [620, 19050, 80]], [[-800, 16700, 110]]],
    wobble: 40, peak: 2.6, beachW: 40, beachH: 0.9, coreW: 90, shelf: 360,
  },
  {
    // Island 25: a hilly island (north-west; S6-2b: about 5 km2)
    id: 'island25', nameBn: 'দ্বীপ ২৫', nameEn: 'Island 25', kind: 'hilly',
    paths: [[[-8520, -8197, 546], [-7778, -7833, 764], [-6912, -8379, 601]]],
    wobble: 175, peak: 80, beachW: 90, beachH: 1.2, coreW: 692, shelf: 560,
  },
  {
    // Island 26: CITY ISLAND (east, about 9 km2): long flat island (peak 11 m) with a creek, between the rock stacks (south) and the barrier chain (north)
    id: 'island26', nameBn: 'দ্বীপ ২৬', nameEn: 'Island 26', kind: 'flat',
    paths: [[[7500, -3950, 850], [7800, -2450, 1050], [7700, -950, 1000], [7600, 350, 800]]],
    wobble: 120, peak: 11, beachW: 80, beachH: 1.2, coreW: 520, shelf: 480,
    creeks: [[[7600, -3200], [7900, -2500], [7850, -1700]]], creekW: 45,
  },
  {
    // Island 27: ROCK MOUNTAIN (north-west of the west city island): limestone cliffs 190 m high, gently rolling top (S6-2b: 5 km2)
    id: 'island27', nameBn: 'দ্বীপ ২৭', nameEn: 'Island 27', kind: 'cliff',
    paths: [[[-7940, -5000, 741], [-7160, -3440, 897]]],
    wobble: 84, peak: 190, beachW: 10, beachH: 0.5, coreW: 702, shelf: 220, wallW: 26,
  },
  {
    // Island 28: the HIGHEST ROCK MOUNTAIN (south-west): 320 m, sheer cliffs all round, long east-west ridge with a gently rolling top (S6-2b: 6 km2)
    id: 'island28', nameBn: 'দ্বীপ ২৮', nameEn: 'Island 28', kind: 'cliff',
    paths: [[[-8150, 14950, 1110], [-7250, 14750, 1110]]],
    wobble: 110, peak: 320, beachW: 10, beachH: 0.5, coreW: 1050, shelf: 220, wallW: 30,
  },
  {
    // Island 29: ROCK MOUNTAIN (south-east corner): 150 m, a lower limestone ridge with sheer cliffs, gently rolling top (S6-2b: 4 km2)
    id: 'island29', nameBn: 'দ্বীপ ২৯', nameEn: 'Island 29', kind: 'cliff',
    paths: [[[8170, 16390, 630], [8530, 18010, 774]]],
    wobble: 80, peak: 150, beachW: 10, beachH: 0.5, coreW: 594, shelf: 220, wallW: 24,
  },
];
