/**
 * App state, and the engine that keeps it in step with storage.
 *
 * Every stored document has a path. A change is a small function applied to one document: it is applied to the
 * in-memory copy at once, queued, and written by a per-document queue that never overlaps two writes. When the
 * stored copy may have moved on (another tab or device), the queue reads it again and re-applies the queued
 * changes on top, so a stale screen cannot wipe newer data.
 */

import { useLayoutEffect, useReducer, useRef } from 'preact/hooks';
import { addMonthKey, monthKey, nowISO, today, type MonthKey } from '../lib/dates';
import { clone, safeLocal } from '../lib/util';
import { createBackend, StoreError, toStoreError, type Backend } from './backend';
import type { Client, ClientData, Route, Settings, State } from './types';

// ------------------------------------------------------------------ state

export const DEFAULT_SETTINGS: Settings = {
  schema: 1, coachName: '', studioName: '', weightUnit: 'kg', lengthUnit: 'cm', look: 'auto', weekStart: 1,
  currency: 'AED', sessionMinutes: 60, restSeconds: 90, demo: false, createdAt: '', updatedAt: '',
};

export function blankClientData(): ClientData {
  return {
    status: 'loading', workouts: {}, body: {}, notes: {}, records: { byExercise: {}, updatedAt: '' }, draft: null,
    diary: {}, plan: null, mealPlan: null, allWorkouts: false,
  };
}

let state: State = {
  boot: 'loading', bootError: null, storage: 'local', sync: { pending: 0, error: null, fatal: false },
  settings: DEFAULT_SETTINGS, clients: {}, templates: {}, programs: {}, mealPlans: {}, customExercises: {}, customFoods: {},
  calendar: {}, clientData: {}, activity: [], chatIndex: {}, chats: {}, route: { page: 'today' },
};

const listeners = new Set<() => void>();
let emitQueued = false;

export const getState = (): State => state;

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  if (emitQueued) return;
  emitQueued = true;
  queueMicrotask(() => { emitQueued = false; for (const l of Array.from(listeners)) l(); });
}

export function subscribe(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l); }; }

/** Read a slice of state and re-render when it changes. Select stable slices; derive lists with useMemo. */
export function useStore<T>(selector: (s: State) => T, isEqual: (a: T, b: T) => boolean = Object.is): T {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const sel = useRef(selector); sel.current = selector;
  const value = selector(state);
  const last = useRef(value); last.current = value;
  useLayoutEffect(() => {
    const check = () => { if (!isEqual(last.current, sel.current(state))) bump(0); };
    const off = subscribe(check);
    check();
    return off;
  }, []);
  return value;
}

export function shallow<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ka = Object.keys(a as object), kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.is((a as any)[k], (b as any)[k])) return false;
  return true;
}

// ------------------------------------------------------------------ documents → state

export function normClient(d: any): Client {
  const c = d as Client;
  return {
    ...c,
    tags: c.tags ?? [], packs: c.packs ?? [], habits: c.habits ?? [], stats: c.stats ?? { workouts: 0 },
    idx: { w: c.idx?.w ?? [], d: c.idx?.d ?? [], b: c.idx?.b ?? [] },
    goalText: c.goalText ?? '', limitations: c.limitations ?? '', about: c.about ?? '', targets: c.targets ?? null,
    status: c.status ?? 'active', goalType: c.goalType ?? 'fitness', level: c.level ?? 'beginner', tint: c.tint ?? 1,
  };
}

function withKey<T>(map: Record<string, T>, key: string, value: T | null): Record<string, T> {
  const next = { ...map };
  if (value == null) delete next[key]; else next[key] = value;
  return next;
}

function patchClientData(s: State, id: string, patch: (cd: ClientData) => Partial<ClientData>): Partial<State> {
  const cur = s.clientData[id] ?? blankClientData();
  return { clientData: { ...s.clientData, [id]: { ...cur, ...patch(cur) } } };
}

