/** Helpers shared by the live session screen and the Training tab: how sets read, what to pre-fill, what a workout sums up to. */

import { bestSet, e1rm, isLivePR, parseReps, parseSeconds } from '../lib/calc';
import { fmtClock, fmtDate, fmtDuration, type ISODate } from '../lib/dates';
import { fmtNum, kgTo, plural, round, showLoad, toKg, uid } from '../lib/util';
import type { ExMode, ExerciseRecord, LoggedItem, LoggedSet, SessionDraft, WorkoutItem, WorkoutLog } from '../store/types';

export type WU = 'kg' | 'lb';

/**
 * The in-progress session as this screen keeps it. The extra fields ride along in the stored draft,
 * so a reload (or another device) picks the session up exactly where it was.
 */
export interface LiveDraft extends SessionDraft {
  /** 'log' when a past workout is being written up: no clock and no rest timer */
  mode?: 'live' | 'log';
  /** the running rest countdown, as wall-clock times so it survives the app being in the background */
  rest?: { endsAt: number; total: number; itemId: string } | null;
  /** the day of the linked booking, so it can be found again when the session is finished */
  sessionDate?: ISODate | null;
}

// ------------------------------------------------------------------ units for typing

/** A stored load as a number to type over, in the coach's unit. */
export function loadIn(kg: number | null | undefined, u: WU): number | null {
  return kg == null || !isFinite(kg) ? null : round(kgTo(kg, u), u === 'lb' ? 1 : 2);
}
export function loadOut(v: number | null, u: WU): number | null {
  return v == null ? null : round(toKg(v, u), 3);
}

// ------------------------------------------------------------------ how things read

export function fmtSecs(t: number | null | undefined): string {
  const s = Math.max(0, Math.round(t ?? 0));
  return s < 60 ? `${s} s` : fmtClock(s);
}

export function fmtRest(sec: number): string {
  return sec < 60 ? `${sec} s` : sec % 60 === 0 ? `${sec / 60} min` : fmtClock(sec);
}

/** One logged set in words: "60 kg × 8", "12 reps", "45 s", "20 min · 3.2 km". */
export function setLabel(mode: ExMode, s: LoggedSet, u: WU): string {
  if (mode === 'weight') return s.w ? `${showLoad(s.w, u)} ${u} × ${s.r ?? 0}` : plural(s.r ?? 0, 'rep');
  if (mode === 'bodyweight') return s.w ? `${plural(s.r ?? 0, 'rep')} + ${showLoad(s.w, u)} ${u}` : plural(s.r ?? 0, 'rep');
  if (mode === 'time') return `${s.w ? `${showLoad(s.w, u)} ${u} · ` : ''}${fmtSecs(s.t)}`;
  const parts = [s.t ? `${fmtNum((s.t ?? 0) / 60, 1)} min` : '', s.d ? `${fmtNum(s.d, 2)} km` : ''].filter(Boolean);
  return parts.join(' · ') || 'Done';
}

/** The sets of one exercise on one line, repeats folded: "60 kg × 8 ×2, 62.5 kg × 6". */
export function setsLine(it: Pick<LoggedItem, 'mode' | 'sets'>, u: WU, doneOnly = true): string {
  const out: { t: string; n: number }[] = [];
  for (const s of it.sets) {
    if (doneOnly && !s.done) continue;
    const t = setLabel(it.mode, s, u);
    const last = out[out.length - 1];
    if (last && last.t === t) last.n++; else out.push({ t, n: 1 });
  }
  return out.map(o => (o.n > 1 ? `${o.n} × ${o.t}` : o.t)).join(', ');
}

/** What the plan asks for: "4 × 6 · 50 kg · rest 2 min". */
export function targetLine(t: LoggedItem['target'] | Pick<WorkoutItem, 'sets' | 'reps' | 'weightKg' | 'restSec' | 'rpe'> | null | undefined, mode: ExMode, u: WU, withRest = true): string {
  if (!t) return '';
  const parts = [`${t.sets} × ${t.reps || (mode === 'time' ? '30 s' : mode === 'cardio' ? '10 min' : '10')}`];
  if (t.weightKg && (mode === 'weight' || mode === 'time' || mode === 'bodyweight')) parts.push(`${mode === 'bodyweight' ? '+' : ''}${showLoad(t.weightKg, u)} ${u}`);
  if (t.rpe) parts.push(`RPE ${t.rpe}`);
  if (withRest && t.restSec) parts.push(`rest ${fmtRest(t.restSec)}`);
  return parts.join(' · ');
}

