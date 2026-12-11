/** Foods: amounts, the picker that adds them to a diary or a plan, the entry editor, the coach's own foods, and the Foods tab of the library. */

import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Camera, Check, ChevronRight, CopyPlus, Minus, Pencil, Plus, Sparkles, Square, Trash2, Undo2, X } from 'lucide-preact';
import { askJson, useAi, useAiTask } from '../ai/ai';
import { mealEstimatePrompt } from '../ai/prompts';
import { toFoods } from '../ai/shape';
import { FOOD_CATS, FOOD_CAT_LABEL, MEALS, MEAL_LABEL, allFoods, foodMacros, foodUnit, getFood, searchFoods } from '../data/library';
import { macroKcal } from '../lib/calc';
import { relDay, type ISODate } from '../lib/dates';
import { fmtNum, round, sum, uid } from '../lib/util';
import { addFoodEntries, deleteCustomFood, removeFoodEntry, saveCustomFood, shrinkImage } from '../store/actions';
import { getState, useStore } from '../store/store';
import type { ClientData, DiaryDay, Food, FoodEntry, MealKey } from '../store/types';
import { Thinking } from '../ui/ai-ui';
import { MacroBar } from '../ui/charts';
import { Badge, Banner, Button, Card, Chip, Empty, Field, IconBtn, NumInput, SearchBox, Seg, Select, Switch, Tabs, TextArea, TextInput, cx } from '../ui/kit';
import { Bowl } from '../ui/motifs';
import { SheetFrame, confirm, openSheet, toast } from '../ui/overlays';

// ------------------------------------------------------------------ amounts

/** A food with an amount, before it belongs to a diary meal or a plan. */
export type Picked = Omit<FoodEntry, 'id' | 'meal'>;

export const isMass = (unit: string): boolean => unit === 'g' || unit === 'ml';
/** Grams with one decimal only where it matters (0.4, 7.5, 31). */
export const g1 = (v: number): string => fmtNum(v, Math.abs(v) < 10 && v % 1 !== 0 ? 1 : 0);
export const kcalText = (v: number): string => `${fmtNum(Math.round(v))} kcal`;
export const macroText = (m: { p: number; c: number; f: number }): string => `P ${g1(m.p)} · C ${g1(m.c)} · F ${g1(m.f)}`;

/** "150 g", "1 breast · 172 g", "2 × large egg · 100 g", "1 serving". */
export function amountText(e: { qty: number; unit: string; grams?: number | null; foodId?: string | null }): string {
  const q = fmtNum(e.qty, 2);
  if (isMass(e.unit)) return `${q} ${e.unit}`;
  const word = e.unit === 'serving' && e.qty !== 1 ? 'servings' : e.unit;
  const base = /^\d/.test(e.unit) ? (e.qty === 1 ? e.unit : `${q} × ${e.unit.replace(/^1 /, '')}`) : `${q} ${word}`;
  if (!e.grams) return base;
  const ml = e.foodId ? !!getFood(e.foodId, getState().customFoods)?.ml : false;
  return `${base} · ${fmtNum(e.grams)} ${ml ? 'ml' : 'g'}`;
}

export const toEntry = (p: Picked, meal: MealKey): FoodEntry => ({
  id: uid(8), meal, name: p.name, qty: p.qty, unit: p.unit, grams: p.grams ?? null, kcal: p.kcal, p: p.p, c: p.c, f: p.f, foodId: p.foodId ?? null,
});

export const toPicked = (e: { name: string; qty: number; unit: string; grams?: number | null; kcal: number; p: number; c: number; f: number; foodId?: string | null }): Picked => ({
  name: e.name, qty: e.qty, unit: e.unit, grams: e.grams ?? (isMass(e.unit) ? e.qty : null), kcal: e.kcal, p: e.p, c: e.c, f: e.f, foodId: e.foodId ?? null,
});

interface UnitOpt { key: string; label: string; grams: number; }

/** The ways a food can be measured: its servings first, then plain grams (or millilitres). */
function unitsOf(food: Food): UnitOpt[] {
  const u = foodUnit(food);
  const servings = (food.serv ?? []).filter(s => s && s.l && s.g > 0 && !isMass(s.l)).map(s => ({ key: s.l, label: s.l, grams: s.g }));
  return [...servings, { key: u, label: u, grams: 1 }];
}

function startAmount(food: Food, prev?: Picked | null): { unit: string; qty: number | null } {
  const units = unitsOf(food);
  if (prev) {
    if (isMass(prev.unit)) return { unit: foodUnit(food), qty: prev.qty };
    if (units.some(u => u.key === prev.unit)) return { unit: prev.unit, qty: prev.qty };
    if (prev.grams) return { unit: foodUnit(food), qty: prev.grams };
  }
  return units.length > 1 ? { unit: units[0].key, qty: 1 } : { unit: units[0].key, qty: 100 };
}

function pickedFrom(food: Food, unitKey: string, qty: number): Picked {
  const unit = unitsOf(food).find(u => u.key === unitKey) ?? { key: foodUnit(food), label: '', grams: 1 };
  const grams = round(qty * unit.grams, 1);
  return { name: food.name, qty, unit: unit.key, grams, foodId: food.id, ...foodMacros(food, grams) };
}

/** The amount a food gets when it is added with one tap. */
function defaultPick(food: Food, prev?: Picked | null): Picked {
  const a = startAmount(food, prev);
  return pickedFrom(food, a.unit, a.qty ?? 0);
}

/** A labelled set of buttons. Not a <label>: that would hand a tap on its text to the first button inside it. */
export function Group({ label, hint, children }: { label: string; hint?: ComponentChildren; children: ComponentChildren }) {
  return (
    <div class="field">
      <span class="field__label">{label}</span>
      {children}
      {hint ? <span class="field__hint">{hint}</span> : null}
    </div>
  );
}

