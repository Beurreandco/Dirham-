/**
 * Sample clients, so the app can be explored before real data goes in.
 * Everything made here is flagged `demo` and can be removed in one tap from Preferences.
 * The people are invented.
 */

import { planEndDate } from '../lib/calc';
import { addDays, diffDays, startOfWeek, today, weekday, type ISODate } from '../lib/dates';
import { rng, roundTo, uid } from '../lib/util';
import {
  addFoodEntries, addWorkoutLog, assignMealPlan, assignPlan, createClient, deleteClient, deleteMealPlan, deleteProgram, deleteTemplate,
  logActivity, newClient, patchClient, saveBodyEntry, saveMealPlan, saveNote, saveProgram, saveSession, saveSettings, saveTemplate, setWater,
} from '../store/actions';
import { getState } from '../store/store';
import type {
  Client, ClientPlan, FoodEntry, GoalType, Level, LoggedItem, MealKey, MealPlan, MealPlanItem, MeasureKey, NutritionTargets, Pack, PlanDay, Program,
  Session, WorkoutItem, WorkoutTemplate,
} from '../store/types';
import { foodMacros, getExercise, getFood } from './library';

interface Lift { ex: string; sets: number; reps: string; start?: number; inc?: number; step?: number; rest?: number; note?: string; }
interface DaySpec { name: string; lifts: Lift[]; }

const L = (ex: string, sets: number, reps: string, start?: number, inc?: number, step?: number, rest?: number, note?: string): Lift => ({ ex, sets, reps, start, inc, step, rest, note });

function toItem(l: Lift, weightKg?: number | null): WorkoutItem {
  const e = getExercise(l.ex)!;
  return { id: uid(8), exerciseId: e.id, name: e.name, mode: e.mode, sets: l.sets, reps: l.reps, weightKg: e.mode === 'weight' ? weightKg ?? l.start ?? null : null, restSec: l.rest ?? (l.sets >= 4 && e.mode === 'weight' ? 120 : 75), note: l.note ?? '' };
}

/** `week` moves the loads on to what the client has worked up to, so a plan's targets agree with their recent sessions. */
function toPlanDays(days: DaySpec[], week = 0): PlanDay[] {
  const load = (l: Lift) => (week && l.start != null ? Math.max(l.step ?? 2.5, roundTo(l.start + (l.inc ?? 0) * week, l.step ?? 2.5)) : undefined);
  return days.map(d => ({ id: uid(8), name: d.name, note: '', items: d.lifts.map(l => toItem(l, load(l))) }));
}

// ---------- the four clients ----------

const LAYLA: DaySpec[] = [
  { name: 'Lower · Strength', lifts: [
    L('barbell_back_squat', 4, '6', 50, 1.25, 2.5, 150, 'Brace before every rep. Pause one count at the bottom.'),
    L('barbell_romanian_deadlift', 3, '8', 50, 1.25, 2.5, 120),
    L('bulgarian_split_squat', 3, '10', 12, 0.5, 1, 90, 'Each side.'),
    L('leg_press', 3, '12', 90, 2.5, 5),
    L('seated_leg_curl', 3, '12', 27.5, 0.6, 2.5),
    L('plank', 3, '45 s', 45, 2),
  ] },
  { name: 'Upper · Push & Pull', lifts: [
    L('dumbbell_bench_press', 4, '8', 14, 0.5, 1, 120),
    L('wide_grip_lat_pulldown', 4, '10', 35, 0.8, 2.5),
    L('dumbbell_overhead_press', 3, '10', 9, 0.25, 1),
    L('seated_cable_row', 3, '10', 35, 0.8, 2.5),
    L('dumbbell_lateral_raise', 3, '15', 5, 0.12, 1),
    L('triceps_rope_pushdown', 3, '12', 15, 0.45, 2.5),
    L('push_up', 2, 'AMRAP', 8, 0.5),
  ] },
  { name: 'Glutes & Conditioning', lifts: [
    L('barbell_hip_thrust', 4, '10', 60, 2.5, 2.5, 120, 'Chin tucked, full lockout.'),
    L('walking_lunge', 3, '12', 10, 0.5, 1),
    L('cable_kickback', 3, '15', 10, 0.25, 2.5),
    L('back_extension', 3, '15', 12, 0.3),
    L('kettlebell_swing', 4, '15', 16, 0.4, 4),
    L('rowing_machine', 1, '10 min', 600, 0),
  ] },
];

