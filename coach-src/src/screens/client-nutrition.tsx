/** The Nutrition tab of a client's profile: the food diary by day, the week at a glance, water, habits, targets and the meal plan. */

import type { VNode } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Check, ChevronRight, Copy, Droplet, Minus, Pencil, Plus, Target, Utensils, X } from 'lucide-preact';
import { MEALS, MEAL_LABEL } from '../data/library';
import { ZERO, adherenceScore, sumEntries, type Totals } from '../lib/calc';
import { addDays, diffDays, fmtDate, monthKey, relDay, startOfWeek, today, weekDays, type ISODate } from '../lib/dates';
import { avg, firstName, fmtNum, plural, uid, uniq } from '../lib/util';
import { addFoodEntries, copyDay, removeFoodEntry, saveHabits, setDayNote, setWater, toggleHabit, updateFoodEntry } from '../store/actions';
import { diaryDay, diaryRange } from '../store/selectors';
import { ensureDiary, getState, useStore } from '../store/store';
import type { Client, ClientData, FoodEntry, Habit, MealKey, MealPlan, MealPlanMeal } from '../store/types';
import { BarChart, MACRO_COLOR, MacroBar } from '../ui/charts';
import { Banner, Button, Card, Chip, DateNav, Empty, Field, IconBtn, Loading, Meter, Ring, SecHead, Seg, Stat, TextArea, TextInput, cx } from '../ui/kit';
import { Bowl } from '../ui/motifs';
import { SheetFrame, confirm, openSheet, toast } from '../ui/overlays';
import { amountText, g1, kcalText, macroText, openAmountEditor, toEntry, toPicked } from './nutrition-food';
import { mealKeyFor, planDayTotals, planSummary, planTarget } from './nutrition-plans';
import { openAssignMealPlan, openFoodPicker, openTargetsEditor } from './nutrition-tools';

type View = 'day' | 'week';

const VIEWS = [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }] as const;
const MACROS = [
  { key: 'p', label: 'Protein', of: 'protein' },
  { key: 'c', label: 'Carbs', of: 'carbs' },
  { key: 'f', label: 'Fat', of: 'fat' },
] as const;
const HABIT_IDEAS = ['8,000 steps', '7 hours of sleep', 'Protein at breakfast', 'Vegetables twice', 'No sugary drinks', 'Stretch for 10 minutes'];
const MAX_HABITS = 8;

// ------------------------------------------------------------------ dates in words

/** "today", "yesterday", "tomorrow", otherwise "Wed 9 Dec": reads well after "for" and "from". */
function dayWords(date: ISODate): string {
  const n = diffDays(today(), date);
  return n === 0 ? 'today' : n === -1 ? 'yesterday' : n === 1 ? 'tomorrow' : fmtDate(date, 'weekday');
}

function dayLabel(date: ISODate): { label: string; sub: string } {
  const n = diffDays(today(), date);
  if (Math.abs(n) <= 1) return { label: relDay(date), sub: fmtDate(date, 'long') };
  return { label: fmtDate(date, 'weekday'), sub: Math.abs(n) < 7 ? relDay(date) : date.slice(0, 4) };
}

function weekLabel(days: ISODate[], weekStart: number): { label: string; sub: string } {
  const range = `${fmtDate(days[0], 'short')} – ${fmtDate(days[6], 'short')}`;
  const n = Math.round(diffDays(startOfWeek(today(), weekStart), days[0]) / 7);
  if (n === 0) return { label: 'This week', sub: range };
  if (n === -1) return { label: 'Last week', sub: range };
  if (n === 1) return { label: 'Next week', sub: range };
  return { label: range, sub: days[6].slice(0, 4) };
}

/** "120 over", "85 under", "On target". */
function gapWords(diff: number, unit = ''): string {
  if (Math.abs(diff) < 1) return 'On target';
  return `${fmtNum(Math.abs(Math.round(diff)))}${unit} ${diff > 0 ? 'over' : 'under'}`;
}

function DaySheet({ date, close }: { date: ISODate; close: (d?: ISODate) => void }) {
  const [d, setD] = useState(date);
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(d);
  return (
    <SheetFrame bodyClass="nu" title="Go to a day" onClose={() => close()}
      foot={<>
        <Button onClick={() => close(today())}>Today</Button>
        <Button variant="primary" disabled={!ok} onClick={() => close(d)}>Show this day</Button>
      </>}>
      <Field label="Day"><TextInput type="date" value={d} onInput={setD} /></Field>
    </SheetFrame>
  );
}