/** A number with minus and plus buttons that tolerates half-typed decimals. */
export function Qty({ value, onChange, step, label, dp = 2 }: { value: number | null; onChange: (v: number | null) => void; step: number; label: string; dp?: number }) {
  const v = value ?? 0;
  const down = () => onChange(Math.max(0, round(Math.ceil(v / step - 1e-9) * step - step, 2)));
  const up = () => onChange(round(Math.floor(v / step + 1e-9) * step + step, 2));
  return (
    <div class="nu-qty" role="group" aria-label={label}>
      <button type="button" class="nu-qty__btn" aria-label={`Less ${label}`} onClick={down} disabled={v <= 0}><Minus size={18} /></button>
      <NumInput value={value} onChange={onChange} center min={0} max={99999} dp={dp} aria-label={label} />
      <button type="button" class="nu-qty__btn" aria-label={`More ${label}`} onClick={up}><Plus size={18} /></button>
    </div>
  );
}

/** Unit chips, an amount and live macros for one library food. */
function FoodAmount({ food, prev, onChange }: { food: Food; prev?: Picked | null; onChange: (p: Picked | null) => void }) {
  const units = useMemo(() => unitsOf(food), [food]);
  const [a, setA] = useState(() => startAmount(food, prev));
  const unit = units.find(u => u.key === a.unit) ?? units[units.length - 1];
  const mass = isMass(unit.key);
  const mu = foodUnit(food);
  const picked = pickedFrom(food, unit.key, a.qty ?? 0);
  useEffect(() => { onChange(a.qty ? picked : null); }, [a.unit, a.qty, food.id]);
  const setUnit = (key: string) => {
    if (key === unit.key) return;
    setA({ unit: key, qty: isMass(key) ? Math.max(1, Math.round(picked.grams || 100)) : 1 });
  };
  return (
    <div class="nu-amount">
      {units.length > 1 ? (
        <div class="chips" role="group" aria-label="Measure">
          {units.map(u => (
            <Chip key={u.key} pressed={u.key === unit.key} onClick={() => setUnit(u.key)}>
              {isMass(u.key) ? (u.key === 'ml' ? 'Millilitres' : 'Grams') : <>{u.label}<span class="nu-chip-sub">{fmtNum(u.grams)} {mu}</span></>}
            </Chip>
          ))}
        </div>
      ) : null}
      <div class="nu-amount__row">
        <Qty value={a.qty} onChange={qty => setA(p => ({ ...p, qty }))} step={mass ? 10 : 0.5} label={mass ? (mu === 'ml' ? 'millilitres' : 'grams') : 'servings'} />
        <div class="nu-amount__sum">
          <span class="strong num">{kcalText(picked.kcal)}</span>
          <span class="t-small muted num">{macroText(picked)}{mass ? '' : ` · ${fmtNum(picked.grams ?? 0)} ${mu}`}</span>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the coach's own foods

interface FoodDraft {
  name: string; cat: string; ml: boolean; basis: '100' | 'serving'; servLabel: string; servG: number | null;
  k: number | null; p: number | null; c: number | null; f: number | null; fi: number | null;
}

function draftOf(food?: Partial<Food> | null): FoodDraft {
  const s = food?.serv?.[0];
  return {
    name: food?.name ?? '', cat: food?.cat && FOOD_CATS.includes(food.cat) ? food.cat : 'meals', ml: !!food?.ml, basis: '100',
    servLabel: s?.l ?? '', servG: s?.g ?? null, k: food?.k ?? null, p: food?.p ?? null, c: food?.c ?? null, f: food?.f ?? null, fi: food?.fi || null,
  };
}

function buildFood(d: FoodDraft, id?: string): { food?: Food; error?: string } {
  const name = d.name.trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Give the food a name.' };
  const p = d.p ?? 0, c = d.c ?? 0, f = d.f ?? 0;
  const k = d.k ?? (p || c || f ? macroKcal(p, c, f) : null);
  if (k == null) return { error: 'Enter the calories, or the protein, carbs and fat.' };
  const unit = d.ml ? 'ml' : 'g';
  let scale = 1;
  if (d.basis === 'serving') {
    if (!d.servG) return { error: `Enter what one serving weighs, in ${unit}.` };
    scale = 100 / d.servG;
  }
  if (k * scale > 905 || p * scale > 100.5 || c * scale > 100.5 || f * scale > 100.5) {
    return { error: d.basis === 'serving' ? `Those numbers are too high for a serving of ${fmtNum(d.servG ?? 0)} ${unit}. Check the serving weight.` : `That is more than 100 ${unit} can hold. Check the numbers are per 100 ${unit}.` };
  }
  const serv = d.servG && d.servG > 0 ? [{ l: d.servLabel.trim().slice(0, 30) || '1 serving', g: d.servG }] : [];
  return {
    food: {
      id: id ?? 'cf_' + uid(8), name: name.slice(0, 80), cat: d.cat, k: round(k * scale), p: round(p * scale, 1), c: round(c * scale, 1), f: round(f * scale, 1),
      fi: round((d.fi ?? 0) * scale, 1), ...(d.ml ? { ml: true } : {}), serv, custom: true,
    },
  };
}

const CAT_OPTIONS = FOOD_CATS.map(c => [c, FOOD_CAT_LABEL[c]] as const);

function FoodFields({ d, set, error }: { d: FoodDraft; set: (patch: Partial<FoodDraft>) => void; error: string | null }) {
  const unit = d.ml ? 'ml' : 'g';
  const per = d.basis === 'serving' ? 'serving' : `100 ${unit}`;
  const fromMacros = macroKcal(d.p ?? 0, d.c ?? 0, d.f ?? 0);
  const cap = d.basis === 'serving' ? 5000 : 900;
  const capG = d.basis === 'serving' ? 1000 : 100;
  return (
    <div class="stack stack-16">
      <Field label="Name">
        <TextInput value={d.name} onInput={v => set({ name: v })} placeholder="e.g. Karak chai, home recipe" maxLength={80} autoComplete="off" enterKeyHint="next" />
      </Field>
      <div class="form-grid">
        <Field label="Category"><Select value={d.cat} onChange={v => set({ cat: v })} options={CAT_OPTIONS} /></Field>
        <Group label="Measured in">
          <Seg block label="Measured in" value={d.ml ? 'ml' : 'g'} onChange={v => set({ ml: v === 'ml' })} options={[{ value: 'g', label: 'Grams' }, { value: 'ml', label: 'Millilitres' }]} />
        </Group>
      </div>
      <div class="form-grid">
        <Field label="One serving is called" hint="Optional. For example: 1 bar, 1 cup, 1 plate.">
          <TextInput value={d.servLabel} onInput={v => set({ servLabel: v })} placeholder="1 serving" maxLength={30} autoComplete="off" />
        </Field>
        <Field label="It weighs">
          <NumInput value={d.servG} onChange={v => set({ servG: v })} suffix={unit} min={0} max={5000} dp={1} />
        </Field>
      </div>
      <Group label="The numbers below are per">
        <Seg block label="Numbers are per" value={d.basis} onChange={v => set({ basis: v })} options={[{ value: '100', label: `100 ${unit}` }, { value: 'serving', label: 'One serving' }]} />
      </Group>
      <div class="nu-macrofields">
        <Field label="Calories" hint={d.k == null && fromMacros > 0 ? `About ${fmtNum(Math.round(fromMacros))} kcal from the macros` : undefined} class="nu-macrofields__kcal">
          <NumInput value={d.k} onChange={v => set({ k: v })} suffix="kcal" min={0} max={cap} dp={0} />
        </Field>
        <Field label="Protein"><NumInput value={d.p} onChange={v => set({ p: v })} suffix="g" min={0} max={capG} dp={1} /></Field>
        <Field label="Carbs"><NumInput value={d.c} onChange={v => set({ c: v })} suffix="g" min={0} max={capG} dp={1} /></Field>
        <Field label="Fat"><NumInput value={d.f} onChange={v => set({ f: v })} suffix="g" min={0} max={capG} dp={1} /></Field>
        <Field label="Fibre"><NumInput value={d.fi} onChange={v => set({ fi: v })} suffix="g" min={0} max={capG} dp={1} /></Field>
      </div>
      {error ? <Banner tone="bad">{error}</Banner> : <p class="t-small faint">Values per {per}, as printed on the label.</p>}
    </div>
  );
}

function FoodFormSheet({ food, seed, close }: { food?: Food; seed?: Partial<Food>; close: (saved?: Food) => void }) {
  const [d, setD] = useState<FoodDraft>(() => draftOf(food ?? seed));
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<FoodDraft>) => { setD(p => ({ ...p, ...patch })); setError(null); };
  const save = () => {
    const res = buildFood(d, food?.id);
    if (!res.food) { setError(res.error ?? 'Check the numbers.'); return; }
    saveCustomFood(res.food);
    toast(food ? 'Food updated' : 'Food saved');
    close(res.food);
  };
  return (
    <SheetFrame bodyClass="nu" title={food ? 'Edit food' : 'New food'} eyebrow="My foods" onClose={() => close()}
      foot={<Button variant="primary" block onClick={save}>{food ? 'Save changes' : 'Save food'}</Button>}>
      <FoodFields d={d} set={set} error={error} />
    </SheetFrame>
  );
}

/** Create or edit one of the coach's own foods. Resolves with the saved food. */
export function openFoodForm(food?: Food, seed?: Partial<Food>): Promise<Food | undefined> {
  return openSheet<Food>(ctl => <FoodFormSheet food={food} seed={seed} close={f => ctl.close(f)} />, { tall: true, sticky: true });
}

// ------------------------------------------------------------------ the picker

/** What this client has eaten lately, newest first, one row per food, with the amount used last time. */
export function recentFoods(cd: ClientData | undefined, limit = 10): Picked[] {
  const days: [string, DiaryDay][] = [];
  for (const [mk, month] of Object.entries(cd?.diary ?? {})) for (const [dk, day] of Object.entries(month?.days ?? {})) days.push([`${mk}-${dk}`, day]);
  days.sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const seen = new Set<string>();
  const out: Picked[] = [];
  for (const [, day] of days) {
    for (const e of [...(day.entries ?? [])].reverse()) {
      const key = e.foodId ?? 'n:' + e.name.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(toPicked(e));
      if (out.length >= limit) return out;
    }
  }
  return out;
}

type PickTab = 'search' | 'quick' | 'new' | 'describe';

interface PickerProps {
  title: string;
  eyebrow?: string;
  /** shows a meal switch when both are given */
  meal?: MealKey;
  onMeal?: (m: MealKey) => void;
  recents: Picked[];
  /** what the add button says, e.g. "Add to lunch" */
  cta: string;
  /** adds the items; may return a way to take them back */
  onAdd: (items: Picked[]) => (() => void) | void;
  close: () => void;
}

function FoodRow({ food, prev, open, onToggle, cta, add }: { food: Food; prev?: Picked | null; open: boolean; onToggle: () => void; cta: string; add: (p: Picked) => void }) {
  const [flash, setFlash] = useState(false);
  const [amount, setAmount] = useState<Picked | null>(null);
  const quick = useMemo(() => defaultPick(food, prev), [food, prev]);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 1400);
    return () => clearTimeout(t);
  }, [flash]);
  const done = (p: Picked) => { add(p); setFlash(true); };
  return (
    <div class={cx('nu-food', open && 'nu-food--open')}>
      <div class="nu-food__row">
        <button type="button" class="nu-food__main" aria-expanded={open ? 'true' : 'false'} onClick={onToggle}>
          <span class="row__title">{food.name}{food.custom ? <span class="nu-mine">Yours</span> : null}</span>
          <span class="row__sub num">{amountText(quick)} · {kcalText(quick.kcal)} · P {g1(quick.p)}</span>
        </button>
        <IconBtn label={flash ? `${food.name} added` : `Add ${amountText(quick)} of ${food.name}`} variant={flash ? 'fill' : 'soft'} onClick={() => done(quick)}>
          {flash ? <Check size={18} /> : <Plus size={18} />}
        </IconBtn>
      </div>
      {open ? (
        <div class="nu-food__more">
          <FoodAmount food={food} prev={prev} onChange={setAmount} />
          <Button variant="primary" block disabled={!amount} onClick={() => { if (amount) { done(amount); onToggle(); } }}>{cta}</Button>
        </div>
      ) : null}
    </div>
  );
}

