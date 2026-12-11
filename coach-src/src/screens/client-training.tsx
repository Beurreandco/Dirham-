/**
 * A client's Training tab: the plan they are on, how steadily they train, every logged workout and their personal records.
 * Also home to the sheets other screens open: one logged workout in detail, and "what are we doing today" before a session starts.
 */

import '../styles/live.css';
import type { ComponentChildren, VNode } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  ArrowLeftRight, BookmarkPlus, CalendarPlus, Check, ChevronDown, ChevronRight, Copy, Dumbbell, Pencil, Play, Plus, Repeat, Sparkles, Trash2, Trophy,
} from 'lucide-preact';
import { getExercise } from '../data/library';
import { logTotals, nextPlanDay, planEndDate, planProgress, weekStreak, weeklyCounts } from '../lib/calc';
import { addDays, fmtDate, fmtDuration, fmtMonth, fmtTime, monthKey, nowISO, relDay, relDayLower, today, type ISODate } from '../lib/dates';
import { fmtCompact, fmtNum, kgTo, matches, plural, showLoad, sum, uid } from '../lib/util';
import { deleteWorkoutLog, readDraft, saveTemplate, updateWorkoutLog } from '../store/actions';
import { logsOf } from '../store/selectors';
import { ensureAllWorkouts, ensureClient, getState, navigate, useStore } from '../store/store';
import type { Client, ClientData, ExerciseRecord, PR, PlanDay, Session, WorkoutItem, WorkoutLog, WorkoutTemplate } from '../store/types';
import { AiOnly, copyText, openBrief } from '../ui/ai-ui';
import { BarChart } from '../ui/charts';
import { Badge, Banner, Button, Card, Empty, Field, Loading, NumInput, Ring, SearchBox, SecHead, Select, Stat, TextArea, TextInput, cx } from '../ui/kit';
import { Sprig, Weights } from '../ui/motifs';
import { SheetFrame, closeAllSheets, confirm, openSheet, toast } from '../ui/overlays';
import { startSession, type StartOptions } from './live';
import { draftTotals, fmtSecs, itemsFromLog, logSummary, recordLabel, setLabel, targetLine, type WU } from './live-shared';
import { openAssignProgram, openExerciseDetail, openPlanEditor } from './workout-editor';

const WEEKS = 12;
/** Months of history shown before "Show earlier workouts" is pressed, and how many each press adds. */
const FIRST_MONTHS = 2;
const MORE_MONTHS = 3;
const FIRST_RECORDS = 6;

const firstOf = (name: string): string => name.trim().split(/\s+/)[0] || name;
const dayLetter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));
const setsIn = (items: WorkoutItem[]): number => items.reduce((n, it) => n + Math.max(1, it.sets || 1), 0);
const itemsLine = (items: WorkoutItem[]): string => (items.length ? `${plural(items.length, 'exercise')} · ${plural(setsIn(items), 'set')}` : 'No exercises yet');
/** A date with its weekday, and the year when it is not this one. */
const fullDate = (d: ISODate): string => `${fmtDate(d, 'long')}${d.slice(0, 4) !== today().slice(0, 4) ? ' ' + d.slice(0, 4) : ''}`;

function findLog(cd: ClientData | undefined, id: string): WorkoutLog | undefined {
  if (!cd) return undefined;
  for (const month of Object.values(cd.workouts)) if (month[id]) return month[id];
  return undefined;
}

/** A logged workout's totals on one line: "18 sets · 4,320 kg · 55 min". */
function logLine(l: WorkoutLog, u: WU): string {
  const parts = [plural(l.setsDone, 'set')];
  if (l.volumeKg) parts.push(`${fmtCompact(kgTo(l.volumeKg, u))} ${u}`);
  if (l.minutes) parts.push(fmtDuration(l.minutes));
  return parts.join(' · ');
}

/** What to start when a logged workout is done again: its exercises as they were logged, still tied to its plan day if that day exists. */
function repeatOptions(log: WorkoutLog): StartOptions {
  const day = log.planDayId ? getState().clientData[log.clientId]?.plan?.days.find(d => d.id === log.planDayId) : undefined;
  return { items: itemsFromLog(log.items), name: log.name, ...(day ? { planDay: day } : {}) };
}

function prLine(p: PR, u: WU): string {
  if (p.kind === 'weight') return `${p.name} · ${showLoad(p.value, u)} ${u} × ${p.reps ?? 1}`;
  if (p.kind === 'e1rm') return `${p.name} · estimated one-rep max ${showLoad(p.value, u)} ${u}`;
  if (p.kind === 'reps') return `${p.name} · ${plural(p.value, 'rep')}`;
  return `${p.name} · ${fmtSecs(p.value)}`;
}

