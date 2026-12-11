/** Meal plans: the editor, the assistant's draft, giving a plan to a client, and the Meal plans tab of the library. */

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ChevronRight, Copy, CopyPlus, Ellipsis, Pencil, Plus, Sparkles, Square, Trash2, UserPlus, X } from 'lucide-preact';
import { AiError, askJson, useAiTask } from '../ai/ai';
import { loadClientContext, mealPlanPrompt } from '../ai/prompts';
import { toMealPlan } from '../ai/shape';
import { MEALS, MEAL_LABEL } from '../data/library';
import { splitMacros, sumEntries, type Totals } from '../lib/calc';
import { nowISO } from '../lib/dates';
import { clone, firstName, fmtNum, plural, round, sum, uid } from '../lib/util';
import { assignMealPlan, deleteMealPlan, saveMealPlan } from '../store/actions';
import { clientList } from '../store/selectors';
import { ensureClient, getState, navigate, useStore } from '../store/store';
import type { Client, MealKey, MealPlan, MealPlanDay, MealPlanItem, MealPlanMeal, NutritionTargets } from '../store/types';
import { AiOnly, Thinking } from '../ui/ai-ui';
import { MacroBar } from '../ui/charts';
import { Badge, Banner, Button, Card, Chip, Empty, Field, IconBtn, Meter, NumInput, Select, Stepper, Switch, TextArea, TextInput } from '../ui/kit';
import { Bowl } from '../ui/motifs';
import { SheetFrame, confirm, menu, openSheet, toast } from '../ui/overlays';
import { pickClient } from './clients';
import { Group, amountText, kcalText, macroText, openAmountEditor, openFoodChooser, toPicked, type Picked } from './nutrition-food';

// ------------------------------------------------------------------ figures

/** A plan may carry the daily calories it was written for (kept alongside the shared MealPlan fields). */
export type PlanX = MealPlan & { targetKcal?: number | null };

const MAX_DAYS = 7;
const MAX_MEALS = 8;

export const planTarget = (p: MealPlan | null | undefined): number | null => (p as PlanX | null | undefined)?.targetKcal || null;
export const planDayTotals = (d: MealPlanDay): Totals => sumEntries(d.meals.flatMap(m => m.items));

/** The average day of a plan (days with nothing in them are left out). */
export function planAverage(p: MealPlan): Totals {
  const days = p.days.map(planDayTotals).filter(t => t.kcal > 0);
  const n = days.length;
  if (!n) return { kcal: 0, p: 0, c: 0, f: 0 };
  return { kcal: Math.round(sum(days.map(d => d.kcal)) / n), p: round(sum(days.map(d => d.p)) / n), c: round(sum(days.map(d => d.c)) / n), f: round(sum(days.map(d => d.f)) / n) };
}

export function planSummary(p: MealPlan): string {
  const a = planAverage(p);
  return [plural(p.days.length, 'day'), a.kcal ? `about ${fmtNum(a.kcal)} kcal a day` : null].filter(Boolean).join(' · ');
}

/** Which diary meal a plan's meal belongs in, going by its name. */
export function mealKeyFor(name: string): MealKey {
  const n = name.toLowerCase();
  if (/break|morning|brunch|suhoor/.test(n)) return 'breakfast';
  if (/lunch|midday|noon/.test(n)) return 'lunch';
  if (/dinner|supper|evening|iftar/.test(n)) return 'dinner';
  return 'snacks';
}

const itemOf = (p: Picked): MealPlanItem => ({ name: p.name, qty: p.qty, unit: p.unit, kcal: p.kcal, p: p.p, c: p.c, f: p.f, foodId: p.foodId ?? null });

function blankPlan(): PlanX {
  const now = nowISO();
  return { id: uid(), name: '', note: '', targetKcal: null, days: [{ name: 'Day 1', meals: MEALS.map(m => ({ name: MEAL_LABEL[m], items: [] })) }], createdAt: now, updatedAt: now };
}