/** A past entry that is not in the food list (a quick add, an estimate): it can only be added again as it was. */
function PlainRow({ item, add }: { item: Picked; add: (p: Picked) => void }) {
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 1400);
    return () => clearTimeout(t);
  }, [flash]);
  return (
    <div class="nu-food">
      <div class="nu-food__row">
        <div class="nu-food__main">
          <span class="row__title">{item.name}</span>
          <span class="row__sub num">{amountText(item)} · {kcalText(item.kcal)} · P {g1(item.p)}</span>
        </div>
        <IconBtn label={flash ? `${item.name} added` : `Add ${item.name} again`} variant={flash ? 'fill' : 'soft'} onClick={() => { add(item); setFlash(true); }}>
          {flash ? <Check size={18} /> : <Plus size={18} />}
        </IconBtn>
      </div>
    </div>
  );
}

function SearchTab({ p, add, q, setQ, cat, setCat, open, setOpen, go }: {
  p: PickerProps; add: (items: Picked[]) => void; q: string; setQ: (v: string) => void; cat: string; setCat: (v: string) => void;
  open: string | null; setOpen: (v: string | null) => void; go: (tab: PickTab, name?: string) => void;
}) {
  const custom = useStore(s => s.customFoods);
  const [limit, setLimit] = useState(40);
  const foods = useMemo(() => allFoods(custom), [custom]);
  const results = useMemo(() => searchFoods(foods, q, cat), [foods, q, cat]);
  useEffect(() => setLimit(40), [q, cat]);
  const hasMine = Object.keys(custom).length > 0;
  const showRecents = !q.trim() && !cat && p.recents.length > 0;
  const toggle = (key: string) => setOpen(open === key ? null : key);
  return (
    <>
      <div class="nu-pick__bar">
        <SearchBox value={q} onInput={setQ} placeholder={`Search ${fmtNum(foods.length)} foods`} autoFocus />
        <div class="chips chips--scroll" role="group" aria-label="Food category">
          <Chip pressed={!cat} onClick={() => setCat('')}>All</Chip>
          {hasMine ? <Chip pressed={cat === 'custom'} onClick={() => setCat('custom')}>My foods</Chip> : null}
          {FOOD_CATS.map(c => <Chip key={c} pressed={cat === c} onClick={() => setCat(cat === c ? '' : c)}>{FOOD_CAT_LABEL[c]}</Chip>)}
        </div>
      </div>
      {showRecents ? (
        <section class="stack stack-4">
          <span class="eyebrow">Eaten recently</span>
          <div class="nu-foods">
            {p.recents.map(r => {
              const food = r.foodId ? getFood(r.foodId, custom) : undefined;
              const key = 'r:' + (r.foodId ?? r.name);
              return food
                ? <FoodRow key={key} food={food} prev={r} open={open === key} onToggle={() => toggle(key)} cta={p.cta} add={x => add([x])} />
                : <PlainRow key={key} item={r} add={x => add([x])} />;
            })}
          </div>
        </section>
      ) : null}
      <section class="stack stack-4">
        <span class="eyebrow">{q.trim() ? `${fmtNum(results.length)} ${results.length === 1 ? 'match' : 'matches'}` : cat ? FOOD_CAT_LABEL[cat] ?? 'Foods' : 'All foods'}</span>
        {results.length ? (
          <div class="nu-foods">
            {results.slice(0, limit).map(f => {
              const key = 'f:' + f.id;
              return <FoodRow key={key} food={f} open={open === key} onToggle={() => toggle(key)} cta={p.cta} add={x => add([x])} />;
            })}
          </div>
        ) : (
          <div class="nu-none">
            <p class="muted">{q.trim() ? <>Nothing in the food list matches “{q.trim()}”.</> : 'Nothing in this category yet.'}</p>
            <div class="rowx rowx-8 rowx--wrap">
              <Button size="sm" variant="soft" onClick={() => go('quick', q.trim())}>Quick add it</Button>
              <Button size="sm" variant="soft" onClick={() => go('new', q.trim())}>Save it as a new food</Button>
            </div>
          </div>
        )}
        {results.length > limit ? <Button variant="ghost" onClick={() => setLimit(limit + 80)}>Show more of {fmtNum(results.length)}</Button> : null}
      </section>
    </>
  );
}

