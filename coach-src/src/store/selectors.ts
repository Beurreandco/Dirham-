/** Read-only views over app state. Call these inside useMemo with the slices they need. */

import { bestSet, creditsLeft, dayTotals, e1rm, itemVolume, unpaidTotal, type Totals } from '../lib/calc';
import { addDays, dayKey, diffDays, monthKey, today, type ISODate, type MonthKey } from '../lib/dates';
import { plural } from '../lib/util';
import type { BodyEntry, Client, ClientData, DiaryDay, ID, LoggedSet, MeasureKey, Note, Session, State, WorkoutLog } from './types';

export function clientList(clients: Record<ID, Client>, includeArchived = false): Client[] {
  return Object.values(clients)
    .filter(c => includeArchived || c.status !== 'archived')
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function logsOf(cd: ClientData | undefined): WorkoutLog[] {
  const out: WorkoutLog[] = [];
  if (cd) for (const month of Object.values(cd.workouts)) out.push(...Object.values(month));
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.createdAt < b.createdAt ? 1 : -1)));
}

export function bodyOf(cd: ClientData | undefined): BodyEntry[] {
  const out: BodyEntry[] = [];
  if (cd) for (const year of Object.values(cd.body)) out.push(...Object.values(year));
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt < b.createdAt ? -1 : 1)));
}

export function notesOf(cd: ClientData | undefined): Note[] {
  const out = cd ? Object.values(cd.notes) : [];
  return out.sort((a, b) => (!!a.pinned !== !!b.pinned ? (a.pinned ? -1 : 1) : a.date < b.date ? 1 : a.date > b.date ? -1 : (a.createdAt < b.createdAt ? 1 : -1)));
}

export function diaryDay(cd: ClientData | undefined, date: ISODate): DiaryDay | undefined {
  return cd?.diary[monthKey(date)]?.days[dayKey(date)];
}

export interface DayNutrition { date: ISODate; totals: Totals; logged: boolean; waterMl: number; }

/** One row per day between two dates (inclusive), whether or not anything was logged. */
export function diaryRange(cd: ClientData | undefined, from: ISODate, to: ISODate): DayNutrition[] {
  const out: DayNutrition[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const day = diaryDay(cd, d);
    out.push({ date: d, totals: dayTotals(day), logged: !!day && day.entries.length > 0, waterMl: day?.waterMl ?? 0 });
  }
  return out;
}

export function sessionsBetween(calendar: Record<MonthKey, Record<ID, Session>>, from: ISODate, to: ISODate): Session[] {
  const out: Session[] = [];
  for (const [m, items] of Object.entries(calendar)) {
    if (m < monthKey(from) || m > monthKey(to)) continue;
    for (const s of Object.values(items)) if (s.date >= from && s.date <= to) out.push(s);
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

export function sessionsOn(calendar: Record<MonthKey, Record<ID, Session>>, date: ISODate): Session[] {
  return sessionsBetween(calendar, date, date);
}

export function nextSessionFor(calendar: Record<MonthKey, Record<ID, Session>>, clientId: ID, from: ISODate = today()): Session | null {
  return sessionsBetween(calendar, from, addDays(from, 62)).find(s => s.clientId === clientId && s.status === 'scheduled') ?? null;
}

export interface ExercisePoint { date: ISODate; logId: ID; top: LoggedSet | null; e1rm: number; volume: number; reps: number; seconds: number; }

/** One point per workout in which the exercise was done, oldest first. */
export function exerciseHistory(logs: WorkoutLog[], exerciseId: string): ExercisePoint[] {
  const out: ExercisePoint[] = [];
  for (const log of logs) {
    for (const it of log.items) {
      if (it.exerciseId !== exerciseId) continue;
      const top = bestSet(it);
      out.push({
        date: log.date, logId: log.id, top,
        e1rm: top && it.mode === 'weight' ? e1rm(top.w ?? 0, top.r ?? 0) : 0,
        volume: itemVolume(it),
        reps: Math.max(0, ...it.sets.filter(s => s.done).map(s => s.r ?? 0)),
        seconds: Math.max(0, ...it.sets.filter(s => s.done).map(s => s.t ?? 0)),
      });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Exercises a client has logged, most often first. */
export function exercisesLogged(cd: ClientData | undefined): { id: string; name: string; count: number }[] {
  if (!cd) return [];
  return Object.entries(cd.records.byExercise).map(([id, r]) => ({ id, name: r.name, count: r.count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function measureSeries(entries: BodyEntry[], key: MeasureKey): { date: ISODate; value: number }[] {
  return entries.filter(e => e.measures?.[key]).map(e => ({ date: e.date, value: e.measures![key]! }));
}

// ---------- what needs the coach's attention ----------

export type AttentionKind = 'credits' | 'payment' | 'inactive' | 'checkin' | 'plan' | 'booking';
export interface Attention { clientId: ID; kind: AttentionKind; text: string; weight: number; }

export function attentionFor(c: Client, calendar: Record<MonthKey, Record<ID, Session>>, on: ISODate = today()): Attention[] {
  if (c.status !== 'active') return [];
  const out: Attention[] = [];
  const left = creditsLeft(c);
  if (c.packs.length && left === 0) out.push({ clientId: c.id, kind: 'credits', text: 'No sessions left', weight: 9 });
  else if (c.packs.length && left <= 2) out.push({ clientId: c.id, kind: 'credits', text: `${plural(left, 'session')} left`, weight: 6 });
  if (unpaidTotal(c) > 0) out.push({ clientId: c.id, kind: 'payment', text: 'Payment due', weight: 8 });
  const since = c.stats.lastWorkout ?? c.startDate;
  const idle = diffDays(since, on);
  if (idle >= 10) out.push({ clientId: c.id, kind: 'inactive', text: c.stats.lastWorkout ? `No workout in ${idle} days` : 'No workout logged yet', weight: 5 + Math.min(3, idle / 14) });
  const lastCheck = c.stats.lastCheckIn ?? c.startDate;
  if (diffDays(lastCheck, on) >= 21) out.push({ clientId: c.id, kind: 'checkin', text: c.stats.lastCheckIn ? 'Check-in overdue' : 'No check-in yet', weight: 3 });
  if (c.planEnd) {
    const left2 = diffDays(on, c.planEnd);
    if (left2 < 0) out.push({ clientId: c.id, kind: 'plan', text: 'Plan has ended', weight: 7 });
    else if (left2 <= 7) out.push({ clientId: c.id, kind: 'plan', text: left2 === 0 ? 'Plan ends today' : `Plan ends in ${plural(left2, 'day')}`, weight: 4 });
  }
  const m = monthKey(on);
  if (calendar[m] && !nextSessionFor(calendar, c.id, on) && (c.stats.workouts > 0 || c.packs.length > 0)) out.push({ clientId: c.id, kind: 'booking', text: 'Nothing booked', weight: 2 });
  return out;
}

export function attentionList(s: Pick<State, 'clients' | 'calendar'>, on: ISODate = today()): Attention[] {
  const out: Attention[] = [];
  for (const c of Object.values(s.clients)) out.push(...attentionFor(c, s.calendar, on));
  return out.sort((a, b) => b.weight - a.weight);
}

/** The single most important flag per client, for list rows. */
export function topAttention(c: Client, calendar: Record<MonthKey, Record<ID, Session>>): Attention | null {
  return attentionFor(c, calendar).sort((a, b) => b.weight - a.weight)[0] ?? null;
}
