/** The exercise list editor shared by every workout, program day and plan day. */

import type { VNode } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, ChevronDown, Copy, Info, Link2, MoreHorizontal, Plus, Repeat, Trash2 } from 'lucide-preact';
import type { DraftItem } from '../ai/shape';
import { MODE_LABEL, findExerciseByName, getExercise } from '../data/library';
import { parseReps, parseSeconds } from '../lib/calc';
import { fmtClock, fmtDate } from '../lib/dates';
import { clamp, fmtNum, kgTo, plural, round, showLoad, toKg, uid } from '../lib/util';
import { ensureClient, getState, useStore } from '../store/store';
import type { ExMode, Exercise, ExerciseRecord, WorkoutItem } from '../store/types';
import { Button, IconBtn, NumInput, Select, Stepper, TextArea, TextInput, cx } from '../ui/kit';
import { menu, toast } from '../ui/overlays';
import { exerciseSub, openExerciseDetail, openExercisePicker } from './builder-exercises';

// ------------------------------------------------------------------ helpers other editors use

const DEFAULT_REPS: Record<ExMode, string> = { weight: '10', bodyweight: '12', time: '30 s', cardio: '10 min' };

export function itemFromExercise(e: Exercise): WorkoutItem {
  return { id: uid(8), exerciseId: e.id, name: e.name, mode: e.mode, sets: e.mode === 'cardio' ? 1 : 3, reps: DEFAULT_REPS[e.mode], weightKg: null, restSec: null, rpe: null, tempo: '', note: '', group: null };
}

/** A fresh copy of a list of items (new ids, same content), for duplicating workouts and days. */
export function copyItems(items: WorkoutItem[]): WorkoutItem[] {
  return items.map(i => ({ ...i, id: uid(8) }));
}

/**
 * Supersets are runs of neighbours that share a key. After any reorder this keeps that true:
 * a key that ends up alone is dropped, and keys are relabelled A, B, C… in order.
 */
export function tidyGroups(items: WorkoutItem[]): WorkoutItem[] {
  const out = items.map(i => ({ ...i }));
  let letter = 0, i = 0;
  while (i < out.length) {
    const g = out[i].group;
    if (!g) { out[i].group = null; i++; continue; }
    let j = i + 1;
    while (j < out.length && out[j].group === g) j++;
    const key = j - i < 2 ? null : String.fromCharCode(65 + (letter++ % 26));
    for (let k = i; k < j; k++) out[k].group = key;
    i = j;
  }
  return out;
}

/** What is saved: trimmed text, sane numbers, no empty extras. */
export function cleanItems(items: WorkoutItem[]): WorkoutItem[] {
  return tidyGroups(items).map(i => ({
    id: i.id, exerciseId: i.exerciseId, name: i.name, mode: i.mode,
    sets: clamp(Math.round(i.sets || 1), 1, 20), reps: i.reps.trim() || DEFAULT_REPS[i.mode],
    weightKg: i.weightKg != null && i.weightKg > 0 && i.mode !== 'cardio' ? i.weightKg : null,
    restSec: i.restSec == null ? null : clamp(Math.round(i.restSec), 0, 900),
    rpe: i.rpe == null ? null : clamp(i.rpe, 1, 10), tempo: (i.tempo ?? '').trim(), note: (i.note ?? '').trim(), group: i.group ?? null,
  }));
}

/** A rough length for a session, from its sets and rests. */
export function estimateMinutes(items: WorkoutItem[], defaultRest: number): number {
  let sec = 0;
  for (const it of items) {
    const sets = Math.max(1, it.sets || 1);
    let work: number;
    if (it.mode === 'time' || it.mode === 'cardio') work = parseSeconds(it.reps) ?? (it.mode === 'cardio' ? 600 : 30);
    else { const r = parseReps(it.reps); work = r ? clamp(r.max * 3.5, 15, 75) : 40; }
    sec += sets * work + Math.max(0, sets - 1) * (it.restSec ?? defaultRest) + 60;
  }
  return Math.round(sec / 60);
}

export const totalSets = (items: WorkoutItem[]): number => items.reduce((n, i) => n + Math.max(1, i.sets || 1), 0);

/** Put one list after another without their supersets running into each other. */
export function appendItems(a: WorkoutItem[], b: WorkoutItem[]): WorkoutItem[] {
  const tag = '~' + uid(3);
  return tidyGroups([...a, ...b.map(i => ({ ...i, group: i.group ? tag + i.group : null }))]);
}

/** "Back Squat, Romanian Deadlift, Leg Press +3" */
export function previewNames(items: WorkoutItem[], max = 3): string {
  const names = items.slice(0, max).map(i => i.name);
  return names.join(', ') + (items.length > max ? ` +${items.length - max}` : '');
}