const OMAR: DaySpec[] = [
  { name: 'Upper A', lifts: [
    L('barbell_bench_press', 4, '8', 50, 1.25, 2.5, 150),
    L('barbell_row', 4, '8', 45, 1.25, 2.5, 120),
    L('dumbbell_overhead_press', 3, '10', 14, 0.5, 1),
    L('wide_grip_lat_pulldown', 3, '10', 45, 1.25, 2.5),
    L('barbell_curl', 3, '12', 20, 0.5, 2.5),
    L('skull_crusher', 3, '12', 17.5, 0.5, 2.5),
  ] },
  { name: 'Lower A', lifts: [
    L('barbell_back_squat', 4, '8', 60, 2.5, 2.5, 150, 'Depth first, load second.'),
    L('leg_press', 3, '12', 120, 5, 5),
    L('lying_leg_curl', 3, '12', 30, 1, 2.5),
    L('standing_calf_raise', 4, '15', 40, 1.25, 2.5),
    L('hanging_knee_raise', 3, '12', 10, 0.4),
  ] },
  { name: 'Upper B', lifts: [
    L('incline_dumbbell_press', 4, '10', 18, 0.5, 1, 120),
    L('chin_up', 3, 'AMRAP', 4, 0.45),
    L('seated_cable_row', 3, '12', 45, 1.25, 2.5),
    L('dumbbell_lateral_raise', 4, '15', 7, 0.2, 1),
    L('hammer_curl', 3, '12', 10, 0.25, 1),
    L('triceps_rope_pushdown', 3, '12', 20, 0.6, 2.5),
  ] },
  { name: 'Lower B', lifts: [
    L('conventional_deadlift', 3, '5', 80, 2.5, 2.5, 180),
    L('front_squat', 3, '8', 40, 1.25, 2.5, 120),
    L('walking_lunge', 3, '12', 12, 0.5, 1),
    L('leg_extension', 3, '15', 35, 1, 2.5),
    L('plank', 3, '50 s', 50, 3),
  ] },
];

const MIA: DaySpec[] = [
  { name: 'Squat day', lifts: [
    L('barbell_back_squat', 5, '3', 92.5, 1.25, 2.5, 210, 'Competition stance. Film the top set.'),
    L('front_squat', 3, '5', 65, 0.6, 2.5, 150),
    L('leg_press', 3, '10', 140, 2.5, 5),
    L('ab_wheel_rollout', 3, '10', 9, 0.2),
  ] },
  { name: 'Bench day', lifts: [
    L('barbell_bench_press', 5, '3', 55, 0.6, 2.5, 210, 'One-second pause on the chest.'),
    L('close_grip_bench_press', 3, '6', 45, 0.5, 2.5, 150),
    L('chest_supported_row', 4, '8', 40, 0.6, 2.5),
    L('face_pull', 3, '15', 17.5, 0.25, 2.5),
    L('triceps_rope_pushdown', 3, '12', 20, 0.3, 2.5),
  ] },
  { name: 'Deadlift day', lifts: [
    L('conventional_deadlift', 4, '3', 115, 1.5, 2.5, 240),
    L('barbell_romanian_deadlift', 3, '6', 80, 1, 2.5, 150),
    L('pull_up', 4, '6', 6, 0.2),
    L('one_arm_dumbbell_row', 3, '10', 24, 0.3, 2),
    L('hanging_leg_raise', 3, '10', 9, 0.2),
  ] },
];