// ------------------------------------------------------------------ one plan day, before starting it

function DaySheet({ client, day, letter, close }: { client: Client; day: PlanDay; letter: string; close: () => void }) {
  const u = useStore(s => s.settings.weightUnit);
  return (
    <SheetFrame title={day.name} eyebrow={`${client.name} · day ${letter}`} onClose={close}
      foot={day.items.length ? <Button variant="primary" block onClick={() => { startSession(client.id, { planDay: day }); close(); }}><Play size={16} />Start this day</Button> : undefined}>
      {day.note?.trim() ? <p class="tr-quote">{day.note.trim()}</p> : null}
      {day.items.length ? (
        <Card flush>
          <div class="list">
            {day.items.map((it, i) => {
              const linked = !!it.group && (day.items[i - 1]?.group === it.group || day.items[i + 1]?.group === it.group);
              return (
                <div key={it.id} class="row tr-item">
                  <span class="live-idx">{i + 1}</span>
                  <span class="row__body">
                    <span class="row__title">{it.name}</span>
                    <span class="row__sub">{targetLine(it, it.mode, u)}</span>
                    {it.note?.trim() ? <span class="t-small faint">{it.note.trim()}</span> : null}
                  </span>
                  {linked ? <Badge tone="line">Superset</Badge> : null}
                </div>
              );
            })}
          </div>
        </Card>
      ) : (
        <Empty art={<Weights />} title="No exercises in this day yet" action={<Button variant="primary" onClick={() => { close(); openPlanEditor(client); }}><Pencil size={16} />Edit plan</Button>}>
          Add exercises to this day in the plan, then start it from here.
        </Empty>
      )}
    </SheetFrame>
  );
}

function openDayPreview(client: Client, day: PlanDay, letter: string): void {
  void openSheet(ctl => <DaySheet client={client} day={day} letter={letter} close={() => ctl.close()} />);
}

// ------------------------------------------------------------------ logging a workout after the fact

function PastSheet({ client, close }: { client: Client; close: () => void }) {
  const cd = useStore(s => s.clientData[client.id]) as ClientData | undefined;
  const templates = useStore(s => s.templates);
  const yesterday = addDays(today(), -1);
  const [date, setDate] = useState<ISODate>(yesterday);
  const [what, setWhat] = useState('');
  useEffect(() => { void ensureClient(client.id).catch(() => {}); }, [client.id]);
  const days = cd?.plan?.days ?? [];
  const library = useMemo(() => Object.values(templates).sort((a, b) => a.name.localeCompare(b.name)), [templates]);
  const options: [string, string][] = [
    ['', 'Start empty and add exercises'],
    ...days.map((d): [string, string] => [`d:${d.id}`, `Plan · ${d.name}`]),
    ...library.map((t): [string, string] => [`t:${t.id}`, `Library · ${t.name}`]),
  ];
  const valid = !!date && date <= yesterday;
  const same = useMemo(() => (valid ? logsOf(cd).filter(l => l.date === date) : []), [cd?.workouts, date, valid]);
  const go = () => {
    if (!valid) return;
    const day = what.startsWith('d:') ? days.find(d => d.id === what.slice(2)) : undefined;
    const tpl = what.startsWith('t:') ? templates[what.slice(2)] : undefined;
    startSession(client.id, { date, ...(day ? { planDay: day } : tpl ? { template: tpl } : {}) });
    close();
  };
  return (
    <SheetFrame title="Log a past workout" eyebrow={client.name} onClose={close}
      foot={<Button variant="primary" block disabled={!valid} onClick={go}>Continue</Button>}>
      <div class="stack stack-16">
        <Field label="Date" error={date && !valid ? 'Pick a day before today. For today, start a session instead.' : null}
          hint={same.length ? `Already logged that day: ${same.map(l => l.name).join(', ')}.` : 'The day the workout was done.'}>
          <TextInput type="date" value={date} max={yesterday} onInput={setDate} />
        </Field>
        <Field label="Workout">
          <Select value={what} onChange={setWhat} options={options} />
        </Field>
        <p class="t-small muted">Next you tick the sets that were done. A past workout has no clock and no rest timer.</p>
      </div>
    </SheetFrame>
  );
}

function openLogPast(client: Client): void {
  void openSheet(ctl => <PastSheet client={client} close={() => ctl.close()} />);
}

// ------------------------------------------------------------------ the tab

