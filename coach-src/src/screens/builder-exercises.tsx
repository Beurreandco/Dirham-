/** The exercise library as the coach uses it: browse, pick, look closer, and add their own. */

import { useEffect, useMemo, useState } from 'preact/hooks';
import { ExternalLink, Info, Pencil, Plus, Trash2 } from 'lucide-preact';
import { EQUIPMENT, EQUIPMENT_LABEL, MODE_LABEL, MUSCLES, MUSCLE_LABEL, allExercises, guessMode, searchExercises } from '../data/library';
import { addDays, diffDays, fmtClock, fmtDate } from '../lib/dates';
import { firstName, fmtNum, kgTo, plural, round, showLoad, uid } from '../lib/util';
import { deleteCustomExercise, saveCustomExercise } from '../store/actions';
import { exerciseHistory, logsOf, type ExercisePoint } from '../store/selectors';
import { ensureClient, getState, useStore } from '../store/store';
import type { Equipment, ExMode, Exercise, Muscle } from '../store/types';
import { LineChart, SERIES } from '../ui/charts';
import { Badge, Button, Chip, Field, IconBtn, SearchBox, Select, Stat, TextArea, TextInput } from '../ui/kit';
import { SheetFrame, confirm, openSheet, toast } from '../ui/overlays';

const MODES: ExMode[] = ['weight', 'bodyweight', 'time', 'cardio'];
const MODE_HINT: Record<ExMode, string> = {
  weight: 'Each set records a load and reps.',
  bodyweight: 'Each set records reps, with optional added load.',
  time: 'Each set records how long it was held or carried.',
  cardio: 'Each set records time and, if you like, distance.',
};

export const exerciseSub = (e: Pick<Exercise, 'muscle' | 'equipment'>): string => `${MUSCLE_LABEL[e.muscle] ?? 'Other'} · ${EQUIPMENT_LABEL[e.equipment] ?? 'Other'}`;

// ------------------------------------------------------------------ browse

type MuscleFilter = Muscle | '' | 'mine';

/**
 * Search box, filters and the list itself. The picker and the Library's Exercises tab both use it.
 * `order` marks rows that are already chosen and shows the order they will be added in.
 */
