/** Everything the app can do to its data. Screens call these; none of them touch storage directly. */

import { applyLogToRecords, buildRecords, logTotals, planEndDate } from '../lib/calc';
import { addDays, dayKey, monthKey, nowISO, today, yearKey, type ISODate, type MonthKey } from '../lib/dates';
import { clone, safeLocal, uid, uniq } from '../lib/util';
import {
  DEFAULT_SETTINGS, clientPath, ensureAllWorkouts, ensureCalendar, ensureClient, forget, getBackend, getState, load, mutate, setState,
} from './store';
import type {
  Activity, ActivityKind, BodyEntry, Chat, Client, ClientPlan, DiaryDay, Exercise, Food, FoodEntry, Habit, ID, LoggedItem, Look, MealPlan,
  Note, NutritionTargets, Pack, Program, Session, SessionDraft, SessionStatus, Settings, WorkoutItem, WorkoutLog, WorkoutTemplate,
} from './types';

// ------------------------------------------------------------------ settings & look

export function applyLook(look: Look): void {
  const root = document.documentElement;
  if (look === 'sand' || look === 'noir') root.dataset.look = look; else delete root.dataset.look;
  safeLocal('sable.look', look);
  requestAnimationFrame(() => {
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    const meta = document.getElementById('themeColor');
    if (bg && meta) meta.setAttribute('content', bg);
  });
}

export function saveSettings(patch: Partial<Settings>): void {
  mutate('meta/settings', d => ({ ...DEFAULT_SETTINGS, ...(d ?? {}), ...patch, updatedAt: nowISO() }));
  if (patch.look) applyLook(patch.look);
}

// ------------------------------------------------------------------ activity feed

export function logActivity(kind: ActivityKind, text: string, clientId?: ID | null, at?: string): void {
  const item: Activity = { id: uid(8), at: at ?? nowISO(), kind, clientId: clientId ?? null, text };
  mutate('meta/activity', d => {
    const items: Activity[] = Array.isArray(d?.items) ? d.items : [];
    return { items: [item, ...items.filter(i => i.id !== item.id)].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 40) };
  }, 1200);
}

// ------------------------------------------------------------------ clients

export function newClient(p: Partial<Client> & { name: string }): Client {
  const now = nowISO();
  const count = Object.keys(getState().clients).length;
  return {
    id: uid(), tint: (count % 6) + 1, photo: null, email: '', phone: '', birthdate: '', sex: '', heightCm: null,
    status: 'active', tags: [], goalType: 'fitness', goalText: '', targetWeightKg: null, targetDate: '', level: 'beginner',
    limitations: '', about: '', startDate: today(), targets: null, packs: [], habits: [], planName: null, planEnd: null,
    stats: { workouts: 0, lastWorkout: null, lastCheckIn: null, weightKg: null, startWeightKg: null, bodyFat: null },
    idx: { w: [], d: [], b: [] }, createdAt: now, updatedAt: now,
    ...p,
  };
}

export function createClient(c: Client): void {
  mutate(clientPath(c.id), () => c, 0);
  setState(s => ({ clientData: { ...s.clientData, [c.id]: { status: 'ready', workouts: {}, body: {}, notes: {}, records: { byExercise: {}, updatedAt: '' }, draft: null, diary: {}, plan: null, mealPlan: null, allWorkouts: true } } }));
  if (!c.demo) logActivity('client', `${c.name} joined the studio`, c.id);
}

/** Change some fields of a client. Never replaces packs, stats or the index wholesale from a form. */
export function patchClient(id: ID, patch: Partial<Client>): void {
  mutate(clientPath(id), d => (d ? { ...d, ...patch, updatedAt: nowISO() } : d));
}

function touchIndex(id: ID, key: 'w' | 'd' | 'b', value: string): void {
  const c = getState().clients[id];
  if (!c || c.idx[key].includes(value)) return;
  mutate(clientPath(id), d => {
    if (!d) return d;
    const idx = { w: d.idx?.w ?? [], d: d.idx?.d ?? [], b: d.idx?.b ?? [] };
    if (!idx[key].includes(value)) idx[key] = [...idx[key], value].sort();
    return { ...d, idx };
  }, 0);
}

