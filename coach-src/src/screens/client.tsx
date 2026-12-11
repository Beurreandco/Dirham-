/** One client's profile: the header, the tabs, and the Overview and Notes tabs. Training, Nutrition and Progress live in their own files. */

import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  Archive, ArchiveRestore, CalendarPlus, ChevronLeft, ChevronRight, CircleAlert, Clock, Ellipsis, Mail, MessageCircle, NotebookPen, Pause, Pencil, Phone, Pin, PinOff,
  Play, Plus, Scale, Sparkles, Ticket, Trash2, Trophy, Wallet,
} from 'lucide-preact';
import { openAssistant } from '../ai/seed';
import { GOAL_LABEL, LEVEL_LABEL } from '../data/library';
import { creditsLeft, nextPlanDay, planProgress, unpaidTotal, weekStreak, weeksToTarget, weightTrend } from '../lib/calc';
import { ageFrom, clockOf, diffDays, fmtDate, fmtTime, nowISO, relDay, relDayLower, startOfWeek, today } from '../lib/dates';
import { clamp, fmtCompact, fmtMoney, kgTo, plural, showLength, showWeight, uid } from '../lib/util';
import { deleteClient, deleteNote, patchClient, readDraft, saveNote, savePack } from '../store/actions';
import { attentionFor, bodyOf, logsOf, nextSessionFor, notesOf, type Attention } from '../store/selectors';
import { ensureClient, goBack, navigate, useStore } from '../store/store';
import type { Client, ClientData, Note, NoteKind } from '../store/types';
import { AiOnly, openBrief } from '../ui/ai-ui';
import { Avatar, Badge, Banner, Button, Card, Chip, Delta, Empty, IconBtn, Loading, Meter, Ring, SecHead, Stat, Tabs, TextArea, TextInput, cx } from '../ui/kit';
import { Sprig } from '../ui/motifs';
import { SheetFrame, confirm, menu, openSheet, toast } from '../ui/overlays';
import { openSessionDetail, openSessionSheet } from './calendar';
import { ClientNutrition } from './client-nutrition';
import { ClientProgress, openCheckIn } from './client-progress';
import { ClientTraining, openLogDetail, openStartPicker } from './client-training';
import { openClientForm } from './clients';
import { startSession } from './live';
import { openPackSheet } from './packs';
import { openAssignProgram } from './workout-editor';

const TABS = [
  { id: 'overview', label: 'Overview' }, { id: 'training', label: 'Training' }, { id: 'nutrition', label: 'Nutrition' },
  { id: 'progress', label: 'Progress' }, { id: 'notes', label: 'Notes' },
] as const;
type TabId = (typeof TABS)[number]['id'];

// ------------------------------------------------------------------ overview

function AttentionRow({ a, client }: { a: Attention; client: Client }) {
  const act: Record<Attention['kind'], { label: string; run: () => void }> = {
    credits: { label: 'Add pack', run: () => openPackSheet(client) },
    payment: { label: 'Mark paid', run: () => { client.packs.filter(p => !p.paid).forEach(p => savePack(client.id, { ...p, paid: true })); toast('Marked as paid'); } },
    inactive: { label: 'Book', run: () => openSessionSheet({ clientId: client.id }) },
    checkin: { label: 'Check in', run: () => openCheckIn(client) },
    plan: { label: 'New plan', run: () => void openAssignProgram(client) },
    booking: { label: 'Book', run: () => openSessionSheet({ clientId: client.id }) },
  };
  const x = act[a.kind];
  return (
    <div class="row">
      <span class="row__icon"><CircleAlert size={18} /></span>
      <span class="row__body"><span class="row__title">{a.text}</span></span>
      <Button size="sm" variant="soft" onClick={x.run}>{x.label}</Button>
    </div>
  );
}