export function ClientTraining({ client }: { client: Client }): VNode {
  const cd = useStore(s => s.clientData[client.id]) as ClientData | undefined;
  const u = useStore(s => s.settings.weightUnit);
  const customExercises = useStore(s => s.customExercises);
  const logs = useMemo(() => logsOf(cd), [cd?.workouts]);
  const plan = cd?.plan ?? null;
  const prog = planProgress(plan);
  const nextDay = useMemo(() => nextPlanDay(plan, logs), [plan, logs]);
  const draft = cd?.status === 'ready' ? readDraft(client.id) : null;
  const first = firstOf(client.name);
  const [shown, setShown] = useState(FIRST_MONTHS);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [allRecords, setAllRecords] = useState(false);

  // consistency: rolling seven-day blocks ending today
  const on = today();
  const dates = useMemo(() => logs.map(l => l.date), [logs]);
  const counts = useMemo(() => weeklyCounts(dates, WEEKS, on), [dates, on]);
  const streak = useMemo(() => weekStreak(dates, on), [dates, on]);
  const bars = counts.map((n, i) => {
    const to = addDays(on, -(WEEKS - 1 - i) * 7), from = addDays(to, -6);
    return { key: from, label: fmtDate(from, 'short'), value: n, tip: i === WEEKS - 1 ? 'Last 7 days' : `${fmtDate(from, 'short')} – ${fmtDate(to, 'short')}` };
  });
  const planned = plan && prog && !prog.ended && !prog.upcoming ? (plan.weekdays ?? []).length || plan.days.length : 0;

  // history, newest month first
  const months = useMemo(() => {
    const out: { key: string; logs: WorkoutLog[]; volumeKg: number }[] = [];
    for (const l of logs) {
      const k = monthKey(l.date);
      let m = out[out.length - 1];
      if (!m || m.key !== k) { m = { key: k, logs: [], volumeKg: 0 }; out.push(m); }
      m.logs.push(l);
      m.volumeKg += l.volumeKg || 0;
    }
    return out;
  }, [logs]);
  const canShowMore = shown < months.length || (!!cd && !cd.allWorkouts);
  const showMore = async () => {
    if (shown < months.length) { setShown(n => n + MORE_MONTHS); return; }
    setLoadingOlder(true);
    try { await ensureAllWorkouts(client.id); setShown(n => n + MORE_MONTHS); }
    catch { toast('Earlier workouts could not be loaded. Try again.', { tone: 'bad' }); }
    finally { setLoadingOlder(false); }
  };

  // personal records, the most recent first
  const records = useMemo(() => {
    const out: { id: string; rec: ExerciseRecord; main: string; sub: string; date: ISODate | '' }[] = [];
    for (const [id, rec] of Object.entries(cd?.records.byExercise ?? {})) {
      const label = recordLabel(rec, u);
      if (label) out.push({ id, rec, ...label });
    }
    return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.rec.name.localeCompare(b.rec.name)));
  }, [cd?.records, u]);
  const showExercise = (id: string) => {
    const ex = getExercise(id, customExercises);
    if (ex) openExerciseDetail(ex, client.id); else toast('This exercise is no longer in your library');
  };

  return (
    <div class="tr">
      {draft ? (
        <Banner tone="good" icon={<Play size={18} />} class="tr-resume">
          <div class="rowx rowx-12 rowx--between">
            <span><span class="strong">Session in progress</span><br /><span class="t-small">{draft.name} · {plural(draftTotals(draft.items).done, 'set')} done</span></span>
            <Button size="sm" variant="primary" class="tr-tap" onClick={() => navigate({ page: 'live', id: client.id })}>Resume</Button>
          </div>
        </Banner>
      ) : null}

      <div class="tr-col">
        <section class="tr-plan stack stack-12">
          <SecHead title="Plan" />
          {plan && prog ? (
            <Card class="stack stack-16">
              <div class="tr-planhead">
                <div class="stack stack-4">
                  <span class="eyebrow">{prog.upcoming ? `Starts ${relDayLower(plan.startDate)}` : prog.ended ? 'Plan finished' : `Week ${prog.week} of ${plan.weeks}`}</span>
                  <h3 class="display t-h2 clamp-2">{plan.name}</h3>
                  <span class="t-small muted">
                    {prog.ended ? `Ended ${fmtDate(planEndDate(plan))}` : `${fmtDate(plan.startDate)} to ${fmtDate(planEndDate(plan))} · ${plural(prog.daysLeft, 'day')} left`}
                  </span>
                </div>
                <Ring value={prog.pct} max={1} size={58} stroke={5} label="Plan progress"><span class="num strong t-small">{Math.round(prog.pct * 100)}%</span></Ring>
              </div>
              {plan.note?.trim() ? <p class="t-small muted prewrap">{plan.note.trim()}</p> : null}
              {plan.days.length ? (
                <div class="tr-days">
                  {plan.days.map((d, i) => {
                    const isNext = !prog.ended && nextDay?.id === d.id;
                    const last = logs.find(l => l.planDayId === d.id && l.date >= plan.startDate);
                    return (
                      <div key={d.id} class={cx('tr-day', isNext && 'tr-day--next')}>
                        <button type="button" class="tr-day__main" onClick={() => openDayPreview(client, d, dayLetter(i))} aria-label={`${d.name}. See the exercises`}>
                          <span class="tr-letter" aria-hidden="true">{dayLetter(i)}</span>
                          <span class="row__body">
                            <span class="row__title">{d.name}</span>
                            <span class="row__sub">{isNext ? 'Next up · ' : ''}{plural(d.items.length, 'exercise')}{last ? ` · last ${relDayLower(last.date)}` : isNext ? '' : ' · not done yet'}</span>
                          </span>
                        </button>
                        <Button size="sm" variant={isNext ? 'primary' : 'soft'} class="tr-go" aria-label={`Start ${d.name}`} onClick={() => startSession(client.id, { planDay: d })}><Play size={14} />Start</Button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p class="muted t-small">This plan has no training days yet. Edit the plan to add the first one.</p>
              )}
              <div class="tr-planfoot">
                <Button onClick={() => openPlanEditor(client)}><Pencil size={15} />Edit plan</Button>
                <Button variant={prog.ended ? 'primary' : 'ghost'} onClick={() => void openAssignProgram(client)}><ArrowLeftRight size={15} />{prog.ended ? 'Assign a new plan' : 'Change plan'}</Button>
              </div>
            </Card>
          ) : (
            <Card>
              <Empty art={<Weights />} title="No plan yet" action={(
                <div class="tr-emptyact">
                  <Button variant="primary" onClick={() => void openAssignProgram(client)}><Plus size={16} />Assign a plan</Button>
                  <Button onClick={() => openStartPicker(client)}><Play size={16} />Start a one-off session</Button>
                </div>
              )}>
                Assign a program from your library and {first}'s training days show up here, ready to start.
              </Empty>
            </Card>
          )}
        </section>

        <section class="tr-history stack stack-12">
          <SecHead title="History" action={<Button size="sm" variant="soft" class="tr-tap" onClick={() => openLogPast(client)}><CalendarPlus size={15} />Log a past workout</Button>} />
          {months.length ? (
            <>
              {months.slice(0, shown).map(m => (
                <div key={m.key} class="stack stack-12">
                  <div class="tr-month">
                    <h3 class="t-h4 strong">{fmtMonth(m.key)}</h3>
                    <span class="t-small faint num">{plural(m.logs.length, 'workout')}{m.volumeKg ? ` · ${fmtCompact(kgTo(m.volumeKg, u))} ${u}` : ''}</span>
                  </div>
                  <Card flush>
                    <div class="list">
                      {m.logs.map(l => (
                        <button key={l.id} type="button" class="row row--click" onClick={() => openLogDetail(l)}>
                          <span class="tr-date" aria-hidden="true"><span class="display tr-date__d num">{fmtDate(l.date, 'day')}</span><span class="tr-date__w">{fmtDate(l.date, 'dowShort')}</span></span>
                          <span class="row__body">
                            <span class="row__title"><span class="sr-only">{fmtDate(l.date, 'long')}: </span>{l.name}</span>
                            <span class="row__sub num">{logLine(l, u)}</span>
                          </span>
                          {l.prs.length ? <Badge tone="good"><Trophy size={12} /><span class="sr-only">Personal records: </span>{l.prs.length}</Badge> : null}
                          <ChevronRight size={18} class="faint no-shrink" />
                        </button>
                      ))}
                    </div>
                  </Card>
                </div>
              ))}
              {canShowMore ? <Button block busy={loadingOlder} onClick={() => void showMore()}>{loadingOlder ? 'Loading earlier workouts' : <><ChevronDown size={16} />Show earlier workouts</>}</Button> : null}
            </>
          ) : canShowMore ? (
            <Card sunk class="stack stack-12">
              <p class="muted">Nothing logged in the last year.</p>
              <Button busy={loadingOlder} onClick={() => void showMore()}>Show earlier workouts</Button>
            </Card>
          ) : (
            <Card>
              <Empty art={<Weights />} title="No workouts yet" action={<Button variant="primary" onClick={() => openStartPicker(client)}><Play size={16} />Start a session</Button>}>
                Every session you log with {first} lands here with its sets, load lifted and personal records.
              </Empty>
            </Card>
          )}
        </section>
      </div>

      <div class="tr-col">
        <section class="tr-chart stack stack-12">
          <SecHead title="Consistency" action={<span class="t-small faint">Last {WEEKS} weeks</span>} />
          <Card class="stack stack-16">
            <div class="tr-stats">
              <Stat small label="7 days" value={counts[WEEKS - 1]} foot={counts[WEEKS - 1] === 1 ? 'workout' : 'workouts'} />
              <Stat small label="Streak" value={streak} foot={streak === 1 ? 'week running' : 'weeks running'} />
              <Stat small label="Average" value={fmtNum(sum(counts) / WEEKS, 1)} foot="a week" />
            </div>
            <BarChart label="Workouts" height={150} bars={bars} yFormat={v => (Number.isInteger(v) ? String(v) : '')}
              target={planned ? { y: planned, label: `Plan: ${planned} a week` } : null}
              empty={<span class="t-small faint">No workouts in the last {WEEKS} weeks.</span>} />
          </Card>
        </section>

        <section class="tr-records stack stack-12">
          <SecHead title="Personal records" />
          {records.length ? (
            <Card flush>
              <div class="list">
                {(allRecords ? records : records.slice(0, FIRST_RECORDS)).map(r => (
                  <button key={r.id} type="button" class="row row--click tr-rec" onClick={() => showExercise(r.id)}>
                    <span class="row__body">
                      <span class="row__title">{r.rec.name}</span>
                      <span class="row__sub">{r.sub || `Logged ${plural(r.rec.count, 'time')}`}</span>
                    </span>
                    <span class="tr-best">
                      <span class="num">{r.main}</span>
                      {r.date ? <span class="tr-best__when">{relDay(r.date)}</span> : null}
                    </span>
                    <ChevronRight size={18} class="faint no-shrink" />
                  </button>
                ))}
              </div>
              {records.length > FIRST_RECORDS ? (
                <button type="button" class="tr-more" aria-expanded={allRecords ? 'true' : 'false'} onClick={() => setAllRecords(v => !v)}>
                  {allRecords ? 'Show fewer' : `Show all ${records.length} records`}
                </button>
              ) : null}
            </Card>
          ) : (
            <Card sunk><p class="muted">No records yet. The best lift, most reps or longest hold for each exercise shows up here once it has been logged.</p></Card>
          )}
        </section>

        <AiOnly>
          <section class="tr-ai stack stack-12">
            <SecHead title="Assistant" />
            <button type="button" class="card card--click tr-aibtn" onClick={() => openBrief(client, 'next')}>
              <span class="row__icon"><Sparkles size={18} /></span>
              <span class="row__body">
                <span class="row__title">Plan the next session</span>
                <span class="row__sub">From the plan, recent workouts and your notes</span>
              </span>
              <ChevronRight size={18} class="faint no-shrink" />
            </button>
          </section>
        </AiOnly>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ one logged workout

function LogEdit({ log, close }: { log: WorkoutLog; close: () => void }) {
  const on = today();
  const [f, setF] = useState({ name: log.name, date: log.date, minutes: log.minutes ?? null, effort: log.effort ?? null, note: log.note ?? '' });
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof f>) => setF(p => ({ ...p, ...patch }));
  const okDate = !!f.date && f.date <= on;
  const save = async () => {
    if (busy || !okDate) return;
    setBusy(true);
    try {
      await updateWorkoutLog(log, { name: f.name.trim() || log.name, date: f.date, minutes: f.minutes, effort: f.effort, note: f.note.trim() });
      toast('Workout updated');
      close();
    } catch {
      toast('The change could not be saved. Try again.', { tone: 'bad' });
      setBusy(false);
    }
  };
  return (
    <SheetFrame title="Edit workout details" eyebrow={fullDate(log.date)} onClose={close}
      foot={<><Button onClick={close}>Cancel</Button><Button variant="primary" block busy={busy} disabled={!okDate} onClick={() => void save()}>Save</Button></>}>
      <div class="stack stack-16">
        <Field label="Workout name"><TextInput value={f.name} onInput={v => set({ name: v })} maxLength={80} /></Field>
        <div class="form-grid">
          <Field label="Date" error={okDate ? null : 'Pick today or an earlier day.'}><TextInput type="date" value={f.date} max={on} onInput={v => set({ date: v })} /></Field>
          <Field label="Duration"><NumInput value={f.minutes} onChange={v => set({ minutes: v })} suffix="min" dp={0} min={1} max={600} /></Field>
        </div>
        <Field label="Effort" hint="Optional. From 1 (very easy) to 10 (all out).">
          <NumInput value={f.effort} onChange={v => set({ effort: v == null ? null : Math.round(v) })} suffix="of 10" dp={0} min={1} max={10} />
        </Field>
        <Field label="Coach note">
          <TextArea value={f.note} onInput={v => set({ note: v })} rows={3} maxLength={1200} placeholder="What went well, what to change next time…" />
        </Field>
      </div>
    </SheetFrame>
  );
}

function LogSheet({ log, close }: { log: WorkoutLog; close: () => void }) {
  // Follow the stored copy, so an edit made from this sheet shows at once.
  const stored = useStore(s => findLog(s.clientData[log.clientId], log.id));
  const cur = stored ?? log;
  const client = useStore(s => s.clients[log.clientId]) as Client | undefined;
  const u = useStore(s => s.settings.weightUnit);
  const customExercises = useStore(s => s.customExercises);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const totals = useMemo(() => logTotals(cur.items), [cur.items]);
  const who = client?.name ?? 'Client';

  const figures: { label: string; value: ComponentChildren; unit?: string }[] = [{ label: 'Sets', value: totals.setsDone }];
  if (totals.volumeKg) figures.push({ label: 'Lifted', value: fmtCompact(kgTo(totals.volumeKg, u)), unit: u });
  if (cur.minutes) figures.push({ label: 'Time', value: Math.round(cur.minutes), unit: 'min' });
  if (cur.effort) figures.push({ label: 'Effort', value: cur.effort, unit: 'of 10' });

  const showExercise = (id: string) => {
    const ex = getExercise(id, customExercises);
    if (ex) openExerciseDetail(ex, cur.clientId); else toast('This exercise is no longer in your library');
  };
  const repeat = () => { startSession(cur.clientId, repeatOptions(cur)); close(); };
  const toLibrary = () => {
    const now = nowISO();
    const t: WorkoutTemplate = { id: uid(), name: cur.name, note: '', tags: [], minutes: cur.minutes ? Math.round(cur.minutes) : null, items: itemsFromLog(cur.items), createdAt: now, updatedAt: now };
    saveTemplate(t);
    setSaved(true);
    toast(`${cur.name} is now in your library`, { action: { label: 'Open library', run: () => { closeAllSheets(); navigate({ page: 'library' }); } } });
  };
  const edit = () => void openSheet(ctl => <LogEdit log={cur} close={() => ctl.close()} />, { sticky: true });
  const copy = () => void copyText(logSummary(cur, who, u), 'Summary copied');
  const remove = async () => {
    const ok = await confirm({
      title: 'Delete this workout?', confirm: 'Delete', danger: true,
      body: `${cur.name} on ${fullDate(cur.date)} comes out of ${firstOf(who)}'s history, and personal records are worked out again without it.`,
    });
    if (!ok) return;
    setBusy(true);
    try { await deleteWorkoutLog(cur); toast('Workout deleted'); close(); }
    catch { toast('The workout could not be deleted. Try again.', { tone: 'bad' }); setBusy(false); }
  };

  return (
    <SheetFrame title={cur.name} eyebrow={`${who} · ${fullDate(cur.date)}`} onClose={close}
      foot={cur.items.length ? <Button variant="primary" block disabled={busy} onClick={repeat}><Repeat size={16} />Repeat this workout</Button> : undefined}>
      <div class={cx('tr-figures', `tr-figures--${figures.length}`)}>
        {figures.map(f => <Stat key={f.label} small label={f.label} value={f.value} unit={f.unit} />)}
      </div>

      {cur.prs.length ? (
        <Banner tone="good" icon={<Trophy size={18} />}>
          <span class="strong">{plural(cur.prs.length, 'personal record')}</span>
          <span class="tr-prs">{cur.prs.map((p, i) => <span key={i}>{prLine(p, u)}</span>)}</span>
        </Banner>
      ) : null}

      {cur.items.length ? (
        <Card>
          {cur.items.map((it, i) => {
            const startsSuperset = !!it.group && cur.items[i - 1]?.group !== it.group && cur.items[i + 1]?.group === it.group;
            const target = it.target ? targetLine(it.target, it.mode, u, false) : '';
            return (
              <div key={it.id} class="tr-ex">
                {startsSuperset ? <span class="eyebrow">Superset</span> : null}
                <button type="button" class="tr-ex__name" onClick={() => showExercise(it.exerciseId)} aria-label={`${it.name}. How to do it and history`}>
                  <span class="strong grow">{it.name}</span>
                  <ChevronRight size={16} class="faint no-shrink" />
                </button>
                {target ? <span class="t-small faint">Planned {target}</span> : null}
                <div class="tr-sets">
                  {it.sets.map((s, si) => (
                    <div key={si} class="tr-setline">
                      <span class="tr-setline__n">{si + 1}</span>
                      <span class="num">{setLabel(it.mode, s, u)}</span>
                      {s.pr ? <Badge tone="good"><Trophy size={12} />Record</Badge> : s.rpe ? <span class="t-small faint num">RPE {s.rpe}</span> : <span />}
                    </div>
                  ))}
                </div>
                {it.note?.trim() ? <p class="tr-quote">{it.note.trim()}</p> : null}
              </div>
            );
          })}
        </Card>
      ) : (
        <Card sunk><p class="muted">No sets were saved with this workout.</p></Card>
      )}

      {cur.note?.trim() ? (
        <div class="stack stack-6">
          <span class="eyebrow">Coach note</span>
          <p class="tr-quote">{cur.note.trim()}</p>
        </div>
      ) : null}

      <div class="menu-list tr-actions">
        {cur.items.length ? (
          <button type="button" class="menu-item" disabled={saved} onClick={toLibrary}>
            {saved ? <Check size={18} /> : <BookmarkPlus size={18} />}<span class="grow">{saved ? 'Saved to your library' : 'Save as a library workout'}</span>
          </button>
        ) : null}
        <button type="button" class="menu-item" onClick={edit}><Pencil size={18} /><span class="grow">Edit the date, name or note</span></button>
        <button type="button" class="menu-item" onClick={copy}><Copy size={18} /><span class="grow">Copy a text summary</span></button>
        <button type="button" class="menu-item menu-item--danger" disabled={busy} onClick={() => void remove()}><Trash2 size={18} /><span class="grow">{busy ? 'Deleting' : 'Delete this workout'}</span></button>
      </div>
    </SheetFrame>
  );
}

/** Show one logged workout with everything that can be done with it. The log carries its client's id. */
export function openLogDetail(log: WorkoutLog): void {
  void openSheet(ctl => <LogSheet log={log} close={() => ctl.close()} />);
}

// ------------------------------------------------------------------ choosing what to start

function PickRow({ icon, title, sub, end, onClick }: { icon: ComponentChildren; title: string; sub?: string; end?: ComponentChildren; onClick: () => void }) {
  return (
    <button type="button" class="row row--click" onClick={onClick}>
      {icon}
      <span class="row__body">
        <span class="row__title">{title}</span>
        {sub ? <span class="row__sub">{sub}</span> : null}
      </span>
      {end}
      <Play size={16} class="faint no-shrink" />
    </button>
  );
}

function StartSheet({ client, session, close }: { client: Client; session?: Session; close: () => void }) {
  const cd = useStore(s => s.clientData[client.id]) as ClientData | undefined;
  const templates = useStore(s => s.templates);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const load = () => { setFailed(false); ensureClient(client.id).catch(() => setFailed(true)); };
  useEffect(load, [client.id]);
  const ready = cd?.status === 'ready';
  const logs = useMemo(() => logsOf(cd), [cd?.workouts]);
  const plan = ready ? cd?.plan ?? null : null;
  const prog = planProgress(plan);
  const nextDay = useMemo(() => nextPlanDay(plan, logs), [plan, logs]);
  const draft = ready ? readDraft(client.id) : null;
  const last = logs[0];
  // Library workouts can come from the assistant or a restored backup, so do not trust their optional parts to be there.
  const library = useMemo(() => Object.values(templates).filter(t => !!t && Array.isArray(t.items)).sort((a, b) => a.name.localeCompare(b.name)), [templates]);
  const found = q.trim() ? library.filter(t => matches(`${t.name} ${(t.tags ?? []).join(' ')} ${t.items.map(i => i.name).join(' ')}`, q)) : library;
  const first = firstOf(client.name);

  const go = (opts: StartOptions) => { startSession(client.id, session ? { ...opts, session } : opts); close(); };

  // What the session was booked for comes first; otherwise the next day of the plan.
  const bookedDay = session?.planDayId ? plan?.days.find(d => d.id === session.planDayId) : undefined;
  const bookedTemplate = !bookedDay && session?.templateId ? templates[session.templateId] : undefined;
  const lead: { eyebrow: string; title: string; sub: string; opts: StartOptions } | null =
    bookedDay ? { eyebrow: 'Booked for this session', title: bookedDay.name, sub: itemsLine(bookedDay.items), opts: { planDay: bookedDay } }
      : bookedTemplate ? { eyebrow: 'Booked for this session', title: bookedTemplate.name, sub: itemsLine(bookedTemplate.items), opts: { template: bookedTemplate } }
        : plan && prog && nextDay && !prog.ended ? { eyebrow: prog.upcoming ? 'First day of the plan' : `Next in plan · week ${prog.week} of ${plan.weeks}`, title: nextDay.name, sub: itemsLine(nextDay.items), opts: { planDay: nextDay } }
          : null;
  const leadDayId = lead?.opts.planDay?.id;
  const otherDays = (plan?.days ?? []).map((d, i) => ({ d, i })).filter(x => x.d.id !== leadDayId);

  return (
    <SheetFrame title="Start a session" eyebrow={session ? `${client.name} · booked ${relDayLower(session.date)}, ${fmtTime(session.time)}` : client.name} onClose={close}>
      {failed ? (
        <Banner tone="bad">{first}'s plan and history could not be loaded. <button type="button" class="linkish" onClick={load}>Try again</button></Banner>
      ) : !ready ? <Loading label="Getting the plan" /> : (
        <>
          {draft ? (
            <Banner tone="good" icon={<Play size={18} />}>
              <div class="rowx rowx-12 rowx--between">
                <span><span class="strong">{draft.name} is in progress</span><br /><span class="t-small">{plural(draftTotals(draft.items).done, 'set')} done so far</span></span>
                <Button size="sm" variant="primary" class="tr-tap" onClick={() => { closeAllSheets(); navigate({ page: 'live', id: client.id }); }}>Resume</Button>
              </div>
            </Banner>
          ) : null}

          {lead ? (
            <button type="button" class="tr-pick" onClick={() => go(lead.opts)}>
              <Sprig class="tr-pick__motif" />
              <span class="tr-pick__body">
                <span class="eyebrow">{lead.eyebrow}</span>
                <span class="display t-h2">{lead.title}</span>
                <span class="t-small">{lead.sub}</span>
              </span>
              <span class="tr-pick__go" aria-hidden="true"><Play size={20} /></span>
            </button>
          ) : null}

          {otherDays.length ? (
            <section class="stack stack-8">
              <span class="eyebrow">{leadDayId ? 'Other plan days' : prog?.ended ? `From ${plan?.name ?? 'the plan'}, which has finished` : 'Plan days'}</span>
              <Card flush>
                <div class="list">
                  {otherDays.map(({ d, i }) => (
                    <PickRow key={d.id} icon={<span class="tr-letter" aria-hidden="true">{dayLetter(i)}</span>} title={d.name} sub={itemsLine(d.items)}
                      end={leadDayId && nextDay?.id === d.id && !prog?.ended ? <Badge tone="line">Next in plan</Badge> : undefined} onClick={() => go({ planDay: d })} />
                  ))}
                </div>
              </Card>
            </section>
          ) : null}

          {!plan ? (
            <Card sunk class="rowx rowx-12 rowx--between">
              <span class="t-small muted">{first} has no plan yet, so there are no plan days to pick from.</span>
              <Button size="sm" variant="soft" class="tr-tap no-shrink" onClick={() => { close(); void openAssignProgram(client); }}>Assign a plan</Button>
            </Card>
          ) : null}

          <section class="stack stack-8">
            <span class="eyebrow">{lead || otherDays.length ? 'Something else' : 'Ways to start'}</span>
            <Card flush>
              <div class="list">
                {last ? (
                  <PickRow icon={<span class="row__icon"><Repeat size={18} /></span>} title="Repeat the last workout" sub={`${last.name} · ${relDayLower(last.date)}`} onClick={() => go(repeatOptions(last))} />
                ) : null}
                <PickRow icon={<span class="row__icon"><Plus size={18} /></span>} title="Empty session" sub="Add exercises as you go" onClick={() => go({ items: [] })} />
              </div>
            </Card>
          </section>

          <section class="stack stack-8">
            <span class="eyebrow">Your library</span>
            {library.length > 4 ? <SearchBox value={q} onInput={setQ} placeholder="Search your workouts" /> : null}
            {found.length ? (
              <Card flush>
                <div class="list">
                  {found.map(t => (
                    <PickRow key={t.id} icon={<span class="row__icon"><Dumbbell size={18} /></span>} title={t.name}
                      sub={[itemsLine(t.items), t.minutes ? fmtDuration(t.minutes) : '', (t.tags ?? []).slice(0, 2).join(', ')].filter(Boolean).join(' · ')} onClick={() => go({ template: t })} />
                  ))}
                </div>
              </Card>
            ) : library.length ? (
              <Card sunk><p class="muted">No workout in your library matches “{q.trim()}”.</p></Card>
            ) : (
              <Card sunk><p class="muted">Your library has no workouts yet. Open a logged workout and save it to the library, or build one on the Library page.</p></Card>
            )}
          </section>

          {!session ? (
            <button type="button" class="linkrow tr-pastlink" onClick={() => { close(); openLogPast(client); }}>
              <CalendarPlus size={16} />Log a workout from an earlier day instead<ChevronRight size={16} />
            </button>
          ) : null}
        </>
      )}
    </SheetFrame>
  );
}

/** Ask what today's session will be, then open the live screen. Pass the booking when it starts from the calendar. */
export function openStartPicker(client: Client, session?: Session): void {
  void openSheet(ctl => <StartSheet client={client} session={session} close={() => ctl.close()} />, { tall: true });
}
