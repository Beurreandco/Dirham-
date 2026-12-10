/**
 * A small starter library, so a brand-new studio has something to coach from on day one.
 * Every session is built from the exercise library; loads are left empty for the coach to set per client.
 */

import { nowISO } from '../lib/dates';
import { uid } from '../lib/util';
import { saveProgram, saveTemplate } from '../store/actions';
import { getState } from '../store/store';
import type { GoalType, Level, PlanDay, Program, WorkoutItem, WorkoutTemplate } from '../store/types';
import { getExercise } from './library';

/** exercise id, sets, target, rest in seconds, cue, superset key */
type Line = [ex: string, sets: number, reps: string, rest?: number | null, note?: string, group?: string];

function items(lines: Line[]): WorkoutItem[] {
  const out: WorkoutItem[] = [];
  for (const [ex, sets, reps, rest, note, group] of lines) {
    const e = getExercise(ex);
    if (!e) continue;
    out.push({ id: uid(8), exerciseId: e.id, name: e.name, mode: e.mode, sets, reps, weightKg: null, restSec: rest ?? null, rpe: null, tempo: '', note: note ?? '', group: group ?? null });
  }
  return out;
}

interface TemplateSpec { name: string; note: string; tags: string[]; minutes: number; lines: Line[]; }
interface ProgramSpec { name: string; note: string; goalType: GoalType; level: Level; weeks: number; weekdays: number[]; days: { name: string; note?: string; lines: Line[] }[]; }

const TEMPLATES: TemplateSpec[] = [
  {
    name: 'Full Body · Essentials', tags: ['Full body', 'Beginner'], minutes: 50,
    note: 'One squat, one hinge, a push and a pull. A dependable first session for a new client.',
    lines: [
      ['goblet_squat', 3, '10', 90, 'Elbows inside the knees at the bottom. Slow down, stand up tall.'],
      ['dumbbell_bench_press', 3, '10', 90],
      ['seated_cable_row', 3, '12', 75, 'Chest tall. Pause for a count with the handle at the ribs.'],
      ['dumbbell_romanian_deadlift', 3, '10', 90, 'Soft knees, hips back, dumbbells close to the legs.'],
      ['dumbbell_overhead_press', 3, '10', 75],
      ['plank', 3, '30 s', 45],
    ],
  },
  {
    name: 'Upper Body · Push & Pull', tags: ['Upper', 'Strength'], minutes: 55,
    note: 'Two heavy pairs first, then shoulders and arms as supersets to keep the pace up.',
    lines: [
      ['barbell_bench_press', 4, '6-8', 150, 'Leave one good rep in the tank on every set.'],
      ['barbell_row', 4, '8', 120],
      ['dumbbell_overhead_press', 3, '10', 90],
      ['wide_grip_lat_pulldown', 3, '10-12', 90],
      ['dumbbell_lateral_raise', 3, '15', 30, '', 'A'],
      ['face_pull', 3, '15', 60, '', 'A'],
      ['ez_bar_curl', 3, '12', 30, '', 'B'],
      ['triceps_rope_pushdown', 3, '12', 60, '', 'B'],
    ],
  },
  {
    name: 'Lower Body · Strength', tags: ['Lower', 'Strength'], minutes: 60,
    note: 'Squat heavy, then build the back of the legs. Finish with calves and trunk.',
    lines: [
      ['barbell_back_squat', 4, '5', 180, 'Two warm-up sets first. Same depth on every rep.'],
      ['barbell_romanian_deadlift', 3, '8', 120],
      ['bulgarian_split_squat', 3, '8', 90, 'Each side.'],
      ['leg_press', 3, '12', 90],
      ['seated_leg_curl', 3, '12', 75],
      ['standing_calf_raise', 3, '15', 60, 'Full stretch at the bottom, hold the top for a count.'],
      ['hanging_knee_raise', 3, '12', 60],
    ],
  },
  {
    name: 'Glutes & Hamstrings', tags: ['Lower', 'Glutes'], minutes: 50,
    note: 'Hip thrust first while fresh. Keep the ribs down and finish every rep with the glutes, not the lower back.',
    lines: [
      ['barbell_hip_thrust', 4, '10', 120, 'Chin tucked. Pause for a count at the top.'],
      ['dumbbell_romanian_deadlift', 3, '10', 90],
      ['reverse_lunge', 3, '10', 75, 'Each side. Long step back, front heel stays down.'],
      ['cable_kickback', 3, '15', 45, 'Each side.', 'A'],
      ['seated_leg_curl', 3, '12', 60, '', 'A'],
      ['banded_lateral_walk', 3, '20', 45, 'Twenty steps each way.'],
    ],
  },
  {
    name: 'Conditioning · 30 Minutes', tags: ['Conditioning'], minutes: 30,
    note: 'Easy five minutes on the rower, then four rounds of the circuit with a minute of rest between rounds. Finish with carries.',
    lines: [
      ['rowing_machine', 1, '5 min', 60, 'Warm-up pace. Breathe through the nose.'],
      ['kettlebell_swing', 4, '15', 15, '', 'A'],
      ['push_up', 4, '10', 15, 'Hands on a bench if the floor is too much today.', 'A'],
      ['air_squat', 4, '15', 15, '', 'A'],
      ['mountain_climber', 4, '30 s', 60, '', 'A'],
      ['farmers_carry', 3, '40 s', 60],
    ],
  },
  {
    name: 'Mobility Flow · 20 Minutes', tags: ['Mobility', 'Recovery'], minutes: 20,
    note: 'A slow reset for a rest day, a warm-up, or the end of a hard week. Nothing here should hurt.',
    lines: [
      ['cat_cow', 2, '60 s', 15],
      ['thoracic_rotation', 2, '45 s', 15, 'Each side.'],
      ['worlds_greatest_stretch', 2, '60 s', 15, 'Each side.'],
      ['90_90_hip_switch', 2, '60 s', 15],
      ['couch_stretch', 2, '45 s', 15, 'Each side. Squeeze the glute of the back leg.'],
      ['pigeon_stretch', 2, '45 s', 15, 'Each side.'],
      ['childs_pose', 1, '90 s', 0, 'Long, slow breaths out.'],
    ],
  },
];

