/** Training and nutrition maths. Pure functions, metric in and out. */

import type {
  BodyEntry, Client, ClientPlan, DiaryDay, ExMode, ExerciseRecord, FoodEntry, GoalType, LoggedItem, LoggedSet,
  NutritionTargets, PR, PlanDay, Records, WorkoutLog,
} from '../store/types';
import { addDays, diffDays, parseISO, today, type ISODate } from './dates';
import { clamp, round, sum } from './util';

// ---------- strength ----------

/** Estimated one-rep max (Epley). Only meaningful up to about 12 reps. */
export function e1rm(weightKg: number, reps: number): number {
  if (!(weightKg > 0) || !(reps > 0)) return 0;
  if (reps === 1) return weightKg;
  return weightKg * (1 + Math.min(reps, 12) / 30);
}

export function setVolume(s: LoggedSet): number {
  return s.done && s.w && s.r ? s.w * s.r : 0;
}

export function itemVolume(it: LoggedItem): number {
  return sum(it.sets.map(setVolume));
}

export function logTotals(items: LoggedItem[]): { volumeKg: number; setsDone: number } {
  let volumeKg = 0, setsDone = 0;
  for (const it of items) for (const s of it.sets) { if (s.done) { setsDone++; volumeKg += setVolume(s); } }
  return { volumeKg: round(volumeKg, 1), setsDone };
}

/** The best set of an exercise in one workout, by estimated 1RM, then by reps, then by time. */
export function bestSet(it: LoggedItem): LoggedSet | null {
  let best: LoggedSet | null = null, score = -1;
  for (const s of it.sets) {
    if (!s.done) continue;
    const sc = it.mode === 'weight' ? e1rm(s.w ?? 0, s.r ?? 0) : it.mode === 'bodyweight' ? (s.r ?? 0) + (s.w ?? 0) * 0.5 : (s.t ?? 0) + (s.d ?? 0) * 1000;
    if (sc > score) { score = sc; best = s; }
  }
  return best;
}

export function emptyRecord(name: string, mode: ExMode): ExerciseRecord {
  return { name, mode, bestWeight: null, bestE1rm: null, bestReps: null, bestTime: null, last: null, count: 0 };
}

/** Fold one logged exercise into its record. Returns the personal records it set. */
function foldItem(rec: ExerciseRecord, it: LoggedItem, date: ISODate, mark: boolean): PR[] {
  const prs: PR[] = [];
  const done = it.sets.filter(s => s.done);
  if (!done.length) return prs;
  const hadHistory = rec.count > 0;
  let topW: LoggedSet | null = null, topE: LoggedSet | null = null, topR: LoggedSet | null = null, topT: LoggedSet | null = null;
  for (const s of done) {
    if (it.mode === 'weight') {
      if (s.w && s.r) {
        if (!topW || s.w > (topW.w ?? 0) || (s.w === topW.w && s.r > (topW.r ?? 0))) topW = s;
        if (!topE || e1rm(s.w, s.r) > e1rm(topE.w ?? 0, topE.r ?? 0)) topE = s;
      }
    } else if (it.mode === 'bodyweight') {
      if (s.r && (!topR || s.r > (topR.r ?? 0))) topR = s;
    } else if (s.t && (!topT || s.t > (topT.t ?? 0))) topT = s;
  }
  if (topW && (!rec.bestWeight || topW.w! > rec.bestWeight.v)) {
    if (hadHistory) { prs.push({ exerciseId: it.exerciseId, name: it.name, kind: 'weight', value: topW.w!, reps: topW.r! }); if (mark) topW.pr = true; }
    rec.bestWeight = { v: topW.w!, reps: topW.r!, date };
  }
  if (topE) {
    const v = round(e1rm(topE.w!, topE.r!), 1);
    if (!rec.bestE1rm || v > rec.bestE1rm.v + 0.05) {
      if (hadHistory && !prs.length) { prs.push({ exerciseId: it.exerciseId, name: it.name, kind: 'e1rm', value: v, reps: topE.r! }); if (mark) topE.pr = true; }
      rec.bestE1rm = { v, date };
    }
  }
  if (topR && (!rec.bestReps || topR.r! > rec.bestReps.v)) {
    if (hadHistory) { prs.push({ exerciseId: it.exerciseId, name: it.name, kind: 'reps', value: topR.r! }); if (mark) topR.pr = true; }
    rec.bestReps = { v: topR.r!, date };
  }
  if (topT && it.mode === 'time' && (!rec.bestTime || topT.t! > rec.bestTime.v)) {
    if (hadHistory) { prs.push({ exerciseId: it.exerciseId, name: it.name, kind: 'time', value: topT.t! }); if (mark) topT.pr = true; }
    rec.bestTime = { v: topT.t!, date };
  }
  rec.count++;
  rec.name = it.name; rec.mode = it.mode;
  if (!rec.last || date >= rec.last.date) rec.last = { date, sets: done.map(s => ({ w: s.w ?? null, r: s.r ?? null, t: s.t ?? null, d: s.d ?? null, rpe: s.rpe ?? null, done: true })) };
  return prs;
}

