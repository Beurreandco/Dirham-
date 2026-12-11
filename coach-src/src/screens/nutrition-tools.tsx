/**
 * Nutrition tools shared by the client profile, the library and the assistant:
 * the food picker, the meal plan editor, daily targets, and the two nutrition tabs of the library.
 * The pieces live in nutrition-food.tsx and nutrition-plans.tsx; this file is the front door.
 */

import '../styles/nutrition.css';
import { useState } from 'preact/hooks';
import { Calculator, Sparkles, Trash2 } from 'lucide-preact';
import { openAssistant } from '../ai/seed';
import { GOALS, GOAL_LABEL } from '../data/library';
import { ACTIVITY, GOAL_FACTOR, macroKcal, splitMacros, suggestTargets, type Activity as ActivityLevel } from '../lib/calc';
import { ageFrom } from '../lib/dates';
import { cmTo, firstName, fmtNum, kgTo, round, toCm, toKg } from '../lib/util';
import { saveTargets } from '../store/actions';
import { getState } from '../store/store';
import type { Client, GoalType, NutritionTargets } from '../store/types';
import { AiOnly } from '../ui/ai-ui';
import { MacroBar } from '../ui/charts';
import { Banner, Button, Card, Chip, Field, NumInput, Seg, Select } from '../ui/kit';
import { SheetFrame, confirm, openSheet, toast } from '../ui/overlays';
import { Group } from './nutrition-food';

export { FoodsLibrary, openFoodPicker } from './nutrition-food';
export { MealPlansLibrary, openAssignMealPlan, openMealPlanEditor } from './nutrition-plans';

// ------------------------------------------------------------------ daily targets

const SPLITS: { label: string; p: number; c: number; f: number }[] = [
  { label: 'Balanced', p: 30, c: 40, f: 30 },
  { label: 'Higher protein', p: 40, c: 30, f: 30 },
  { label: 'Lower carb', p: 35, c: 25, f: 40 },
  { label: 'Higher carb', p: 25, c: 55, f: 20 },
];

const GOAL_WORDS: Record<GoalType, string> = {
  fat_loss: 'a steady deficit', muscle: 'a small surplus', strength: 'a slight surplus', fitness: 'maintenance', performance: 'a slight surplus', health: 'maintenance',
};

interface Draft { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null; waterMl: number | null; }