export async function deleteClient(id: ID): Promise<void> {
  const b = getBackend();
  const c = getState().clients[id];
  if (!b || !c) return;
  await ensureClient(id).catch(() => {});
  const cd = getState().clientData[id];
  const paths = new Set<string>();
  c.idx.w.forEach(m => paths.add(`workouts/${m}`));
  c.idx.d.forEach(m => paths.add(`diary/${m}`));
  c.idx.b.forEach(y => paths.add(`body/${y}`));
  ['notes', 'records', 'draft', 'plan', 'mealplan'].forEach(k => paths.add(`misc/${k}`));
  for (const col of ['workouts', 'diary', 'body', 'misc']) {
    try { (await b.list(clientPath(id, col))).forEach(d => paths.add(`${col}/${d.id}`)); } catch { /* the index covers the rest */ }
  }
  // progress photos
  if (b.files && cd) {
    const refs: string[] = [];
    for (const year of Object.values(cd.body)) for (const e of Object.values(year)) for (const ph of e.photos ?? []) refs.push(ph.ref);
    if (c.photo) refs.push(c.photo);
    await Promise.all(refs.map(r => b.files!.remove(r).catch(() => {})));
  }
  await Promise.all(Array.from(paths).map(p => b.remove(clientPath(id, p))));
  paths.forEach(p => forget(clientPath(id, p)));
  // booked sessions
  let months: MonthKey[] = Object.keys(getState().calendar);
  try { months = uniq([...months, ...(await b.list('calendar')).map(d => d.id)]); } catch { /* loaded months only */ }
  await Promise.all(months.map(m => ensureCalendar(m).catch(() => {})));
  for (const m of months) {
    const items = getState().calendar[m] ?? {};
    if (Object.values(items).some(s => s.clientId === id)) {
      mutate(`calendar/${m}`, d => {
        if (!d?.items) return d;
        for (const k of Object.keys(d.items)) if (d.items[k].clientId === id) delete d.items[k];
        return d;
      }, 0);
    }
  }
  mutate(clientPath(id), () => null, 0);
  safeLocal('sable.draft.' + id, null);
  setState(s => { const next = { ...s.clientData }; delete next[id]; return { clientData: next }; });
}

// ------------------------------------------------------------------ session packs (credits)

export function savePack(clientId: ID, pack: Pack): void {
  const isNew = !getState().clients[clientId]?.packs.some(p => p.id === pack.id);
  mutate(clientPath(clientId), d => {
    if (!d) return d;
    const packs: Pack[] = d.packs ?? [];
    const i = packs.findIndex(p => p.id === pack.id);
    if (i >= 0) packs[i] = pack; else packs.push(pack);
    return { ...d, packs, updatedAt: nowISO() };
  });
  if (isNew) logActivity('pack', `${getState().clients[clientId]?.name ?? 'Client'} bought ${pack.label}`, clientId);
}

export function deletePack(clientId: ID, packId: ID): void {
  mutate(clientPath(clientId), d => (d ? { ...d, packs: (d.packs ?? []).filter((p: Pack) => p.id !== packId), updatedAt: nowISO() } : d));
}

/** The pack a credit would come from: the oldest one that still has sessions left. */
export function packToCharge(c: Client | undefined): Pack | null {
  if (!c) return null;
  return [...c.packs].sort((a, b) => (a.purchasedAt < b.purchasedAt ? -1 : 1)).find(p => p.used < p.sessions) ?? null;
}

function adjustCredit(clientId: ID, packId: ID, delta: 1 | -1): void {
  mutate(clientPath(clientId), d => {
    if (!d) return d;
    const packs: Pack[] = d.packs ?? [];
    const p = packs.find(x => x.id === packId);
    if (p) p.used = Math.max(0, p.used + delta);
    return { ...d, packs };
  }, 0);
}

// ------------------------------------------------------------------ calendar

function putSession(s: Session): void {
  mutate(`calendar/${monthKey(s.date)}`, d => {
    const doc = d ?? { items: {} };
    doc.items = doc.items ?? {};
    doc.items[s.id] = s;
    return doc;
  });
}

function dropSession(s: Pick<Session, 'id' | 'date'>): void {
  mutate(`calendar/${monthKey(s.date)}`, d => {
    if (d?.items) delete d.items[s.id];
    return d ?? null;
  });
}