function QuickTab({ cta, add, seed }: { cta: string; add: (items: Picked[]) => void; seed: string }) {
  const blank = { name: '', kcal: null as number | null, p: null as number | null, c: null as number | null, f: null as number | null };
  const [d, setD] = useState({ ...blank, name: seed });
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof blank>) => { setD(x => ({ ...x, ...patch })); setError(null); };
  const fromMacros = Math.round(macroKcal(d.p ?? 0, d.c ?? 0, d.f ?? 0));
  const kcal = d.kcal ?? (fromMacros > 0 ? fromMacros : null);
  const save = () => {
    if (kcal == null) { setError('Enter the calories, or at least one of protein, carbs and fat.'); return; }
    add([{ name: d.name.trim().slice(0, 80) || 'Quick add', qty: 1, unit: 'serving', grams: null, kcal: Math.round(kcal), p: d.p ?? 0, c: d.c ?? 0, f: d.f ?? 0, foodId: null }]);
    setD(blank);
    toast('Added');
  };
  return (
    <form class="stack stack-16" onSubmit={e => { e.preventDefault(); save(); }}>
      <p class="t-small muted">For a meal out, a label you read, or a number the client sent you. Nothing is saved to the food list.</p>
      <Field label="What was it">
        <TextInput value={d.name} onInput={v => set({ name: v })} placeholder="e.g. Lunch at the office" maxLength={80} autoComplete="off" enterKeyHint="next" />
      </Field>
      <div class="nu-macrofields">
        <Field label="Calories" hint={d.kcal == null && fromMacros > 0 ? `About ${fmtNum(fromMacros)} kcal from the macros` : undefined} class="nu-macrofields__kcal">
          <NumInput value={d.kcal} onChange={v => set({ kcal: v })} suffix="kcal" min={0} max={6000} dp={0} />
        </Field>
        <Field label="Protein"><NumInput value={d.p} onChange={v => set({ p: v })} suffix="g" min={0} max={500} dp={1} /></Field>
        <Field label="Carbs"><NumInput value={d.c} onChange={v => set({ c: v })} suffix="g" min={0} max={900} dp={1} /></Field>
        <Field label="Fat"><NumInput value={d.f} onChange={v => set({ f: v })} suffix="g" min={0} max={500} dp={1} /></Field>
      </div>
      {error ? <Banner tone="bad">{error}</Banner> : null}
      <Button variant="primary" block type="submit">{cta}</Button>
    </form>
  );
}