const DANIEL: DaySpec[] = [
  { name: 'Full Body A', lifts: [
    L('goblet_squat', 3, '12', 16, 1, 4, 90, 'To the box. Knee tracks over the middle toes.'),
    L('machine_chest_press', 3, '12', 35, 1.25, 2.5),
    L('seated_cable_row', 3, '12', 40, 1.25, 2.5),
    L('glute_bridge', 3, '15', 14, 0.3),
    L('dead_bug', 3, '10', 9, 0.3),
    L('incline_treadmill_walk', 1, '12 min', 720, 0),
  ] },
  { name: 'Full Body B', lifts: [
    L('trap_bar_deadlift', 3, '8', 60, 2.5, 2.5, 120),
    L('dumbbell_overhead_press', 3, '10', 12, 0.5, 1),
    L('wide_grip_lat_pulldown', 3, '12', 45, 1.25, 2.5),
    L('step_up', 3, '10', 8, 0.5, 1, 75, 'Low box. Stop if the knee pinches.'),
    L('pallof_press', 3, '12', 10, 0.25, 2.5),
    L('stationary_bike', 1, '15 min', 900, 0),
  ] },
];

interface Person {
  name: string; sex: 'f' | 'm'; birthdate: ISODate; heightCm: number; goalType: GoalType; level: Level; goalText: string; limitations: string; about: string; tags: string[];
  weeks: number; weekdays: number[]; time: string; days: DaySpec[]; planName: string; planWeeks: number;
  weight: [number, number]; fat?: [number, number]; targetWeight?: number; targets: NutritionTargets | null;
  measures?: Partial<Record<MeasureKey, [number, number]>>;
  /** days since the last workout (a lapsed client) */
  idleDays?: number;
  skip: number;
}

const PEOPLE: Person[] = [
  {
    name: 'Layla Haddad', sex: 'f', birthdate: '1993-04-18', heightCm: 166, goalType: 'fat_loss', level: 'intermediate',
    goalText: 'Lose 6 kg before the summer and keep her squat moving.', limitations: 'Mild lower-back tightness after long desk days. Warm up hips before squats.',
    about: 'Prefers mornings. Loves hip thrusts, tolerates conditioning. Travels the last week of each month.', tags: ['Mornings', 'Fat loss'],
    weeks: 10, weekdays: [1, 3, 5], time: '07:30', days: LAYLA, planName: 'Lean & Strong', planWeeks: 12,
    weight: [72.4, 67.6], fat: [31.5, 27.2], targetWeight: 66, targets: { kcal: 1800, protein: 135, carbs: 180, fat: 60, waterMl: 2500 },
    measures: { waist: [81, 75], hips: [103, 98.5], chest: [93, 90.5], thighL: [60, 57.5], armL: [29, 28] }, skip: 0.06,
  },
  {
    name: 'Omar Saleh', sex: 'm', birthdate: '1998-11-02', heightCm: 179, goalType: 'muscle', level: 'beginner',
    goalText: 'Add 5 kg of lean mass and bench 80 kg for reps.', limitations: '', about: 'Evening sessions after work. Needs reminding to eat enough on rest days.', tags: ['Evenings', 'Muscle'],
    weeks: 6, weekdays: [1, 2, 4, 6], time: '18:00', days: OMAR, planName: 'Upper / Lower Foundations', planWeeks: 8,
    weight: [74.0, 77.2], fat: [15.5, 16.1], targetWeight: 79, targets: { kcal: 2900, protein: 160, carbs: 360, fat: 90, waterMl: 3000 },
    measures: { chest: [98, 101.5], armL: [33.5, 35.2], waist: [80, 81], thighL: [56, 58] }, skip: 0.08,
  },
  {
    name: 'Mia Novak', sex: 'f', birthdate: '1990-07-27', heightCm: 163, goalType: 'strength', level: 'advanced',
    goalText: 'Squat 105, bench 62.5, deadlift 130 at the spring meet (63 kg class).', limitations: 'Left shoulder: avoid behind-the-neck work.',
    about: 'Competes twice a year. Tracks everything herself; wants blunt feedback on technique.', tags: ['Powerlifting', 'Competition'],
    weeks: 10, weekdays: [2, 4, 6], time: '12:30', days: MIA, planName: 'Meet Prep', planWeeks: 12,
    weight: [63.4, 62.8], targets: { kcal: 2200, protein: 125, carbs: 250, fat: 70, waterMl: 2500 }, skip: 0.03,
  },
  {
    name: 'Daniel Okafor', sex: 'm', birthdate: '1981-02-09', heightCm: 184, goalType: 'health', level: 'beginner',
    goalText: 'Get back to pain-free training and lose the winter weight.', limitations: 'Right knee: meniscus repair last year. No deep knee flexion under load, no jumping yet. Cleared by his physio for box squats and step-ups.',
    about: 'Works shifts, so bookings move around. Motivated by simple, measurable wins.', tags: ['Return from injury'],
    weeks: 7, weekdays: [2, 5], time: '09:00', days: DANIEL, planName: 'Rebuild · Phase 1', planWeeks: 12,
    weight: [91.8, 89.9], targetWeight: 85, targets: null, idleDays: 12, skip: 0.05,
  },
];