export function newSession(p: Partial<Session> & { clientId: ID; date: ISODate; time: string }): Session {
  return { id: uid(), minutes: getState().settings.sessionMinutes || 60, status: 'scheduled', title: '', location: '', note: '', charged: false, packId: null, logId: null, planDayId: null, templateId: null, seriesId: null, ...p };
}

/** Create or update a booking. Pass the previous version when the date may have changed. */
export function saveSession(s: Session, prev?: Session): void {
  if (prev && monthKey(prev.date) !== monthKey(s.date)) dropSession(prev);
  putSession(s);
}

/** Book the same slot every week. Returns how many sessions were created. */
export function saveSeries(first: Session, weeks: number): number {
  const seriesId = uid();
  let n = 0;
  for (let i = 0; i < weeks; i++) {
    putSession({ ...first, id: i === 0 ? first.id : uid(), date: addDays(first.date, i * 7), seriesId });
    n++;
  }
  return n;
}

/**
 * Mark a booking completed, missed or cancelled, taking or returning a session credit as asked.
 * A credit is only ever taken once per booking.
 */
export function setSessionStatus(s: Session, status: SessionStatus, opts: { charge?: boolean; logId?: ID | null } = {}): Session {
  const next: Session = { ...s, status };
  if (opts.logId !== undefined) next.logId = opts.logId;
  const wantCharge = status === 'completed' ? opts.charge !== false : status === 'no_show' ? opts.charge === true : false;
  if (wantCharge && !s.charged) {
    const pack = packToCharge(getState().clients[s.clientId]);
    if (pack) { adjustCredit(s.clientId, pack.id, 1); next.charged = true; next.packId = pack.id; }
  } else if (!wantCharge && s.charged && s.packId) {
    adjustCredit(s.clientId, s.packId, -1); next.charged = false; next.packId = null;
  }
  putSession(next);
  if (status === 'completed' && s.status !== 'completed') {
    const name = getState().clients[s.clientId]?.name;
    if (name) logActivity('session', `Session with ${name} completed`, s.clientId);
  }
  return next;
}

export function deleteSession(s: Session): void {
  if (s.charged && s.packId) adjustCredit(s.clientId, s.packId, -1);
  dropSession(s);
}

/** Remove this booking and every later, still-scheduled one of the same weekly series. */
export async function deleteSeriesFrom(s: Session): Promise<number> {
  if (!s.seriesId) { deleteSession(s); return 1; }
  const months: MonthKey[] = [];
  for (let i = 0, m = monthKey(s.date); i < 14; i++) { months.push(m); m = monthKey(addDays(m + '-28', 7)); }
  await Promise.all(months.map(m => ensureCalendar(m).catch(() => {})));
  let n = 0;
  for (const m of months) {
    for (const x of Object.values(getState().calendar[m] ?? {})) {
      if (x.seriesId === s.seriesId && x.date >= s.date && (x.status === 'scheduled' || x.id === s.id)) { deleteSession(x); n++; }
    }
  }
  return n;
}

// ------------------------------------------------------------------ workouts

export function toLoggedItems(items: WorkoutItem[]): LoggedItem[] {
  return items.map(it => ({
    id: uid(8), exerciseId: it.exerciseId, name: it.name, mode: it.mode, group: it.group ?? null, note: it.note ?? '',
    target: { sets: it.sets, reps: it.reps, weightKg: it.weightKg ?? null, restSec: it.restSec ?? null, rpe: it.rpe ?? null },
    sets: Array.from({ length: Math.max(1, it.sets || 1) }, () => ({ w: null, r: null, t: null, d: null, rpe: null, done: false })),
  }));
}

function putLog(log: WorkoutLog): void {
  mutate(clientPath(log.clientId, `workouts/${monthKey(log.date)}`), d => {
    const doc = d ?? { items: {} };
    doc.items = doc.items ?? {};
    doc.items[log.id] = log;
    return doc;
  }, 0);
}

function allLogs(clientId: ID): WorkoutLog[] {
  const cd = getState().clientData[clientId];
  const out: WorkoutLog[] = [];
  if (cd) for (const month of Object.values(cd.workouts)) out.push(...Object.values(month));
  return out;
}