function NewFoodTab({ seed, onSaved }: { seed: string; onSaved: (f: Food) => void }) {
  const [d, setD] = useState<FoodDraft>(() => draftOf({ name: seed }));
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<FoodDraft>) => { setD(p => ({ ...p, ...patch })); setError(null); };
  const save = () => {
    const res = buildFood(d);
    if (!res.food) { setError(res.error ?? 'Check the numbers.'); return; }
    saveCustomFood(res.food);
    toast('Saved to your foods');
    onSaved(res.food);
  };
  return (
    <div class="stack stack-16">
      <p class="t-small muted">Save a food once and it is in your list for every client.</p>
      <FoodFields d={d} set={set} error={error} />
      <Button variant="primary" block onClick={save}>Save food</Button>
    </div>
  );
}

type Estimate = Picked & { key: string };

function DescribeTab({ cta, add }: { cta: string; add: (items: Picked[]) => void }) {
  const ai = useAi();
  const task = useAiTask<Estimate[]>();
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [items, setItems] = useState<Estimate[] | null>(null);
  const [asked, setAsked] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const urlRef = useRef<string | null>(null);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const setPicked = (blob: Blob | null) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = blob ? URL.createObjectURL(blob) : null;
    setPhoto(blob && urlRef.current ? { blob, url: urlRef.current } : null);
  };
  const pick = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) setPicked(f);
  };
  const estimate = async () => {
    if (!text.trim() && !photo) return;
    const again = asked;
    setAsked(true);
    const res = await task.run(async ({ signal }) => {
      const images = photo ? [await shrinkImage(photo.blob, 1280, 0.85)] : undefined;
      const raw = await askJson(mealEstimatePrompt(text, !!photo), { signal, images, fresh: again });
      return toFoods(raw).map(f => ({ ...toPicked(f), foodId: null, key: uid(6) }));
    });
    if (res) setItems(res);
  };
  const patch = (key: string, change: Partial<Picked>) => setItems(list => (list ?? []).map(i => (i.key === key ? { ...i, ...change } : i)));
  const total = sum((items ?? []).map(i => i.kcal));
  const commit = () => {
    if (!items?.length) return;
    add(items.map(({ key: _key, ...rest }) => ({ ...rest, name: rest.name.trim() || 'Food' })));
    setItems(null); setText(''); setPicked(null); setAsked(false);
    toast('Added');
  };

  return (
    <div class="stack stack-16">
      <p class="t-small muted">Say what was eaten in your own words{ai.images ? ', add a photo of the plate, or both' : ''}. The assistant breaks it into foods with estimated calories and macros for you to check.</p>
      <Field label="What did they eat">
        <TextArea value={text} onInput={setText} rows={3} maxLength={1200} placeholder="e.g. Chicken shawarma wrap with garlic sauce, a handful of fries and a laban" />
      </Field>
      {ai.images ? (
        <div class="nu-photo">
          <input ref={file} class="file-input" type="file" accept="image/*" onChange={pick} tabIndex={-1} aria-hidden="true" />
          {photo ? (
            <div class="nu-photo__thumb">
              <img src={photo.url} alt="The meal photo you picked" />
              <IconBtn label="Remove the photo" variant="fill" size="sm" class="nu-photo__x" onClick={() => setPicked(null)}><X size={16} /></IconBtn>
            </div>
          ) : null}
          <Button variant="soft" onClick={() => file.current?.click()} disabled={task.busy}><Camera size={16} />{photo ? 'Change the photo' : 'Add a photo'}</Button>
        </div>
      ) : null}
      {task.busy ? (
        <div class="rowx rowx-12 rowx--between">
          <Thinking label="Estimating the meal" />
          <Button size="sm" variant="soft" onClick={task.stop}><Square size={13} />Stop</Button>
        </div>
      ) : (
        <Button variant={items ? 'secondary' : 'primary'} block disabled={!text.trim() && !photo} onClick={() => void estimate()}>
          <Sparkles size={16} />{items ? 'Estimate again' : 'Estimate'}
        </Button>
      )}
      {task.error ? <Banner tone="bad">{task.error}</Banner> : null}
      {items && !task.busy ? (
        items.length ? (
          <section class="stack stack-12">
            <Banner icon={<Sparkles size={16} />}><span class="strong">These are estimates.</span> Portions are guessed from your description, so correct anything you know better before adding.</Banner>
            <div class="stack stack-8">
              {items.map(i => (
                <Card key={i.key} class="nu-est">
                  <div class="rowx rowx-8">
                    <div class="grow"><TextInput small value={i.name} onInput={v => patch(i.key, { name: v })} maxLength={80} aria-label="Food name" /></div>
                    <IconBtn label={`Remove ${i.name}`} size="sm" onClick={() => setItems(list => (list ?? []).filter(x => x.key !== i.key))}><X size={16} /></IconBtn>
                  </div>
                  <span class="t-small faint num">{amountText(i)}</span>
                  <div class="nu-est__nums">
                    <Field label="kcal"><NumInput small value={i.kcal} onChange={v => patch(i.key, { kcal: Math.round(v ?? 0) })} min={0} max={6000} dp={0} /></Field>
                    <Field label="Protein"><NumInput small value={i.p} onChange={v => patch(i.key, { p: v ?? 0 })} min={0} max={500} dp={1} /></Field>
                    <Field label="Carbs"><NumInput small value={i.c} onChange={v => patch(i.key, { c: v ?? 0 })} min={0} max={900} dp={1} /></Field>
                    <Field label="Fat"><NumInput small value={i.f} onChange={v => patch(i.key, { f: v ?? 0 })} min={0} max={500} dp={1} /></Field>
                  </div>
                </Card>
              ))}
            </div>
            <Button variant="primary" block onClick={commit}>{cta} · {kcalText(total)}</Button>
          </section>
        ) : <Banner tone="warn">Nothing edible could be picked out of that. Add a few more words about the meal and try again.</Banner>
      ) : null}
    </div>
  );
}