/**
 * Turn drafted exercises into workout items without saving anything.
 * Exercises the library does not know are parked in `staged`; the editor saves the ones still in use when the coach saves.
 */
export function stageItems(drafts: DraftItem[], staged: Map<string, Exercise>): WorkoutItem[] {
  const custom = getState().customExercises;
  return drafts.map(d => {
    const key = d.name.trim().toLowerCase();
    let ex = d.exercise ?? findExerciseByName(d.name, custom) ?? staged.get(key) ?? null;
    if (!ex) {
      ex = {
        id: 'c_' + uid(8), name: d.name, muscle: d.muscle ?? (d.mode === 'cardio' ? 'cardio' : 'full_body'), secondary: [], equipment: 'other', mode: d.mode,
        pattern: d.mode === 'cardio' ? 'cardio' : d.mode === 'time' ? 'core' : 'isolation', cues: '', custom: true,
      };
      staged.set(key, ex);
    }
    return { id: uid(8), exerciseId: ex.id, name: ex.name, mode: ex.mode, sets: d.sets, reps: d.reps, weightKg: d.weightKg, restSec: d.restSec, rpe: d.rpe, tempo: '', note: d.note, group: d.group };
  });
}

function moveItem(items: WorkoutItem[], i: number, d: -1 | 1): WorkoutItem[] {
  let j = i + d;
  if (j < 0 || j >= items.length) return items;
  const me = items[i], g = items[j].group;
  // never land in the middle of someone else's superset: step over the whole run
  if (g && g !== me.group) while (j + d >= 0 && j + d < items.length && items[j + d].group === g) j += d;
  const next = [...items];
  next.splice(i, 1);
  next.splice(j, 0, me);
  return tidyGroups(next);
}

/** Join item i with the next one as a superset, or split them if they already are. */
function toggleLink(items: WorkoutItem[], i: number): WorkoutItem[] {
  const a = items[i], b = items[i + 1];
  if (!a || !b) return items;
  const next = items.map(x => ({ ...x }));
  if (a.group && a.group === b.group) {
    const tmp = '~' + uid(4);
    for (let k = i + 1; k < next.length && next[k].group === a.group; k++) next[k].group = tmp;
  } else if (a.group && b.group) {
    for (let k = i + 1; k < next.length && next[k].group === b.group; k++) next[k].group = a.group;
  } else {
    const key = a.group ?? b.group ?? '~' + uid(4);
    next[i].group = key; next[i + 1].group = key;
  }
  return tidyGroups(next);
}

/** "1", "2a", "2b", "3": the order the coach reads a session in. */
function labels(items: WorkoutItem[]): string[] {
  const out: string[] = [];
  let n = 0, k = 0;
  items.forEach((it, i) => {
    if (it.group && i > 0 && items[i - 1].group === it.group) k++; else { n++; k = 0; }
    out.push(it.group ? `${n}${'abcdefghij'[k] ?? ''}` : String(n));
  });
  return out;
}

// ------------------------------------------------------------------ pieces

