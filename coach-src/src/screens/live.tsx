/**
 * The gym-floor screen: one client, one workout, logged set by set.
 * Built to be used with one thumb. Everything typed is kept as a draft, so closing the app loses nothing.
 */

import '../styles/live.css';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  ArrowDown, ArrowLeftRight, ArrowUp, CalendarCheck, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronUp, CircleAlert, Ellipsis, History, Info, Minus,
  NotebookPen, Pencil, Play, Plus, Target, Timer, Trash2, Trophy,
} from 'lucide-preact';
import { getExercise } from '../data/library';
import { fmtClock, fmtDate, fmtTime, monthKey, nowISO, nowTime, relDayLower, today, type ISODate } from '../lib/dates';
import { clone, debounce, fmtCompact, kgTo, plural, uid } from '../lib/util';
import { addWorkoutLog, logActivity, newSession, packToCharge, readDraft, saveDraft, setSessionStatus, toLoggedItems } from '../store/actions';
import { inClaude } from '../store/backend';
import { sessionsOn } from '../store/selectors';
import { ensureCalendar, ensureClient, flushAll, getState, goBack, navigate, useStore } from '../store/store';
import type { Client, ExerciseRecord, ID, LoggedItem, LoggedSet, PlanDay, Session, State, WorkoutItem, WorkoutTemplate } from '../store/types';
import { Avatar, Badge, Banner, Button, Card, Empty, Field, IconBtn, Loading, Meter, NumInput, Stat, Switch, TextArea, TextInput, cx, useTick } from '../ui/kit';
import { Weights } from '../ui/motifs';
import { SheetFrame, closeAllSheets, confirm, menu, openSheet, toast } from '../ui/overlays';
import { openStartPicker } from './client-training';
import {
  columns, draftTotals, fieldStore, fieldValue, hasWork, hintFor, liveFlags, setReady, setsLine, targetLine,
  type Col, type Hint, type LiveDraft, type WU,
} from './live-shared';
import { openExerciseDetail, openExercisePicker } from './workout-editor';

export interface StartOptions { planDay?: PlanDay; template?: WorkoutTemplate; session?: Session; items?: WorkoutItem[]; name?: string; date?: ISODate; }