export interface LogInput {
  clientId: ID; date: ISODate; name: string; items: LoggedItem[];
  note?: string; effort?: number | null; minutes?: number | null; startedAt?: string | null; sessionId?: ID | null; planDayId?: ID | null; demo?: boolean;
}

/** Save a finished workout. Works out totals and personal records, and keeps the client's stats in step. */
export function addWorkoutLog(input: LogInput, opts: { quiet?: boolean } = {}): WorkoutLog {
  const cd = getState().clientData[input.clientId];
  const now = nowISO();
  const items = clone(input.items).map(it => ({ ...it, sets: it.sets.filter(s => s.done) })).filter(it => it.sets.length);
  const records = clone(cd?.records ?? { byExercise: {}, updatedAt: '' });
  const prs = applyLogToRecords(records, items, input.date);
  const log: WorkoutLog = {
    id: uid(), clientId: input.clientId, date: input.date, name: input.name || 'Workout', startedAt: input.startedAt ?? null, minutes: input.minutes ?? null,
    items, note: input.note ?? '', effort: input.effort ?? null, sessionId: input.sessionId ?? null, planDayId: input.planDayId ?? null,
    ...logTotals(items), prs, createdAt: now, updatedAt: now, ...(input.demo ? { demo: true } : {}),
  };
  touchIndex(log.clientId, 'w', monthKey(log.date));
  putLog(log);
  mutate(clientPath(log.clientId, 'misc/records'), d => {
    const r = d ?? { byExercise: {}, updatedAt: '' };
    r.byExercise = r.byExercise ?? {};
    applyLogToRecords(r, clone(items), log.date);
    return r;
  }, 0);
  mutate(clientPath(log.clientId), d => {
    if (!d) return d;
    const stats = { ...(d.stats ?? {}) };
    stats.workouts = (stats.workouts ?? 0) + 1;
    if (!stats.lastWorkout || log.date > stats.lastWorkout) stats.lastWorkout = log.date;
    return { ...d, stats };
  }, 0);
  if (!opts.quiet) {
    const name = getState().clients[log.clientId]?.name ?? 'Client';
    logActivity(prs.length ? 'pr' : 'workout', prs.length ? `${name} · ${log.name} · ${prs.length} personal ${prs.length === 1 ? 'record' : 'records'}` : `${name} · ${log.name}`, log.clientId);
  }
  return log;
}

function refreshWorkoutStats(clientId: ID): void {
  const logs = allLogs(clientId);
  const last = logs.reduce<ISODate | null>((m, l) => (!m || l.date > m ? l.date : m), null);
  mutate(clientPath(clientId), d => (d ? { ...d, stats: { ...(d.stats ?? {}), workouts: logs.length, lastWorkout: last } } : d), 0);
}

async function rebuildRecords(clientId: ID, editedId?: ID): Promise<void> {
  const logs = clone(allLogs(clientId));
  const { records, prsByLog } = buildRecords(logs, true);
  mutate(clientPath(clientId, 'misc/records'), () => records, 0);
  if (editedId) {
    const log = logs.find(l => l.id === editedId);
    if (log) putLog({ ...log, prs: prsByLog[log.id] ?? [] });
  }
}

/** Change a workout that was already saved. */
export async function updateWorkoutLog(prev: WorkoutLog, patch: Partial<LogInput>): Promise<void> {
  await ensureAllWorkouts(prev.clientId);
  const items = patch.items ? clone(patch.items).map(it => ({ ...it, sets: it.sets.filter(s => s.done) })).filter(it => it.sets.length) : prev.items;
  const next: WorkoutLog = { ...prev, ...patch, items, ...logTotals(items), updatedAt: nowISO() } as WorkoutLog;
  if (monthKey(prev.date) !== monthKey(next.date)) {
    mutate(clientPath(prev.clientId, `workouts/${monthKey(prev.date)}`), d => { if (d?.items) delete d.items[prev.id]; return d ?? null; }, 0);
    touchIndex(next.clientId, 'w', monthKey(next.date));
  }
  putLog(next);
  await rebuildRecords(next.clientId, next.id);
  refreshWorkoutStats(next.clientId);
}