function pickDay(date: ISODate): Promise<ISODate | undefined> {
  return openSheet<ISODate>(ctl => <DaySheet date={date} close={d => ctl.close(d)} />);
}

// ------------------------------------------------------------------ the day: calories and macros

function DaySummary({ client, totals }: { client: Client; totals: Totals }) {
  const t = client.targets;
  if (!t) {
    return (
      <Card class="stack stack-16">
        <span class="stat__value num">{fmtNum(totals.kcal)}<span class="stat__unit">kcal eaten</span></span>
        <MacroBar p={totals.p} c={totals.c} f={totals.f} />
        <div class="nu-prompt">
          <div class="stack stack-4">
            <span class="strong">No targets yet</span>
            <span class="t-small muted">Set daily calories and macros to see what {firstName(client.name)} has left each day.</span>
          </div>
          <Button variant="primary" onClick={() => openTargetsEditor(client)}><Target size={16} />Set targets</Button>
        </div>
      </Card>
    );
  }
  const left = t.kcal - totals.kcal;
  return (
    <Card class="nu-day">
      <div class="nu-day__top">
        <Ring value={totals.kcal} max={t.kcal} size={136} stroke={10} label={`${fmtNum(totals.kcal)} of ${fmtNum(t.kcal)} kcal eaten`}>
          <div class="nu-ring">
            <span class="nu-ring__num num">{fmtNum(Math.abs(left))}</span>
            <span class="t-micro muted">{left >= 0 ? 'kcal left' : 'kcal over'}</span>
          </div>
        </Ring>
        <div class="nu-day__figs">
          <Stat small label="Eaten" value={<span class="num">{fmtNum(totals.kcal)}</span>} unit="kcal" />
          <Stat small label="Target" value={<span class="num">{fmtNum(t.kcal)}</span>} unit="kcal" />
        </div>
      </div>
      <div class="nu-macros">
        {MACROS.map(m => {
          const eaten = Math.round(totals[m.key]);
          const goal = t[m.of];
          const rest = goal - eaten;
          return (
            <div key={m.key} class="nu-macro">
              <span class="nu-macro__label"><span class="swatch" style={{ background: MACRO_COLOR[m.key] }} />{m.label}</span>
              <Meter value={eaten} max={goal} color={MACRO_COLOR[m.key]} label={`${m.label}: ${fmtNum(eaten)} of ${fmtNum(goal)} g`} />
              <span class="nu-macro__val num"><span class="strong">{fmtNum(eaten)}</span><span class="faint"> / {fmtNum(goal)} g</span></span>
              <span class="t-micro faint num">{goal > 0 ? (rest >= 0 ? `${fmtNum(rest)} g left` : `${fmtNum(-rest)} g over`) : 'No target'}</span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ the day: meals

function MealCard({ client, date, meal, entries }: { client: Client; date: ISODate; meal: MealKey; entries: FoodEntry[] }) {
  const label = MEAL_LABEL[meal];
  const t = sumEntries(entries);
  const edit = async (e: FoodEntry) => {
    const res = await openAmountEditor({ title: e.name, eyebrow: `${MEAL_LABEL[e.meal] ?? label} · ${dayLabel(date).label}`, item: toPicked(e), meal, canDelete: true });
    if (!res) return;
    if (res === 'delete') {
      if (!(await confirm({ title: `Remove ${e.name}?`, body: `It comes off the diary for ${dayWords(date)}.`, confirm: 'Remove', danger: true }))) return;
      removeFoodEntry(client.id, date, e.id);
      toast('Removed from the diary', { action: { label: 'Undo', run: () => addFoodEntries(client.id, date, [e]) } });
      return;
    }
    const to = res.meal ?? meal;
    updateFoodEntry(client.id, date, { ...toEntry(res.item, to), id: e.id });
    toast(to !== meal ? `Moved to ${MEAL_LABEL[to].toLowerCase()}` : 'Saved');
  };
  return (
    <Card flush class="nu-meal">
      <div class="nu-meal__head">
        <h3 class="display t-h4 grow">{label}</h3>
        {entries.length ? <span class="t-small muted num nowrap">{kcalText(t.kcal)} · P {g1(t.p)}</span> : null}
      </div>
      {entries.length ? (
        <div class="list">
          {entries.map(e => (
            <button key={e.id} type="button" class="row row--click nu-entry" onClick={() => void edit(e)}>
              <span class="row__body">
                <span class="row__title">{e.name}</span>
                <span class="row__sub num">{amountText(e)} · {macroText(e)}</span>
              </span>
              <span class="nu-entry__kcal num">{fmtNum(e.kcal)}<span class="nu-entry__unit">kcal</span></span>
            </button>
          ))}
        </div>
      ) : <p class="nu-meal__empty t-small faint">Nothing logged for {label.toLowerCase()} yet.</p>}
      <button type="button" class="nu-meal__add" aria-label={`Add food to ${label.toLowerCase()}`} onClick={() => openFoodPicker({ clientId: client.id, date, meal })}>
        <Plus size={16} />Add food
      </button>
    </Card>
  );
}

/** The note for one day. Typed text is kept locally and saved when the field is left. */
function DayNote({ clientId, date, value }: { clientId: string; date: ISODate; value: string }) {
  const [text, setText] = useState(value);
  const saved = useRef(value);
  const latest = useRef(value);
  latest.current = text;
  useEffect(() => {
    if (value !== saved.current) { saved.current = value; setText(value); }
  }, [value]);
  const commit = () => {
    const next = latest.current.trim() ? latest.current.slice(0, 1000) : '';
    if (next === saved.current) return;
    saved.current = next;
    setDayNote(clientId, date, next);
  };
  useEffect(() => commit, []);
  return (
    <Field label="Note for the day">
      <TextArea value={text} onInput={setText} onBlur={commit} rows={2} maxLength={1000} placeholder="Hunger, energy, a meal out, anything worth remembering" />
    </Field>
  );
}

interface LoggedDay { date: ISODate; entries: FoodEntry[]; }

function loggedDays(cd: ClientData | undefined): LoggedDay[] {
  const out: LoggedDay[] = [];
  for (const [mk, month] of Object.entries(cd?.diary ?? {})) {
    for (const [dk, day] of Object.entries(month?.days ?? {})) if (day?.entries?.length) out.push({ date: `${mk}-${dk}`, entries: day.entries });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : -1));
}

const entrySig = (e: FoodEntry): string => [e.meal, e.name, e.qty, e.unit, e.kcal].join('|');

function CopySheet({ client, to, close }: { client: Client; to: ISODate; close: () => void }) {
  const cd = useStore(s => s.clientData[client.id]);
  const [only, setOnly] = useState<MealKey | 'all'>('all');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    const months = uniq([monthKey(to), monthKey(today()), ...[...client.idx.d].sort().reverse().slice(0, 3)]);
    Promise.all(months.map(m => ensureDiary(client.id, m))).catch(() => {}).then(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, []);
  const list = useMemo(() => loggedDays(cd)
    .filter(d => d.date !== to)
    .map(d => ({ date: d.date, entries: only === 'all' ? d.entries : d.entries.filter(e => e.meal === only) }))
    .filter(d => d.entries.length)
    .slice(0, 30), [cd?.diary, to, only]);
  const copy = (d: LoggedDay) => {
    const now = () => diaryDay(getState().clientData[client.id], to)?.entries ?? [];
    const before = new Set(now().map(e => e.id));
    const copied = new Set(d.entries.map(entrySig));
    copyDay(client.id, d.entries, to);
    toast(`${plural(d.entries.length, 'food')} copied from ${dayWords(d.date)}`, {
      action: { label: 'Undo', run: () => now().filter(e => !before.has(e.id) && copied.has(entrySig(e))).forEach(e => removeFoodEntry(client.id, to, e.id)) },
    });
    close();
  };
  return (
    <SheetFrame bodyClass="nu" title="Copy from another day" eyebrow={`Into ${dayWords(to)}`} onClose={close}>
      <div class="chips chips--scroll" role="group" aria-label="What to copy">
        <Chip pressed={only === 'all'} onClick={() => setOnly('all')}>Everything</Chip>
        {MEALS.map(m => <Chip key={m} pressed={only === m} onClick={() => setOnly(m)}>{MEAL_LABEL[m]}</Chip>)}
      </div>
      {!ready ? <Loading label="Looking through the diary" /> : list.length ? (
        <>
          <Card flush>
            <div class="list">
              {list.map(d => {
                const t = sumEntries(d.entries);
                const names = dayLabel(d.date);
                return (
                  <button key={d.date} type="button" class="row row--click nu-entry" onClick={() => copy(d)}>
                    <span class="row__body">
                      <span class="row__title">{names.label}</span>
                      <span class="row__sub num">{plural(d.entries.length, 'food')} · {kcalText(t.kcal)} · P {g1(t.p)}</span>
                    </span>
                    <Copy size={18} class="faint" />
                  </button>
                );
              })}
            </div>
          </Card>
          <p class="t-small faint">The foods are added to whatever is already logged for {dayWords(to)}.</p>
        </>
      ) : (
        <Empty art={<Bowl />} title="Nothing to copy yet">
          {only === 'all' ? 'No other day has food logged.' : `No other day has ${MEAL_LABEL[only].toLowerCase()} logged.`}
        </Empty>
      )}
    </SheetFrame>
  );
}

function DayView({ client, cd, date }: { client: Client; cd: ClientData; date: ISODate }) {
  const day = diaryDay(cd, date);
  const entries = day?.entries ?? [];
  const totals = useMemo(() => sumEntries(entries), [entries]);
  const copy = () => void openSheet(ctl => <CopySheet client={client} to={date} close={() => ctl.close()} />);
  return (
    <>
      <DaySummary client={client} totals={totals} />
      <section class="stack stack-12">
        <SecHead title="Meals" action={<Button size="sm" variant="soft" onClick={copy}><Copy size={14} />Copy from another day</Button>} />
        <div class="nu-meals">
          {MEALS.map(m => <MealCard key={m} client={client} date={date} meal={m} entries={entries.filter(e => (MEALS.includes(e.meal) ? e.meal : 'snacks') === m)} />)}
        </div>
      </section>
      <DayNote key={`${client.id}:${date}`} clientId={client.id} date={date} value={day?.note ?? ''} />
    </>
  );
}

// ------------------------------------------------------------------ the day: water and habits

function WaterCard({ client, date, ml }: { client: Client; date: ISODate; ml: number }) {
  const goal = client.targets?.waterMl || 0;
  const set = (v: number) => setWater(client.id, date, Math.max(0, v));
  return (
    <section class="stack stack-12">
      <SecHead title="Water" />
      <Card class="stack stack-12">
        <div class="rowx rowx-12">
          <span class="row__icon"><Droplet size={18} /></span>
          <div class="stack stack-4 grow">
            <span class="stat__value stat__value--sm num">{fmtNum(ml)}<span class="stat__unit">{goal ? `of ${fmtNum(goal)} ml` : 'ml'}</span></span>
            <span class="t-small muted num">{goal ? (ml >= goal ? 'Target reached' : `${fmtNum(goal - ml)} ml to go`) : 'No water target set'}</span>
          </div>
        </div>
        {goal ? <Meter value={ml} max={goal} label={`Water: ${fmtNum(ml)} of ${fmtNum(goal)} ml`} /> : null}
        <div class="nu-water">
          <IconBtn label="Take away 250 ml" variant="soft" class="nu-water__less" onClick={() => set(ml - 250)} disabled={ml <= 0}><Minus size={18} /></IconBtn>
          <Button variant="soft" onClick={() => set(ml + 250)}><Plus size={16} />250 ml</Button>
          <Button variant="soft" onClick={() => set(ml + 500)}><Plus size={16} />500 ml</Button>
        </div>
      </Card>
    </section>
  );
}

function HabitsSheet({ client, close }: { client: Client; close: () => void }) {
  const first = client.habits ?? [];
  const [list, setList] = useState<Habit[]>(() => first.map(h => ({ ...h })));
  const [name, setName] = useState('');
  const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').slice(0, 40);
  const has = (items: Habit[], n: string) => items.some(h => tidy(h.name).toLowerCase() === n.toLowerCase());
  const add = (raw: string) => {
    const n = tidy(raw);
    if (!n) return;
    if (has(list, n)) { toast('That habit is already on the list'); return; }
    if (list.length >= MAX_HABITS) { toast(`${MAX_HABITS} habits is plenty for one day`); return; }
    setList([...list, { id: uid(6), name: n }]);
    if (raw === name) setName('');
  };
  const cleaned = (): Habit[] => {
    const out = list.map(h => ({ id: h.id, name: tidy(h.name) })).filter(h => h.name);
    const typed = tidy(name);
    if (typed && !has(out, typed) && out.length < MAX_HABITS) out.push({ id: uid(6), name: typed });
    return out;
  };
  const changed = () => JSON.stringify(cleaned()) !== JSON.stringify(first.map(h => ({ id: h.id, name: h.name })));
  const save = async () => {
    const out = cleaned();
    const gone = first.filter(h => !out.some(x => x.id === h.id));
    if (gone.length && !(await confirm({
      title: gone.length === 1 ? `Remove “${gone[0].name}”?` : `Remove ${gone.length} habits?`,
      body: 'It leaves the daily checklist. Ticks already made stay stored but are no longer shown.', confirm: 'Remove', danger: true,
    }))) return;
    saveHabits(client.id, out);
    toast('Habits saved');
    close();
  };
  const leave = async () => {
    if (changed() && !(await confirm({ title: 'Leave without saving?', body: 'The changes to the habits will be lost.', confirm: 'Leave', cancel: 'Keep editing' }))) return;
    close();
  };
  const ideas = HABIT_IDEAS.filter(i => !has(list, i));
  return (
    <SheetFrame bodyClass="nu" title="Manage habits" eyebrow={client.name} onClose={() => void leave()}
      foot={<Button variant="primary" block onClick={() => void save()}>Save habits</Button>}>
      <p class="t-small muted">A few small daily things to tick off in the diary. Up to {MAX_HABITS}.</p>
      {list.length ? (
        <div class="stack stack-8">
          {list.map((h, i) => (
            <div key={h.id} class="rowx rowx-8">
              <div class="grow"><TextInput value={h.name} onInput={v => setList(list.map(x => (x.id === h.id ? { ...x, name: v } : x)))} maxLength={40} autoComplete="off" aria-label={`Habit ${i + 1}`} /></div>
              <IconBtn label={`Remove ${h.name || 'this habit'}`} variant="soft" onClick={() => setList(list.filter(x => x.id !== h.id))}><X size={18} /></IconBtn>
            </div>
          ))}
        </div>
      ) : <Card sunk><p class="muted">No habits yet. Add the first one below.</p></Card>}
      <form class="rowx rowx-8" onSubmit={e => { e.preventDefault(); add(name); }}>
        <div class="grow"><TextInput value={name} onInput={setName} maxLength={40} autoComplete="off" enterKeyHint="done" placeholder="Add a habit" aria-label="New habit" /></div>
        <Button type="submit" variant="soft" disabled={!name.trim()}><Plus size={16} />Add</Button>
      </form>
      {ideas.length && list.length < MAX_HABITS ? (
        <div class="stack stack-8">
          <span class="eyebrow">Ideas</span>
          <div class="chips">{ideas.map(i => <button key={i} type="button" class="chip" onClick={() => add(i)}><Plus size={14} />{i}</button>)}</div>
        </div>
      ) : null}
    </SheetFrame>
  );
}

function openHabits(client: Client): void {
  void openSheet(ctl => <HabitsSheet client={client} close={() => ctl.close()} />, { sticky: true });
}

function HabitsCard({ client, date, done }: { client: Client; date: ISODate; done: Record<string, boolean> }) {
  const habits = client.habits ?? [];
  const count = habits.filter(h => done[h.id]).length;
  return (
    <section class="stack stack-12">
      <SecHead title="Habits" action={habits.length ? <Button size="sm" variant="soft" onClick={() => openHabits(client)}><Pencil size={14} />Manage habits</Button> : null} />
      {habits.length ? (
        <Card flush>
          <div class="list">
            {habits.map(h => {
              const on = !!done[h.id];
              return (
                <button key={h.id} type="button" role="checkbox" aria-checked={on ? 'true' : 'false'} class={cx('row row--click nu-habit', on && 'nu-habit--on')}
                  onClick={() => toggleHabit(client.id, date, h.id, !on)}>
                  <span class="nu-habit__box" aria-hidden="true">{on ? <Check size={16} /> : null}</span>
                  <span class="row__body"><span class="row__title">{h.name}</span></span>
                </button>
              );
            })}
          </div>
          <p class="nu-habit__foot t-small faint num">{count} of {habits.length} done {dayWords(date)}</p>
        </Card>
      ) : (
        <Card sunk class="stack stack-12">
          <p class="muted">No habits yet. Add the few daily things that matter for {firstName(client.name)}, such as steps, sleep or protein at breakfast, and tick them off each day.</p>
          <div><Button variant="soft" onClick={() => openHabits(client)}><Plus size={16} />Add habits</Button></div>
        </Card>
      )}
    </section>
  );
}

function DaySide({ client, cd, date }: { client: Client; cd: ClientData; date: ISODate }) {
  const day = diaryDay(cd, date);
  return (
    <>
      <WaterCard client={client} date={date} ml={day?.waterMl ?? 0} />
      <HabitsCard client={client} date={date} done={day?.habits ?? {}} />
    </>
  );
}

// ------------------------------------------------------------------ the week

function WeekView({ client, cd, days, onOpenDay }: { client: Client; cd: ClientData; days: ISODate[]; onOpenDay: (d: ISODate) => void }) {
  const t = client.targets;
  const rows = useMemo(() => diaryRange(cd, days[0], days[6]), [cd.diary, days[0]]);
  const logged = rows.filter(r => r.logged);
  const n = logged.length;
  const mean = (pick: (x: Totals) => number) => avg(logged.map(r => pick(r.totals)));
  const kcal = Math.round(mean(x => x.kcal));
  const adherence = t && n ? Math.round(avg(logged.map(r => adherenceScore(r.totals.kcal, t.kcal))) * 100) : null;
  const bars = rows.map(r => ({ key: r.date, label: fmtDate(r.date, 'dowShort'), value: r.totals.kcal, tip: fmtDate(r.date, 'weekday') }));
  return (
    <>
      <Card class="stack stack-16">
        <div class="rowx rowx-8 rowx--between rowx--base rowx--wrap">
          <span class="eyebrow">Calories each day</span>
          <span class="t-small muted num">{n} of 7 days logged</span>
        </div>
        <BarChart label="Calories, kcal" bars={bars} height={200} yFormat={v => fmtNum(Math.round(v))} onSelect={onOpenDay}
          target={t ? { y: t.kcal, label: `Target, ${fmtNum(t.kcal)} kcal` } : null}
          empty={<span class="t-small faint">Nothing logged this week</span>} />
        {n ? <p class="t-micro faint">Tap a bar to open that day.</p> : null}
      </Card>

      <div class="nu-stats">
        <Card class="kpi">
          <Stat label="Average" value={n ? <span class="num">{fmtNum(kcal)}</span> : '–'} unit={n ? 'kcal' : undefined}
            foot={!n ? 'Nothing logged' : t ? (Math.abs(kcal - t.kcal) < 1 ? 'On target' : `${gapWords(kcal - t.kcal)} target`) : 'On logged days'} />
        </Card>
        <Card class="kpi">
          <Stat label="Adherence" value={adherence != null ? <span class="num">{adherence}</span> : '–'} unit={adherence != null ? '%' : undefined}
            foot={!t ? 'Needs targets' : n ? 'To the calorie target' : 'Nothing logged'} />
        </Card>
        <Card class="kpi">
          <Stat label="Days logged" value={<span class="num">{n}</span>} unit="of 7" foot="With food in the diary" />
        </Card>
        <Card class="kpi">
          <Stat label="Protein" value={n ? <span class="num">{fmtNum(Math.round(mean(x => x.p)))}</span> : '–'} unit={n ? 'g a day' : undefined}
            foot={t ? `Target ${fmtNum(t.protein)} g` : 'On logged days'} />
        </Card>
      </div>

      <Card class="stack stack-12">
        <span class="eyebrow">Average macros</span>
        {n ? <MacroBar p={mean(x => x.p)} c={mean(x => x.c)} f={mean(x => x.f)} /> : <p class="muted">Log food on at least one day this week to see the split.</p>}
        {n && t ? <p class="t-small muted num">Targets: protein {fmtNum(t.protein)} g · carbs {fmtNum(t.carbs)} g · fat {fmtNum(t.fat)} g</p> : null}
      </Card>

      <section class="stack stack-12">
        <SecHead title="Day by day" />
        <Card flush>
          <div class="list">
            {rows.map(r => (
              <button key={r.date} type="button" class="row row--click nu-entry" onClick={() => onOpenDay(r.date)}>
                <span class="row__body">
                  <span class="row__title">{fmtDate(r.date, 'weekday')}{r.date === today() ? <span class="nu-tag">Today</span> : null}</span>
                  <span class="row__sub num">{r.logged ? `${kcalText(r.totals.kcal)} · ${macroText(r.totals)}` : 'Nothing logged'}</span>
                </span>
                {t && r.logged ? <span class="t-small muted num nowrap">{gapWords(r.totals.kcal - t.kcal)}</span> : null}
                <ChevronRight size={18} class="faint" />
              </button>
            ))}
          </div>
        </Card>
      </section>
    </>
  );
}

function WeekHabits({ client, cd, days }: { client: Client; cd: ClientData; days: ISODate[] }) {
  const habits = client.habits ?? [];
  if (!habits.length) return null;
  return (
    <section class="stack stack-12">
      <SecHead title="Habits" action={<Button size="sm" variant="soft" onClick={() => openHabits(client)}><Pencil size={14} />Manage habits</Button>} />
      <Card class="stack stack-16">
        {habits.map(h => {
          const n = days.filter(d => diaryDay(cd, d)?.habits?.[h.id]).length;
          return (
            <div key={h.id} class="stack stack-6">
              <div class="rowx rowx-8 rowx--between">
                <span class="truncate">{h.name}</span>
                <span class="t-small muted num nowrap">{n} of 7 days</span>
              </div>
              <Meter thin value={n} max={7} label={`${h.name}: ${n} of 7 days`} />
            </div>
          );
        })}
      </Card>
    </section>
  );
}

// ------------------------------------------------------------------ targets and the meal plan

function TargetsCard({ client }: { client: Client }) {
  const t = client.targets;
  if (!t) return null;
  return (
    <section class="stack stack-12">
      <SecHead title="Targets" action={<Button size="sm" variant="soft" onClick={() => openTargetsEditor(client)}><Pencil size={14} />Edit targets</Button>} />
      <Card class="stack stack-12">
        <span class="stat__value num">{fmtNum(t.kcal)}<span class="stat__unit">kcal a day</span></span>
        <MacroBar p={t.protein} c={t.carbs} f={t.fat} />
        <div class="kv">
          <span><Droplet size={13} /> Water</span><span class="num">{fmtNum(t.waterMl)} ml a day</span>
        </div>
      </Card>
    </section>
  );
}

function PlanCard({ client, plan, date }: { client: Client; plan: MealPlan | null; date: ISODate }) {
  const [di, setDi] = useState(0);
  if (!plan) {
    return (
      <section class="stack stack-12">
        <SecHead title="Meal plan" />
        <Card sunk class="stack stack-12">
          <p class="muted">No meal plan yet. Give {firstName(client.name)} example days of eating from your library, or write one just for them.</p>
          <div><Button variant="soft" onClick={() => openAssignMealPlan(client)}><Utensils size={16} />Assign a meal plan</Button></div>
        </Card>
      </section>
    );
  }
  const days = plan.days ?? [];
  const index = Math.min(di, Math.max(0, days.length - 1));
  const day = days[index];
  const totals = day ? planDayTotals(day) : ZERO;
  const target = planTarget(plan);
  const log = (m: MealPlanMeal) => {
    const meal = mealKeyFor(m.name);
    const entries = m.items.map(i => toEntry(toPicked(i), meal));
    if (!entries.length) return;
    addFoodEntries(client.id, date, entries);
    toast(`${m.name} logged for ${dayWords(date)}`, { action: { label: 'Undo', run: () => entries.forEach(e => removeFoodEntry(client.id, date, e.id)) } });
  };
  return (
    <section class="stack stack-12">
      <SecHead title="Meal plan" action={<Button size="sm" variant="soft" onClick={() => openAssignMealPlan(client)}><Pencil size={14} />Change</Button>} />
      <Card flush class="nu-cplan">
        <div class="nu-cplan__head">
          <h3 class="display t-h3">{plan.name}</h3>
          <span class="t-small muted num">{planSummary(plan)}</span>
          {plan.note ? <p class="t-small muted prewrap">{plan.note}</p> : null}
          {days.length > 1 ? (
            <div class="chips chips--scroll" role="group" aria-label="Days of the plan">
              {days.map((d, i) => <Chip key={i} pressed={i === index} onClick={() => setDi(i)}>{d.name || `Day ${i + 1}`}</Chip>)}
            </div>
          ) : null}
          {day
            ? <span class="t-small num"><span class="strong">{day.name || `Day ${index + 1}`}</span> · {kcalText(totals.kcal)}{target ? ` of ${fmtNum(target)}` : ''} · {macroText(totals)}</span>
            : <p class="muted">This plan has no days in it yet.</p>}
        </div>
        {day?.meals.map((m, mi) => {
          const mt = sumEntries(m.items);
          return (
            <div key={mi} class="nu-cplan__meal">
              <div class="rowx rowx-8 rowx--between">
                <div class="stack stack-4">
                  <span class="strong">{m.name}</span>
                  <span class="t-small faint num">{kcalText(mt.kcal)} · {macroText(mt)}</span>
                </div>
                <Button size="sm" variant="soft" class="no-shrink" disabled={!m.items.length} onClick={() => log(m)}><Plus size={14} />Log this meal</Button>
              </div>
              {m.items.length ? (
                <ul class="nu-cplan__items">
                  {m.items.map((it, ii) => <li key={ii}><span>{it.name}</span><span class="faint num nowrap">{amountText(toPicked(it))}</span></li>)}
                </ul>
              ) : <span class="t-small faint">No foods in this meal.</span>}
            </div>
          );
        })}
        {day ? <p class="nu-cplan__foot t-small faint">Logging a meal adds its foods to the diary for {dayWords(date)}.</p> : null}
      </Card>
    </section>
  );
}

// ------------------------------------------------------------------ the tab

export function ClientNutrition({ client }: { client: Client }): VNode {
  const cd = useStore(s => s.clientData[client.id]);
  const weekStart = useStore(s => s.settings.weekStart);
  const [view, setView] = useState<View>('day');
  const [date, setDate] = useState<ISODate>(() => today());
  const [failed, setFailed] = useState(false);
  const days = useMemo(() => weekDays(date, weekStart), [date, weekStart]);
  const months = view === 'week' ? uniq([monthKey(days[0]), monthKey(days[6])]) : [monthKey(date)];
  const wanted = months.join(' ');
  const loadDiary = () => {
    setFailed(false);
    Promise.all(wanted.split(' ').map(m => ensureDiary(client.id, m))).catch(() => setFailed(true));
  };
  useEffect(loadDiary, [client.id, wanted]);
  const loaded = !!cd && months.every(m => !!cd.diary[m]);
  const step = view === 'week' ? 7 : 1;
  const nav = view === 'week' ? weekLabel(days, weekStart) : dayLabel(date);
  const isNow = view === 'week' ? days.includes(today()) : date === today();
  const jump = async () => {
    const d = await pickDay(date);
    if (d) setDate(d);
  };
  const openDay = (d: ISODate) => { setDate(d); setView('day'); };

  return (
    <div class="nu cols cols--wide-left">
      <div class="stack stack-20">
        <div class="nu-bar">
          <Seg label="Show the diary by" value={view} onChange={setView} options={VIEWS} />
          {isNow ? null : <Button variant="ghost" onClick={() => setDate(today())}>{view === 'week' ? 'Back to this week' : 'Back to today'}</Button>}
          <div class="nu-bar__nav">
            <DateNav label={nav.label} sub={nav.sub} onPrev={() => setDate(addDays(date, -step))} onNext={() => setDate(addDays(date, step))} onLabel={() => void jump()} />
          </div>
        </div>
        {failed ? (
          <Banner tone="bad">The diary could not be loaded. <button type="button" class="linkish" onClick={loadDiary}>Try again</button></Banner>
        ) : !loaded || !cd ? <Loading label="Loading the diary" />
          : view === 'day' ? <DayView client={client} cd={cd} date={date} />
            : <WeekView client={client} cd={cd} days={days} onOpenDay={openDay} />}
      </div>
      <div class="stack stack-24">
        {loaded && cd ? (view === 'day' ? <DaySide client={client} cd={cd} date={date} /> : <WeekHabits client={client} cd={cd} days={days} />) : null}
        <TargetsCard client={client} />
        <PlanCard client={client} plan={cd?.mealPlan ?? null} date={date} />
      </div>
    </div>
  );
}
