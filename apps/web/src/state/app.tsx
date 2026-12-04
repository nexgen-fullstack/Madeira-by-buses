import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  Network,
  ROUTE_PREFERENCES,
  serviceSeconds,
  type Itinerary,
  type PlanOptions,
  type RoutePreference,
} from '@madeirabus/engine';
import { detectLang, I18nContext, isLang, loadI18n, type I18n, type Lang } from '../i18n.ts';
import { forgetRemote, loadBundleText, refreshRemote } from '../lib/data.ts';
import { DEFAULT_LAYERS, type MapLayers } from '../lib/mapStyles.ts';
import { setBusy } from '../lib/pwa.ts';
import { load, remove, save } from '../lib/storage.ts';
import { PlannerClient } from '../worker/client.ts';

export interface Settings {
  lang: Lang;
  payment: 'giro' | 'cash';
  /** The person chose how they pay (before that, cash on the bus is assumed). */
  paymentChosen?: boolean;
  /** m/s */
  walkSpeed: number;
  /** What the best way should be best at: the balance, fewer changes or less walking. */
  route: RoutePreference;
  map: MapLayers;
  /** The turns on foot said aloud (and felt) as they come, as a maps app does (on: unset). */
  walkHints?: boolean;
}

/** Real timetables, or the invented whole-island demo network. */
export type Dataset = 'real' | 'demo';

/**
 * The demo network is for the browser tests and the README's screenshots only, which set
 * this key; people always get the real timetable (an old "demo" in their settings too).
 */
export const DEMO_KEY = 'madeirabus.demo';

export function pinnedDataset(): Dataset {
  try {
    return localStorage.getItem(DEMO_KEY) === '1' ? 'demo' : 'real';
  } catch {
    return 'real';
  }
}

export interface ActiveTrip {
  itinerary: Itinerary;
  date: string;
  simulate: boolean;
  /** The timetable the itinerary was planned on (its stop indices belong to it). */
  generatedAt?: string;
  /** Index of the ride in progress, so a reopened app resumes where it was. */
  ride?: number;
}

/** A recent search, places encoded as in URLs (see encodePlace). */
export interface RecentTrip {
  from: string;
  to: string;
  fromName: string;
  toName: string;
}

/** A stop the user starred, by feed ids (stable across timetable updates). */
export interface SavedStop {
  ids: string[];
  name: string;
  muni: string;
}

type DataState =
  | { status: 'loading' }
  | { status: 'error'; error: string; dataset?: Dataset }
  | {
      status: 'ready';
      dataset?: Dataset;
      net: Network;
      planner: PlannerClient;
      /** The real timetable was asked for but is not part of this build. */
      fallback?: boolean;
    };

interface AppValue {
  data: DataState;
  settings: Settings;
  setSettings: (patch: Partial<Settings>) => void;
  trip?: ActiveTrip;
  setTrip: (trip?: ActiveTrip) => void;
  recent: RecentTrip[];
  addRecent: (r: RecentTrip) => void;
  saved: SavedStop[];
  toggleSaved: (stop: SavedStop) => void;
  online: boolean;
  reload: () => void;
}

const AppContext = createContext<AppValue | undefined>(undefined);

export function useApp(): AppValue {
  const v = useContext(AppContext);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}

/** Ready data or a thrown error; only call inside screens rendered when data is ready. */
export function useNetwork(): { net: Network; planner: PlannerClient } {
  const { data } = useApp();
  if (data.status !== 'ready') throw new Error('Network not ready');
  return data;
}

/** The planner options the settings ask for: walking pace and route preference. */
export function planOptions(settings: Settings): Partial<PlanOptions> {
  return { walkSpeed: settings.walkSpeed, ...ROUTE_PREFERENCES[settings.route] };
}

const SETTINGS_KEY = 'madeirabus.settings.v1';
const TRIP_KEY = 'madeirabus.trip.v1';
const RECENT_KEY = 'madeirabus.recent.v1';
const SAVED_KEY = 'madeirabus.saved.v1';
const MAX_RECENT = 6;
const LOADING: DataState = { status: 'loading' };