function TargetsSheet({ client, close }: { client: Client; close: () => void }) {
  const { weightUnit: wu, lengthUnit: lu } = getState().settings;
  const who = firstName(client.name);
  const existing = client.targets;

  const [sex, setSex] = useState<'f' | 'm' | ''>(client.sex ?? '');
  const [age, setAge] = useState<number | null>(ageFrom(client.birthdate));
  const [height, setHeight] = useState<number | null>(client.heightCm ? round(cmTo(client.heightCm, lu), 1) : null);
  const [weight, setWeight] = useState<number | null>(client.stats.weightKg ? round(kgTo(client.stats.weightKg, wu), 1) : null);
  const [activity, setActivity] = useState<ActivityLevel>('light');
  const [goal, setGoal] = useState<GoalType>(client.goalType);

  const weightKg = weight ? toKg(weight, wu) : null;
  const sug = age && height && weightKg ? suggestTargets({ sex, weightKg, heightCm: toCm(height, lu), age, activity, goal }) : null;

  const [t, setT] = useState<Draft>(() => (existing ? { ...existing } : sug ? { kcal: sug.kcal, protein: sug.protein, carbs: sug.carbs, fat: sug.fat, waterMl: sug.waterMl } : { kcal: null, protein: null, carbs: null, fat: null, waterMl: 2500 }));
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => { setT(x => ({ ...x, ...patch })); setError(null); };

  const kcal = t.kcal ?? 0;
  const fromMacros = Math.round(macroKcal(t.protein ?? 0, t.carbs ?? 0, t.fat ?? 0));
  const gap = kcal && fromMacros ? fromMacros - kcal : 0;
  const share = (grams: number | null, per: number) => (kcal && grams ? `${Math.round((grams * per * 100) / kcal)}% of calories` : undefined);
  const perKg = weightKg && t.protein ? round(t.protein / weightKg, 1) : null;
  const shift = Math.round((GOAL_FACTOR[goal] - 1) * 100);
  const floor = sex === 'm' ? 1500 : 1200;

  const useSuggestion = () => { if (sug) set({ kcal: sug.kcal, protein: sug.protein, carbs: sug.carbs, fat: sug.fat, waterMl: sug.waterMl }); };
  const applySplit = (s: { p: number; c: number; f: number }) => {
    if (!kcal) { setError('Enter the daily calories first.'); return; }
    set(splitMacros(kcal, s.p, s.c, s.f));
  };
  const fitCarbs = () => set({ carbs: Math.max(0, Math.round((kcal - (t.protein ?? 0) * 4 - (t.fat ?? 0) * 9) / 4)) });

  const save = () => {
    if (!t.kcal || t.kcal < 800) { setError('Enter the daily calories (800 or more).'); return; }
    const none = !t.protein && !t.carbs && !t.fat;
    const macros = none ? splitMacros(t.kcal, 30, 40, 30) : { protein: Math.round(t.protein ?? 0), carbs: Math.round(t.carbs ?? 0), fat: Math.round(t.fat ?? 0) };
    const out: NutritionTargets = { kcal: Math.round(t.kcal), ...macros, waterMl: Math.round((t.waterMl ?? 2500) / 50) * 50 };
    saveTargets(client.id, out);
    toast(`Targets set for ${who}`);
    close();
  };
  const remove = async () => {
    if (await confirm({ title: 'Remove the targets?', body: `${who}'s diary stays as it is, without anything to measure it against.`, confirm: 'Remove', danger: true })) {
      saveTargets(client.id, null);
      toast('Targets removed');
      close();
    }
  };

  return (
    <SheetFrame bodyClass="nu" title="Daily targets" eyebrow={client.name} onClose={close}
      foot={<>
        {existing ? <Button variant="danger" class="nu-foot-icon" onClick={() => void remove()} aria-label="Remove the targets"><Trash2 size={16} /></Button> : null}
        <Button variant="primary" block onClick={save}>Save targets</Button>
      </>}>
      <div class="stack stack-20">
        <section class="stack stack-12">
          <div class="rowx rowx-8"><Calculator size={18} class="faint" /><span class="eyebrow">Work it out</span></div>
          <div class="form-grid">
            <Group label="Sex">
              <Seg block label="Sex" value={sex || 'x'} onChange={v => setSex(v === 'x' ? '' : v)} options={[{ value: 'f', label: 'Female' }, { value: 'm', label: 'Male' }, { value: 'x', label: '–' }]} />
            </Group>
            <Field label="Age"><NumInput value={age} onChange={setAge} suffix="yrs" min={0} max={110} dp={0} /></Field>
            <Field label="Height"><NumInput value={height} onChange={setHeight} suffix={lu} min={0} max={300} dp={1} /></Field>
            <Field label="Weight"><NumInput value={weight} onChange={setWeight} suffix={wu} min={0} max={700} dp={1} /></Field>
            <Field label="Day to day" hint={ACTIVITY[activity].hint}>
              <Select value={activity} onChange={setActivity} options={(Object.keys(ACTIVITY) as ActivityLevel[]).map(k => [k, ACTIVITY[k].label] as const)} />
            </Field>
            <Field label="Goal"><Select value={goal} onChange={setGoal} options={GOALS.map(g => [g, GOAL_LABEL[g]] as const)} /></Field>
          </div>
          {sug ? (
            <Card sunk class="stack stack-12">
              <div class="nu-calc">
                <div class="stack stack-4"><span class="eyebrow">At rest</span><span class="strong num">{fmtNum(sug.bmr)} kcal</span></div>
                <div class="stack stack-4"><span class="eyebrow">Burns a day</span><span class="strong num">{fmtNum(sug.tdee)} kcal</span></div>
                <div class="stack stack-4"><span class="eyebrow">Suggested</span><span class="strong num">{fmtNum(sug.kcal)} kcal</span></div>
              </div>
              <p class="t-small muted">
                {who} burns about {fmtNum(sug.bmr)} kcal a day at rest and about {fmtNum(sug.tdee)} with a {ACTIVITY[activity].label.toLowerCase()} routine.
                {' '}For {GOAL_LABEL[goal].toLowerCase()} that means {GOAL_WORDS[goal]}{shift ? `, ${Math.abs(shift)}% ${shift < 0 ? 'below' : 'above'} that` : ''}: {fmtNum(sug.kcal)} kcal
                {sug.kcal === floor && sug.tdee * GOAL_FACTOR[goal] < floor ? ` (held at a floor of ${fmtNum(floor)})` : ''}, with protein at {weightKg ? round(sug.protein / weightKg, 1) : ''} g per kg of body weight.
              </p>
              <div><Button size="sm" variant="soft" onClick={useSuggestion}>Use these numbers</Button></div>
            </Card>
          ) : (
            <Card sunk><p class="t-small muted">Fill in age, height and weight to get a suggestion. Or skip this and type the targets yourself below.</p></Card>
          )}
        </section>

        <section class="stack stack-12">
          <span class="eyebrow">Targets for each day</span>
          <Field label="Calories">
            <NumInput value={t.kcal} onChange={v => set({ kcal: v })} suffix="kcal" min={0} max={7000} dp={0} />
          </Field>
          <div class="chips" role="group" aria-label="Split the calories">
            {SPLITS.map(s => <Chip key={s.label} onClick={() => applySplit(s)}>{s.label}<span class="nu-chip-sub">{s.p}/{s.c}/{s.f}</span></Chip>)}
          </div>
          <div class="form-grid form-grid--3">
            <Field label="Protein" hint={share(t.protein, 4)}><NumInput value={t.protein} onChange={v => set({ protein: v })} suffix="g" min={0} max={500} dp={0} /></Field>
            <Field label="Carbs" hint={share(t.carbs, 4)}><NumInput value={t.carbs} onChange={v => set({ carbs: v })} suffix="g" min={0} max={1000} dp={0} /></Field>
            <Field label="Fat" hint={share(t.fat, 9)}><NumInput value={t.fat} onChange={v => set({ fat: v })} suffix="g" min={0} max={400} dp={0} /></Field>
          </div>
          {fromMacros ? <MacroBar p={t.protein ?? 0} c={t.carbs ?? 0} f={t.fat ?? 0} showLegend={false} /> : null}
          <div class="stack stack-6">
            {perKg ? <p class="t-small muted num">Protein is {perKg} g per kg of body weight. Most active people do well between 1.6 and 2.2.</p> : null}
            {kcal && fromMacros ? (
              <div class="rowx rowx-8 rowx--wrap">
                <span class="t-small muted num">The macros add up to {fmtNum(fromMacros)} kcal{Math.abs(gap) > 25 ? `, ${fmtNum(Math.abs(gap))} ${gap > 0 ? 'over' : 'under'} the calories.` : ', which matches.'}</span>
                {Math.abs(gap) > 25 ? <Button size="sm" variant="soft" onClick={fitCarbs}>Fit carbs to it</Button> : null}
              </div>
            ) : null}
          </div>
          <Field label="Water" hint="About 35 ml per kg of body weight is a common starting point.">
            <NumInput value={t.waterMl} onChange={v => set({ waterMl: v })} suffix="ml" min={0} max={8000} dp={0} />
          </Field>
        </section>

        {error ? <Banner tone="bad">{error}</Banner> : null}
        <p class="t-small faint">General guidance for healthy adults, not medical advice. Anyone with a medical condition should have targets set with their doctor or dietitian.</p>
        <AiOnly>
          <div>
            <Button variant="ghost" onClick={() => { close(); openAssistant({ clientId: client.id, prompt: `Suggest daily calorie and macro targets for ${who} and explain your reasoning.` }); }}>
              <Sparkles size={16} />Talk it through with the assistant
            </Button>
          </div>
        </AiOnly>
      </div>
    </SheetFrame>
  );
}

/** Set, change or remove a client's daily calorie, macro and water targets. */
export function openTargetsEditor(client: Client): void {
  void openSheet(ctl => <TargetsSheet client={client} close={() => ctl.close()} />, { tall: true, sticky: true });
}