const PROGRAMS: ProgramSpec[] = [
  {
    name: 'Foundations · 3 Days', goalType: 'fitness', level: 'beginner', weeks: 8, weekdays: [1, 3, 5],
    note: 'Three full-body days a week. Start every lift two reps short of failure. When all sets reach the top of the rep range, add the smallest load next time. Take week 5 lighter if the client feels worn down.',
    days: [
      { name: 'Full Body A', lines: [
        ['goblet_squat', 3, '10', 90, 'To a box if depth is new.'],
        ['machine_chest_press', 3, '10', 90],
        ['seated_cable_row', 3, '12', 75],
        ['glute_bridge', 3, '15', 60],
        ['dumbbell_overhead_press', 3, '10', 75],
        ['plank', 3, '30 s', 45],
      ] },
      { name: 'Full Body B', lines: [
        ['trap_bar_deadlift', 3, '8', 120, 'Push the floor away. Stop every rep on the ground.'],
        ['dumbbell_bench_press', 3, '10', 90],
        ['wide_grip_lat_pulldown', 3, '12', 75],
        ['split_squat', 3, '10', 75, 'Each side.'],
        ['dumbbell_lateral_raise', 2, '15', 45],
        ['dead_bug', 3, '10', 45],
      ] },
      { name: 'Full Body C', lines: [
        ['leg_press', 3, '12', 90],
        ['incline_dumbbell_press', 3, '10', 90],
        ['one_arm_dumbbell_row', 3, '10', 75, 'Each side.'],
        ['dumbbell_romanian_deadlift', 3, '10', 90],
        ['face_pull', 3, '15', 45],
        ['farmers_carry', 3, '40 s', 60],
      ] },
    ],
  },
  {
    name: 'Upper / Lower Strength · 4 Days', goalType: 'strength', level: 'intermediate', weeks: 10, weekdays: [1, 2, 4, 5],
    note: 'Two heavy days and two volume days. Add load to the first lift of each day whenever every set is clean; keep accessories one or two reps from failure. Halve the sets in week 6, then build again.',
    days: [
      { name: 'Upper · Heavy', lines: [
        ['barbell_bench_press', 4, '5', 180],
        ['barbell_row', 4, '6', 150],
        ['barbell_overhead_press', 3, '8', 120],
        ['chin_up', 3, 'AMRAP', 120, 'Stop one rep before the form goes.'],
        ['skull_crusher', 3, '10', 45, '', 'A'],
        ['barbell_curl', 3, '10', 75, '', 'A'],
      ] },
      { name: 'Lower · Heavy', lines: [
        ['barbell_back_squat', 4, '5', 180],
        ['barbell_romanian_deadlift', 3, '8', 150],
        ['leg_press', 3, '10', 120],
        ['seated_leg_curl', 3, '10', 75],
        ['standing_calf_raise', 4, '12', 60],
        ['hanging_leg_raise', 3, '10', 60],
      ] },
      { name: 'Upper · Volume', lines: [
        ['incline_dumbbell_press', 4, '10', 90],
        ['seated_cable_row', 4, '10', 90],
        ['dumbbell_overhead_press', 3, '12', 75],
        ['wide_grip_lat_pulldown', 3, '12', 75],
        ['dumbbell_lateral_raise', 3, '15', 45],
        ['triceps_rope_pushdown', 3, '12', 30, '', 'A'],
        ['hammer_curl', 3, '12', 60, '', 'A'],
      ] },
      { name: 'Lower · Volume', lines: [
        ['conventional_deadlift', 3, '5', 180, 'Reset on the floor every rep.'],
        ['front_squat', 3, '8', 120],
        ['walking_lunge', 3, '12', 90, 'Twelve steps each leg.'],
        ['leg_extension', 3, '15', 60],
        ['lying_leg_curl', 3, '12', 60],
        ['plank', 3, '45 s', 45],
      ] },
    ],
  },
];

