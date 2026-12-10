/** PLACEHOLDER — replaced by the real workout builder. Keeps the agreed exports so the app compiles. */
import type { VNode } from 'preact';
import type { DraftProgram, DraftWorkout } from '../ai/shape';
import type { Client, Exercise, Program, WorkoutItem, WorkoutTemplate } from '../store/types';
import { toast } from '../ui/overlays';

const soon = () => toast('Coming together…');
export function openExercisePicker(_opts: { multi?: boolean } = {}): Promise<Exercise[] | undefined> { soon(); return Promise.resolve(undefined); }
export function openExerciseDetail(_exercise: Exercise, _clientId?: string): void { soon(); }
export function ItemsEditor(_p: { items: WorkoutItem[]; onChange: (items: WorkoutItem[]) => void; clientId?: string }): VNode { return <div />; }
export function openWorkoutEditor(_opts: { template?: WorkoutTemplate; draft?: DraftWorkout; clientId?: string } = {}): Promise<WorkoutTemplate | undefined> { soon(); return Promise.resolve(undefined); }
export function openProgramEditor(_opts: { program?: Program; draft?: DraftProgram } = {}): Promise<Program | undefined> { soon(); return Promise.resolve(undefined); }
export function openAssignProgram(_client: Client, _program?: Program): Promise<boolean | undefined> { soon(); return Promise.resolve(undefined); }
export function openPlanEditor(_client: Client): void { soon(); }