/** Rebuild every record from scratch. Marks the PR sets on the logs it is given (they are edited in place). */
export function buildRecords(logs: WorkoutLog[], mark = false): { records: Records; prsByLog: Record<string, PR[]> } {
  const byExercise: Record<string, ExerciseRecord> = {};
  const prsByLog: Record<string, PR[]> = {};
  const ordered = [...logs].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt < b.createdAt ? -1 : 1));
  for (const log of ordered) {
    const prs: PR[] = [];
    for (const it of log.items) {
      if (mark) for (const s of it.sets) delete s.pr;
      const rec = byExercise[it.exerciseId] ?? (byExercise[it.exerciseId] = emptyRecord(it.name, it.mode));
      prs.push(...foldItem(rec, it, log.date, mark));
    }
    prsByLog[log.id] = prs;
  }
  return { records: { byExercise, updatedAt: new Date().toISOString() }, prsByLog };
}

/** Fold a single new workout into existing records (edits `records` and marks PR sets on `items` in place). */
export function applyLogToRecords(records: Records, items: LoggedItem[], date: ISODate): PR[] {
  const prs: PR[] = [];
  for (const it of items) {
    for (const s of it.sets) delete s.pr;
    const rec = records.byExercise[it.exerciseId] ?? (records.byExercise[it.exerciseId] = emptyRecord(it.name, it.mode));
    prs.push(...foldItem(rec, it, date, true));
  }
  records.updatedAt = new Date().toISOString();
  return prs;
}

/** Would this set be a personal record if it were completed now? Used live, during a session. */
export function isLivePR(rec: ExerciseRecord | undefined, mode: ExMode, s: LoggedSet): boolean {
  if (!rec || rec.count === 0) return false;
  if (mode === 'weight') {
    if (!s.w || !s.r) return false;
    if (rec.bestWeight && s.w > rec.bestWeight.v) return true;
    return !!rec.bestE1rm && e1rm(s.w, s.r) > rec.bestE1rm.v + 0.05;
  }
  if (mode === 'bodyweight') return !!s.r && !!rec.bestReps && s.r > rec.bestReps.v;
  if (mode === 'time') return !!s.t && !!rec.bestTime && s.t > rec.bestTime.v;
  return false;
}

/** "8-10" → 8 and 10; "12" → 12 and 12; "AMRAP" → nothing. */
export function parseReps(text: string | undefined): { min: number; max: number } | null {
  if (!text) return null;
  const m = /(\d+)\s*(?:[-–to]+\s*(\d+))?/.exec(text);
  if (!m) return null;
  const a = Number(m[1]); const b = m[2] ? Number(m[2]) : a;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

/** "30 s" → 30; "2 min" → 120; "1:30" → 90. */
export function parseSeconds(text: string | undefined): number | null {
  if (!text) return null;
  const clock = /(\d+):(\d{2})/.exec(text);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const m = /(\d+(?:\.\d+)?)\s*(min|m\b|sec|s\b)?/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] && /^m/i.test(m[2]) ? Math.round(n * 60) : Math.round(n);
}

// ---------- plans ----------

export function planEndDate(plan: Pick<ClientPlan, 'startDate' | 'weeks'>): ISODate {
  return addDays(plan.startDate, plan.weeks * 7 - 1);
}

export function planProgress(plan: ClientPlan | null, on: ISODate = today()): { week: number; pct: number; daysLeft: number; ended: boolean; upcoming: boolean } | null {
  if (!plan) return null;
  const total = Math.max(1, plan.weeks * 7);
  const elapsed = diffDays(plan.startDate, on);
  return {
    week: clamp(Math.floor(elapsed / 7) + 1, 1, Math.max(1, plan.weeks)),
    pct: clamp((elapsed + 1) / total, 0, 1),
    daysLeft: Math.max(0, total - elapsed - 1),
    ended: elapsed >= total,
    upcoming: elapsed < 0,
  };
}