function Overview({ client, cd }: { client: Client; cd: ClientData }) {
  const settings = useStore(s => s.settings);
  const calendar = useStore(s => s.calendar);
  const logs = useMemo(() => logsOf(cd), [cd.workouts]);
  const body = useMemo(() => bodyOf(cd), [cd.body]);
  const flags = useMemo(() => attentionFor(client, calendar).sort((a, b) => b.weight - a.weight), [client, calendar]);
  const next = useMemo(() => nextSessionFor(calendar, client.id), [calendar, client.id]);
  const draft = readDraft(client.id);
  const plan = cd.plan;
  const prog = planProgress(plan);
  const nextDay = nextPlanDay(plan, logs);
  const wu = settings.weightUnit;
  const weekFrom = startOfWeek(today(), settings.weekStart);
  const thisWeek = logs.filter(l => l.date >= weekFrom).length;
  const streak = weekStreak(logs.map(l => l.date));
  const idle = client.stats.lastWorkout ? diffDays(client.stats.lastWorkout, today()) : null;
  const left = creditsLeft(client);
  const due = unpaidTotal(client);
  const { weightKg, startWeightKg } = client.stats;
  const change = weightKg != null && startWeightKg != null ? kgTo(weightKg, wu) - kgTo(startWeightKg, wu) : null;
  const better = client.goalType === 'fat_loss' ? 'down' : client.goalType === 'muscle' ? 'up' : 'none';
  const trend = weightTrend(body);
  const target = client.targetWeightKg;
  const eta = weeksToTarget(weightKg, target, trend);
  const goalPct = weightKg != null && startWeightKg != null && target && startWeightKg !== target ? clamp((startWeightKg - weightKg) / (startWeightKg - target), 0, 1) : null;
  const age = ageFrom(client.birthdate);

  return (
    <div class="stack stack-24">
      {draft ? (
        <Banner tone="good" icon={<Play size={18} />}>
          <div class="rowx rowx-12 rowx--between">
            <span><span class="strong">Session in progress</span><br /><span class="t-small">{draft.name} · started {fmtTime(clockOf(draft.startedAt)) || relDay(draft.date)}</span></span>
            <Button size="sm" variant="primary" onClick={() => navigate({ page: 'live', id: client.id })}>Resume</Button>
          </div>
        </Banner>
      ) : null}

      <div class="cols cols--wide-left">
        <div class="stack stack-24">
          <Card lg inverse class="hero">
            <Sprig class="hero__motif" />
            {plan && prog ? (
              <>
                <div class="hero__body">
                  <span class="eyebrow">{prog.upcoming ? `Starts ${relDayLower(plan.startDate)}` : prog.ended ? 'Plan finished' : `Week ${prog.week} of ${plan.weeks}`}</span>
                  <div class="plan-card">
                    <Ring value={prog.pct} max={1} size={64} stroke={5} label="Plan progress" color="var(--on-inverse)"><span class="num strong">{Math.round(prog.pct * 100)}%</span></Ring>
                    <div class="stack stack-4" style={{ minWidth: 0 }}>
                      <h2 class="display t-h2 clamp-2">{plan.name}</h2>
                      <span class="t-small" style={{ color: 'var(--on-inverse-2)' }}>
                        {prog.ended ? `Ended ${fmtDate(client.planEnd)}` : `${plural(prog.daysLeft, 'day')} left · ${plan.days.length} training ${plan.days.length === 1 ? 'day' : 'days'}`}
                      </span>
                    </div>
                  </div>
                </div>
                <div class="hero__actions">
                  {nextDay && !prog.ended
                    ? <Button variant="inverse" onClick={() => startSession(client.id, { planDay: nextDay })}><Play size={16} />Start {nextDay.name}</Button>
                    : <Button variant="inverse" onClick={() => void openAssignProgram(client)}>Assign a new plan</Button>}
                  <Button variant="inverse-line" onClick={() => navigate({ page: 'client', id: client.id, tab: 'training' }, { replace: true })}>View plan</Button>
                </div>
              </>
            ) : (
              <>
                <div class="hero__body">
                  <span class="eyebrow">Training plan</span>
                  <h2 class="display t-h2">No plan yet</h2>
                  <span class="t-small" style={{ color: 'var(--on-inverse-2)', maxWidth: '34ch' }}>Assign a program from your library, or log a one-off session.</span>
                </div>
                <div class="hero__actions">
                  <Button variant="inverse" onClick={() => void openAssignProgram(client)}>Assign a plan</Button>
                  <Button variant="inverse-line" onClick={() => openStartPicker(client)}><Play size={16} />Start a session</Button>
                </div>
              </>
            )}
          </Card>

          <div class="kpis">
            <Card class="kpi">
              <Stat label="Weight" value={weightKg != null ? showWeight(weightKg, wu) : '–'} unit={weightKg != null ? wu : undefined}
                foot={change != null && Math.abs(change) >= 0.05 ? <Delta value={change} unit={wu} better={better} /> : weightKg != null ? 'Since start' : 'No weigh-in yet'} />
            </Card>
            <Card class="kpi">
              <Stat label="Workouts" value={fmtCompact(client.stats.workouts)} foot={thisWeek ? `${thisWeek} this week` : client.stats.lastWorkout ? `Last ${relDayLower(client.stats.lastWorkout)}` : 'None yet'} />
            </Card>
            <Card class="kpi">
              <Stat label="Streak" value={streak} unit={streak === 1 ? 'week' : 'weeks'} foot={idle != null && idle >= 8 && streak ? 'At risk' : streak >= 4 ? 'Consistent' : streak ? 'Building' : 'Not started'} />
            </Card>
            <Card class="kpi">
              <Stat label="Pack" value={client.packs.length ? left : '–'} unit={client.packs.length ? 'left' : undefined} foot={due > 0 ? <span class="delta delta--bad">{fmtMoney(due, settings.currency)} due</span> : client.packs.length ? 'Paid up' : 'No pack'} />
            </Card>
          </div>

          {flags.length ? (
            <section class="stack stack-12">
              <SecHead title="Needs attention" />
              <Card flush><div class="list">{flags.map(a => <AttentionRow key={a.kind} a={a} client={client} />)}</div></Card>
            </section>
          ) : null}

          <section class="stack stack-12">
            <SecHead title="Recent workouts" action={logs.length ? <button type="button" class="linkrow" onClick={() => navigate({ page: 'client', id: client.id, tab: 'training' }, { replace: true })}>All<ChevronRight size={16} /></button> : null} />
            {logs.length ? (
              <Card flush>
                <div class="list">
                  {logs.slice(0, 4).map(l => (
                    <button key={l.id} type="button" class="row row--click" onClick={() => openLogDetail(l)}>
                      <span class="row__body">
                        <span class="row__title truncate">{l.name}</span>
                        <span class="row__sub">{relDay(l.date)} · {plural(l.setsDone, 'set')}{l.volumeKg ? ` · ${fmtCompact(kgTo(l.volumeKg, wu))} ${wu}` : ''}</span>
                      </span>
                      {l.prs.length ? <Badge tone="good"><Trophy size={12} />{l.prs.length}</Badge> : null}
                      <ChevronRight size={18} class="faint" />
                    </button>
                  ))}
                </div>
              </Card>
            ) : (
              <Card sunk><p class="muted">Nothing logged yet. Start a session and it will appear here with volume, sets and personal records.</p></Card>
            )}
          </section>
        </div>

        <div class="stack stack-24">
          {goalPct != null && target && startWeightKg != null && weightKg != null ? (
            <Card class="stack stack-12">
              <div class="rowx rowx-8 rowx--between">
                <span class="eyebrow">Goal weight</span>
                {client.targetDate ? <span class="t-small faint">by {fmtDate(client.targetDate)}</span> : null}
              </div>
              <div class="rowx rowx--base rowx-8">
                <span class="stat__value">{showWeight(Math.abs(weightKg - target), wu)}<span class="stat__unit">{wu} to go</span></span>
              </div>
              <div>
                <div class="goalbar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(goalPct * 100)} aria-label="Progress to goal weight">
                  <div class="goalbar__fill" style={{ width: `${goalPct * 100}%` }} />
                </div>
                <div class="goalbar__ends"><span>Start {showWeight(startWeightKg, wu)}</span><span>Goal {showWeight(target, wu)} {wu}</span></div>
              </div>
              <p class="t-small muted">
                {trend == null ? 'Three weigh-ins in six weeks are needed to show a trend.'
                  : eta != null ? `Moving ${showWeight(Math.abs(trend), wu, 2)} ${wu} a week. At this pace: about ${plural(Math.max(1, Math.round(eta)), 'week')}.`
                    : Math.abs(trend) < 0.05 ? 'Weight has been flat for six weeks.' : `Moving ${showWeight(Math.abs(trend), wu, 2)} ${wu} a week, away from the goal.`}
              </p>
            </Card>
          ) : null}

          <section class="stack stack-12">
            <SecHead title="Sessions" action={<Button size="sm" variant="soft" onClick={() => openPackSheet(client)}><Plus size={15} />Pack</Button>} />
            <Card class="stack stack-12">
              {next ? (
                <button type="button" class="rowx rowx-12 rowx--between" style={{ width: '100%', textAlign: 'left' }} onClick={() => openSessionDetail(next)}>
                  <span class="rowx rowx-12"><span class="row__icon"><Clock size={18} /></span>
                    <span class="stack"><span class="strong">{relDay(next.date)} · {fmtTime(next.time)}</span><span class="t-small muted">Next booked session</span></span>
                  </span>
                  <ChevronRight size={18} class="faint" />
                </button>
              ) : (
                <div class="rowx rowx-12 rowx--between">
                  <span class="muted">Nothing booked</span>
                  <Button size="sm" variant="soft" onClick={() => openSessionSheet({ clientId: client.id })}><CalendarPlus size={15} />Book</Button>
                </div>
              )}
              {client.packs.length ? <div class="hr" /> : null}
              {[...client.packs].sort((a, b) => (a.purchasedAt < b.purchasedAt ? 1 : -1)).map(p => (
                <button key={p.id} type="button" class="pack" onClick={() => openPackSheet(client, p)}>
                  <span class="rowx rowx-8 rowx--between">
                    <span class="rowx rowx-8"><Ticket size={16} class="faint" /><span class="strong">{p.label}</span></span>
                    <span class="rowx rowx-6">
                      {p.paid ? null : <Badge tone="warn"><Wallet size={12} />Unpaid</Badge>}
                      <span class="t-small num">{p.sessions - p.used} left</span>
                    </span>
                  </span>
                  <Meter thin value={p.used} max={p.sessions} label={`${p.used} of ${p.sessions} sessions used`} />
                  <span class="t-small faint">{p.used} of {p.sessions} used · bought {fmtDate(p.purchasedAt)}{p.price ? ` · ${fmtMoney(p.price, settings.currency)}` : ''}</span>
                </button>
              ))}
            </Card>
          </section>

          <AiOnly>
            <section class="stack stack-12">
              <SecHead title="Assistant" />
              <div class="quick">
                <button type="button" class="quick__btn" onClick={() => openBrief(client, 'progress')}><Sparkles size={18} />Review progress</button>
                <button type="button" class="quick__btn" onClick={() => openBrief(client, 'next')}><Play size={18} />Plan next session</button>
                <button type="button" class="quick__btn" onClick={() => openBrief(client, 'message')}><MessageCircle size={18} />Write a check-in</button>
              </div>
            </section>
          </AiOnly>

          <section class="stack stack-12">
            <SecHead title="Profile" action={<Button size="sm" variant="soft" onClick={() => void openClientForm(client)}><Pencil size={14} />Edit</Button>} />
            <Card class="stack stack-12">
              {client.limitations ? <Banner tone="warn" icon={<CircleAlert size={18} />}><span class="strong">Limitations</span><br /><span class="prewrap">{client.limitations}</span></Banner> : null}
              {client.goalText ? <p class="prewrap"><span class="eyebrow">Goal</span><br />{client.goalText}</p> : null}
              {client.about ? <p class="prewrap"><span class="eyebrow">Your note</span><br />{client.about}</p> : null}
              <div class="kv">
                <span>Level</span><span>{LEVEL_LABEL[client.level]}</span>
                {age != null ? <><span>Age</span><span>{age}</span></> : null}
                {client.heightCm ? <><span>Height</span><span>{showLength(client.heightCm, settings.lengthUnit)} {settings.lengthUnit}</span></> : null}
                {client.stats.bodyFat ? <><span>Body fat</span><span>{client.stats.bodyFat}%</span></> : null}
                <span>Coaching since</span><span>{fmtDate(client.startDate)}</span>
                {client.phone ? <><span><Phone size={13} /> Phone</span><span>{client.phone}</span></> : null}
                {client.email ? <><span><Mail size={13} /> Email</span><span class="truncate">{client.email}</span></> : null}
              </div>
              {client.tags.length ? <div class="chips">{client.tags.map(t => <Chip key={t}>{t}</Chip>)}</div> : null}
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ notes

const KINDS: { id: NoteKind; label: string }[] = [{ id: 'note', label: 'Note' }, { id: 'session', label: 'Session' }, { id: 'call', label: 'Call' }, { id: 'injury', label: 'Injury' }];
const KIND_LABEL: Record<NoteKind, string> = { note: 'Note', session: 'Session', call: 'Call', injury: 'Injury', ai: 'Assistant' };

function NoteEditor({ clientId, note, close }: { clientId: string; note: Note; close: () => void }) {
  const [text, setText] = useState(note.text);
  const [kind, setKind] = useState<NoteKind>(note.kind);
  const [date, setDate] = useState(note.date);
  return (
    <SheetFrame title="Edit note" onClose={close}
      foot={<Button variant="primary" block disabled={!text.trim()} onClick={() => { saveNote(clientId, { ...note, text: text.trim(), kind, date: date || note.date }); close(); }}>Save</Button>}>
      <div class="stack stack-12">
        <div class="rowx rowx-8 rowx--wrap">
          {note.kind === 'ai' ? <Chip>Assistant</Chip> : KINDS.map(k => <Chip key={k.id} pressed={kind === k.id} onClick={() => setKind(k.id)}>{k.label}</Chip>)}
          <span class="grow" />
          <TextInput small type="date" value={date} onInput={setDate} max={today()} style={{ width: 'auto' }} aria-label="Date" />
        </div>
        <TextArea value={text} onInput={setText} rows={8} maxLength={6000} />
      </div>
    </SheetFrame>
  );
}

function Notes({ client, cd }: { client: Client; cd: ClientData }) {
  const notes = useMemo(() => notesOf(cd), [cd.notes]);
  const [text, setText] = useState('');
  const [kind, setKind] = useState<NoteKind>('note');
  const add = () => {
    const t = text.trim();
    if (!t) return;
    saveNote(client.id, { id: uid(), date: today(), kind, text: t, createdAt: nowISO() });
    setText('');
  };
  const more = (n: Note) => menu({
    title: fmtDate(n.date, 'long'),
    items: [
      { label: n.pinned ? 'Unpin' : 'Pin to top', icon: n.pinned ? <PinOff size={18} /> : <Pin size={18} />, run: () => saveNote(client.id, { ...n, pinned: !n.pinned }) },
      { label: 'Edit', icon: <Pencil size={18} />, run: () => void openSheet(ctl => <NoteEditor clientId={client.id} note={n} close={() => ctl.close()} />, { sticky: true }) },
      { label: 'Delete', icon: <Trash2 size={18} />, danger: true, run: async () => { if (await confirm({ title: 'Delete this note?', danger: true })) deleteNote(client.id, n.id); } },
    ],
  });
  return (
    <div class="stack stack-20 page--narrow" style={{ width: '100%' }}>
      <Card class="stack stack-12">
        <TextArea value={text} onInput={setText} rows={3} placeholder={`How did it go with ${client.name.split(' ')[0]}?`} maxLength={6000} aria-label="New note" />
        <div class="rowx rowx-8 rowx--between rowx--wrap">
          <div class="chips">{KINDS.map(k => <Chip key={k.id} pressed={kind === k.id} onClick={() => setKind(k.id)}>{k.label}</Chip>)}</div>
          <Button variant="primary" size="sm" disabled={!text.trim()} onClick={add}><NotebookPen size={15} />Add note</Button>
        </div>
      </Card>
      {notes.length ? (
        <Card>
          {notes.map(n => (
            <article key={n.id} class={cx('note', n.pinned && 'note--pinned')}>
              <div class="note__head">
                {n.pinned ? <Pin size={14} /> : null}
                <span class="strong t-small">{relDay(n.date)}</span>
                <Badge tone={n.kind === 'injury' ? 'warn' : 'line'}>{KIND_LABEL[n.kind]}</Badge>
                <span class="grow" />
                <IconBtn label="Note options" size="sm" onClick={() => more(n)}><Ellipsis size={18} /></IconBtn>
              </div>
              <p class="prewrap">{n.text}</p>
            </article>
          ))}
        </Card>
      ) : (
        <Empty art={<Sprig />} title="No notes yet">Session observations, calls, niggles and wins. Anything you write here is also read by the assistant.</Empty>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ shell

export function ClientScreen({ id, tab }: { id: string; tab?: string }) {
  const client = useStore(s => s.clients[id]);
  const cd = useStore(s => s.clientData[id]);
  const current: TabId = TABS.some(t => t.id === tab) ? (tab as TabId) : 'overview';
  const [failed, setFailed] = useState(false);
  const loadAll = () => { setFailed(false); ensureClient(id).catch(() => setFailed(true)); };
  useEffect(loadAll, [id]);

  if (!client) {
    return (
      <div class="page">
        <Empty art={<Sprig />} title="This client is no longer here" action={<Button variant="primary" onClick={() => goBack({ page: 'clients' })}>Back to clients</Button>}>
          They may have been deleted on another device.
        </Empty>
      </div>
    );
  }

  const setStatus = (status: Client['status'], msg: string) => { patchClient(id, { status }); toast(msg); };
  const remove = async () => {
    const ok = await confirm({
      title: `Delete ${client.name}?`, danger: true, confirm: 'Delete everything',
      body: 'Their workouts, food diary, check-ins, photos, notes and bookings will be removed for good. To keep the history, archive them instead.',
    });
    if (!ok) return;
    goBack({ page: 'clients' });
    try { await deleteClient(id); toast(`${client.name} deleted`); } catch { toast('Some of their data could not be removed. Try again.', { tone: 'bad' }); }
  };
  const more = () => menu({
    title: client.name,
    items: [
      { label: 'Edit profile', icon: <Pencil size={18} />, run: () => void openClientForm(client) },
      { label: 'Book a session', icon: <CalendarPlus size={18} />, run: () => openSessionSheet({ clientId: id }) },
      { label: 'New check-in', icon: <Scale size={18} />, run: () => openCheckIn(client) },
      { label: 'Add session pack', icon: <Ticket size={18} />, run: () => openPackSheet(client) },
      client.status === 'active' ? { label: 'Pause coaching', icon: <Pause size={18} />, run: () => setStatus('paused', 'Paused') } : null,
      client.status !== 'active' ? { label: 'Make active again', icon: <ArchiveRestore size={18} />, run: () => setStatus('active', 'Active again') } : null,
      client.status !== 'archived' ? { label: 'Archive', icon: <Archive size={18} />, hint: 'Keeps history', run: () => setStatus('archived', 'Archived') } : null,
      { label: 'Delete client', icon: <Trash2 size={18} />, danger: true, run: () => void remove() },
    ],
  });
  const age = ageFrom(client.birthdate);

  return (
    <>
      <div class="subbar">
        <IconBtn label="Back to clients" onClick={() => goBack({ page: 'clients' })}><ChevronLeft size={22} /></IconBtn>
        <div class="subbar__title"><span class="t-h4">{client.name}</span></div>
        <AiOnly><IconBtn label="Ask the assistant about this client" onClick={() => openAssistant({ clientId: id })}><Sparkles size={20} /></IconBtn></AiOnly>
        <IconBtn label="More" onClick={more}><Ellipsis size={22} /></IconBtn>
      </div>
      <div class="page">
        <header class="profile-hero enter">
          <Avatar name={client.name} tint={client.tint} photo={client.photo} size="xl" />
          <div class="profile-hero__text">
            <span class="eyebrow">{GOAL_LABEL[client.goalType]}{client.status !== 'active' ? ` · ${client.status}` : ''}</span>
            <h1 class="display t-title">{client.name}</h1>
            <span class="inline-list">
              <span>{LEVEL_LABEL[client.level]}</span>
              {age != null ? <span>{age} years</span> : null}
              <span>Since {fmtDate(client.startDate, 'medium')}</span>
            </span>
          </div>
        </header>

        <div class="actions enter-2">
          <Button variant="primary" onClick={() => openStartPicker(client)}><Play size={16} />Start session</Button>
          <Button onClick={() => openSessionSheet({ clientId: id })}><CalendarPlus size={16} />Book</Button>
          <Button onClick={() => openCheckIn(client)}><Scale size={16} />Check-in</Button>
          <Button onClick={() => navigate({ page: 'client', id, tab: 'nutrition' }, { replace: true })}>Log food</Button>
        </div>

        <Tabs label="Client sections" value={current} onChange={t => navigate({ page: 'client', id, tab: t === 'overview' ? undefined : t }, { replace: true })} tabs={TABS} />

        <div class="enter-3" key={current}>
          {failed ? (
            <Banner tone="bad">This client's data could not be loaded. <button type="button" class="linkish" onClick={loadAll}>Try again</button></Banner>
          ) : !cd || cd.status !== 'ready' ? <Loading label="Loading profile" />
            : current === 'overview' ? <Overview client={client} cd={cd} />
              : current === 'training' ? <ClientTraining client={client} />
                : current === 'nutrition' ? <ClientNutrition client={client} />
                  : current === 'progress' ? <ClientProgress client={client} />
                    : <Notes client={client} cd={cd} />}
        </div>
      </div>
    </>
  );
}

