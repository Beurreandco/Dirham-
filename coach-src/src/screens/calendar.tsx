/** The calendar: a week and a month view, booking a session, and marking what became of it. */

import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  Ban, CalendarPlus, Check, ChevronLeft, ChevronRight, CircleAlert, Clock, Dumbbell, MapPin, Pencil, Play, Repeat, RotateCcw, Search, Ticket, Trash2,
  TriangleAlert, UserRound, UserX, type LucideIcon,
} from 'lucide-preact';
import { creditsLeft, nextPlanDay } from '../lib/calc';
import {
  addDays, addMinutes, addMonths, daysInMonth, diffDays, fmtDate, fmtMonth, fmtTime, monthGrid, monthKey, monthsBetween, nowTime, parseISO, relDay,
  startOfWeek, today, weekDays, type ISODate, type MonthKey,
} from '../lib/dates';
import { firstName, fmtNum, plural, safeLocal, sum } from '../lib/util';
import { deleteSeriesFrom, deleteSession, newSession, packToCharge, savePack, saveSeries, saveSession, setSessionStatus } from '../store/actions';
import { clientList, logsOf, sessionsBetween, sessionsOn } from '../store/selectors';
import { ensureCalendar, ensureClient, getState, navigate, useStore } from '../store/store';
import type { Client, ID, Session, SessionStatus } from '../store/types';
import { Avatar, Badge, Banner, Button, Card, Chip, Empty, Field, IconBtn, Loading, Seg, Select, Stepper, Switch, TextArea, TextInput, cx, useMedia, useTick } from '../ui/kit';
import { Arches } from '../ui/motifs';
import { SheetFrame, confirm, menu, openSheet, toast } from '../ui/overlays';
import { openLogDetail, openStartPicker } from './client-training';
import { addClientFlow, pickClient } from './clients';
import '../styles/calendar.css';

// ------------------------------------------------------------------ helpers

type Cal = Record<MonthKey, Record<ID, Session>>;
type View = 'week' | 'month';

const mins = (t: string): number => { const [h, m] = t.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const pad = (n: number): string => (n < 10 ? '0' + n : '' + n);
const hhmm = (m: number): string => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
const timeRange = (s: Pick<Session, 'time' | 'minutes'>): string => `${fmtTime(s.time)} – ${fmtTime(addMinutes(s.time, s.minutes))}`;
const counts = (s: Session): boolean => s.status === 'scheduled' || s.status === 'completed';
const tintClass = (c: Client | undefined): string => `avatar--t${(((c?.tint ?? 6) - 1) % 6) + 1}`;

const STATUS: Record<SessionStatus, { label: string; icon: LucideIcon; tone?: 'good' | 'warn' | 'line' }> = {
  scheduled: { label: 'Booked', icon: Clock },
  completed: { label: 'Done', icon: Check, tone: 'good' },
  cancelled: { label: 'Cancelled', icon: Ban, tone: 'line' },
  no_show: { label: 'No-show', icon: UserX, tone: 'warn' },
};

/** A booking whose time has passed without anyone saying what happened. */
function unmarked(s: Session, on: ISODate, nowM: number): boolean {
  return s.status === 'scheduled' && (s.date < on || (s.date === on && mins(s.time) + s.minutes <= nowM));
}

function StatusBadge({ s, on, nowM }: { s: Session; on: ISODate; nowM: number }) {
  if (unmarked(s, on, nowM)) return <Badge tone="warn"><CircleAlert size={12} />Not marked</Badge>;
  const m = STATUS[s.status];
  return <Badge tone={m.tone}><m.icon size={12} />{m.label}</Badge>;
}

function findSession(calendar: Cal, id: ID): Session | undefined {
  for (const month of Object.values(calendar)) if (month[id]) return month[id];
  return undefined;
}

function hourLabel(h: number): string {
  try { return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).format(new Date(2000, 0, 1, h)); } catch { return `${h}:00`; }
}

function rangeLabel(from: ISODate, to: ISODate): string {
  const year = parseISO(to).getFullYear() !== new Date().getFullYear();
  const opts: Intl.DateTimeFormatOptions = year ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' };
  try {
    const f = new Intl.DateTimeFormat(undefined, opts) as Intl.DateTimeFormat & { formatRange?: (a: Date, b: Date) => string };
    if (f.formatRange) return f.formatRange(parseISO(from), parseISO(to));
  } catch { /* fall through */ }
  return `${fmtDate(from, 'short')} – ${fmtDate(to, 'short')}`;
}

function monthLabel(m: MonthKey, long: boolean): string {
  if (long) return fmtMonth(m);
  try { return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(parseISO(m + '-01')); } catch { return fmtMonth(m); }
}

function weekWords(from: ISODate, weekStart: number): string {
  const n = Math.round(diffDays(startOfWeek(today(), weekStart), from) / 7);
  return n === 0 ? 'This week' : n === 1 ? 'Next week' : n === -1 ? 'Last week' : n > 0 ? `In ${n} weeks` : `${-n} weeks ago`;
}

