/**
 * The workout builder: library workouts, programs, giving a program to a client, and editing the plan a client is on.
 *
 *   const t = await openWorkoutEditor({ template })      // resolves with the saved workout, or undefined
 *   const p = await openProgramEditor({ draft })         // a draft from the assistant, ready to edit
 *   if (await openAssignProgram(client, program)) …      // true once the plan is on the client
 *   openPlanEditor(client)
 *
 * Nothing is written until the coach saves. Drafted exercises the library does not know are parked and only added then.
 */

import '../styles/builder.css';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, CalendarCheck, ChevronRight, Copy, CopyPlus, MoreHorizontal, Pencil, Plus, Repeat, Sparkles, Trash2 } from 'lucide-preact';
import { spreadWeekdays, type DraftProgram, type DraftWorkout } from '../ai/shape';
import { GOALS, GOAL_LABEL, LEVELS, LEVEL_LABEL } from '../data/library';
import { STARTER_PROGRAM_COUNT, STARTER_WORKOUT_COUNT, addStarterPrograms, addStarterWorkouts } from '../data/starters';
import { planEndDate, planProgress } from '../lib/calc';
import { addDays, diffDays, fmtDate, fmtTime, monthKey, nowISO, today, weekday, type ISODate } from '../lib/dates';
import { firstName, matches, plural, sortBy, uid, uniq } from '../lib/util';
import { assignPlan, newSession, planFromProgram, saveCustomExercise, saveProgram, saveSession, saveTemplate, updatePlan } from '../store/actions';
import { nextSessionFor, sessionsOn } from '../store/selectors';
import { ensureCalendar, ensureClient, getState, useStore } from '../store/store';
import type { Client, ClientPlan, Exercise, GoalType, Level, PlanDay, Program, WorkoutItem, WorkoutTemplate } from '../store/types';
import { AiOnly } from '../ui/ai-ui';
import { Badge, Banner, Button, Card, Empty, Field, IconBtn, Loading, NumInput, SearchBox, Select, Stepper, Switch, TextArea, TextInput } from '../ui/kit';
import { Weights } from '../ui/motifs';
import { SheetFrame, confirm, menu, openSheet, toast } from '../ui/overlays';
import { openProgramDraft, openWorkoutDraft } from './builder-ai';
import { ItemsEditor, appendItems, cleanItems, copyItems, estimateMinutes, previewNames, stageItems, totalSets } from './builder-items';

export { openExerciseDetail, openExercisePicker } from './builder-exercises';
export { ItemsEditor } from './builder-items';

// ------------------------------------------------------------------ shared helpers