export async function deleteWorkoutLog(log: WorkoutLog): Promise<void> {
  await ensureAllWorkouts(log.clientId);
  mutate(clientPath(log.clientId, `workouts/${monthKey(log.date)}`), d => { if (d?.items) delete d.items[log.id]; return d ?? null; }, 0);
  // The booking stays done and paid for; it just no longer points at a workout that is gone.
  const linked = Object.values(getState().calendar).flatMap(month => Object.values(month)).find(x => x.logId === log.id);
  if (linked) putSession({ ...linked, logId: null });
  await rebuildRecords(log.clientId);
  refreshWorkoutStats(log.clientId);
}

/** Keep the in-progress session safe: on the device at once, and in storage a moment later. */
export function saveDraft(clientId: ID, draft: SessionDraft | null): void {
  safeLocal('sable.draft.' + clientId, draft ? JSON.stringify(draft) : null);
  mutate(clientPath(clientId, 'misc/draft'), () => draft, draft ? 2500 : 0);
}

/** The newest copy of an in-progress session, from storage or from this device. */
export function readDraft(clientId: ID): SessionDraft | null {
  const data = getState().clientData[clientId];
  const stored = data?.draft ?? null;
  let local: SessionDraft | null = null;
  try { const raw = safeLocal('sable.draft.' + clientId); if (raw) local = JSON.parse(raw) as SessionDraft; } catch { local = null; }
  if (local && !stored) {
    // A copy left behind on this device: the session was finished somewhere else, or abandoned long ago.
    const started = local.startedAt;
    const finished = !!data && Object.values(data.workouts).some(month => Object.values(month).some(l => l.startedAt === started));
    const stale = Date.now() - Date.parse(local.updatedAt) > 18 * 3600_000;
    if (finished || stale) { safeLocal('sable.draft.' + clientId, null); return null; }
  }
  if (local && (!stored || local.updatedAt > stored.updatedAt)) return local;
  return stored;
}

// ------------------------------------------------------------------ plans & targets

export function assignPlan(clientId: ID, plan: ClientPlan | null, opts: { quiet?: boolean } = {}): void {
  mutate(clientPath(clientId, 'misc/plan'), () => plan, 0);
  patchClient(clientId, { planName: plan?.name ?? null, planEnd: plan ? planEndDate(plan) : null });
  if (plan && !opts.quiet) logActivity('plan', `${getState().clients[clientId]?.name ?? 'Client'} started ${plan.name}`, clientId);
}

/** Edit the client's own copy of their plan without restarting it. */
export function updatePlan(clientId: ID, plan: ClientPlan): void {
  mutate(clientPath(clientId, 'misc/plan'), () => plan);
  patchClient(clientId, { planName: plan.name, planEnd: planEndDate(plan) });
}

export function planFromProgram(p: Program, startDate: ISODate): ClientPlan {
  return { programId: p.id, name: p.name, note: p.note ?? '', startDate, weeks: p.weeks, days: clone(p.days), weekdays: [...p.weekdays] };
}

export function assignMealPlan(clientId: ID, plan: MealPlan | null): void {
  mutate(clientPath(clientId, 'misc/mealplan'), () => plan, 0);
}

export function saveTargets(clientId: ID, targets: NutritionTargets | null): void {
  patchClient(clientId, { targets });
}

export function saveHabits(clientId: ID, habits: Habit[]): void {
  patchClient(clientId, { habits });
}

// ------------------------------------------------------------------ body & check-ins

function allBody(clientId: ID): BodyEntry[] {
  const cd = getState().clientData[clientId];
  const out: BodyEntry[] = [];
  if (cd) for (const year of Object.values(cd.body)) out.push(...Object.values(year));
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt < b.createdAt ? -1 : 1)));
}

function refreshBodyStats(clientId: ID): void {
  const entries = allBody(clientId);
  const weights = entries.filter(e => e.weightKg);
  const fats = entries.filter(e => e.bodyFat);
  const patch = {
    weightKg: weights.length ? weights[weights.length - 1].weightKg! : null,
    startWeightKg: weights.length ? weights[0].weightKg! : null,
    bodyFat: fats.length ? fats[fats.length - 1].bodyFat! : null,
    lastCheckIn: entries.length ? entries[entries.length - 1].date : null,
  };
  mutate(clientPath(clientId), d => (d ? { ...d, stats: { ...(d.stats ?? {}), ...patch } } : d), 0);
}

