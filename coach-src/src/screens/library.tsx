/** The library: the workouts, programs, exercises, meal plans and foods the coach reuses with every client. */

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CalendarPlus, Copy, MoreHorizontal, Pencil, Play, Plus, Sparkles, Trash2 } from 'lucide-preact';
import { GOAL_LABEL, LEVEL_LABEL, allExercises } from '../data/library';
import { STARTER_PROGRAM_COUNT, STARTER_WORKOUT_COUNT, addStarterPrograms, addStarterWorkouts } from '../data/starters';
import { nowISO } from '../lib/dates';
import { fmtNum, matches, plural, uid } from '../lib/util';
import { deleteProgram, deleteTemplate, saveProgram, saveTemplate } from '../store/actions';
import { navigate, useStore } from '../store/store';
import type { Program, WorkoutTemplate } from '../store/types';
import { AiOnly } from '../ui/ai-ui';
import { Button, Empty, IconBtn, SearchBox, Tabs } from '../ui/kit';
import { Arches, Weights } from '../ui/motifs';
import { confirm, menu, toast } from '../ui/overlays';
import { openProgramDraft, openWorkoutDraft } from './builder-ai';
import { ExerciseBrowser, openExerciseForm } from './builder-exercises';
import { copyItems, previewNames } from './builder-items';
import { pickClient } from './clients';
import { startSession } from './live';
import { FoodsLibrary, MealPlansLibrary } from './nutrition-tools';
import { openAssignProgram, openExerciseDetail, openProgramEditor, openWorkoutEditor, programMeta, workoutMeta } from './workout-editor';

