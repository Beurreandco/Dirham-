/** The built-in exercise and food libraries, merged with the coach's own entries. */

import exercisesJson from './exercises.json';
import foodsJson from './foods.json';
import type { Equipment, ExMode, Exercise, Food, GoalType, Level, MealKey, MeasureKey, Muscle } from '../store/types';
import { round } from '../lib/util';

export const EXERCISES = exercisesJson as unknown as Exercise[];
export const FOODS = foodsJson as unknown as Food[];

const exById = new Map(EXERCISES.map(e => [e.id, e]));
const foodById = new Map(FOODS.map(f => [f.id, f]));

export const MUSCLE_LABEL: Record<Muscle, string> = {
  chest: 'Chest', back: 'Back', shoulders: 'Shoulders', biceps: 'Biceps', triceps: 'Triceps', forearms: 'Forearms', core: 'Core',
  glutes: 'Glutes', quads: 'Quads', hamstrings: 'Hamstrings', calves: 'Calves', hips: 'Hips', full_body: 'Full body', cardio: 'Cardio',
};
export const MUSCLES = Object.keys(MUSCLE_LABEL) as Muscle[];
export const EQUIPMENT_LABEL: Record<Equipment, string> = {
  barbell: 'Barbell', dumbbell: 'Dumbbell', kettlebell: 'Kettlebell', machine: 'Machine', cable: 'Cable', bodyweight: 'Bodyweight',
  band: 'Band', suspension: 'Suspension', medicine_ball: 'Medicine ball', cardio_machine: 'Cardio machine', other: 'Other',
};
export const EQUIPMENT = Object.keys(EQUIPMENT_LABEL) as Equipment[];
export const MODE_LABEL: Record<ExMode, string> = { weight: 'Weight × reps', bodyweight: 'Reps', time: 'Time', cardio: 'Time & distance' };
export const GOAL_LABEL: Record<GoalType, string> = {
  fat_loss: 'Fat loss', muscle: 'Build muscle', strength: 'Get stronger', fitness: 'General fitness', performance: 'Performance', health: 'Health & mobility',
};
export const GOALS = Object.keys(GOAL_LABEL) as GoalType[];
export const LEVEL_LABEL: Record<Level, string> = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' };
export const LEVELS = Object.keys(LEVEL_LABEL) as Level[];
export const MEAL_LABEL: Record<MealKey, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snacks: 'Snacks' };
export const MEALS = Object.keys(MEAL_LABEL) as MealKey[];
export const MEASURE_LABEL: Record<MeasureKey, string> = {
  chest: 'Chest', waist: 'Waist', hips: 'Hips', shoulders: 'Shoulders', armL: 'Left arm', armR: 'Right arm', thighL: 'Left thigh', thighR: 'Right thigh', calf: 'Calf', neck: 'Neck',
};
export const MEASURES = Object.keys(MEASURE_LABEL) as MeasureKey[];
export const FOOD_CAT_LABEL: Record<string, string> = {
  protein: 'Protein', dairy: 'Dairy & eggs', grains: 'Grains', bread: 'Bread', fruit: 'Fruit', vegetables: 'Vegetables', legumes: 'Legumes', nuts: 'Nuts & seeds',
  fats: 'Fats & oils', snacks: 'Snacks', sweets: 'Sweets', drinks: 'Drinks', meals: 'Meals', sauces: 'Sauces', supplements: 'Supplements', custom: 'My foods',
};
export const FOOD_CATS = Object.keys(FOOD_CAT_LABEL).filter(c => c !== 'custom');

// ---------- exercises ----------

export function getExercise(id: string, custom?: Record<string, Exercise>): Exercise | undefined {
  return custom?.[id] ?? exById.get(id);
}

