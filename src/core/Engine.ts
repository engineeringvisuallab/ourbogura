import { CentralParkLayer } from '../park/CentralParkLayer';
import { AreaLayer } from '../bogura/areas/AreaLayer';
import { LandLayer } from '../bogura/land/LandLayer';
import { ensureRoadLift } from '../bogura/RoadLift';
import { OsmRoadLayer } from '../bogura/OsmRoadLayer';
import { CoordHud } from '../ui/CoordHud';
import { RailTrackLayer } from '../bogura/RailTrackLayer';
import { evcPlaceOf } from '../bogura/EvcPlaces';
import { BoguraTrains } from '../bogura/BoguraTrains';
import { BoguraTrainRider } from '../bogura/BoguraTrainRider';
import { AnimalCallDriver } from '../audio/AnimalSounds';
import { AmbientNature } from '../audio/AmbientNature';
import { townBuiltAt } from '../bogura/town/TownBlock';
import * as THREE from 'three';
import { bootMark } from './BootTimer';
import { Q, DynamicResolution, SlowDeviceWatch, currentChoice } from './Quality';
import { ShadowManager, SHADOW_NAMES_BN } from './ShadowQuality';
import { CameraController } from '../camera/CameraController';
import { OrbitCamera } from '../camera/OrbitCamera';
import { DriverCamera } from '../camera/DriverCamera';
import { FirstPersonCamera } from '../camera/FirstPersonCamera';
import { TRAIN_VIEW_NAMES, TrainCamera } from '../camera/TrainCamera';
import { TunnelProbe } from '../trains/TunnelProbe';
import { setTrainViewer } from '../trains/TrainView';
import { StationSignLayer } from '../rail/StationSignLayer';
import { Player } from '../characters';
import { HELI, HelicopterManager } from '../aircraft';
import { BOAT, BoatManager, findWaterSpot } from '../boats';
import { ShipManager } from '../ships';
import { LakeTree } from '../vegetation/LakeTree';
import { PolicePursuitManager } from '../people/PolicePursuitManager';
import { HelicopterBombs } from '../combat/HelicopterBombs';
import { Explosions } from '../combat/Explosions';
import type { CrashFx } from '../combat/AircraftWreck';
import { TankCannon } from '../combat/TankCannon';
import { TreeDestruction } from '../vegetation/TreeDestruction';
import { setTreeShadows, updateTreeLod } from '../vegetation/TreeChunkBuilder';
import { DetailCull } from './DetailCull';
import { BusStops } from '../traffic/BusStops';
import { BirdManager } from '../birds';
import { AnimalManager } from '../animals';
import { HelicopterHUD } from '../ui/HelicopterHUD';
import { BoatHUD } from '../ui/BoatHUD';
import { OxygenHUD } from '../ui/OxygenHUD';
import { WaterFX } from '../water';
import { WeatherSystem } from '../weather';
import { CombatSystem } from '../combat';
import { CityPlan, ZONE_COLOR } from '../city/CityPlan';
import { getWorldZoneAt, worldZoneHitColor } from '../city/WorldZones';
import { RailDebug, RailPhysics, type RailNetwork } from '../rail';
import { PortPhysics } from '../port';
import { AirportManager } from '../airport';
import { AirplaneManager, PlaneRider, PlayerJet } from '../airplane';
import { ArmyManager } from '../army';
import { FarmManager } from '../farm/FarmManager';
import { SignalLayer, StationBoard, TrainAnnouncer, TrainContacts, TrainLayer, TrainManager, TrainPhysics, TrainRider, formatBoard, playerObb, vehicleObb, type TrainEntity } from '../trains';
import { RidePrompt } from '../ui/RidePrompt';
import { bn } from '../i18n';
import { MALL_DOORS, mallToWorld } from '../mall/MallSite';
import { ParkingLots } from '../parking/ParkingLots';
import { FLEET_PARK, MAIN_STATION_LOT, lotToWorld } from '../parking/ParkingSite';
import { roadStationSites } from '../parking/ActiveStationSites'; // J9-d
import { StationStructures } from '../parking/StationStructures';
import { MallManager, loadCatalog, type Catalog } from '../mall';
import { LibraryManager } from '../library';
import { BuildingManager, FillBuildings, PlacedBuildings, PlotYards, setBuildingTextureQuality } from '../buildings';
import { emergencySpots } from '../buildings/EmergencyParking';
import { addPoliceLivery } from '../vehicles/PoliceLivery';
import { BuildingPhysics } from '../buildings/BuildingPhysics';
import { BuildingInteract } from '../buildings/BuildingInteract';
import { Minimap, type MapMarker, type MapState } from '../ui/Minimap';
import { VehicleMenu } from '../ui/VehicleMenu';
import { GotoPanel } from '../ui/GotoPanel';
import { VehicleHUD } from '../ui/VehicleHUD';
import { type Vehicle, VehicleManager, NightLamps, CabinState, SEDAN, JEEP, HYPERCAR, EVHYPAR, RICKSHAW, AUTO, BUS, SPECS } from '../vehicles';
import { VehicleModel } from '../vehicles/VehicleModel';
import { PeopleManager, PersonModel, ENGINEER_LOOK } from '../people';
import { J1SignalMasts, RoadGraph, TrafficLightLayer, TrafficManager, TrafficSignals } from '../traffic';
import { Economy } from '../economy/Economy';
import { Jobs } from '../economy/Jobs';
import { Extras } from '../economy/Extras';
import { GoldConfig } from '../economy/Gold';
import { InputManager } from '../input/InputManager';
import { VoiceManager } from '../audio/VoiceManager';
import { Fishing } from '../hunting/Fishing';
import { ArmyGarrison } from '../army/ArmyGarrison';
import { StreetVoices } from '../audio/StreetVoices';
import { EmergencyServices } from '../emergency/EmergencyServices';
import { ShipPilot } from '../ships/ShipPilot';
import { Environment, LighthouseLight, StreetLights } from '../environment';
import { RingStructureLayer } from '../roads/ring/RingStructureLayer';
import { RoadCentreLayer } from '../roads/debug/RoadCentreLayer';
import { BoguraRoadLabels } from '../bogura/roads/BoguraRoadLabels';
import { boguraRoadNet } from '../bogura/roads/BoguraRoadNet';
import { PlotLayer } from '../roads/debug/PlotLayer';
import { StackInterchangeLayer } from '../interchange/m8/StackInterchangeLayer';
import { HkInterchangeLayer } from '../roads/ring/HkInterchangeLayer';
import { HkGardenLayer } from '../roads/ring/HkGardenLayer';
import { GroundJ1Layer } from '../roads/junction/GroundJ1Layer';
import { AutoPadLayer } from '../roads/junction/AutoPadLayer';
import { RteLayer } from '../roads/junction/RteLayer';
import { J300Layer } from '../roads/junction/J300Layer';
import { RingUTurnLayer } from '../roads/junction/RingUTurnLayer';
import { RingStructurePhysics } from '../roads/ring/RingStructurePhysics';
import { SignPhysics } from '../signs/SignPhysics';
import { RoadSignLayer } from '../signs/RoadSignLayer';
import { Toast } from '../ui/Toast';
import { SuprimHUD } from '../ui/SuprimHUD';
import { SettingsMenu } from '../ui/SettingsMenu';
import { ExportPanel } from '../export/ExportPanel';
import { Photo360 } from '../ui/Photo360';
import { VideoRecorder } from '../record/VideoRecorder';
import { HudSettings } from '../ui/HudSettings';
import type { TimeMode } from '../environment/DayNight';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { DebugPanel } from '../ui/DebugPanel';
import { PerfOverlay } from '../ui/PerfOverlay';
import { ContextGuard } from './ContextGuard';
import { bindVisibility } from './Lifecycle';
import { HUD } from '../ui/HUD';
import { Subtitles } from '../ui/Subtitles';
import { RaceSystem, type RaceCourse } from '../race';
import { WorldManager } from '../world/WorldManager';
import { Config } from './Config';
import { PLAY_BOX, insidePlayable } from '../world/WorldGrid';
import { EventBus, type Bus, type EngineEvents } from './EventBus';
import { GameLoop } from './GameLoop';
import { Time } from './Time';


/** Minimap marker size per vehicle kind. */
function mapSize(kind: string): { len?: number; wide?: number } {
  switch (kind) {
    case 'evbike': return { len: 0.6, wide: 0.45 };
    case 'rickshaw': return { len: 0.75, wide: 0.6 };
    case 'auto': return { len: 0.8, wide: 0.8 };
    case 'bus': return { len: 1.8, wide: 1.1 };
    case 'tank': return { len: 1.4, wide: 1.4 };
    case 'tractor': return { len: 1.2, wide: 1.0 };
    case 'combine': return { len: 1.7, wide: 1.3 };
    case 'pickup': return { len: 1.3, wide: 0.9 };
    case 'truck': return { len: 1.9, wide: 1.1 };
    case 'tanker': return { len: 1.5, wide: 1.0 };
    default: return {};
  }
}

/**
 * Engine bootstrap: creates every system and wires them together.
 * Systems talk through the EventBus; the Engine only decides the update ORDER.
 */
/** The same vehicle can be called from the N menu only once per minute. */
const SUMMON_COOLDOWN_MS = 60_000;
/** Where the player's parked start fleet stands (user, 2026-11-21: X -308 Z -67) and the yaw of its nose: towards the J1-S 8-lane road. */
// OUR BOGURA: the parked start fleet stands near the start point (Config.bogura.fleet)
const FLEET_POS = Config.bogura.enabled ? { x: Config.bogura.fleet.X, z: -Config.bogura.fleet.Y, yaw: Math.PI - (Config.bogura.fleet.headingDeg * Math.PI) / 180 } : FLEET_PARK;
const FLEET_YAW = FLEET_POS.yaw;

/** What Engine.prepare() has started (see there). */
export interface EnginePrep {
  bus: EventBus<EngineEvents>;
  ready: Promise<[PhysicsWorld, unknown, unknown, Catalog]>;
}

export class Engine {
  readonly time = new Time();
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly input: InputManager;
  readonly cameraController: CameraController;
  readonly world: WorldManager;
  readonly player: Player;
  readonly vehicles: VehicleManager;
  readonly helis: HelicopterManager;
  /** Speedboats floating on the sea, lakes and rivers (F to get in). */
  readonly boats: BoatManager;
  /** The port's ships (SH-3/4): the passenger ferry and the container ship sail in, berth at the container quay, sail out. */
  private ships!: ShipManager;
  /** The one lone autumn tree standing in the shallow sea on the south-west side (Wanaka-style). */
  readonly lakeTree: LakeTree;
  /** Police vehicles pursue the player when the wanted level rises. */
  readonly police: PolicePursuitManager;
  /** Limited visual pool of helicopter-dropped gameplay bombs. */
  readonly helicopterBombs: HelicopterBombs;
  /** STAGE 9: people on foot, AI traffic (every vehicle has a driver). */
  readonly people: PeopleManager;
  readonly traffic: TrafficManager;
  /** Traffic signals on every road junction (AI cars stop at red; the player is fined Gold for running a red light). */
  readonly trafficSignals: TrafficSignals;
  private trafficLights: TrafficLightLayer;
  private j1Masts: J1SignalMasts; // STEP J1-SIG: the four corner signal masts of J1
  /** Day / night: street lights on every road + the lighthouse lantern (both follow environment.lampOn). */
  private streetLights: StreetLights;
  /** STEP 5.3c: ring structures (S1 cable-stayed, the rest plain girders until their designs come). */
  private ringStructures: RingStructureLayer;
  private roadCentre: RoadCentreLayer | BoguraRoadLabels;
  private plotLayer: PlotLayer;
  private stackJ1: StackInterchangeLayer;
  private hkInterchange: HkInterchangeLayer;
  private hkGarden: HkGardenLayer; // STEP HK-10c: pond gardens of the west loops
  private groundJ1: GroundJ1Layer;
  private autoPads: AutoPadLayer;
  private rteLayer: RteLayer;
  private j300Layer: J300Layer;
  private ringUTurnLayer: RingUTurnLayer;
  /** STEP 5.3c-6: colliders of the ring structures (bodies only near the player). */
  private ringStructurePhysics: RingStructurePhysics;
  /** STEP 3: colliders of the fuel stations / charge points (same class as the road signs' physics: bodies only near the player). */
  private stationPhysics: SignPhysics;
  private roadSigns: RoadSignLayer;
  private roadSignPhysics: SignPhysics;
  /** Solid colliders of all buildings (hand placed + city fill), bodies only near the player. */
  private buildingPhysics: BuildingPhysics;
  /** Doors (E) + mosque wudu taps. */
  private buildingInteract!: BuildingInteract;
  private doorPrompt!: RidePrompt;
  /** Convex road mirrors at the junctions (2 draw calls for the whole map). */
  /** GRASS 4: tree pits, hedges, guardrails and verge shrubs beside the roads (instanced, grouped in 250 m squares). */
  private lighthouseLight: LighthouseLight | null = null;
  private toast: Toast;
  /** CAR RACE on the outer freeway (north -> west): the course, the circles and the rules (src/race). */
  private race!: RaceSystem;
  /** The Jeep the race is driven in. */
  private raceJeep: Vehicle | null = null;
  /** The AI racers of the running race (they start beside the player's Jeep). */
  private raceCars: Vehicle[] = [];
  /** Settings menu (gear button / Tab): day-night mode, what the screen shows, sound, minimap zoom, key help. */
  private hudSettings = new HudSettings();
  private settingsMenu!: SettingsMenu;
  private exportPanel!: ExportPanel;
  /** 360 degree still photo (equirectangular JPEG for Facebook): toolbar button + F8. */
  private photo360!: Photo360;
  private videoRecorder!: VideoRecorder;
  /** Waves' effects: under-water look, sea floor plants, fish / jellyfish / turtles, light beams, bubbles, splashes. */
  private waterFx!: WaterFX;
  /** Rain, clouds, wet ground, sea storm, umbrellas (src/weather). */
  private weather!: WeatherSystem;
  private oxygenHud!: OxygenHUD;
  private waterFocus = new THREE.Vector3();
  /** Gold: 10,000 at the start; fines for red lights and traffic accidents, a gift for killing a criminal. */
  readonly economy: Economy;
  private jobs!: Jobs;
  private extras!: Extras;
  private redLightPrev = { x: 0, z: 0, ok: false };
  private redLightP = new THREE.Vector3();
  private redLightF = new THREE.Vector3();
  private crashA = new THREE.Vector3();
  private crashB = new THREE.Vector3();
  /** Bus stops along the city streets (shelters, minimap markers, buses halt there). */
  readonly busStops: BusStops;
  /** Explosions, fire, smoke, flying vehicle parts. */
  readonly explosions: Explosions;
  /** The war tank's cannon. */
  readonly tankCannon: TankCannon;
  /** Felled trees (tank, blasts). */
  readonly treeDestruction: TreeDestruction;
  /** Flocks and single birds (10 species) flying over the world around the player. */
  readonly birds: BirdManager;
  /** Wildlife: deer herds, tigers / lions hunting them, fish schools. L = go to the safari park. */
  readonly animals: AnimalManager;
  /** FISHING (K at the water's edge). */
  readonly fishing: Fishing;
  /** Soldiers, tanks and the army helicopter at the cantonment. */
  readonly garrison: ArmyGarrison;
  /** People near the player talk (browser speech, own voice per person). */
  private streetVoices!: StreetVoices;
  /** Ambulance for the dead, fire engine for burning vehicles (src/emergency). */
  private emergency!: EmergencyServices;
  /** Board and steer a launch / cargo vessel / country boat on the Jamuna. */
  private shipPilot!: ShipPilot;
  /** The start point (the mall doorway, world x / z) and the unit vector pointing out of the mall. */
  readonly startPoint: { x: number; z: number; ux: number; uz: number };
  /** City Mall next to the spawn point: walk in and shop (products open the live shop in a new tab). */
  readonly mall: MallManager;
  /** All the parking around the mall: angled lot + entry road/start apron + EVLAB fleet lot across F4, the front row and the side lot on the mall side. No signboards. */
  readonly parking: ParkingLots;
  readonly stationStructures: StationStructures;
  /** City Library south of the F7 road (the open field next to the spawn crossing, west of the railway viaduct): walk in and look around. */
  readonly library: LibraryManager;
  /** PROTOTYPE building: the police station (thana) on the field south of F6, west of F5 (west of the spawn crossing). */
  readonly protoBuilding: BuildingManager;
  /** All the other building models, each at its spot (position only for now, see src/buildings/Placements.ts). */
  readonly placedBuildings: PlacedBuildings;
  readonly fillBuildings: FillBuildings;
  /** STEP 3: walls, gates and trees of the city plots (Config.city.plots). */
  readonly plotYards: PlotYards;
  private mapStops: { x: number; z: number }[] = [];
  /** Map symbols: the six small stations (fuel + charge), the main fuel station and the eight charge points (static). */
  private mapStations: { x: number; z: number; kind: 'fuel' | 'charge' | 'both' }[] = [
    // STEP 4: the main station (static) + every road-side station (fuel + charge) and charge point along the main roads
    { ...lotToWorld((MAIN_STATION_LOT.s0 + MAIN_STATION_LOT.s1) / 2, (MAIN_STATION_LOT.n0 + MAIN_STATION_LOT.n1) / 2), kind: 'fuel' as const },
    ...roadStationSites().map((x) => ({ x: x.x, z: x.z, kind: (x.kind === 'fuel' ? 'both' : 'charge') as 'both' | 'charge' })),
  ];
  private minimap: Minimap;
  /** N key: pick any vehicle and it is brought next to the player. */
  private vehicleMenu: VehicleMenu;
  private gotoPanel: GotoPanel;
  /** STAGE 10A: which area of the city is for what (data only, no buildings yet). */
  readonly cityPlan: CityPlan;
  /** Guns: shooting, wanted level, police. The player cannot die. */
  readonly combat: CombatSystem;
  /** STAGE 6 */
  /** ROAD NUMBERS Step 1: the road code painted on the road (1 plate per road, follows the camera). */
  private railPhysics: RailPhysics;
  /** STAGE 14: colliders of the sea port structures (cranes, containers, ships, tanks ...). */
  private portPhysics: PortPhysics;
  /** Airport in the north-east (runway, terminal, hangars, tower) on its own levelled pad. */
  readonly airport: AirportManager;
  /** SEA AIRPORT (reclaimed land in the sea south of the coast): modern terminal, military apron, causeway road. */
  readonly airportSea: AirportManager;
  /** The aircraft: shuttle airliner between the two airports, flights from / to abroad, military fighters. */
  readonly airplanes: AirplaneManager;
  /** Army camp in the north-west, on the low flat land at the foot of the big hill: gate, HQ, barracks, tents, depot, motor pool, helipad. */
  readonly army: ArmyManager;
  /** Crop fields of the whole map (farmland, villages, hill orchards): rice / wheat / vegetables / fruit trees, tractors, combines, workers. */
  readonly farm: FarmManager;