function FoodPicker(p: PickerProps) {
  const ai = useAi();
  const [tab, setTab] = useState<PickTab>('search');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [seed, setSeed] = useState('');
  const [added, setAdded] = useState<{ items: Picked[]; undo: (() => void) | void }[]>([]);
  const aiReady = ai.status === 'ready';
  useEffect(() => { if (tab === 'describe' && !aiReady) setTab('search'); }, [aiReady, tab]);

  const add = (items: Picked[]) => {
    if (!items.length) return;
    const undo = p.onAdd(items);
    setAdded(a => [...a, { items, undo }]);
  };
  const undoLast = () => {
    const last = added[added.length - 1];
    if (!last) return;
    last.undo?.();
    setAdded(added.slice(0, -1));
  };
  const go = (t: PickTab, name = '') => { setSeed(name); setTab(t); };
  const count = sum(added.map(a => a.items.length));
  const kcal = sum(added.flatMap(a => a.items.map(i => i.kcal)));
  const canUndo = added.length > 0 && !!added[added.length - 1].undo;
  const tabs = [
    { id: 'search' as const, label: 'Search' }, { id: 'quick' as const, label: 'Quick add' }, { id: 'new' as const, label: 'New food' },
    ...(aiReady ? [{ id: 'describe' as const, label: 'Describe it' }] : []),
  ];

  return (
    <SheetFrame title={p.title} eyebrow={p.eyebrow} onClose={p.close} bodyClass="nu nu-pick"
      foot={<>
        <div class="nu-pick__sum" aria-live="polite">
          {count ? (
            <>
              <span class="stack stack-4"><span class="strong num">{count} added</span><span class="t-micro faint num">{kcalText(kcal)}</span></span>
              {canUndo ? <Button size="sm" variant="ghost" onClick={undoLast}><Undo2 size={15} />Undo</Button> : null}
            </>
          ) : <span class="t-small faint">Nothing added yet</span>}
        </div>
        <Button variant="primary" onClick={p.close}>Done</Button>
      </>}>
      {p.meal && p.onMeal ? <Seg block label="Meal" value={p.meal} onChange={p.onMeal} options={MEALS.map(m => ({ value: m, label: MEAL_LABEL[m] }))} /> : null}
      <Tabs label="Ways to add food" value={tab} onChange={t => go(t)} tabs={tabs} />
      {tab === 'search' ? <SearchTab p={p} add={add} q={q} setQ={setQ} cat={cat} setCat={setCat} open={open} setOpen={setOpen} go={go} />
        : tab === 'quick' ? <QuickTab key={seed} cta={p.cta} add={add} seed={seed} />
          : tab === 'new' ? <NewFoodTab key={seed} seed={seed} onSaved={f => { setQ(f.name); setCat(''); setOpen('f:' + f.id); setTab('search'); }} />
            : <DescribeTab cta={p.cta} add={add} />}
    </SheetFrame>
  );
}

/** Choose foods for anything that is not a diary (a meal in a meal plan). */
export function openFoodChooser(opts: { title: string; eyebrow?: string; cta: string; onAdd: (items: Picked[]) => (() => void) | void }): Promise<unknown> {
  return openSheet(ctl => <FoodPicker title={opts.title} eyebrow={opts.eyebrow} cta={opts.cta} recents={[]} onAdd={opts.onAdd} close={() => ctl.close()} />, { tall: true });
}

function DiaryPicker({ clientId, date, meal: first, close }: { clientId: string; date: ISODate; meal: MealKey; close: () => void }) {
  const name = useStore(s => s.clients[clientId]?.name ?? '');
  const [meal, setMeal] = useState<MealKey>(first);
  const [recents] = useState(() => recentFoods(getState().clientData[clientId]));
  return (
    <FoodPicker title="Add food" eyebrow={[name, relDay(date)].filter(Boolean).join(' · ')} meal={meal} onMeal={setMeal} recents={recents}
      cta={`Add to ${MEAL_LABEL[meal].toLowerCase()}`} close={close}
      onAdd={items => {
        const entries = items.map(i => toEntry(i, meal));
        addFoodEntries(clientId, date, entries);
        return () => entries.forEach(e => removeFoodEntry(clientId, date, e.id));
      }} />
  );
}