/** A stored ride that is still worth resuming on this timetable. */
function resumableTrip(net: Network): ActiveTrip | undefined {
  const stored = load<{ trip?: ActiveTrip }>(TRIP_KEY, {}).trip;
  if (!stored || stored.simulate || stored.generatedAt !== net.bundle.generatedAt) return undefined;
  // Half an hour of slack after the planned arrival, by the clock of the trip's own day: a
  // late bus that arrives after midnight is still resumed after it.
  const over = serviceSeconds(stored.date) > stored.itinerary.arrive + 1800;
  return over ? undefined : stored;
}

/**
 * The settings as the phone keeps them, each one checked: a value an older version wrote, or
 * one that got damaged, falls back to its default instead of breaking a screen that reads it.
 */
function storedSettings(): Settings {
  const stored = load<Partial<Settings>>(SETTINGS_KEY, {});
  // Most visitors pay cash on the bus; GIRO only for those who said they have the card.
  const payment = stored.paymentChosen === true && stored.payment === 'giro' ? 'giro' : 'cash';
  const route =
    typeof stored.route === 'string' && Object.hasOwn(ROUTE_PREFERENCES, stored.route)
      ? stored.route
      : 'best';
  const pace = stored.walkSpeed;
  const walkSpeed = typeof pace === 'number' && pace >= 0.3 && pace <= 3 ? pace : 1.25;
  // The app opens on the island with its places with a view, no trails: the trails button
  // then puts them on with their photos at once.
  const map = {
    ...DEFAULT_LAYERS,
    ...(typeof stored.map === 'object' && stored.map !== null ? stored.map : {}),
    scenic: true,
    trails: false,
    trailPhotos: true,
  };
  return {
    lang: isLang(stored.lang) ? stored.lang : detectLang(),
    payment,
    ...(stored.paymentChosen === true ? { paymentChosen: true } : {}),
    walkSpeed,
    route,
    map,
    ...(typeof stored.walkHints === 'boolean' ? { walkHints: stored.walkHints } : {}),
  };
}

/** The language the app opens in: the one chosen in the settings, else the phone's. */
export const startLang = (): Lang => storedSettings().lang;

const text = (v: unknown): v is string => typeof v === 'string';

/** The recent searches kept on the phone: those that are whole. */
function storedRecent(): RecentTrip[] {
  const list: unknown = load<{ list?: unknown }>(RECENT_KEY, {}).list;
  if (!Array.isArray(list)) return [];
  return (list as Partial<RecentTrip>[])
    .filter(
      (r) => r && text(r.from) && text(r.to) && text(r.fromName) && text(r.toName),
    )
    .slice(0, MAX_RECENT) as RecentTrip[];
}

/** The starred stops kept on the phone: those that are whole. */
function storedSaved(): SavedStop[] {
  const list: unknown = load<{ list?: unknown }>(SAVED_KEY, {}).list;
  if (!Array.isArray(list)) return [];
  return (list as Partial<SavedStop>[]).filter(
    (s) => s && Array.isArray(s.ids) && s.ids.every(text) && text(s.name) && text(s.muni),
  ) as SavedStop[];
}