function buildLog(day: DaySpec, week: number, rand: () => number): LoggedItem[] {
  return day.lifts.map(l => {
    const e = getExercise(l.ex)!;
    const base = (l.start ?? 0) + (l.inc ?? 0) * week;
    const target = parseInt(l.reps, 10) || 10;
    const sets = Array.from({ length: l.sets }, (_, i) => {
      if (e.mode === 'weight') {
        const w = Math.max(l.step ?? 2.5, roundTo(base, l.step ?? 2.5));
        const fade = i === l.sets - 1 && rand() < 0.3 ? -1 : 0;
        const bonus = i === 0 && rand() < 0.15 ? 1 : 0;
        return { w, r: Math.max(1, target + fade + bonus), t: null, d: null, rpe: null, done: true };
      }
      if (e.mode === 'bodyweight') return { w: null, r: Math.max(1, Math.round(base - i * 0.6 + (rand() - 0.5))), t: null, d: null, rpe: null, done: true };
      if (e.mode === 'time') return { w: null, r: null, t: Math.round(base - i * 3), d: null, rpe: null, done: true };
      return { w: null, r: null, t: Math.round(base), d: Math.round((base / 60) * (0.19 + week * 0.003) * 100) / 100, rpe: null, done: true };
    });
    return { id: uid(8), exerciseId: e.id, name: e.name, mode: e.mode, group: null, note: '', target: { sets: l.sets, reps: l.reps, weightKg: null, restSec: l.rest ?? null, rpe: null }, sets };
  });
}

const fe = (meal: MealKey, foodId: string, grams: number): FoodEntry => {
  const f = getFood(foodId)!;
  return { id: uid(8), meal, name: f.name, qty: grams, unit: f.ml ? 'ml' : 'g', grams, foodId, ...foodMacros(f, grams) };
};
const mp = (foodId: string, grams: number): MealPlanItem => {
  const f = getFood(foodId)!;
  return { name: f.name, qty: grams, unit: f.ml ? 'ml' : 'g', foodId, ...foodMacros(f, grams) };
};

const LEAN_DAYS: (() => FoodEntry[])[] = [
  () => [fe('breakfast', 'oats_rolled_dry', 50), fe('breakfast', 'greek_yogurt_0', 170), fe('breakfast', 'blueberries', 80), fe('breakfast', 'honey', 10),
    fe('lunch', 'chicken_breast_grilled', 150), fe('lunch', 'rice_basmati_cooked', 180), fe('lunch', 'salad_leaves_mixed', 80), fe('lunch', 'olive_oil', 10),
    fe('dinner', 'salmon_baked', 150), fe('dinner', 'sweet_potato_baked', 200), fe('dinner', 'broccoli_steamed', 120),
    fe('snacks', 'apple', 180), fe('snacks', 'almonds', 25), fe('snacks', 'latte_skimmed', 240)],
  () => [fe('breakfast', 'scrambled_eggs', 160), fe('breakfast', 'bread_wholemeal', 60), fe('breakfast', 'avocado', 50),
    fe('lunch', 'shish_tawook', 180), fe('lunch', 'tabbouleh', 120), fe('lunch', 'hummus', 50), fe('lunch', 'khubz_wholemeal', 60),
    fe('dinner', 'lentil_soup', 300), fe('dinner', 'grilled_chicken_salad', 250),
    fe('snacks', 'protein_shake_water', 330), fe('snacks', 'dates_medjool', 24), fe('snacks', 'banana', 120)],
  () => [fe('breakfast', 'skyr', 200), fe('breakfast', 'granola', 40), fe('breakfast', 'strawberries', 120),
    fe('lunch', 'tuna_canned_water', 120), fe('lunch', 'quinoa_cooked', 180), fe('lunch', 'cherry_tomatoes', 100), fe('lunch', 'feta', 30), fe('lunch', 'olive_oil', 10),
    fe('dinner', 'chicken_thigh_cooked', 160), fe('dinner', 'potato_boiled', 220), fe('dinner', 'green_beans_cooked', 120),
    fe('snacks', 'rice_cakes', 18), fe('snacks', 'peanut_butter', 16), fe('snacks', 'karak_chai', 200)],
  () => [fe('breakfast', 'shakshuka', 250), fe('breakfast', 'khubz_wholemeal', 60),
    fe('lunch', 'poke_bowl_salmon', 380),
    fe('dinner', 'beef_mince_5_cooked', 140), fe('dinner', 'pasta_wholewheat_cooked', 180), fe('dinner', 'tomato_pasta_sauce', 120), fe('dinner', 'parmesan', 10),
    fe('snacks', 'greek_yogurt_2', 150), fe('snacks', 'mixed_nuts', 20), fe('snacks', 'orange', 150)],
];