/** Add food to one meal of one day of a client's diary. */
export function openFoodPicker(opts: { clientId: string; date: ISODate; meal: MealKey }): void {
  void openSheet(ctl => <DiaryPicker clientId={opts.clientId} date={opts.date} meal={opts.meal} close={() => ctl.close()} />, { tall: true });
}

// ------------------------------------------------------------------ editing one entry

export type AmountResult = { item: Picked; meal?: MealKey } | 'delete';

function AmountSheet({ title, eyebrow, item, meal: firstMeal, canDelete, close }: {
  title: string; eyebrow?: string; item: Picked; meal?: MealKey; canDelete?: boolean; close: (r?: AmountResult) => void;
}) {
  const custom = useStore(s => s.customFoods);
  const food = item.foodId ? getFood(item.foodId, custom) : undefined;
  const [meal, setMeal] = useState<MealKey | undefined>(firstMeal);
  const [fromFood, setFromFood] = useState<Picked | null>(food ? item : null);
  // Free entries (quick adds, estimates) keep their own numbers; changing the amount scales them.
  const [d, setD] = useState({ name: item.name, qty: item.qty as number | null, unit: item.unit, kcal: item.kcal as number | null, p: item.p as number | null, c: item.c as number | null, f: item.f as number | null });
  const [base, setBase] = useState({ qty: item.qty || 1, kcal: item.kcal, p: item.p, c: item.c, f: item.f });
  const setQty = (qty: number | null) => {
    const k = (qty ?? 0) / (base.qty || 1);
    setD(x => ({ ...x, qty, kcal: Math.round(base.kcal * k), p: round(base.p * k, 1), c: round(base.c * k, 1), f: round(base.f * k, 1) }));
  };
  const setMacro = (patch: Partial<{ kcal: number | null; p: number | null; c: number | null; f: number | null }>) => {
    const next = { ...d, ...patch };
    setD(next);
    setBase({ qty: next.qty || 1, kcal: next.kcal ?? 0, p: next.p ?? 0, c: next.c ?? 0, f: next.f ?? 0 });
  };
  const save = () => {
    if (food) {
      if (!fromFood) { toast('Enter an amount', { tone: 'bad' }); return; }
      close({ item: fromFood, meal });
      return;
    }
    if (!d.qty) { toast('Enter an amount', { tone: 'bad' }); return; }
    const unit = d.unit.trim().slice(0, 16) || 'serving';
    close({
      item: { name: d.name.trim().slice(0, 80) || item.name, qty: d.qty, unit, grams: isMass(unit) ? d.qty : item.grams && item.qty ? round((item.grams / item.qty) * d.qty, 1) : null, kcal: Math.round(d.kcal ?? 0), p: d.p ?? 0, c: d.c ?? 0, f: d.f ?? 0, foodId: null },
      meal,
    });
  };
  const shown = food ? fromFood : { p: d.p ?? 0, c: d.c ?? 0, f: d.f ?? 0 };
  return (
    <SheetFrame bodyClass="nu" title={title} eyebrow={eyebrow} onClose={() => close()}
      foot={<>
        {canDelete ? <Button variant="danger" onClick={() => close('delete')} aria-label="Remove this food"><Trash2 size={16} />Remove</Button> : null}
        <Button variant="primary" onClick={save}>Save</Button>
      </>}>
      <div class="stack stack-16">
        {meal ? (
          <Group label="Meal">
            <Seg block label="Meal" value={meal} onChange={setMeal} options={MEALS.map(m => ({ value: m, label: MEAL_LABEL[m] }))} />
          </Group>
        ) : null}
        {food ? (
          <FoodAmount food={food} prev={item} onChange={setFromFood} />
        ) : (
          <>
            <Field label="Name"><TextInput value={d.name} onInput={v => setD(x => ({ ...x, name: v }))} maxLength={80} autoComplete="off" /></Field>
            <div class="form-grid">
              <Group label="Amount" hint="Changing the amount scales the numbers below."><Qty value={d.qty} onChange={setQty} step={isMass(d.unit) ? 10 : 0.5} label="amount" /></Group>
              <Field label="Unit"><TextInput value={d.unit} onInput={v => setD(x => ({ ...x, unit: v }))} maxLength={16} autoComplete="off" placeholder="serving" /></Field>
            </div>
            <div class="nu-macrofields">
              <Field label="Calories" class="nu-macrofields__kcal"><NumInput value={d.kcal} onChange={v => setMacro({ kcal: v })} suffix="kcal" min={0} max={6000} dp={0} /></Field>
              <Field label="Protein"><NumInput value={d.p} onChange={v => setMacro({ p: v })} suffix="g" min={0} max={500} dp={1} /></Field>
              <Field label="Carbs"><NumInput value={d.c} onChange={v => setMacro({ c: v })} suffix="g" min={0} max={900} dp={1} /></Field>
              <Field label="Fat"><NumInput value={d.f} onChange={v => setMacro({ f: v })} suffix="g" min={0} max={500} dp={1} /></Field>
            </div>
          </>
        )}
        {shown ? <MacroBar p={shown.p} c={shown.c} f={shown.f} /> : null}
      </div>
    </SheetFrame>
  );
}

/** Change the amount (and optionally the meal) of one food. Resolves with the new values, 'delete', or nothing. */
export function openAmountEditor(opts: { title: string; eyebrow?: string; item: Picked; meal?: MealKey; canDelete?: boolean }): Promise<AmountResult | undefined> {
  return openSheet<AmountResult>(ctl => <AmountSheet title={opts.title} eyebrow={opts.eyebrow} item={opts.item} meal={opts.meal} canDelete={opts.canDelete} close={r => ctl.close(r)} />, { sticky: true });
}

// ------------------------------------------------------------------ the Foods tab of the library

