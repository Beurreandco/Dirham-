/**
 * Turning what Claude sends back into things the app can save.
 * Nothing from Claude is trusted: every field is checked, clamped and given a default.
 */

import { MUSCLES, findExerciseByName, guessMode } from '../data/library';
import { nowISO } from '../lib/dates';
import { clamp, num, round, uid } from '../lib/util';
import { saveCustomExercise } from '../store/actions';
import { getState } from '../store/store';
import type { ExMode, Exercise, GoalType, Level, MealPlan, MealPlanDay, MealPlanItem, Muscle, NutritionTargets, PlanDay, Program, WorkoutItem, WorkoutTemplate } from '../store/types';

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : typeof v === 'number' && isFinite(v) ? String(v) : '');
const int = (v: unknown, lo: number, hi: number, fallback: number): number => { const n = num(v); return n == null ? fallback : clamp(Math.round(n), lo, hi); };
const dec = (v: unknown, lo: number, hi: number): number | null => { const n = num(v); return n == null ? null : clamp(n, lo, hi); };

export interface DraftItem {
  name: string;
  /** the library exercise this was matched to, if any */
  exercise: Exercise | null;
  mode: ExMode;
  muscle: Muscle | null;
  sets: number;
  reps: string;
  restSec: number | null;
  weightKg: number | null;
  rpe: number | null;
  note: string;
  group: string | null;
}
export interface DraftWorkout { name: string; note: string; minutes: number | null; items: DraftItem[]; }
export interface DraftDay { name: string; note: string; items: DraftItem[]; }
export interface DraftProgram { name: string; note: string; weeks: number; goalType?: GoalType; level?: Level; weekdays: number[]; days: DraftDay[]; }
export interface DraftTargets extends NutritionTargets { note: string; }
export interface DraftFood { name: string; qty: number; unit: string; grams: number | null; kcal: number; p: number; c: number; f: number; }

const GOAL_KEYS: GoalType[] = ['fat_loss', 'muscle', 'strength', 'fitness', 'performance', 'health'];
const LEVEL_KEYS: Level[] = ['beginner', 'intermediate', 'advanced'];

export function toDraftItems(raw: unknown): DraftItem[] {
  const custom = getState().customExercises;
  const out: DraftItem[] = [];
  for (const r0 of arr(raw).slice(0, 24)) {
    const r = obj(r0);
    const name = str(r.name ?? r.exercise, 80);
    if (!name) continue;
    const reps = str(r.reps, 24) || '10';
    const ex = findExerciseByName(name, custom) ?? null;
    const muscle = MUSCLES.includes(r.muscle as Muscle) ? (r.muscle as Muscle) : null;
    out.push({
      name: ex?.name ?? name, exercise: ex, mode: ex?.mode ?? guessMode(name, reps), muscle: ex?.muscle ?? muscle,
      sets: int(r.sets, 1, 12, 3), reps,
      restSec: r.restSec == null && r.rest == null ? null : int(r.restSec ?? r.rest, 0, 900, 90),
      weightKg: dec(r.loadKg ?? r.weightKg, 0, 600), rpe: dec(r.rpe, 1, 10),
      note: str(r.note ?? r.cue, 240), group: str(r.superset ?? r.group, 3).toUpperCase() || null,
    });
  }
  return out;
}

export function toDraftWorkout(raw: unknown): DraftWorkout | null {
  const r = obj(raw);
  const items = toDraftItems(r.items ?? r.exercises);
  if (!items.length) return null;
  return { name: str(r.name, 80) || 'Workout', note: str(r.note, 500), minutes: r.minutes == null ? null : int(r.minutes, 5, 240, 60), items };
}

export function toDraftProgram(raw: unknown): DraftProgram | null {
  const r = obj(raw);
  const days: DraftDay[] = [];
  for (const d0 of arr(r.days).slice(0, 7)) {
    const d = obj(d0);
    const items = toDraftItems(d.items ?? d.exercises);
    if (items.length) days.push({ name: str(d.name, 60) || `Day ${days.length + 1}`, note: str(d.note, 300), items });
  }
  if (!days.length) return null;
  let weekdays = Array.from(new Set(arr(r.weekdays).map(v => num(v)).filter((v): v is number => v != null && v >= 0 && v <= 6).map(v => Math.round(v)))).sort();
  if (weekdays.length !== days.length) weekdays = spreadWeekdays(days.length);
  return {
    name: str(r.name, 80) || 'Program', note: str(r.note, 800), weeks: int(r.weeks, 1, 52, 8),
    goalType: GOAL_KEYS.includes(r.goal as GoalType) ? (r.goal as GoalType) : undefined,
    level: LEVEL_KEYS.includes(r.level as Level) ? (r.level as Level) : undefined,
    weekdays, days,
  };
}

