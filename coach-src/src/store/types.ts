/** The data model. Everything is stored metric (kg, cm, ml); dates are local YYYY-MM-DD strings. */

import type { ISODate, MonthKey } from '../lib/dates';

export type ID = string;
export type Look = 'auto' | 'sand' | 'noir';

export interface Settings {
  schema: 1;
  coachName: string;
  studioName: string;
  weightUnit: 'kg' | 'lb';
  lengthUnit: 'cm' | 'in';
  look: Look;
  /** 0 Sunday, 1 Monday, 6 Saturday */
  weekStart: 0 | 1 | 6;
  currency: string;
  sessionMinutes: number;
  restSeconds: number;
  /** true while sample clients are loaded */
  demo: boolean;
  createdAt: string;
  updatedAt: string;
}

// ---------- library ----------
export type Muscle = 'chest' | 'back' | 'shoulders' | 'biceps' | 'triceps' | 'forearms' | 'core' | 'glutes' | 'quads' | 'hamstrings' | 'calves' | 'hips' | 'full_body' | 'cardio';
export type Equipment = 'barbell' | 'dumbbell' | 'kettlebell' | 'machine' | 'cable' | 'bodyweight' | 'band' | 'suspension' | 'medicine_ball' | 'cardio_machine' | 'other';
/** How a set of this exercise is logged. */
export type ExMode = 'weight' | 'bodyweight' | 'time' | 'cardio';
export type Pattern = 'squat' | 'hinge' | 'lunge' | 'push_horizontal' | 'push_vertical' | 'pull_horizontal' | 'pull_vertical' | 'carry' | 'core' | 'isolation' | 'plyometric' | 'cardio' | 'mobility';

export interface Exercise {
  id: string;
  name: string;
  muscle: Muscle;
  secondary: Muscle[];
  equipment: Equipment;
  mode: ExMode;
  pattern: Pattern;
  cues: string;
  custom?: boolean;
  /** https link to a demo video the coach likes */
  link?: string;
}

export interface Food {
  id: string;
  name: string;
  cat: string;
  /** per 100 g (or per 100 ml when ml is true) */
  k: number; p: number; c: number; f: number; fi: number;
  ml?: boolean;
  alc?: number;
  serv: { l: string; g: number }[];
  custom?: boolean;
}

// ---------- training ----------
export interface WorkoutItem {
  id: ID;
  exerciseId: string;
  name: string;
  mode: ExMode;
  sets: number;
  /** free text target: "8-10", "12", "AMRAP", "30 s", "20 min" */
  reps: string;
  weightKg?: number | null;
  restSec?: number | null;
  rpe?: number | null;
  tempo?: string;
  note?: string;
  /** superset key: items sharing a key are performed back to back */
  group?: string | null;
}