/** Put one stored document into app state. `data` is null when the document does not exist. */
function applyDoc(path: string, data: any | null): void {
  const seg = path.split('/');
  setState(s => {
    switch (seg[0]) {
      case 'meta':
        if (seg[1] === 'settings') return data ? { settings: { ...DEFAULT_SETTINGS, ...data } } : {};
        if (seg[1] === 'activity') return { activity: Array.isArray(data?.items) ? data.items : [] };
        if (seg[1] === 'chats') return { chatIndex: data?.items ?? {} };
        return {};
      case 'clients': {
        const id = seg[1];
        if (seg.length === 2) return { clients: withKey(s.clients, id, data ? normClient(data) : null) };
        const key = seg[3];
        if (seg[2] === 'workouts') return patchClientData(s, id, cd => ({ workouts: { ...cd.workouts, [key]: data?.items ?? {} } }));
        if (seg[2] === 'diary') return patchClientData(s, id, cd => ({ diary: { ...cd.diary, [key]: { days: data?.days ?? {} } } }));
        if (seg[2] === 'body') return patchClientData(s, id, cd => ({ body: { ...cd.body, [key]: data?.items ?? {} } }));
        if (seg[2] === 'misc') {
          if (key === 'notes') return patchClientData(s, id, () => ({ notes: data?.items ?? {} }));
          if (key === 'records') return patchClientData(s, id, () => ({ records: { byExercise: data?.byExercise ?? {}, updatedAt: data?.updatedAt ?? '' } }));
          if (key === 'draft') return patchClientData(s, id, () => ({ draft: data ?? null }));
          if (key === 'plan') return patchClientData(s, id, () => ({ plan: data ?? null }));
          if (key === 'mealplan') return patchClientData(s, id, () => ({ mealPlan: data ?? null }));
        }
        return {};
      }
      case 'templates': return { templates: withKey(s.templates, seg[1], data) };
      case 'programs': return { programs: withKey(s.programs, seg[1], data) };
      case 'mealplans': return { mealPlans: withKey(s.mealPlans, seg[1], data) };
      case 'library':
        if (seg[1] === 'exercises') return { customExercises: data?.items ?? {} };
        if (seg[1] === 'foods') return { customFoods: data?.items ?? {} };
        return {};
      case 'calendar': return { calendar: { ...s.calendar, [seg[1]]: data?.items ?? {} } };
      case 'chats': return { chats: withKey(s.chats, seg[1], data) };
      default: return {};
    }
  });
}

// ------------------------------------------------------------------ the document engine

/** A change to one document. It may edit the copy it is given; returning null deletes the document. */
export type Change = (doc: any | null) => any | null;

interface Entry {
  /** the last copy storage confirmed */
  base: any | null;
  baseAt: number;
  loaded: boolean;
  /** base with every queued change applied: what the app shows */
  view: any | null;
  pending: Change[];
  flushing: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  attempts: number;
  failed: boolean;
}

const STALE_MS = 15_000;
const MAX_DOC_BYTES = 240_000;
const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

let backend: Backend | null = null;
const entries = new Map<string, Entry>();
const loading = new Map<string, Promise<any | null>>();

export const getBackend = (): Backend | null => backend;

function entry(path: string): Entry {
  let e = entries.get(path);
  if (!e) { e = { base: null, baseAt: 0, loaded: false, view: null, pending: [], flushing: false, timer: null, attempts: 0, failed: false }; entries.set(path, e); }
  return e;
}

function run(doc: any | null, fn: Change): any | null {
  const out = fn(doc);
  return out == null ? null : clone(out);
}

function refreshSync(error?: string | null, fatal?: boolean): void {
  let pending = 0;
  for (const e of entries.values()) if (e.pending.length) pending++;
  const cur = state.sync;
  const next = {
    pending,
    error: error !== undefined ? error : pending === 0 ? null : cur.error,
    fatal: fatal !== undefined ? fatal : pending === 0 ? false : cur.fatal,
  };
  if (next.pending !== cur.pending || next.error !== cur.error || next.fatal !== cur.fatal) setState({ sync: next });
}

/** The current in-memory copy of a document (null when it does not exist or has not been read). */
export function docView(path: string): any | null {
  return entries.get(path)?.view ?? null;
}

export function isLoaded(path: string): boolean {
  return !!entries.get(path)?.loaded;
}

/** Read a document from storage into state (once; later calls reuse it unless `force`). */
export function load(path: string, force = false): Promise<any | null> {
  const e = entry(path);
  if (e.loaded && !force) return Promise.resolve(e.view);
  const running = loading.get(path);
  if (running) return running;
  const p = (async () => {
    const data = await backend!.get(path);
    e.base = data; e.baseAt = Date.now(); e.loaded = true;
    let view = clone(data);
    for (const fn of e.pending) view = run(view, fn);
    e.view = view;
    applyDoc(path, view);
    return view;
  })().finally(() => loading.delete(path));
  loading.set(path, p);
  return p;
}