/** The time this client usually trains at, from the bookings already loaded. */
function usualSlot(calendar: Cal, clientId: ID): { time?: string; place?: string } {
  const seen = new Map<string, number>();
  let place: string | undefined, placeDate = '';
  for (const month of Object.values(calendar)) {
    for (const s of Object.values(month)) {
      if (s.clientId !== clientId) continue;
      seen.set(s.time, (seen.get(s.time) ?? 0) + 1);
      if (s.location && s.date > placeDate) { place = s.location; placeDate = s.date; }
    }
  }
  let time: string | undefined, best = 0;
  for (const [t, n] of seen) if (n > best) { best = n; time = t; }
  return { time, place };
}

function nextHalfHour(): string {
  const m = Math.min(21 * 60, Math.ceil((mins(nowTime()) + 1) / 30) * 30);
  return hhmm(m);
}

function clashes(calendar: Cal, date: ISODate, time: string, minutes: number, skipId?: ID): Session[] {
  const a = mins(time), b = a + minutes;
  return sessionsOn(calendar, date).filter(x => x.id !== skipId && x.status === 'scheduled' && mins(x.time) < b && a < mins(x.time) + x.minutes);
}

/** Cancel a booking. A late cancellation can still use a session from the pack (setSessionStatus only charges done and no-show). */
function cancelSession(s: Session, charge: boolean): Session {
  if (!charge) return setSessionStatus(s, 'cancelled');
  if (s.charged) { const kept: Session = { ...s, status: 'cancelled' }; saveSession(kept, s); return kept; }
  const client = getState().clients[s.clientId];
  const pack = packToCharge(client);
  if (!client || !pack) return setSessionStatus(s, 'cancelled');
  savePack(client.id, { ...pack, used: pack.used + 1 });
  const next: Session = { ...s, status: 'cancelled', charged: true, packId: pack.id };
  saveSession(next, s);
  return next;
}

// ------------------------------------------------------------------ booking sheet

interface FormSeed { session?: Session; clientId?: string; date?: ISODate; time?: string; title?: string; minutes?: number; location?: string; }

const LENGTHS = [30, 45, 60, 75, 90, 120];