export function saveBodyEntry(clientId: ID, e: BodyEntry, prev?: BodyEntry, opts: { quiet?: boolean } = {}): void {
  if (prev && yearKey(prev.date) !== yearKey(e.date)) {
    mutate(clientPath(clientId, `body/${yearKey(prev.date)}`), d => { if (d?.items) delete d.items[prev.id]; return d ?? null; }, 0);
  }
  touchIndex(clientId, 'b', yearKey(e.date));
  mutate(clientPath(clientId, `body/${yearKey(e.date)}`), d => {
    const doc = d ?? { items: {} };
    doc.items = doc.items ?? {};
    doc.items[e.id] = e;
    return doc;
  }, 0);
  refreshBodyStats(clientId);
  if (!prev && !opts.quiet) logActivity('checkin', `${getState().clients[clientId]?.name ?? 'Client'} checked in`, clientId);
}

export async function deleteBodyEntry(clientId: ID, e: BodyEntry): Promise<void> {
  mutate(clientPath(clientId, `body/${yearKey(e.date)}`), d => { if (d?.items) delete d.items[e.id]; return d ?? null; }, 0);
  refreshBodyStats(clientId);
  const files = getBackend()?.files;
  if (files) await Promise.all((e.photos ?? []).map(p => files.remove(p.ref).catch(() => {})));
}

// ------------------------------------------------------------------ food diary

function editDay(clientId: ID, date: ISODate, fn: (day: DiaryDay) => void): void {
  const mk = monthKey(date), dk = dayKey(date);
  touchIndex(clientId, 'd', mk);
  mutate(clientPath(clientId, `diary/${mk}`), d => {
    const doc = d ?? { days: {} };
    doc.days = doc.days ?? {};
    const day: DiaryDay = doc.days[dk] ?? { entries: [] };
    day.entries = day.entries ?? [];
    fn(day);
    doc.days[dk] = day;
    return doc;
  });
}

export function addFoodEntries(clientId: ID, date: ISODate, entries: FoodEntry[]): void {
  editDay(clientId, date, day => {
    for (const e of entries) if (!day.entries.some(x => x.id === e.id)) day.entries.push(e);
  });
}

export function updateFoodEntry(clientId: ID, date: ISODate, entry: FoodEntry): void {
  editDay(clientId, date, day => {
    const i = day.entries.findIndex(x => x.id === entry.id);
    if (i >= 0) day.entries[i] = entry; else day.entries.push(entry);
  });
}

export function removeFoodEntry(clientId: ID, date: ISODate, entryId: ID): void {
  editDay(clientId, date, day => { day.entries = day.entries.filter(x => x.id !== entryId); });
}

export function setWater(clientId: ID, date: ISODate, ml: number): void {
  editDay(clientId, date, day => { day.waterMl = Math.max(0, Math.round(ml)); });
}

export function toggleHabit(clientId: ID, date: ISODate, habitId: ID, done: boolean): void {
  editDay(clientId, date, day => { day.habits = { ...(day.habits ?? {}), [habitId]: done }; });
}

export function setDayNote(clientId: ID, date: ISODate, note: string): void {
  editDay(clientId, date, day => { day.note = note; });
}

/** Copy one day's food into another day (ids are fresh, so the copy can be edited on its own). */
export function copyDay(clientId: ID, entries: FoodEntry[], to: ISODate): void {
  addFoodEntries(clientId, to, entries.map(e => ({ ...e, id: uid(8) })));
}

// ------------------------------------------------------------------ notes

export function saveNote(clientId: ID, note: Note): void {
  mutate(clientPath(clientId, 'misc/notes'), d => {
    const doc = d ?? { items: {} };
    doc.items = doc.items ?? {};
    doc.items[note.id] = note;
    return doc;
  });
}

export function deleteNote(clientId: ID, noteId: ID): void {
  mutate(clientPath(clientId, 'misc/notes'), d => { if (d?.items) delete d.items[noteId]; return d ?? null; });
}

// ------------------------------------------------------------------ library