const key = (s: string) => s.trim().toLowerCase();

/** Add the starter workouts that are not already in the library. Returns how many were added. */
export function addStarterWorkouts(): number {
  const have = new Set(Object.values(getState().templates).map(t => key(t.name)));
  const now = nowISO();
  let n = 0;
  for (const s of TEMPLATES) {
    if (have.has(key(s.name))) continue;
    const t: WorkoutTemplate = { id: uid(), name: s.name, note: s.note, tags: s.tags, minutes: s.minutes, items: items(s.lines), createdAt: now, updatedAt: now };
    saveTemplate(t);
    n++;
  }
  return n;
}

/** Add the starter programs that are not already in the library. Returns how many were added. */
export function addStarterPrograms(): number {
  const have = new Set(Object.values(getState().programs).map(p => key(p.name)));
  const now = nowISO();
  let n = 0;
  for (const s of PROGRAMS) {
    if (have.has(key(s.name))) continue;
    const days: PlanDay[] = s.days.map(d => ({ id: uid(8), name: d.name, note: d.note ?? '', items: items(d.lines) }));
    const p: Program = { id: uid(), name: s.name, note: s.note, goalType: s.goalType, level: s.level, weeks: s.weeks, days, weekdays: s.weekdays, createdAt: now, updatedAt: now };
    saveProgram(p);
    n++;
  }
  return n;
}

export const STARTER_WORKOUT_COUNT = TEMPLATES.length;
export const STARTER_PROGRAM_COUNT = PROGRAMS.length;