export function allExercises(custom?: Record<string, Exercise>): Exercise[] {
  const mine = custom ? Object.values(custom) : [];
  return [...mine, ...EXERCISES].sort((a, b) => a.name.localeCompare(b.name));
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function tokens(q: string): string[] { return norm(q).split(' ').filter(Boolean); }

/** Rank a text against a query: 0 means no match. */
function score(name: string, extra: string, qTokens: string[], qNorm: string): number {
  const n = norm(name);
  if (!qTokens.length) return 1;
  if (n === qNorm) return 100;
  let s = 0;
  if (n.startsWith(qNorm)) s += 60;
  else if (n.includes(' ' + qNorm)) s += 40;
  else if (n.includes(qNorm)) s += 25;
  const words = n.split(' ');
  const hay = n + ' ' + extra;
  for (const t of qTokens) {
    if (words.some(w => w.startsWith(t))) s += 10;
    else if (hay.includes(t)) s += 4;
    else return 0;
  }
  return s - n.length * 0.05;
}

export interface ExerciseFilter { muscle?: Muscle | ''; equipment?: Equipment | ''; }

export function searchExercises(list: Exercise[], q: string, f: ExerciseFilter = {}): Exercise[] {
  const qt = tokens(q), qn = norm(q);
  const out: { e: Exercise; s: number }[] = [];
  for (const e of list) {
    if (f.muscle && e.muscle !== f.muscle && !e.secondary.includes(f.muscle)) continue;
    if (f.equipment && e.equipment !== f.equipment) continue;
    const s = score(e.name, `${e.muscle} ${e.equipment} ${e.pattern} ${e.secondary.join(' ')}`.replace(/_/g, ' '), qt, qn);
    if (s > 0) out.push({ e, s: s + (f.muscle && e.muscle === f.muscle ? 5 : 0) });
  }
  if (!qt.length) return out.map(o => o.e);
  return out.sort((a, b) => b.s - a.s).map(o => o.e);
}

const ALIASES: [RegExp, string][] = [
  [/\bdb\b/g, 'dumbbell'], [/\bbb\b/g, 'barbell'], [/\bkb\b/g, 'kettlebell'], [/\brdl\b/g, 'romanian deadlift'], [/\bohp\b/g, 'overhead press'],
  [/\bdumbbells\b/g, 'dumbbell'], [/\bpull ups?\b/g, 'pull up'], [/\bpush ups?\b/g, 'push up'], [/\bchin ups?\b/g, 'chin up'], [/\bsit ups?\b/g, 'sit up'],
  [/\bpullups?\b/g, 'pull up'], [/\bpushups?\b/g, 'push up'], [/\bchinups?\b/g, 'chin up'], [/\bsitups?\b/g, 'sit up'], [/\bsingle leg\b/g, 'single leg'],
  [/\bbw\b/g, 'bodyweight'], [/\blat pull down\b/g, 'lat pulldown'], [/\bskull crushers?\b/g, 'skull crusher'],
];
function canon(name: string): string {
  let n = norm(name);
  for (const [re, to] of ALIASES) n = n.replace(re, to);
  return n.split(' ').map(w => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)).join(' ');
}
let canonIndex: Map<string, Exercise> | null = null;

/** Match an exercise name written by a person or by the assistant to a library entry. */
export function findExerciseByName(name: string, custom?: Record<string, Exercise>): Exercise | undefined {
  const target = canon(name);
  if (!target) return undefined;
  if (custom) for (const e of Object.values(custom)) if (canon(e.name) === target) return e;
  if (!canonIndex) canonIndex = new Map(EXERCISES.map(e => [canon(e.name), e]));
  const exact = canonIndex.get(target);
  if (exact) return exact;
  const tw = new Set(target.split(' '));
  let best: Exercise | undefined, bestScore = 0;
  for (const [key, e] of canonIndex) {
    const kw = key.split(' ');
    let hit = 0;
    for (const w of kw) if (tw.has(w)) hit++;
    const jaccard = hit / (kw.length + tw.size - hit);
    if (jaccard > bestScore) { bestScore = jaccard; best = e; }
  }
  return bestScore >= 0.74 ? best : undefined;
}

/** Guess how an unknown exercise is logged from its name and target. */
export function guessMode(name: string, reps?: string): ExMode {
  const n = norm(name);
  if (/\b(run|jog|row|rowing|bike|cycling|cycle|treadmill|elliptical|swim|walk|ski erg|stair)\b/.test(n)) return 'cardio';
  if (/\b(plank|hold|hang|wall sit|stretch|carry|farmer|l sit|dead hang)\b/.test(n) || /\b(s|sec|min)\b/i.test(reps ?? '')) return 'time';
  if (/\b(push up|pull up|chin up|dip|sit up|crunch|burpee|jump|mountain climber|leg raise|bodyweight|air squat|lunge walk)\b/.test(n)) return 'bodyweight';
  return 'weight';
}

// ---------- foods ----------

export function getFood(id: string, custom?: Record<string, Food>): Food | undefined {
  return custom?.[id] ?? foodById.get(id);
}

export function allFoods(custom?: Record<string, Food>): Food[] {
  const mine = custom ? Object.values(custom) : [];
  return [...mine, ...FOODS];
}

export function searchFoods(list: Food[], q: string, cat = ''): Food[] {
  const qt = tokens(q), qn = norm(q);
  const out: { f: Food; s: number }[] = [];
  for (const f of list) {
    if (cat === 'custom' ? !f.custom : cat && f.cat !== cat) continue;
    const s = score(f.name, f.cat, qt, qn);
    if (s > 0) out.push({ f, s: s + (f.custom ? 3 : 0) });
  }
  if (!qt.length) return out.map(o => o.f).sort((a, b) => a.name.localeCompare(b.name));
  return out.sort((a, b) => b.s - a.s).map(o => o.f);
}

export interface Macros { kcal: number; p: number; c: number; f: number; }

/** Macros for an amount of a food, in grams (or millilitres for drinks). */
export function foodMacros(food: Pick<Food, 'k' | 'p' | 'c' | 'f'>, grams: number): Macros {
  const k = grams / 100;
  return { kcal: Math.round(food.k * k), p: round(food.p * k, 1), c: round(food.c * k, 1), f: round(food.f * k, 1) };
}

export function foodUnit(food: Pick<Food, 'ml'>): string { return food.ml ? 'ml' : 'g'; }