  /** STAGE 11B: railway paths + station areas (plan only). */
  readonly rail: RailNetwork;
  private railDebug: RailDebug;
  /** STAGE 14 / 5B.1: trains (simulated all the time, a 3D view only near the player). */
  private trainLayer: TrainLayer;
  readonly trains: TrainManager;
  /** STAGE 14 / 5B.2: train colliders (Rapier, near the player), overlap check with the player and vehicles, no damage. */
  private trainPhysics: TrainPhysics;
  private trainContacts: TrainContacts;
  /** CRASH FEEL: when a vehicle was last thrown by a train (ms), so one contact is one strike. */
  private trainStruck = new WeakMap<object, number>();
  private trainEntities: TrainEntity[] = [];
  /** STAGE 15 / Step 6: signals you see, the station board on the HUD, Bangla station announcements. */
  private signalLayer: SignalLayer;
  private stationSigns: StationSignLayer;
  private centralPark: CentralParkLayer;
  /** OUR BOGURA: the real areas (Banani mor ...), the OSM road layer and the railway track (null when the Bogura map is off). */
  private bogAreas: AreaLayer | null = null;
  /** OUR BOGURA: X / Y / Z, lat / lon, road, union, thana readout (F4). */
  private coordHud: CoordHud | null = null;
  private readonly coordPos = new THREE.Vector3();
  private bogRoads: OsmRoadLayer | null = null;
  private bogRail: RailTrackLayer | null = null;
  private bogTrains: BoguraTrains | null = null;
  /** TRAIN WALK / DRIVE (2026-12-08): the player on the Bogura trains (walk inside, Shift+F = drive your own train). */
  private bogRider: BoguraTrainRider | null = null;
  /** Cow, goat, dog, cat, hen, duck, crow and bird calls (synthesised, AnimalSounds.ts). */
  private animalCalls = new AnimalCallDriver();
  private callRight = new THREE.Vector3();
  /** Always-on soft nature sound: air, leaves, distant birds, crickets, frogs (AmbientNature.ts). */
  private nature = new AmbientNature();
  private natureWet = false;
  private natureTown = 0;
  private natureCheck = 0;
  private natureSample = { h: 0, water: NaN } as unknown as Parameters<typeof this.world.terrain.sample>[2];
  /** OUR BOGURA: the real land patches (fields, ponds, houses) read from satellite screenshots */
  private bogLand: LandLayer | null = null;
  private trainBoard: StationBoard;
  private trainAnnouncer: TrainAnnouncer;
  /** The player as a train passenger (F at a platform next to a standing train; F again at a station to get off). */
  private trainRider!: TrainRider;
  private trainCam!: TrainCamera;
  /** FIRST PERSON (P on foot): the eye camera and whether it is switched on (also true for a moment after another camera took over, until it is cleaned up). */
  private firstPerson!: FirstPersonCamera;
  private fpActive = false;
  /** Render quality: 0 normal, 1 high, 2 = 4K (Backquote cycles). */
  private renderQuality = 0;
  /** Lowers / raises the picture resolution by itself to hold the FPS target (normal render mode only). */
  private readonly dynRes = new DynamicResolution(Q.fpsCap || 60, Q.minScale, () => this.applyRenderScale());
  private planeRider!: PlaneRider;
  /** The fighter jet the player can fly (stands on the military apron of the sea airport). */
  private playerJet!: PlayerJet;
  /** The passenger jet the player can fly (Roktim 2026-12-07: "biman chalano jabe"). */
  private playerPlane!: PlayerJet;
  /** Explosion / fire / smoke / debris for crashing aircraft (jets, the passenger jet, helicopters). */
  private crashFxObj: CrashFx | null = null;
  private crashFx(): CrashFx | null {
    if (!this.explosions) return null;
    return (this.crashFxObj ??= {
      explode: (at, r, p) => this.explosions.explode(at, r, p, true),
      fire: (at) => this.explosions.fire(at),
      smoke: (at, k) => this.explosions.smoke(at, k),
      debris: (o, v, sp) => this.explosions.spawnPiece(o, v, sp, 25),
    });
  }
  private get anyJetRiding(): boolean { return this.playerJet.riding || this.playerPlane.riding; }
  private ridePrompt!: RidePrompt;
  private vehicleIds = new WeakMap<object, number>();
  private nextVehicleId = 1;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private orbit: OrbitCamera;
  private tmpPoliceFocus = new THREE.Vector3();
  private tmpVec = new THREE.Vector3();
  readonly environment: Environment;
  private debug: DebugPanel;
  /** F2 / ?perf=1: FPS, draw calls, memory ... + a "Copy report" button. */
  private perf: PerfOverlay;
  private hud: HUD;
  readonly voice: VoiceManager;
  private loop: GameLoop;
  private started = false;
  private ctxGuard: ContextGuard;
  private unbindVisibility: () => void;
  private shadowTick = 0;
  /** Sun shadow level: off / low / medium / high / auto (settings menu). In auto it lowers itself when the FPS drops and comes back on a good PC. */
  private shadows!: ShadowManager;
  /** Auto class only: remembers a PC that is too slow even at the lowest settings (next start uses the lighter class). */
  private slowWatch: SlowDeviceWatch | null = null;
  /** PHONE PERF: small parts of far models (DetailCull.ts). */
  private detailCull!: DetailCull;

  /**
   * Starts the downloads that do not need the page: Rapier WASM (a separate .wasm file, streamed), the Bangla fonts (the mall's canvas signs need them)
   * and the shop catalog (or demo data). main.ts calls this as soon as the engine chunk has arrived, so they overlap with the splash intro.
   */
  static prepare(): EnginePrep {
    const bus = new EventBus<EngineEvents>();
    const ready = Promise.all([
      PhysicsWorld.create(bus),
      document.fonts.load('700 48px "Noto Sans Bengali"', 'কখগ').catch(() => undefined),
      document.fonts.load('500 48px "Noto Sans Bengali"', 'কখগ').catch(() => undefined),
      loadCatalog(),
    ]);
    ready.catch(() => undefined); // the error is reported by create()
    return { bus, ready };
  }

  static async create(container: HTMLElement, prep: EnginePrep = Engine.prepare()): Promise<Engine> {
    const [physics, , , catalog] = await prep.ready;
    bootMark('physics + fonts + catalog ready');
    const engine = new Engine(container, prep.bus, physics, catalog);
    bootMark('Engine constructor done');
    return engine;
  }