const GAIN_DAYS: (() => FoodEntry[])[] = [
  () => [fe('breakfast', 'oats_rolled_dry', 90), fe('breakfast', 'milk_whole', 300), fe('breakfast', 'banana', 130), fe('breakfast', 'peanut_butter', 30), fe('breakfast', 'egg_boiled', 100),
    fe('lunch', 'chicken_biryani', 450), fe('lunch', 'yogurt_plain', 150),
    fe('dinner', 'sirloin_steak_grilled', 200), fe('dinner', 'potato_baked', 300), fe('dinner', 'salad_leaves_mixed', 80), fe('dinner', 'olive_oil', 15),
    fe('snacks', 'protein_shake_milk', 400), fe('snacks', 'dates_medjool', 48), fe('snacks', 'trail_mix', 50)],
  () => [fe('breakfast', 'omelette_2egg', 240), fe('breakfast', 'bread_sourdough', 100), fe('breakfast', 'orange_juice', 250),
    fe('lunch', 'chicken_shawarma_wrap', 320), fe('lunch', 'hummus', 60), fe('lunch', 'fattoush', 150),
    fe('dinner', 'salmon_baked', 200), fe('dinner', 'rice_white_cooked', 300), fe('dinner', 'broccoli_steamed', 150),
    fe('snacks', 'greek_yogurt_full', 200), fe('snacks', 'granola', 60), fe('snacks', 'banana', 130), fe('snacks', 'whey_protein', 30)],
];

function mealPlan(): MealPlan {
  return {
    id: uid(), name: 'Lean day · 1,800 kcal', note: 'High protein, most of the carbs around training. Swap like for like from the food list.', demo: true,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    days: [
      { name: 'Training day', meals: [
        { name: 'Breakfast', items: [mp('oats_rolled_dry', 50), mp('greek_yogurt_0', 170), mp('blueberries', 80), mp('honey', 10)] },
        { name: 'Lunch', items: [mp('chicken_breast_grilled', 150), mp('rice_basmati_cooked', 180), mp('salad_leaves_mixed', 80), mp('olive_oil', 10)] },
        { name: 'Dinner', items: [mp('salmon_baked', 150), mp('sweet_potato_baked', 200), mp('broccoli_steamed', 120)] },
        { name: 'Snacks', items: [mp('apple', 180), mp('almonds', 25), mp('protein_shake_water', 330)] },
      ] },
      { name: 'Rest day', meals: [
        { name: 'Breakfast', items: [mp('scrambled_eggs', 160), mp('bread_wholemeal', 60), mp('avocado', 50)] },
        { name: 'Lunch', items: [mp('shish_tawook', 180), mp('tabbouleh', 120), mp('hummus', 50)] },
        { name: 'Dinner', items: [mp('lentil_soup', 300), mp('grilled_chicken_salad', 250)] },
        { name: 'Snacks', items: [mp('greek_yogurt_2', 150), mp('mixed_nuts', 20), mp('orange', 150)] },
      ] },
    ],
  };
}

function template(name: string, tags: string[], minutes: number, lifts: Lift[], note = ''): WorkoutTemplate {
  const now = new Date().toISOString();
  return { id: uid(), name, note, tags, minutes, items: lifts.map(l => toItem(l)), demo: true, createdAt: now, updatedAt: now };
}

