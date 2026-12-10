/** The coach's day: who is next, the schedule, who needs attention, and what just happened. */

import { useMemo } from 'preact/hooks';
import { CalendarCheck, CalendarPlus, ChevronRight, ClipboardCheck, Dumbbell, Play, Scale, Settings2, Ticket, Trophy, UserPlus, type LucideIcon } from 'lucide-preact';
import { hasDemo, removeDemo } from '../data/demo';
import { unpaidTotal } from '../lib/calc';
import { addDays, ago, fmtDate, fmtTime, greeting, nowTime, startOfWeek, toISO, today } from '../lib/dates';
import { firstName, fmtMoney, plural, sum } from '../lib/util';
import { readDraft } from '../store/actions';
import { attentionList, clientList, sessionsBetween, sessionsOn } from '../store/selectors';
import { navigate, useStore } from '../store/store';
import type { ActivityKind, Session } from '../store/types';
import { Avatar, Badge, Banner, Button, Card, Empty, IconBtn, SecHead, Stat, cx, useTick } from '../ui/kit';
import { ArchScene, Sun } from '../ui/motifs';
import { confirm, toast } from '../ui/overlays';
import { openSessionDetail, openSessionSheet } from './calendar';
import { openStartPicker } from './client-training';
import { addClientFlow, pickClient } from './clients';

const mins = (t: string): number => { const [h, m] = t.split(':').map(Number); return (h || 0) * 60 + (m || 0); };

const ACT_ICON: Record<ActivityKind, LucideIcon> = { workout: Dumbbell, pr: Trophy, checkin: Scale, client: UserPlus, session: CalendarCheck, plan: ClipboardCheck, pack: Ticket };

const STATUS_BADGE: Partial<Record<Session['status'], { label: string; tone?: 'good' | 'warn' | 'line' }>> = {
  completed: { label: 'Done', tone: 'good' }, cancelled: { label: 'Cancelled', tone: 'line' }, no_show: { label: 'No-show', tone: 'warn' },
};