export function saveTemplate(t: WorkoutTemplate): void {
  mutate(`templates/${t.id}`, d => ({ ...t, createdAt: d?.createdAt ?? t.createdAt ?? nowISO(), updatedAt: nowISO() }));
}
export function deleteTemplate(id: ID): void { mutate(`templates/${id}`, () => null, 0); }

export function saveProgram(p: Program): void {
  mutate(`programs/${p.id}`, d => ({ ...p, createdAt: d?.createdAt ?? p.createdAt ?? nowISO(), updatedAt: nowISO() }));
}
export function deleteProgram(id: ID): void { mutate(`programs/${id}`, () => null, 0); }

export function saveMealPlan(p: MealPlan): void {
  mutate(`mealplans/${p.id}`, d => ({ ...p, createdAt: d?.createdAt ?? p.createdAt ?? nowISO(), updatedAt: nowISO() }));
}
export function deleteMealPlan(id: ID): void { mutate(`mealplans/${id}`, () => null, 0); }

export function saveCustomExercise(e: Exercise): void {
  mutate('library/exercises', d => {
    const doc = d ?? { items: {} };
    doc.items = doc.items ?? {};
    doc.items[e.id] = { ...e, custom: true };
    return doc;
  });
}
export function deleteCustomExercise(id: string): void {
  mutate('library/exercises', d => { if (d?.items) delete d.items[id]; return d ?? null; });
}

export function saveCustomFood(f: Food): void {
  mutate('library/foods', d => {
    const doc = d ?? { items: {} };
    doc.items = doc.items ?? {};
    doc.items[f.id] = { ...f, custom: true };
    return doc;
  });
}
export function deleteCustomFood(id: string): void {
  mutate('library/foods', d => { if (d?.items) delete d.items[id]; return d ?? null; });
}

// ------------------------------------------------------------------ assistant chats

const MAX_TURNS = 60, MAX_TURN_CHARS = 14_000, MAX_CHATS = 40;

export function saveChat(chat: Chat): void {
  const turns = chat.turns.slice(-MAX_TURNS).map(t => (t.content.length > MAX_TURN_CHARS ? { ...t, content: t.content.slice(0, MAX_TURN_CHARS) } : t));
  const doc: Chat = { ...chat, turns, updatedAt: nowISO() };
  mutate(`chats/${chat.id}`, () => doc, 900);
  const drop: ID[] = [];
  mutate('meta/chats', d => {
    const items = { ...(d?.items ?? {}) };
    items[chat.id] = { id: chat.id, title: chat.title, clientId: chat.clientId ?? null, updatedAt: doc.updatedAt };
    const ids = Object.keys(items).sort((a, b) => (items[a].updatedAt < items[b].updatedAt ? 1 : -1));
    for (const old of ids.slice(MAX_CHATS)) { delete items[old]; if (!drop.includes(old)) drop.push(old); }
    return { items };
  }, 900);
  for (const id of drop) mutate(`chats/${id}`, () => null, 0);
}

export function deleteChat(id: ID): void {
  mutate(`chats/${id}`, () => null, 0);
  mutate('meta/chats', d => { if (d?.items) delete d.items[id]; return d ?? null; }, 0);
}

// ------------------------------------------------------------------ photos

/** Shrink a photo before it is stored: long edge 1600 px, JPEG. */
export async function shrinkImage(file: Blob, maxEdge = 1600, quality = 0.86): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const out = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', quality));
    return out ?? file;
  } catch { return file; }
}

export async function storePhoto(file: Blob, maxEdge = 1600): Promise<string> {
  const files = getBackend()?.files;
  if (!files) throw new Error('Photos are not available in this view.');
  return files.put(await shrinkImage(file, maxEdge));
}

export async function removePhoto(ref: string): Promise<void> {
  await getBackend()?.files?.remove(ref).catch(() => {});
}

const urlCache = new Map<string, Promise<string>>();
export function photoUrl(ref: string): Promise<string> {
  let p = urlCache.get(ref);
  if (!p) {
    const files = getBackend()?.files;
    p = files ? files.url(ref) : Promise.reject(new Error('Photos are not available in this view.'));
    urlCache.set(ref, p);
    p.catch(() => urlCache.delete(ref));
  }
  return p;
}

export const photosAvailable = (): boolean => !!getBackend()?.files;

export { load };
