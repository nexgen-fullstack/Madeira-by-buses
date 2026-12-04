import type { Itinerary, LatLon, PlanRequest, Travel, TravelMode } from '@madeirabus/engine';
import type { Ahead, WorkerRequest, WorkerResponse } from './planner.worker.ts';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

/** Promise-based wrapper around the planner worker. */
export class PlannerClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;

  constructor() {
    this.worker = new Worker(new URL('./planner.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      this.answered = true;
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error));
    };
    // The worker broke down outside a request, or its own script never loaded (no connection
    // for a file not kept yet, the phone out of memory): what was asked is answered with the
    // failure instead of a search that looks for ever; and when it never answered at all,
    // so is whatever is asked next.
    const fail = (why: string) => {
      const error = new Error(why);
      if (!this.answered) this.broken = error;
      for (const p of this.pending.values()) p.reject(error);
      this.pending.clear();
    };
    this.worker.onerror = (e: ErrorEvent) => {
      e.preventDefault?.();
      fail(e.message || 'The planner stopped working');
    };
    this.worker.onmessageerror = () => fail('The planner sent an unreadable answer');
  }

  /** The worker has answered at least once: it runs. */
  private answered = false;
  /** Why the worker never came up, when it did not. */
  private broken?: Error;

  private call<T>(msg: WithoutId<WorkerRequest>): Promise<T> {
    if (this.broken) return Promise.reject(this.broken);
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker.postMessage({ ...msg, id });
    });
  }

  init(json: string): Promise<true> {
    return this.call({ method: 'init', json });
  }

  /** Loads the walking network (walk.bin) for street distances and drawn walks. */
  loadWalk(url: string): Promise<true> {
    return this.call({ method: 'walk', url });
  }

  /** Loads the roads (drive.bin), for going by car. */
  loadRoads(url: string): Promise<true> {
    return this.call({ method: 'roads', url });
  }

  /** Going all the way by car, on foot or by bike, for each mode (null: no way). */
  travel(
    modes: TravelMode[],
    from: LatLon,
    to: LatLon,
    walkSpeed: number,
  ): Promise<(Travel | null)[]> {
    return this.call({ method: 'travel', modes, from, to, walkSpeed });
  }

  plan(request: PlanRequest): Promise<Itinerary[]> {
    return this.call({ method: 'plan', request });
  }

  /** When no bus gets there any more on the day asked: the first later day one does. */
  ahead(request: PlanRequest): Promise<Ahead | null> {
    return this.call({ method: 'ahead', request });
  }

  lastConnection(request: PlanRequest): Promise<Itinerary | null> {
    return this.call({ method: 'last', request });
  }

  /** Walking all the way for each request (along the sea when that has a view), or null. */
  walks(requests: PlanRequest[]): Promise<(Itinerary | null)[]> {
    return this.call({ method: 'walks', requests });
  }

  /**
   * Where a fix of the phone's GPS is on the ways: on a pavement or path on foot, on the road
   * at speed (m/s); null when no way is near enough.
   */
  snap(p: LatLon, accuracy: number, speed: number): Promise<LatLon | null> {
    return this.call({ method: 'snap', p: { lat: p.lat, lon: p.lon }, accuracy, speed });
  }

  /** Stops the worker; pending calls are rejected. */
  dispose(): void {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error('Planner disposed'));
    this.pending.clear();
  }
}