/** Read every document of a collection into state. */
export async function loadList(col: string): Promise<void> {
  const docs = await backend!.list(col);
  const seen = new Set<string>();
  for (const d of docs) {
    const path = `${col}/${d.id}`;
    seen.add(path);
    const e = entry(path);
    if (e.loaded && !e.pending.length && JSON.stringify(e.base) === JSON.stringify(d.data)) { e.baseAt = Date.now(); continue; }
    e.base = d.data; e.baseAt = Date.now(); e.loaded = true;
    let view = clone(d.data);
    for (const fn of e.pending) view = run(view, fn);
    e.view = view;
    applyDoc(path, view);
  }
  // documents that were loaded before and have since been deleted elsewhere
  for (const [path, e] of entries) {
    if (!path.startsWith(col + '/') || path.slice(col.length + 1).includes('/')) continue;
    if (seen.has(path) || !e.loaded || e.pending.length || e.base == null) continue;
    e.base = null; e.view = null; e.baseAt = Date.now();
    applyDoc(path, null);
  }
}

/** Apply a change to a document now and queue it to be saved. */
export function mutate(path: string, fn: Change, delay = 350): void {
  const e = entry(path);
  e.pending.push(fn);
  e.view = run(clone(e.view), fn);
  e.failed = false;
  applyDoc(path, e.view);
  schedule(path, delay);
  refreshSync();
}

function schedule(path: string, delay: number): void {
  const e = entry(path);
  if (e.timer) clearTimeout(e.timer);
  e.timer = setTimeout(() => { e.timer = null; void flush(path); }, delay);
}

async function flush(path: string): Promise<void> {
  const e = entries.get(path);
  if (!e || e.flushing || !e.pending.length || !backend) return;
  if (e.timer) { clearTimeout(e.timer); e.timer = null; }
  e.flushing = true;
  try {
    const n = e.pending.length;
    let base = e.base, reread = false;
    if (!e.loaded || Date.now() - e.baseAt > STALE_MS) { base = await backend.get(path); reread = true; }
    let next = clone(base);
    for (let i = 0; i < n; i++) next = run(next, e.pending[i]);
    if (next == null) {
      if (base != null || !reread) await backend.remove(path);
    } else {
      if (JSON.stringify(next).length > MAX_DOC_BYTES) throw new StoreError('too_large', 'This record has grown too large to save. Remove some older entries from it.');
      await backend.set(path, next);
    }
    const changedElsewhere = reread && JSON.stringify(base) !== JSON.stringify(e.base);
    e.base = next; e.baseAt = Date.now(); e.loaded = true;
    e.pending.splice(0, n);
    e.attempts = 0;
    if (changedElsewhere || e.pending.length) {
      let view = clone(next);
      for (const fn of e.pending) view = run(view, fn);
      e.view = view;
      if (changedElsewhere) applyDoc(path, view);
    } else e.view = next;
    refreshSync(anyFailed() ? undefined : null);
  } catch (raw) {
    const err = raw instanceof StoreError ? raw : toStoreError(raw);
    e.attempts++;
    if (err.fatal) {
      e.failed = true;
      refreshSync('This screen lost access to your data. Reload the app to carry on; anything shown here that was not saved will need entering again.', true);
    } else if (err.transient || (err.code === 'unavailable')) {
      const wait = RETRY_MS[Math.min(e.attempts - 1, RETRY_MS.length - 1)];
      schedule(path, wait);
      if (e.attempts >= 2) refreshSync("Can't reach your data right now. Your changes are safe on this screen and will be saved as soon as it answers.");
    } else {
      e.failed = true;
      const why = err.code === 'quota_exceeded' ? 'Storage is full. Delete something you no longer need, then try again.'
        : err.code === 'too_large' ? err.message
        : `A change could not be saved (${err.message}).`;
      refreshSync(why, err.code === 'quota_exceeded');
    }
  } finally {
    e.flushing = false;
    if (e.pending.length && !e.timer && !e.failed) schedule(path, 250);
  }
}

function anyFailed(): boolean {
  for (const e of entries.values()) if (e.failed || (e.pending.length && e.attempts >= 2)) return true;
  return false;
}

/** Save everything that is waiting, now. */
export async function flushAll(): Promise<void> {
  const jobs: Promise<void>[] = [];
  for (const [path, e] of entries) if (e.pending.length && !e.flushing) jobs.push(flush(path));
  await Promise.all(jobs);
}

/** Try again after a failure. */
export function retrySync(): void {
  for (const [path, e] of entries) if (e.pending.length) { e.failed = false; e.attempts = 0; schedule(path, 0); }
  refreshSync(null, false);
}

