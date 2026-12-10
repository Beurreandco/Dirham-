/** First run: name the studio, choose units and a look, then start empty or with sample clients. */

import { useState } from 'preact/hooks';
import { ArrowLeft, ArrowRight, Sprout, Users } from 'lucide-preact';
import { loadDemo } from '../data/demo';
import { applyLook } from '../store/actions';
import { createStudio, useStore } from '../store/store';
import type { Look, Settings } from '../store/types';
import { Button, Field, Seg, Select, TextInput, cx } from '../ui/kit';
import { ArchScene, Mark } from '../ui/motifs';

export const CURRENCIES: readonly (readonly [string, string])[] = [
  ['AED', 'AED · UAE dirham'], ['USD', 'USD · US dollar'], ['EUR', 'EUR · Euro'], ['GBP', 'GBP · Pound sterling'], ['SAR', 'SAR · Saudi riyal'],
  ['QAR', 'QAR · Qatari riyal'], ['KWD', 'KWD · Kuwaiti dinar'], ['BHD', 'BHD · Bahraini dinar'], ['OMR', 'OMR · Omani rial'], ['EGP', 'EGP · Egyptian pound'],
  ['INR', 'INR · Indian rupee'], ['CAD', 'CAD · Canadian dollar'], ['AUD', 'AUD · Australian dollar'], ['CHF', 'CHF · Swiss franc'], ['ZAR', 'ZAR · South African rand'],
];

export const WEEK_STARTS: readonly { value: '1' | '0' | '6'; label: string }[] = [
  { value: '1', label: 'Monday' }, { value: '0', label: 'Sunday' }, { value: '6', label: 'Saturday' },
];

export function LookPicker({ value, onChange }: { value: Look; onChange: (v: Look) => void }) {
  const opts: { v: Look; label: string }[] = [{ v: 'auto', label: 'Auto' }, { v: 'sand', label: 'Sand' }, { v: 'noir', label: 'Noir' }];
  return (
    <div class="look" role="group" aria-label="Look">
      {opts.map(o => (
        <button key={o.v} type="button" class="look__opt" aria-pressed={value === o.v ? 'true' : 'false'} onClick={() => onChange(o.v)}>
          <span class={cx('look__swatch', `look__swatch--${o.v}`)} />
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Onboarding() {
  const storage = useStore(s => s.storage);
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<Pick<Settings, 'coachName' | 'studioName' | 'weightUnit' | 'lengthUnit' | 'weekStart' | 'currency' | 'look'>>({
    coachName: '', studioName: '', weightUnit: 'kg', lengthUnit: 'cm', weekStart: 1, currency: 'AED', look: 'auto',
  });
  const [start, setStart] = useState<'empty' | 'demo'>('demo');
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm(f => ({ ...f, [k]: v }));

  const finish = () => {
    createStudio({ ...form, coachName: form.coachName.trim(), studioName: form.studioName.trim() });
    if (start === 'demo') loadDemo();
  };

  return (
    <div class="onb">
      <div class="onb__art">
        <div class="onb__brand"><Mark size={26} /><span class="display t-h2">Sable</span></div>
        <ArchScene />
      </div>
      <form class="onb__body" onSubmit={e => { e.preventDefault(); if (step < 2) setStep(step + 1); else finish(); }}>
        <div class="onb__steps" aria-hidden="true">{[0, 1, 2].map(i => <span key={i} data-on={i <= step ? 'true' : 'false'} />)}</div>

        {step === 0 ? (
          <div class="stack stack-20 enter" key="s0">
            <div class="stack stack-8">
              <span class="eyebrow">Your coaching studio</span>
              <h1 class="display t-hero">Every client,<br /><em>beautifully kept.</em></h1>
              <p class="muted">Workouts, food, progress and sessions for each person you train, with an assistant that knows their history.</p>
            </div>
            <Field label="Your name">
              <TextInput value={form.coachName} onInput={v => set('coachName', v)} placeholder="Coach name" autoComplete="name" enterKeyHint="next" maxLength={60} />
            </Field>
            <Field label="Studio name" hint="Optional. Shown at the top of the app.">
              <TextInput value={form.studioName} onInput={v => set('studioName', v)} placeholder="e.g. Atelier Strength" enterKeyHint="next" maxLength={60} />
            </Field>
          </div>
        ) : step === 1 ? (
          <div class="stack stack-20 enter" key="s1">
            <div class="stack stack-8">
              <span class="eyebrow">How you measure</span>
              <h1 class="display t-title">Set it up your way</h1>
              <p class="muted">You can change any of this later in Preferences.</p>
            </div>
            <div class="form-grid">
              <Field label="Weight"><Seg block value={form.weightUnit} onChange={v => set('weightUnit', v)} options={[{ value: 'kg', label: 'kg' }, { value: 'lb', label: 'lb' }]} /></Field>
              <Field label="Length"><Seg block value={form.lengthUnit} onChange={v => set('lengthUnit', v)} options={[{ value: 'cm', label: 'cm' }, { value: 'in', label: 'in' }]} /></Field>
            </div>
            <Field label="Week starts on">
              <Seg block value={String(form.weekStart) as '1' | '0' | '6'} onChange={v => set('weekStart', Number(v) as 0 | 1 | 6)} options={WEEK_STARTS} />
            </Field>
            <Field label="Currency for session packs">
              <Select value={form.currency} onChange={v => set('currency', v)} options={CURRENCIES} />
            </Field>
            <Field label="Look" hint="Auto follows your device's light or dark setting.">
              <LookPicker value={form.look} onChange={v => { set('look', v); applyLook(v); }} />
            </Field>
          </div>
        ) : (
          <div class="stack stack-20 enter" key="s2">
            <div class="stack stack-8">
              <span class="eyebrow">Almost there</span>
              <h1 class="display t-title">How would you like to begin?</h1>
            </div>
            <div class="stack stack-8">
              <button type="button" class="choice" aria-pressed={start === 'demo' ? 'true' : 'false'} onClick={() => setStart('demo')}>
                <span class="choice__icon"><Users size={20} /></span>
                <span class="stack stack-4">
                  <span class="strong">Look around with sample clients</span>
                  <span class="t-small muted">Four invented clients with weeks of workouts, food and check-ins, so every screen has something to show. Remove them in one tap when you are ready.</span>
                </span>
              </button>
              <button type="button" class="choice" aria-pressed={start === 'empty' ? 'true' : 'false'} onClick={() => setStart('empty')}>
                <span class="choice__icon"><Sprout size={20} /></span>
                <span class="stack stack-4">
                  <span class="strong">Start with an empty studio</span>
                  <span class="t-small muted">Add your first client straight away.</span>
                </span>
              </button>
            </div>
            <p class="t-small faint">
              {storage === 'cloud'
                ? 'Your studio is saved privately to your Claude account. Only you can open it.'
                : 'Your studio is saved on this device, in this browser.'}
            </p>
          </div>
        )}

        <div class="onb__actions">
          <Button type="submit" variant="primary" size="lg" block>
            {step < 2 ? 'Continue' : 'Open my studio'}<ArrowRight size={18} />
          </Button>
          {step > 0 ? <Button variant="ghost" block onClick={() => setStep(step - 1)}><ArrowLeft size={16} />Back</Button> : null}
        </div>
      </form>
    </div>
  );
}