/** The two things typed for a set of this kind of exercise. */
export interface Col { key: 'w' | 'r' | 't' | 'd'; head: string; label: string; optional?: boolean; }
export function columns(mode: ExMode, u: WU): [Col, Col] {
  if (mode === 'weight') return [{ key: 'w', head: u, label: `load in ${u}`, optional: true }, { key: 'r', head: 'Reps', label: 'reps' }];
  if (mode === 'bodyweight') return [{ key: 'w', head: `+ ${u}`, label: `added load in ${u}`, optional: true }, { key: 'r', head: 'Reps', label: 'reps' }];
  if (mode === 'time') return [{ key: 'w', head: u, label: `load in ${u}`, optional: true }, { key: 't', head: 'Sec', label: 'seconds' }];
  return [{ key: 't', head: 'Min', label: 'minutes' }, { key: 'd', head: 'Km', label: 'kilometres', optional: true }];
}

/** A set value as the number shown in its field. */
export function fieldValue(s: Pick<LoggedSet, 'w' | 'r' | 't' | 'd'>, key: Col['key'], mode: ExMode, u: WU): number | null {
  const v = s[key];
  if (v == null) return null;
  if (key === 'w') return loadIn(v, u);
  if (key === 't') return mode === 'cardio' ? round(v / 60, 1) : Math.round(v);
  return v;
}
/** A typed number back into the stored set value. */
export function fieldStore(v: number | null, key: Col['key'], mode: ExMode, u: WU): number | null {
  if (v == null) return null;
  if (key === 'w') return loadOut(v, u);
  if (key === 't') return mode === 'cardio' ? Math.round(v * 60) : Math.round(v);
  if (key === 'r') return Math.round(v);
  return v;
}

// ------------------------------------------------------------------ what to pre-fill

export interface Hint { w: number | null; r: number | null; t: number | null; d: number | null; }

/**
 * What a set will most likely be: the set before it in this session, or else what the client did last time,
 * or else what the plan asks for. Shown as placeholders, and used when a set is ticked without typing.
 */
export function hintFor(it: LoggedItem, i: number, rec: ExerciseRecord | undefined): Hint {
  for (let k = i - 1; k >= 0; k--) {
    const p = it.sets[k];
    if (p.done) return { w: p.w ?? null, r: p.r ?? null, t: p.t ?? null, d: p.d ?? null };
  }
  const last = rec?.last?.sets ?? [];
  const l: LoggedSet | undefined = last[i] ?? last[last.length - 1];
  const range = it.mode === 'weight' || it.mode === 'bodyweight' ? parseReps(it.target?.reps) : null;
  const secs = it.mode === 'time' || it.mode === 'cardio' ? parseSeconds(it.target?.reps) : null;
  let r: number | null = null;
  if (it.mode === 'weight' || it.mode === 'bodyweight') {
    if (range && l?.r != null) r = Math.min(Math.max(l.r, range.min), range.max);
    else r = range?.min ?? l?.r ?? null;
  }
  return {
    w: l?.w ?? (it.mode === 'cardio' ? null : it.target?.weightKg ?? null),
    r,
    t: it.mode === 'time' || it.mode === 'cardio' ? (secs ?? l?.t ?? null) : null,
    d: it.mode === 'cardio' ? (l?.d ?? null) : null,
  };
}

/** True when a set has what it needs to count. */
export function setReady(mode: ExMode, s: Pick<LoggedSet, 'w' | 'r' | 't' | 'd'>): boolean {
  if (mode === 'weight' || mode === 'bodyweight') return (s.r ?? 0) > 0;
  if (mode === 'time') return (s.t ?? 0) > 0;
  return (s.t ?? 0) > 0 || (s.d ?? 0) > 0;
}

/** Which done sets beat the client's standing record. Each one raises the bar for the sets after it. */
export function liveFlags(it: LoggedItem, rec: ExerciseRecord | undefined): boolean[] {
  if (!rec || rec.count === 0) return it.sets.map(() => false);
  const bar: ExerciseRecord = { ...rec };
  return it.sets.map(s => {
    if (!s.done || !isLivePR(bar, it.mode, s)) return false;
    if (it.mode === 'weight' && s.w && s.r) {
      if (!bar.bestWeight || s.w > bar.bestWeight.v) bar.bestWeight = { v: s.w, reps: s.r, date: '' };
      const e = e1rm(s.w, s.r);
      if (!bar.bestE1rm || e > bar.bestE1rm.v) bar.bestE1rm = { v: e, date: '' };
    } else if (it.mode === 'bodyweight' && s.r) bar.bestReps = { v: s.r, date: '' };
    else if (it.mode === 'time' && s.t) bar.bestTime = { v: s.t, date: '' };
    return true;
  });
}