/** Sensible training days for n sessions a week (0 Sunday … 6 Saturday). */
export function spreadWeekdays(n: number): number[] {
  const table: Record<number, number[]> = { 1: [1], 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6] };
  return table[clamp(n, 1, 7)];
}

function toMealItems(raw: unknown): MealPlanItem[] {
  const out: MealPlanItem[] = [];
  for (const i0 of arr(raw).slice(0, 14)) {
    const i = obj(i0);
    const name = str(i.name, 80);
    if (!name) continue;
    const p = dec(i.p ?? i.protein, 0, 400) ?? 0, c = dec(i.c ?? i.carbs, 0, 800) ?? 0, f = dec(i.f ?? i.fat, 0, 400) ?? 0;
    const kcal = dec(i.kcal ?? i.calories, 0, 5000) ?? round(p * 4 + c * 4 + f * 9);
    out.push({ name, qty: dec(i.qty ?? i.amount, 0, 5000) ?? 1, unit: str(i.unit, 16) || 'serving', kcal: round(kcal), p: round(p, 1), c: round(c, 1), f: round(f, 1), foodId: null });
  }
  return out;
}

export function toMealPlan(raw: unknown): MealPlan | null {
  const r = obj(raw);
  const days: MealPlanDay[] = [];
  for (const d0 of arr(r.days).slice(0, 7)) {
    const d = obj(d0);
    const meals = arr(d.meals).slice(0, 8).map(m0 => { const m = obj(m0); return { name: str(m.name, 40) || 'Meal', items: toMealItems(m.items) }; }).filter(m => m.items.length);
    if (meals.length) days.push({ name: str(d.name, 40) || `Day ${days.length + 1}`, meals });
  }
  if (!days.length) return null;
  const now = nowISO();
  return { id: uid(), name: str(r.name, 80) || 'Meal plan', note: str(r.note, 800), days, createdAt: now, updatedAt: now };
}

export function toTargets(raw: unknown): DraftTargets | null {
  const r = obj(raw);
  const kcal = dec(r.kcal ?? r.calories, 800, 7000);
  const protein = dec(r.protein ?? r.p, 20, 500);
  if (kcal == null || protein == null) return null;
  return {
    kcal: round(kcal / 10) * 10, protein: round(protein), carbs: round(dec(r.carbs ?? r.c, 0, 1000) ?? 0), fat: round(dec(r.fat ?? r.f, 0, 400) ?? 0),
    waterMl: round((dec(r.waterMl, 500, 8000) ?? 2500) / 50) * 50, note: str(r.note, 400),
  };
}

export function toFoods(raw: unknown): DraftFood[] {
  const list = Array.isArray(raw) ? raw : arr(obj(raw).items ?? obj(raw).foods);
  const out: DraftFood[] = [];
  for (const i0 of list.slice(0, 20)) {
    const i = obj(i0);
    const name = str(i.name, 80);
    if (!name) continue;
    const p = dec(i.p ?? i.protein, 0, 400) ?? 0, c = dec(i.c ?? i.carbs, 0, 800) ?? 0, f = dec(i.f ?? i.fat, 0, 400) ?? 0;
    const kcal = dec(i.kcal ?? i.calories, 0, 5000) ?? round(p * 4 + c * 4 + f * 9);
    out.push({ name, qty: dec(i.qty ?? i.amount, 0, 5000) ?? 1, unit: str(i.unit, 16) || 'serving', grams: dec(i.grams, 0, 5000), kcal: round(kcal), p: round(p, 1), c: round(c, 1), f: round(f, 1) });
  }
  return out;
}

// ---------- saving drafts ----------