/** 2023-01-01 was a Sunday: weekday names come from the same formatter as every other date in the app. */
const A_SUNDAY = '2023-01-01';
const MAX_DAYS = 7;
const dayShort = (d: number): string => fmtDate(addDays(A_SUNDAY, d), 'dowShort');
const dayLong = (d: number): string => fmtDate(addDays(A_SUNDAY, d), 'dow');
const weekOrder = (weekStart: number): number[] => Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
/** Weekdays in the order the coach's week runs, without repeats. */
const inWeekOrder = (days: number[], weekStart: number): number[] => weekOrder(weekStart).filter(d => days.includes(d));
const listOf = (xs: string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const tidy = (s: string): string => s.trim().replace(/\s+/g, ' ');
const sameSet = (a: number[], b: number[]): boolean => a.length === b.length && a.every(x => b.includes(x));

/** "6 exercises · 18 sets · about 45 min" */
export function workoutMeta(items: WorkoutItem[], defaultRest: number, planned?: number | null): string {
  if (!items.length) return 'No exercises yet';
  return `${plural(items.length, 'exercise')} · ${plural(totalSets(items), 'set')} · ${planned ? `${planned} min` : `about ${estimateMinutes(items, defaultRest)} min`}`;
}

/** How many sessions a week a program asks for. */
export const daysPerWeek = (p: Pick<Program, 'days' | 'weekdays'>): number => p.weekdays.length || p.days.length;

/** "8 weeks · 3 days a week" */
export function programMeta(p: Pick<Program, 'days' | 'weekdays' | 'weeks'>): string {
  const n = daysPerWeek(p);
  return `${plural(p.weeks, 'week')} · ${n ? `${plural(n, 'day')} a week` : 'no days yet'}`;
}

/** Add the drafted exercises the library did not know, but only the ones still in use. */
function keepStaged(staged: Map<string, Exercise>, items: WorkoutItem[]): void {
  if (!staged.size) return;
  const used = new Set(items.map(i => i.exerciseId));
  const have = getState().customExercises;
  for (const ex of staged.values()) if (used.has(ex.id) && !have[ex.id]) saveCustomExercise(ex);
}

/** True once what is on screen differs from what the sheet opened with. A draft counts as unsaved from the start. */
function useDirty(value: unknown, fresh = false): boolean {
  const snap = JSON.stringify(value);
  const first = useRef<string | null>(null);
  if (first.current == null) first.current = fresh ? '' : snap;
  return snap !== first.current;
}

async function okToLeave(dirty: boolean, body: string): Promise<boolean> {
  return !dirty || confirm({ title: 'Discard your changes?', body, confirm: 'Discard', cancel: 'Keep editing', danger: true });
}

function FootSum({ top, sub }: { top: string; sub: string }) {
  return (
    <div class="wb-foot__sum">
      <span class="strong num">{top}</span>
      <span class="faint num">{sub}</span>
    </div>
  );
}

function ItemsSum({ items }: { items: WorkoutItem[] }) {
  const rest = useStore(s => s.settings.restSeconds);
  if (!items.length) return <FootSum top="No exercises yet" sub="Add some to see the length" />;
  return <FootSum top={`${plural(items.length, 'exercise')} · ${plural(totalSets(items), 'set')}`} sub={`About ${estimateMinutes(items, rest)} min`} />;
}

/** The week as seven toggles, starting on the day the coach's week starts. */
function WeekdayPicker({ value, onChange, label }: { value: number[]; onChange: (v: number[]) => void; label: string }) {
  const weekStart = useStore(s => s.settings.weekStart);
  const order = weekOrder(weekStart);
  return (
    <div class="wb-week" role="group" aria-label={label}>
      {order.map(d => {
        const on = value.includes(d);
        return (
          <button key={d} type="button" class="wb-wd" aria-pressed={on ? 'true' : 'false'} title={dayLong(d)}
            onClick={() => onChange(order.filter(x => (x === d ? !on : value.includes(x))))}>
            {dayShort(d)}
          </button>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ choose a library workout

function WorkoutPicker({ title, close }: { title: string; close: (t?: WorkoutTemplate) => void }) {
  const templates = useStore(s => s.templates);
  const rest = useStore(s => s.settings.restSeconds);
  const [q, setQ] = useState('');
  const all = useMemo(() => sortBy(Object.values(templates), t => t.name.toLowerCase()), [templates]);
  const list = all.filter(t => matches(`${t.name} ${t.tags.join(' ')}`, q));
  const starters = () => { const n = addStarterWorkouts(); if (n) toast(`${plural(n, 'starter workout')} added`); };
  return (
    <SheetFrame title={title} eyebrow="Your library" onClose={() => close()}>
      {all.length === 0 ? (
        <div class="wb-none">
          <p class="muted">There are no workouts in your library yet.</p>
          <Button onClick={starters}><Plus size={16} />Add {STARTER_WORKOUT_COUNT} starter workouts</Button>
        </div>
      ) : (
        <div class="stack stack-12">
          {all.length > 6 ? <SearchBox value={q} onInput={setQ} placeholder="Search workouts" autoFocus /> : null}
          {list.length ? (
            <div class="list">
              {list.map(t => (
                <button key={t.id} type="button" class="row row--click" onClick={() => close(t)}>
                  <span class="row__body"><span class="row__title">{t.name}</span><span class="row__sub num">{workoutMeta(t.items, rest, t.minutes)}</span></span>
                  <ChevronRight size={18} class="faint" />
                </button>
              ))}
            </div>
          ) : <p class="muted wb-nomatch">No workout matches “{q}”.</p>}
        </div>
      )}
    </SheetFrame>
  );
}

function pickWorkout(title = 'Copy from a workout'): Promise<WorkoutTemplate | undefined> {
  return openSheet<WorkoutTemplate>(ctl => <WorkoutPicker title={title} close={t => ctl.close(t)} />);
}

/** Bring a library workout's exercises into a list, asking first when there is something to replace. */
function copyInto(current: WorkoutItem[], apply: (items: WorkoutItem[], from: WorkoutTemplate) => void): void {
  void pickWorkout().then(t => {
    if (!t) return;
    if (!current.length) { apply(copyItems(t.items), t); return; }
    menu({
      title: `Copy “${t.name}”`,
      items: [
        { label: 'Replace these exercises', icon: <Repeat size={18} />, run: () => apply(copyItems(t.items), t) },
        { label: 'Add to the end', icon: <Plus size={18} />, run: () => apply(appendItems(current, copyItems(t.items)), t) },
      ],
    });
  });
}

// ------------------------------------------------------------------ a library workout

interface WorkoutOpts { template?: WorkoutTemplate; draft?: DraftWorkout; clientId?: string; }

function parseTags(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(',')) {
    const t = tidy(raw).slice(0, 24);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out.slice(0, 6);
}

function WorkoutEditor({ template, draft, clientId, close }: WorkoutOpts & { close: (t?: WorkoutTemplate) => void }) {
  const staged = useRef(new Map<string, Exercise>()).current;
  const rest = useStore(s => s.settings.restSeconds);
  const [name, setName] = useState(draft?.name || template?.name || '');
  const [note, setNote] = useState(draft?.note || template?.note || '');
  const [tags, setTags] = useState((template?.tags ?? []).join(', '));
  const [minutes, setMinutes] = useState<number | null>(draft?.minutes ?? template?.minutes ?? null);
  const [items, setItems] = useState<WorkoutItem[]>(() => (draft ? stageItems(draft.items, staged) : template?.items ?? []));
  const [error, setError] = useState<string | null>(null);
  const dirty = useDirty([name, note, tags, minutes, items], !!draft);
  const est = estimateMinutes(items, rest);

  const leave = async () => {
    if (await okToLeave(dirty, template ? 'The workout stays as it was last saved.' : 'This workout has not been saved yet.')) close();
  };

  const askAssistant = async () => {
    const r = await openWorkoutDraft({ clientId, hasItems: items.length > 0 });
    if (!r) return;
    const made = stageItems(r.draft.items, staged);
    setItems(r.use === 'append' ? appendItems(items, made) : made);
    if (!name.trim()) setName(r.draft.name);
    if (!note.trim() && r.draft.note) setNote(r.draft.note);
    if (minutes == null && r.use === 'replace' && r.draft.minutes) setMinutes(r.draft.minutes);
  };

  const save = () => {
    const clean = tidy(name);
    if (!clean) { setError('Give the workout a name'); return; }
    if (!items.length) { toast('Add at least one exercise before saving', { tone: 'bad' }); return; }
    const list = cleanItems(items);
    keepStaged(staged, list);
    const now = nowISO();
    const saved: WorkoutTemplate = {
      ...(template ?? {}), id: template?.id ?? uid(), name: clean, note: note.trim(), tags: parseTags(tags),
      minutes: minutes != null && minutes > 0 ? Math.round(minutes) : null, items: list, createdAt: template?.createdAt ?? now, updatedAt: now,
    };
    saveTemplate(saved);
    toast(template ? 'Workout saved' : 'Workout added to your library');
    close(saved);
  };

  return (
    <SheetFrame title={template ? 'Edit workout' : 'New workout'} eyebrow="Library" onClose={() => void leave()} bodyClass="wb-ed"
      foot={(
        <div class="wb-foot">
          <ItemsSum items={items} />
          <Button variant="primary" onClick={save}>{template ? 'Save changes' : 'Save workout'}</Button>
        </div>
      )}>
      <Field label="Name" error={error}>
        <TextInput value={name} onInput={v => { setName(v); setError(null); }} placeholder="e.g. Lower body · Strength" maxLength={80} autoComplete="off" enterKeyHint="done" />
      </Field>

      <div class="wb-sec">
        <div class="wb-sec__head">
          <span class="eyebrow">Exercises</span>
          <AiOnly><Button variant="soft" onClick={() => void askAssistant()}><Sparkles size={16} />Draft with assistant</Button></AiOnly>
        </div>
        <ItemsEditor items={items} onChange={setItems} clientId={clientId} />
      </div>

      <div class="wb-sec">
        <span class="eyebrow">Details</span>
        <div class="form-grid">
          <Field label="Planned length" hint={items.length ? `Empty uses the estimate, ${est} min` : 'Optional'}>
            <NumInput value={minutes} onChange={setMinutes} suffix="min" min={0} max={300} dp={0} placeholder={items.length ? String(est) : ''} />
          </Field>
          <Field label="Tags" hint="Separate with commas">
            <TextInput value={tags} onInput={setTags} placeholder="Lower, Strength" maxLength={120} autoComplete="off" />
          </Field>
          <Field label="Note" class="span-2">
            <TextArea value={note} onInput={setNote} rows={2} placeholder="What the session is for, how to warm up, what to watch" maxLength={600} />
          </Field>
        </div>
      </div>
    </SheetFrame>
  );
}

/** Create a library workout, edit one, or start from a draft. Resolves with the saved workout. */
export function openWorkoutEditor(opts: { template?: WorkoutTemplate; draft?: DraftWorkout; clientId?: string } = {}): Promise<WorkoutTemplate | undefined> {
  return openSheet<WorkoutTemplate>(ctl => <WorkoutEditor template={opts.template} draft={opts.draft} clientId={opts.clientId} close={t => ctl.close(t)} />, { tall: true, wide: true, sticky: true });
}

// ------------------------------------------------------------------ one day of a program or plan

interface DayOpts { day: PlanDay; title: string; eyebrow: string; staged: Map<string, Exercise>; clientId?: string; fresh?: boolean; }

function DayEditor({ day, title, eyebrow, staged, clientId, fresh, close }: DayOpts & { close: (d?: PlanDay) => void }) {
  const [name, setName] = useState(day.name);
  const [note, setNote] = useState(day.note ?? '');
  const [items, setItems] = useState<WorkoutItem[]>(day.items);
  const dirty = useDirty([name, note, items]);

  const leave = async () => {
    if (await okToLeave(dirty, fresh ? 'This day has not been added yet.' : 'The day stays as it was.')) close();
  };
  const done = () => close({ ...day, name: tidy(name) || title, note: note.trim(), items: cleanItems(items) });
  const fromWorkout = () => copyInto(items, (next, t) => { setItems(next); if (!name.trim()) setName(t.name); });
  const askAssistant = async () => {
    const r = await openWorkoutDraft({ clientId, hasItems: items.length > 0 });
    if (!r) return;
    const made = stageItems(r.draft.items, staged);
    setItems(r.use === 'append' ? appendItems(items, made) : made);
    if (!name.trim()) setName(r.draft.name);
  };

  return (
    <SheetFrame title={title} eyebrow={eyebrow} onClose={() => void leave()} bodyClass="wb-ed"
      foot={(
        <div class="wb-foot">
          <ItemsSum items={items} />
          <Button variant="primary" onClick={done}>{fresh ? 'Add day' : 'Done'}</Button>
        </div>
      )}>
      <Field label="Day name">
        <TextInput value={name} onInput={setName} placeholder="e.g. Lower body" maxLength={60} autoComplete="off" enterKeyHint="done" />
      </Field>
      <div class="wb-sec">
        <span class="eyebrow">Exercises</span>
        <div class="wb-tools">
          <Button variant="soft" onClick={fromWorkout}><CopyPlus size={16} />Copy from a library workout</Button>
          <AiOnly><Button variant="soft" onClick={() => void askAssistant()}><Sparkles size={16} />Draft with assistant</Button></AiOnly>
        </div>
        <ItemsEditor items={items} onChange={setItems} clientId={clientId} />
      </div>
      <Field label="Note for this day">
        <TextArea value={note} onInput={setNote} rows={2} placeholder="The aim of the day, the warm-up, what to progress" maxLength={400} />
      </Field>
    </SheetFrame>
  );
}

function openDayEditor(opts: DayOpts): Promise<PlanDay | undefined> {
  return openSheet<PlanDay>(ctl => <DayEditor {...opts} close={d => ctl.close(d)} />, { tall: true, wide: true, sticky: true });
}

/** While the training days and the days still match one to one, keep them that way when a day is added. */
function growWeek(weekdays: number[], count: number, weekStart: number): number[] {
  if (weekdays.length !== count || count >= MAX_DAYS) return weekdays;
  if (count === 0 || sameSet(weekdays, spreadWeekdays(count))) return inWeekOrder(spreadWeekdays(count + 1), weekStart);
  const order = weekOrder(weekStart);
  const last = order.indexOf(inWeekOrder(weekdays, weekStart)[count - 1]);
  for (let i = 1; i <= 7; i++) {
    const d = order[(last + i) % 7];
    if (!weekdays.includes(d)) return inWeekOrder([...weekdays, d], weekStart);
  }
  return weekdays;
}

function shrinkWeek(weekdays: number[], count: number, at: number, weekStart: number): number[] {
  if (weekdays.length !== count) return weekdays;
  return inWeekOrder(weekdays, weekStart).filter((_, i) => i !== at);
}

interface DaysProps {
  days: PlanDay[]; weekdays: number[]; staged: Map<string, Exercise>;
  /** the program or plan these days belong to, for the day editor's heading */
  owner: string; clientId?: string;
  onChange: (days: PlanDay[], weekdays: number[]) => void;
}

/** The days of a program or a plan: open one to edit its exercises, add, copy, reorder, remove. */
function DaysEditor({ days, weekdays, staged, owner, clientId, onChange }: DaysProps) {
  const weekStart = useStore(s => s.settings.weekStart);
  const rest = useStore(s => s.settings.restSeconds);
  const ordered = inWeekOrder(weekdays, weekStart);
  const paired = ordered.length === days.length;
  const label = (i: number) => days[i].name || `Day ${i + 1}`;

  const edit = async (i: number) => {
    const d = await openDayEditor({ day: days[i], title: `Day ${i + 1}`, eyebrow: owner, staged, clientId });
    if (d) onChange(days.map((x, k) => (k === i ? d : x)), weekdays);
  };
  const add = async () => {
    const d = await openDayEditor({ day: { id: uid(8), name: '', note: '', items: [] }, title: `Day ${days.length + 1}`, eyebrow: owner, staged, clientId, fresh: true });
    if (d) onChange([...days, d], growWeek(weekdays, days.length, weekStart));
  };
  const addFromWorkout = async () => {
    const t = await pickWorkout('Add a day from a workout');
    if (t) onChange([...days, { id: uid(8), name: t.name, note: t.note ?? '', items: copyItems(t.items) }], growWeek(weekdays, days.length, weekStart));
  };
  const duplicate = (i: number) => {
    const next = [...days];
    next.splice(i + 1, 0, { ...days[i], id: uid(8), name: `${label(i)} copy`, items: copyItems(days[i].items) });
    onChange(next, growWeek(weekdays, days.length, weekStart));
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= days.length) return;
    const next = [...days];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next, weekdays);
  };
  const remove = async (i: number) => {
    if (days[i].items.length && !(await confirm({ title: `Remove ${label(i)}?`, body: 'Its exercises are removed with it.', confirm: 'Remove', danger: true }))) return;
    onChange(days.filter((_, k) => k !== i), shrinkWeek(weekdays, days.length, i, weekStart));
  };
  const copyFrom = (i: number) => copyInto(days[i].items, (items, t) => onChange(days.map((x, k) => (k === i ? { ...x, items, name: x.name || t.name } : x)), weekdays));
  const more = (i: number) => menu({
    title: label(i),
    items: [
      { label: 'Edit exercises', icon: <Pencil size={18} />, run: () => void edit(i) },
      i > 0 && { label: 'Move up', icon: <ArrowUp size={18} />, run: () => move(i, -1) },
      i < days.length - 1 && { label: 'Move down', icon: <ArrowDown size={18} />, run: () => move(i, 1) },
      days.length < MAX_DAYS && { label: 'Duplicate', icon: <Copy size={18} />, run: () => duplicate(i) },
      { label: 'Copy from a library workout', icon: <CopyPlus size={18} />, run: () => copyFrom(i) },
      { label: 'Remove day', icon: <Trash2 size={18} />, danger: true, run: () => void remove(i) },
    ],
  });

  return (
    <div class="wb-sec">
      {days.length ? (
        <div class="wb-days">
          {days.map((d, i) => (
            <div key={d.id} class="wb-day">
              <button type="button" class="wb-day__main" onClick={() => void edit(i)}>
                <span class="wb-day__no" aria-hidden="true">{i + 1}</span>
                <span class="row__body">
                  <span class="rowx rowx-8">
                    <span class="row__title">{label(i)}</span>
                    {paired ? <Badge tone="line">{dayShort(ordered[i])}</Badge> : null}
                  </span>
                  <span class="row__sub num">
                    {d.items.length ? `${plural(d.items.length, 'exercise')} · ${plural(totalSets(d.items), 'set')} · ${estimateMinutes(d.items, rest)} min` : 'No exercises yet'}
                  </span>
                  {d.items.length ? <span class="t-micro faint truncate">{previewNames(d.items, 3)}</span> : null}
                </span>
              </button>
              <IconBtn label={`Options for ${label(i)}`} onClick={() => more(i)}><MoreHorizontal size={20} /></IconBtn>
            </div>
          ))}
        </div>
      ) : (
        <div class="wb-empty">
          <span class="muted">No days yet.</span>
          <span class="t-small faint">Add the sessions that make up one week. They repeat for the length you set.</span>
        </div>
      )}
      {days.length < MAX_DAYS ? (
        <div class="wb-dayadd">
          <Button variant="soft" onClick={() => void add()}><Plus size={18} />Add a day</Button>
          <Button variant="soft" onClick={() => void addFromWorkout()}><CopyPlus size={18} />Copy from a workout</Button>
        </div>
      ) : <span class="t-small faint">A week holds seven days at most.</span>}
    </div>
  );
}

/** One line under the weekday toggles saying how the days meet the week. */
function weekHint(dayCount: number, weekdays: number[], weekStart: number, empty: string): string {
  const n = weekdays.length;
  if (!n) return empty;
  const names = listOf(inWeekOrder(weekdays, weekStart).map(dayLong));
  if (!dayCount || n === dayCount) return `${plural(n, 'session')} a week: ${names}.`;
  return n > dayCount
    ? `${plural(n, 'session')} a week with ${plural(dayCount, 'day')}, so the days repeat in order.`
    : `${plural(n, 'session')} a week with ${plural(dayCount, 'day')}, so the days carry on into the next week.`;
}

// ------------------------------------------------------------------ a library program

interface ProgramForm { name: string; note: string; goal: GoalType | ''; level: Level | ''; weeks: number; weekdays: number[]; days: PlanDay[]; }

function fromDraft(base: ProgramForm, d: DraftProgram, staged: Map<string, Exercise>): ProgramForm {
  return {
    name: base.name.trim() ? base.name : d.name, note: base.note.trim() ? base.note : d.note,
    goal: d.goalType ?? base.goal, level: d.level ?? base.level, weeks: d.weeks, weekdays: [...d.weekdays],
    days: d.days.slice(0, MAX_DAYS).map(day => ({ id: uid(8), name: day.name, note: day.note, items: stageItems(day.items, staged) })),
  };
}

function ProgramEditor({ program, draft, close }: { program?: Program; draft?: DraftProgram; close: (p?: Program) => void }) {
  const staged = useRef(new Map<string, Exercise>()).current;
  const weekStart = useStore(s => s.settings.weekStart);
  const [f, setF] = useState<ProgramForm>(() => {
    const base: ProgramForm = program
      ? { name: program.name, note: program.note ?? '', goal: program.goalType ?? '', level: program.level ?? '', weeks: program.weeks, weekdays: [...program.weekdays], days: program.days }
      : { name: '', note: '', goal: '', level: '', weeks: 8, weekdays: [], days: [] };
    return draft ? fromDraft(base, draft, staged) : base;
  });
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<ProgramForm>) => setF(p => ({ ...p, ...patch }));
  const dirty = useDirty(f, !!draft);
  const exercises = f.days.reduce((n, d) => n + d.items.length, 0);

  const leave = async () => {
    if (await okToLeave(dirty, program ? 'The program stays as it was last saved.' : 'This program has not been saved yet.')) close();
  };

  const askAssistant = async () => {
    const d = await openProgramDraft({ goal: f.goal || undefined, level: f.level || undefined });
    if (!d) return;
    if (f.days.length && !(await confirm({ title: 'Replace the days in this program?', body: `The draft takes the place of the ${plural(f.days.length, 'day')} here.`, confirm: 'Replace' }))) return;
    setF(p => fromDraft(p, d, staged));
  };

  const save = () => {
    const clean = tidy(f.name);
    if (!clean) { setError('Give the program a name'); return; }
    if (!f.days.length) { toast('Add at least one day before saving', { tone: 'bad' }); return; }
    const days: PlanDay[] = f.days.map((d, i) => ({ id: d.id, name: tidy(d.name) || `Day ${i + 1}`, note: (d.note ?? '').trim(), items: cleanItems(d.items) }));
    keepStaged(staged, days.flatMap(d => d.items));
    const now = nowISO();
    const saved: Program = {
      ...(program ?? {}), id: program?.id ?? uid(), name: clean, note: f.note.trim(), weeks: f.weeks, days,
      weekdays: inWeekOrder(f.weekdays, weekStart), createdAt: program?.createdAt ?? now, updatedAt: now,
    };
    if (f.goal) saved.goalType = f.goal; else delete saved.goalType;
    if (f.level) saved.level = f.level; else delete saved.level;
    saveProgram(saved);
    toast(program ? 'Program saved' : 'Program added to your library');
    close(saved);
  };

  return (
    <SheetFrame title={program ? 'Edit program' : 'New program'} eyebrow="Library" onClose={() => void leave()} bodyClass="wb-ed"
      foot={(
        <div class="wb-foot">
          <FootSum top={`${plural(f.days.length, 'day')} · ${plural(f.weeks, 'week')}`} sub={exercises ? `${plural(exercises, 'exercise')} in all` : 'No exercises yet'} />
          <Button variant="primary" onClick={save}>{program ? 'Save changes' : 'Save program'}</Button>
        </div>
      )}>
      <Field label="Name" error={error}>
        <TextInput value={f.name} onInput={v => { set({ name: v }); setError(null); }} placeholder="e.g. Strength foundations" maxLength={80} autoComplete="off" enterKeyHint="done" />
      </Field>
      <div class="wb-trio">
        <Field label="Goal">
          <Select value={f.goal} onChange={v => set({ goal: v })} options={[['', 'Any goal'], ...GOALS.map(g => [g, GOAL_LABEL[g]] as const)]} />
        </Field>
        <Field label="Level">
          <Select value={f.level} onChange={v => set({ level: v })} options={[['', 'Any level'], ...LEVELS.map(l => [l, LEVEL_LABEL[l]] as const)]} />
        </Field>
        <div class="field wb-step">
          <span class="field__label">Length</span>
          <Stepper label="weeks" value={f.weeks} min={1} max={52} onChange={v => set({ weeks: v })} format={v => plural(v, 'week')} />
        </div>
      </div>
      <div class="field">
        <span class="field__label">Usual training days</span>
        <WeekdayPicker value={f.weekdays} onChange={v => set({ weekdays: v })} label="Usual training days" />
        <span class="field__hint">{weekHint(f.days.length, f.weekdays, weekStart, 'Optional. You choose the days again when you give the program to a client.')}</span>
      </div>

      <div class="wb-sec">
        <div class="wb-sec__head">
          <span class="eyebrow">{f.days.length ? `Days · ${f.days.length}` : 'Days'}</span>
          <AiOnly><Button variant="soft" onClick={() => void askAssistant()}><Sparkles size={16} />Draft with assistant</Button></AiOnly>
        </div>
        <DaysEditor days={f.days} weekdays={f.weekdays} staged={staged} owner={tidy(f.name) || 'New program'} onChange={(days, weekdays) => set({ days, weekdays })} />
      </div>

      <Field label="Note">
        <TextArea value={f.note} onInput={v => set({ note: v })} rows={2} placeholder="Who it is for, how to progress it, when to deload" maxLength={800} />
      </Field>
    </SheetFrame>
  );
}

/** Create a library program, edit one, or start from a draft. Resolves with the saved program. */
export function openProgramEditor(opts: { program?: Program; draft?: DraftProgram } = {}): Promise<Program | undefined> {
  return openSheet<Program>(ctl => <ProgramEditor program={opts.program} draft={opts.draft} close={p => ctl.close(p)} />, { tall: true, wide: true, sticky: true });
}

// ------------------------------------------------------------------ give a program to a client

interface PlanSlot { date: ISODate; weekday: number; day: PlanDay; }

/** Every training date of a plan with the day trained on it: the days run in order from the start date and repeat. */
function planSlots(start: ISODate, weeks: number, weekdays: number[], days: PlanDay[]): PlanSlot[] {
  const out: PlanSlot[] = [];
  if (!days.length || !weekdays.length) return out;
  for (let i = 0; i < weeks * 7; i++) {
    const date = addDays(start, i);
    const wd = weekday(date);
    if (weekdays.includes(wd)) out.push({ date, weekday: wd, day: days[out.length % days.length] });
  }
  return out;
}

const usualDays = (p: Program): number[] => (p.weekdays.length ? [...p.weekdays] : p.days.length ? spreadWeekdays(Math.min(MAX_DAYS, p.days.length)) : []);

function AssignProgram({ client, program: given, close }: { client: Client; program?: Program; close: (ok?: boolean) => void }) {
  const programs = useStore(s => s.programs);
  const weekStart = useStore(s => s.settings.weekStart);
  const live = useStore(s => s.clients[client.id]) ?? client;
  const who = firstName(client.name);
  const [program, setProgram] = useState<Program | undefined>(given);
  const [q, setQ] = useState('');
  const [start, setStart] = useState<ISODate>(today());
  const [weeks, setWeeks] = useState(given?.weeks ?? 8);
  const [weekdays, setWeekdays] = useState<number[]>(() => (given ? usualDays(given) : []));
  const [book, setBook] = useState(false);
  const [time, setTime] = useState(() => nextSessionFor(getState().calendar, client.id)?.time ?? '09:00');
  const [busy, setBusy] = useState(false);

  const choose = (p: Program) => { setProgram(p); setWeeks(p.weeks); setWeekdays(usualDays(p)); };

  if (!program) {
    const all = sortBy(Object.values(programs), p => p.name.toLowerCase());
    const list = all.filter(p => matches(`${p.name} ${p.goalType ? GOAL_LABEL[p.goalType] : ''}`, q));
    const build = async () => { const p = await openProgramEditor(); if (p) choose(p); };
    const starters = () => { const n = addStarterPrograms(); if (n) toast(`${plural(n, 'starter program')} added`); };
    return (
      <SheetFrame title="Choose a program" eyebrow={`A plan for ${who}`} onClose={() => close()}>
        {all.length === 0 ? (
          <Empty art={<Weights />} title="No programs yet"
            action={(
              <div class="wb-acts">
                <Button variant="primary" onClick={() => void build()}><Plus size={16} />Build a program</Button>
                <Button onClick={starters}>Add {STARTER_PROGRAM_COUNT} starter programs</Button>
              </div>
            )}>
            A program is a week of training days that repeats for a number of weeks. Build one, then give it to {who}.
          </Empty>
        ) : (
          <div class="stack stack-12">
            {all.length > 6 ? <SearchBox value={q} onInput={setQ} placeholder="Search programs" autoFocus /> : null}
            {list.length ? (
              <div class="list">
                {list.map(p => (
                  <button key={p.id} type="button" class="row row--click" onClick={() => choose(p)}>
                    <span class="row__body">
                      <span class="row__title">{p.name}</span>
                      <span class="row__sub num">{programMeta(p)}{p.goalType ? ` · ${GOAL_LABEL[p.goalType]}` : ''}</span>
                    </span>
                    <ChevronRight size={18} class="faint" />
                  </button>
                ))}
              </div>
            ) : <p class="muted wb-nomatch">No program matches “{q}”.</p>}
            <button type="button" class="wb-create" onClick={() => void build()}>
              <span class="row__icon"><Plus size={18} /></span>
              <span class="row__body"><span class="row__title">Build a new program</span><span class="row__sub">Start from an empty week</span></span>
            </button>
          </div>
        )}
      </SheetFrame>
    );
  }

  const chosen = program;
  const firstWeek = planSlots(start, 1, weekdays, chosen.days);
  const ahead = planSlots(start, weeks, weekdays, chosen.days).filter(x => x.date >= today());
  const running = !!live.planName && !!live.planEnd && live.planEnd >= today();
  const names = listOf(inWeekOrder(weekdays, weekStart).map(dayShort));
  const timeOk = /^\d{2}:\d{2}$/.test(time);

  const assign = async () => {
    if (busy) return;
    if (!weekdays.length) { toast('Choose at least one training day', { tone: 'bad' }); return; }
    if (book && !timeOk) { toast('Choose a time for the sessions', { tone: 'bad' }); return; }
    if (running && !(await confirm({
      title: `Replace ${who}'s current plan?`,
      body: `${live.planName} runs until ${fmtDate(live.planEnd)}. Workouts already logged stay in ${who}'s history.`,
      confirm: 'Replace plan',
    }))) return;
    setBusy(true);
    const plan: ClientPlan = { ...planFromProgram(chosen, start), weeks, weekdays: inWeekOrder(weekdays, weekStart) };
    assignPlan(client.id, plan);
    let booked = 0, moved = 0;
    if (book) {
      const slots = planSlots(plan.startDate, plan.weeks, plan.weekdays, plan.days).filter(x => x.date >= today());
      try {
        await Promise.all(uniq(slots.map(x => monthKey(x.date))).map(m => ensureCalendar(m)));
        const series = new Map<number, string>();
        for (const x of slots) {
          // A day this client is already booked keeps that booking and its time, so assigning twice never doubles the calendar.
          // If the booking belonged to the plan being replaced (or had no name), it is pointed at the new plan's day.
          const had = sessionsOn(getState().calendar, x.date).find(s => s.clientId === client.id && s.status === 'scheduled');
          if (had) {
            if (had.planDayId !== x.day.id && (had.planDayId || !had.title)) { saveSession({ ...had, planDayId: x.day.id, title: x.day.name }); moved++; }
            continue;
          }
          if (!series.has(x.weekday)) series.set(x.weekday, uid());
          saveSession(newSession({ clientId: client.id, date: x.date, time, title: x.day.name, planDayId: x.day.id, seriesId: series.get(x.weekday) }));
          booked++;
        }
      } catch {
        toast('The calendar could not be opened, so no sessions were booked', { tone: 'bad' });
      }
    }
    const did = [booked ? `${plural(booked, 'session')} booked` : '', moved ? `${plural(moved, 'booking')} updated` : ''].filter(Boolean).join(', ');
    toast(`${plan.name} assigned to ${who}${did ? ` · ${did}` : ''}`, { action: { label: 'Edit plan', run: () => openPlanEditor(client) } });
    close(true);
  };

  return (
    <SheetFrame title={`A plan for ${who}`} eyebrow="Assign a program" onClose={() => close()} bodyClass="wb-form"
      foot={<Button variant="primary" block busy={busy} disabled={!chosen.days.length} onClick={() => void assign()}><CalendarCheck size={17} />Assign plan</Button>}>
      <Card inverse class="wb-chosen">
        <div class="stack stack-4 grow">
          <span class="eyebrow">Program</span>
          <h3 class="display t-h3">{chosen.name}</h3>
          <span class="t-small muted num">{programMeta(chosen)}</span>
        </div>
        {given ? null : <Button variant="inverse-line" onClick={() => setProgram(undefined)}>Change</Button>}
      </Card>
      {chosen.days.length ? null : <Banner tone="warn">This program has no days yet. Add them in the library first.</Banner>}
      {running ? <Banner>{who} is on {live.planName} until {fmtDate(live.planEnd)}. Assigning this one replaces it.</Banner> : null}

      <div class="form-grid">
        <Field label="Starts on">
          <TextInput type="date" value={start} onInput={v => setStart(v || today())} />
        </Field>
        <div class="field wb-step">
          <span class="field__label">Length</span>
          <Stepper label="weeks" value={weeks} min={1} max={52} onChange={setWeeks} format={v => plural(v, 'week')} />
        </div>
      </div>

      <div class="field">
        <span class="field__label">Training days</span>
        <WeekdayPicker value={weekdays} onChange={setWeekdays} label="Training days" />
        <span class="field__hint">{weekHint(chosen.days.length, weekdays, weekStart, 'Tap the days of the week this plan is trained on.')}</span>
      </div>

      {firstWeek.length ? (
        <div class="field">
          <span class="field__label">The first week</span>
          <div class="wb-preview proposal__rows">
            {firstWeek.map(x => (
              <div key={x.date}>
                <span class="muted nowrap">{fmtDate(x.date, 'weekday')}</span>
                <span class="strong truncate">{x.day.name}</span>
              </div>
            ))}
          </div>
          <span class="field__hint">The last day of the plan is {fmtDate(planEndDate({ startDate: start, weeks }), 'weekday')}.</span>
        </div>
      ) : null}

      <div class="wb-opt">
        <div class="wb-opt__text">
          <span class="strong">Add the sessions to the calendar</span>
          <span class="t-small muted">
            {book
              ? ahead.length ? `${plural(ahead.length, 'session')} from ${ahead[0].date === today() ? 'today' : fmtDate(ahead[0].date)}, ${names}${timeOk ? ` at ${fmtTime(time)}` : ''}. Days ${who} is already booked keep their booking and time.` : 'Nothing to book: every training day of this plan is in the past.'
              : 'One booking for each training day of the plan.'}
          </span>
        </div>
        <Switch label="Add the sessions to the calendar" checked={book} onChange={setBook} />
      </div>
      {book ? (
        <Field label="Session time">
          <TextInput type="time" value={time} onInput={setTime} />
        </Field>
      ) : null}
    </SheetFrame>
  );
}

/** Give a client a program as their plan. Pass the program to skip choosing one. Resolves true once it is assigned. */
export function openAssignProgram(client: Client, program?: Program): Promise<boolean | undefined> {
  return openSheet<boolean>(ctl => <AssignProgram client={client} program={program} close={ok => ctl.close(ok)} />, { sticky: true });
}

// ------------------------------------------------------------------ the plan a client is on

function PlanForm({ client, plan, close }: { client: Client; plan: ClientPlan; close: () => void }) {
  const staged = useRef(new Map<string, Exercise>()).current;
  const weekStart = useStore(s => s.settings.weekStart);
  const who = firstName(client.name);
  const [name, setName] = useState(plan.name);
  const [note, setNote] = useState(plan.note ?? '');
  const [weeks, setWeeks] = useState(Math.max(1, plan.weeks));
  const [weekdays, setWeekdays] = useState<number[]>(plan.weekdays);
  const [days, setDays] = useState<PlanDay[]>(plan.days);
  const [error, setError] = useState<string | null>(null);
  const dirty = useDirty([name, note, weeks, weekdays, days]);
  const stored = planProgress(plan);
  const shown = planProgress({ ...plan, weeks });
  const elapsed = diffDays(plan.startDate, today());
  const status = [
    elapsed < 0 ? `Starts ${fmtDate(plan.startDate, 'weekday')}` : `Started ${fmtDate(plan.startDate)}`,
    `${shown?.ended ? 'ended' : 'ends'} ${fmtDate(planEndDate({ startDate: plan.startDate, weeks }))}`,
    shown && !shown.ended && !shown.upcoming ? `week ${shown.week} of ${weeks}` : '',
  ].filter(Boolean).join(' · ');

  const leave = async () => { if (await okToLeave(dirty, `${who}'s plan stays as it was.`)) close(); };

  const save = () => {
    const clean = tidy(name);
    if (!clean) { setError('Give the plan a name'); return; }
    if (!days.length) { toast('A plan needs at least one day', { tone: 'bad' }); return; }
    const list: PlanDay[] = days.map((d, i) => ({ id: d.id, name: tidy(d.name) || `Day ${i + 1}`, note: (d.note ?? '').trim(), items: cleanItems(d.items) }));
    keepStaged(staged, list.flatMap(d => d.items));
    updatePlan(client.id, { ...plan, name: clean, note: note.trim(), weeks, weekdays: inWeekOrder(weekdays, weekStart), days: list });
    toast('Plan updated');
    close();
  };

  const end = async () => {
    const fullWeeks = Math.floor(elapsed / 7);
    const keeps = `Workouts already logged stay in ${who}'s history, and bookings stay in the calendar.`;
    if (fullWeeks >= 1) {
      if (!(await confirm({ title: `End ${who}'s plan?`, body: `${plan.name} will show as finished after ${plural(fullWeeks, 'week')}. ${keeps}`, confirm: 'End plan', danger: true }))) return;
      updatePlan(client.id, { ...plan, weeks: fullWeeks });
      toast('Plan ended', { action: { label: 'Undo', run: () => updatePlan(client.id, plan) } });
    } else {
      const why = elapsed < 0 ? 'has not started yet' : 'is still in its first week';
      if (!(await confirm({ title: `End ${who}'s plan?`, body: `${plan.name} ${why}, so it comes off the profile. ${keeps}`, confirm: 'End plan', danger: true }))) return;
      assignPlan(client.id, null);
      toast('Plan removed', { action: { label: 'Undo', run: () => assignPlan(client.id, plan, { quiet: true }) } });
    }
    close();
  };

  return (
    <SheetFrame title="Edit plan" eyebrow={client.name} onClose={() => void leave()} bodyClass="wb-ed"
      foot={(
        <div class="wb-foot">
          <FootSum top={`${plural(days.length, 'day')} · ${plural(weeks, 'week')}`}
            sub={!shown ? '' : shown.ended ? 'Finished' : shown.upcoming ? `Starts ${fmtDate(plan.startDate)}` : `Week ${shown.week} of ${weeks}`} />
          <Button variant="primary" onClick={save}>Save plan</Button>
        </div>
      )}>
      <div class="wb-duo">
        <Field label="Plan name" error={error}>
          <TextInput value={name} onInput={v => { setName(v); setError(null); }} maxLength={80} autoComplete="off" enterKeyHint="done" />
        </Field>
        <div class="field wb-step">
          <span class="field__label">Length</span>
          <Stepper label="weeks" value={weeks} min={1} max={52} onChange={setWeeks} format={v => plural(v, 'week')} />
          <span class="field__hint">{status}</span>
        </div>
      </div>
      {stored?.ended ? <Banner>This plan has finished. Add weeks to carry on with it, or assign a new one from {who}'s profile.</Banner> : null}

      <div class="field">
        <span class="field__label">Training days</span>
        <WeekdayPicker value={weekdays} onChange={setWeekdays} label="Training days" />
        <span class="field__hint">{weekHint(days.length, weekdays, weekStart, 'No set days. Tap the days this plan is trained on.')}</span>
      </div>

      <div class="wb-sec">
        <span class="eyebrow">{days.length ? `Days · ${days.length}` : 'Days'}</span>
        <DaysEditor days={days} weekdays={weekdays} staged={staged} owner={tidy(name) || `${who}'s plan`} clientId={client.id}
          onChange={(d, w) => { setDays(d); setWeekdays(w); }} />
      </div>

      <Field label="Note">
        <TextArea value={note} onInput={setNote} rows={2} placeholder="How to progress, what to watch, when to review" maxLength={800} />
      </Field>

      {stored && !stored.ended ? (
        <div class="wb-end">
          <div class="stack stack-4">
            <span class="strong">End this plan</span>
            <span class="t-small muted">Stop here without the remaining weeks. Changes on this screen that are not saved are dropped.</span>
          </div>
          <Button variant="danger" onClick={() => void end()}>End plan</Button>
        </div>
      ) : null}
    </SheetFrame>
  );
}

function PlanEditor({ client, close }: { client: Client; close: () => void }) {
  const cd = useStore(s => s.clientData[client.id]);
  const [failed, setFailed] = useState(false);
  // the copy being edited is taken once, so saving elsewhere never swaps the form under the coach
  const [plan, setPlan] = useState<ClientPlan | null>(null);
  useEffect(() => { void ensureClient(client.id).catch(() => setFailed(true)); }, [client.id]);
  const ready = cd?.status === 'ready';
  useEffect(() => { if (ready && !plan && cd?.plan) setPlan(cd.plan); }, [ready, cd?.plan]);

  if (plan) return <PlanForm client={client} plan={plan} close={close} />;
  const who = firstName(client.name);
  return (
    <SheetFrame title="Edit plan" eyebrow={client.name} onClose={close}>
      {failed || cd?.status === 'error' ? (
        <Banner tone="bad">{who}'s plan could not be loaded. Close this and try again.</Banner>
      ) : !ready || cd?.plan ? (
        <Loading label={`Opening ${who}'s plan`} />
      ) : (
        <Empty art={<Weights />} title="No plan yet"
          action={<Button variant="primary" onClick={() => { close(); void openAssignProgram(client); }}>Assign a plan</Button>}>
          {who} is not on a training plan. Give them a program from your library and it becomes their own copy to adjust.
        </Empty>
      )}
    </SheetFrame>
  );
}

/** View and edit the plan a client is on: its name, length, training days and each day's exercises. */
export function openPlanEditor(client: Client): void {
  void openSheet(ctl => <PlanEditor client={client} close={() => ctl.close()} />, { tall: true, wide: true, sticky: true });
}