/** Add the sample studio. Called only from a button the coach presses. */
export function loadDemo(): void {
  const rand = rng(20260212);
  const now = today();
  const iso = () => new Date().toISOString();

  // library
  const templates: WorkoutTemplate[] = [
    template('Lower Body · Strength', ['Lower', 'Strength'], 60, LAYLA[0].lifts),
    template('Upper Body · Push & Pull', ['Upper'], 60, LAYLA[1].lifts),
    template('Glutes & Conditioning', ['Lower', 'Conditioning'], 55, LAYLA[2].lifts),
    template('Full Body · Foundations', ['Beginner', 'Full body'], 50, DANIEL[0].lifts, 'A gentle first session. Every lift has a regression.'),
    template('Conditioning Circuit', ['Conditioning'], 35, [
      L('kettlebell_swing', 4, '15', 16), L('burpee', 4, '10'), L('rowing_machine', 4, '2 min'), L('mountain_climber', 4, '30 s'), L('farmers_carry', 4, '40 s'),
    ], 'Four rounds. Rest one minute between rounds.'),
    template('Core & Mobility Reset', ['Mobility', 'Recovery'], 30, [
      L('cat_cow', 2, '60 s'), L('worlds_greatest_stretch', 2, '60 s'), L('90_90_hip_switch', 2, '60 s'), L('dead_bug', 3, '10'), L('bird_dog', 3, '10'), L('side_plank', 3, '30 s'), L('pallof_press', 3, '12', 10),
    ]),
  ];
  templates.forEach(saveTemplate);

  const programs: Program[] = [
    { id: uid(), name: 'Lean & Strong', note: 'Three sessions a week. Strength first, a short conditioning finisher on day three.', goalType: 'fat_loss', level: 'intermediate', weeks: 12, days: toPlanDays(LAYLA), weekdays: [1, 3, 5], demo: true, createdAt: iso(), updatedAt: iso() },
    { id: uid(), name: 'Upper / Lower Foundations', note: 'Four sessions a week for a first serious block of training.', goalType: 'muscle', level: 'beginner', weeks: 8, days: toPlanDays(OMAR), weekdays: [1, 2, 4, 6], demo: true, createdAt: iso(), updatedAt: iso() },
  ];
  programs.forEach(saveProgram);
  const plan = mealPlan();
  saveMealPlan(plan);

  // clients
  const made: Client[] = [];
  PEOPLE.forEach((p, pi) => {
    const lastDay = addDays(now, -(p.idleDays ?? 1));
    const start = startOfWeek(addDays(lastDay, -(p.weeks * 7 - 1)), 1);
    const c = newClient({
      name: p.name, sex: p.sex, birthdate: p.birthdate, heightCm: p.heightCm, goalType: p.goalType, level: p.level, goalText: p.goalText,
      limitations: p.limitations, about: p.about, tags: p.tags, startDate: start, targetWeightKg: p.targetWeight ?? null,
      targetDate: p.targetWeight ? addDays(now, 42) : '', targets: p.targets, tint: (pi % 6) + 1, demo: true,
      email: '', phone: '',
      habits: pi === 0 ? [{ id: uid(6), name: '8,000 steps' }, { id: uid(6), name: 'In bed by 11' }, { id: uid(6), name: 'Protein at breakfast' }] : pi === 1 ? [{ id: uid(6), name: 'Four meals' }, { id: uid(6), name: 'Creatine' }] : [],
    });
    createClient(c);
    made.push(c);

    // plan
    const clientPlan: ClientPlan = { programId: pi < 2 ? programs[pi].id : null, name: p.planName, note: '', startDate: start, weeks: p.planWeeks, days: toPlanDays(p.days, p.weeks), weekdays: p.weekdays };
    assignPlan(c.id, clientPlan, { quiet: true });
    if (pi === 0) assignMealPlan(c.id, { ...plan, id: uid() });

    // training history and the bookings that went with it
    const packId = uid(8), packId2 = uid(8);
    let logs = 0, dayIndex = 0;
    for (let d = start; d <= lastDay; d = addDays(d, 1)) {
      if (!p.weekdays.includes(weekday(d))) continue;
      if (rand() < p.skip && d !== lastDay) { dayIndex++; continue; }
      const week = Math.floor(diffDays(start, d) / 7);
      const spec = p.days[dayIndex % p.days.length];
      const planDay = clientPlan.days[dayIndex % p.days.length];
      dayIndex++;
      const sessionId = uid();
      const log = addWorkoutLog({
        clientId: c.id, date: d, name: spec.name, items: buildLog(spec, week, rand), minutes: 50 + Math.round(rand() * 20), effort: 6 + Math.round(rand() * 3),
        startedAt: null, sessionId, planDayId: planDay.id, note: '', demo: true,
      }, { quiet: true });
      logs++;
      const s: Session = {
        id: sessionId, clientId: c.id, date: d, time: p.time, minutes: 60, status: 'completed', title: spec.name, location: '', planDayId: planDay.id, templateId: null,
        logId: log.id, packId: pi === 3 ? null : pi === 1 && logs > 12 ? packId2 : packId, charged: pi !== 3, note: '', seriesId: null, demo: true,
      };
      saveSession(s);
    }

    // packs
    const packs: Pack[] = [];
    if (pi === 0) packs.push({ id: packId, label: '36 sessions', sessions: 36, used: Math.min(36, logs), price: 9900, paid: true, purchasedAt: start });
    if (pi === 1) {
      packs.push({ id: packId, label: '12 sessions', sessions: 12, used: Math.min(12, logs), price: 3900, paid: true, purchasedAt: start });
      packs.push({ id: packId2, label: '24 sessions', sessions: 24, used: Math.max(0, logs - 12), price: 7200, paid: false, purchasedAt: addDays(start, 21), note: 'Invoice sent, bank transfer pending.' });
    }
    if (pi === 2) packs.push({ id: packId, label: `${logs + 2} sessions`, sessions: logs + 2, used: logs, price: 8400, paid: true, purchasedAt: start });

    // check-ins
    const steps = Math.max(1, Math.round(diffDays(start, now) / 7));
    for (let i = 0; i <= steps; i++) {
      const d = addDays(start, i * 7);
      if (d > now) break;
      const k = i / steps;
      const ease = 1 - Math.pow(1 - k, 1.6);
      const weightKg = Math.round((p.weight[0] + (p.weight[1] - p.weight[0]) * ease + (rand() - 0.5) * 0.5) * 10) / 10;
      const full = i % 2 === 0 || i === steps;
      const measures: Partial<Record<MeasureKey, number>> = {};
      if (full && p.measures) for (const [key, [a, b]] of Object.entries(p.measures) as [MeasureKey, [number, number]][]) measures[key] = Math.round((a + (b - a) * ease + (rand() - 0.5) * 0.4) * 2) / 2;
      saveBodyEntry(c.id, {
        id: uid(), date: d, weightKg, bodyFat: full && p.fat ? Math.round((p.fat[0] + (p.fat[1] - p.fat[0]) * ease + (rand() - 0.5) * 0.3) * 10) / 10 : null,
        measures, photos: [], note: i === steps && pi === 0 ? 'Energy is good. Jeans fit again.' : '', demo: true, createdAt: iso(),
      }, undefined, { quiet: true });
    }

    // food diary
    if (pi === 0) for (let i = 9; i >= 0; i--) { const d = addDays(now, -i); const all = LEAN_DAYS[(9 - i) % LEAN_DAYS.length](); addFoodEntries(c.id, d, i === 0 ? all.filter(e => e.meal === 'breakfast' || e.meal === 'lunch') : i === 4 ? all.concat(fe('snacks', 'kunafa', 120)) : all); setWater(c.id, d, i === 0 ? 1250 : 1750 + Math.round(rand() * 4) * 250); }
    if (pi === 1) for (let i = 5; i >= 1; i--) { const d = addDays(now, -i); addFoodEntries(c.id, d, GAIN_DAYS[i % GAIN_DAYS.length]()); setWater(c.id, d, 2250 + Math.round(rand() * 3) * 250); }

    // notes
    const notes: [number, 'note' | 'session' | 'call' | 'injury', string, boolean?][] = pi === 0 ? [
      [2, 'session', 'Squat depth much better with the heel wedge. Keep the wedge for now and re-test without it in two weeks.'],
      [16, 'call', 'Monthly review. Happy with progress, a little bored of the rower. Swap in sled pushes for the next block.'],
      [40, 'note', 'Travelling 24th to 30th. Send a hotel-gym version of day two.', true],
    ] : pi === 1 ? [
      [1, 'session', 'Bench bar path is drifting towards the face on the last reps. Cue: "bend the bar", elbows under wrists.'],
      [9, 'note', 'Not eating enough on rest days. Agreed on a fixed fourth meal: shake, oats, banana.'],
    ] : pi === 2 ? [
      [3, 'session', 'Deadlift 127.5 × 3 moved fast. Open at 122.5 at the meet, second attempt 127.5.', true],
      [20, 'injury', 'Left shoulder pinched on wide-grip bench. Moved grip in one finger, pain-free. Keep face pulls in every bench day.'],
    ] : [
      [12, 'session', 'Knee felt stable on the box squat. First step-ups since surgery: no pain during, slight ache next morning.'],
      [30, 'injury', 'Physio report: cleared for loaded knee flexion to 90°. No plyometrics until the next review.', true],
      [13, 'note', 'Shift pattern changes this month. He will message with his rota on Sundays.'],
    ];
    notes.forEach(([ago, kind, text, pinned]) => saveNote(c.id, { id: uid(), date: addDays(now, -ago), kind, text, pinned: !!pinned, createdAt: iso() }));

    // upcoming bookings (not for the lapsed client)
    if (!p.idleDays) {
      const seriesId = uid();
      let di = dayIndex;
      for (let d = now; d <= addDays(now, 20); d = addDays(d, 1)) {
        if (!p.weekdays.includes(weekday(d))) continue;
        const planDay = clientPlan.days[di % p.days.length];
        di++;
        saveSession({ id: uid(), clientId: c.id, date: d, time: p.time, minutes: 60, status: 'scheduled', title: planDay.name, location: '', planDayId: planDay.id, templateId: null, logId: null, packId: null, charged: false, note: '', seriesId, demo: true });
      }
    }

    // finish the client record: packs, and the plan summary
    patchClient(c.id, { packs, planName: clientPlan.name, planEnd: planEndDate(clientPlan) });
  });

  // a booking today for whoever has none, so the first screen is never empty
  const todays = Object.values(getState().calendar).flatMap(m => Object.values(m)).filter(s => s.date === now);
  if (!todays.length && made[0]) {
    const plan0 = getState().clientData[made[0].id]?.plan;
    saveSession({ id: uid(), clientId: made[0].id, date: now, time: '17:30', minutes: 60, status: 'scheduled', title: plan0?.days[0]?.name ?? 'Session', location: '', planDayId: plan0?.days[0]?.id ?? null, templateId: null, logId: null, packId: null, charged: false, note: '', seriesId: null, demo: true });
  }

  // recent activity
  const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3600_000).toISOString();
  logActivity('plan', 'Daniel Okafor started Rebuild · Phase 1', made[3]?.id, at(24 * 40));
  logActivity('checkin', 'Mia Novak checked in', made[2]?.id, at(50));
  logActivity('workout', 'Omar Saleh · Upper A', made[1]?.id, at(27));
  logActivity('pr', 'Mia Novak · Deadlift day · 1 personal record', made[2]?.id, at(22));
  logActivity('checkin', 'Layla Haddad checked in', made[0]?.id, at(9));
  logActivity('pr', 'Layla Haddad · Lower · Strength · 2 personal records', made[0]?.id, at(3));

  saveSettings({ demo: true });
}

/** Remove every sample client and sample library item. */
export async function removeDemo(): Promise<void> {
  const s = getState();
  for (const c of Object.values(s.clients)) if (c.demo) await deleteClient(c.id);
  Object.values(s.templates).filter(t => t.demo).forEach(t => deleteTemplate(t.id));
  Object.values(s.programs).filter(p => p.demo).forEach(p => deleteProgram(p.id));
  Object.values(s.mealPlans).filter(p => p.demo).forEach(p => deleteMealPlan(p.id));
  saveSettings({ demo: false });
}

export const hasDemo = (): boolean => Object.values(getState().clients).some(c => c.demo);