// ------------------------------------------------------------------ totals

export interface DraftTotals { sets: number; done: number; volumeKg: number; exercises: number; exercisesDone: number; }
export function draftTotals(items: LoggedItem[]): DraftTotals {
  let sets = 0, done = 0, volumeKg = 0, exercisesDone = 0;
  for (const it of items) {
    let d = 0;
    for (const s of it.sets) { sets++; if (s.done) { d++; done++; if (s.w && s.r) volumeKg += s.w * s.r; } }
    if (it.sets.length && d === it.sets.length) exercisesDone++;
  }
  return { sets, done, volumeKg, exercises: items.length, exercisesDone };
}

/** Has anything been entered that would be lost by throwing the draft away? */
export function hasWork(d: SessionDraft): boolean {
  if (d.note && d.note.trim()) return true;
  return d.items.some(it => it.sets.some(s => s.done || s.w != null || s.r != null || s.t != null || s.d != null));
}

// ------------------------------------------------------------------ turning a finished workout back into a plan

function mostCommon(xs: (number | null | undefined)[]): number | null {
  const count = new Map<number, number>();
  let best: number | null = null, n = 0;
  for (const x of xs) {
    if (x == null) continue;
    const c = (count.get(x) ?? 0) + 1;
    count.set(x, c);
    if (c > n) { n = c; best = x; }
  }
  return best;
}

/** A logged workout as a list of exercises to do again (or to keep in the library). */
export function itemsFromLog(items: LoggedItem[]): WorkoutItem[] {
  return items.map(it => {
    const done = it.sets.filter(s => s.done);
    const top = bestSet(it);
    const reps = it.target?.reps
      || (it.mode === 'time' ? `${top?.t ?? 30} s`
        : it.mode === 'cardio' ? `${Math.max(1, Math.round((top?.t ?? 600) / 60))} min`
          : String(mostCommon(done.map(s => s.r)) ?? top?.r ?? 10));
    return {
      id: uid(8), exerciseId: it.exerciseId, name: it.name, mode: it.mode,
      sets: Math.max(1, done.length || it.sets.length), reps,
      weightKg: it.mode === 'weight' ? (top?.w ?? it.target?.weightKg ?? null) : it.target?.weightKg ?? null,
      restSec: it.target?.restSec ?? null, rpe: it.target?.rpe ?? null, note: it.note ?? '', group: it.group ?? null,
    };
  });
}

/** A plain-text summary of a workout, for pasting into a message. */
export function logSummary(log: WorkoutLog, clientName: string, u: WU): string {
  const head = [fmtDate(log.date, 'weekday'), plural(log.setsDone, 'set')];
  if (log.volumeKg) head.push(`${fmtNum(kgTo(log.volumeKg, u), 0)} ${u} lifted`);
  if (log.minutes) head.push(fmtDuration(log.minutes));
  const lines = [`${log.name} · ${clientName}`, head.join(' · '), ''];
  for (const it of log.items) {
    const pr = it.sets.some(s => s.pr) ? ' (personal record)' : '';
    lines.push(`${it.name}: ${setsLine(it, u)}${pr}`);
    if (it.note?.trim()) lines.push(`  ${it.note.trim()}`);
  }
  if (log.note?.trim()) lines.push('', log.note.trim());
  return lines.join('\n');
}

/** What a record is worth in words: "62.5 kg × 5", "12 reps", "1:30". */
export function recordLabel(rec: ExerciseRecord, u: WU): { main: string; sub: string; date: ISODate | '' } | null {
  if (rec.mode === 'weight' && rec.bestWeight) {
    const e = rec.bestE1rm && rec.bestWeight.reps > 1 ? `Est. one-rep max ${showLoad(rec.bestE1rm.v, u)} ${u}` : '';
    return { main: `${showLoad(rec.bestWeight.v, u)} ${u} × ${rec.bestWeight.reps}`, sub: e, date: rec.bestWeight.date };
  }
  if (rec.mode === 'bodyweight' && rec.bestReps) return { main: plural(rec.bestReps.v, 'rep'), sub: '', date: rec.bestReps.date };
  if (rec.mode === 'time' && rec.bestTime) return { main: fmtSecs(rec.bestTime.v), sub: '', date: rec.bestTime.date };
  return null;
}