/** Give a plan to a client as their own copy. Asks first when it would replace one. */
export async function assignPlanTo(client: Client, plan: MealPlan): Promise<boolean> {
  await ensureClient(client.id).catch(() => {});
  const current = getState().clientData[client.id]?.mealPlan ?? null;
  if (current && !(await confirm({ title: 'Replace the current meal plan?', body: `${firstName(client.name)} is on “${current.name}”. The food diary is not touched.`, confirm: 'Replace' }))) return false;
  const { demo: _demo, ...rest } = clone(plan);
  assignMealPlan(client.id, { ...rest, id: uid(), updatedAt: nowISO() });
  return true;
}

// ------------------------------------------------------------------ the assistant's draft

interface DraftOpts { clientId?: string; targetKcal?: number | null; }

function DraftPlanSheet({ clientId: fixed, targetKcal, close }: DraftOpts & { close: (plan?: PlanX) => void }) {
  const clients = useStore(s => s.clients);
  const task = useAiTask<PlanX>();
  const [clientId, setClientId] = useState(fixed ?? '');
  const client = clientId ? clients[clientId] : undefined;
  const [kcal, setKcal] = useState<number | null>(targetKcal ?? client?.targets?.kcal ?? null);
  const [days, setDays] = useState(2);
  const [meals, setMeals] = useState(4);
  const [prefs, setPrefs] = useState('');
  const [asked, setAsked] = useState(false);
  const options = useMemo(() => [['', 'No one in particular'] as const, ...clientList(clients).map(c => [c.id, c.name] as const)], [clients]);
  const pickWho = (id: string) => { setClientId(id); const t = id ? clients[id]?.targets : null; if (t) setKcal(t.kcal); };

  const go = async () => {
    const again = asked;
    setAsked(true);
    const plan = await task.run(async ({ signal }) => {
      if (clientId) await loadClientContext(clientId).catch(() => {});
      const own = client?.targets ?? null;
      const targets: NutritionTargets | null = kcal
        ? (own && own.kcal === kcal ? own : { kcal, ...splitMacros(kcal, 30, 40, 30), waterMl: own?.waterMl ?? 2500 })
        : own;
      const raw = await askJson(mealPlanPrompt({ clientId: clientId || null, targets, meals, days, preferences: prefs }), { signal, fresh: again });
      const made = toMealPlan(raw);
      if (!made) throw new AiError('invalid_json', 'The meal plan could not be read.');
      return { ...made, targetKcal: targets?.kcal ?? null };
    });
    if (plan) close(plan);
  };

  return (
    <SheetFrame bodyClass="nu" title="Draft a meal plan" eyebrow="Assistant" onClose={() => close()}
      foot={task.busy
        ? <><div class="nu-pick__sum"><Thinking label="Writing the plan" /></div><Button onClick={task.stop}><Square size={14} />Stop</Button></>
        : <Button variant="primary" block onClick={() => void go()}><Sparkles size={16} />{asked ? 'Try again' : 'Write the plan'}</Button>}>
      <div class="stack stack-16">
        <p class="t-small muted">The assistant writes example days of eating that land near the calorie target. You review and edit every food before anything is saved.</p>
        {fixed ? null : (
          <Field label="Who is it for" hint={client ? 'Their goal, targets and notes are sent to the assistant with this request.' : undefined}>
            <Select value={clientId} onChange={pickWho} options={options} />
          </Field>
        )}
        <Field label="Daily calories" hint={kcal ? undefined : 'Leave empty and the assistant chooses a sensible number.'}>
          <NumInput value={kcal} onChange={setKcal} suffix="kcal" min={0} max={7000} dp={0} placeholder="e.g. 1800" />
        </Field>
        <div class="form-grid">
          <Group label="Different days"><Stepper label="days" value={days} min={1} max={MAX_DAYS} onChange={setDays} format={v => plural(v, 'day')} /></Group>
          <Group label="Meals a day"><Stepper label="meals a day" value={meals} min={2} max={6} onChange={setMeals} format={v => plural(v, 'meal')} /></Group>
        </div>
        <Field label="Likes, dislikes and anything to avoid">
          <TextArea value={prefs} onInput={setPrefs} rows={3} maxLength={600} placeholder="e.g. Halal, no fish, cooks once a day, likes Lebanese food, lactose is fine" />
        </Field>
        {task.busy ? <p class="t-small faint">This can take up to a minute.</p> : null}
        {task.error ? <Banner tone="bad">{task.error}</Banner> : null}
      </div>
    </SheetFrame>
  );
}