/** Turn drafted exercises into workout items. An exercise the library does not know is added to it as a custom one. */
export function commitItems(drafts: DraftItem[]): WorkoutItem[] {
  const created = new Map<string, Exercise>();
  return drafts.map(d => {
    let ex = d.exercise ?? findExerciseByName(d.name, getState().customExercises) ?? created.get(d.name.toLowerCase()) ?? null;
    if (!ex) {
      ex = {
        id: 'c_' + uid(8), name: d.name, muscle: d.muscle ?? (d.mode === 'cardio' ? 'cardio' : 'full_body'), secondary: [], equipment: 'other', mode: d.mode,
        pattern: d.mode === 'cardio' ? 'cardio' : d.mode === 'time' ? 'core' : 'isolation', cues: '', custom: true,
      };
      saveCustomExercise(ex);
      created.set(d.name.toLowerCase(), ex);
    }
    return { id: uid(8), exerciseId: ex.id, name: ex.name, mode: ex.mode, sets: d.sets, reps: d.reps, weightKg: d.weightKg, restSec: d.restSec, rpe: d.rpe, note: d.note, group: d.group };
  });
}

export function draftToTemplate(d: DraftWorkout): WorkoutTemplate {
  const now = nowISO();
  return { id: uid(), name: d.name, note: d.note, tags: [], minutes: d.minutes, items: commitItems(d.items), createdAt: now, updatedAt: now };
}

export function draftToProgram(d: DraftProgram): Program {
  const now = nowISO();
  const days: PlanDay[] = d.days.map(day => ({ id: uid(8), name: day.name, note: day.note, items: commitItems(day.items) }));
  return { id: uid(), name: d.name, note: d.note, goalType: d.goalType, level: d.level, weeks: d.weeks, days, weekdays: d.weekdays, createdAt: now, updatedAt: now };
}

// ---------- plans inside a chat reply ----------

export type Proposal =
  | { type: 'workout'; data: DraftWorkout }
  | { type: 'program'; data: DraftProgram }
  | { type: 'mealplan'; data: MealPlan }
  | { type: 'targets'; data: DraftTargets };

export type ReplyPart = { kind: 'text'; text: string } | { kind: 'proposal'; proposal: Proposal } | { kind: 'drafting' } | { kind: 'broken' };

export function toProposal(raw: unknown): Proposal | null {
  const r = obj(raw);
  const type = str(r.type, 20).toLowerCase().replace(/[^a-z]/g, '');
  if (type === 'workout') { const data = toDraftWorkout(r); return data ? { type: 'workout', data } : null; }
  if (type === 'program') { const data = toDraftProgram(r); return data ? { type: 'program', data } : null; }
  if (type === 'mealplan') { const data = toMealPlan(r); return data ? { type: 'mealplan', data } : null; }
  if (type === 'targets') { const data = toTargets(r); return data ? { type: 'targets', data } : null; }
  // no type given: recognise the shape
  if (Array.isArray(r.days) && obj(r.days[0]).meals) { const data = toMealPlan(r); return data ? { type: 'mealplan', data } : null; }
  if (Array.isArray(r.days)) { const data = toDraftProgram(r); return data ? { type: 'program', data } : null; }
  if (Array.isArray(r.items)) { const data = toDraftWorkout(r); return data ? { type: 'workout', data } : null; }
  return null;
}

const FENCE = /```sable[^\n]*\n([\s\S]*?)```/g;

/** Split an assistant reply into prose and saveable plans. While it is still streaming, a half-written plan shows as "drafting". */
export function splitReply(text: string, done: boolean): ReplyPart[] {
  const parts: ReplyPart[] = [];
  const pushText = (t: string) => { if (t.trim()) parts.push({ kind: 'text', text: t.trim() }); };
  let last = 0;
  FENCE.lastIndex = 0;
  for (let m = FENCE.exec(text); m; m = FENCE.exec(text)) {
    pushText(text.slice(last, m.index));
    let proposal: Proposal | null = null;
    try { proposal = toProposal(JSON.parse(m[1])); } catch { proposal = null; }
    parts.push(proposal ? { kind: 'proposal', proposal } : { kind: 'broken' });
    last = m.index + m[0].length;
  }
  const rest = text.slice(last);
  const open = rest.indexOf('```sable');
  if (open >= 0) {
    pushText(rest.slice(0, open));
    parts.push(done ? { kind: 'broken' } : { kind: 'drafting' });
  } else {
    // hide a fence that has only just started to arrive ("```sab")
    const tail = !done ? rest.match(/`{1,3}[a-z]{0,5}$/) : null;
    pushText(tail ? rest.slice(0, tail.index) : rest);
  }
  return parts;
}