function FoodDetail({ food, close }: { food: Food; close: () => void }) {
  const live = useStore(s => (food.custom ? s.customFoods[food.id] : food)) ?? food;
  const units = unitsOf(live);
  const mu = foodUnit(live);
  const [key, setKey] = useState('100');
  const grams = key === '100' ? 100 : units.find(u => u.key === key)?.grams ?? 100;
  const m = foodMacros(live, grams);
  const fibre = round(((live.fi ?? 0) * grams) / 100, 1);
  const remove = async () => {
    if (await confirm({ title: `Delete ${live.name}?`, body: 'Diary entries that already use it keep their numbers.', danger: true })) {
      deleteCustomFood(live.id);
      toast('Food deleted');
      close();
    }
  };
  return (
    <SheetFrame bodyClass="nu" title={live.name} eyebrow={live.custom ? 'My foods' : FOOD_CAT_LABEL[live.cat] ?? 'Food'} onClose={close}
      foot={live.custom ? <>
        <Button variant="danger" onClick={() => void remove()}><Trash2 size={16} />Delete</Button>
        <Button variant="primary" onClick={() => void openFoodForm(live)}><Pencil size={16} />Edit</Button>
      </> : <Button onClick={() => { close(); void openFoodForm(undefined, { ...live, name: `${live.name} (mine)` }); }}><CopyPlus size={16} />Make my own version</Button>}>
      <div class="stack stack-16">
        <div class="chips" role="group" aria-label="Amount shown">
          <Chip pressed={key === '100'} onClick={() => setKey('100')}>100 {mu}</Chip>
          {units.filter(u => !isMass(u.key)).map(u => <Chip key={u.key} pressed={key === u.key} onClick={() => setKey(u.key)}>{u.label}<span class="nu-chip-sub">{fmtNum(u.grams)} {mu}</span></Chip>)}
        </div>
        <div class="rowx rowx--base rowx-8">
          <span class="stat__value num">{fmtNum(m.kcal)}<span class="stat__unit">kcal</span></span>
        </div>
        <MacroBar p={m.p} c={m.c} f={m.f} />
        <div class="kv">
          <span>Protein</span><span class="num">{g1(m.p)} g</span>
          <span>Carbohydrate</span><span class="num">{g1(m.c)} g</span>
          <span>Fat</span><span class="num">{g1(m.f)} g</span>
          {live.fi ? <><span>Fibre</span><span class="num">{g1(fibre)} g</span></> : null}
          {live.alc ? <><span>Alcohol</span><span class="num">{g1(round((live.alc * grams) / 100, 1))} g</span></> : null}
        </div>
        {live.custom ? null : <p class="t-small faint">A built-in food with typical values. Brands and recipes differ: make your own version to use the numbers from a label.</p>}
      </div>
    </SheetFrame>
  );
}

export function openFoodDetail(food: Food): void {
  void openSheet(ctl => <FoodDetail food={food} close={() => ctl.close()} />);
}

/** The Foods tab of the library: every built-in food and the coach's own. */
export function FoodsLibrary() {
  const custom = useStore(s => s.customFoods);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [limit, setLimit] = useState(60);
  const foods = useMemo(() => allFoods(custom), [custom]);
  const results = useMemo(() => searchFoods(foods, q, cat), [foods, q, cat]);
  useEffect(() => setLimit(60), [q, cat]);
  const mine = Object.keys(custom).length;
  const create = async (name = '') => {
    const saved = await openFoodForm(undefined, name ? { name } : undefined);
    if (saved) { setCat('custom'); setQ(''); }
  };
  return (
    <div class="nu stack stack-16">
      <div class="nu-libbar">
        <div class="grow"><SearchBox value={q} onInput={setQ} placeholder={`Search ${fmtNum(foods.length)} foods`} /></div>
        <Button variant="primary" onClick={() => void create()}><Plus size={16} />New food</Button>
      </div>
      <div class="chips chips--scroll" role="group" aria-label="Food category">
        <Chip pressed={!cat} onClick={() => setCat('')}>All</Chip>
        <Chip pressed={cat === 'custom'} onClick={() => setCat(cat === 'custom' ? '' : 'custom')}>My foods{mine ? ` · ${mine}` : ''}</Chip>
        {FOOD_CATS.map(c => <Chip key={c} pressed={cat === c} onClick={() => setCat(cat === c ? '' : c)}>{FOOD_CAT_LABEL[c]}</Chip>)}
      </div>
      {results.length ? (
        <>
          <div class="t-small faint num">{fmtNum(results.length)} {results.length === 1 ? 'food' : 'foods'} · values per 100 g or 100 ml</div>
          <Card class="nu-foodlist">
            {results.slice(0, limit).map(f => (
              <button key={f.id} type="button" class="row row--click" onClick={() => openFoodDetail(f)}>
                <span class="row__body">
                  <span class="row__title">{f.name}{f.custom ? <span class="nu-mine">Yours</span> : null}</span>
                  <span class="row__sub num">{kcalText(f.k)} · {macroText(f)}</span>
                </span>
                <ChevronRight size={18} class="faint" />
              </button>
            ))}
          </Card>
          {results.length > limit ? <Button variant="soft" onClick={() => setLimit(limit + 120)}>Show more</Button> : null}
        </>
      ) : cat === 'custom' && !q.trim() ? (
        <Empty art={<Bowl />} title="No foods of your own yet" action={<Button variant="primary" onClick={() => void create()}><Plus size={16} />New food</Button>}>
          Add the brands, recipes and local dishes your clients actually eat. They appear first in every food search.
        </Empty>
      ) : (
        <Empty art={<Bowl />} title="No foods match" action={<Button variant="primary" onClick={() => void create(q.trim())}><Plus size={16} />Save it as a new food</Button>}>
          Nothing in the list matches{q.trim() ? <> “{q.trim()}”</> : ' that filter'}.
        </Empty>
      )}
    </div>
  );
}

export type { ComponentChildren };