/** Ask the assistant for a plan. Resolves with an unsaved draft for the editor. */
export function openDraftPlan(opts: DraftOpts = {}): Promise<PlanX | undefined> {
  return openSheet<PlanX>(ctl => <DraftPlanSheet {...opts} close={p => ctl.close(p)} />, { sticky: true });
}

// ------------------------------------------------------------------ the editor

interface EditorOpts {
  plan?: MealPlan;
  /** write the plan for this client instead of the library */
  clientId?: string;
  /** the plan is the client's own copy: saving updates it in place */
  assigned?: boolean;
}

function PlanEditor({ plan, clientId, assigned, close }: EditorOpts & { close: (saved?: MealPlan) => void }) {
  const client = useStore(s => (clientId ? s.clients[clientId] : undefined));
  const inLibrary = !!plan && !!getState().mealPlans[plan.id];
  const isNew = !plan || (!assigned && !inLibrary);
  const [p, setP] = useState<PlanX>(() => (plan ? { ...clone(plan), days: clone(plan.days ?? []) } : blankPlan()));
  const [di, setDi] = useState(0);
  const [keep, setKeep] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const dirty = useRef(!!plan && isNew);
  const change = (fn: (x: PlanX) => PlanX) => { dirty.current = true; setError(null); setP(fn); };
  const days = p.days;
  const dayIndex = Math.min(di, Math.max(0, days.length - 1));
  const day = days[dayIndex];
  const target = p.targetKcal || null;

  const editDay = (fn: (d: MealPlanDay) => MealPlanDay) => change(x => ({ ...x, days: x.days.map((d, i) => (i === dayIndex ? fn(d) : d)) }));
  const editMeal = (mi: number, fn: (m: MealPlanMeal) => MealPlanMeal) => editDay(d => ({ ...d, meals: d.meals.map((m, i) => (i === mi ? fn(m) : m)) }));

  const addDay = () => {
    if (days.length >= MAX_DAYS) { toast('A plan holds up to seven days'); return; }
    change(x => ({ ...x, days: [...x.days, { name: `Day ${x.days.length + 1}`, meals: MEALS.map(m => ({ name: MEAL_LABEL[m], items: [] })) }] }));
    setDi(days.length);
  };
  const duplicateDay = () => {
    if (!day) return;
    if (days.length >= MAX_DAYS) { toast('A plan holds up to seven days'); return; }
    change(x => ({ ...x, days: [...x.days.slice(0, dayIndex + 1), { ...clone(day), name: `${day.name} copy`.slice(0, 40) }, ...x.days.slice(dayIndex + 1)] }));
    setDi(dayIndex + 1);
  };
  const removeDay = async () => {
    if (!day) return;
    if (day.meals.some(m => m.items.length) && !(await confirm({ title: `Delete ${day.name || 'this day'}?`, body: 'Its meals go with it.', danger: true }))) return;
    change(x => ({ ...x, days: x.days.filter((_, i) => i !== dayIndex) }));
    setDi(Math.max(0, dayIndex - 1));
  };
  const addMeal = () => {
    if (!day) return;
    if (day.meals.length >= MAX_MEALS) { toast('That is plenty of meals for one day'); return; }
    const free = MEALS.map(m => MEAL_LABEL[m]).find(n => !day.meals.some(m => m.name.trim().toLowerCase() === n.toLowerCase()));
    editDay(d => ({ ...d, meals: [...d.meals, { name: free ?? `Meal ${d.meals.length + 1}`, items: [] }] }));
  };
  const removeMeal = async (mi: number) => {
    const m = day?.meals[mi];
    if (!m) return;
    if (m.items.length && !(await confirm({ title: `Remove ${m.name || 'this meal'}?`, body: `${plural(m.items.length, 'food')} will be removed with it.`, danger: true, confirm: 'Remove' }))) return;
    editDay(d => ({ ...d, meals: d.meals.filter((_, i) => i !== mi) }));
  };
  const addFood = (mi: number) => {
    const m = day?.meals[mi];
    if (!m) return;
    void openFoodChooser({
      title: 'Add food', eyebrow: [day.name, m.name].filter(Boolean).join(' · '), cta: `Add to ${(m.name || 'this meal').toLowerCase()}`,
      onAdd: items => {
        const added = items.map(itemOf);
        editMeal(mi, x => ({ ...x, items: [...x.items, ...added] }));
        return () => editMeal(mi, x => ({ ...x, items: x.items.filter(i => !added.includes(i)) }));
      },
    });
  };
  const editItem = async (mi: number, ii: number) => {
    const it = day?.meals[mi]?.items[ii];
    if (!it) return;
    const res = await openAmountEditor({ title: it.name, eyebrow: day.meals[mi].name, item: toPicked(it), canDelete: true });
    if (!res) return;
    if (res === 'delete') editMeal(mi, m => ({ ...m, items: m.items.filter(x => x !== it) }));
    else editMeal(mi, m => ({ ...m, items: m.items.map(x => (x === it ? itemOf(res.item) : x)) }));
  };
  const draft = async () => {
    const has = days.some(d => d.meals.some(m => m.items.length));
    if (has && !(await confirm({ title: 'Replace what is here?', body: 'The assistant writes a whole new plan in place of these days.', confirm: 'Replace' }))) return;
    const made = await openDraftPlan({ clientId, targetKcal: target ?? client?.targets?.kcal ?? null });
    if (!made) return;
    change(x => ({ ...x, name: x.name.trim() || made.name, note: x.note?.trim() ? x.note : made.note, targetKcal: made.targetKcal ?? x.targetKcal ?? null, days: made.days }));
    setDi(0);
  };

  const save = async () => {
    const name = p.name.trim().replace(/\s+/g, ' ');
    const cleaned = days
      .map((d, i) => ({ name: d.name.trim().slice(0, 40) || `Day ${i + 1}`, meals: d.meals.filter(m => m.items.length).map((m, j) => ({ name: m.name.trim().slice(0, 40) || `Meal ${j + 1}`, items: m.items })) }))
      .filter(d => d.meals.length);
    if (!name) { setError('Give the plan a name.'); return; }
    if (!cleaned.length) { setError('Add at least one food to a meal.'); return; }
    const now = nowISO();
    const out: PlanX = { ...p, name: name.slice(0, 80), note: (p.note ?? '').trim().slice(0, 800), targetKcal: target, days: cleaned, updatedAt: now };
    if (clientId) {
      const current = assigned ? null : getState().clientData[clientId]?.mealPlan ?? null;
      if (current && !(await confirm({ title: 'Replace the current meal plan?', body: `${firstName(client?.name ?? 'This client')} is on “${current.name}”. The food diary is not touched.`, confirm: 'Replace' }))) return;
      assignMealPlan(clientId, out);
      if (!assigned && keep) saveMealPlan({ ...clone(out), id: uid() });
      toast(assigned ? 'Meal plan updated' : `Meal plan set for ${firstName(client?.name ?? 'the client')}`);
    } else {
      saveMealPlan(out);
      toast(isNew ? 'Meal plan saved' : 'Meal plan updated');
    }
    close(out);
  };
  const leave = async () => {
    if (dirty.current && !(await confirm({ title: 'Leave without saving?', body: 'The changes to this meal plan will be lost.', confirm: 'Leave', cancel: 'Keep editing' }))) return;
    close();
  };

  const totals = day ? planDayTotals(day) : { kcal: 0, p: 0, c: 0, f: 0 };
  const diff = target ? totals.kcal - target : 0;

  return (
    <SheetFrame bodyClass="nu" title={isNew ? 'New meal plan' : 'Edit meal plan'} eyebrow={client ? client.name : 'Library'} onClose={() => void leave()}
      headEnd={<AiOnly><Button size="sm" variant="soft" onClick={() => void draft()}><Sparkles size={15} />Draft</Button></AiOnly>}
      foot={<Button variant="primary" block onClick={() => void save()}>{clientId && !assigned ? `Save for ${firstName(client?.name ?? 'client')}` : 'Save meal plan'}</Button>}>
      <div class="stack stack-16">
        <div class="nu-planmeta">
          <Field label="Name">
            <TextInput value={p.name} onInput={v => change(x => ({ ...x, name: v }))} placeholder="e.g. Lean day, 1,800 kcal" maxLength={80} autoComplete="off" />
          </Field>
          <Field label="Daily calories" hint="Optional. Each day is measured against it.">
            <NumInput value={p.targetKcal ?? null} onChange={v => change(x => ({ ...x, targetKcal: v }))} suffix="kcal" min={0} max={7000} dp={0} />
          </Field>
        </div>
        <Field label="Note for the client">
          <TextArea value={p.note ?? ''} onInput={v => change(x => ({ ...x, note: v }))} rows={2} maxLength={800} placeholder="Who it suits, how to swap foods, what to do when eating out" />
        </Field>

        <div class="stack stack-8">
          <span class="eyebrow">Days</span>
          <div class="chips chips--scroll" role="group" aria-label="Days of the plan">
            {days.map((d, i) => <Chip key={i} pressed={i === dayIndex} onClick={() => setDi(i)}>{d.name.trim() || `Day ${i + 1}`}</Chip>)}
            <Chip onClick={addDay}><Plus size={14} />Day</Chip>
          </div>
        </div>

        {day ? (
          <>
            <div class="rowx rowx-8">
              <div class="grow"><TextInput value={day.name} onInput={v => editDay(d => ({ ...d, name: v }))} maxLength={40} aria-label="Day name" placeholder={`Day ${dayIndex + 1}`} /></div>
              <IconBtn label="Duplicate this day" variant="soft" onClick={duplicateDay}><CopyPlus size={18} /></IconBtn>
              <IconBtn label="Delete this day" variant="soft" onClick={() => void removeDay()} disabled={days.length < 2}><Trash2 size={18} /></IconBtn>
            </div>

            <Card sunk class="stack stack-12">
              <div class="rowx rowx-8 rowx--between rowx--base rowx--wrap">
                <span class="stat__value stat__value--sm num">{fmtNum(totals.kcal)}<span class="stat__unit">kcal{target ? ` of ${fmtNum(target)}` : ''}</span></span>
                {target ? <span class="t-small muted num">{Math.abs(diff) < 1 ? 'On target' : `${fmtNum(Math.abs(diff))} ${diff > 0 ? 'over' : 'under'}`}</span> : null}
              </div>
              {target ? <Meter thin value={totals.kcal} max={target} label="Calories against the daily target" /> : null}
              <MacroBar p={totals.p} c={totals.c} f={totals.f} />
            </Card>

            <div class="nu-mealgrid">
              {day.meals.map((m, mi) => {
                const mt = sumEntries(m.items);
                return (
                  <Card flush key={mi} class="nu-meal">
                    <div class="nu-meal__head">
                      <TextInput small class="nu-meal__name" value={m.name} onInput={v => editMeal(mi, x => ({ ...x, name: v }))} maxLength={40} aria-label="Meal name" placeholder={`Meal ${mi + 1}`} />
                      <span class="t-small faint num nowrap">{kcalText(mt.kcal)}</span>
                      <IconBtn label={`Remove ${m.name || 'this meal'}`} size="sm" onClick={() => void removeMeal(mi)}><X size={16} /></IconBtn>
                    </div>
                    {m.items.length ? (
                      <div class="list">
                        {m.items.map((it, ii) => (
                          <button key={ii} type="button" class="row row--click nu-entry" onClick={() => void editItem(mi, ii)}>
                            <span class="row__body">
                              <span class="row__title">{it.name}</span>
                              <span class="row__sub num">{amountText(toPicked(it))} · {macroText(it)}</span>
                            </span>
                            <span class="nu-entry__kcal num">{fmtNum(it.kcal)}<span class="nu-entry__unit">kcal</span></span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <button type="button" class="nu-meal__add" onClick={() => addFood(mi)}><Plus size={16} />Add food</button>
                  </Card>
                );
              })}
            </div>
            <Button variant="soft" onClick={addMeal}><Plus size={16} />Add a meal</Button>
          </>
        ) : (
          <Card sunk class="stack stack-8"><p class="muted">This plan has no days yet.</p><Button variant="soft" onClick={addDay}><Plus size={16} />Add a day</Button></Card>
        )}

        {clientId && !assigned ? (
          <div class="setting">
            <div class="setting__text"><span class="strong">Keep a copy in my library</span><span class="t-small muted">So the same plan can be given to other clients.</span></div>
            <Switch label="Keep a copy in my library" checked={keep} onChange={setKeep} />
          </div>
        ) : null}
        {error ? <Banner tone="bad">{error}</Banner> : null}
      </div>
    </SheetFrame>
  );
}

/** Write or edit a meal plan. Resolves with the saved plan. */
export function openMealPlanEditor(opts: EditorOpts = {}): Promise<MealPlan | undefined> {
  return openSheet<MealPlan>(ctl => <PlanEditor {...opts} close={p => ctl.close(p)} />, { tall: true, wide: true, sticky: true });
}

// ------------------------------------------------------------------ giving a plan to a client

function AssignSheet({ client, close }: { client: Client; close: () => void }) {
  const plans = useStore(s => s.mealPlans);
  const current = useStore(s => s.clientData[client.id]?.mealPlan ?? null);
  const list = useMemo(() => Object.values(plans).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)), [plans]);
  const who = firstName(client.name);
  useEffect(() => { void ensureClient(client.id).catch(() => {}); }, [client.id]);

  const give = async (plan: MealPlan) => {
    if (await assignPlanTo(client, plan)) { toast(`${plan.name} set for ${who}`); close(); }
  };
  const remove = async () => {
    if (!current) return;
    if (await confirm({ title: 'Take this meal plan away?', body: `${who} will have no meal plan. The food diary is not touched.`, confirm: 'Remove', danger: true })) {
      assignMealPlan(client.id, null);
      toast('Meal plan removed');
      close();
    }
  };
  const fresh = async () => { close(); await openMealPlanEditor({ clientId: client.id }); };
  const draft = async () => {
    const made = await openDraftPlan({ clientId: client.id, targetKcal: client.targets?.kcal ?? null });
    if (!made) return;
    close();
    await openMealPlanEditor({ plan: made, clientId: client.id });
  };

  return (
    <SheetFrame bodyClass="nu" title="Meal plan" eyebrow={client.name} onClose={close}>
      <div class="stack stack-20">
        {current ? (
          <section class="stack stack-8">
            <span class="eyebrow">Current plan</span>
            <Card class="stack stack-12">
              <div class="stack stack-4"><span class="strong">{current.name}</span><span class="t-small muted num">{planSummary(current)}</span></div>
              <div class="rowx rowx-8 rowx--wrap">
                <Button size="sm" variant="soft" onClick={() => { close(); void openMealPlanEditor({ plan: current, clientId: client.id, assigned: true }); }}><Pencil size={14} />Edit for {who}</Button>
                <Button size="sm" variant="danger" onClick={() => void remove()}><Trash2 size={14} />Remove</Button>
              </div>
            </Card>
          </section>
        ) : null}
        <section class="stack stack-8">
          <span class="eyebrow">{current ? 'Switch to one from your library' : 'From your library'}</span>
          {list.length ? (
            <Card flush>
              <div class="list">
                {list.map(pl => (
                  <button key={pl.id} type="button" class="row row--click" onClick={() => void give(pl)}>
                    <span class="row__body"><span class="row__title">{pl.name}</span><span class="row__sub num">{planSummary(pl)}</span></span>
                    <ChevronRight size={18} class="faint" />
                  </button>
                ))}
              </div>
            </Card>
          ) : <Card sunk><p class="muted">Your library has no meal plans yet. Write one below and it can be reused for every client.</p></Card>}
        </section>
        <div class="rowx rowx-8 rowx--wrap">
          <Button onClick={() => void fresh()}><Plus size={16} />Write a new plan</Button>
          <AiOnly><Button onClick={() => void draft()}><Sparkles size={16} />Draft with the assistant</Button></AiOnly>
        </div>
      </div>
    </SheetFrame>
  );
}

/** Choose a meal plan for a client, or give them the one passed in. */
export function openAssignMealPlan(client: Client, plan?: MealPlan): void {
  if (plan) {
    void assignPlanTo(client, plan).then(ok => { if (ok) toast(`${plan.name} set for ${firstName(client.name)}`); });
    return;
  }
  void openSheet(ctl => <AssignSheet client={client} close={() => ctl.close()} />);
}

// ------------------------------------------------------------------ the Meal plans tab of the library

function PlanCard({ plan }: { plan: MealPlan }) {
  const avg = planAverage(plan);
  const assign = async () => {
    const c = await pickClient(`Give “${plan.name}” to`);
    if (!c) return;
    if (await assignPlanTo(c, plan)) {
      toast(`Set for ${firstName(c.name)}`, { action: { label: 'Open', run: () => navigate({ page: 'client', id: c.id, tab: 'nutrition' }) } });
    }
  };
  const duplicate = () => {
    const { demo: _demo, ...rest } = clone(plan);
    saveMealPlan({ ...rest, id: uid(), name: `${plan.name} copy`.slice(0, 80), createdAt: nowISO(), updatedAt: nowISO() });
    toast('Copy made');
  };
  const remove = async () => {
    if (await confirm({ title: `Delete ${plan.name}?`, body: 'Clients who were given this plan keep their own copy.', danger: true })) {
      deleteMealPlan(plan.id);
      toast('Meal plan deleted');
    }
  };
  const more = () => menu({
    title: plan.name,
    items: [
      { label: 'Edit', icon: <Pencil size={18} />, run: () => void openMealPlanEditor({ plan }) },
      { label: 'Give to a client', icon: <UserPlus size={18} />, run: () => void assign() },
      { label: 'Duplicate', icon: <Copy size={18} />, run: duplicate },
      { label: 'Delete', icon: <Trash2 size={18} />, danger: true, run: () => void remove() },
    ],
  });
  return (
    <Card class="nu-plan">
      <button type="button" class="nu-plan__main" onClick={() => void openMealPlanEditor({ plan })}>
        <span class="display t-h3">{plan.name}</span>
        {plan.note ? <span class="t-small muted clamp-2">{plan.note}</span> : null}
        <span class="nu-plan__badges">
          <Badge>{plural(plan.days.length, 'day')}</Badge>
          {avg.kcal ? <Badge>{fmtNum(avg.kcal)} kcal a day</Badge> : null}
          {avg.p ? <Badge>Protein {fmtNum(avg.p)} g</Badge> : null}
        </span>
      </button>
      {avg.kcal ? <MacroBar p={avg.p} c={avg.c} f={avg.f} showLegend={false} /> : null}
      <div class="nu-plan__foot">
        <Button size="sm" variant="soft" onClick={() => void assign()}><UserPlus size={14} />Give to a client</Button>
        <IconBtn label={`More for ${plan.name}`} size="sm" onClick={more}><Ellipsis size={18} /></IconBtn>
      </div>
    </Card>
  );
}

/** The Meal plans tab of the library. */
export function MealPlansLibrary() {
  const plans = useStore(s => s.mealPlans);
  const list = useMemo(() => Object.values(plans).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)), [plans]);
  const draft = async () => {
    const made = await openDraftPlan();
    if (made) await openMealPlanEditor({ plan: made });
  };
  const actions = (
    <>
      <AiOnly><Button onClick={() => void draft()}><Sparkles size={16} />Draft with the assistant</Button></AiOnly>
      <Button variant="primary" onClick={() => void openMealPlanEditor()}><Plus size={16} />New meal plan</Button>
    </>
  );
  if (!list.length) {
    return (
      <Empty art={<Bowl />} title="No meal plans yet" action={<div class="rowx rowx-8 rowx--wrap" style={{ justifyContent: 'center' }}>{actions}</div>}>
        Write example days of eating once, then give them to any client. Each client gets their own copy to adjust.
      </Empty>
    );
  }
  return (
    <div class="nu stack stack-16">
      <div class="nu-libbar">
        <span class="t-small faint grow num">{plural(list.length, 'meal plan')}</span>
        {actions}
      </div>
      <div class="nu-plans">{list.map(p => <PlanCard key={p.id} plan={p} />)}</div>
    </div>
  );
}