const minutesOf = (t: string): number => { const [h, m] = t.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const pad = (n: number) => (n < 10 ? '0' + n : '' + n);

function findSession(calendar: State['calendar'], id: ID | null | undefined): Session | null {
  if (!id) return null;
  for (const month of Object.values(calendar)) if (month[id]) return month[id];
  return null;
}

/** The booking a session started now (or logged for a past day) most likely belongs to. */
function bookingFor(clientId: ID, date: ISODate, live: boolean): Session | null {
  const open = sessionsOn(getState().calendar, date).filter(s => s.clientId === clientId && s.status === 'scheduled');
  if (!open.length) return null;
  if (!live) return open.length === 1 ? open[0] : null;
  const now = minutesOf(nowTime());
  const near = open.filter(s => now >= minutesOf(s.time) - 90 && now <= minutesOf(s.time) + s.minutes + 60)
    .sort((a, b) => Math.abs(minutesOf(a.time) - now) - Math.abs(minutesOf(b.time) - now));
  return near[0] ?? null;
}

// ------------------------------------------------------------------ starting

/**
 * Begin a session for a client and open the live screen. The workout comes from a plan day, a library workout,
 * a list of exercises, the booking's own plan day, or starts empty. Pass a past `date` to write up a workout after the fact.
 */
export function startSession(clientId: string, opts: StartOptions = {}): void {
  void begin(clientId, opts);
}

async function begin(clientId: string, opts: StartOptions): Promise<void> {
  const client = getState().clients[clientId];
  if (!client) { toast('That client could not be found', { tone: 'bad' }); return; }
  try { await ensureClient(clientId); } catch { toast(`${client.name}'s data could not be loaded. Try again.`, { tone: 'bad' }); return; }
  const existing = readDraft(clientId) as LiveDraft | null;
  if (existing && hasWork(existing)) {
    const done = draftTotals(existing.items).done;
    menu({
      title: 'A session is already in progress',
      items: [
        { label: `Resume ${existing.name}`, icon: <Play size={18} />, hint: plural(done, 'set') + ' done', run: () => { closeAllSheets(); navigate({ page: 'live', id: clientId }); } },
        { label: 'Discard it and start this one', icon: <Trash2 size={18} />, danger: true, run: () => void create(client, opts) },
      ],
    });
    return;
  }
  await create(client, opts);
}

async function create(client: Client, opts: StartOptions): Promise<void> {
  const on = today();
  const date = opts.date && opts.date < on ? opts.date : on;
  const mode: 'live' | 'log' = date < on ? 'log' : 'live';
  let session = opts.session ?? null;
  if (!session) {
    await ensureCalendar(monthKey(date)).catch(() => {});
    session = bookingFor(client.id, date, mode === 'live');
  }
  const st = getState();
  const plan = st.clientData[client.id]?.plan ?? null;
  const explicit = opts.items ?? opts.planDay?.items ?? opts.template?.items;
  const bookedDay = !explicit && session?.planDayId ? plan?.days.find(d => d.id === session!.planDayId) : undefined;
  const bookedTemplate = !explicit && !bookedDay && session?.templateId ? st.templates[session.templateId] : undefined;
  const items = explicit ?? bookedDay?.items ?? bookedTemplate?.items ?? [];
  const name = (opts.name ?? opts.planDay?.name ?? opts.template?.name ?? bookedDay?.name ?? bookedTemplate?.name ?? session?.title ?? '').trim() || 'Session';
  const now = nowISO();
  const draft: LiveDraft = {
    clientId: client.id, name, date, startedAt: now, items: toLoggedItems(clone(items)), note: '',
    sessionId: session?.id ?? null, planDayId: opts.planDay?.id ?? bookedDay?.id ?? null, updatedAt: now,
    mode, rest: null, sessionDate: session?.date ?? null,
  };
  saveDraft(client.id, draft);
  closeAllSheets();
  navigate({ page: 'live', id: client.id });
}

// ------------------------------------------------------------------ small pieces

function Elapsed({ since }: { since: string }) {
  const now = useTick(1000);
  const sec = Math.max(0, (now - Date.parse(since)) / 1000);
  return <span class="num" aria-label="Time since the session started">{isFinite(sec) ? fmtClock(sec) : '0:00'}</span>;
}

type Rest = NonNullable<LiveDraft['rest']>;

function RestBar({ rest, onShift, onSkip }: { rest: Rest; onShift: (sec: number) => void; onSkip: () => void }) {
  const now = useTick(250);
  const left = Math.ceil((rest.endsAt - now) / 1000);
  const over = left <= 0;
  // One gentle buzz when the rest is up, where the device allows it.
  useEffect(() => {
    const ms = rest.endsAt - Date.now();
    if (ms <= 0) return;
    const id = setTimeout(() => { try { navigator.vibrate?.([140, 90, 140]); } catch { /* not available */ } }, ms);
    return () => clearTimeout(id);
  }, [rest.endsAt]);
  const pct = over ? 0 : Math.min(100, Math.max(0, ((rest.endsAt - now) / (rest.total * 1000)) * 100));
  return (
    <div class={cx('live-rest', over && 'live-rest--over')}>
      <div class="live-rest__inner" role="timer" aria-label={over ? 'Rest is over' : `Rest, ${left} seconds left`}>
        <Timer size={20} />
        <div class="live-rest__read">
          <span class="live-rest__label">{over ? 'Rest over' : 'Rest'}</span>
          <span class="live-rest__time">{over ? `+${fmtClock(-left)}` : fmtClock(left)}</span>
        </div>
        <div class="live-rest__actions">
          <button type="button" class="live-rest__btn" aria-label="15 seconds less" onClick={() => onShift(-15)} disabled={over}>−15</button>
          <button type="button" class="live-rest__btn" aria-label="15 seconds more" onClick={() => onShift(15)}>+15</button>
          <button type="button" class="live-rest__btn live-rest__btn--go" onClick={onSkip}>{over ? 'Done' : 'Skip'}</button>
        </div>
        <span class="live-rest__bar" style={{ width: pct + '%' }} aria-hidden="true" />
      </div>
    </div>
  );
}

function SetRow({ id, n, mode, set, hint, cols, unit, flag, onField, onTick }: {
  id: string; n: number; mode: LoggedItem['mode']; set: LoggedSet; hint: Hint; cols: [Col, Col]; unit: WU; flag: boolean;
  onField: (key: Col['key'], v: number | null) => void; onTick: () => void;
}) {
  const cell = (c: Col, last: boolean) => {
    const ph = fieldValue(hint, c.key, mode, unit);
    return (
      <NumInput
        id={`${id}-${c.key}`} center value={fieldValue(set, c.key, mode, unit)} placeholder={ph != null ? String(ph) : c.optional ? '–' : '0'}
        dp={c.key === 'r' ? 0 : c.key === 't' && mode !== 'cardio' ? 0 : 2} min={0} max={c.key === 'w' ? 2000 : c.key === 'r' ? 999 : c.key === 'd' ? 999 : mode === 'cardio' ? 1440 : 36000}
        aria-label={`Set ${n}, ${c.label}`} onChange={v => onField(c.key, fieldStore(v, c.key, mode, unit))}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (last) { (e.currentTarget as HTMLInputElement).blur(); if (!set.done) onTick(); }
          else document.getElementById(`${id}-${cols[1].key}`)?.focus();
        }}
      />
    );
  };
  return (
    <div class={cx('live-set', set.done && 'live-set--done', flag && 'live-set--pr')}>
      <span class="live-set__n num">{flag ? <Trophy size={15} aria-label="Personal record" /> : n}</span>
      {cell(cols[0], false)}
      {cell(cols[1], true)}
      <button type="button" class="live-tick" aria-pressed={set.done ? 'true' : 'false'} aria-label={set.done ? `Set ${n} is done. Tap to undo` : `Complete set ${n}`} onClick={onTick}>
        <Check size={24} />
      </button>
      {flag ? <span class="live-set__pr"><Trophy size={13} />Personal record</span> : null}
    </div>
  );
}

// ------------------------------------------------------------------ finishing

interface FinishResult { name: string; date: ISODate; minutes: number | null; effort: number | null; note: string; charge: boolean; }