export function AppProvider({ children, i18n: first }: { children: ReactNode; i18n: I18n }) {
  const [settings, setSettingsState] = useState<Settings>(storedSettings);
  const [data, setData] = useState<DataState>({ status: 'loading' });
  const [dataset] = useState(pinnedDataset);
  const [trip, setTripState] = useState<ActiveTrip | undefined>();
  const [recent, setRecent] = useState<RecentTrip[]>(storedRecent);
  const [saved, setSaved] = useState<SavedStop[]>(storedSaved);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [attempt, setAttempt] = useState(0);

  const setTrip = useCallback((next?: ActiveTrip) => {
    setTripState(next);
    if (next && !next.simulate) save(TRIP_KEY, { trip: next });
    else remove(TRIP_KEY);
  }, []);

  const setSettings = useCallback((patch: Partial<Settings>) => {
    setSettingsState((s) => {
      const next = { ...s, ...patch };
      save(SETTINGS_KEY, next);
      return next;
    });
  }, []);

  const addRecent = useCallback((r: RecentTrip) => {
    setRecent((list) => {
      const next = [r, ...list.filter((x) => x.from !== r.from || x.to !== r.to)].slice(
        0,
        MAX_RECENT,
      );
      save(RECENT_KEY, { list: next });
      return next;
    });
  }, []);

  const toggleSaved = useCallback((stop: SavedStop) => {
    setSaved((list) => {
      const key = stop.ids.join(',');
      const next = list.some((s) => s.ids.join(',') === key)
        ? list.filter((s) => s.ids.join(',') !== key)
        : [...list, stop];
      save(SAVED_KEY, { list: next });
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let planner: PlannerClient | undefined;
    /** A planner at work on a timetable: its worker parses its own copy; searches queue up behind it. */
    const start = (json: string) => {
      const p = new PlannerClient();
      p.init(json).catch(() => undefined);
      // Streets for walking: the same for every timetable, loaded once the planner is up.
      const walkUrl = new URL(`${import.meta.env.BASE_URL}data/walk.bin`, document.baseURI).href;
      p.loadWalk(walkUrl).catch(() => undefined);
      // And the roads, for going by car.
      const roadsUrl = new URL(`${import.meta.env.BASE_URL}data/drive.bin`, document.baseURI).href;
      p.loadRoads(roadsUrl).catch(() => undefined);
      return p;
    };
    (async () => {
      try {
        let loaded = await loadBundleText(dataset);
        if (cancelled) return;
        planner = start(loaded.json);
        let net: Network;
        try {
          net = new Network(JSON.parse(loaded.json));
        } catch (err) {
          // The timetable downloaded from the website cannot be read (damaged on the phone,
          // or published broken): dropped for good, and the one the app was built with
          // instead — not an app that fails at every start until it is installed anew.
          if (!loaded.downloaded) throw err;
          planner.dispose();
          planner = undefined;
          await forgetRemote();
          loaded = await loadBundleText(dataset);
          if (cancelled) return;
          planner = start(loaded.json);
          net = new Network(JSON.parse(loaded.json));
        }
        const { fallback } = loaded;
        if (cancelled) return;
        setData({ status: 'ready', dataset, net, planner, fallback });
        // Index stop and place names before the first keystroke.
        (window.requestIdleCallback ?? window.setTimeout)(() => net.search('a', 1));
        const resumed = resumableTrip(net);
        if (resumed) setTripState(resumed);
        if (dataset === 'real' && !fallback) void refreshRemote(net.bundle.generatedAt);
      } catch (err) {
        if (!cancelled)
          setData({
            status: 'error',
            dataset,
            error: err instanceof Error ? err.message : String(err),
          });
      }
    })();
    return () => {
      cancelled = true;
      planner?.dispose();
    };
  }, [attempt, dataset]);

  useEffect(() => {
    setBusy(Boolean(trip && !trip.simulate));
  }, [trip]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  // The words of the language chosen: another language's come as its file does (at once,
  // from the phone), and until then the screens stay in the one they were in.
  const [i18n, setI18n] = useState(first);
  useEffect(() => {
    if (i18n.lang === settings.lang) return;
    let cancelled = false;
    loadI18n(settings.lang).then(
      (next) => !cancelled && setI18n(next),
      // Its file cannot be had now (no connection): the language stays as it was.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [settings.lang, i18n.lang]);

  useEffect(() => {
    document.documentElement.lang = i18n.lang;
  }, [i18n.lang]);
  const reload = useCallback(() => {
    setData({ status: 'loading' });
    setAttempt((a) => a + 1);
  }, []);
  // While another dataset loads, screens see "loading" rather than stale data.
  const current: DataState = data.status !== 'loading' && data.dataset !== dataset ? LOADING : data;
  const value = useMemo<AppValue>(
    () => ({
      data: current,
      settings,
      setSettings,
      trip,
      setTrip,
      recent,
      addRecent,
      saved,
      toggleSaved,
      online,
      reload,
    }),
    [
      current,
      settings,
      setSettings,
      trip,
      setTrip,
      recent,
      addRecent,
      saved,
      toggleSaved,
      online,
      reload,
    ],
  );

  return (
    <AppContext.Provider value={value}>
      <I18nContext.Provider value={i18n}>{children}</I18nContext.Provider>
    </AppContext.Provider>
  );
}