export function hasPending(): boolean {
  for (const e of entries.values()) if (e.pending.length) return true;
  return false;
}

/** Wait until nothing is queued (used before export and before leaving a destructive flow). */
export async function settle(timeoutMs = 20_000): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  await flushAll();
  while (hasPending() && Date.now() < until) {
    await new Promise(r => setTimeout(r, 200));
    await flushAll();
  }
  return !hasPending();
}

/** Forget a document locally (after deleting it and everything below it). */
export function forget(prefix: string): void {
  for (const path of Array.from(entries.keys())) {
    if (path === prefix || path.startsWith(prefix + '/')) {
      const e = entries.get(path)!;
      if (e.timer) clearTimeout(e.timer);
      entries.delete(path);
    }
  }
}

/** Drop everything held in memory (after an import or a full erase); `boot()` then starts clean. */
export function resetEngine(): void {
  for (const e of entries.values()) if (e.timer) clearTimeout(e.timer);
  entries.clear(); loading.clear(); clientJobs.clear();
  setState({
    settings: DEFAULT_SETTINGS, clients: {}, templates: {}, programs: {}, mealPlans: {}, customExercises: {}, customFoods: {},
    calendar: {}, clientData: {}, activity: [], chatIndex: {}, chats: {}, sync: { pending: 0, error: null, fatal: false },
  });
}

// ------------------------------------------------------------------ loading what a screen needs

const clientJobs = new Map<string, Promise<void>>();

export const clientPath = (id: string, rest = ''): string => `clients/${id}${rest ? '/' + rest : ''}`;

/** How many months of workouts open with a client's profile; older ones load on request. */
const RECENT_MONTHS = 12;

/** Load everything a client's profile shows. Safe to call on every render. */
export function ensureClient(id: string): Promise<void> {
  const running = clientJobs.get(id);
  if (running) return running;
  const cd = state.clientData[id];
  if (cd?.status === 'ready') return Promise.resolve();
  const job = (async () => {
    const client = state.clients[id];
    if (!client) return;
    if (!state.clientData[id]) setState(s => patchClientData(s, id, () => ({})));
    try {
      const months = [...client.idx.w].sort().reverse();
      const recent = months.slice(0, RECENT_MONTHS);
      const cur = monthKey(today());
      await Promise.all([
        ...recent.map(m => load(clientPath(id, `workouts/${m}`))),
        ...client.idx.b.map(y => load(clientPath(id, `body/${y}`))),
        load(clientPath(id, `diary/${cur}`)),
        load(clientPath(id, 'misc/notes')),
        load(clientPath(id, 'misc/records')),
        load(clientPath(id, 'misc/draft')),
        load(clientPath(id, 'misc/plan')),
        load(clientPath(id, 'misc/mealplan')),
      ]);
      setState(s => patchClientData(s, id, () => ({ status: 'ready', allWorkouts: months.length <= RECENT_MONTHS })));
    } catch (e) {
      setState(s => patchClientData(s, id, () => ({ status: 'error' })));
      throw e;
    }
  })().finally(() => clientJobs.delete(id));
  clientJobs.set(id, job);
  return job;
}

/** Load a client's whole workout history (needed before rebuilding records, and for all-time charts). */
export async function ensureAllWorkouts(id: string): Promise<void> {
  await ensureClient(id);
  const client = state.clients[id];
  if (!client || state.clientData[id]?.allWorkouts) return;
  await Promise.all(client.idx.w.map(m => load(clientPath(id, `workouts/${m}`))));
  setState(s => patchClientData(s, id, () => ({ allWorkouts: true })));
}

export function ensureDiary(id: string, month: MonthKey): Promise<any> {
  return load(clientPath(id, `diary/${month}`));
}

export function ensureCalendar(month: MonthKey): Promise<any> {
  return load(`calendar/${month}`);
}

export function ensureChat(id: string): Promise<any> {
  return load(`chats/${id}`);
}

async function loadCore(): Promise<void> {
  const cur = monthKey(today());
  await Promise.all([
    loadList('clients'), loadList('templates'), loadList('programs'), loadList('mealplans'),
    load('library/exercises'), load('library/foods'), load('meta/activity'), load('meta/chats'),
    load(`calendar/${addMonthKey(cur, -1)}`), load(`calendar/${cur}`), load(`calendar/${addMonthKey(cur, 1)}`),
  ]);
}

// ------------------------------------------------------------------ boot