const EFFORT: Record<number, string> = {
  1: 'Very easy', 2: 'Very easy', 3: 'Easy', 4: 'Easy', 5: 'Moderate', 6: 'Solid work', 7: 'Hard', 8: 'Very hard', 9: 'Near the limit', 10: 'All out',
};

function FinishSheet({ client, draft, booking, records, close }: {
  client: Client; draft: LiveDraft; booking: Session | null; records: Record<string, ExerciseRecord>; close: (r?: FinishResult) => void;
}) {
  const settings = getState().settings;
  const u = settings.weightUnit;
  const logMode = draft.mode === 'log';
  const t = useMemo(() => draftTotals(draft.items), [draft]);
  const prs = useMemo(() => draft.items.reduce((n, it) => n + liveFlags(it, records[it.exerciseId]).filter(Boolean).length, 0), [draft, records]);
  const already = !!booking?.charged;
  const pack = already ? null : packToCharge(client);
  const [f, setF] = useState<FinishResult>(() => {
    const elapsed = Math.round((Date.now() - Date.parse(draft.startedAt)) / 60000);
    return {
      name: draft.name, date: draft.date, effort: null, note: draft.note ?? '',
      minutes: !logMode && elapsed >= 1 && elapsed <= 300 ? elapsed : settings.sessionMinutes || 60,
      charge: already || (!!pack && (!logMode || !!booking)),
    };
  });
  const set = (patch: Partial<FinishResult>) => setF(p => ({ ...p, ...patch }));
  const missed = t.sets - t.done;
  const packLeft = pack ? pack.sessions - pack.used - (f.charge ? 1 : 0) : 0;

  return (
    <SheetFrame title={logMode ? 'Save this workout' : 'Finish the session'} eyebrow={client.name} onClose={() => close()}
      foot={<>
        <Button onClick={() => close()}>Keep going</Button>
        <Button variant="primary" block disabled={!t.done} onClick={() => close({ ...f, name: f.name.trim() || draft.name, note: f.note.trim() })}><Check size={16} />Save workout</Button>
      </>}>
      <div class="stack stack-16">
        <div class="live-finish__stats">
          <Stat small label="Sets" value={t.done} />
          <Stat small label="Lifted" value={fmtCompact(kgTo(t.volumeKg, u))} unit={u} />
          <Stat small label="Records" value={prs} />
        </div>
        {!t.done ? (
          <Banner tone="warn" icon={<CircleAlert size={18} />}>No set is ticked yet, so there is nothing to save. Tick the sets that were done, or discard the session from its menu.</Banner>
        ) : missed > 0 ? (
          <Banner icon={<Info size={18} />}>{missed === 1 ? '1 set was not ticked and will be left out.' : `${missed} sets were not ticked and will be left out.`}</Banner>
        ) : null}

        <Field label="Workout name"><TextInput value={f.name} onInput={v => set({ name: v })} maxLength={80} /></Field>
        <div class="form-grid">
          <Field label="Date"><TextInput type="date" value={f.date} max={today()} onInput={v => set({ date: v && v <= today() ? v : f.date })} /></Field>
          <Field label="Duration"><NumInput value={f.minutes} onChange={v => set({ minutes: v })} suffix="min" dp={0} min={1} max={600} /></Field>
        </div>

        <Field label="How hard was it" hint={f.effort ? `${f.effort} out of 10 · ${EFFORT[f.effort]}` : 'Optional. Tap a number from 1 (very easy) to 10 (all out).'}>
          <div class="live-effort" role="group" aria-label="Effort from 1 to 10">
            {Array.from({ length: 10 }, (_, i) => i + 1).map(n => (
              <button key={n} type="button" class="live-effort__btn num" aria-pressed={f.effort === n ? 'true' : 'false'} aria-label={`${n} out of 10, ${EFFORT[n]}`}
                onClick={() => set({ effort: f.effort === n ? null : n })}>{n}</button>
            ))}
          </div>
        </Field>

        <Field label="Coach note">
          <TextArea value={f.note} onInput={v => set({ note: v })} rows={2} maxLength={1200} placeholder="What went well, what to change next time…" />
        </Field>

        {already ? (
          <Banner tone="good" icon={<CalendarCheck size={18} />}>This booking is already counted against a session pack.</Banner>
        ) : pack ? (
          <div class="setting">
            <div class="setting__text">
              <span class="strong">Use one session from {pack.label}</span>
              <span class="t-small muted">{packLeft === 0 && f.charge ? 'That is the last one in this pack.' : `${plural(packLeft, 'session')} left in it${f.charge ? ' after this' : ''}.`}</span>
            </div>
            <Switch label={`Use one session from ${pack.label}`} checked={f.charge} onChange={v => set({ charge: v })} />
          </div>
        ) : client.packs.length ? (
          <Banner tone="warn" icon={<CircleAlert size={18} />}>{client.name.split(' ')[0]} has no sessions left in a pack, so this one is not counted against any. Add a pack from their profile.</Banner>
        ) : null}
        {booking ? (
          <p class="t-small muted rowx rowx-8"><CalendarCheck size={16} class="no-shrink" /><span>Saving also marks the {fmtTime(booking.time)} booking on {fmtDate(booking.date, 'weekday')} as done.</span></p>
        ) : null}
      </div>
    </SheetFrame>
  );
}