export interface WorkoutTemplate {
  id: ID;
  name: string;
  note?: string;
  tags: string[];
  minutes?: number | null;
  items: WorkoutItem[];
  demo?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PlanDay { id: ID; name: string; note?: string; items: WorkoutItem[]; }

export type GoalType = 'fat_loss' | 'muscle' | 'strength' | 'fitness' | 'performance' | 'health';
export type Level = 'beginner' | 'intermediate' | 'advanced';

export interface Program {
  id: ID;
  name: string;
  note?: string;
  goalType?: GoalType;
  level?: Level;
  weeks: number;
  days: PlanDay[];
  /** default weekdays the days fall on, 0 Sunday … 6 Saturday */
  weekdays: number[];
  demo?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A program as assigned to one client: a snapshot, so editing the library copy never rewrites history. */
export interface ClientPlan {
  programId?: ID | null;
  name: string;
  note?: string;
  startDate: ISODate;
  weeks: number;
  days: PlanDay[];
  weekdays: number[];
}

export interface LoggedSet {
  /** load in kg */
  w?: number | null;
  /** reps */
  r?: number | null;
  /** seconds */
  t?: number | null;
  /** kilometres */
  d?: number | null;
  rpe?: number | null;
  done: boolean;
  pr?: boolean;
}
export interface LoggedItem {
  id: ID;
  exerciseId: string;
  name: string;
  mode: ExMode;
  group?: string | null;
  note?: string;
  target?: { sets: number; reps: string; weightKg?: number | null; restSec?: number | null; rpe?: number | null } | null;
  sets: LoggedSet[];
}
export type PRKind = 'weight' | 'e1rm' | 'reps' | 'time';
export interface PR { exerciseId: string; name: string; kind: PRKind; value: number; reps?: number; }

export interface WorkoutLog {
  id: ID;
  clientId: ID;
  date: ISODate;
  name: string;
  startedAt?: string | null;
  minutes?: number | null;
  items: LoggedItem[];
  note?: string;
  /** session RPE, 1–10 */
  effort?: number | null;
  sessionId?: ID | null;
  planDayId?: ID | null;
  volumeKg: number;
  setsDone: number;
  prs: PR[];
  demo?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SessionDraft {
  clientId: ID;
  name: string;
  date: ISODate;
  startedAt: string;
  items: LoggedItem[];
  note?: string;
  sessionId?: ID | null;
  planDayId?: ID | null;
  updatedAt: string;
}

export interface ExerciseRecord {
  name: string;
  mode: ExMode;
  bestWeight?: { v: number; reps: number; date: ISODate } | null;
  bestE1rm?: { v: number; date: ISODate } | null;
  bestReps?: { v: number; date: ISODate } | null;
  bestTime?: { v: number; date: ISODate } | null;
  last?: { date: ISODate; sets: LoggedSet[] } | null;
  count: number;
}
export interface Records { byExercise: Record<string, ExerciseRecord>; updatedAt: string; }

// ---------- nutrition ----------
export interface NutritionTargets { kcal: number; protein: number; carbs: number; fat: number; waterMl: number; }
export type MealKey = 'breakfast' | 'lunch' | 'dinner' | 'snacks';
export interface FoodEntry {
  id: ID;
  meal: MealKey;
  name: string;
  qty: number;
  unit: string;
  grams?: number | null;
  kcal: number;
  p: number;
  c: number;
  f: number;
  foodId?: string | null;
}
export interface DiaryDay {
  entries: FoodEntry[];
  waterMl?: number;
  habits?: Record<ID, boolean>;
  note?: string;
}
export interface DiaryMonth { days: Record<string, DiaryDay>; }

export interface MealPlanItem { name: string; qty: number; unit: string; kcal: number; p: number; c: number; f: number; foodId?: string | null; }
export interface MealPlanMeal { name: string; items: MealPlanItem[]; }
export interface MealPlanDay { name: string; meals: MealPlanMeal[]; }
export interface MealPlan {
  id: ID;
  name: string;
  note?: string;
  days: MealPlanDay[];
  demo?: boolean;
  createdAt: string;
  updatedAt: string;
}

// ---------- body ----------
export type MeasureKey = 'chest' | 'waist' | 'hips' | 'shoulders' | 'armL' | 'armR' | 'thighL' | 'thighR' | 'calf' | 'neck';
export type Pose = 'front' | 'side' | 'back';
export interface BodyEntry {
  id: ID;
  date: ISODate;
  weightKg?: number | null;
  bodyFat?: number | null;
  measures?: Partial<Record<MeasureKey, number>>;
  photos?: { ref: string; pose: Pose }[];
  note?: string;
  demo?: boolean;
  createdAt: string;
}

// ---------- clients ----------
export type ClientStatus = 'active' | 'paused' | 'archived';
export interface Pack {
  id: ID;
  label: string;
  sessions: number;
  used: number;
  price: number;
  paid: boolean;
  purchasedAt: ISODate;
  note?: string;
}
export interface Habit { id: ID; name: string; }
export interface ClientIndex { w: MonthKey[]; d: MonthKey[]; b: string[]; }
export interface ClientStats {
  workouts: number;
  lastWorkout?: ISODate | null;
  lastCheckIn?: ISODate | null;
  weightKg?: number | null;
  startWeightKg?: number | null;
  bodyFat?: number | null;
}
export interface Client {
  id: ID;
  name: string;
  /** avatar tint, 1–6 */
  tint: number;
  photo?: string | null;
  email?: string;
  phone?: string;
  birthdate?: ISODate | '';
  sex?: 'f' | 'm' | '';
  heightCm?: number | null;
  status: ClientStatus;
  tags: string[];
  goalType: GoalType;
  goalText: string;
  targetWeightKg?: number | null;
  targetDate?: ISODate | '';
  level: Level;
  /** injuries, medical notes, movements to avoid */
  limitations: string;
  /** the coach's pinned note */
  about: string;
  startDate: ISODate;
  targets: NutritionTargets | null;
  packs: Pack[];
  habits: Habit[];
  /** summary of the assigned training plan (the plan itself lives in its own document) */
  planName?: string | null;
  planEnd?: ISODate | null;
  stats: ClientStats;
  /** which month / year documents exist for this client */
  idx: ClientIndex;
  demo?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type NoteKind = 'note' | 'session' | 'call' | 'injury' | 'ai';
export interface Note { id: ID; date: ISODate; kind: NoteKind; text: string; pinned?: boolean; createdAt: string; }

// ---------- calendar ----------
export type SessionStatus = 'scheduled' | 'completed' | 'cancelled' | 'no_show';
export interface Session {
  id: ID;
  clientId: ID;
  date: ISODate;
  /** HH:MM, 24 h */
  time: string;
  minutes: number;
  status: SessionStatus;
  title?: string;
  location?: string;
  planDayId?: ID | null;
  templateId?: ID | null;
  logId?: ID | null;
  /** the pack a credit was taken from */
  packId?: ID | null;
  charged?: boolean;
  note?: string;
  seriesId?: ID | null;
  demo?: boolean;
}

// ---------- assistant ----------
export interface ChatTurn { role: 'user' | 'assistant'; content: string; at: string; }
export interface Chat { id: ID; title: string; clientId?: ID | null; turns: ChatTurn[]; createdAt: string; updatedAt: string; }
export interface ChatMeta { id: ID; title: string; clientId?: ID | null; updatedAt: string; }

// ---------- activity feed ----------
export type ActivityKind = 'workout' | 'checkin' | 'pr' | 'client' | 'session' | 'plan' | 'pack';
export interface Activity { id: ID; at: string; kind: ActivityKind; clientId?: ID | null; text: string; }

// ---------- app state ----------
export interface ClientData {
  status: 'loading' | 'ready' | 'error';
  /** workout logs by month, mirroring the stored month documents */
  workouts: Record<MonthKey, Record<ID, WorkoutLog>>;
  body: Record<string, Record<ID, BodyEntry>>;
  notes: Record<ID, Note>;
  records: Records;
  draft: SessionDraft | null;
  /** diary months that have been loaded; a missing key means "not loaded yet" */
  diary: Record<MonthKey, DiaryMonth>;
  plan: ClientPlan | null;
  mealPlan: MealPlan | null;
  /** true once every workout month in the client's index has been read */
  allWorkouts: boolean;
}

export type Page = 'today' | 'clients' | 'client' | 'calendar' | 'library' | 'assistant' | 'prefs' | 'live';
export interface Route {
  page: Page;
  /** client id for the client and live pages */
  id?: string;
  /** sub-tab within a page */
  tab?: string;
}

export interface SyncState {
  /** documents with changes that have not reached storage yet */
  pending: number;
  /** a human sentence when saving is failing */
  error: string | null;
  /** true when storage stopped accepting changes for good (access lost, storage full) */
  fatal: boolean;
}

export interface State {
  boot: 'loading' | 'onboarding' | 'ready' | 'error';
  bootError: string | null;
  storage: 'cloud' | 'local';
  sync: SyncState;
  settings: Settings;
  clients: Record<ID, Client>;
  templates: Record<ID, WorkoutTemplate>;
  programs: Record<ID, Program>;
  mealPlans: Record<ID, MealPlan>;
  customExercises: Record<string, Exercise>;
  customFoods: Record<string, Food>;
  /** sessions by month, mirroring the stored month documents; a missing key means "not loaded yet" */
  calendar: Record<MonthKey, Record<ID, Session>>;
  clientData: Record<ID, ClientData>;
  activity: Activity[];
  chatIndex: Record<ID, ChatMeta>;
  /** chats that have been opened this visit */
  chats: Record<ID, Chat>;
  route: Route;
}
