import * as THREE from 'three';
import { PersonModel, randomAppearance, type Appearance, type PersonMode } from './PersonModel';
import type { Vehicle } from '../vehicles/Vehicle';
import type { WeaponId } from '../combat/Weapons';
import { Config } from '../core/Config';
import type { StationAccess } from '../rail/StationAccess';

/** civilian = normal person, thug = armed civilian who wants to kill the player, police = comes when the player is wanted. */
export type PersonRole = 'civilian' | 'thug' | 'police' | 'soldier';

/** What a person is doing right now. */
export type PersonTask =
  | 'sidewalk' // walking along the edge of a road
  | 'wander' // walking to random spots in the open
  | 'station' // walking to a railway station: to the foot of the stair, up, along the platform, waiting for a train (or the way back down)
  | 'idle' // standing for a while
  | 'work' // farm work in a crop field (the pose + the movement come from FarmCrew through PeopleManager.workHook)
  | 'flee' // running away (a vehicle came too close / was thrown out of a car / gunfire)
  | 'attack' // armed: walks towards the player and shoots
  | 'engage' // POLICE / ARMY: goes after an armed criminal (`foe`) and shoots at him
  | 'retake' // the owner of a car the player took by force: runs after it, tugs at the door, shoots when the player drives off (harmless), climbs back in when it is empty
  | 'guard' // ARMY / POLICE: standing at a post, facing `post.heading`
  | 'patrol' // ARMY / POLICE: walking round the points of `post.route` with short stops
  | 'dead' // lying on the ground
  | 'driving'; // sitting in a vehicle (the vehicle owns the body)

let NEXT_ID = 1;

/**
 * A person. Position is kept in WORLD coordinates (doubles), so the floating origin never matters here;
 * the model is placed relative to the current origin each frame by PeopleManager.
 * There is no physics body: people are snapped to the terrain/road surface and cars brake for them.
 */
export class Person {
  readonly id = NEXT_ID++;
  readonly model: PersonModel;
  readonly world = new THREE.Vector3();
  heading = 0;
  speed = 0;
  mode: PersonMode = 'idle';
  task: PersonTask = 'idle';
  /** POLICE / ARMY: the armed criminal this one is fighting (task 'engage'). */
  foe: Person | null = null;
  /** A farm worker (or tractor driver): not counted as a passer-by, so the street crowd stays as big. */
  worker = false;
  /** The vehicle this person is driving (null while on foot). */
  vehicle: Vehicle | null = null;
  /** Seconds left in the current task (idle / flee). */
  timer = 0;
  /** RAIN: 0..1, fixed per person. Below 0.8 he carries an umbrella and opens it when the rain is strong enough for HIS taste. */
  readonly umbrellaRoll = Math.random();

  // sidewalk state
  roadId = -1;
  s = 0;
  dir: 1 | -1 = 1;
  /** +1 = left edge of the road, -1 = right edge (relative to point order). */
  side: 1 | -1 = 1;
  // station state (task 'station'): the stair this person uses, where in the trip they are, the step they are on
  access: StationAccess | null = null;
  stPhase: 'toFoot' | 'climb' | 'platform' | 'wait' | 'toTop' | 'down' = 'toFoot';
  stIdx = 0;
  /** Y of the bridge / elevated road deck this person stands on (he stepped out of a car there), or null = on the natural ground. */
  deckY: number | null = null;
  // wander state
  goalX = 0;
  goalZ = 0;
  // --- guns ---
  role: PersonRole = 'civilian';
  /** A guard post (heading) or a patrol route (world x, z pairs) for soldiers and police on duty. */
  post: { heading: number; route: number[]; i: number; wait: number } | null = null;
  health: number = Config.combat.personHealth;
  weapon: WeaponId | null = null;
  /** Seconds until the next shot / until the next line-of-sight check. */
  fireT = 0;
  losT = 0;
  hasLos = false;
  burstLeft = 0;
  strafe: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
  strafeT = 0;
  deadT = 0;
  /** Police only: seconds since nobody was wanted any more. */
  idleT = 0;
  /** Task 'retake': the car that was taken from this person, seconds spent on it, seconds until the next tug at the door. */
  stolen: Vehicle | null = null;
  retakeT = 0;
  tryT = 0;
  /** Far away from the camera the animation runs only every 3rd frame: time collected since the last update, frame counter. */
  animAcc = 0;
  animTick = Math.floor(Math.random() * 3);
  /** Walking speed of this person (m/s). */
  readonly pace = 1.1 + Math.random() * 0.5;

  constructor(look: Appearance = randomAppearance(Math.random)) {
    this.model = new PersonModel(look);
  }

  get dead(): boolean {
    return this.task === 'dead';
  }

  get onFoot(): boolean {
    return this.vehicle === null;
  }
}