/** The plan day to train next: the one after the most recently completed plan day. */
export function nextPlanDay(plan: ClientPlan | null, logs: WorkoutLog[]): PlanDay | null {
  if (!plan || !plan.days.length) return null;
  const last = logs.filter(l => l.planDayId && l.date >= plan.startDate).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.createdAt < b.createdAt ? 1 : -1)))[0];
  if (!last) return plan.days[0];
  const i = plan.days.findIndex(d => d.id === last.planDayId);
  return plan.days[(i + 1) % plan.days.length];
}

/** Sessions per week over the last `weeks` full weeks ending today. */
export function weeklyCounts(dates: ISODate[], weeks: number, on: ISODate = today()): number[] {
  const out = new Array<number>(weeks).fill(0);
  for (const d of dates) {
    const age = diffDays(d, on);
    if (age < 0 || age >= weeks * 7) continue;
    out[weeks - 1 - Math.floor(age / 7)]++;
  }
  return out;
}

/** Consecutive weeks (ending this week or last) with at least one workout. */
export function weekStreak(dates: ISODate[], on: ISODate = today()): number {
  const counts = weeklyCounts(dates, 52, on);
  let i = counts.length - 1, n = 0;
  if (counts[i] === 0) i--;
  for (; i >= 0 && counts[i] > 0; i--) n++;
  return n;
}

// ---------- body ----------

export function bmi(weightKg?: number | null, heightCm?: number | null): number | null {
  if (!weightKg || !heightCm) return null;
  const m = heightCm / 100;
  return round(weightKg / (m * m), 1);
}

export interface Point { x: number; y: number; }

/** Least-squares slope and intercept. */
export function regression(points: Point[]): { slope: number; intercept: number } | null {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of points) { sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; }
  const d = n * sxx - sx * sx;
  if (d === 0) return null;
  const slope = (n * sxy - sx * sy) / d;
  return { slope, intercept: (sy - slope * sx) / n };
}

/** Weight trend in kg per week over the last `days` days, from a straight-line fit. */
export function weightTrend(entries: BodyEntry[], days = 42, on: ISODate = today()): number | null {
  const pts = entries.filter(e => e.weightKg && diffDays(e.date, on) <= days && diffDays(e.date, on) >= 0)
    .map(e => ({ x: -diffDays(e.date, on), y: e.weightKg! }));
  if (pts.length < 3) return null;
  const r = regression(pts);
  return r ? round(r.slope * 7, 2) : null;
}

/**
 * Smooths scale weight into a trend line. Each point is a straight-line fit through its
 * neighbours (up to `window` readings either side), so the line follows a steady loss or
 * gain without trailing behind it the way a plain moving average does.
 */
export function smooth(values: number[], window = 5): number[] {
  const half = Math.max(1, Math.floor(window / 2));
  return values.map((v, i) => {
    const a = Math.max(0, i - half), b = Math.min(values.length - 1, i + half);
    if (b - a < 2) return v;
    const fit = regression(values.slice(a, b + 1).map((y, k) => ({ x: a + k, y })));
    return fit ? fit.slope * i + fit.intercept : v;
  });
}

/** Weeks until the target weight at the current trend, or null when it is not converging. */
export function weeksToTarget(current: number | null | undefined, target: number | null | undefined, perWeek: number | null): number | null {
  if (!current || !target || !perWeek) return null;
  const gap = target - current;
  if (Math.abs(gap) < 0.2) return 0;
  if (Math.sign(gap) !== Math.sign(perWeek) || Math.abs(perWeek) < 0.05) return null;
  return Math.ceil(gap / perWeek);
}

// ---------- nutrition ----------

export function macroKcal(p: number, c: number, f: number): number {
  return 4 * p + 4 * c + 9 * f;
}

export interface Totals { kcal: number; p: number; c: number; f: number; }
export const ZERO: Totals = { kcal: 0, p: 0, c: 0, f: 0 };