export function ExerciseBrowser({ order, onPick, onInfo, onCreate, autoFocus, grid }: {
  order?: string[];
  onPick: (e: Exercise) => void;
  onInfo?: (e: Exercise) => void;
  onCreate?: (name: string) => void;
  autoFocus?: boolean;
  grid?: boolean;
}) {
  const custom = useStore(s => s.customExercises);
  const [q, setQ] = useState('');
  const [muscle, setMuscle] = useState<MuscleFilter>('');
  const [equipment, setEquipment] = useState<Equipment | ''>('');
  const all = useMemo(() => allExercises(custom), [custom]);
  const mine = useMemo(() => all.filter(e => e.custom).length, [all]);
  const list = useMemo(
    () => searchExercises(muscle === 'mine' ? all.filter(e => e.custom) : all, q, { muscle: muscle === 'mine' ? '' : muscle, equipment }),
    [all, q, muscle, equipment],
  );

  return (
    <div class="wb-browser">
      <div class="wb-browser__head">
        <SearchBox value={q} onInput={setQ} placeholder="Search exercises" autoFocus={autoFocus} />
        <div class="wb-chiprow" role="group" aria-label="Muscle group">
          <Chip pressed={muscle === ''} onClick={() => setMuscle('')}>All</Chip>
          {mine ? <Chip pressed={muscle === 'mine'} onClick={() => setMuscle(muscle === 'mine' ? '' : 'mine')}>Yours · {mine}</Chip> : null}
          {MUSCLES.map(m => <Chip key={m} pressed={muscle === m} onClick={() => setMuscle(muscle === m ? '' : m)}>{MUSCLE_LABEL[m]}</Chip>)}
        </div>
        <div class="wb-chiprow" role="group" aria-label="Equipment">
          <Chip pressed={equipment === ''} onClick={() => setEquipment('')}>Any equipment</Chip>
          {EQUIPMENT.map(k => <Chip key={k} pressed={equipment === k} onClick={() => setEquipment(equipment === k ? '' : k)}>{EQUIPMENT_LABEL[k]}</Chip>)}
        </div>
      </div>

      {list.length ? (
        <div class={grid ? 'wb-exgrid' : 'wb-exlist'}>
          {list.map(e => {
            const at = order ? order.indexOf(e.id) : -1;
            return (
              <div key={e.id} class="wb-ex">
                <button type="button" class="wb-ex__main" aria-pressed={order ? (at >= 0 ? 'true' : 'false') : undefined} onClick={() => onPick(e)}>
                  {order ? <span class="wb-ex__tick num" aria-hidden="true">{at >= 0 ? at + 1 : ''}</span> : null}
                  <span class="row__body">
                    <span class="rowx rowx-8"><span class="row__title">{e.name}</span>{e.custom ? <Badge tone="line">Yours</Badge> : null}</span>
                    <span class="row__sub">{exerciseSub(e)}</span>
                  </span>
                </button>
                {onInfo ? <IconBtn label={`About ${e.name}`} onClick={() => onInfo(e)}><Info size={18} /></IconBtn> : null}
              </div>
            );
          })}
        </div>
      ) : (
        <div class="wb-none">
          <p class="muted">{q ? `No exercise matches “${q}”${muscle || equipment ? ' with those filters' : ''}.` : 'No exercise matches those filters.'}</p>
          <div class="rowx rowx-8 rowx--wrap" style={{ justifyContent: 'center' }}>
            {muscle || equipment ? <Button size="sm" variant="soft" onClick={() => { setMuscle(''); setEquipment(''); }}>Clear filters</Button> : null}
            {onCreate ? <Button size="sm" onClick={() => onCreate(q)}><Plus size={15} />{q ? `Create “${q.length > 28 ? q.slice(0, 27) + '…' : q}”` : 'Create an exercise'}</Button> : null}
          </div>
        </div>
      )}

      {list.length && onCreate ? (
        <button type="button" class="wb-create" onClick={() => onCreate(q)}>
          <span class="row__icon"><Plus size={18} /></span>
          <span class="row__body"><span class="row__title">Create your own exercise</span><span class="row__sub">For anything the library does not have</span></span>
        </button>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ create or edit a custom exercise

interface FormState { name: string; muscle: Muscle; equipment: Equipment; mode: ExMode; cues: string; link: string; }

function tidyLink(raw: string): string | null {
  let s = raw.trim();
  if (!s) return '';
  if (/^http:\/\//i.test(s)) s = 'https://' + s.slice(7);
  else if (!/^https:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && u.hostname.includes('.') ? u.toString() : null;
  } catch { return null; }
}

function ExerciseForm({ exercise, name, close }: { exercise?: Exercise; name?: string; close: (e?: Exercise) => void }) {
  const [f, setF] = useState<FormState>(() => ({
    name: exercise?.name ?? (name ?? '').trim().replace(/\s+/g, ' ').replace(/^./, c => c.toUpperCase()),
    muscle: exercise?.muscle ?? 'full_body', equipment: exercise?.equipment ?? 'other',
    mode: exercise?.mode ?? (name ? guessMode(name) : 'weight'), cues: exercise?.cues ?? '', link: exercise?.link ?? '',
  }));
  const [error, setError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const set = (patch: Partial<FormState>) => setF(p => ({ ...p, ...patch }));

  const save = () => {
    const clean = f.name.trim().replace(/\s+/g, ' ');
    if (!clean) { setError('Give the exercise a name'); return; }
    const taken = allExercises(getState().customExercises).some(e => e.id !== exercise?.id && e.name.trim().toLowerCase() === clean.toLowerCase());
    if (taken) { setError('The library already has an exercise with that name'); return; }
    const link = tidyLink(f.link);
    if (link == null) { setLinkError('That does not look like a web link'); return; }
    const e: Exercise = {
      id: exercise?.id ?? 'c_' + uid(8), name: clean, muscle: f.muscle, secondary: exercise?.secondary ?? [], equipment: f.equipment, mode: f.mode,
      pattern: exercise && exercise.mode === f.mode ? exercise.pattern : f.mode === 'cardio' ? 'cardio' : f.mode === 'time' ? 'core' : 'isolation',
      cues: f.cues.trim(), custom: true, ...(link ? { link } : {}),
    };
    saveCustomExercise(e);
    toast(exercise ? 'Exercise saved' : 'Added to your exercises');
    close(e);
  };

  return (
    <SheetFrame title={exercise ? 'Edit exercise' : 'New exercise'} eyebrow="Your library" onClose={() => close()}
      foot={<Button variant="primary" block onClick={save}>{exercise ? 'Save changes' : 'Add exercise'}</Button>}>
      <form class="stack stack-16" onSubmit={e => { e.preventDefault(); save(); }}>
        <Field label="Name" error={error}>
          <TextInput value={f.name} onInput={v => { set({ name: v }); setError(null); }} placeholder="e.g. Landmine Squat" maxLength={80} autoComplete="off" enterKeyHint="done" />
        </Field>
        <div class="form-grid">
          <Field label="Main muscle">
            <Select value={f.muscle} onChange={v => set({ muscle: v })} options={MUSCLES.map(m => [m, MUSCLE_LABEL[m]] as const)} />
          </Field>
          <Field label="Equipment">
            <Select value={f.equipment} onChange={v => set({ equipment: v })} options={EQUIPMENT.map(k => [k, EQUIPMENT_LABEL[k]] as const)} />
          </Field>
        </div>
        <div class="stack stack-8">
          <span class="field__label">How a set is logged</span>
          <div class="chips">
            {MODES.map(m => <Chip key={m} pressed={f.mode === m} onClick={() => set({ mode: m })}>{MODE_LABEL[m]}</Chip>)}
          </div>
          <span class="field__hint">{MODE_HINT[f.mode]}</span>
        </div>
        <Field label="Coaching cues">
          <TextArea value={f.cues} onInput={v => set({ cues: v })} rows={3} placeholder="Set-up, what to feel, the mistake to watch for" maxLength={500} />
        </Field>
        <Field label="Demo video link" hint="Optional. A link you can open during a session." error={linkError}>
          <TextInput type="url" inputMode="url" value={f.link} onInput={v => { set({ link: v }); setLinkError(null); }} placeholder="https://" autoComplete="off" maxLength={300} />
        </Field>
      </form>
    </SheetFrame>
  );
}

/** Create a custom exercise, or edit one. Resolves with the saved exercise. */
export function openExerciseForm(opts: { exercise?: Exercise; name?: string } = {}): Promise<Exercise | undefined> {
  return openSheet<Exercise>(ctl => <ExerciseForm exercise={opts.exercise} name={opts.name} close={e => ctl.close(e)} />, { sticky: true });
}

// ------------------------------------------------------------------ pick

function ExercisePicker({ multi, close }: { multi: boolean; close: (r?: Exercise[]) => void }) {
  const [picked, setPicked] = useState<Exercise[]>([]);
  const pick = (e: Exercise) => {
    if (!multi) { close([e]); return; }
    setPicked(p => (p.some(x => x.id === e.id) ? p.filter(x => x.id !== e.id) : [...p, e]));
  };
  const create = async (name: string) => {
    const e = await openExerciseForm({ name });
    if (!e) return;
    if (multi) setPicked(p => [...p, e]); else close([e]);
  };
  return (
    <SheetFrame title={multi ? 'Add exercises' : 'Choose an exercise'} onClose={() => close()}
      foot={multi ? (
        <Button variant="primary" block disabled={!picked.length} onClick={() => close(picked)}>
          {picked.length ? `Add ${plural(picked.length, 'exercise')}` : 'Choose exercises to add'}
        </Button>
      ) : undefined}>
      <ExerciseBrowser order={multi ? picked.map(e => e.id) : undefined} onPick={pick} onInfo={e => openExerciseDetail(e)} onCreate={name => void create(name)} autoFocus />
    </SheetFrame>
  );
}

/** Choose from the exercise library. Pass `multi: true` to pick several at once; resolves with the chosen exercises in order. */
export function openExercisePicker(opts: { multi?: boolean } = {}): Promise<Exercise[] | undefined> {
  return openSheet<Exercise[]>(ctl => <ExercisePicker multi={opts.multi === true} close={r => ctl.close(r)} />, { tall: true });
}

// ------------------------------------------------------------------ detail

const DAY0 = '2020-01-01';

function topText(h: ExercisePoint, mode: ExMode, unit: 'kg' | 'lb'): string {
  if (mode === 'weight') return h.top?.w ? `${showLoad(h.top.w, unit)} ${unit} × ${h.top.r ?? 0}` : `${h.reps} reps`;
  if (mode === 'bodyweight') return h.top?.w ? `${h.reps} reps + ${showLoad(h.top.w, unit)} ${unit}` : plural(h.reps, 'rep');
  if (mode === 'time') return fmtClock(h.seconds);
  return `${fmtNum(round(h.seconds / 60, 1), 1)} min${h.top?.d ? ` · ${fmtNum(h.top.d, 2)} km` : ''}`;
}

function History({ ex, clientId }: { ex: Exercise; clientId: string }) {
  const unit = useStore(s => s.settings.weightUnit);
  const client = useStore(s => s.clients[clientId]);
  const cd = useStore(s => s.clientData[clientId]);
  useEffect(() => { void ensureClient(clientId).catch(() => { /* the profile shows the error */ }); }, [clientId]);
  const logs = useMemo(() => logsOf(cd), [cd?.workouts]);
  const hist = useMemo(() => exerciseHistory(logs, ex.id), [logs, ex.id]);
  const rec = cd?.records.byExercise[ex.id];
  const who = client ? firstName(client.name) : 'This client';

  const metric = (h: ExercisePoint) => (ex.mode === 'weight' ? round(kgTo(h.e1rm, unit), 1) : ex.mode === 'bodyweight' ? h.reps : h.seconds);
  const points = useMemo(() => {
    const byDay = new Map<number, number>();
    for (const h of hist) { const y = metric(h); if (y > 0) { const x = diffDays(DAY0, h.date); byDay.set(x, Math.max(byDay.get(x) ?? 0, y)); } }
    return Array.from(byDay, ([x, y]) => ({ x, y })).sort((a, b) => a.x - b.x);
  }, [hist, unit, ex.mode]);
  const chartTitle = ex.mode === 'weight' ? `Estimated one-rep max · ${unit}` : ex.mode === 'bodyweight' ? 'Most reps in a set' : ex.mode === 'time' ? 'Longest set' : 'Longest effort';
  const yFormat = (v: number) => (ex.mode === 'time' || ex.mode === 'cardio' ? fmtClock(v) : fmtNum(v, v % 1 ? 1 : 0));

  if (!cd || cd.status === 'loading') return <p class="t-small faint">Loading {who}'s history…</p>;
  if (!hist.length) {
    return (
      <div class="stack stack-8">
        <span class="eyebrow">{who}'s history</span>
        <p class="t-small muted">{who} has not logged this exercise yet.</p>
      </div>
    );
  }
  const bestSeconds = Math.max(0, ...hist.map(h => h.seconds));
  return (
    <div class="stack stack-16">
      <span class="eyebrow">{who}'s history</span>
      <div class="wb-stats">
        {ex.mode === 'weight' ? (
          <>
            <Stat small label="Best set" value={rec?.bestWeight ? showLoad(rec.bestWeight.v, unit) : '–'} unit={rec?.bestWeight ? `${unit} × ${rec.bestWeight.reps}` : undefined} />
            <Stat small label="Est. 1RM" value={rec?.bestE1rm ? showLoad(rec.bestE1rm.v, unit) : '–'} unit={rec?.bestE1rm ? unit : undefined} />
          </>
        ) : ex.mode === 'bodyweight' ? (
          <Stat small label="Most reps" value={fmtNum(rec?.bestReps?.v ?? Math.max(0, ...hist.map(h => h.reps)))} />
        ) : (
          <Stat small label={ex.mode === 'time' ? 'Longest set' : 'Longest effort'} value={fmtClock(rec?.bestTime?.v ?? bestSeconds)} />
        )}
        <Stat small label="Sessions" value={fmtNum(hist.length)} foot={`Last ${fmtDate(hist[hist.length - 1].date, 'short')}`} />
      </div>
      {points.length >= 2 ? (
        <div class="stack stack-8">
          <span class="t-small strong">{chartTitle}</span>
          <LineChart label={`${chartTitle} for ${ex.name}`} height={180}
            series={[{ id: 'best', label: ex.mode === 'weight' ? 'Est. 1RM' : 'Best', color: SERIES[0], points, area: true, dots: true }]}
            xFormat={x => fmtDate(addDays(DAY0, x), 'short')} yFormat={yFormat} />
        </div>
      ) : null}
      <div class="stack stack-4">
        <span class="t-small strong">Recent sessions</span>
        <div class="proposal__rows">
          {hist.slice(-6).reverse().map(h => (
            <div key={h.logId + h.date}>
              <span class="muted">{fmtDate(h.date, 'medium')}</span>
              <span class="num nowrap">{topText(h, ex.mode, unit)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ExerciseDetail({ exercise, clientId, close }: { exercise: Exercise; clientId?: string; close: () => void }) {
  const stored = useStore(s => s.customExercises[exercise.id]);
  const ex = stored ?? exercise;
  const mine = !!stored;
  const link = ex.link && /^https:\/\//i.test(ex.link) ? ex.link : null;

  const remove = async () => {
    if (await confirm({ title: `Delete “${ex.name}”?`, body: 'Workouts and logs that already use it keep it. It just leaves your exercise list.', danger: true })) {
      deleteCustomExercise(ex.id);
      toast('Exercise deleted', { action: { label: 'Undo', run: () => saveCustomExercise(ex) } });
      close();
    }
  };

  return (
    <SheetFrame title={ex.name} eyebrow={ex.custom ? 'Your exercise' : 'Exercise'} onClose={close}
      foot={mine ? (
        <>
          <IconBtn label="Delete exercise" variant="line" onClick={remove}><Trash2 size={18} /></IconBtn>
          <Button onClick={() => void openExerciseForm({ exercise: ex })}><Pencil size={16} />Edit exercise</Button>
        </>
      ) : undefined}>
      <div class="stack stack-20">
        <div class="stack stack-8">
          <div class="chips">
            <Badge tone="solid">{MUSCLE_LABEL[ex.muscle] ?? 'Other'}</Badge>
            <Badge>{EQUIPMENT_LABEL[ex.equipment] ?? 'Other'}</Badge>
            <Badge tone="line">{MODE_LABEL[ex.mode]}</Badge>
          </div>
          {ex.secondary.length ? <span class="t-small muted">Also works {ex.secondary.map(m => (MUSCLE_LABEL[m] ?? m).toLowerCase()).join(', ')}</span> : null}
        </div>
        {ex.cues ? (
          <div class="wb-cues">
            <span class="eyebrow">How to coach it</span>
            <p class="prewrap">{ex.cues}</p>
          </div>
        ) : mine ? <p class="t-small faint">No coaching cues yet. Add them with Edit.</p> : null}
        {link ? <a class="btn btn--soft" href={link} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />Open the demo video</a> : null}
        {clientId ? <History ex={ex} clientId={clientId} /> : null}
      </div>
    </SheetFrame>
  );
}

/** Show one exercise. With a client id the sheet adds that client's history for the lift. */
export function openExerciseDetail(exercise: Exercise, clientId?: string): void {
  void openSheet(ctl => <ExerciseDetail exercise={exercise} clientId={clientId} close={() => ctl.close()} />);
}