export function TodayScreen() {
  useTick(60_000);
  const settings = useStore(s => s.settings);
  const clients = useStore(s => s.clients);
  const calendar = useStore(s => s.calendar);
  const activity = useStore(s => s.activity);
  const on = today();
  const now = nowTime();

  const todays = useMemo(() => sessionsOn(calendar, on), [calendar, on]);
  const live = todays.filter(s => s.status === 'scheduled');
  const nowM = mins(now);
  const current = live.find(s => mins(s.time) <= nowM && mins(s.time) + s.minutes > nowM);
  const upcoming = live.find(s => mins(s.time) > nowM);
  const overdue = [...live].reverse().find(s => mins(s.time) + s.minutes <= nowM);
  const nextUp = current ?? upcoming ?? overdue ?? null;
  const heroLabel = !nextUp ? '' : nextUp === current ? 'Now' : nextUp === upcoming ? 'Next up' : 'Not marked done';
  const tomorrow = useMemo(() => sessionsOn(calendar, addDays(on, 1)).filter(s => s.status === 'scheduled'), [calendar, on]);
  const weekFrom = startOfWeek(on, settings.weekStart);
  const week = useMemo(() => sessionsBetween(calendar, weekFrom, addDays(weekFrom, 6)).filter(s => s.status === 'scheduled' || s.status === 'completed'), [calendar, weekFrom]);
  const weekDone = week.filter(s => s.status === 'completed').length;
  const active = useMemo(() => clientList(clients).filter(c => c.status === 'active'), [clients]);
  const flags = useMemo(() => attentionList({ clients, calendar }), [clients, calendar]);
  const groups = useMemo(() => {
    const by = new Map<string, { weight: number; texts: string[] }>();
    for (const f of flags) {
      const g = by.get(f.clientId) ?? { weight: 0, texts: [] };
      g.weight = Math.max(g.weight, f.weight);
      g.texts.push(f.text);
      by.set(f.clientId, g);
    }
    return Array.from(by, ([clientId, g]) => ({ clientId, ...g })).sort((x, y) => y.weight - x.weight);
  }, [flags]);
  const flagged = groups.length;
  const due = sum(active.map(unpaidTotal));
  const drafts = active.filter(c => readDraft(c.id));
  const nextClient = nextUp ? clients[nextUp.clientId] : undefined;
  const demo = settings.demo && hasDemo();

  const clearDemo = async () => {
    if (!(await confirm({ title: 'Remove the sample clients?', body: 'The four sample clients and their sample workouts, bookings and plans will be deleted. Anything you added yourself stays.', confirm: 'Remove samples', danger: true }))) return;
    try { await removeDemo(); toast('Sample clients removed'); } catch { toast('Could not remove everything. Try again.', { tone: 'bad' }); }
  };
  const startFlow = async () => { const c = await pickClient('Start a session with'); if (c) openStartPicker(c); };
  const bookFlow = () => openSessionSheet({ date: on });

  if (!Object.keys(clients).length) {
    return (
      <div class="page">
        <header class="page-head enter">
          <div class="page-head__titles">
            <span class="eyebrow">{fmtDate(on, 'long')}</span>
            <h1 class="display t-hero">{greeting()}{settings.coachName ? <>, <em>{firstName(settings.coachName)}</em></> : null}</h1>
          </div>
          <div class="page-head__actions only-narrow"><IconBtn label="Preferences" variant="soft" onClick={() => navigate({ page: 'prefs' })}><Settings2 size={20} /></IconBtn></div>
        </header>
        <Empty art={<ArchScene />} title="Your studio is open"
          action={<Button variant="primary" size="lg" onClick={() => void addClientFlow()}><UserPlus size={18} />Add your first client</Button>}>
          Start with one client. Their plan, sessions, food and progress will gather here.
        </Empty>
      </div>
    );
  }

  return (
    <div class="page">
      <header class="page-head enter">
        <div class="page-head__titles">
          <span class="eyebrow">{fmtDate(on, 'long')}</span>
          <h1 class="display t-hero">{greeting()}{settings.coachName ? <>, <em>{firstName(settings.coachName)}</em></> : null}</h1>
        </div>
        <div class="page-head__actions only-narrow"><IconBtn label="Preferences" variant="soft" onClick={() => navigate({ page: 'prefs' })}><Settings2 size={20} /></IconBtn></div>
      </header>

      {demo ? (
        <Banner class="enter">
          <div class="rowx rowx-12 rowx--between rowx--wrap">
            <span>You are looking at <span class="strong">sample clients</span>. Everything works, so explore freely.</span>
            <Button size="sm" onClick={() => void clearDemo()}>Remove samples</Button>
          </div>
        </Banner>
      ) : null}

      {drafts.map(c => (
        <Banner key={c.id} tone="good" icon={<Play size={18} />}>
          <div class="rowx rowx-12 rowx--between">
            <span><span class="strong">Session in progress</span> with {c.name}</span>
            <Button size="sm" variant="primary" onClick={() => navigate({ page: 'live', id: c.id })}>Resume</Button>
          </div>
        </Banner>
      ))}

      <Card lg inverse class="hero enter-2">
        <Sun class="hero__motif" />
        {nextUp && nextClient ? (
          <>
            <div class="hero__body">
              <span class="eyebrow">{heroLabel} · {fmtTime(nextUp.time)}</span>
              <div class="hero__who">
                <Avatar name={nextClient.name} tint={nextClient.tint} photo={nextClient.photo} size="lg" />
                <div class="stack stack-4" style={{ minWidth: 0 }}>
                  <h2 class="display t-title truncate">{nextClient.name}</h2>
                  <span class="t-small truncate" style={{ color: 'var(--on-inverse-2)' }}>
                    {nextUp.title || nextClient.planName || 'One-on-one session'} · {nextUp.minutes} min{nextUp.location ? ` · ${nextUp.location}` : ''}
                  </span>
                </div>
              </div>
            </div>
            <div class="hero__actions">
              <Button variant="inverse" onClick={() => openStartPicker(nextClient, nextUp)}><Play size={16} />Start session</Button>
              {nextUp === overdue
                ? <Button variant="inverse-line" onClick={() => openSessionDetail(nextUp)}>Mark as done</Button>
                : <Button variant="inverse-line" onClick={() => navigate({ page: 'client', id: nextClient.id })}>Open profile</Button>}
            </div>
          </>
        ) : (
          <>
            <div class="hero__body">
              <span class="eyebrow">Today</span>
              <h2 class="display t-title">{todays.some(s => s.status === 'completed') ? 'All done for today' : 'Nothing booked today'}</h2>
              <span class="t-small" style={{ color: 'var(--on-inverse-2)' }}>
                {todays.some(s => s.status === 'completed') ? `${plural(todays.filter(s => s.status === 'completed').length, 'session')} completed. ` : ''}
                {tomorrow.length ? `Tomorrow: ${plural(tomorrow.length, 'session')}, first at ${fmtTime(tomorrow[0].time)}.` : 'Tomorrow is open too.'}
              </span>
            </div>
            <div class="hero__actions">
              <Button variant="inverse" onClick={bookFlow}><CalendarPlus size={16} />Book a session</Button>
              <Button variant="inverse-line" onClick={() => void startFlow()}><Play size={16} />Start one now</Button>
            </div>
          </>
        )}
      </Card>

      <div class="kpis enter-3">
        <Card class="kpi"><Stat label="This week" value={weekDone} unit={`of ${week.length}`} foot="Sessions done" /></Card>
        <Card class="kpi"><Stat label="Active clients" value={active.length} foot={Object.keys(clients).length > active.length ? `${Object.keys(clients).length - active.length} paused or archived` : 'All training'} /></Card>
        <Card class="kpi"><Stat label="Need attention" value={flagged} foot={flagged ? plural(flags.length, 'flag') : 'All on track'} /></Card>
        <Card class="kpi"><Stat label="Payments due" small value={due ? fmtMoney(due, settings.currency) : '–'} foot={due ? 'Unpaid packs' : 'Nothing outstanding'} /></Card>
      </div>

      <div class="cols">
        <div class="stack stack-24">
          <section class="stack stack-12">
            <SecHead title="Schedule" eyebrow="Today" action={<Button size="sm" variant="soft" onClick={bookFlow}><CalendarPlus size={15} />Book</Button>} />
            {todays.length ? (
              <Card flush>
                <div class="timeline">
                  {todays.map(s => {
                    const c = clients[s.clientId];
                    const b = STATUS_BADGE[s.status];
                    return (
                      <button key={s.id} type="button" class={cx('slot', s.status === 'completed' && 'slot--done', (s.status === 'cancelled' || s.status === 'no_show') && 'slot--off')} onClick={() => openSessionDetail(s)}>
                        <span class="slot__time">{fmtTime(s.time)}</span>
                        <span class="rowx rowx-12" style={{ minWidth: 0 }}>
                          <Avatar name={c?.name ?? '?'} tint={c?.tint} photo={c?.photo} size="sm" />
                          <span class="row__body"><span class="row__title truncate">{c?.name ?? 'Deleted client'}</span><span class="row__sub truncate">{s.title || `${s.minutes} min`}{s.location ? ` · ${s.location}` : ''}</span></span>
                        </span>
                        {b ? <Badge tone={b.tone}>{b.label}</Badge> : <ChevronRight size={18} class="faint" />}
                      </button>
                    );
                  })}
                </div>
              </Card>
            ) : (
              <Card sunk><p class="muted">No sessions on the calendar for today.</p></Card>
            )}
          </section>

          <section class="stack stack-12">
            <SecHead title="Quick actions" />
            <div class="quick">
              <button type="button" class="quick__btn" onClick={() => void startFlow()}><Play size={18} />Start a session</button>
              <button type="button" class="quick__btn" onClick={bookFlow}><CalendarPlus size={18} />Book a session</button>
              <button type="button" class="quick__btn" onClick={() => void addClientFlow()}><UserPlus size={18} />New client</button>
            </div>
          </section>
        </div>

        <div class="stack stack-24">
          {flags.length ? (
            <section class="stack stack-12">
              <SecHead title="Needs attention" />
              <Card flush>
                <div class="list">
                  {groups.slice(0, 6).map(g => {
                    const c = clients[g.clientId];
                    if (!c) return null;
                    return (
                      <button key={g.clientId} type="button" class="row row--click" onClick={() => navigate({ page: 'client', id: c.id })}>
                        <Avatar name={c.name} tint={c.tint} photo={c.photo} size="sm" />
                        <span class="row__body"><span class="row__title truncate">{c.name}</span><span class="row__sub">{g.texts.join(' · ')}</span></span>
                        <ChevronRight size={18} class="faint" />
                      </button>
                    );
                  })}
                </div>
              </Card>
              {groups.length > 6 ? <span class="t-small faint">and {groups.length - 6} more clients</span> : null}
            </section>
          ) : null}

          <section class="stack stack-12">
            <SecHead title="Recent activity" />
            {activity.length ? (
              <Card>
                {activity.slice(0, 8).map(a => {
                  const Icon = ACT_ICON[a.kind] ?? Dumbbell;
                  const go = a.clientId && clients[a.clientId] ? () => navigate({ page: 'client', id: a.clientId! }) : undefined;
                  const body = <><span class="feed__icon"><Icon size={16} /></span><span class="stack stack-4"><span>{a.text}</span><span class="t-small faint">{ago(toISO(new Date(a.at)))}</span></span></>;
                  return go
                    ? <button key={a.id} type="button" class="feed__item" style={{ width: '100%', textAlign: 'left' }} onClick={go}>{body}</button>
                    : <div key={a.id} class="feed__item">{body}</div>;
                })}
              </Card>
            ) : (
              <Card sunk><p class="muted">Finished workouts, check-ins and personal records will show up here.</p></Card>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