function RenameSheet({ name, close }: { name: string; close: (v?: string) => void }) {
  const [v, setV] = useState(name);
  const save = () => close(v.trim() || name);
  return (
    <SheetFrame title="Rename this session" onClose={() => close()} foot={<Button variant="primary" block onClick={save}>Save</Button>}>
      <form onSubmit={e => { e.preventDefault(); save(); }}>
        <Field label="Name"><TextInput value={v} onInput={setV} maxLength={80} enterKeyHint="done" /></Field>
      </form>
    </SheetFrame>
  );
}

// ------------------------------------------------------------------ the session itself

interface Block { key: string; items: LoggedItem[]; start: number; }

/** Exercises in the order they are done; consecutive ones that share a superset key form one block. */
function blocksOf(items: LoggedItem[]): Block[] {
  const out: Block[] = [];
  items.forEach((it, i) => {
    const prev = out[out.length - 1];
    if (it.group && prev && prev.items[0].group === it.group) prev.items.push(it);
    else out.push({ key: it.id, items: [it], start: i });
  });
  return out;
}
const blockDone = (b: Block): boolean => b.items.every(it => it.sets.length > 0 && it.sets.every(s => s.done));

function Running({ client, initial }: { client: Client; initial: LiveDraft }) {
  const settings = useStore(s => s.settings);
  const records = useStore(s => s.clientData[client.id]?.records.byExercise) ?? {};
  const customExercises = useStore(s => s.customExercises);
  const u = settings.weightUnit;
  const logMode = initial.mode === 'log';

  const [draft, setDraft] = useState<LiveDraft>(initial);
  const live = useRef<LiveDraft>(initial);
  const closed = useRef(false);
  const saver = useMemo(() => debounce((d: LiveDraft) => { if (!closed.current) saveDraft(client.id, d); }, 500), [client.id]);
  const update = (fn: (d: LiveDraft) => void) => {
    const next = clone(live.current);
    fn(next);
    next.updatedAt = nowISO();
    live.current = next;
    setDraft(next);
    saver(next);
  };

  const blocks = useMemo(() => blocksOf(draft.items), [draft.items]);
  const totals = useMemo(() => draftTotals(draft.items), [draft.items]);
  const flags = useMemo(() => {
    const out: Record<string, boolean[]> = {};
    for (const it of draft.items) out[it.id] = liveFlags(it, records[it.exerciseId]);
    return out;
  }, [draft.items, records]);
  const prCount = useMemo(() => Object.values(flags).reduce((n, f) => n + f.filter(Boolean).length, 0), [flags]);
  const allDone = totals.sets > 0 && totals.done === totals.sets;

  const [open, setOpen] = useState<string | null>(() => (blocksOf(initial.items).find(b => !blockDone(b)) ?? blocksOf(initial.items)[0])?.key ?? null);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [showLimits, setShowLimits] = useState(false);
  useEffect(() => { if (noteFor) document.getElementById('ln-' + noteFor)?.focus(); }, [noteFor]);
  const firstOpen = useRef(true);
  useEffect(() => {
    if (firstOpen.current) { firstOpen.current = false; return; }
    if (open) document.getElementById('lb-' + open)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [open]);

  // Keep the draft safe when the app is put away, and make sure the linked booking is at hand for the end.
  useEffect(() => {
    // The store's own "save everything" listeners run before these, so push the draft through again once it is queued.
    const flush = () => { if (document.visibilityState === 'hidden') { saver.flush(); void flushAll(); } };
    const leave = () => { saver.flush(); void flushAll(); };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', leave);
    if (initial.sessionId) void ensureCalendar(monthKey(initial.sessionDate ?? initial.date)).catch(() => {});
    return () => { document.removeEventListener('visibilitychange', flush); window.removeEventListener('pagehide', leave); saver.flush(); };
  }, []);

  // Keep the screen awake on the gym floor where the browser lets us (the installed app; inside Claude the host decides).
  useEffect(() => {
    if (logMode || inClaude()) return;
    let lock: WakeLockSentinel | null = null;
    let dead = false;
    const ask = async () => {
      try {
        if (!navigator.wakeLock || document.visibilityState !== 'visible') return;
        const l = await navigator.wakeLock.request('screen');
        if (dead) void l.release().catch(() => {}); else lock = l;
      } catch { /* not allowed here */ }
    };
    void ask();
    const vis = () => { if (document.visibilityState === 'visible') void ask(); };
    document.addEventListener('visibilitychange', vis);
    return () => { dead = true; document.removeEventListener('visibilitychange', vis); void lock?.release().catch(() => {}); };
  }, []);

  const item = (d: LiveDraft, id: string) => d.items.find(x => x.id === id);
  const hints = (it: LoggedItem, i: number) => hintFor(it, i, records[it.exerciseId]);

  /** Fill what was left blank from the hint and mark the set done. Returns false when it still lacks something. */
  const complete = (it: LoggedItem, i: number): boolean => {
    const s = it.sets[i];
    const h = hintFor(it, i, records[it.exerciseId]);
    const keys = columns(it.mode, u).map(c => c.key);
    const next: Pick<LoggedSet, 'w' | 'r' | 't' | 'd'> = { w: null, r: null, t: null, d: null };
    for (const k of keys) next[k] = s[k] ?? h[k];
    if (!setReady(it.mode, next)) return false;
    Object.assign(s, next, { done: true });
    return true;
  };

  const tick = (id: string, i: number) => {
    const cur = item(live.current, id);
    if (!cur || !cur.sets[i]) return;
    if (cur.sets[i].done) { update(d => { const s = item(d, id)!.sets[i]; s.done = false; delete s.pr; }); return; }
    const res = { ok: false };
    update(d => {
      const it = item(d, id)!;
      res.ok = complete(it, i);
      if (!res.ok) return;
      // Rest, unless this was the last set of all, or the next exercise of a superset is still to come this round.
      const block = blocksOf(d.items).find(b => b.items.some(x => x.id === id))!;
      const everything = d.items.every(x => x.sets.every(s => s.done));
      const pending = block.items.length > 1 ? block.items.find(x => x.id !== id && x.sets[i] && !x.sets[i].done && block.items.indexOf(x) > block.items.indexOf(it)) : undefined;
      const sec = it.target?.restSec ?? settings.restSeconds;
      d.rest = !logMode && !everything && !pending && sec > 0 ? { endsAt: Date.now() + sec * 1000, total: sec, itemId: id } : null;
    });
    if (!res.ok) {
      const need = columns(cur.mode, u).find(c => !c.optional) ?? columns(cur.mode, u)[0];
      toast(`Add the ${need.label} for set ${i + 1} first`);
      document.getElementById(`ls-${id}-${i}-${need.key}`)?.focus();
      return;
    }
    const after = live.current;
    const bs = blocksOf(after.items);
    const mine = bs.find(b => b.items.some(x => x.id === id));
    if (mine && blockDone(mine)) {
      const rest = [...bs.slice(bs.indexOf(mine) + 1), ...bs.slice(0, bs.indexOf(mine))];
      const nextUp = rest.find(b => !blockDone(b));
      setOpen(nextUp ? nextUp.key : null);
      if (!nextUp) toast(logMode ? 'Every set is ticked' : 'Every set is done. Finish when you are ready.');
    }
  };

  const setField = (id: string, i: number, key: Col['key'], v: number | null) => update(d => { const s = item(d, id)?.sets[i]; if (s) s[key] = v; });
  const addSet = (id: string) => update(d => {
    const it = item(d, id);
    if (!it) return;
    const p = it.sets[it.sets.length - 1];
    it.sets.push({ w: p?.w ?? null, r: p?.r ?? null, t: p?.t ?? null, d: p?.d ?? null, rpe: null, done: false });
  });
  const removeSet = async (id: string) => {
    const it = item(live.current, id);
    if (!it || it.sets.length <= 1) return;
    const last = it.sets[it.sets.length - 1];
    if (last.done && !(await confirm({ title: 'Remove the last set?', body: 'It is already ticked as done.', confirm: 'Remove', danger: true }))) return;
    update(d => { item(d, id)?.sets.pop(); });
  };
  const tickAll = (id: string) => {
    const res = { stuck: -1 };
    update(d => {
      const it = item(d, id);
      if (!it) return;
      for (let i = 0; i < it.sets.length; i++) if (!it.sets[i].done && !complete(it, i)) { res.stuck = i; break; }
      d.rest = null;
    });
    if (res.stuck >= 0) toast(`Set ${res.stuck + 1} needs a number before it can be ticked`);
  };
  const move = (id: string, dir: -1 | 1) => update(d => {
    const i = d.items.findIndex(x => x.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= d.items.length) return;
    [d.items[i], d.items[j]] = [d.items[j], d.items[i]];
  });
  const removeItem = async (id: string) => {
    const it = item(live.current, id);
    if (!it) return;
    if (it.sets.some(s => s.done) && !(await confirm({ title: `Remove ${it.name}?`, body: 'The sets already ticked for it will be dropped from this session.', confirm: 'Remove', danger: true }))) return;
    update(d => { d.items = d.items.filter(x => x.id !== id); if (d.rest?.itemId === id) d.rest = null; });
  };
  const detail = (it: LoggedItem) => {
    const ex = getExercise(it.exerciseId, customExercises);
    if (ex) openExerciseDetail(ex, client.id); else toast('This exercise is no longer in your library');
  };
  const addExercises = async () => {
    const picked = await openExercisePicker({ multi: true });
    if (!picked?.length) return;
    const fresh: LoggedItem[] = picked.map(ex => ({
      id: uid(8), exerciseId: ex.id, name: ex.name, mode: ex.mode, group: null, note: '', target: null,
      sets: Array.from({ length: 3 }, () => ({ w: null, r: null, t: null, d: null, rpe: null, done: false })),
    }));
    update(d => { d.items.push(...fresh); });
    setOpen(fresh[0].id);
  };
  const swap = async (id: string) => {
    const picked = await openExercisePicker();
    const ex = picked?.[0];
    if (!ex) return;
    update(d => {
      const it = item(d, id);
      if (!it) return;
      const sameKind = it.mode === ex.mode;
      it.exerciseId = ex.id; it.name = ex.name; it.mode = ex.mode;
      if (it.target) it.target.weightKg = null;
      if (!sameKind) it.sets = it.sets.map(() => ({ w: null, r: null, t: null, d: null, rpe: null, done: false }));
      else it.sets.forEach(s => { delete s.pr; });
    });
    toast(`Swapped to ${ex.name}`);
  };
  const itemMenu = (it: LoggedItem) => {
    const i = live.current.items.findIndex(x => x.id === it.id);
    menu({
      title: it.name,
      items: [
        { label: 'How to do it', icon: <Info size={18} />, run: () => detail(it) },
        { label: 'Swap for another exercise', icon: <ArrowLeftRight size={18} />, run: () => void swap(it.id) },
        { label: it.note ? 'Edit the note' : 'Add a note', icon: <NotebookPen size={18} />, run: () => { setOpen(blocksOf(live.current.items).find(b => b.items.some(x => x.id === it.id))?.key ?? open); setNoteFor(it.id); } },
        it.sets.some(s => !s.done) ? { label: 'Tick every set', icon: <CheckCheck size={18} />, hint: 'Uses the numbers shown', run: () => tickAll(it.id) } : null,
        i > 0 ? { label: 'Move earlier', icon: <ArrowUp size={18} />, run: () => move(it.id, -1) } : null,
        i < live.current.items.length - 1 ? { label: 'Move later', icon: <ArrowDown size={18} />, run: () => move(it.id, 1) } : null,
        { label: 'Remove from this session', icon: <Trash2 size={18} />, danger: true, run: () => void removeItem(it.id) },
      ],
    });
  };

  const toClient = () => { saver.flush(); goBack({ page: 'client', id: client.id }); };
  const discard = async () => {
    const ask = hasWork(live.current);
    if (ask && !(await confirm({ title: 'Discard this session?', body: 'Nothing from it will be saved.', confirm: 'Discard', danger: true }))) return;
    closed.current = true;
    saver.cancel();
    saveDraft(client.id, null);
    toast('Session discarded');
    goBack({ page: 'client', id: client.id });
  };
  const rename = async () => {
    const v = await openSheet<string>(ctl => <RenameSheet name={live.current.name} close={x => ctl.close(x)} />);
    if (v) update(d => { d.name = v; });
  };
  const finish = async () => {
    saver.flush();
    const cur = live.current;
    const linked = findSession(getState().calendar, cur.sessionId);
    const res = await openSheet<FinishResult>(ctl => <FinishSheet client={client} draft={cur} booking={linked} records={records} close={r => ctl.close(r)} />, { sticky: true });
    if (!res) return;
    closed.current = true;
    saver.cancel();
    const st = getState();
    const fresh = findSession(st.calendar, cur.sessionId);
    const started = new Date(cur.startedAt);
    const s: Session | null = fresh ?? (res.charge
      ? newSession({ clientId: client.id, date: res.date, time: logMode ? '12:00' : `${pad(started.getHours())}:${pad(started.getMinutes())}`, minutes: res.minutes ?? st.settings.sessionMinutes, title: res.name, planDayId: cur.planDayId ?? null })
      : null);
    const log = addWorkoutLog({
      clientId: client.id, date: res.date, name: res.name, items: cur.items, note: res.note, effort: res.effort, minutes: res.minutes,
      startedAt: logMode ? null : cur.startedAt, sessionId: s?.id ?? null, planDayId: cur.planDayId ?? null,
    }, { quiet: !!s });
    if (s) {
      // The booking gets its own line in the activity feed; add the workout's line only when it has news of its own.
      setSessionStatus(s, 'completed', { charge: res.charge, logId: log.id });
      if (log.prs.length) logActivity('pr', `${client.name} · ${log.name} · ${log.prs.length} personal ${log.prs.length === 1 ? 'record' : 'records'}`, client.id);
    }
    saveDraft(client.id, null);
    toast(log.prs.length ? `Workout saved · ${plural(log.prs.length, 'personal record')}` : 'Workout saved');
    navigate({ page: 'client', id: client.id, tab: 'training' });
  };
  const more = () => menu({
    title: draft.name,
    items: [
      { label: 'Add exercises', icon: <Plus size={18} />, run: () => void addExercises() },
      { label: 'Rename this session', icon: <Pencil size={18} />, run: () => void rename() },
      { label: 'Discard this session', icon: <Trash2 size={18} />, danger: true, run: () => void discard() },
    ],
  });

  const rest = !logMode && draft.rest && Date.now() - draft.rest.endsAt < 10 * 60_000 ? draft.rest : null;
  const first = client.name.split(' ')[0];
  let counter = 0;

  return (
    <div class="live">
      <div class="subbar">
        <IconBtn label={`Back to ${client.name}. The session stays open`} onClick={toClient}><ChevronLeft size={22} /></IconBtn>
        <div class="subbar__title">
          <span class="t-h4">{draft.name}</span>
          <span class="t-micro faint truncate">{client.name} · {logMode ? `Logging for ${fmtDate(draft.date)}` : <Elapsed since={draft.startedAt} />}</span>
        </div>
        <Button size="sm" class="live-tap" variant={allDone ? 'primary' : 'soft'} onClick={() => void finish()}>{logMode ? 'Save' : 'Finish'}</Button>
        <IconBtn label="Session options" onClick={more}><Ellipsis size={22} /></IconBtn>
      </div>

      <div class="page live-page">
        <div class="live-body">
          <aside class="live-aside">
            <Card class="live-side live-side--who only-wide">
              <div class="rowx rowx-12">
                <Avatar name={client.name} tint={client.tint} photo={client.photo} />
                <div class="stack stack-4" style={{ minWidth: 0 }}>
                  <span class="strong truncate">{client.name}</span>
                  <span class="t-small muted">{logMode ? `Logging for ${fmtDate(draft.date, 'weekday')}` : <>Started {fmtTime(`${pad(new Date(draft.startedAt).getHours())}:${pad(new Date(draft.startedAt).getMinutes())}`)}</>}</span>
                </div>
              </div>
            </Card>
            <div class="live-side live-progress">
              <Meter thin value={totals.done} max={Math.max(1, totals.sets)} label="Sets done" />
              <div class="live-progress__row">
                <span><span class="strong num">{totals.done}</span> of {plural(totals.sets, 'set')}</span>
                <span class="num">{fmtCompact(kgTo(totals.volumeKg, u))} {u} lifted</span>
                {prCount ? <Badge tone="good"><Trophy size={12} />{plural(prCount, 'record')}</Badge> : null}
              </div>
            </div>
            {client.limitations.trim() ? (
              <button type="button" class="live-side live-limits" aria-expanded={showLimits ? 'true' : 'false'} onClick={() => setShowLimits(v => !v)}>
                <CircleAlert size={18} />
                <span class="grow">
                  <span class="strong">Keep in mind</span>
                  <span class={cx('live-limits__text', !showLimits && 'clamp-2')}>{client.limitations.trim()}</span>
                </span>
              </button>
            ) : null}
            <Card class="live-side live-side--note">
              <Field label="Session note">
                <TextArea value={draft.note ?? ''} onInput={v => update(d => { d.note = v; })} rows={2} maxLength={1200} placeholder={`How ${first} moved, what to change next time…`} />
              </Field>
            </Card>
          </aside>

          <div class="live-main">
            {blocks.length ? blocks.map(b => {
              const isOpen = open === b.key;
              const done = blockDone(b);
              const from = counter;
              counter += b.items.length;
              if (!isOpen) {
                return (
                  <button key={b.key} id={'lb-' + b.key} type="button" class={cx('card live-ex live-ex--closed', done && 'live-ex--done')} onClick={() => setOpen(b.key)} aria-expanded="false">
                    {b.items.map((it, bi) => {
                      const n = it.sets.filter(s => s.done).length;
                      const itemDone = it.sets.length > 0 && n === it.sets.length;
                      return (
                        <span key={it.id} class="live-ex__row">
                          <span class={cx('live-idx', itemDone && 'live-idx--done')}>{itemDone ? <Check size={16} /> : from + bi + 1}</span>
                          <span class="row__body">
                            <span class="row__title">{it.name}</span>
                            <span class="row__sub">{n ? `${n} of ${plural(it.sets.length, 'set')} · ${setsLine(it, u)}` : targetLine(it.target, it.mode, u, false) || plural(it.sets.length, 'set')}</span>
                          </span>
                          {flags[it.id]?.some(Boolean) ? <Badge tone="good"><Trophy size={12} />Record</Badge> : null}
                          {bi === 0 ? <ChevronDown size={18} class="faint no-shrink" /> : <span style={{ width: 18 }} />}
                        </span>
                      );
                    })}
                  </button>
                );
              }
              return (
                <Card key={b.key} id={'lb-' + b.key} class="live-ex live-ex--open">
                  {b.items.length > 1 ? <span class="eyebrow">Superset · one set of each, then rest</span> : null}
                  {b.items.map((it, bi) => {
                    const cols = columns(it.mode, u);
                    const rec = records[it.exerciseId];
                    const target = targetLine(it.target, it.mode, u);
                    const n = it.sets.filter(s => s.done).length;
                    const itemDone = it.sets.length > 0 && n === it.sets.length;
                    const editing = noteFor === it.id;
                    return (
                      <div key={it.id} class="live-item">
                        <div class="live-item__head">
                          <span class={cx('live-idx', itemDone && 'live-idx--done')}>{itemDone ? <Check size={16} /> : from + bi + 1}</span>
                          <button type="button" class="live-item__name" onClick={() => detail(it)} aria-label={`${it.name}. How to do it`}>
                            <span class="display t-h3">{it.name}</span>
                          </button>
                          <IconBtn label={`Options for ${it.name}`} onClick={() => itemMenu(it)}><Ellipsis size={20} /></IconBtn>
                          {bi === 0 ? <IconBtn label="Collapse" onClick={() => setOpen(null)}><ChevronUp size={20} /></IconBtn> : null}
                        </div>
                        <div class="live-item__meta">
                          {target ? <span class="live-meta"><Target size={14} /><span>{target}</span></span> : null}
                          {rec?.last ? <span class="live-meta"><History size={14} /><span>Last time, {relDayLower(rec.last.date)}: {setsLine({ mode: it.mode, sets: rec.last.sets }, u)}</span></span>
                            : <span class="live-meta"><History size={14} /><span>First time logging this with {first}</span></span>}
                        </div>
                        {editing ? (
                          <TextArea value={it.note ?? ''} onInput={v => update(d => { const x = item(d, it.id); if (x) x.note = v; })} rows={2} maxLength={600} placeholder="A cue or a note for this exercise" id={'ln-' + it.id} onBlur={() => setNoteFor(null)} />
                        ) : it.note?.trim() ? (
                          <button type="button" class="live-cue" onClick={() => setNoteFor(it.id)} aria-label="Edit the note for this exercise">{it.note.trim()}</button>
                        ) : null}
                        <div class="live-sets" role="group" aria-label={`Sets of ${it.name}`}>
                          <div class="live-set live-set--head" aria-hidden="true"><span>Set</span><span>{cols[0].head}</span><span>{cols[1].head}</span><span>Done</span></div>
                          {it.sets.map((s, i) => (
                            <SetRow key={i} id={`ls-${it.id}-${i}`} n={i + 1} mode={it.mode} set={s} hint={hints(it, i)} cols={cols} unit={u} flag={!!flags[it.id]?.[i]}
                              onField={(k, v) => setField(it.id, i, k, v)} onTick={() => tick(it.id, i)} />
                          ))}
                        </div>
                        <div class="live-item__foot">
                          <Button size="sm" variant="soft" onClick={() => addSet(it.id)}><Plus size={14} />Add set</Button>
                          {it.sets.length > 1 ? <Button size="sm" variant="ghost" onClick={() => void removeSet(it.id)}><Minus size={14} />Remove set</Button> : null}
                          {logMode && it.sets.some(s => !s.done) ? <Button size="sm" variant="ghost" onClick={() => tickAll(it.id)}><CheckCheck size={14} />Tick all</Button> : null}
                        </div>
                      </div>
                    );
                  })}
                </Card>
              );
            }) : (
              <Card>
                <Empty art={<Weights />} title="Nothing planned yet" action={<Button variant="primary" onClick={() => void addExercises()}><Plus size={16} />Add exercises</Button>}>
                  Add the first exercise and log it set by set as {first} trains.
                </Empty>
              </Card>
            )}

            {blocks.length ? <button type="button" class="live-add" onClick={() => void addExercises()}><Plus size={18} />Add exercises</button> : null}
            <Button variant={allDone ? 'primary' : 'secondary'} size="lg" block class="live-finish" onClick={() => void finish()}>
              <Check size={18} />{logMode ? 'Save workout' : 'Finish workout'}
            </Button>
          </div>
        </div>
      </div>

      {rest ? <RestBar key={rest.itemId} rest={rest} onSkip={() => update(d => { d.rest = null; })}
        onShift={sec => update(d => { if (!d.rest) return; const base = Math.max(d.rest.endsAt, Date.now()); d.rest.endsAt = Math.max(Date.now(), base + sec * 1000); d.rest.total = Math.max(15, d.rest.total + sec); })} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------ the route

function Frame({ client, clientId, children }: { client?: Client; clientId: string; children: ComponentChildren }) {
  return (
    <div class="live">
      <div class="subbar">
        <IconBtn label="Back" onClick={() => goBack(client ? { page: 'client', id: clientId } : { page: 'clients' })}><ChevronLeft size={22} /></IconBtn>
        <div class="subbar__title"><span class="t-h4">{client?.name ?? 'Session'}</span></div>
      </div>
      <div class="page page--narrow">{children}</div>
    </div>
  );
}

export function LiveSession({ clientId }: { clientId: string }) {
  const client = useStore(s => s.clients[clientId]);
  const status = useStore(s => s.clientData[clientId]?.status);
  const stored = useStore(s => s.clientData[clientId]?.draft ?? null);
  const [failed, setFailed] = useState(false);
  const [initial, setInitial] = useState<LiveDraft | null>(() => (getState().clientData[clientId]?.status === 'ready' ? readDraft(clientId) as LiveDraft | null : null));
  const loadAll = () => { setFailed(false); ensureClient(clientId).catch(() => setFailed(true)); };
  useEffect(loadAll, [clientId]);
  // Pick the draft up once the client's data is in (the copy on this device may be newer than the stored one).
  useEffect(() => {
    if (status === 'ready' && !initial) setInitial(readDraft(clientId) as LiveDraft | null);
  }, [status, stored]);

  if (!client) {
    return (
      <Frame clientId={clientId}>
        <Empty art={<Weights />} title="This client is not here" action={<Button variant="primary" onClick={() => goBack({ page: 'clients' })}>See all clients</Button>}>
          They may have been deleted on another device.
        </Empty>
      </Frame>
    );
  }
  if (failed) {
    return <Frame client={client} clientId={clientId}><Banner tone="bad">This client's data could not be loaded. <button type="button" class="linkish" onClick={loadAll}>Try again</button></Banner></Frame>;
  }
  if (status !== 'ready') return <Frame client={client} clientId={clientId}><Loading label="Opening the session" /></Frame>;
  // Read the draft in the same pass the data arrives in, so a reload never flashes "No session in progress".
  const current = initial ?? (readDraft(clientId) as LiveDraft | null);
  if (!current) {
    return (
      <Frame client={client} clientId={clientId}>
        <Empty art={<Weights />} title="No session in progress" action={<Button variant="primary" onClick={() => openStartPicker(client)}><Play size={16} />Start a session</Button>}>
          Pick a day from {client.name.split(' ')[0]}'s plan or a workout from your library, then log it set by set.
        </Empty>
      </Frame>
    );
  }
  return <Running key={current.startedAt} client={client} initial={current} />;
}