const TABS = [
  { id: 'workouts', label: 'Workouts' },
  { id: 'programs', label: 'Programs' },
  { id: 'exercises', label: 'Exercises' },
  { id: 'meals', label: 'Meal plans' },
  { id: 'foods', label: 'Foods' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const newestFirst = (a: { updatedAt: string; name: string }, b: { updatedAt: string; name: string }): number =>
  (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.name.localeCompare(b.name));

/** "Leg day copy", then "Leg day copy 2" if that is taken. */
function copyName(name: string, taken: string[]): string {
  const base = name.replace(/ copy( \d+)?$/i, '');
  const have = new Set(taken.map(n => n.toLowerCase()));
  let next = `${base} copy`;
  for (let i = 2; have.has(next.toLowerCase()); i++) next = `${base} copy ${i}`;
  return next;
}

// ------------------------------------------------------------------ workouts

function WorkoutCard({ t, rest, names }: { t: WorkoutTemplate; rest: number; names: string[] }) {
  const edit = () => void openWorkoutEditor({ template: t });
  const start = async () => {
    const c = await pickClient('Start with which client?');
    if (c) startSession(c.id, { template: t });
  };
  const duplicate = () => {
    const { demo: _sample, ...own } = t;
    const now = nowISO();
    saveTemplate({ ...own, id: uid(), name: copyName(t.name, names), items: copyItems(t.items), createdAt: now, updatedAt: now });
    toast('Workout duplicated');
  };
  const remove = async () => {
    if (!(await confirm({ title: `Delete “${t.name}”?`, body: 'It leaves your library. Sessions already logged from it stay in each client’s history.', danger: true }))) return;
    deleteTemplate(t.id);
    toast('Workout deleted', { action: { label: 'Undo', run: () => saveTemplate(t) } });
  };
  const more = () => menu({
    title: t.name,
    items: [
      { label: 'Edit', icon: <Pencil size={18} />, run: edit },
      { label: 'Duplicate', icon: <Copy size={18} />, run: duplicate },
      { label: 'Start with a client', icon: <Play size={18} />, run: () => void start() },
      { label: 'Delete', icon: <Trash2 size={18} />, danger: true, run: () => void remove() },
    ],
  });

  return (
    <article class="card lib-card">
      <button type="button" class="lib-card__main" onClick={edit} title="Edit this workout">
        <span class="eyebrow">{t.tags.length ? t.tags.slice(0, 3).join(' · ') : 'Workout'}</span>
        <span class="display lib-card__title">{t.name}</span>
        <span class="lib-card__meta num">{workoutMeta(t.items, rest, t.minutes)}</span>
        {t.items.length ? <span class="lib-card__names">{previewNames(t.items, 3)}</span> : null}
      </button>
      <div class="lib-card__foot">
        <Button variant="soft" onClick={() => void start()}><Play size={16} />Start with a client</Button>
        <IconBtn label={`Edit ${t.name}`} onClick={edit}><Pencil size={18} /></IconBtn>
        <IconBtn label={`More for ${t.name}`} onClick={more}><MoreHorizontal size={20} /></IconBtn>
      </div>
    </article>
  );
}

function Workouts() {
  const templates = useStore(s => s.templates);
  const rest = useStore(s => s.settings.restSeconds);
  const [q, setQ] = useState('');
  const all = useMemo(() => Object.values(templates).sort(newestFirst), [templates]);
  const names = useMemo(() => all.map(t => t.name), [all]);
  const list = all.filter(t => matches(`${t.name} ${t.tags.join(' ')} ${t.items.map(i => i.name).join(' ')}`, q));

  const create = () => void openWorkoutEditor();
  const draft = async () => {
    const r = await openWorkoutDraft();
    if (r) await openWorkoutEditor({ draft: r.draft });
  };
  const starters = () => {
    const n = addStarterWorkouts();
    toast(n ? `${plural(n, 'starter workout')} added` : 'The starter workouts are already in your library');
  };

  if (!all.length) {
    return (
      <Empty art={<Weights />} title="No workouts yet"
        action={(
          <div class="wb-acts">
            <Button variant="primary" onClick={create}><Plus size={18} />New workout</Button>
            <Button onClick={starters}>Add {STARTER_WORKOUT_COUNT} starter workouts</Button>
            <AiOnly><Button variant="soft" onClick={() => void draft()}><Sparkles size={16} />Draft with assistant</Button></AiOnly>
          </div>
        )}>
        Build a session once, then start it with any client. The starter workouts give you something to edit.
      </Empty>
    );
  }
  return (
    <div class="stack stack-16">
      <div class="lib-bar">
        <SearchBox value={q} onInput={setQ} placeholder="Search workouts" />
        <AiOnly><Button class="lib-bar__ai" onClick={() => void draft()}><Sparkles size={16} />Draft with assistant</Button></AiOnly>
        <Button variant="primary" onClick={create}><Plus size={18} /><span class="only-wide">New workout</span><span class="only-narrow">New</span></Button>
      </div>
      {list.length ? (
        <div class="lib-grid">{list.map(t => <WorkoutCard key={t.id} t={t} rest={rest} names={names} />)}</div>
      ) : <p class="muted lib-nomatch">No workout matches “{q}”.</p>}
    </div>
  );
}

// ------------------------------------------------------------------ programs

function ProgramCard({ p, names }: { p: Program; names: string[] }) {
  const edit = () => void openProgramEditor({ program: p });
  const assign = async () => {
    const c = await pickClient('Assign to which client?');
    if (c) await openAssignProgram(c, p);
  };
  const duplicate = () => {
    const { demo: _sample, ...own } = p;
    const now = nowISO();
    saveProgram({ ...own, id: uid(), name: copyName(p.name, names), days: p.days.map(d => ({ ...d, id: uid(8), items: copyItems(d.items) })), weekdays: [...p.weekdays], createdAt: now, updatedAt: now });
    toast('Program duplicated');
  };
  const remove = async () => {
    if (!(await confirm({ title: `Delete “${p.name}”?`, body: 'It leaves your library. Clients already on it keep their own copy of the plan.', danger: true }))) return;
    deleteProgram(p.id);
    toast('Program deleted', { action: { label: 'Undo', run: () => saveProgram(p) } });
  };
  const more = () => menu({
    title: p.name,
    items: [
      { label: 'Edit', icon: <Pencil size={18} />, run: edit },
      { label: 'Duplicate', icon: <Copy size={18} />, run: duplicate },
      { label: 'Assign to a client', icon: <CalendarPlus size={18} />, run: () => void assign() },
      { label: 'Delete', icon: <Trash2 size={18} />, danger: true, run: () => void remove() },
    ],
  });
  const kind = [p.goalType ? GOAL_LABEL[p.goalType] : '', p.level ? LEVEL_LABEL[p.level] : ''].filter(Boolean).join(' · ');
  const dayNames = p.days.slice(0, 4).map(d => d.name).join(', ') + (p.days.length > 4 ? ` +${p.days.length - 4}` : '');

  return (
    <article class="card lib-card">
      <button type="button" class="lib-card__main" onClick={edit} title="Edit this program">
        <span class="eyebrow">{kind || 'Program'}</span>
        <span class="display lib-card__title">{p.name}</span>
        <span class="lib-card__meta num">{programMeta(p)}</span>
        {p.days.length ? <span class="lib-card__names">{dayNames}</span> : null}
      </button>
      <div class="lib-card__foot">
        <Button variant="soft" onClick={() => void assign()}><CalendarPlus size={16} />Assign to a client</Button>
        <IconBtn label={`Edit ${p.name}`} onClick={edit}><Pencil size={18} /></IconBtn>
        <IconBtn label={`More for ${p.name}`} onClick={more}><MoreHorizontal size={20} /></IconBtn>
      </div>
    </article>
  );
}

function Programs() {
  const programs = useStore(s => s.programs);
  const [q, setQ] = useState('');
  const all = useMemo(() => Object.values(programs).sort(newestFirst), [programs]);
  const names = useMemo(() => all.map(p => p.name), [all]);
  const list = all.filter(p => matches(`${p.name} ${p.goalType ? GOAL_LABEL[p.goalType] : ''} ${p.level ? LEVEL_LABEL[p.level] : ''} ${p.days.map(d => d.name).join(' ')}`, q));

  const create = () => void openProgramEditor();
  const draft = async () => {
    const d = await openProgramDraft();
    if (d) await openProgramEditor({ draft: d });
  };
  const starters = () => {
    const n = addStarterPrograms();
    toast(n ? `${plural(n, 'starter program')} added` : 'The starter programs are already in your library');
  };

  if (!all.length) {
    return (
      <Empty art={<Arches />} title="No programs yet"
        action={(
          <div class="wb-acts">
            <Button variant="primary" onClick={create}><Plus size={18} />New program</Button>
            <Button onClick={starters}>Add {STARTER_PROGRAM_COUNT} starter programs</Button>
            <AiOnly><Button variant="soft" onClick={() => void draft()}><Sparkles size={16} />Draft with assistant</Button></AiOnly>
          </div>
        )}>
        A program is a week of training days that repeats for a number of weeks. Assign one and the client gets their own copy.
      </Empty>
    );
  }
  return (
    <div class="stack stack-16">
      <div class="lib-bar">
        <SearchBox value={q} onInput={setQ} placeholder="Search programs" />
        <AiOnly><Button class="lib-bar__ai" onClick={() => void draft()}><Sparkles size={16} />Draft with assistant</Button></AiOnly>
        <Button variant="primary" onClick={create}><Plus size={18} /><span class="only-wide">New program</span><span class="only-narrow">New</span></Button>
      </div>
      {list.length ? (
        <div class="lib-grid">{list.map(p => <ProgramCard key={p.id} p={p} names={names} />)}</div>
      ) : <p class="muted lib-nomatch">No program matches “{q}”.</p>}
    </div>
  );
}

// ------------------------------------------------------------------ exercises

function Exercises() {
  const custom = useStore(s => s.customExercises);
  const total = useMemo(() => allExercises(custom).length, [custom]);
  const mine = Object.keys(custom).length;
  return (
    <div class="stack stack-16">
      <div class="lib-bar">
        <span class="t-small faint grow num">{fmtNum(total)} exercises{mine ? ` · ${fmtNum(mine)} of your own` : ''}</span>
        <Button variant="primary" onClick={() => void openExerciseForm()}><Plus size={18} /><span class="only-wide">New exercise</span><span class="only-narrow">New</span></Button>
      </div>
      <ExerciseBrowser grid onPick={e => openExerciseDetail(e)} onCreate={name => void openExerciseForm({ name })} />
    </div>
  );
}

// ------------------------------------------------------------------ the screen

export function LibraryScreen({ tab }: { tab?: string }) {
  const current: TabId = TABS.some(t => t.id === tab) ? (tab as TabId) : 'workouts';
  const workouts = useStore(s => Object.keys(s.templates).length);
  const programs = useStore(s => Object.keys(s.programs).length);
  const bar = useRef<HTMLDivElement>(null);
  // five tabs do not fit a phone: keep the open one in view when the screen is reached by a link
  useEffect(() => { bar.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [current]);

  return (
    <div class="page lib-page">
      <header class="page-head enter">
        <div class="page-head__titles">
          <span class="eyebrow num">{plural(workouts, 'workout')} · {plural(programs, 'program')}</span>
          <h1 class="display t-title">Library</h1>
        </div>
      </header>
      <div class="lib-tabs enter-2" ref={bar}>
        <Tabs label="Library sections" value={current} tabs={TABS}
          onChange={t => navigate({ page: 'library', tab: t === 'workouts' ? undefined : t }, { replace: true })} />
      </div>
      <div class="enter-3" key={current}>
        {current === 'workouts' ? <Workouts />
          : current === 'programs' ? <Programs />
          : current === 'exercises' ? <Exercises />
          : current === 'meals' ? <MealPlansLibrary />
          : <FoodsLibrary />}
      </div>
    </div>
  );
}