export function sumEntries(entries: Pick<FoodEntry, 'kcal' | 'p' | 'c' | 'f'>[]): Totals {
  const t = { kcal: 0, p: 0, c: 0, f: 0 };
  for (const e of entries) { t.kcal += e.kcal || 0; t.p += e.p || 0; t.c += e.c || 0; t.f += e.f || 0; }
  return { kcal: Math.round(t.kcal), p: round(t.p, 1), c: round(t.c, 1), f: round(t.f, 1) };
}

export function dayTotals(day: DiaryDay | undefined | null): Totals {
  return day ? sumEntries(day.entries) : ZERO;
}

export type Activity = 'sedentary' | 'light' | 'moderate' | 'high' | 'athlete';
export const ACTIVITY: Record<Activity, { label: string; hint: string; factor: number }> = {
  sedentary: { label: 'Mostly seated', hint: 'Desk job, little walking', factor: 1.25 },
  light: { label: 'Lightly active', hint: 'Some walking, 1–3 sessions a week', factor: 1.4 },
  moderate: { label: 'Active', hint: 'On their feet, 3–5 sessions a week', factor: 1.55 },
  high: { label: 'Very active', hint: 'Physical job or daily training', factor: 1.75 },
  athlete: { label: 'Athlete', hint: 'Twice-a-day training', factor: 1.9 },
};

/** Mifflin–St Jeor resting energy, kcal per day. */
export function bmr(sex: 'f' | 'm' | '' | undefined, weightKg: number, heightCm: number, age: number): number {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  return Math.round(sex === 'm' ? base + 5 : sex === 'f' ? base - 161 : base - 78);
}

export const GOAL_FACTOR: Record<GoalType, number> = { fat_loss: 0.8, muscle: 1.1, strength: 1.05, fitness: 1, performance: 1.05, health: 1 };
const PROTEIN_PER_KG: Record<GoalType, number> = { fat_loss: 2.0, muscle: 1.9, strength: 1.8, fitness: 1.6, performance: 1.7, health: 1.4 };

export interface TargetInput { sex?: 'f' | 'm' | ''; weightKg: number; heightCm: number; age: number; activity: Activity; goal: GoalType; }

export function suggestTargets(i: TargetInput): NutritionTargets & { bmr: number; tdee: number } {
  const b = bmr(i.sex, i.weightKg, i.heightCm, i.age);
  const tdee = Math.round(b * ACTIVITY[i.activity].factor);
  const floor = i.sex === 'm' ? 1500 : 1200;
  const kcal = Math.max(floor, Math.round((tdee * GOAL_FACTOR[i.goal]) / 10) * 10);
  const protein = Math.round((i.weightKg * PROTEIN_PER_KG[i.goal]) / 5) * 5;
  const fat = Math.max(Math.round((i.weightKg * 0.8) / 5) * 5, Math.round((kcal * 0.22) / 9 / 5) * 5);
  const carbs = Math.max(50, Math.round(((kcal - protein * 4 - fat * 9) / 4) / 5) * 5);
  return { kcal, protein, carbs, fat, waterMl: Math.round((i.weightKg * 35) / 250) * 250, bmr: b, tdee };
}

/** Split calories into macro grams by percentage. */
export function splitMacros(kcal: number, pPct: number, cPct: number, fPct: number): { protein: number; carbs: number; fat: number } {
  return { protein: Math.round((kcal * pPct) / 100 / 4), carbs: Math.round((kcal * cPct) / 100 / 4), fat: Math.round((kcal * fPct) / 100 / 9) };
}

/** How close a day came to its calorie target: 1 is on target, falling to 0 at ±50%. */
export function adherenceScore(actual: number, target: number): number {
  if (!target || !actual) return 0;
  return clamp(1 - Math.abs(actual - target) / (target * 0.5), 0, 1);
}

// ---------- clients ----------

export function creditsLeft(c: Pick<Client, 'packs'>): number {
  return sum(c.packs.map(p => Math.max(0, p.sessions - p.used)));
}

export function unpaidTotal(c: Pick<Client, 'packs'>): number {
  return sum(c.packs.filter(p => !p.paid).map(p => p.price || 0));
}

export function ageOn(birthdate: string | undefined | null, on: ISODate = today()): number | null {
  if (!birthdate) return null;
  const b = parseISO(birthdate as ISODate), n = parseISO(on);
  if (isNaN(b.getTime())) return null;
  let a = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--;
  return a >= 0 && a < 120 ? a : null;
}