  private constructor(
    private container: HTMLElement,
    readonly bus: Bus,
    readonly physics: PhysicsWorld,
    catalog: Catalog,
  ) {
    bootMark('constructor start (renderer next)');
    // --- rendering ---
    this.detailCull = new DetailCull(this.scene);
    this.renderer = new THREE.WebGLRenderer({ antialias: Q.antialias, powerPreference: Q.powerPreference });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, Q.maxDpr));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);

    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.environment = new Environment(this.scene); // sky, sun + shadows, fog
    this.shadows = new ShadowManager({
      apply: (level, spec) => {
        this.environment.applyShadow(level, spec);
        setTreeShadows(this.scene, level === 'high' || level === 'medium'); // tree shadows at medium and high
      },
      notify: (text) => this.toast?.show(text, 4200),
    });
    if (currentChoice() === 'auto') {
      this.slowWatch = new SlowDeviceWatch(Q.fpsCap || 60, (lower) => {
        this.toast?.show(`🐢 এই পিসিতে গেম ধীর — পরের বার থেকে \"${lower === 'low' ? 'নিচু' : 'মাঝারি'}\" গ্রাফিক্সে চলবে। এখনই চাইলে সেটিংস → গ্রাফিক্স`, 9000);
      });
    }

    const c = Config.camera;
    this.camera = new THREE.PerspectiveCamera(c.fov, container.clientWidth / container.clientHeight, c.near, c.far);
    this.camera.position.set(c.startPosition.x, c.startPosition.y, c.startPosition.z);
    this.scene.add(this.camera);

    bootMark('rendering');
    // --- systems ---
    this.input = new InputManager(this.renderer.domElement, bus);
    this.cameraController = new CameraController(this.camera, this.input);
    this.world = new WorldManager(this.scene, bus, physics, this.environment.skyUniforms);

    bootMark('systems');
    // --- roads & bridges (STAGE 6): the road network lives in TerrainGenerator; here are the bridge visuals/colliders and the debug overlay ---
    const roads = this.world.terrain.roads;
    this.streetLights = new StreetLights(this.world.root, roads);
    this.ringStructures = new RingStructureLayer(this.world.root, roads);
    this.groundJ1 = new GroundJ1Layer(this.world.root, this.world.terrain.roads.j1);
    this.autoPads = new AutoPadLayer(this.world.root, this.world.terrain.roads.autoPads); // A-5: empty while Config.roads.autoJunction.enabled is false
    this.rteLayer = new RteLayer(this.world.root, Config.roads.junctionRte.enabled, roads);
    this.j300Layer = new J300Layer(this.world.root, Config.roads.junctionJ300.enabled); // J7-C: empty unless the Config flag or ?j300=1
    this.ringUTurnLayer = new RingUTurnLayer(this.world.root, Config.roads.ringUTurn.enabled, roads, Config.roads.ringUTurn.stations, (x, z) => this.world.terrain.heightAt(x, z)); // RING U-TURN Step 5: empty unless the Config flag or ?ringuturn=1
    this.stackJ1 = new StackInterchangeLayer(this.world.root, Config.roads.interchangeJ1, (x, z) => this.world.terrain.heightAt(x, z));
    this.hkInterchange = new HkInterchangeLayer(this.world.root, roads, (x, z) => this.world.terrain.heightAt(x, z)); // STEP HK-9b: empty unless Config.roads.hatikamrul.enabled
    this.rail = this.world.terrain.rail;
    this.railDebug = new RailDebug(this.rail);
    // OUR BOGURA: key 3 shows the numbers of the real roads (BoguraRoadLabels) instead of the EVCity centre-line plan
    this.roadCentre = Config.bogura.enabled
      ? new BoguraRoadLabels(this.world.root, boguraRoadNet()!, (x, z) => this.world.terrain.heightAt(x, z))
      : new RoadCentreLayer(this.world.root, roads, (x, z) => this.world.terrain.heightAt(x, z));
    this.roadCentre.setNames(this.hudSettings.values.roadNumbers);
    this.plotLayer = new PlotLayer(this.world.root, (x, z) => this.world.terrain.heightAt(x, z));
    this.railPhysics = new RailPhysics(physics, this.world.origin, this.rail, (x, z) => this.world.terrain.heightAt(x, z));
    this.portPhysics = new PortPhysics(physics, this.world.origin);
    this.world.root.add(this.railDebug.group);
    this.trainLayer = new TrainLayer(this.world.root);
    this.trains = new TrainManager(this.rail, this.trainLayer);
    this.trainPhysics = new TrainPhysics(physics, this.world.origin, this.trains);
    this.trainContacts = new TrainContacts(this.trains, (h) => bus.emit('train:overlap', h));
    this.signalLayer = new SignalLayer(this.world.root, this.trains.fleet);
    this.stationSigns = new StationSignLayer(this.world.root, this.rail, (x, z) => this.world.terrain.heightAt(x, z)); // English + Bangla lettering on the station boards
    this.hkGarden = new HkGardenLayer(this.world.root, (x, z) => this.world.terrain.heightAt(x, z)); // STEP HK-10c: empty unless Config.roads.hatikamrul.enabled
    this.centralPark = new CentralParkLayer(this.world.root, (x, z) => this.world.terrain.heightAt(x, z)); // 2026-11-22: park + fountain inside the Central station ring
    if (Config.bogura.enabled) {
      const ground = (x: number, z: number): number => this.world.terrain.heightAt(x, z);
      this.bogAreas = new AreaLayer(this.world.root, physics, this.world.origin.origin);
      this.bogRoads = new OsmRoadLayer(this.world.root, ground, physics, this.world.origin.origin);
      this.bogRail = new RailTrackLayer(this.world.root, ground);
      this.bogTrains = new BoguraTrains(this.world.root, ground);
      this.bogLand = new LandLayer(this.world.root, physics, this.world.origin.origin, ground);
    }
    this.trainBoard = new StationBoard(this.trains.fleet, this.rail);

    bootMark('roads & bridges');
    // --- player (third-person) ---
    // START POINT = the apron (entry road) between the two start-side lots, across the F4 road from the City Mall's west door: the player stands there, the camera
    // behind him, and looks over the road at the mall entrance. (ux, uz) = the view direction (towards the door). The parked start fleet
    // waits in the big EVLAB lot beside it (see below).
    {
      // 2026-11-21: the mall moved west of J1, so the player now starts on the plaza 25 m outside the mall's EAST door (J1 side), looking at the entrance
      const door = MALL_DOORS.filter((dr) => dr.side === 1)[0] ?? MALL_DOORS[0];
      const p = mallToWorld(door.lx + 25, 0);
      const len = Math.hypot(door.x - p.x, door.z - p.z) || 1;
      this.startPoint = { x: p.x, z: p.z, ux: (door.x - p.x) / len, uz: (door.z - p.z) / len };
      if (Config.bogura.enabled) { // OUR BOGURA: Config.bogura.start
        const st = Config.bogura.start, a = (st.headingDeg * Math.PI) / 180; // map X / Y (Y = north) -> world x / z
        this.startPoint = { x: st.X, z: -st.Y, ux: Math.sin(a), uz: -Math.cos(a) };
      }
    }
    const spawn = new THREE.Vector3(this.startPoint.x, this.world.terrain.heightAt(this.startPoint.x, this.startPoint.z) + Config.player.height / 2 + 0.1, this.startPoint.z);
    this.player = new Player(
      {
        physics,
        terrain: this.world.terrain,
        terrainPhysics: this.world.terrainPhysics,
        origin: this.world.origin,
        scene: this.scene,
        bus,
        input: this.input,
        getCameraYaw: () => this.orbit.yaw,
        findTree: (wx, wz, reach) => this.world.treePhysics.findClimbable(wx, wz, reach),
        hint: (text) => this.toast?.show(text, 5200),
        inTunnel: (x, y, z) => this.world.tunnelHoles.contains(x, y, z),
        getCameraElevation: () => this.orbit.elevation,
        isOxygenUnlimited: () => this.hudSettings.values.infiniteOxygen,
        onSplash: (wx, wz, strength) => this.waterFx?.splash(wx, wz, strength),
        onBlackout: () => this.toast?.show('😵 দম ফুরিয়ে অজ্ঞান হয়ে গিয়েছিলেন — পানির ওপরে তোলা হয়েছে', 3600),
      },
      spawn,
    );
    this.orbit = new OrbitCamera(this.camera, this.input, this.player, physics, this.world.terrain, this.world.origin);
    this.cameraController.setOrbit(this.orbit);
    this.cameraController.useOrbit();
    this.cameraController.setDriverCamera(new DriverCamera(this.camera, this.input, () => this.vehicles.driver));
    // P on foot: the player's own eyes (the orbit camera's yaw / elevation / aimFactor stay in step, so walking and shooting work as before)
    this.firstPerson = new FirstPersonCamera(this.camera, this.input, this.player, physics, this.world.terrain, this.world.origin, this.orbit, this.camera.fov);
    this.cameraController.setFirstPersonCamera(this.firstPerson);
    // passenger camera of the trains: seat / aisle / driver's cab / outside / cinematic (C cycles while riding)
    this.trainCam = new TrainCamera(this.camera, this.input, () => this.trainRider.ride, this.world.origin, this.world.terrain, new TunnelProbe(this.rail));
    // the train camera slot serves both: the Bogura trains' rider (walk / cab / outside) and the old passenger camera
    this.cameraController.setTrainCamera({ update: (dt: number) => (this.bogRider?.riding ? this.bogRider.cameraMode.update(dt) : this.trainCam.update(dt)) });
    // START VIEW: the camera stands behind the player on the apron and looks over F4 at the mall's west door
    this.orbit.yaw = Math.atan2(-this.startPoint.ux, -this.startPoint.uz);

    bootMark('player');
    // --- parking lots (asphalt, bay lines; no signboards) ---
    this.parking = new ParkingLots({ root: this.world.root, terrain: this.world.terrain });
    // STEP 2: light structures at the small stations and the charge points (pump / charger posts, little roofs, Bangla + English signs)
    this.stationStructures = new StationStructures({ root: this.world.root, terrain: this.world.terrain });
    // STEP 3: pumps, columns, kiosk, pylon, charger posts and cabinets are solid (cuboids), only near the player, floating-origin local coordinates
    this.stationPhysics = new SignPhysics(physics, this.world.origin, this.stationStructures.solidGroups);
    // ROAD SIGN BOARDS: overhead gantries with Bangla + English boards (both faces); posts and bases are solid
    this.roadSigns = new RoadSignLayer(this.world.root);
    this.roadSignPhysics = new SignPhysics(physics, this.world.origin, this.roadSigns.solidGroups);
    this.ringStructurePhysics = new RingStructurePhysics(physics, this.world.origin, [...this.ringStructures.solids, ...this.stackJ1.solids, ...this.rteLayer.solids, ...this.j300Layer.solids, ...this.hkInterchange.solids, ...this.hkInterchange.safetySolids, ...this.hkInterchange.pavingSolids]);

    bootMark('parking lots');
    // --- City Mall (always standing there when the game starts) ---
    this.mall = new MallManager({
      root: this.world.root,
      physics,
      origin: this.world.origin,
      terrain: this.world.terrain,
      camera: this.camera,
      input: this.input,
      dom: this.renderer.domElement,
      container,
      catalog,
      playerWorld: (out) => this.focusWorld(out),
      onFoot: () => this.player.active && !this.player.inVehicle && !this.cameraController.isFreeFly && !this.helis.pilot && !this.boats.skipper,
      teleport: (w) => this.player.teleportTo(w), // the mall lifts carry the player
    });

    bootMark('City Mall');
    // --- City Library (always standing there when the game starts) ---
    this.library = new LibraryManager({
      root: this.world.root,
      physics,
      origin: this.world.origin,
      terrain: this.world.terrain,
      playerWorld: (out) => this.focusWorld(out),
      onFoot: () => this.player.active && !this.player.inVehicle && !this.cameraController.isFreeFly && !this.helis.pilot && !this.boats.skipper,
    });

    bootMark('City Library');
    // --- Prototype building: police station (always standing there when the game starts) ---
    setBuildingTextureQuality(this.renderer);
    this.protoBuilding = new BuildingManager({
      root: this.world.root,
      physics,
      origin: this.world.origin,
      terrain: this.world.terrain,
      playerWorld: (out) => this.focusWorld(out),
    });

    this.placedBuildings = new PlacedBuildings({
      root: this.world.root,
      terrain: this.world.terrain,
      playerWorld: (out) => this.focusWorld(out),
    });

    // City fill (Step 1+2): hundreds of buildings along the streets of site 0, drawn instanced with chunk LOD
    this.fillBuildings = new FillBuildings({
      root: this.world.root,
      terrain: this.world.terrain,
      playerWorld: (out) => this.focusWorld(out),
    });

    // City plots (STEP 3): boundary wall, gate on the road side, trees and bushes inside
    this.plotYards = new PlotYards({ root: this.world.root, terrain: this.world.terrain });

    this.buildingPhysics = new BuildingPhysics(physics, this.world.origin, this.world.terrain);

    // lighthouse in the sea: its lantern shines at night (stands on its own, so it is visible from far away)
    const lh = this.placedBuildings.anchorOf('lighthouse');
    if (lh) this.lighthouseLight = new LighthouseLight(this.world.root, lh.x, lh.floorY, lh.z);

    bootMark('Prototype building');
    // --- Airport (north-east; the model is hidden when the player is far away) ---
    this.airport = new AirportManager({
      root: this.world.root,
      physics,
      origin: this.world.origin,
      terrain: this.world.terrain,
      playerWorld: (out) => this.focusWorld(out),
    });

    bootMark('Airport');
    // --- Sea airport (south coast, on filled land in the sea; the model is hidden when the player is far away) ---
    this.airportSea = new AirportManager({
      root: this.world.root,
      physics,
      origin: this.world.origin,
      terrain: this.world.terrain,
      playerWorld: (out) => this.focusWorld(out),
      site: this.world.terrain.airportSea,
    });

    bootMark('Sea airport');
    // --- Aircraft: shuttle airliner (old airport <-> sea airport), flights from / to abroad, military fighters ---
    this.airplanes = new AirplaneManager({
      root: this.world.root,
      terrain: this.world.terrain,
      playerWorld: (out) => this.focusWorld(out),
    });

    bootMark('Aircraft');
    // --- Army camp (north-west, at the foot of the hill; hidden when the player is far away) ---
    this.army = new ArmyManager({
      root: this.world.root,
      physics,
      origin: this.world.origin,
      terrain: this.world.terrain,
      playerWorld: (out) => this.focusWorld(out),
    });

    bootMark('Army camp');
    this.debug = new DebugPanel(container);
    this.perf = new PerfOverlay(container, this.renderer, () => ({
      tier: Q.tier,
      choice: currentChoice(),
      renderMode: this.renderQuality,
      dynScale: this.dynRes.scale,
      shadow: `${this.shadows.level} | choice ${this.shadows.choice}`,
      sitesBuilt: 0,
      sitesTotal: 0,
      chunksLoaded: this.world.chunks.loadedCount,
      chunksPending: this.world.chunks.pendingCount,
      bodies: this.physics.bodyCount,
      colliders: this.physics.colliderCount,
      people: this.people ? this.people.count : 0,
      cars: this.vehicles ? this.vehicles.vehicles.length : 0,
      aiCars: this.traffic ? this.traffic.aiCount : 0,
    }));
    this.perf.setProbe(this.scene, this.camera); // STEP PERF-1: the copied report lists the heaviest meshes
    this.hud = new HUD(container);
    this.toast = new Toast(container);
    this.ridePrompt = new RidePrompt(container);
    this.doorPrompt = new RidePrompt(container, 168);
    this.buildingInteract = new BuildingInteract({
      root: this.world.root,
      physics: this.physics,
      origin: this.world.origin,
      terrain: this.world.terrain,
      playerWorld: (out) => this.focusWorld(out),
      pressedE: () => this.input.wasPressed('KeyE'),
      onFoot: () => this.player.active && !this.player.inVehicle && !this.cameraController.isFreeFly && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && !this.planeRider.riding && !this.anyJetRiding && this.input.gameplayActive,
      prompt: (text) => this.doorPrompt.set(text),
      toast: (text, ms) => this.toast.show(text, ms ?? 3000),
    });
    {
      const ps = this.world.terrain.protoBuilding;
      this.buildingInteract.addStatic(this.protoBuilding.building.info, ps.x, ps.z, ps.floorY, ps.yaw, 40); // the police station prototype has doors too
    }
    this.trainRider = new TrainRider({
      trains: this.trains,
      rail: this.rail,
      groundAt: (x, z) => this.world.terrain.heightAt(x, z),
      player: this.player,
      pressedF: () => this.input.wasPressed('KeyF'),
      canBoard: () => this.player.active && !this.player.inVehicle && !this.cameraController.isFreeFly && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper,
      prompt: (t) => this.ridePrompt.set(t),
      toast: (t) => this.toast.show(t, 3400),
      // TRAIN WALK / DRIVE (2026-12-08): walk inside with W A S D, Shift+F at a station = drive your own train
      isDown: (c) => this.input.isDown(c),
      wasPressed: (c) => this.input.wasPressed(c),
      walkView: () => this.cameraController.isTrainView && this.trainCam.view === 'walk',
      lookYaw: () => this.trainCam.yaw,
      onRide: (on, driving) => {
        if (on) {
          this.trainCam.reset(driving ? 'cab' : 'walk');
          this.cameraController.enterTrainView();
          this.toast.show('🚆 C চাপলে ক্যামেরা বদলাবে: হাঁটা · সিট · ড্রাইভার কেবিন · বাইরে · সিনেমাটিক', 4200);
        } else {
          this.cameraController.exitTrainView();
          this.orbit.setTarget(this.player, Config.orbit.distance, Config.orbit.minDistance, Config.orbit.maxDistance);
        }
      },
    });
    if (this.bogTrains) {
      this.bogRider = new BoguraTrainRider({
        trains: this.bogTrains,
        rail: this.bogRail,
        ground: (x, z) => this.world.terrain.heightAt(x, z),
        camera: this.camera,
        input: this.input,
        origin: this.world.origin,
        player: this.player,
        canBoard: () => this.player.active && !this.player.inVehicle && !this.cameraController.isFreeFly && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && this.input.gameplayActive,
        prompt: (t) => this.ridePrompt.set(t),
        toast: (t, ms) => this.toast.show(t, ms ?? 3400),
        onRide: (on) => {
          if (on) {
            if (this.fpActive) this.setFirstPerson(false);
            this.cameraController.enterTrainView();
          } else {
            this.cameraController.exitTrainView();
            this.orbit.setTarget(this.player, Config.orbit.distance, Config.orbit.minDistance, Config.orbit.maxDistance);
          }
        },
      });
    }
    this.planeRider = new PlaneRider({
      planes: this.airplanes,
      player: this.player,
      pressedF: () => this.input.wasPressed('KeyF'),
      canBoard: () => this.player.active && !this.player.inVehicle && !this.cameraController.isFreeFly && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && !this.anyJetRiding,
      prompt: (t) => this.ridePrompt.set(t),
      toast: (t) => this.toast.show(t, 3400),
      onRide: (on) => (on ? this.orbit.setTarget(this.player, 70, 25, 220) : this.orbit.setTarget(this.player, Config.orbit.distance, Config.orbit.minDistance, Config.orbit.maxDistance)),
    });
    this.playerJet = new PlayerJet({
      kind: Config.bogura.enabled ? 'fighter-old' : 'fighter',
      root: this.world.root,
      container,
      terrain: this.world.terrain,
      planes: this.airplanes,
      input: this.input,
      player: this.player,
      orbit: this.orbit,
      canBoard: () => this.player.active && !this.player.inVehicle && !this.cameraController.isFreeFly && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && !this.planeRider.riding && !this.playerPlane?.riding,
      prompt: (text) => this.ridePrompt.set(text),
      toast: (text, ms) => this.toast.show(text, ms ?? 3000),
      crashFx: () => this.crashFx(),
      onRide: (on) => (on ? this.orbit.setTarget(this.player, 38, 14, 170) : this.orbit.setTarget(this.player, Config.orbit.distance, Config.orbit.minDistance, Config.orbit.maxDistance)),
    });
    this.playerPlane = new PlayerJet({
      kind: 'airliner',
      root: this.world.root,
      container,
      terrain: this.world.terrain,
      planes: this.airplanes,
      input: this.input,
      player: this.player,
      orbit: this.orbit,
      canBoard: () => this.player.active && !this.player.inVehicle && !this.cameraController.isFreeFly && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && !this.planeRider.riding && !this.playerJet.riding,
      prompt: (text) => this.ridePrompt.set(text),
      toast: (text, ms) => this.toast.show(text, ms ?? 3000),
      crashFx: () => this.crashFx(),
      onRide: (on) => (on ? this.orbit.setTarget(this.player, 75, 30, 260) : this.orbit.setTarget(this.player, Config.orbit.distance, Config.orbit.minDistance, Config.orbit.maxDistance)),
    });
    this.hud.setLocked(this.input.gameplayActive);

    bootMark('ride / jet setup');
    // --- vehicles: none are placed by hand any more. Every vehicle is created by TrafficManager WITH a driver. ---
    this.vehicles = new VehicleManager({
      vehicle: { physics, terrain: this.world.terrain, origin: this.world.origin, scene: this.scene, bus },
      terrainPhysics: this.world.terrainPhysics,
      input: this.input,
      player: this.player,
      orbit: this.orbit,
      hud: this.hud,
      vehicleHud: new VehicleHUD(container),
      suprimHud: new SuprimHUD(container),
      toast: (t) => this.toast.show(t, 3200),
      project: this.project,
      onDriverEjected: (person, door, car) => {
        // a driver pulled out of his car does not run: he tries to get it back (a person thrown out otherwise runs away)
        if (car) {
          this.people.adopt(person, door, 'idle');
          this.people.startRetake(person, car);
        } else this.people.adopt(person, door, 'flee');
      },
    });

    bootMark('vehicles');
    // --- people + traffic (STAGE 9) ---
    const graph = new RoadGraph(roads);
    this.people = new PeopleManager({ scene: this.scene, terrain: this.world.terrain, origin: this.world.origin, graph, vehicles: this.vehicles, player: this.player });
    this.people.setStations(this.rail, this.trains); // people walk to the stations, climb the stairs and board / leave the trains
    bootMark('people + traffic');
    // --- Crop fields (table FarmFields.ts): crops, trees and props + REAL farmers (people) and machines (vehicles) at work, streamed around the player ---
    this.farm = new FarmManager({ root: this.world.root, terrain: this.world.terrain, playerWorld: (out) => this.focusWorld(out), people: this.people, vehicles: this.vehicles, container, isMuted: () => this.voice?.isMuted ?? false });
    this.busStops = new BusStops({ scene: this.scene, origin: this.world.origin, terrain: this.world.terrain, graph, sites: this.world.terrain.sites });
    this.trafficSignals = new TrafficSignals(graph);
    this.trafficLights = new TrafficLightLayer(this.world.root, this.trafficSignals);
    this.j1Masts = new J1SignalMasts(this.world.root, this.trafficSignals);
    this.traffic = new TrafficManager({ graph, plan: new CityPlan(this.world.terrain.sites), vehicles: this.vehicles, people: this.people, player: this.player, terrainPhysics: this.world.terrainPhysics, stops: this.busStops, signals: this.trafficSignals, heightAt: (x, z) => this.world.terrain.heightAt(x, z) });
    this.vehicles.setPeople(this.people);
    this.people.onRetake = (p, car) => this.traffic.resume(car, p); // the owner of a stolen car got it back: he drives off again
    bootMark('Crop fields');
    // --- Gold economy: accidents (vehicle crash / run over people) are fined, killing a criminal is rewarded ---
    this.economy = new Economy(container);
    // cargo truck job + safe-driving bonus (Jobs.ts): any fine restarts the safe-driving round
    this.jobs = new Jobs({ parent: container, input: this.input, economy: this.economy, vehicles: this.vehicles, sites: this.world.terrain.sites });
    this.economy.onFine = () => this.jobs.notifyFine();
    // passenger fare, race, farm work, plant income (Extras.ts)
    this.extras = new Extras({
      parent: container, input: this.input, economy: this.economy, vehicles: this.vehicles,
      depots: () => this.jobs.depots, stops: () => this.mapStops, fieldAt: (x, z) => this.farm.info(x, z), cargoBusy: () => this.jobs.busy,
    });
    this.vehicles.onPersonHit = (p, died) => this.economy.personHit(p, died);
    // stations: fuel / charge cost Gold; fuel delivered from the mine to the main station earns the bonus
    this.vehicles.payGold = (amount, reason) => this.economy.buy(amount, reason);
    this.vehicles.bonusGold = (amount, reason) => this.economy.bonus(amount, reason);
    this.vehicles.goldBalance = () => this.economy.balance;
    this.vehicles.fineGold = (amount, reason) => this.economy.fineGold(amount, reason);
    this.vehicles.setCrashHook((v, dv, speed) => this.onVehicleCrash(v, dv, speed));
    this.people.onCriminalKilled = () => this.economy.criminalKilled(this.combat.wanted.stars); // the bounty grows with the wanted stars
    this.mapStops = this.busStops.stops.filter((b) => b.dir === 1);

    bootMark('Gold economy');
    // --- guns (left mouse = shoot, right mouse = aim, Q = next weapon) ---
    this.combat = new CombatSystem({
      scene: this.scene,
      camera: this.camera,
      input: this.input,
      physics,
      origin: this.world.origin,
      player: this.player,
      orbit: this.orbit,
      people: this.people,
      vehicles: this.vehicles,
      hud: this.hud,
      controlledWorld: (out) => {
        const heli = this.helis?.pilot;
        if (heli) return heli.getWorldPosition(out);
        const boat = this.boats?.skipper;
        if (boat) return boat.getWorldPosition(out);
        const drv = this.vehicles.driver;
        return drv ? drv.getWorldPosition(out) : this.player.getWorldPosition(out);
      },
      controlledBody: () => this.helis?.pilot?.body ?? this.boats?.skipper?.body ?? this.vehicles.driver?.body ?? this.player.body,
      notify: (text) => this.toast?.show(text, 2600),
      // HUNTING (Roktim 2026-12-07): bullets hit animals, flying birds and fish
      hunt: (ox, oy, oz, dx, dy, dz, maxT) => {
        const an = this.animals?.rayHit(ox, oy, oz, dx, dy, dz, maxT) ?? null;
        const bd = this.birds?.rayHit(ox, oy, oz, dx, dy, dz, an ? an.t : maxT) ?? null;
        if (bd) return { t: bd.t, name: bd.name, kill: () => { this.birds.shoot(bd.id); return true; } };
        if (an) return { t: an.t, name: an.name, kill: (dmg) => this.animals.shoot(an.id, dmg, ox, oz) };
        return null;
      },
    });
    this.police = new PolicePursuitManager({
      graph, vehicles: this.vehicles, people: this.people, wanted: this.combat.wanted,
      terrainPhysics: this.world.terrainPhysics, terrain: this.world.terrain, player: this.player,
    });
    this.people.setCombat(this.combat.hooks);
    this.treeDestruction = new TreeDestruction({ scene: this.scene, origin: this.world.origin, bus, physics: this.world.treePhysics, puff: (w) => this.explosions.smoke(w, 0.8) });
    this.vehicles.setTrees(this.treeDestruction);
    this.explosions = new Explosions({
      trees: this.treeDestruction,
      scene: this.scene, origin: this.world.origin, terrain: this.world.terrain, people: this.people, vehicles: this.vehicles,
      effects: this.combat.effects, listener: (out) => this.controlledWorld(out),
    });
    this.vehicles.setFx(this.explosions);
    bus.on('origin:shift', ({ dx, dz }) => this.combat.shift(dx, dz));

    bootMark('guns');
    // --- helicopter (parked next to the spawn point; F to get in, H to start the engine) ---
    this.helis = new HelicopterManager({
      heli: { physics, terrain: this.world.terrain, origin: this.world.origin, scene: this.scene, bus },
      terrainPhysics: this.world.terrainPhysics,
      input: this.input,
      player: this.player,
      orbit: this.orbit,
      hud: this.hud,
      vehicles: this.vehicles,
      helicopterHud: new HelicopterHUD(container),
      project: this.project,
      crashFx: () => this.crashFx(),
      toast: (text, ms) => this.toast.show(text, ms ?? 3000),
    });

    bootMark('helicopter');
    // --- N menu: every vehicle (incl. the tank and the helicopter), brought next to the player ---
    this.vehicleMenu = new VehicleMenu(
      container,
      [
        { id: 'rickshaw', icon: '🚲' }, { id: 'auto', icon: '🛺' },
        { id: 'sedan', icon: '🚗' }, { id: 'jeep', icon: '🚙' }, { id: 'hypercar', icon: '🏎️' }, { id: 'evhypar', icon: '🚘' }, { id: 'suprim', icon: '🛸' },
        { id: 'bus', icon: '🚌' }, { id: 'tank', icon: '🪖' },
        { id: 'tractor', icon: '🚜' }, { id: 'combine', icon: '🌾' }, { id: 'pickup', icon: '🛻' }, { id: 'truck', icon: '🚚' }, { id: 'tanker', icon: '⛽' },
      ].map((v) => ({ ...v, label: SPECS[v.id as keyof typeof SPECS].nameBn })).concat([{ id: 'heli', icon: '🚁', label: HELI.nameBn }, { id: 'speedboat', icon: '🚤', label: BOAT.nameBn }]),
      (id) => this.summonVehicle(id),
      this.renderer.domElement,
      () => !!this.vehicles.driver?.spec.amphibious || (this.player.swimming && !this.player.inVehicle), // N = flight mode while driving the Suprim; N = speedboat while swimming (handled in the key code)
    );

    bootMark('N menu');
    // --- 0 key: type X and Z, the player (on foot only) is taken there. Made AFTER the N menu: while that menu is open it keeps the 0 key ---
    this.gotoPanel = new GotoPanel(
      container,
      (x, z) => this.gotoPosition(x, z),
      this.renderer.domElement,
      () =>
        !this.player.active || this.player.inVehicle || this.cameraController.isFreeFly || !!this.vehicles.driver || !!this.helis.pilot || !!this.boats.skipper ||
        this.trainRider.riding || this.planeRider.riding || this.anyJetRiding || this.mall.inside || this.library.inside ||
        this.settingsMenu.isOpen || this.exportPanel.isOpen || this.vehicleMenu.isOpen,
      () => {
        const p = this.player.getWorldPosition(new THREE.Vector3());
        return { x: p.x, z: p.z };
      },
      '📍 এই সুবিধা শুধু হেঁটে চলার সময় কাজ করে — আগে যানবাহন/ভবন থেকে বেরিয়ে আসুন।',
      (t) => this.toast.show(t, 3400),
      this.gotoPlaces(),
    );

    // --- the always-on site map (top-right) ---
    this.cityPlan = new CityPlan(this.world.terrain.sites);
    this.minimap = new Minimap(container, this.world.seed.value, this.world.terrain.sites, this.cityPlan, this.rail, this.world.terrain.roads);
    if (Config.bogura.enabled) this.coordHud = new CoordHud(container, () => this.minimap.infoBottom);
    this.minimap.onFullChange = (open) => {
      // the full map needs the free mouse (wheel zoom, wheel-click move); give it back to the game when it closes
      if (open) {
        if (document.pointerLockElement) document.exitPointerLock();
      } else if (!window.matchMedia?.('(pointer: coarse)').matches) {
        try {
          const p = (this.renderer.domElement as HTMLElement & { requestPointerLock(): Promise<void> | void }).requestPointerLock();
          if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => undefined);
        } catch {
          /* refused: the first click on the game locks it again */
        }
      }
    };
    this.race = new RaceSystem({ parent: container, root: this.world.root, graph, toast: (t, ms) => this.toast.show(t, ms ?? 3400), begin: (c) => this.beginRace(c), go: () => { for (const v of this.raceCars) if (v.ai) v.ai.hold = false; }, clear: () => this.clearRacers() });
    // the parked fleet (see EVLAB_SLOTS): the helicopter stands on its pad in the EVLAB parking lot
    {
      const h = this.fleetSlot(30, 0, 0); // the helicopter stands a bit apart, at the far end of the row
      this.helis.spawn(new THREE.Vector3(h.x, this.world.terrain.heightAt(h.x, h.z) + 1.5, h.z), h.yaw);
    }
    bootMark('0 key');
    // --- boats: one on the nearest deep water to the spawn point (sea / lake / river), one on the biggest lake ---
    this.boats = new BoatManager({
      boat: { physics, terrain: this.world.terrain, origin: this.world.origin, scene: this.scene, bus },
      terrainPhysics: this.world.terrainPhysics,
      input: this.input,
      player: this.player,
      orbit: this.orbit,
      hud: this.hud,
      boatHud: new BoatHUD(container),
      busy: () => !!this.vehicles.driver || !!this.helis.pilot,
      project: this.project,
    });
    this.spawnBoats();
    this.ships = new ShipManager({ root: this.world.root, physics, origin: this.world.origin, player: this.player, toast: (t) => this.toast.show(t, 3600) }); // the port's ships: the passenger ferry and the container ship sail in, berth at the container quay, sail out
    this.shipPilot = new ShipPilot({
      river: () => this.ships.river, input: this.input, player: this.player, ground: (x, z) => this.world.terrain.heightAt(x, z),
      canBoard: () => this.player.active && !this.player.inVehicle && !this.cameraController.isFreeFly && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && !this.anyJetRiding,
      prompt: (t) => this.ridePrompt.set(t), toast: (t, ms) => this.toast.show(t, ms ?? 3000),
      onRide: (on) => (on ? this.orbit.setTarget(this.player, 45, 15, 180) : this.orbit.setTarget(this.player, Config.orbit.distance, Config.orbit.minDistance, Config.orbit.maxDistance)),
    });
    this.lakeTree = new LakeTree(this.world.root, this.world.terrain);

    this.birds = new BirdManager(this.world.root, this.world.terrain, this.world.seed.value);
    this.animals = new AnimalManager(this.world.root, this.world.terrain, this.world.seed.value);
    this.garrison = new ArmyGarrison({ terrain: this.world.terrain, people: this.people, vehicles: this.vehicles, helis: this.helis, playerWorld: (out) => this.controlledWorld(out) });
    this.fishing = new Fishing({
      root: this.world.root, terrain: this.world.terrain, playerModelRoot: this.player.model.root, origin: () => this.world.origin.origin,
      lure: (x, z) => this.animals.lureAt(x, z), catchFish: (x, z) => this.animals.catchFish(x, z), notify: (t) => this.toast?.show(t, 3200),
    });
    this.voice = new VoiceManager(new Subtitles(container));
    this.streetVoices = new StreetVoices({
      people: () => this.people.onFoot,
      player: () => this.world.playerWorld,
      busy: () => this.voice.busy,
      muted: () => this.voice.isMuted,
      show: (t) => this.toast?.show(t, 2800),
    });
    this.emergency = new EmergencyServices({
      vehicles: this.vehicles, people: this.people, terrain: this.world.terrain, root: this.world.root,
      playerWorld: (out) => this.controlledWorld(out), toast: (t, ms) => this.toast?.show(t, ms ?? 2600),
      hospital: { x: -1876, z: 2428 }, // Shaheed Ziaur Rahman Medical College
      origin: () => this.world.origin.origin,
    });
    bootMark('boats');
    this.trainAnnouncer = new TrainAnnouncer(this.trains.fleet, this.rail, (key, text) => this.voice.speakAnnouncement(key, text));
    this.helicopterBombs = new HelicopterBombs({ scene: this.scene, input: this.input, origin: this.world.origin, terrain: this.world.terrain, people: this.people, vehicles: this.vehicles, effects: this.combat.effects, explosions: this.explosions, getPilot: () => this.helis.pilot, camera: this.camera });
    this.police.setHelicopters(this.helis);
    this.tankCannon = new TankCannon({
      scene: this.scene, camera: this.camera, input: this.input, orbit: this.orbit, physics, origin: this.world.origin,
      terrain: this.world.terrain, people: this.people, vehicles: this.vehicles, explosions: this.explosions,
    });
    // a war tank is parked next to the helicopter (F to get in; left mouse button fires the cannon)
    const tk = this.fleetSlot(14.5, 0, 0);
    this.vehicles.setTankHome(tk.x, tk.z, tk.yaw);
    // one parked, driverless copy of every road vehicle waits in the EVLAB PARKING lot (F to get in): the small ones nose-in to the road
    // (row A), the bus along the road behind them (row B)
    // 2026-11-21: the fleet stands at X -308 Z -67, noses to the J1-S 8-lane road (ONE row, all nose to the road: 6 small vehicles, bus, tank; the helicopter a bit apart at the end). Rows behind it ran into the mall glass wall (mall is only ~20 m away).
    const park = (spec: typeof SEDAN, lat: number, back: number, turn: number) => ({ spec, ...this.fleetSlot(lat, back, turn) });
    this.vehicles.setParked([
      park(RICKSHAW, -20, 0, 0), park(AUTO, -15.5, 0, 0),
      park(SEDAN, -11, 0, 0), park(JEEP, -6.5, 0, 0), park(HYPERCAR, -2, 0, 0), park(EVHYPAR, 2.5, 0, 0),
      park(BUS, 8, 0, 0),
    ]);
    // REAL ambulances (hospital, clinic) and police cars (thana) parked in front of the original buildings; built only while the player is within 160 m
    this.vehicles.addParkedNear(emergencySpots().map((e) => ({ spec: e.spec, x: e.x, z: e.z, yaw: e.yaw, body: e.body, decorate: e.police ? addPoliceLivery : undefined })), 160);
    bus.on('camera:locked', ({ locked }) => this.hud.setLocked(locked));

    bootMark('vehicles parked');
    // --- settings menu: everything that used to clutter the screen can be switched on here ---
    this.waterFx = new WaterFX({
      root: this.world.root,
      camera: this.camera,
      terrain: this.world.terrain,
      terrainMaterials: this.world.terrainMaterials,
      environment: this.environment,
      water: this.world.water,
      container,
      pxHeight: () => this.renderer.domElement.height,
    });
    this.waterFx.setQuality(this.hudSettings.values.waterQuality);
    this.weather = new WeatherSystem({
      scene: this.scene,
      environment: this.environment,
      water: this.world.water,
      dayLen: (Config.environment.dayNight.dayMinutes + Config.environment.dayNight.nightMinutes) * 60,
      groundAt: (x, z) => this.world.terrain.heightAt(x, z),
    });
    this.oxygenHud = new OxygenHUD(container);
    this.settingsMenu = new SettingsMenu(
      container,
      {
        getTimeMode: () => this.environment.timeMode,
        setTimeMode: (m) => this.setTimeMode(m),
        getMuted: () => this.voice.isMuted,
        setMuted: (m) => this.setMuted(m),
        getMapZoom: () => this.minimap.zoomLevel,
        setMapZoom: (z) => this.setMapZoom(z),
        getDebug: () => this.debug.isVisible,
        setDebug: (on) => this.debug.setVisible(on),
        getPerf: () => this.perf.isVisible,
        setPerf: (on) => this.perf.setVisible(on),
        getShadow: () => ({ choice: this.shadows.choice, level: this.shadows.level }),
        setShadow: (c) => {
          this.shadows.setChoice(c);
          this.toast?.show(`🌑 ছায়া: ${c === 'auto' ? `অটো (এখন ${SHADOW_NAMES_BN[this.shadows.level]})` : SHADOW_NAMES_BN[this.shadows.level]}`, 2600);
        },
        getGold: () => this.economy.balance,
      },
      this.hudSettings,
      this.renderer.domElement,
    );
    // EXPORT: GIS layers (shapefile / GeoJSON) and a 3D file (glb / obj) of the area around the camera; button next to the settings gear (src/export)
    this.exportPanel = new ExportPanel(container, {
      terrain: this.world.terrain,
      scene: this.scene,
      cameraPos: () => this.camera.position,
      cameraWorld: () => this.world.playerWorld,
      lockTarget: this.renderer.domElement,
    });
    this.photo360 = new Photo360(container, {
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      getTimeMode: () => this.environment.timeMode,
      setTimeMode: (m) => this.environment.setTimeMode(m),
      toast: (t, ms) => this.toast.show(t, ms ?? 3000),
      lockTarget: this.renderer.domElement,
    });
    this.videoRecorder = new VideoRecorder(container, {
      source: () => this.renderer.domElement,
      toast: (t, ms) => this.toast.show(t, ms ?? 3000),
      lockTarget: this.renderer.domElement,
    });
    this.hudSettings.onChange(() => this.applyHudOptions());
    this.applyHudOptions();
    this.minimap.setZoom(this.hudSettings.values.mapZoom);
    if (this.hudSettings.values.muted) this.setMuted(true);

    window.addEventListener('resize', this.onResize);
    this.loop = new GameLoop(this.time, this.fixedUpdate, this.render);
    this.loop.maxFps = Q.fpsCap;
    // WebGL context lost (iOS memory pressure, GPU reset): stop drawing, show a message, restart when the browser gives the context back
    this.ctxGuard = new ContextGuard(this.renderer.domElement, container, () => this.loop.stop(), () => {
      if (this.started && !document.hidden) this.loop.start();
    });
    // tab hidden / screen locked: no simulation, no drawing, audio and voice paused
    this.unbindVisibility = bindVisibility(
      () => this.loop.stop(),
      () => {
        if (this.started && !this.ctxGuard.isLost) this.loop.start();
      },
    );
    bootMark('settings menu + loop setup');
    this.applyRenderScale(); // the preset's pixel-ratio cap and pixel budget
  }

  /** One model of every vehicle and person type, kept alive on purpose: disposing them would let three drop the compiled shader programs again. */
  private warmModels: { dispose(): void }[] = [];

  /**
   * Compiles the shaders of every vehicle and person type (and of the world) while the splash is still showing, so the first car or
   * pedestrian that comes into view does not freeze the game for a moment. Only an optimisation: a failure is ignored.
   */
  async warmUp(): Promise<void> {
    const group = new THREE.Group();
    for (const spec of Object.values(SPECS)) {
      const m = new VehicleModel(spec);
      this.warmModels.push(m);
      group.add(m.root);
    }
    group.add(new PersonModel(ENGINEER_LOOK).root); // people share their materials / geometry: nothing to dispose
    this.scene.add(group);
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
      bootMark('shader warm-up (compileAsync)');
    } catch (e) {
      console.warn('[Our Bogura] shader warm-up skipped:', e);
    } finally {
      this.scene.remove(group);
    }
  }

  /** Resolves when the terrain around the player is in (or after `timeoutMs`): the splash waits for it so the first picture is not an empty field. */
  firstChunksReady(minChunks = 9, timeoutMs = 12000): Promise<void> {
    return new Promise((resolve) => {
      const t0 = performance.now();
      const poll = (): void => {
        const ch = this.world.chunks;
        if (ch.loadedCount >= minChunks || (ch.loadedCount > 0 && ch.pendingCount === 0) || performance.now() - t0 > timeoutMs) resolve();
        else window.setTimeout(poll, 150);
      };
      poll();
    });
  }

  start(): void {
    this.bus.emit('engine:ready', undefined);
    this.started = true;
    if (!document.hidden) this.loop.start();
    const tierName = { low: 'নিচু', medium: 'মাঝারি', high: 'উঁচু' }[Q.tier];
    this.toast.show(`⚙️ গ্রাফিক্স: ${tierName}${currentChoice() === 'auto' ? ' (অটো)' : ''} · Tab চেপে সেটিংস থেকে বদলানো যায়`, 4200);
  }

  /** 60 Hz. Physics (and later vehicle/AI logic) only. */
  private fixedUpdate = (dt: number): void => {
    this.ships.fixedUpdate(dt); // before the player: the ship carries whoever stands on it
    this.player.fixedUpdate(dt);
    this.traffic.fixedUpdate(dt);
    this.trains.fixedUpdate(dt);
    this.trainPhysics.fixedUpdate(dt, this.world.playerWorld.x, this.world.playerWorld.z);
    this.police.fixedUpdate(dt, this.controlledWorld(this.tmpPoliceFocus));
    this.vehicles.fixedUpdate(dt);
    this.helis.fixedUpdate(dt);
    this.boats.fixedUpdate(dt);
    this.physics.step();
    this.player.afterStep();
    this.vehicles.afterStep();
    this.helis.afterStep();
    this.boats.afterStep();
    this.checkTrainContacts();
  };

  /** Once per rendered frame. Order matters: input -> camera -> world streaming -> draw. */
  private render = (dt: number, alpha: number): void => {
    this.perf.frame(dt);
    if (this.renderQuality === 0) {
      // auto shadows react first (they are the cheapest thing to give up); the picture resolution only when the shadows are already off
      this.shadows.sample(dt, Q.fpsCap || 60);
      if (this.shadows.atFloor) this.dynRes.sample(dt);
      this.slowWatch?.sample(dt, this.shadows.level === 'off' && this.dynRes.scale <= Q.minScale + 0.001);
    }
    if (this.input.touchEnabled) {
      // mobile: pick the on-screen layout (joystick / steering wheel + pedals / flight buttons ...)
      const drv = this.vehicles.driver;
      const mode = this.cameraController.isFreeFly ? 'fly'
        : drv ? 'car'
        : this.helis.pilot || this.anyJetRiding ? 'air'
        : this.boats.skipper ? 'boat'
        : this.trainRider.riding || this.planeRider.riding ? 'ride'
        : 'foot';
      this.input.setTouchMode(mode, { amphibious: !!drv?.spec.amphibious, tank: drv?.spec.look.kind === 'tank' });
    }
    if (this.input.wasPressed('F3')) this.debug.toggle();
    if (this.input.wasPressed('F2')) this.perf.toggle();
    if (this.input.wasPressed('F9')) this.videoRecorder.toggle(); // video recorder panel / stop (the toolbar 🎥 button does the same)
    if (this.input.wasPressed('F8')) this.photo360.toggle(); // 360 degree photo panel (the toolbar camera button does the same)
    if (this.input.wasPressed('KeyM')) this.setMuted(!this.voice.isMuted);
    if (this.input.wasPressed('Tab')) this.settingsMenu.toggle(); // the settings menu (the gear button does the same)
    if (this.input.wasPressed('Digit1')) this.world.terrainMaterials.setWireframe(!this.world.terrainMaterials.isWireframe);
    if (this.input.wasPressed('Digit2')) this.world.terrainMaterials.setLodColors(!this.world.terrainMaterials.isLodColors);
    if (this.input.wasPressed('Digit4')) this.railDebug.toggle();
    if (this.input.wasPressed('Digit5')) this.plotLayer.toggle(); // city plots (green = plot, grey = tiny leftover)
    if (this.input.wasPressed('Digit3')) this.roadCentre.toggle(); // Road Central Line debug layer (planned centrelines, not roads)
    // \ : time mode: day-night cycle -> always night -> always day (the settings menu has buttons for the same)
    if (this.input.wasPressed('Backslash')) {
      const order: TimeMode[] = ['cycle', 'night', 'day'];
      this.setTimeMode(order[(order.indexOf(this.environment.timeMode) + 1) % order.length]);
    }

    // V: switch between the player camera and the free-fly debug camera. T (free-fly): bring the player here.
    // N while swimming: a speedboat comes and the player is behind the wheel (no menu)
    if (this.input.wasPressed('KeyN') && this.player.swimming && !this.player.inVehicle && !this.vehicleMenu.isOpen) {
      const err = this.callSpeedboat();
      if (err) this.toast.show(err, 4000);
    }
    this.input.enterAsF = !this.race.startPromptShown; // Enter = F (get in / out), except at the race start where Enter starts the race
    if (!(this.bogRider?.handleKeys() ?? false) && !this.shipPilot.handleKeys() && !this.trainRider.handleKeys() && !this.playerJet.handleKeys() && !this.playerPlane.handleKeys() && !this.planeRider.handleKeys() && !this.boats.handleKeys() && !this.helis.handleKeys()) this.vehicles.handleKeys();
    // P (while driving): camera at the driver's real eye position, P again: back to the chase camera. P (on foot): the player's own eyes (first person), P again: back to the orbit camera
    if (this.input.wasPressed('KeyP')) {
      if (this.fpActive) this.setFirstPerson(false);
      else if (this.vehicles.driver || this.cameraController.isDriverView) this.setDriverView(!this.cameraController.isDriverView);
      else if (this.canFirstPerson()) this.setFirstPerson(true);
    }
    // C (on a train): next passenger camera. ` (Backquote): render quality normal / high / 4K
    if (this.trainRider.riding && this.cameraController.isTrainView && this.input.wasPressed('KeyC')) this.toast.show('🎥 ' + TRAIN_VIEW_NAMES[this.trainCam.next()], 2200);
    if (this.input.wasPressed('Backquote')) this.cycleRenderQuality();
    if (this.cameraController.isDriverView && (!this.vehicles.driver || this.cameraController.isFreeFly || this.helis.pilot || this.boats.skipper)) this.setDriverView(false);
    // first person ends by itself in any vehicle (heli, boat, train, plane, car), in free-fly, while swimming and while the ground loads: you come back to the orbit camera (P again to return)
    if (this.fpActive && !(this.cameraController.isFirstPerson && this.canFirstPerson())) {
      const swam = this.player.active && !this.player.inVehicle && this.player.swimming;
      this.setFirstPerson(false);
      if (swam) this.toast.show(bn.camera.firstPersonSwim, 2600);
    }
    if (this.input.wasPressed('KeyV') && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && !this.planeRider.riding && !this.anyJetRiding) this.toggleFreeFly();
    if (this.cameraController.isFreeFly && this.input.wasPressed('KeyT')) {
      this.world.origin.toWorld(this.camera.position, this.tmpVec);
      this.player.teleportTo(this.tmpVec);
      this.toggleFreeFly();
    }

    // ; (semicolon): go to the army camp (on foot only): you stand just inside the main gate
    if (this.input.wasPressed('Semicolon') && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && !this.planeRider.riding && !this.anyJetRiding && !this.cameraController.isFreeFly) {
      const g = this.army.spawns.gate;
      this.player.teleportTo(this.tmpVec.set(g.x, this.world.terrain.army.floorY + 3, g.z));
    }

    // J: go to the airport (on foot only): stand next to the helipad, the terminal and the runway are right there
    if (this.input.wasPressed('KeyJ') && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && !this.planeRider.riding && !this.anyJetRiding && !this.cameraController.isFreeFly) {
      // Our Bogura: in front of the terminal, the passenger jet you can fly is at gate 0, the fighter jet on the military apron to the east
      const c = this.airplanes.airport('old').curb;
      this.player.teleportTo(this.tmpVec.set(c.x, this.world.terrain.airport.floorY + 3, c.z));
      this.toast.show('✈ বিমানবন্দর: সামনে যাত্রীবাহী বিমান (F), পূর্ব দিকে সামরিক এপ্রনে ফাইটার জেট', 4500);
    }

    // ' (apostrophe): go to the SEA AIRPORT (on foot only): you stand in front of the terminal, the shuttle airliner and the fighters are right there
    if (this.input.wasPressed('Quote') && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && !this.planeRider.riding && !this.anyJetRiding && !this.cameraController.isFreeFly) {
      const c = this.airplanes.airport('sea').curb;
      this.player.teleportTo(this.tmpVec.set(c.x, this.world.terrain.airportSea.floorY + 3, c.z));
    }

    // L: go to the safari park (on foot only): deer herds, tigers and lions hunt there; fish live in every river, lake and the sea
    if (this.input.wasPressed('KeyL') && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper && !this.trainRider.riding && !this.planeRider.riding && !this.anyJetRiding && !this.cameraController.isFreeFly) {
      const sp = this.animals.safariPark;
      this.player.teleportTo(this.tmpVec.set(sp.x, this.world.terrain.heightAt(sp.x, sp.z) + 3, sp.z));
    }

    this.player.update(dt, alpha);
    this.trainRider.update(dt); // a passenger moves with the seat of the train (after the trains moved, before the camera)
    setTrainViewer(this.camera.position.x + this.world.origin.origin.x, this.camera.position.z + this.world.origin.origin.z); // saloons are only drawn near the camera
    this.airplanes.update(dt);
    this.planeRider.update(); // a passenger moves with the seat of the plane (after the planes moved, before the camera)
    this.playerPlane.update(dt);
    this.playerJet.update(dt); // the jet the player flies (after the planes, before the camera)
    this.vehicles.update(alpha, this.world.playerWorld, dt);
    this.explosions.update(dt);
    this.treeDestruction.update(dt);
    this.lakeTree.update(performance.now() / 1000);
    this.busStops.update(dt, this.world.playerWorld);
    this.busStops.place();
    this.trafficSignals.now = this.time.elapsed;
    this.trafficLights.update();
    this.checkRedLight();
    this.economy.update(this.time.elapsed);
    this.jobs.update(dt);
    this.extras.update(dt, this.world.playerWorld);
    this.people.update(dt, this.world.playerWorld);
    this.traffic.update(dt, this.world.playerWorld);
    this.helis.update(dt, alpha, this.world.playerWorld);
    this.boats.update(dt, alpha, this.world.playerWorld);
    this.ships.update(dt, alpha, this.world.playerWorld);
    this.shipPilot.update(dt);
    this.helicopterBombs.update(dt);
    const canShoot = this.player.active && !this.cameraController.isFreeFly && this.input.gameplayActive && this.player.ready && !this.player.swimming;
    this.mall.update(dt);
    this.library.update(this.time.elapsed);
    this.protoBuilding.update();
    this.placedBuildings.update();
    this.fillBuildings.update();
    this.buildingInteract.update(dt);
    this.airport.update();
    this.airportSea.update();
    this.army.update();
    this.garrison.update(dt);
    this.streetVoices.update(dt);
    this.emergency.update(dt);
    if (this.bogTrains) {
      const cx = this.camera.position.x + this.world.origin.origin.x, cz = this.camera.position.z + this.world.origin.origin.z;
      this.bogTrains.update(dt, cx, cz);
      this.bogRider?.update(dt); // after the trains moved: walk inside / drive, the player moves with the car
    }
    this.farm.update(dt);
    this.combat.update(dt, canShoot && !this.vehicles.playerTank && !this.mall.inside); // in the tank the left mouse button fires the cannon instead
    this.tankCannon.update(dt, canShoot && !this.mall.inside);
    this.police.update(dt, this.controlledWorld(this.tmpPoliceFocus), this.time.elapsed);
    {
      // Suprim in submarine mode: the camera follows it under the water (under-water view: blue fog, light shafts) instead of staying above the surface
      const dv = this.vehicles.driver;
      const diving = !!dv && !!dv.spec.amphibious && dv.mode === 'dive' && dv.depth > 1.6;
      this.orbit.allowUnderwater = (this.player.active && !this.player.inVehicle && this.player.swimming) || diving;
      if (diving && this.orbit.elevation > 0.1) this.orbit.elevation += (0.1 - this.orbit.elevation) * Math.min(1, 3 * dt);
    }
    this.cameraController.update(dt);
    if (this.fpActive && this.cameraController.isFirstPerson) this.player.setLookFacing(this.firstPerson.heading); // the body faces where the eye looks
    {
      // RAIN: clouds, falling rain, wet ground, sea storm (BEFORE the world / water / environment update); people and the player open umbrellas
      const shelter = this.mall.inside ? 1 : this.trainRider.riding ? 0.7 : 0;
      this.weather.update(dt, this.time.elapsed, this.camera, this.world.origin.origin.x, this.world.origin.origin.z, this.renderer.domElement.height, shelter);
      this.people.setRain(this.weather.intensity);
      CabinState.rain = this.weather.intensity; // wipers sweep while it rains
      this.player.model.setSunglasses(this.environment.lampOn < 0.4 && !this.mall.inside); // sunglasses by day only
      this.player.model.setUmbrella(this.weather.umbrellaWanted && this.hudSettings.values.rainUmbrella && this.player.active && !this.player.inVehicle && !shelter);
    }
    this.world.update(dt, this.time.elapsed, this.camera, this.cameraController.isFreeFly);
    this.birds.update(dt, this.time.elapsed, this.world.playerWorld);
    this.animals.update(dt, this.time.elapsed, this.world.playerWorld);
    {
      const o = this.world.origin.origin, c = this.camera.position;
      const lx = c.x + o.x, ly = c.y + (o.y ?? 0), lz = c.z + o.z;
      this.callRight.setFromMatrixColumn(this.camera.matrixWorld, 0);
      this.animalCalls.update(dt, lx, ly, lz, this.callRight.x, this.callRight.z, this.environment.hours, this.animals.animals,
        (fn) => this.birds.forEachNear(lx, ly, lz, 160, fn));
      // nature bed: every 2 s look for water and town around the listener
      this.natureCheck -= dt;
      if (this.natureCheck <= 0) {
        this.natureCheck = 2;
        let wet = false;
        for (let k = 0; k < 6 && !wet; k++) {
          const a = (k / 6) * Math.PI * 2;
          this.world.terrain.sample(lx + Math.cos(a) * 45, lz + Math.sin(a) * 45, this.natureSample);
          const sw = this.natureSample as unknown as { h: number; water: number };
          if (!Number.isNaN(sw.water) && sw.water - sw.h > 0.3) wet = true;
        }
        this.natureWet = wet;
        let tn = 0;
        if (Config.bogura.enabled) for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; if (townBuiltAt(lx + Math.cos(a) * 40, lz + Math.sin(a) * 40, 4)) tn++; }
        this.natureTown = tn / 8;
      }
      this.nature.update(dt, this.environment.hours, {
        indoor: this.mall.inside || this.library.inside,
        inVehicle: this.player.inVehicle || !!this.vehicles.driver || !!this.helis.pilot || this.anyJetRiding || this.trainRider.riding || this.planeRider.riding,
        rain: this.weather.intensity,
        nearWater: this.natureWet,
        town: this.natureTown,
      });
    }
    if (this.input.wasPressed('KeyK')) this.fishing.press(!this.player.inVehicle && !this.player.swimming && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper);
    if (this.fishing.active && (this.player.horizSpeed > 1.5 || this.player.inVehicle || this.player.swimming)) this.fishing.stop();
    this.fishing.update(dt, this.time.elapsed);
    if (this.input.wasPressed('KeyU')) {
      // U = full-screen map (wheel zoom, wheel-click move); Shift+U = the old minimap zoom cycle (N = the vehicle menu)
      if (this.input.isDown('ShiftLeft') || this.input.isDown('ShiftRight')) this.setMapZoom((this.minimap.zoomLevel + 1) % 4);
      else this.minimap.toggleFull();
    }
    {
      const ms = this.mapState(); // `me` = what you control (on foot, car, helicopter, boat): missions use the same position as the map
      ms.missions = this.race.pins();
      {
        // CAR RACE: the race Jeep never runs out of fuel; the race needs to know where you are and whether you still sit in the Jeep
        const rd = this.vehicles.driver;
        const inJeep = rd !== null && rd === this.raceJeep && rd.state === 'ok';
        if (rd && inJeep && this.race.active) rd.energy = 1;
        const racers = this.raceCars.map((v) => {
          v.getWorldPosition(this.tmpA);
          return { x: this.tmpA.x, z: this.tmpA.z };
        });
        if (rd && inJeep && this.race.active) {
          // a racer far ahead of the player waits for him (a car more than ~300 m from the player would freeze)
          const mine = this.race.remaining(ms.me.x, ms.me.z);
          const cap = Math.max(18, rd.forwardSpeed * 1.05);
          this.raceCars.forEach((v, i) => {
            if (v.ai) v.ai.speedCap = mine - this.race.remaining(racers[i].x, racers[i].z) > 170 ? cap : undefined;
          });
        }
        this.race.update(dt, { x: ms.me.x, z: ms.me.z, enter: this.input.gameplayActive && this.input.wasPressed('Enter'), inRaceJeep: inJeep, racers });
      }
      this.minimap.update(dt, ms);
      if (this.coordHud) {
        if (this.input.wasPressed('F4')) this.coordHud.toggle();
        this.player.getWorldPosition(this.coordPos);
        this.coordHud.update(dt, this.coordPos);
      }
    }
    this.updateAreaLabel();
    this.railPhysics.update(dt, this.world.playerWorld.x, this.world.playerWorld.z);
    this.portPhysics.update(dt, this.world.playerWorld.x, this.world.playerWorld.z);
    this.trains.update(this.world.playerWorld.x, this.world.playerWorld.z);
    this.updateTrainSignalsUi(this.world.playerWorld.x, this.world.playerWorld.z);
    this.hud.setLoading(this.player.active && !this.player.inVehicle && !this.player.ready);
    {
      // water: under-water look, sea floor and its life, bubbles, breath bar (BEFORE the environment applies fog / light)
      const P = Config.player;
      this.player.getWorldPosition(this.waterFocus);
      this.waterFx.update(dt, this.time.elapsed, this.waterFocus);
      if (this.player.headUnder) this.waterFx.diverBubbles(dt, this.waterFocus.x, this.waterFocus.y + 0.7, this.waterFocus.z, this.player.horizSpeed > 2 ? 1.6 : 1);
      const unlimited = this.hudSettings.values.infiniteOxygen;
      this.oxygenHud.update(this.player.oxygen, this.player.headUnder || this.player.oxygen < 0.995, unlimited);
      const drown = unlimited ? 0 : this.player.oxygen <= 0 ? Math.min(1, this.player.drownTime / P.drownGrace) : this.player.headUnder && this.player.oxygen < 0.18 ? ((0.18 - this.player.oxygen) / 0.18) * 0.35 : 0;
      this.waterFx.setDrowning(drown);
    }
    this.environment.update(this.camera, dt);
    {
      const lamp = this.environment.lampOn;
      const fov = this.camera.fov;
      const px = this.renderer.domElement.height;
      this.streetLights.update(lamp, fov, px);
      this.j1Masts.update(lamp);
      this.stationPhysics.update(dt, this.world.playerWorld.x, this.world.playerWorld.z);
      this.roadSignPhysics.update(dt, this.world.playerWorld.x, this.world.playerWorld.z);
      this.ringStructurePhysics.update(dt, this.world.playerWorld.x, this.world.playerWorld.z);
      this.buildingPhysics.update(dt, this.world.playerWorld.x, this.world.playerWorld.z);
      this.stationStructures.update(this.world.playerWorld.x, this.world.playerWorld.z, lamp); // builds the near sites, frees the far ones; canopy lights, kiosk windows, price displays and signs follow the day / night
      NightLamps.on = lamp; // vehicle headlights / tail lights
      this.lighthouseLight?.update(lamp, this.time.elapsed, fov, px);
    }

    this.debug.update(dt, () => ({
      fps: this.time.fps,
      frameMs: this.time.frameMs,
      fixedSteps: this.time.fixedSteps,
      world: this.world.playerWorld,
      origin: this.world.origin.origin,
      chunk: this.world.playerChunk,
      loadedChunks: this.world.chunks.loadedCount,
      pendingChunks: this.world.chunks.pendingCount,
      lodCounts: this.world.chunks.lodCounts(),
      physicsBodies: this.physics.bodyCount,
      physicsColliders: this.physics.colliderCount,
      rivers: this.world.terrain.rivers.stats.sources,
      riverKm: this.world.terrain.rivers.stats.lengthM / 1000,
      lakes: this.world.terrain.lakes.count,
      ponds: this.world.terrain.lakes.pondCount,
      waterfalls: this.world.terrain.rivers.stats.waterfalls,
      groundHeight: this.world.terrain.heightAt(this.world.playerWorld.x, this.world.playerWorld.z),
      wireframe: this.world.terrainMaterials.isWireframe,
      lodColors: this.world.terrainMaterials.isLodColors,
      cameraSpeed: this.cameraController.freeFly.speed,
      freeFly: this.cameraController.isFreeFly,
      playerState: this.player.state,
      playerSpeed: this.player.horizSpeed,
      waterDepth: this.player.waterDepth,
      highwayKm: this.world.terrain.roads.stats.highwayKm,
      localKm: this.world.terrain.roads.stats.localKm,
      bridges: this.world.terrain.roads.stats.bridges,
      culverts: this.world.terrain.roads.stats.culverts,
      junctions: this.world.terrain.roads.stats.junctions,
      surface: this.world.terrain.roads.surfaceAt(this.world.playerWorld.x, this.world.playerWorld.z),
      roadLines: false,
      railLines: this.railDebug.visible,
      signs: { total: 0, faces: 0, visible: 0, painted: 0, textures: 0, solids: 0, bodies: 0 },
      people: this.people.count,
      cars: this.vehicles.vehicles.length,
      aiCars: this.traffic.aiCount,
    }));

    // the few road mirrors nearest to the camera draw the real scene (a small extra render each, before the main picture)

    this.detailCull.update(dt, this.camera.position); // PHONE PERF: small parts of far cars / buses not drawn
    updateTreeLod(this.camera.position); // PHONE PERF: near trees detailed, far trees in the same near chunks cheap
    const shadowEvery = this.shadows.interval;
    if (shadowEvery > 1) {
      // low shadow level: the sun shadow map is redrawn only every n-th frame (the shadow box still follows the camera in texel steps)
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = this.shadowTick++ % shadowEvery === 0;
    } else if (!this.renderer.shadowMap.autoUpdate) {
      this.renderer.shadowMap.autoUpdate = true; // back to every frame (medium / high)
      this.shadowTick = 0;
    }
    this.renderer.render(this.scene, this.camera);
    this.videoRecorder.onFrame(performance.now()); // video recorder: copies this frame (no-op while not recording)
    this.perf.update(dt); // after the draw: renderer.info holds this frame's numbers
    this.input.endFrame();
  };

  /** World position -> screen pixels, for the enter-icons. */
  private project = (world: THREE.Vector3): { x: number; y: number } | null => {
    this.world.origin.toLocal(world, this.tmpA);
    this.tmpA.project(this.camera);
    if (this.tmpA.z < -1 || this.tmpA.z > 1) return null;
    return { x: (this.tmpA.x * 0.5 + 0.5) * this.container.clientWidth, y: (-this.tmpA.y * 0.5 + 0.5) * this.container.clientHeight };
  };

  /**
   * Distance focus for show/hide + lazy build of buildings, sites, airports, farms ... .
   * While the player sits in a car / helicopter / boat the capsule (Player.render) stays FROZEN where he got in,
   * so a manager that used player.getWorldPosition() thought he was still far away: far buildings stayed hidden
   * (white box / nothing) until he stepped out. This follows the controlled vehicle instead. Safe to call during construction.
   */
  private focusWorld(out: THREE.Vector3): THREE.Vector3 {
    const heli = this.helis?.pilot;
    if (heli) return heli.getWorldPosition(out);
    const boat = this.boats?.skipper;
    if (boat) return boat.getWorldPosition(out);
    const vehicle = this.vehicles?.driver;
    return vehicle ? vehicle.getWorldPosition(out) : this.player.getWorldPosition(out);
  }

  private controlledWorld(out: THREE.Vector3): THREE.Vector3 {
    const heli = this.helis?.pilot;
    if (heli) return heli.getWorldPosition(out);
    const boat = this.boats?.skipper;
    if (boat) return boat.getWorldPosition(out);
    const vehicle = this.vehicles.driver;
    return vehicle ? vehicle.getWorldPosition(out) : this.player.getWorldPosition(out);
  }

  /** STAGE 15 / Step 6: signal lamps, station board (HUD) and the player position for the announcements. */
  private updateTrainSignalsUi(px: number, pz: number): void {
    this.trainAnnouncer.setPlayer(px, pz);
    this.signalLayer.update(px, pz);
    this.stationSigns.update(this.camera.position.x + this.world.origin.origin.x, this.camera.position.z + this.world.origin.origin.z);
    this.roadSigns.update(this.camera.position.x + this.world.origin.origin.x, this.camera.position.z + this.world.origin.origin.z);
    this.centralPark.update(this.camera.position.x + this.world.origin.origin.x, this.camera.position.z + this.world.origin.origin.z);
    if (this.bogAreas) {
      const bx = this.camera.position.x + this.world.origin.origin.x, bz = this.camera.position.z + this.world.origin.origin.z;
      this.bogAreas.update(bx, bz);
      this.bogRoads!.update(bx, bz);
      if (this.roadCentre instanceof BoguraRoadLabels) this.roadCentre.update(bx, bz);
      this.bogRail!.update(bx, bz);
      this.bogLand?.update(bx, bz);
      void ensureRoadLift(bx - 600, bz - 600, bx + 600, bz + 600); // raised roads near the player: heightAt (AI cars, people, props) sees the embankments
    }
    this.hkGarden.update(this.camera.position.x + this.world.origin.origin.x, this.camera.position.z + this.world.origin.origin.z);
    const board = this.trainBoard.update(px, pz);
    this.hud.setTrainBoard(board ? formatBoard(board) : null);
  }

  /** STAGE 14 / 5B.2: who touches a train? The player (on foot) and every vehicle, as boxes. Only looked at when a train is within 300 m. */
  private checkTrainContacts(): void {
    const p = this.world.playerWorld;
    const list = this.trainEntities;
    list.length = 0;
    if (this.trains.anyNear(p.x, p.z, 300)) {
      if (this.player.active && !this.player.inVehicle) {
        this.player.getWorldPosition(this.tmpA); // the capsule centre
        list.push({ id: 'player', kind: 'player', obb: playerObb(this.tmpA.x, this.tmpA.y - Config.player.height / 2, this.tmpA.z, Config.player.radius, Config.player.height) });
      }
      for (const v of this.vehicles.vehicles) {
        let id = this.vehicleIds.get(v);
        if (id === undefined) {
          id = this.nextVehicleId++;
          this.vehicleIds.set(v, id);
        }
        v.getWorldPosition(this.tmpA);
        v.forwardVector(this.tmpB);
        list.push({ id: `vehicle-${id}`, kind: 'vehicle', obb: vehicleObb(this.tmpA.x, this.tmpA.y + (v.spec.colliderY ?? 0), this.tmpA.z, this.tmpB.x, this.tmpB.z, v.spec.half) });
      }
    }
    const hits = this.trainContacts.check(list);
    // CRASH FEEL: a moving train does not push a vehicle along like a wall: it throws it aside / ahead and wrecks it
    if (hits.length > 0) {
      const now = performance.now();
      for (const h of hits) {
        if (h.kind !== 'vehicle' || h.trainSpeed < 2.5) continue;
        for (const v of this.vehicles.vehicles) {
          if (`vehicle-${this.vehicleIds.get(v)}` !== h.entity) continue;
          if (now - (this.trainStruck.get(v) ?? -1e9) < 2500) break; // one strike per contact
          this.trainStruck.set(v, now);
          v.getWorldPosition(this.tmpA);
          const nx = -h.dirZ;
          const nz = h.dirX;
          const side = (this.tmpA.x - h.carX) * nx + (this.tmpA.z - h.carZ) * nz >= 0 ? 1 : -1;
          let px = h.dirX + nx * side * 0.7;
          let pz = h.dirZ + nz * side * 0.7;
          const pl = Math.hypot(px, pz) || 1;
          px /= pl; pz /= pl;
          v.blastPush(px, pz, Math.min(28, h.trainSpeed * 1.1 + 3));
          v.blast(Math.min(120, 35 + h.trainSpeed * 5), false);
          break;
        }
      }
    }
  }

  /** Everything the site map shows: where you are (on foot / in a car / in the helicopter) and the parked vehicles. */
  /** CAR RACE: put the player in the race Jeep on the start line (on foot, or already in a Jeep). False = not possible now (a message says why). */
  private beginRace(c: RaceCourse): boolean {
    const p = c.start;
    const vm = this.vehicles;
    const cur = vm.driver;
    if (cur && cur.spec.id !== 'jeep') {
      this.toast.show('The race is run in the race Jeep: get out of your vehicle first (F).', 3400);
      return false;
    }
    if (!cur && (this.helis.pilot || this.boats.skipper)) {
      this.toast.show('Leave the aircraft / boat first: the race is run in a Jeep.', 3400);
      return false;
    }
    if (cur) this.raceJeep = cur; // already in a Jeep: race in it
    else {
      const jeep = vm.summon(SPECS.jeep, p.x, p.z, Math.atan2(p.hx, p.hz), p.y);
      vm.enter(jeep);
      this.raceJeep = jeep;
    }
    // the 5 AI racers on the starting grid (they wait on the line until GO)
    this.clearRacers();
    this.raceCars = this.traffic.spawnRacers(c);
    if (this.raceCars.length === 0) this.toast.show('No AI racers this time (no road way from the start to the finish): race against the clock.', 3600);
    return true;
  }

  /** CAR RACE: the AI racers leave (race over or cancelled). */
  private clearRacers(): void {
    for (const v of this.raceCars) this.traffic.removeRacer(v);
    this.raceCars = [];
  }

  private mapState(): MapState {
    const toHeading = (fx: number, fz: number) => (((Math.atan2(fx, -fz) * 180) / Math.PI) + 360) % 360;
    const viewHeading = (((-this.orbit.yaw * 180) / Math.PI) % 360 + 360) % 360;
    let me: MapMarker;
    let view: number | null = null;
    const pilot = this.helis.pilot;
    const driver = this.vehicles.driver;
    const skipper = this.boats.skipper;
    if (skipper) {
      const t = skipper.telemetry();
      me = { x: t.x, z: t.z, heading: t.heading, kind: 'boat' };
    } else if (pilot) {
      const t = pilot.telemetry();
      me = { x: t.x, z: t.z, heading: t.heading, kind: 'heli' };
    } else if (driver) {
      driver.getWorldPosition(this.tmpA);
      driver.forwardVector(this.tmpB);
      me = { x: this.tmpA.x, z: this.tmpA.z, heading: toHeading(this.tmpB.x, this.tmpB.z), kind: 'car', ...mapSize(driver.spec.look.kind) };
    } else if (this.cameraController.isFreeFly) {
      const p = this.world.playerWorld;
      const h = (((-this.cameraController.freeFly.yaw * 180) / Math.PI) % 360 + 360) % 360;
      me = { x: p.x, z: p.z, heading: h, kind: 'foot' };
      view = h;
    } else {
      this.player.getWorldPosition(this.tmpA);
      me = { x: this.tmpA.x, z: this.tmpA.z, heading: viewHeading, kind: 'foot' };
      view = viewHeading;
    }
    const others: MapMarker[] = [];
    for (const v of this.vehicles.vehicles) {
      if (v === driver) continue;
      v.getWorldPosition(this.tmpA);
      v.forwardVector(this.tmpB);
      others.push({ x: this.tmpA.x, z: this.tmpA.z, heading: toHeading(this.tmpB.x, this.tmpB.z), kind: 'car', color: v.policeVehicle ? '#ef4444' : v.state === 'wrecked' ? '#222' : `#${v.spec.look.body.toString(16).padStart(6, '0')}`, ...mapSize(v.spec.look.kind) });
    }
    for (const h of this.helis.helis) {
      if (h === pilot) continue;
      const t = h.telemetry();
      others.push({ x: t.x, z: t.z, heading: t.heading, kind: 'heli' });
    }
    for (const b of this.boats.boats) {
      if (b === skipper) continue;
      const t = b.telemetry();
      others.push({ x: t.x, z: t.z, heading: t.heading, kind: 'boat' });
    }
    for (const t of this.trains.markers()) others.push({ x: t.x, z: t.z, heading: t.heading, kind: 'train' });
    this.world.origin.toWorld(this.camera.position, this.tmpVec);
    const camera = { x: this.tmpVec.x, y: this.tmpVec.y, z: this.tmpVec.z };
    return { me, camera, hours: this.environment.hours, viewHeading: view, others, stops: this.mapStops, stations: this.mapStations, mall: this.mall.position, library: this.library.position, building: this.protoBuilding.position, buildings: this.placedBuildings.markers };
  }

  /** The player's vehicle crossed a stop line while its light was red: a Gold fine (no police case). */
  private checkRedLight(): void {
    const v = this.vehicles.driver;
    const prev = this.redLightPrev;
    if (!v || v.state === 'wrecked') {
      prev.ok = false;
      return;
    }
    v.physWorld(this.redLightP);
    v.forwardVector(this.redLightF);
    const l = Math.hypot(this.redLightF.x, this.redLightF.z) || 1;
    const x = this.redLightP.x + (this.redLightF.x / l) * v.spec.half.z; // the front bumper
    const z = this.redLightP.z + (this.redLightF.z / l) * v.spec.half.z;
    if (prev.ok && Math.hypot(x - prev.x, z - prev.z) < 15) {
      const hit = this.trafficSignals.redLightCrossing(prev.x, prev.z, x, z, v.forwardSpeed);
      if (hit) this.economy.redLight();
    }
    prev.x = x;
    prev.z = z;
    prev.ok = true;
  }

  /**
   * Any vehicle had a crash. If it is the PLAYER'S vehicle (moving, not just parked and hit) and the crash was hard enough, look for the
   * other vehicle it hit: the nearest one that touches it. The Gold fine depends on the TYPE of that vehicle. A crash against a wall or a tree
   * (no vehicle next to it) is not a traffic accident and costs nothing.
   */
  private onVehicleCrash(v: Vehicle, dv: number, speed: number): void {
    this.jobs.onCrash(v, dv); // the cargo of the job truck takes damage
    this.extras.onCrash(v, dv); // a bump during a taxi ride lowers the fare
    if (v !== this.vehicles.driver) return;
    if (dv < GoldConfig.accidentMinDv || speed < GoldConfig.accidentMinSpeed) return;
    v.physWorld(this.crashA);
    const reachA = Math.max(v.spec.half.x, v.spec.half.z);
    let best: Vehicle | null = null;
    let bestGap = 2.2; // metres between the two hulls
    for (const o of this.vehicles.vehicles) {
      if (o === v) continue;
      o.physWorld(this.crashB);
      if (Math.abs(this.crashB.y - this.crashA.y) > 4) continue;
      const gap = Math.hypot(this.crashB.x - this.crashA.x, this.crashB.z - this.crashA.z) - reachA - Math.max(o.spec.half.x, o.spec.half.z);
      if (gap < bestGap) {
        bestGap = gap;
        best = o;
      }
    }
    if (best) this.economy.vehicleHit(best);
  }

  /** HUD chip: railway station area > planned city area > airport / seaport part > the world zone (the whole map has one). */
  private updateAreaLabel(): void {
    const p = this.world.playerWorld;
    if (this.mall.inside) {
      this.hud.setArea({ key: 'city-mall', name: 'সিটি মল', kind: 'শপিং সেন্টার', color: '#f97316' });
      return;
    }
    if (this.library.inside) {
      const sec = this.library.section;
      this.hud.setArea({ key: `city-library-${sec ?? ''}`, name: 'সিটি লাইব্রেরি', kind: sec ? `বইয়ের বিভাগ · ${sec}` : 'পাঠাগার', color: '#a16207' });
      return;
    }
    if (this.protoBuilding.inside) {
      this.hud.setArea({ key: 'proto-thana', name: 'থানা (প্রোটোটাইপ)', kind: 'পুলিশ স্টেশন', color: '#1d4ed8' });
      return;
    }
    const fld = this.farm.info(p.x, p.z);
    if (fld) {
      this.hud.setArea({ key: `farm-${fld.field.id}`, name: `কৃষি জমি — ${fld.crop}`, kind: fld.work ? `${fld.stage} · ${fld.work}` : fld.stage, color: '#84cc16' });
      return;
    }
    const st = this.rail.stationAt(p.x, p.z);
    if (st) {
      this.hud.setArea({ key: `rail-${st.id}`, name: bn.rail.station[st.id] ?? st.id, kind: `${bn.rail.stationArea} · ${bn.rail.stationKind[st.kind]}`, color: '#ffffff' });
      return;
    }
    const a = this.cityPlan.areaAt(p.x, p.z);
    if (a) {
      this.hud.setArea({
        key: a.id,
        name: bn.city.area[a.id] ?? a.id,
        kind: `${bn.city.site[a.site]} · ${bn.city.zone[a.kind]}`,
        color: ZONE_COLOR[a.kind],
      });
      return;
    }
    const w = getWorldZoneAt(p.x, p.z);
    this.hud.setArea({
      key: w.area ? w.area.id : w.id,
      name: w.area ? bn.worldZones.facility[w.area.id] ?? w.area.id : bn.worldZones.names[w.id] ?? w.id,
      kind: w.area ? bn.worldZones.names[w.id] : bn.worldZones.kind[w.kind],
      color: worldZoneHitColor(w),
    });
  }

  /** Quick buttons of the 0-key box (none yet: Bogura places come later). */
  private gotoPlaces(): { label: string; x: number; z: number; group?: string; after?: () => void; keys?: string }[] {
    if (!Config.bogura.enabled) return [];
    const ev = (k: string): { x: number; z: number } => { const p = evcPlaceOf(k); return p ? { x: p.X, z: -p.Y } : { x: 0, z: 0 }; };
    const G = 'গুরুত্বপূর্ণ জায়গা';
    const out: { label: string; x: number; z: number; group?: string; keys?: string }[] = [
      { label: 'সাতমাথা (শহরের কেন্দ্র)', x: -30, z: 10, keys: 'satmatha shatmatha town centre center shohor bogura' },
      { label: 'শহীদ জিয়াউর রহমান মেডিকেল হাসপাতাল', x: -1876, z: 2428, keys: 'hospital haspatal szmc medical shaheed ziaur rahman' },
      { label: 'বগুড়া রেলওয়ে স্টেশন', x: -630, z: -60, keys: 'railway station rail train station istishon' },
    ];
    try {
      const c = this.airplanes.airport('old').curb;
      out.push({ label: 'বগুড়া বিমানবন্দর (প্লেন, ফাইটার)', x: c.x, z: c.z, keys: 'airport biman bondor plane fighter erulia' });
    } catch { /* no old airport */ }
    const m = ev('airportMil'), a = ev('army'), ml = ev('mall'), lb = ev('library'), th = ev('thana');
    out.push(
      { label: 'সামরিক বিমানঘাঁটি', x: m.x, z: m.z + 60, keys: 'military airport air base biman ghati army jet' },
      { label: 'মাঝিরা সেনানিবাস (আর্মি ক্যাম্প)', x: a.x, z: a.z, keys: 'army camp cantonment majhira senanibash military' },
      { label: 'সিটি মল (বনানী)', x: ml.x, z: ml.z, keys: 'mall city mall market shopping banani' },
      { label: 'লাইব্রেরি ও এডওয়ার্ড পার্ক', x: lb.x, z: lb.z, keys: 'library edward park pathagar' },
      { label: 'পুলিশ লাইন্স থানা', x: th.x, z: th.z, keys: 'police thana police lines' },
      { label: 'যমুনা ঘাট (সারিয়াকান্দি, জাহাজ)', x: 20457, z: -5793, keys: 'jamuna ghat river nodi ship jahaj sariakandi kalitola' },
      { label: 'মহাস্থানগড়', x: -2976, z: -12530, keys: 'mahasthangarh mohasthan garh history' },
      { label: 'গোকুল মেধ (বেহুলার বাসর ঘর)', x: -520, z: -9015, keys: 'gokul medh behula basor ghor' },
    );
    return out.map((p) => ({ ...p, group: G }));
  }

  /** Put the boats on water: the nearest deep water to the spawn point, and the first big lake (if it is a different place). */
  /**
   * N menu: bring vehicle `id` (a road vehicle, the tank or 'heli') next to the player, nose the way the player faces. Returns a Bangla message
   * when it cannot be done (inside a building, driving, swimming...), null when the vehicle now stands there.
   */
  /** 0 key: take the walking player to world (x, z). Returns null when done, or a Bangla message. */
  private gotoPosition(x: number, z: number): string | null {
    const half = Config.world.size / 2;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !insidePlayable(x, z)) return Config.world.southSea.enabled ? `X আর Y মানচিত্রের ভেতরে হতে হবে (X ${PLAY_BOX.x0}..${PLAY_BOX.x1}, Y ${-PLAY_BOX.z1}..${-PLAY_BOX.z0}; দক্ষিণ সাগর Y ${-Config.world.southSea.z0} পর্যন্ত)।` : Config.bogura.enabled ? 'এই জায়গাটা বগুড়া জেলার বাইরে।' : `X আর Y দুটোই -${half} থেকে ${half}-এর মধ্যে হতে হবে।`;
    if (!this.player.ready) return 'একটু অপেক্ষা করুন — জায়গাটা এখনো লোড হচ্ছে।';
    // a little above the ground: the player drops down once the ground there has loaded (Player.teleportTo)
    const y = this.world.terrain.heightAt(x, z) + 3;
    this.player.teleportTo(new THREE.Vector3(x, y, z));
    this.toast.show(`📍 X ${Math.round(x)}, Y ${Math.round(-z)} এ পৌঁছে গেছেন`, 3000); // Y = north (Z is the height)
    return null;
  }

  /**
   * N while swimming (or "Speedboat" in the N menu): a new speedboat appears on the water next to the player.
   * Swimming: the player is put behind the wheel at once. On the shore: the boat is put on the nearest open water (within 120 m) and F gets in.
   */
  private callSpeedboat(): string | null {
    const m = bn.vehicleMenu;
    if (!this.player.ready) return m.notReady;
    if (this.player.inVehicle || this.vehicles.driver || this.helis.pilot || this.boats.skipper) return m.busyDriving;
    if (this.mall.inside) return m.busyInside;
    const pw = this.player.getWorldPosition(new THREE.Vector3());
    const yaw = this.orbit.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    if (this.player.swimming) {
      const boat = this.boats.callNear(pw.x, pw.z, fx, fz);
      if (!boat) return bn.boat.noWater;
      this.boats.board(boat);
      this.toast.show(bn.boat.calledBoarded, 5000);
      return null;
    }
    const r = this.boats.callFromShore(pw.x, pw.z);
    if (!r) return bn.boat.noWater;
    this.toast.show(bn.boat.calledShore(Math.round(r.dist)), 5000);
    return null;
  }

  private summonVehicle(id: string): string | null {
    const m = bn.vehicleMenu;
    if (!this.player.ready) return m.notReady;
    if (this.player.inVehicle || this.helis.pilot || this.boats.skipper) return m.busyDriving;
    if (id === 'speedboat') return this.callSpeedboat();
    if (this.player.swimming) return m.busySwimming;
    if (this.mall.inside) return m.busyInside;
    const heli = id === 'heli';
    const spec = heli ? null : SPECS[id as keyof typeof SPECS];
    if (!heli && !spec) return null;
    // the same vehicle cannot be called again within a minute (it would otherwise be teleported to the player again and again)
    const now = performance.now();
    const wait = SUMMON_COOLDOWN_MS - (now - (this.lastSummon.get(id) ?? -Infinity));
    if (wait > 0) return `${m.cooldown} (${Math.ceil(wait / 1000)} ${m.seconds})`;
    const T = this.world.terrain;
    const pw = this.player.getWorldPosition(new THREE.Vector3());
    const yaw = this.orbit.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw); // the way the camera / player looks
    const rx = -fz, rz = fx; // to the player's right
    const hx = spec ? spec.half.x : 2.2, hz = spec ? spec.half.z : 4.5;
    const side = heli ? 9 : hx + 2.6;
    const ahead = heli ? 4 : hz * 0.4;
    // five candidate spots (right, left, a bit further forward on each side, straight ahead): take the flattest one
    const cand: [number, number][] = [[side, ahead], [-side, ahead], [side, ahead + hz + 2], [-side, ahead + hz + 2], [0, hz + 4]];
    const hp = T.heightAt(pw.x, pw.z);
    // standing on an elevated road (bridge): the car must go on the deck, not on the ground under it
    const elevated = !heli && pw.y - hp > 1.5;
    let deckY: number | undefined = elevated ? pw.y : undefined;
    let deckFound = false;
    let best = cand[0], bd = Infinity;
    for (const [k, f] of cand) {
      const x = pw.x + rx * k + fx * f, z = pw.z + rz * k + fz * f;
      if (elevated) {
        const dy = this.vehicles.deckHeight(x, z, pw.y);
        if (dy !== null && !deckFound) { deckFound = true; deckY = dy; best = [k, f]; }
        continue;
      }
      const d = Math.abs(T.heightAt(x, z) - hp) + Math.abs(T.heightAt(x + fx * hz, z + fz * hz) - hp) + Math.abs(T.heightAt(x - fx * hz, z - fz * hz) - hp);
      if (d < bd) { bd = d; best = [k, f]; }
    }
    const x = pw.x + rx * best[0] + fx * best[1], z = pw.z + rz * best[0] + fz * best[1];
    const nose = Math.atan2(fx, fz);
    if (heli) this.helis.summon(new THREE.Vector3(x, T.heightAt(x, z) + 1.5, z), nose);
    else this.vehicles.summon(spec!, x, z, nose, deckY);
    this.lastSummon.set(id, now);
    return null;
  }

  /** When each vehicle id was last called from the N menu (performance.now()). */
  private lastSummon = new Map<string, number>();

  /** Day-night cycle / always night / always day (settings menu or the backslash key). */
  private setTimeMode(mode: TimeMode): void {
    this.environment.setTimeMode(mode);
    this.toast.show(mode === 'cycle' ? '🔄 দিন-রাত চলবে' : mode === 'night' ? '🌙 সবসময় রাত' : '☀️ সবসময় দিন');
    this.settingsMenu?.refresh();
  }

  /** Sound and voice on / off: one switch for every sound maker (M key or the settings menu). */
  private setMuted(muted: boolean): void {
    if (this.voice.isMuted !== muted) this.voice.toggleMute();
    this.helis.setMuted(muted);
    this.playerJet.setMuted(muted);
    this.playerPlane.setMuted(muted);
    this.boats.setMuted(muted);
    this.vehicles.setMuted(muted);
    this.combat.setMuted(muted);
    this.explosions.setMuted(muted);
    this.weather?.setMuted(muted);
    this.hudSettings.set('muted', muted);
    this.settingsMenu?.refresh();
  }

  private setMapZoom(zoom: number): void {
    this.minimap.setZoom(zoom);
    this.hudSettings.set('mapZoom', this.minimap.zoomLevel);
    this.settingsMenu?.refresh();
  }

  /** What stays on the screen (crosshair, Gold chip, weapon chip + stars, area name) follows the settings. */
  private applyHudOptions(): void {
    const v = this.hudSettings.values;
    if (this.waterFx && this.waterFx.qualityLevel !== v.waterQuality) this.waterFx.setQuality(v.waterQuality);
    this.weather?.configure({ mode: v.rainMode, level: v.rainLevel, quality: v.rainQuality });
    this.hud.setOptions({ crosshair: v.crosshair, weapon: v.weapon, areaAlways: v.areaAlways });
    this.economy.setBalanceVisible(v.gold);
    this.roadCentre?.setNames(v.roadNumbers); // Settings > road names: pole + name of every road on the key-3 view
  }

  /** Parked start fleet: origin FLEET_POS, nose (yaw FLEET_YAW) to the road; lat = metres to the right of the nose, back = metres away from the road, turn = extra yaw. */
  private fleetSlot(lat: number, back: number, turn: number): { x: number; z: number; yaw: number } {
    const fx = Math.sin(FLEET_YAW), fz = Math.cos(FLEET_YAW);
    return { x: FLEET_POS.x - fx * back + fz * lat, z: FLEET_POS.z - fz * back - fx * lat, yaw: FLEET_YAW + turn };
  }

  private spawnBoats(): void {
    const terrain = this.world.terrain;
    const first = findWaterSpot(terrain, this.startPoint.x, this.startPoint.z);
    if (first) this.boats.spawn(first.x, first.z, first.level, first.yaw);
    const lake = terrain.lakes.lakes.find((l) => !l.isPond);
    if (lake) {
      const spot = findWaterSpot(terrain, lake.x, lake.z, lake.R, 2);
      if (spot && (!first || Math.hypot(spot.x - first.x, spot.z - first.z) > 150)) this.boats.spawn(spot.x, spot.z, spot.level, spot.yaw);
    }
  }

  private setDriverView(on: boolean): void {
    const v = this.vehicles.driver;
    if (on) {
      if (!v || this.helis.pilot || this.boats.skipper) return;
      if (this.cameraController.enterDriverView()) v.setPlayerVisible(false);
    } else {
      this.cameraController.exitDriverView();
      v?.setPlayerVisible(true);
    }
  }

  /** First person is possible only on foot, on the ground that has loaded, not swimming, and from the orbit camera. */
  private canFirstPerson(): boolean {
    const p = this.player;
    return (
      p.active && p.ready && !p.inVehicle && !p.swimming && !this.cameraController.isFreeFly && !this.vehicles.driver && !this.helis.pilot && !this.boats.skipper &&
      !this.trainRider.riding && !this.planeRider.riding && !this.anyJetRiding
    );
  }

  private setFirstPerson(on: boolean): void {
    if (on) {
      if (this.fpActive || !this.canFirstPerson() || !this.cameraController.enterFirstPerson()) return;
      this.fpActive = true;
      this.player.model.setFirstPerson(true);
      this.player.setLookFacing(this.firstPerson.heading);
      this.toast.show(bn.camera.firstPersonOn, 2400);
    } else {
      if (!this.fpActive) return;
      this.fpActive = false;
      this.cameraController.exitFirstPerson();
      this.player.model.setFirstPerson(false);
      this.player.setLookFacing(null);
    }
  }

  private toggleFreeFly(): void {
    if (this.fpActive) this.setFirstPerson(false); // free-fly starts from the orbit camera's yaw / pitch, which the eye camera has kept
    this.cameraController.toggle();
    this.player.active = !this.cameraController.isFreeFly;
  }

  /** Pixel ratio of the picture: normal (device, max 2), high, and 4K (the canvas is rendered with at least 3840 pixels across, max 3x). Heavy on weak GPUs. */
  private applyRenderScale(): void {
    const w = Math.max(1, this.container.clientWidth);
    const dpr = window.devicePixelRatio || 1;
    const h = Math.max(1, this.container.clientHeight);
    let ratio: number;
    if (this.renderQuality === 0) {
      // normal: the preset's ratio cap and pixel budget, times the automatic resolution factor
      const budget = Math.sqrt(Q.maxPixels / (w * h));
      ratio = Math.max(0.5, Math.min(dpr, Q.maxDpr, budget) * this.dynRes.scale);
    } else {
      // high / 4K: chosen by the player on purpose, left as it was
      ratio = this.renderQuality === 1 ? Math.min(Math.max(dpr, 1.5), 2) : Math.min(Math.max(dpr, 3840 / w), 3);
    }
    // Safari / iOS refuse canvases of more than ~16.7 M pixels (blank or lost context): stay below that in every mode
    ratio = Math.min(ratio, Math.sqrt(14_000_000 / (w * h)));
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, this.container.clientHeight);
  }

  private cycleRenderQuality(): void {
    this.renderQuality = (this.renderQuality + 1) % 3;
    this.applyRenderScale();
    const names = ['সাধারণ কোয়ালিটি', 'হাই কোয়ালিটি', '4K আল্ট্রা কোয়ালিটি (ভারী — পিসি ধীর হলে ` চেপে কমান)'];
    this.toast.show('🖥️ ' + names[this.renderQuality] + ` · ${this.renderer.domElement.width}×${this.renderer.domElement.height}`, 3600);
  }

  private onResize = (): void => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  dispose(): void {
    this.loop.stop();
    window.removeEventListener('resize', this.onResize);
    this.race.dispose();
    this.perf.dispose();
    this.unbindVisibility();
    this.ctxGuard.dispose();
    this.settingsMenu.dispose();
    this.exportPanel.dispose();
    this.waterFx.dispose();
    this.oxygenHud.dispose();
    this.vehicleMenu.dispose();
    this.gotoPanel.dispose();
    this.parking.dispose();
    this.stationStructures.dispose();
    this.mall.dispose();
    this.library.dispose();
    this.protoBuilding.dispose();
    this.placedBuildings.dispose();
    this.fillBuildings.dispose();
    this.plotYards.dispose();
    this.airport.dispose();
    this.airportSea.dispose();
    this.airplanes.dispose();
    this.planeRider.dispose();
    this.playerJet.dispose();
    this.playerPlane.dispose();
    this.army.dispose();
    this.farm.dispose();
    this.tankCannon.dispose();
    this.explosions.dispose();
    this.treeDestruction.dispose();
    this.busStops.dispose();
    this.trafficLights.dispose();
    this.j1Masts.dispose();
    this.streetLights.dispose();
    this.ringStructures.dispose();
    this.stackJ1.dispose();
    this.hkInterchange.dispose();
    this.groundJ1.dispose();
    this.autoPads.dispose();
    this.rteLayer.dispose();
    this.j300Layer.dispose();
    this.ringUTurnLayer.dispose();
    this.stationPhysics.dispose();
    this.roadSignPhysics.dispose();
    this.ringStructurePhysics.dispose();
    this.buildingPhysics.dispose();
    this.lighthouseLight?.dispose();
    this.trainRider.dispose();
    this.ridePrompt.dispose();
    this.doorPrompt.dispose();
    this.buildingInteract.dispose();
    this.toast.dispose();
    this.jobs.dispose();
    this.extras.dispose();
    this.economy.dispose();
    this.birds.dispose();
    this.animals.dispose();
    this.police.dispose();
    this.helicopterBombs.dispose();
    this.input.dispose();
    for (const p of [...this.people.onFoot]) this.people.dispose(p);
    this.vehicles.dispose();
    this.helis.dispose();
    this.boats.dispose();
    this.ships.dispose();
    this.player.dispose();
    this.railPhysics.dispose();
    this.portPhysics.dispose();
    this.railDebug.dispose();
    this.roadCentre.dispose();
    this.plotLayer.dispose();
    this.photo360.dispose();
    this.videoRecorder.dispose();
    this.trainPhysics.dispose();
    this.signalLayer.dispose();
    this.stationSigns.dispose();
    this.roadSigns.dispose();
    this.centralPark.dispose();
    this.bogAreas?.dispose();
    this.bogRoads?.dispose();
    this.bogRail?.dispose();
    this.bogRider?.dispose();
    this.bogTrains?.dispose();
    this.animalCalls.dispose();
    this.nature.dispose();
    this.bogLand?.dispose();
    this.hkGarden.dispose();
    this.trains.dispose();
    this.trainLayer.dispose();
    this.world.dispose();
    this.physics.dispose();
    this.renderer.dispose();
  }
}
