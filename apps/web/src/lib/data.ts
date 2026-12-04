import { isNative } from './device.ts';
import { load, remove, save } from './storage.ts';

/**
 * Where the timetable comes from. The website ships it next to the app and
 * the service worker keeps it fresh. The phone app ships the timetable of its
 * build and, when online, downloads newer ones from the website in the
 * background; a newer copy is used from the next start, so a timetable never
 * changes under a passenger's fingers.
 */

/**
 * Where the published timetable is, e.g. https://…github.io/Madeira-by-buses/data/network.json,
 * and other copies of it to try when that one is unreachable (space-separated).
 */
const REMOTES: string[] = (import.meta.env.VITE_REMOTE_DATA ?? '').split(/\s+/).filter(Boolean);
/** The cache keeps a download under the first address, whichever copy it came from. */
const REMOTE: string | undefined = REMOTES[0];
const CACHE = 'madeirabus-data';
const META_KEY = 'madeirabus.remoteData.v1';
/** Check the website at most this often. */
const CHECK_EVERY = 6 * 3600 * 1000;
/** A whole timetable is megabytes: far less is a page of something else, or a file cut short. */
const LEAST = 200_000;

interface Meta {
  generatedAt: string;
  checkedAt: number;
}

/** A timetable as text, and where it came from. */
export interface BundleText {
  json: string;
  /** The real timetable was asked for but is not part of this build: the demo network. */
  fallback: boolean;
  /** A copy the phone app downloaded from the website, not the one it was built with. */
  downloaded?: boolean;
}

const local = (name: string) => fetch(`${import.meta.env.BASE_URL}data/${name}.json`);

/** Asked for as the app's code starts (`preloadBundle`), before its screens are drawn. */
const early = new Map<string, Promise<BundleText>>();

/**
 * Starts reading a dataset's timetable now, for `loadBundleText` to pick up: the megabytes
 * come while the app's screens are still being put together, not after.
 */
export function preloadBundle(dataset: 'real' | 'demo'): void {
  if (early.has(dataset)) return;
  const coming = readBundleText(dataset);
  // A failure is told when the app asks (and asks anew), not as an unhandled rejection here.
  coming.catch(() => undefined);
  early.set(dataset, coming);
}

/** Bundle text for a dataset; `fallback` when the real timetable is missing from this build. */
export function loadBundleText(dataset: 'real' | 'demo'): Promise<BundleText> {
  const coming = early.get(dataset);
  // Once only: asked again (a retry, the downloaded copy dropped), it is read anew.
  early.delete(dataset);
  return coming ?? readBundleText(dataset);
}

async function readBundleText(dataset: 'real' | 'demo'): Promise<BundleText> {
  if (dataset === 'real') {
    const cached = await cachedRemote();
    if (cached) return { json: cached, fallback: false, downloaded: true };
    const res = await local('network');
    // A dev server answers a missing file with the app page instead of a 404.
    const ok = res.ok && (res.headers.get('content-type') ?? '').includes('json');
    if (ok) return { json: await res.text(), fallback: false };
  }
  const res = await local('demo');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { json: await res.text(), fallback: dataset === 'real' };
}

/** A downloaded timetable newer than the one built into the app, if any. */
async function cachedRemote(): Promise<string | undefined> {
  if (!REMOTE || !isNative() || typeof caches === 'undefined') return undefined;
  const meta = load<Meta | null>(META_KEY, null);
  if (!meta || typeof meta.generatedAt !== 'string' || meta.generatedAt <= __BUNDLED_DATA__)
    return undefined;
  try {
    const res = await (await caches.open(CACHE)).match(REMOTE);
    return res ? await res.text() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Drops the downloaded timetable (it could not be read: damaged on the phone, or published
 * broken), so the app goes back to the one it was built with instead of failing at every
 * start; the website is asked again for a good one at the next check.
 */
export async function forgetRemote(): Promise<void> {
  remove(META_KEY);
  try {
    if (REMOTE && typeof caches !== 'undefined') await (await caches.open(CACHE)).delete(REMOTE);
  } catch {
    // Without the note of it (removed above) the copy is not read again anyway.
  }
}

/**
 * What a timetable file says of itself in its first lines, read without taking the whole
 * file apart (megabytes of it, which would hold the app up for a moment while it is in use):
 * undefined when it does not start as a timetable or was cut short on the way.
 */
export function bundleHead(text: string): { generatedAt: string; demo: boolean } | undefined {
  const head = text.slice(0, 600);
  if (!/^\s*\{\s*"format"\s*:\s*"madeirabus\.network"\s*,\s*"version"\s*:\s*1\s*,/.test(head))
    return undefined;
  const generatedAt = /"generatedAt"\s*:\s*"(\d{4}-\d{2}-\d{2}T[0-9:.]+Z)"/.exec(head)?.[1];
  if (!generatedAt || text.length < LEAST || !/\}\s*$/.test(text.slice(-20))) return undefined;
  return { generatedAt, demo: !/"demo"\s*:\s*false/.test(head) };
}

/**
 * Downloads the published timetable when it is newer than `current`
 * (the generatedAt of the loaded one). Never throws.
 */
export async function refreshRemote(current: string): Promise<void> {
  if (!REMOTE || !isNative() || typeof caches === 'undefined' || !navigator.onLine) return;
  const meta = load<Meta | null>(META_KEY, null);
  if (meta && Date.now() - meta.checkedAt < CHECK_EVERY) return;
  try {
    const text = await download();
    if (text === undefined) return;
    const head = bundleHead(text);
    if (head && !head.demo && head.generatedAt > current) {
      const cache = await caches.open(CACHE);
      await cache.put(
        REMOTE,
        new Response(text, { headers: { 'content-type': 'application/json' } }),
      );
      save(META_KEY, { generatedAt: head.generatedAt, checkedAt: Date.now() } satisfies Meta);
    } else {
      save(META_KEY, {
        generatedAt: typeof meta?.generatedAt === 'string' ? meta.generatedAt : '',
        checkedAt: Date.now(),
      } satisfies Meta);
    }
  } catch {
    // Offline or the website is down: try again next time.
  }
}

/** The published timetable from the first copy that answers with one. */
async function download(): Promise<string | undefined> {
  for (const url of REMOTES) {
    const ctrl = new AbortController();
    // Megabytes over a slow connection take minutes; one that stalls is given up.
    const timer = setTimeout(() => ctrl.abort(), 5 * 60_000);
    try {
      const res = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
      if (!res.ok) continue;
      const text = await res.text();
      if (bundleHead(text)) return text;
    } catch {
      // This copy is unreachable: the next one.
    } finally {
      clearTimeout(timer);
    }
  }
  return undefined;
}