const REST_STEPS = [0, 15, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300];
const restLabel = (s: number) => (s === 0 ? 'None' : s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

function lastTime(rec: ExerciseRecord | undefined, mode: ExMode, unit: 'kg' | 'lb'): { text: string; loadKg: number | null; date: string } | null {
  const last = rec?.last;
  const done = last?.sets.filter(s => s.done) ?? [];
  if (!last || !done.length) return null;
  if (mode === 'weight') {
    const top = done.reduce((a, b) => ((b.w ?? 0) > (a.w ?? 0) || ((b.w ?? 0) === (a.w ?? 0) && (b.r ?? 0) > (a.r ?? 0)) ? b : a));
    return top.w ? { text: `${showLoad(top.w, unit)} ${unit} × ${top.r ?? 0}`, loadKg: top.w, date: last.date } : null;
  }
  if (mode === 'bodyweight') { const r = Math.max(...done.map(s => s.r ?? 0)); return r ? { text: plural(r, 'rep'), loadKg: null, date: last.date } : null; }
  if (mode === 'time') { const t = Math.max(...done.map(s => s.t ?? 0)); return t ? { text: fmtClock(t), loadKg: null, date: last.date } : null; }
  const t = done.reduce((n, s) => n + (s.t ?? 0), 0);
  return t ? { text: `${fmtNum(round(t / 60), 0)} min`, loadKg: null, date: last.date } : null;
}

interface CardProps {
  item: WorkoutItem; label: string; ex: Exercise | undefined; unit: 'kg' | 'lb'; defaultRest: number; rec: ExerciseRecord | undefined;
  first: boolean; last: boolean; open: boolean; clientId?: string;
  onPatch: (p: Partial<WorkoutItem>) => void; onMove: (d: -1 | 1) => void; onMenu: () => void; onToggle: () => void;
}

function ItemCard({ item, label, ex, unit, defaultRest, rec, first, last, open, clientId, onPatch, onMove, onMenu, onToggle }: CardProps) {
  const repsLabel = item.mode === 'time' ? 'Time' : item.mode === 'cardio' ? 'Duration' : 'Reps';
  const repsHint = item.mode === 'time' ? '30 s' : item.mode === 'cardio' ? '20 min' : '8-10';
  const loadLabel = item.mode === 'weight' ? 'Load' : 'Added load';
  const rest = item.restSec;
  const restOptions: [string, string][] = [['', `Default · ${restLabel(defaultRest)}`], ...REST_STEPS.map(s => [String(s), restLabel(s)] as [string, string])];
  if (rest != null && !REST_STEPS.includes(rest)) restOptions.push([String(rest), restLabel(rest)]);
  const was = lastTime(rec, item.mode, unit);
  const extras = [item.rpe != null ? `RPE ${fmtNum(item.rpe, 1)}` : '', item.tempo ? `Tempo ${item.tempo}` : '', item.note ? 'Note' : ''].filter(Boolean);
  const about = () => openExerciseDetail(ex ?? { id: item.exerciseId, name: item.name, muscle: 'full_body', secondary: [], equipment: 'other', mode: item.mode, pattern: 'isolation', cues: '' }, clientId);

  return (
    <div class={cx('wb-item', item.group && 'wb-item--grouped')}>
      <div class="wb-item__head">
        <span class="wb-item__no num" aria-hidden="true">{label}</span>
        <button type="button" class="wb-item__name" onClick={about} title="About this exercise">
          <span class="strong">{item.name}</span>
          <span class="t-micro faint">{ex ? exerciseSub(ex) : MODE_LABEL[item.mode]}</span>
        </button>
        <div class="wb-item__tools">
          <IconBtn class="wb-item__arrow" label="Move up" disabled={first} onClick={() => onMove(-1)}><ArrowUp size={18} /></IconBtn>
          <IconBtn class="wb-item__arrow" label="Move down" disabled={last} onClick={() => onMove(1)}><ArrowDown size={18} /></IconBtn>
          <IconBtn label={`Options for ${item.name}`} onClick={onMenu}><MoreHorizontal size={20} /></IconBtn>
        </div>
      </div>

      <div class={cx('wb-fields', item.mode === 'cardio' && 'wb-fields--3')}>
        <div class="wb-f">
          <span>Sets</span>
          <Stepper label="sets" value={item.sets} min={1} max={20} onChange={v => onPatch({ sets: v })} />
        </div>
        <label class="wb-f">
          <span>{repsLabel}</span>
          <TextInput small class="input--center" value={item.reps} onInput={v => onPatch({ reps: v })} placeholder={repsHint} maxLength={24} autoComplete="off" autoCapitalize="off" enterKeyHint="done" />
        </label>
        {item.mode === 'cardio' ? null : (
          <label class="wb-f">
            <span>{loadLabel}</span>
            <NumInput small center value={item.weightKg != null ? round(kgTo(item.weightKg, unit), 2) : null} suffix={unit} min={0} max={1500} placeholder="–"
              onChange={v => onPatch({ weightKg: v == null || v <= 0 ? null : round(toKg(v, unit), 3) })} />
          </label>
        )}
        <label class="wb-f">
          <span>Rest</span>
          <Select small value={rest == null ? '' : String(rest)} onChange={v => onPatch({ restSec: v === '' ? null : Number(v) })} options={restOptions} />
        </label>
      </div>

      <div class="wb-item__foot">
        {was ? (
          was.loadKg != null ? (
            <button type="button" class="wb-last" title="Use this load" onClick={() => onPatch({ weightKg: was.loadKg })}>
              Last time {was.text} · {fmtDate(was.date, 'short')}
            </button>
          ) : <span class="wb-last wb-last--static">Last time {was.text} · {fmtDate(was.date, 'short')}</span>
        ) : null}
        <button type="button" class="wb-more" aria-expanded={open ? 'true' : 'false'} onClick={onToggle}>
          <span>{extras.length ? extras.join(' · ') : 'Effort, tempo, note'}</span>
          <ChevronDown size={16} class={cx('wb-more__chev', open && 'wb-more__chev--open')} />
        </button>
      </div>

      {open ? (
        <div class="wb-extras">
          <label class="wb-f">
            <span>Effort (RPE)</span>
            <NumInput small center value={item.rpe ?? null} onChange={v => onPatch({ rpe: v })} min={1} max={10} dp={1} placeholder="1–10" />
          </label>
          <label class="wb-f">
            <span>Tempo</span>
            <TextInput small class="input--center" value={item.tempo ?? ''} onInput={v => onPatch({ tempo: v })} placeholder="3-1-1-0" maxLength={16} autoComplete="off" />
          </label>
          <label class="wb-f wb-f--wide">
            <span>Note for this exercise</span>
            <TextArea value={item.note ?? ''} onInput={v => onPatch({ note: v })} rows={2} placeholder="A cue, a regression, what to watch" maxLength={240} />
          </label>
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ the editor

export function ItemsEditor({ items, onChange, clientId }: { items: WorkoutItem[]; onChange: (items: WorkoutItem[]) => void; clientId?: string }): VNode {
  const unit = useStore(s => s.settings.weightUnit);
  const defaultRest = useStore(s => s.settings.restSeconds);
  const custom = useStore(s => s.customExercises);
  const records = useStore(s => (clientId ? s.clientData[clientId]?.records : undefined));
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => { if (clientId) void ensureClient(clientId).catch(() => { /* hints are optional */ }); }, [clientId]);
  const tags = labels(items);

  const add = async () => {
    const picked = await openExercisePicker({ multi: true });
    if (picked?.length) onChange([...items, ...picked.map(itemFromExercise)]);
  };
  const swap = async (item: WorkoutItem) => {
    const picked = await openExercisePicker();
    const e = picked?.[0];
    if (!e) return;
    onChange(items.map(i => (i.id !== item.id ? i : { ...i, exerciseId: e.id, name: e.name, mode: e.mode, reps: e.mode === i.mode ? i.reps : DEFAULT_REPS[e.mode], weightKg: e.mode === 'cardio' ? null : i.weightKg })));
  };
  const remove = (item: WorkoutItem) => {
    const before = items;
    onChange(tidyGroups(items.filter(i => i.id !== item.id)));
    toast(`${item.name} removed`, { action: { label: 'Undo', run: () => onChange(before) } });
  };
  const duplicate = (i: number) => {
    const next = [...items];
    next.splice(i + 1, 0, { ...items[i], id: uid(8) });
    onChange(tidyGroups(next));
  };
  const openMenu = (item: WorkoutItem, i: number) => {
    const ex = getExercise(item.exerciseId, custom);
    menu({
      title: item.name,
      items: [
        i > 0 && { label: 'Move up', icon: <ArrowUp size={18} />, run: () => onChange(moveItem(items, i, -1)) },
        i < items.length - 1 && { label: 'Move down', icon: <ArrowDown size={18} />, run: () => onChange(moveItem(items, i, 1)) },
        { label: 'Duplicate', icon: <Copy size={18} />, run: () => duplicate(i) },
        { label: 'Swap for another exercise', icon: <Repeat size={18} />, run: () => void swap(item) },
        ex && { label: 'About this exercise', icon: <Info size={18} />, run: () => openExerciseDetail(ex, clientId) },
        { label: 'Remove', icon: <Trash2 size={18} />, danger: true, run: () => remove(item) },
      ],
    });
  };

  return (
    <div class="wb-items">
      {items.length === 0 ? (
        <div class="wb-empty">
          <span class="muted">No exercises yet.</span>
          <span class="t-small faint">Add them from the library, then set sets, reps and rest.</span>
        </div>
      ) : null}
      {items.map((item, i) => {
        const next = items[i + 1];
        const linked = !!next && !!item.group && next.group === item.group;
        return (
          <div key={item.id} class="wb-slot">
            <ItemCard item={item} label={tags[i]} ex={getExercise(item.exerciseId, custom)} unit={unit} defaultRest={defaultRest} rec={records?.byExercise[item.exerciseId]}
              first={i === 0} last={i === items.length - 1} open={!!open[item.id]} clientId={clientId}
              onPatch={p => onChange(items.map(x => (x.id === item.id ? { ...x, ...p } : x)))}
              onMove={d => onChange(moveItem(items, i, d))}
              onMenu={() => openMenu(item, i)}
              onToggle={() => setOpen(o => ({ ...o, [item.id]: !o[item.id] }))} />
            {next ? (
              <button type="button" class="wb-join" aria-pressed={linked ? 'true' : 'false'} onClick={() => onChange(toggleLink(items, i))}
                aria-label={linked ? `Split the superset after ${item.name}` : `Make ${item.name} and ${next.name} a superset`}>
                <span class="wb-join__pill"><Link2 size={14} />{linked ? 'Superset' : 'Link as superset'}</span>
              </button>
            ) : null}
          </div>
        );
      })}
      <Button variant="soft" block onClick={() => void add()}><Plus size={18} />{items.length ? 'Add more exercises' : 'Add exercises'}</Button>
    </div>
  );
}