function SessionForm({ seed, close }: { seed: FormSeed; close: (s?: Session) => void }) {
  const editing = seed.session;
  const settings = useStore(s => s.settings);
  const clients = useStore(s => s.clients);
  const calendar = useStore(s => s.calendar);
  const [cid, setCid] = useState<string | undefined>(editing?.clientId ?? seed.clientId);
  const client = cid ? clients[cid] : undefined;
  const cd = useStore(s => (cid ? s.clientData[cid] : undefined));
  const active = useMemo(() => clientList(clients).filter(c => c.status === 'active'), [clients]);

  const [date, setDate] = useState<ISODate>(editing?.date ?? seed.date ?? today());
  const [time, setTime] = useState<string>(() => editing?.time ?? seed.time ?? (cid ? usualSlot(calendar, cid).time : undefined) ?? ((seed.date ?? today()) === today() ? nextHalfHour() : '09:00'));
  const [minutes, setMinutes] = useState<number>(editing?.minutes ?? seed.minutes ?? (settings.sessionMinutes || 60));
  const [title, setTitle] = useState(editing?.title ?? seed.title ?? '');
  const [place, setPlace] = useState(() => editing?.location ?? seed.location ?? (cid ? usualSlot(calendar, cid).place : undefined) ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const [planDayId, setPlanDayId] = useState<string | null>(editing?.planDayId ?? null);
  const [repeat, setRepeat] = useState(false);
  const [weeks, setWeeks] = useState(8);
  const [touched, setTouched] = useState({ time: !!(editing || seed.time), place: !!(editing || seed.location), title: !!(editing || seed.title) });

  // The client's plan offers its training days as one-tap titles.
  useEffect(() => { if (cid) void ensureClient(cid).catch(() => {}); }, [cid]);
  const planDays = cd?.plan?.days ?? [];
  useEffect(() => {
    if (editing || touched.title || !cd?.plan) return;
    const next = nextPlanDay(cd.plan, logsOf(cd));
    if (next) { setTitle(next.name); setPlanDayId(next.id); }
  }, [cd?.plan, cid]);

  // Clash checks need the months the booking, and its repeats, fall in.
  const lastDate = repeat && !editing ? addDays(date, (weeks - 1) * 7) : date;
  useEffect(() => { if (date) monthsBetween(monthKey(date), monthKey(lastDate)).forEach(m => void ensureCalendar(m).catch(() => {})); }, [date, lastDate]);

  const chooseClient = (c: Client) => {
    setCid(c.id);
    const u = usualSlot(calendar, c.id);
    if (!touched.time && u.time) setTime(u.time);
    if (!touched.place) setPlace(u.place ?? '');
    if (!touched.title) { setTitle(''); setPlanDayId(null); }
  };
  const search = async () => { const c = await pickClient('Book a session with'); if (c) chooseClient(c); };

  const valid = /^\d{2}:\d{2}$/.test(time) && !!date;
  const first = valid ? clashes(calendar, date, time, minutes, editing?.id) : [];
  const later = valid && repeat && !editing
    ? Array.from({ length: weeks - 1 }, (_, i) => addDays(date, (i + 1) * 7)).filter(d => clashes(calendar, d, time, minutes).length > 0).length
    : 0;
  const pack = packToCharge(client);
  const left = client ? creditsLeft(client) : 0;

  const save = () => {
    if (!client || !cid) { toast('Choose a client first', { tone: 'bad' }); return; }
    if (!valid) { toast('Choose a date and a time', { tone: 'bad' }); return; }
    const fields = { clientId: cid, date, time, minutes, title: title.trim(), location: place.trim(), note: note.trim(), planDayId };
    if (editing) {
      const next: Session = { ...editing, ...fields };
      saveSession(next, editing);
      toast('Booking updated');
      close(next);
      return;
    }
    const s = newSession(fields);
    if (repeat && weeks > 1) {
      const n = saveSeries(s, weeks);
      toast(`${n} sessions booked with ${firstName(client.name)}`);
    } else {
      saveSession(s);
      toast(`Booked ${firstName(client.name)} · ${relDay(date).toLowerCase() === 'today' ? 'today' : fmtDate(date, 'weekday')}, ${fmtTime(time)}`);
    }
    close(s);
  };

  const lengths = LENGTHS.includes(minutes) ? LENGTHS : [...LENGTHS, minutes].sort((a, b) => a - b);

  return (
    <SheetFrame title={editing ? 'Edit booking' : 'Book a session'} eyebrow={client?.name} onClose={() => close()}
      foot={<Button variant="primary" block onClick={save}>{editing ? 'Save changes' : repeat && weeks > 1 ? `Book ${weeks} sessions` : 'Book session'}</Button>}>
      <div class="stack stack-16">
        <div class="stack stack-8">
          <span class="field__label">Client</span>
          {client ? (
            <div class="cal-who">
              <Avatar name={client.name} tint={client.tint} photo={client.photo} size="sm" />
              <span class="row__body">
                <span class="row__title">{client.name}</span>
                <span class="row__sub">{client.packs.length ? (left > 0 ? `${plural(left, 'session')} left${pack ? ` · ${pack.label}` : ''}` : 'No sessions left in their packs') : 'No session pack'}</span>
              </span>
              {editing ? null : <Button size="sm" variant="soft" onClick={() => void search()}>Change</Button>}
            </div>
          ) : active.length ? (
            <div class="chips chips--scroll cal-pickrow">
              {active.slice(0, 12).map(c => (
                <button key={c.id} type="button" class="cal-pick" onClick={() => chooseClient(c)}>
                  <Avatar name={c.name} tint={c.tint} photo={c.photo} size="sm" />
                  <span class="truncate">{firstName(c.name)}</span>
                </button>
              ))}
              <button type="button" class="cal-pick" onClick={() => void search()}><span class="cal-pick__icon"><Search size={16} /></span><span>Search</span></button>
            </div>
          ) : (
            <Banner>Add a client first, then book their sessions here.</Banner>
          )}
        </div>

        <div class="form-grid">
          <Field label="Date"><TextInput type="date" value={date} onInput={v => setDate(v)} /></Field>
          <Field label="Starts"><TextInput type="time" step={300} value={time} onInput={v => { setTime(v); setTouched(t => ({ ...t, time: true })); }} /></Field>
        </div>
        <div class="form-grid">
          <Field label="Length" hint={valid ? `Ends ${fmtTime(addMinutes(time, minutes))}` : undefined}>
            <Select value={String(minutes)} onChange={v => setMinutes(Number(v))} options={lengths.map(m => [String(m), `${m} min`] as const)} />
          </Field>
          <Field label="Place">
            <TextInput value={place} maxLength={60} placeholder="Gym floor, studio…" onInput={v => { setPlace(v); setTouched(t => ({ ...t, place: true })); }} />
          </Field>
        </div>

        <div class="stack stack-8">
          <Field label="What you will do">
            <TextInput value={title} maxLength={80} placeholder="One-on-one session" onInput={v => { setTitle(v); setPlanDayId(null); setTouched(t => ({ ...t, title: true })); }} />
          </Field>
          {planDays.length ? (
            <div class="chips">
              {planDays.map(d => (
                <Chip key={d.id} pressed={planDayId === d.id} onClick={() => {
                  setTouched(t => ({ ...t, title: true }));
                  if (planDayId === d.id) { setPlanDayId(null); setTitle(''); } else { setPlanDayId(d.id); setTitle(d.name); }
                }}>{d.name}</Chip>
              ))}
            </div>
          ) : null}
        </div>

        {editing ? null : (
          <div class="stack stack-12">
            <div class="setting">
              <div class="setting__text"><span class="strong">Repeat every week</span><span class="t-small muted">Same day, same time.</span></div>
              <Switch label="Repeat every week" checked={repeat} onChange={setRepeat} />
            </div>
            {repeat ? (
              <div class="rowx rowx-12 rowx--between rowx--wrap">
                <Stepper label="weeks" value={weeks} min={2} max={26} onChange={setWeeks} format={v => `${v} weeks`} />
                <span class="t-small muted">Until {fmtDate(lastDate, 'weekday')}</span>
              </div>
            ) : null}
          </div>
        )}

        <Field label="Note">
          <TextArea value={note} onInput={setNote} rows={2} maxLength={600} placeholder="Anything to remember for this session" />
        </Field>

        {first.length ? (
          <Banner tone="warn" icon={<TriangleAlert size={18} />}>
            Overlaps {first.map(x => `${clients[x.clientId]?.name ?? 'another booking'} (${timeRange(x)})`).join(' and ')}. You can still book it.
          </Banner>
        ) : null}
        {later ? (
          <Banner tone="warn" icon={<TriangleAlert size={18} />}>{later === 1 ? 'One later week' : `${later} later weeks`} of this series {later === 1 ? 'overlaps' : 'overlap'} another booking.</Banner>
        ) : null}
        {editing?.seriesId ? <span class="t-small faint">Part of a weekly series. Only this booking changes.</span> : null}
      </div>
    </SheetFrame>
  );
}

function openForm(seed: FormSeed): Promise<Session | undefined> {
  return openSheet<Session>(ctl => <SessionForm seed={seed} close={s => ctl.close(s)} />, { sticky: true });
}

/** Book a session, or edit one. Resolves with the saved booking, or nothing when the sheet is closed. */
export function openSessionSheet(opts: { session?: Session; clientId?: string; date?: ISODate; time?: string } = {}): Promise<Session | undefined> {
  return openForm(opts);
}

// ------------------------------------------------------------------ booking detail

function SessionDetail({ initial, close }: { initial: Session; close: () => void }) {
  useTick(60_000);
  const calendar = useStore(s => s.calendar);
  const clients = useStore(s => s.clients);
  const s = findSession(calendar, initial.id) ?? initial;
  const client = clients[s.clientId] as Client | undefined;
  const pack = packToCharge(client);
  const usedPack = s.charged && s.packId ? client?.packs.find(p => p.id === s.packId) : undefined;
  const [charge, setCharge] = useState(true);
  const on = today(), nowM = mins(nowTime());
  const late = unmarked(s, on, nowM);
  const name = client?.name ?? 'Deleted client';
  const packLine = (p: { label: string; sessions: number; used: number }) => `${p.label} · ${plural(Math.max(0, p.sessions - p.used), 'session')} left`;

  const start = () => { if (client) { close(); openStartPicker(client, s); } };
  const done = () => {
    const next = setSessionStatus(s, 'completed', { charge: pack ? charge : false });
    toast(next.charged && !s.charged ? `Done · one session used from ${pack?.label ?? 'the pack'}` : 'Marked as done');
    close();
  };
  const noShow = () => {
    const mark = (c: boolean) => { const next = setSessionStatus(s, 'no_show', { charge: c }); toast(next.charged ? 'No-show · one session used' : 'Marked as a no-show'); close(); };
    if (!pack && !s.charged) { mark(false); return; }
    menu({ title: `${firstName(name)} did not show`, items: [
      { label: 'Use one session from the pack', icon: <Ticket size={18} />, hint: pack?.label, run: () => mark(true) },
      { label: 'Do not charge a session', icon: <UserX size={18} />, run: () => mark(false) },
    ] });
  };
  const cancel = () => {
    const mark = (c: boolean) => { const next = cancelSession(s, c); toast(next.charged ? 'Cancelled · one session used' : 'Booking cancelled'); close(); };
    if (!pack && !s.charged) { mark(false); return; }
    menu({ title: 'Cancel this booking', items: [
      { label: 'Cancel, no charge', icon: <Ban size={18} />, run: () => mark(false) },
      { label: 'Late cancellation: use one session', icon: <Ticket size={18} />, hint: pack?.label, run: () => mark(true) },
    ] });
  };
  const reopen = () => { setSessionStatus(s, 'scheduled'); toast(s.charged ? 'Booked again · session returned to the pack' : 'Booked again'); };
  const again = () => { close(); void openForm({ clientId: s.clientId, time: s.time, title: s.title, minutes: s.minutes, location: s.location }); };
  const remove = async () => {
    const one = async () => {
      if (!(await confirm({ title: 'Delete this booking?', body: s.charged ? 'The session it used goes back to the pack.' : `${name} · ${fmtDate(s.date, 'long')}, ${fmtTime(s.time)}`, danger: true }))) return;
      deleteSession(s); toast('Booking deleted'); close();
    };
    const following = async () => {
      if (!(await confirm({ title: 'Delete this and all following?', body: 'Every later booking of this weekly series that has not happened yet is removed. Sessions already done stay.', danger: true, confirm: 'Delete series' }))) return;
      close();
      try { const n = await deleteSeriesFrom(s); toast(`${plural(n, 'booking')} deleted`); } catch { toast('Some bookings could not be removed. Try again.', { tone: 'bad' }); }
    };
    if (s.seriesId) menu({ title: 'Delete booking', items: [
      { label: 'Only this booking', icon: <Trash2 size={18} />, danger: true, run: () => void one() },
      { label: 'This and all following', icon: <Repeat size={18} />, danger: true, run: () => void following() },
    ] });
    else await one();
  };
  const viewWorkout = async () => {
    if (!s.logId) return;
    await ensureClient(s.clientId).catch(() => {});
    const log = logsOf(getState().clientData[s.clientId]).find(l => l.id === s.logId);
    if (log) openLogDetail(log); else toast('That workout is no longer in the log', { tone: 'bad' });
  };

  return (
    <SheetFrame title={name} eyebrow={fmtDate(s.date, 'long')} onClose={close}>
      <div class="stack stack-20">
        <div class="cal-detail">
          <Avatar name={name} tint={client?.tint} photo={client?.photo} size="lg" />
          <div class="stack stack-6" style={{ minWidth: 0 }}>
            <span class="t-h4">{s.title || 'One-on-one session'}</span>
            <span class="cal-detail__line"><Clock size={15} />{timeRange(s)} · {s.minutes} min</span>
            {s.location ? <span class="cal-detail__line"><MapPin size={15} />{s.location}</span> : null}
            <span class="rowx rowx-6 rowx--wrap">
              <StatusBadge s={s} on={on} nowM={nowM} />
              {s.seriesId ? <Badge tone="line"><Repeat size={12} />Weekly</Badge> : null}
              {s.charged ? <Badge><Ticket size={12} />Session used</Badge> : null}
            </span>
          </div>
        </div>
        {s.note ? <p class="prewrap muted">{s.note}</p> : null}

        {s.status === 'scheduled' ? (
          <div class="stack stack-12">
            {late ? <span class="t-small muted">This session's time has passed. Say what happened to keep the week and the pack honest.</span> : null}
            {client ? <Button variant="primary" size="lg" block onClick={start}><Play size={18} />Start session</Button> : null}
            <Card sunk class="stack stack-12">
              {pack ? (
                <div class="setting">
                  <div class="setting__text"><span class="strong">Use one session from the pack</span><span class="t-small muted">{packLine(pack)}</span></div>
                  <Switch label={`Use one session from ${pack.label}`} checked={charge} onChange={setCharge} />
                </div>
              ) : client?.packs.length ? <span class="t-small muted">No sessions left in {firstName(name)}'s packs, so nothing is taken.</span> : null}
              <Button block onClick={done}><Check size={16} />Mark as done</Button>
            </Card>
            <div class="cal-pair">
              <Button onClick={noShow}><UserX size={16} />No-show</Button>
              <Button onClick={cancel}><Ban size={16} />Cancel it</Button>
            </div>
          </div>
        ) : (
          <div class="stack stack-12">
            {s.status === 'completed' && (usedPack || pack) ? (
              <Card sunk>
                <div class="setting">
                  <div class="setting__text">
                    <span class="strong">{s.charged ? 'One session used' : 'No session used'}</span>
                    <span class="t-small muted">{usedPack ? packLine(usedPack) : pack ? packLine(pack) : ''}</span>
                  </div>
                  <Switch label="Use one session from the pack" checked={!!s.charged} onChange={v => { setSessionStatus(s, 'completed', { charge: v }); toast(v ? 'One session used' : 'Session returned to the pack'); }} />
                </div>
              </Card>
            ) : null}
            {s.status === 'completed' && s.logId ? <Button block onClick={() => void viewWorkout()}><Dumbbell size={16} />View the workout</Button> : null}
            {s.status !== 'completed' && client ? <Button variant="primary" block onClick={again}><CalendarPlus size={16} />Book again</Button> : null}
          </div>
        )}

        <div class="menu-list cal-menu">
          <button type="button" class="menu-item" onClick={() => void openForm({ session: s })}><Pencil size={18} /><span class="grow">{s.status === 'scheduled' ? 'Reschedule or edit' : 'Edit details'}</span></button>
          {s.status !== 'scheduled' ? <button type="button" class="menu-item" onClick={reopen}><RotateCcw size={18} /><span class="grow">Set back to booked</span>{s.charged ? <span class="t-small faint">Returns the session</span> : null}</button> : null}
          {client ? <button type="button" class="menu-item" onClick={() => { close(); navigate({ page: 'client', id: client.id }); }}><UserRound size={18} /><span class="grow">Open {firstName(name)}'s profile</span></button> : null}
          <button type="button" class="menu-item menu-item--danger" onClick={() => void remove()}><Trash2 size={18} /><span class="grow">Delete</span></button>
        </div>
      </div>
    </SheetFrame>
  );
}

export function openSessionDetail(session: Session): void {
  void openSheet(ctl => <SessionDetail initial={session} close={() => ctl.close()} />);
}

// ------------------------------------------------------------------ agenda (one day's bookings)

function AgendaRow({ s, client, on, nowM }: { s: Session; client: Client | undefined; on: ISODate; nowM: number }) {
  return (
    <button type="button" class={cx('cal-row', s.status === 'completed' && 'cal-row--done', (s.status === 'cancelled' || s.status === 'no_show') && 'cal-row--off')} onClick={() => openSessionDetail(s)}>
      <span class="cal-row__time"><span class="strong num">{fmtTime(s.time)}</span><span class="t-micro faint num">{s.minutes} min</span></span>
      <span class="rowx rowx-12" style={{ minWidth: 0 }}>
        <Avatar name={client?.name ?? '?'} tint={client?.tint} photo={client?.photo} size="sm" />
        <span class="row__body">
          <span class="row__title">{client?.name ?? 'Deleted client'}</span>
          <span class="row__sub">{s.title || 'One-on-one session'}{s.location ? ` · ${s.location}` : ''}</span>
        </span>
      </span>
      {s.status === 'scheduled' && !unmarked(s, on, nowM) ? <ChevronRight size={18} class="faint" /> : <StatusBadge s={s} on={on} nowM={nowM} />}
    </button>
  );
}

function Agenda({ date, sessions, clients, on, nowM }: { date: ISODate; sessions: Session[]; clients: Record<ID, Client>; on: ISODate; nowM: number }) {
  const rel = relDay(date);
  const near = Math.abs(diffDays(on, date)) < 2;
  return (
    <section class="stack stack-12">
      <div class="sec-head">
        <div class="stack stack-4">
          <span class="eyebrow">{near ? fmtDate(date, 'long') : plural(sessions.filter(counts).length, 'session')}</span>
          <h2 class="display t-h2">{near ? rel : fmtDate(date, 'long')}</h2>
        </div>
        <Button size="sm" variant="soft" onClick={() => void openSessionSheet({ date })}><CalendarPlus size={15} />Book</Button>
      </div>
      {sessions.length ? (
        <Card flush><div class="cal-rows">{sessions.map(s => <AgendaRow key={s.id} s={s} client={clients[s.clientId]} on={on} nowM={nowM} />)}</div></Card>
      ) : (
        <Card sunk class="stack stack-12">
          <p class="muted">{date < on ? 'Nothing was booked on this day.' : 'Nothing booked. The day is open.'}</p>
          <div><Button size="sm" onClick={() => void openSessionSheet({ date })}><CalendarPlus size={15} />Book a session</Button></div>
        </Card>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ week: strip (phone) and time grid (wide)

function WeekStrip({ days, byDay, day, on, onPick }: { days: ISODate[]; byDay: Map<ISODate, Session[]>; day: ISODate; on: ISODate; onPick: (d: ISODate) => void }) {
  return (
    <div class="cal-strip" role="group" aria-label="Days of the week">
      {days.map(d => {
        const n = (byDay.get(d) ?? []).filter(counts).length;
        return (
          <button key={d} type="button" class={cx('cal-strip__day', d === on && 'cal-strip__day--today')} aria-pressed={d === day ? 'true' : 'false'}
            aria-label={`${fmtDate(d, 'long')}, ${n ? plural(n, 'session') : 'nothing booked'}`} onClick={() => onPick(d)}>
            <span class="cal-strip__dow">{fmtDate(d, 'dowShort')}</span>
            <span class="cal-strip__num num">{fmtDate(d, 'day')}</span>
            <span class="cal-strip__dots" aria-hidden="true">
              {Array.from({ length: Math.min(n, 3) }, (_, i) => <i key={i} />)}
              {n > 3 ? <b>+</b> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const HOUR_PX = 56;

/** Place overlapping bookings side by side. */
function layoutDay(list: Session[]): { s: Session; col: number; cols: number }[] {
  const sorted = [...list].sort((a, b) => mins(a.time) - mins(b.time) || b.minutes - a.minutes);
  const out: { s: Session; col: number; cols: number }[] = [];
  let group: { s: Session; col: number; cols: number }[] = [];
  let groupEnd = -1;
  const flush = () => { const n = Math.max(1, ...group.map(g => g.col + 1)); group.forEach(g => { g.cols = n; }); out.push(...group); group = []; };
  for (const s of sorted) {
    const a = mins(s.time), b = a + Math.max(s.minutes, 20);
    if (group.length && a >= groupEnd) flush();
    const taken = new Set(group.filter(g => mins(g.s.time) + Math.max(g.s.minutes, 20) > a).map(g => g.col));
    let col = 0;
    while (taken.has(col)) col++;
    group.push({ s, col, cols: 1 });
    groupEnd = Math.max(groupEnd, b);
  }
  if (group.length) flush();
  return out;
}

function WeekGrid({ days, byDay, clients, on, nowM }: { days: ISODate[]; byDay: Map<ISODate, Session[]>; clients: Record<ID, Client>; on: ISODate; nowM: number }) {
  const all = days.flatMap(d => byDay.get(d) ?? []);
  const startH = Math.max(0, Math.min(7, ...all.map(s => Math.floor(mins(s.time) / 60))));
  const endH = Math.min(24, Math.max(20, ...all.map(s => Math.ceil((mins(s.time) + s.minutes) / 60))));
  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const y = (m: number): number => ((m - startH * 60) / 60) * HOUR_PX;
  const nowIn = days.includes(on) && nowM >= startH * 60 && nowM <= endH * 60;

  return (
    <Card flush class="cal-grid">
      <div class="cal-grid__head">
        <span />
        {days.map(d => {
          const n = (byDay.get(d) ?? []).filter(counts).length;
          return (
            <button key={d} type="button" class={cx('cal-grid__day', d === on && 'cal-grid__day--today')} aria-current={d === on ? 'date' : undefined}
              aria-label={`Book on ${fmtDate(d, 'long')}`} title="Book on this day" onClick={() => void openSessionSheet({ date: d })}>
              <span class="eyebrow">{fmtDate(d, 'dowShort')}</span>
              <span class="cal-grid__num num">{fmtDate(d, 'day')}</span>
              <span class="t-micro faint">{n ? plural(n, 'session') : 'Open'}</span>
            </button>
          );
        })}
      </div>
      <div class="cal-grid__body" style={{ height: hours.length * HOUR_PX }}>
        <div class="cal-grid__hours" aria-hidden="true">
          {hours.map(h => <span key={h} style={{ top: (h - startH) * HOUR_PX }}>{hourLabel(h)}</span>)}
        </div>
        {days.map(d => (
          <div key={d} class={cx('cal-col', d === on && 'cal-col--today')}>
            {hours.map(h => (
              <button key={h} type="button" class="cal-col__cell" style={{ height: HOUR_PX }} aria-label={`Book ${fmtDate(d, 'long')} at ${fmtTime(hhmm(h * 60))}`}
                onClick={e => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const half = e.detail > 0 && e.clientY - r.top >= r.height / 2;
                  void openSessionSheet({ date: d, time: hhmm(h * 60 + (half ? 30 : 0)) });
                }} />
            ))}
            {layoutDay(byDay.get(d) ?? []).map(({ s, col, cols }) => {
              const c = clients[s.clientId];
              const m = STATUS[s.status];
              const h = Math.max(26, (s.minutes / 60) * HOUR_PX - 3);
              const off = s.status === 'cancelled' || s.status === 'no_show';
              const lateOne = unmarked(s, on, nowM);
              const label = lateOne ? 'Not marked' : m.label;
              return (
                <button key={s.id} type="button" class={cx('cal-block', off ? 'cal-block--off' : tintClass(c), s.status === 'completed' && 'cal-block--done', h < 44 && 'cal-block--short')}
                  style={{ top: y(mins(s.time)) + 1, height: h, left: `calc(${(col / cols) * 100}% + 2px)`, width: `calc(${100 / cols}% - 4px)` }}
                  aria-label={`${c?.name ?? 'Deleted client'}, ${timeRange(s)}, ${label}`} title={`${c?.name ?? 'Deleted client'} · ${timeRange(s)} · ${label}`}
                  onClick={() => openSessionDetail(s)}>
                  <span class="cal-block__top"><span class="num">{fmtTime(s.time)}</span>{lateOne ? <CircleAlert size={13} /> : s.status === 'scheduled' ? null : <m.icon size={13} />}</span>
                  <span class="cal-block__name">{c ? (cols > 1 ? firstName(c.name) : c.name) : 'Deleted client'}</span>
                  {h >= 52 ? <span class="cal-block__sub">{s.status === 'scheduled' && !lateOne ? (s.title || `${s.minutes} min`) : label}</span> : null}
                </button>
              );
            })}
            {nowIn && d === on ? <div class="cal-now" style={{ top: y(nowM) }} aria-hidden="true" /> : null}
          </div>
        ))}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ month

function MonthGrid({ month, grid, byDay, clients, day, on, wide, onPick }:
  { month: MonthKey; grid: ISODate[]; byDay: Map<ISODate, Session[]>; clients: Record<ID, Client>; day: ISODate; on: ISODate; wide: boolean; onPick: (d: ISODate) => void }) {
  return (
    <Card flush class="cal-month">
      <div class="cal-month__dows" aria-hidden="true">{grid.slice(0, 7).map(d => <span key={d}>{fmtDate(d, 'dowShort')}</span>)}</div>
      <div class="cal-month__grid">
        {grid.map(d => {
          const list = byDay.get(d) ?? [];
          const n = list.filter(counts).length;
          const open = list.some(s => s.status === 'scheduled');
          const label = `${fmtDate(d, 'long')}, ${n ? plural(n, 'session') : 'nothing booked'}`;
          return (
            <div key={d} class={cx('cal-cell', monthKey(d) !== month && 'cal-cell--out', d === day && 'cal-cell--on', d === on && 'cal-cell--today')} onClick={() => onPick(d)}>
              <button type="button" class="cal-cell__num num" aria-pressed={d === day ? 'true' : 'false'} aria-current={d === on ? 'date' : undefined} aria-label={label}
                onClick={e => { e.stopPropagation(); onPick(d); }}>{fmtDate(d, 'day')}</button>
              {wide ? (
                <div class="cal-cell__list">
                  {list.slice(0, 3).map(s => {
                    const c = clients[s.clientId];
                    const off = s.status === 'cancelled' || s.status === 'no_show';
                    return (
                      <button key={s.id} type="button" class={cx('cal-chip', off ? 'cal-chip--off' : tintClass(c), s.status === 'completed' && 'cal-chip--done')}
                        title={`${c?.name ?? 'Deleted client'} · ${timeRange(s)} · ${STATUS[s.status].label}`} onClick={e => { e.stopPropagation(); openSessionDetail(s); }}>
                        <span class="num">{fmtTime(s.time)}</span><span class="truncate">{c ? firstName(c.name) : 'Deleted'}</span>
                      </button>
                    );
                  })}
                  {list.length > 3 ? <span class="t-micro faint">+{list.length - 3} more</span> : null}
                </div>
              ) : n ? <span class={cx('cal-cell__count num', open && 'cal-cell__count--open')} aria-hidden="true">{n}</span> : null}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ screen

export function CalendarScreen() {
  useTick(60_000);
  const settings = useStore(s => s.settings);
  const clients = useStore(s => s.clients);
  const calendar = useStore(s => s.calendar);
  const wide = useMedia('(min-width: 960px)');
  const [view, setViewState] = useState<View>(() => (safeLocal('sable.calendar') === 'month' ? 'month' : 'week'));
  const [day, setDay] = useState<ISODate>(today());
  const [failed, setFailed] = useState(false);
  const on = today(), nowM = mins(nowTime());
  const ws = settings.weekStart;
  const setView = (v: View) => { setViewState(v); safeLocal('sable.calendar', v); };

  const month = monthKey(day);
  const days = useMemo(() => (view === 'week' ? weekDays(day, ws) : monthGrid(month, ws)), [view, view === 'week' ? startOfWeek(day, ws) : month, ws]);
  const from = days[0], to = days[days.length - 1];
  const months = useMemo(() => monthsBetween(monthKey(from), monthKey(to)), [from, to]);
  const load = () => { setFailed(false); Promise.all(months.map(m => ensureCalendar(m))).catch(() => setFailed(true)); };
  useEffect(load, [months.join()]);
  const loading = months.some(m => !calendar[m]);

  const sessions = useMemo(() => sessionsBetween(calendar, from, to), [calendar, from, to]);
  const byDay = useMemo(() => {
    const map = new Map<ISODate, Session[]>();
    for (const s of sessions) { const l = map.get(s.date); if (l) l.push(s); else map.set(s.date, [s]); }
    return map;
  }, [sessions]);

  // the summary covers the week on screen, or the month itself (not the grid's spill-over days)
  const sumFrom = view === 'week' ? from : `${month}-01`;
  const sumTo = view === 'week' ? to : `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
  const inSum = sessions.filter(s => s.date >= sumFrom && s.date <= sumTo && counts(s));
  const doneN = inSum.filter(s => s.status === 'completed').length;
  const hours = sum(inSum.map(s => s.minutes)) / 60;
  const lost = sessions.filter(s => s.date >= sumFrom && s.date <= sumTo && !counts(s)).length;

  const step = (dir: 1 | -1) => setDay(d => (view === 'week' ? addDays(d, dir * 7) : addMonths(d, dir)));
  const atToday = day === on;
  const period = view === 'week' ? rangeLabel(from, to) : monthLabel(month, wide);
  const unit = view === 'week' ? 'week' : 'month';

  if (!Object.keys(clients).length) {
    return (
      <div class="page">
        <header class="page-head enter"><div class="page-head__titles"><span class="eyebrow">Bookings</span><h1 class="display t-title">Calendar</h1></div></header>
        <Empty art={<Arches />} title="Nothing to book yet" action={<Button variant="primary" onClick={() => void addClientFlow()}>Add your first client</Button>}>
          Sessions are booked with a client. Add one and their bookings, packs and weekly slots live here.
        </Empty>
      </div>
    );
  }

  return (
    <div class="page">
      <header class="page-head enter">
        <div class="page-head__titles">
          <span class="eyebrow">{view === 'week' ? weekWords(from, ws) : 'Month'}</span>
          <h1 class="display t-title">Calendar</h1>
        </div>
        <div class="page-head__actions">
          <Button variant="soft" disabled={atToday} onClick={() => setDay(on)}>Today</Button>
          <Button variant="primary" onClick={() => void openSessionSheet({ date: day })}><CalendarPlus size={18} />Book</Button>
        </div>
      </header>

      <div class="cal-bar enter-2">
        <div class="cal-bar__nav">
          <IconBtn label={`Previous ${unit}`} variant="soft" onClick={() => step(-1)}><ChevronLeft size={20} /></IconBtn>
          <span class="cal-bar__label strong" aria-live="polite">{period}</span>
          <IconBtn label={`Next ${unit}`} variant="soft" onClick={() => step(1)}><ChevronRight size={20} /></IconBtn>
        </div>
        <Seg label="View" value={view} onChange={setView} options={[{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
      </div>

      <Card class="cal-sum enter-2" aria-label={`This ${unit} in numbers`}>
        <div><span class="eyebrow">Booked</span><span class="cal-sum__value num">{inSum.length}</span></div>
        <div><span class="eyebrow">Done</span><span class="cal-sum__value num">{doneN}{inSum.length ? <span class="stat__unit">of {inSum.length}</span> : null}</span></div>
        <div><span class="eyebrow">Hours</span><span class="cal-sum__value num">{fmtNum(hours, 1)}</span></div>
        {lost ? <span class="cal-sum__foot t-small faint">{plural(lost, 'booking')} cancelled or missed this {unit}.</span> : null}
      </Card>

      {failed ? <Banner tone="bad">Bookings could not be loaded. <button type="button" class="linkish" onClick={load}>Try again</button></Banner> : null}

      <div class="enter-3" key={view}>
        {loading && !failed ? <Loading label="Loading bookings" /> : view === 'week' ? (
          wide ? <WeekGrid days={days} byDay={byDay} clients={clients} on={on} nowM={nowM} /> : (
            <div class="stack stack-20">
              <WeekStrip days={days} byDay={byDay} day={day} on={on} onPick={setDay} />
              <Agenda date={day} sessions={byDay.get(day) ?? []} clients={clients} on={on} nowM={nowM} />
            </div>
          )
        ) : (
          <div class="cal-split">
            <MonthGrid month={month} grid={days} byDay={byDay} clients={clients} day={day} on={on} wide={wide} onPick={setDay} />
            <Agenda date={day} sessions={byDay.get(day) ?? []} clients={clients} on={on} nowM={nowM} />
          </div>
        )}
      </div>
    </div>
  );
}