export function describeError(e: unknown): string {
  const err = e instanceof StoreError ? e : toStoreError(e);
  if (err.code === 'signed_out' || err.code === 'timeout') return err.message;
  if (err.fatal) return 'This view does not have access to your studio data. Open the app from your own Claude account.';
  if (err.code === 'unavailable') return "Can't reach your data right now. Check your connection and try again.";
  return err.message || 'Something went wrong while opening your studio.';
}

let bootRun = 0;

export async function boot(): Promise<void> {
  const run = ++bootRun;
  setState({ boot: 'loading', bootError: null });
  try {
    if (!backend) backend = await createBackend();
    if (run !== bootRun) return;
    setState({ storage: backend.kind });
    const settings = await load('meta/settings', true);
    if (run !== bootRun) return;
    if (!settings) { setState({ boot: 'onboarding' }); return; }
    await loadCore();
    if (run !== bootRun) return;
    safeLocal('sable.look', (settings as Settings).look ?? 'auto');
    setState({ boot: 'ready' });
  } catch (e) {
    if (run !== bootRun) return;
    console.error('[sable] boot failed', e);
    setState({ boot: 'error', bootError: describeError(e) });
  }
}

/** Create the studio (first run). Nothing is written to storage before this is called. */
export function createStudio(patch: Partial<Settings>): void {
  const now = nowISO();
  mutate('meta/settings', () => ({ ...DEFAULT_SETTINGS, ...patch, createdAt: now, updatedAt: now }), 0);
  setState({ boot: 'ready' });
  void loadCore().catch(e => console.warn('[sable] first load failed', e));
}

/** Re-read what is on screen after the app has been in the background (another device may have changed it). */
let lastRefresh = Date.now();
export async function refreshFromStorage(minAgeMs = 120_000): Promise<void> {
  if (!backend || state.boot !== 'ready' || Date.now() - lastRefresh < minAgeMs) return;
  lastRefresh = Date.now();
  try {
    const paths = Array.from(entries.entries()).filter(([, e]) => e.loaded && !e.pending.length && !e.flushing).map(([p]) => p);
    const singles = paths.filter(p => !/^(clients|templates|programs|mealplans)\/[^/]+$/.test(p));
    await Promise.all([
      loadList('clients'), loadList('templates'), loadList('programs'), loadList('mealplans'),
      ...singles.map(async p => {
        const e = entries.get(p); if (!e || e.pending.length) return;
        const data = await backend!.get(p);
        if (e.pending.length || e.flushing) return;
        if (JSON.stringify(data) !== JSON.stringify(e.base)) { e.base = data; e.view = clone(data); applyDoc(p, e.view); }
        e.baseAt = Date.now();
      }),
    ]);
  } catch (e) { console.warn('[sable] refresh failed', e); }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushAll();
    else void refreshFromStorage();
  });
  window.addEventListener('pagehide', () => { void flushAll(); });
  window.addEventListener('online', () => { if (hasPending()) retrySync(); });
}

// ------------------------------------------------------------------ routing

const PAGES = ['today', 'clients', 'client', 'calendar', 'library', 'assistant', 'prefs', 'live'] as const;

export function routeToHash(r: Route): string {
  let h: string = r.page;
  if (r.id) h += '-' + r.id;
  if (r.tab) h += '-' + r.tab;
  return h;
}

export function hashToRoute(hash: string): Route | null {
  const h = hash.replace(/^#/, '');
  if (!h) return null;
  const parts = h.split('-');
  const page = parts[0] as Route['page'];
  if (!(PAGES as readonly string[]).includes(page)) return null;
  if (page === 'client' || page === 'live') return parts[1] ? { page, id: parts[1], tab: parts[2] } : { page: 'clients' };
  return { page, tab: parts[1] };
}

const sameRoute = (a: Route, b: Route) => a.page === b.page && a.id === b.id && a.tab === b.tab;

export function navigate(route: Route, opts: { replace?: boolean } = {}): void {
  if (sameRoute(route, state.route)) return;
  setState({ route });
  try {
    const hash = '#' + routeToHash(route);
    if (opts.replace) history.replaceState(null, '', hash);
    else location.hash = hash;
  } catch { /* the page still works without the address updating */ }
}

export function initRouter(): void {
  const fromHash = hashToRoute(location.hash);
  if (fromHash) setState({ route: fromHash });
  window.addEventListener('hashchange', () => {
    const r = hashToRoute(location.hash);
    if (r && !sameRoute(r, state.route)) setState({ route: r });
  });
}

/** "Back" always goes up one level; it never walks browser history, which inside Claude belongs to the host page. */
export function goBack(fallback: Route): void {
  navigate(fallback);
}
