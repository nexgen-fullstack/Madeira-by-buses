/// <reference lib="webworker" />
import {
  Network,
  Planner,
  RoadGraph,
  travel,
  WalkGraph,
  type Itinerary,
  type LatLon,
  type PlanRequest,
  type Travel,
  type TravelMode,
} from '@madeirabus/engine';

/** Runs journey planning off the main thread so the UI never stutters. */
export type WorkerRequest =
  | { id: number; method: 'init'; json: string }
  | { id: number; method: 'walk'; url: string }
  | { id: number; method: 'plan'; request: PlanRequest }
  | { id: number; method: 'ahead'; request: PlanRequest }
  | { id: number; method: 'last'; request: PlanRequest }
  | { id: number; method: 'walks'; requests: PlanRequest[] }
  | { id: number; method: 'roads'; url: string }
  | { id: number; method: 'snap'; p: LatLon; accuracy: number; speed: number }
  | {
      id: number;
      method: 'travel';
      modes: TravelMode[];
      from: LatLon;
      to: LatLon;
      walkSpeed: number;
    };

/** The first later day a bus gets there, and its options. */
export type Ahead = { date: string; itineraries: Itinerary[] };

export type WorkerResponse =
  | {
      id: number;
      ok: true;
      result:
        | Itinerary[]
        | Itinerary
        | Ahead
        | null
        | true
        | LatLon
        | (Itinerary | null)[]
        | (Travel | null)[];
    }
  | { id: number; ok: false; error: string };

let planner: Planner | undefined;
/** Settles once the streets for walking are loaded (or failed to load). */
let walkReady: Promise<unknown> = Promise.resolve();
/** The streets and paths, for going on foot or by bike all the way. */
let walkGraph: WalkGraph | undefined;
/** The roads, for driving; and when they are loaded. */
let roads: RoadGraph | undefined;
let roadsReady: Promise<unknown> = Promise.resolve();
/** How long a search waits for the streets before walking as the crow flies. */
const WALK_WAIT = 4000;

const reply = (r: WorkerResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(r);
const failure = (id: number, err: unknown): WorkerResponse => ({
  id,
  ok: false,
  error: err instanceof Error ? err.message : String(err),
});

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.method === 'init') {
      const net = new Network(JSON.parse(msg.json));
      planner = new Planner(net);
      reply({ id: msg.id, ok: true, result: true });
      // Build the walking transfers now rather than during the first search.
      void net.footpaths;
      return;
    }
    const ready = planner;
    if (!ready) throw new Error('Planner not initialised');
    if (msg.method === 'walk') {
      // The streets arrive just after the timetable; searches wait for them a moment.
      walkReady = fetch(msg.url)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((buf) => {
          walkGraph = WalkGraph.decode(buf);
          ready.setWalk(walkGraph);
          reply({ id: msg.id, ok: true, result: true });
          warmUp(ready);
        })
        .catch((err: unknown) => reply(failure(msg.id, err)));
      return;
    }
    if (msg.method === 'roads') {
      roadsReady = fetch(msg.url)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((buf) => {
          roads = RoadGraph.decode(buf);
          reply({ id: msg.id, ok: true, result: true });
        })
        .catch((err: unknown) => reply(failure(msg.id, err)));
      return;
    }
    if (msg.method === 'snap') {
      reply({ id: msg.id, ok: true, result: snap(msg.p, msg.accuracy, msg.speed) });
      return;
    }
    const timeout = new Promise((resolve) => setTimeout(resolve, WALK_WAIT));
    if (msg.method === 'travel') {
      void Promise.race([Promise.all([walkReady, roadsReady]), timeout]).then(() => {
        try {
          const ways = { walk: walkGraph, roads, walkSpeed: msg.walkSpeed };
          const result = msg.modes.map((m) => travel(m, msg.from, msg.to, ways) ?? null);
          reply({ id: msg.id, ok: true, result });
        } catch (err) {
          reply(failure(msg.id, err));
        }
      });
      return;
    }
    void Promise.race([walkReady, timeout]).then(() => {
      try {
        if (msg.method === 'plan') reply({ id: msg.id, ok: true, result: ready.plan(msg.request) });
        else if (msg.method === 'ahead')
          reply({ id: msg.id, ok: true, result: ready.planAhead(msg.request) ?? null });
        else if (msg.method === 'walks')
          reply({
            id: msg.id,
            ok: true,
            result: msg.requests.map((r) => ready.walkOnly(r) ?? null),
          });
        else reply({ id: msg.id, ok: true, result: ready.lastConnection(msg.request) ?? null });
      } catch (err) {
        reply(failure(msg.id, err));
      }
    });
  } catch (err) {
    reply(failure(msg.id, err));
  }
};

/**
 * The walks between stops along the streets, worked out in the pauses between searches, a few
 * milliseconds at a time (a search asked meanwhile waits no longer than that): the first
 * search of all is then as quick as the next ones, not seconds slower on a phone.
 */
function warmUp(of: Planner): void {
  const step = () => {
    // Another timetable loaded meanwhile: its own planner warms up when its streets come.
    if (planner !== of) return;
    try {
      if (!of.warmUp(8)) setTimeout(step, 0);
    } catch {
      // The searches still work the walks out as they meet them.
    }
  };
  setTimeout(step, 0);
}

/** Faster than this (m/s, ~25 km/h), the phone is in a bus or a car: on the road, not the pavement. */
const DRIVING = 7;

/**
 * Where the phone is, at speed (in a bus, a car), on the nearest road, as far as the fix may
 * be off (its accuracy), within reason. On foot, null: the person is where the phone says,
 * in a pedestrian street, a square, a church or a shop, not put onto the nearest pavement.
 */
function snap(p: LatLon, accuracy: number, speed: number): LatLon | null {
  if (speed <= DRIVING || !roads) return null;
  const max = Math.max(35, Math.min(accuracy * 2.5, 60));
  return roads.snap(p, max)?.point ?? null;
}
