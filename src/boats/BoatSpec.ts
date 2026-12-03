import { PhysicsConfig } from '../physics/PhysicsConfig';

/**
 * Data describing the speedboat (a 6.4 m sport bowrider with a 900 kW racing outboard pair: ~250 km/h, ~270 km/h with turbo).
 * All numbers are SI units. Model faces +Z, left side is +X, origin = hull centre (bottom of the keel is y = keelY).
 */
const MASS = 1000;
const WATER_DENSITY = 1000;
const WATERPLANE_AREA = 8.6;
/** Local y of the buoyancy sample points = the flat bottom of the hull. */
const KEEL_Y = -0.25;

/**
 * Buoyancy sample points (hull bottom). Each one stands for a share (`w`) of the waterplane area:
 * force = density * g * (area share) * (depth below the surface)  -> Archimedes' principle.
 */
const RAW_POINTS: ReadonlyArray<{ x: number; z: number; w: number }> = [
  { x: 0.95, z: -2.7, w: 1 },
  { x: -0.95, z: -2.7, w: 1 },
  { x: 0.95, z: -0.9, w: 1 },
  { x: -0.95, z: -0.9, w: 1 },
  { x: 0.9, z: 0.9, w: 1 },
  { x: -0.9, z: 0.9, w: 1 },
  { x: 0.45, z: 2.5, w: 0.6 },
  { x: -0.45, z: 2.5, w: 0.6 },
];
const W_SUM = RAW_POINTS.reduce((s, p) => s + p.w, 0);

export const BOAT = {
  nameBn: 'স্পিডবোট',
  mass: MASS,
  length: 6.4,
  beam: 2.25,
  /** Principal moments of inertia (kg m^2): x = pitch axis, y = yaw axis, z = roll axis. */
  inertia: { x: 3300, y: 3100, z: 900 },
  /** Centre of mass relative to the hull centre (the heavy outboard is at the back). */
  com: { x: 0, y: -0.12, z: -0.15 },
  keelY: KEEL_Y,
  waterDensity: WATER_DENSITY,
  waterplaneArea: WATERPLANE_AREA,
  /** Buoyancy points with their own spring stiffness (N/m) and damper (N s/m). */
  points: RAW_POINTS.map((p) => ({
    x: p.x,
    y: KEEL_Y,
    z: p.z,
    k: (WATER_DENSITY * -PhysicsConfig.gravity * WATERPLANE_AREA * p.w) / W_SUM,
    c: 790 * p.w,
  })),
  /** Deepest the hull can sink before the buoyancy stops growing (m) = freeboard of the open hull. */
  maxDraft: 0.9,
  /** Outboard: static thrust (N), effective propulsive power (W), reverse share, turbo factors. */
  thrustStatic: 14_000,
  power: 900_000,
  reverseShare: 0.22,
  /** Reverse thrust (N) when the boat is still moving forward fast and S is held: a proper brake. */
  brakeThrust: 5500,
  boostThrust: 1.2,
  boostPower: 1.25,
  /** Propeller position (hull local) and the lowest point of the propeller. */
  stern: { x: 0, y: -0.2, z: -3.0 },
  propY: -0.55,
  /** Steering: how far the outboard can swing (rad) at standstill and at speed. */
  rudderLow: 0.55,
  rudderHigh: 0.34,
  /** Speed (m/s) at which the steering has shrunk to `rudderHigh`, and how fast the outboard swings (rad/s) at standstill / at that speed. */
  rudderSpeed: 70,
  rudderRate: { low: 2.6, high: 1.5 },
  /** Throttle lever response (per second): up / down. */
  leverUp: 2.6,
  leverDown: 3.2,
  /** Roll / pitch damping torque (N m s/rad): the hull settles after a wave or a turn instead of rocking. */
  /** Steering assist: the turn radius (m) is `radius.base + radius.v2 * v^2`; the boat is helped to the yaw rate this gives (torque gain N m s/rad). */
  steerRadius: { base: 16, v2: 0.11 },
  steerGain: 40000,
  rollDamp: 3800,
  pitchDamp: 5200,
  /** Hull resistance (water): quadratic kg/m and linear N s/m, forward and sideways. */
  dragFwd: { quad: 2.3, lin: 45 },
  dragSide: { quad: 500, lin: 700 },
  /** 250 km/h: downforce (N per (m/s)^2) acting this far ahead of the centre of mass (m), and how much the pitch / roll dampers stiffen at 60 m/s. */
  downforce: 1.1,
  downforceZ: 0.5,
  fastDamp: 1.6,
  /** How far AFT of the centre of mass the keel's side force acts (m): bigger = the bow follows the travel direction more firmly. */
  keelAft: 0.4,
  /** Drag multiplier when the hull moves backwards (transom first). */
  reverseDrag: 4,
  /** Yaw damping torque: linear (N m s/rad) and quadratic. */
  yawDamp: { lin: 1800, quad: 900 },
  /** Hull when the anchor brake (Space) is on: drag multiplier. */
  anchorDrag: 9,
  seat: { x: -0.42, y: 0.44, z: -0.2, scale: 0.9 },
  look: { hull: 0xf5f7f9, bottom: 0x0f2c55, accent: 0xe8452c, deck: 0xa88a5e, glass: 0x2a5a78, liner: 0xdde2e6, seat: 0x2b3036, chrome: 0xe3e9ee },
} as const;
