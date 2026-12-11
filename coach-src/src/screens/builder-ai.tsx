/** Asking the assistant for a first draft of a workout or a program. Nothing is saved here: the editor decides. */

import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { RefreshCw, Sparkles, Square } from 'lucide-preact';
import { AiError, askJson, useAi, useAiTask } from '../ai/ai';
import { EQUIPMENT_PRESETS, loadClientContext, programPrompt, workoutPrompt } from '../ai/prompts';
import { toDraftProgram, toDraftWorkout, type DraftItem, type DraftProgram, type DraftWorkout } from '../ai/shape';
import { GOALS, GOAL_LABEL, LEVELS, LEVEL_LABEL } from '../data/library';
import { firstName, plural } from '../lib/util';
import { clientList } from '../store/selectors';
import { getState, useStore } from '../store/store';
import type { GoalType, Level } from '../store/types';
import { Thinking } from '../ui/ai-ui';
import { Badge, Banner, Button, Chip, Field, Seg, Select, Stepper, TextArea, TextInput } from '../ui/kit';
import { SheetFrame, openSheet } from '../ui/overlays';

const FOCUS = ['Full body', 'Upper body', 'Lower body', 'Push', 'Pull', 'Glutes', 'Core', 'Conditioning', 'Mobility'];
const MINUTES = [30, 45, 60, 75, 90];

const itemLine = (i: DraftItem): string => `${i.sets} × ${i.reps}`;

function DraftRows({ items }: { items: DraftItem[] }) {
  return (
    <div class="proposal__rows">
      {items.map((i, k) => (
        <div key={k}>
          <span class="truncate">{i.group ? <span class="faint">{i.group} · </span> : null}{i.name}{i.exercise ? null : <Badge tone="line" class="wb-newtag">new</Badge>}</span>
          <span class="num muted nowrap">{itemLine(i)}</span>
        </div>
      ))}
    </div>
  );
}

function ClientChoice({ value, onChange, locked }: { value: string; onChange: (id: string) => void; locked?: boolean }) {
  const clients = useStore(s => s.clients);
  const list = useMemo(() => clientList(clients).filter(c => c.status === 'active'), [clients]);
  const chosen = value ? clients[value] : undefined;
  if (locked && chosen) return <p class="t-small muted">Written for <span class="strong">{chosen.name}</span>: their goal, level, limitations and recent sessions go to the assistant with this request.</p>;
  if (!list.length) return null;
  return (
    <Field label="Write it for" hint={chosen ? `${firstName(chosen.name)}'s goal, level, limitations and recent sessions go to the assistant with this request.` : undefined}>
      <Select value={value} onChange={onChange} options={[['', 'No one in particular'], ...list.map(c => [c.id, c.name] as const)]} />
    </Field>
  );
}

function Waiting({ label, onStop }: { label: string; onStop: () => void }) {
  return (
    <div class="wb-wait">
      <Thinking label={label} />
      <span class="t-small faint">This usually takes under a minute.</span>
      <Button size="sm" onClick={onStop}><Square size={13} />Stop</Button>
    </div>
  );
}

function Frame({ title, close, foot, children }: { title: string; close: () => void; foot?: ComponentChildren; children: ComponentChildren }) {
  return <SheetFrame title={title} eyebrow="Assistant" onClose={close} foot={foot}>{children}</SheetFrame>;
}

// ------------------------------------------------------------------ a workout

export type DraftUse = 'replace' | 'append';

function WorkoutDraft({ clientId, hasItems, close }: { clientId?: string; hasItems?: boolean; close: (r?: { draft: DraftWorkout; use: DraftUse }) => void }) {
  const ai = useAi();
  const settings = getState().settings;
  const [who, setWho] = useState(clientId ?? '');
  const [focus, setFocus] = useState('');
  const [minutes, setMinutes] = useState(() => MINUTES.reduce((a, b) => (Math.abs(b - settings.sessionMinutes) < Math.abs(a - settings.sessionMinutes) ? b : a)));
  const [equipment, setEquipment] = useState(EQUIPMENT_PRESETS[0]);
  const [notes, setNotes] = useState('');
  const task = useAiTask<DraftWorkout>();

  const run = (fresh: boolean) => void task.run(async ({ signal }) => {
    if (who) await loadClientContext(who).catch(() => { /* the request still works without history */ });
    const raw = await askJson(workoutPrompt({ clientId: who || null, focus: focus.trim(), minutes, equipment, notes: notes.trim() }), { signal, fresh });
    const draft = toDraftWorkout(raw);
    if (!draft) throw new AiError('invalid_json', 'No workout in the answer.');
    return draft;
  });

  const d = task.result;
  if (ai.status !== 'ready') {
    return <Frame title="Draft a workout" close={() => close()}><Banner tone="warn">{ai.reason ?? 'The assistant is not available here.'}</Banner></Frame>;
  }
  if (task.busy) return <Frame title="Draft a workout" close={() => { task.stop(); close(); }}><Waiting label="Drafting the workout" onStop={task.stop} /></Frame>;
  if (d) {
    return (
      <Frame title={d.name} close={() => close()}
        foot={hasItems ? (
          <>
            <Button onClick={() => close({ draft: d, use: 'append' })}>Add to the end</Button>
            <Button variant="primary" onClick={() => close({ draft: d, use: 'replace' })}>Replace exercises</Button>
          </>
        ) : <Button variant="primary" block onClick={() => close({ draft: d, use: 'replace' })}>Use this draft</Button>}>
        <div class="stack stack-12">
          <span class="eyebrow">{plural(d.items.length, 'exercise')}{d.minutes ? ` · ${d.minutes} min` : ''}</span>
          {d.note ? <p class="t-small muted">{d.note}</p> : null}
          <DraftRows items={d.items} />
          <div class="rowx rowx-8 rowx--wrap">
            <Button size="sm" variant="soft" onClick={() => run(true)}><RefreshCw size={14} />Try another</Button>
            <Button size="sm" variant="ghost" onClick={task.reset}>Change the brief</Button>
          </div>
          <p class="t-micro faint">A draft to edit, not a prescription. You know the client; check every exercise and load before you use it.</p>
        </div>
      </Frame>
    );
  }
  return (
    <Frame title="Draft a workout" close={() => close()}
      foot={<Button variant="primary" block onClick={() => run(false)}><Sparkles size={16} />Draft the workout</Button>}>
      <div class="stack stack-16">
        {task.error ? <Banner tone="bad">{task.error}</Banner> : null}
        <ClientChoice value={who} onChange={setWho} locked={!!clientId} />
        <div class="stack stack-8">
          <span class="field__label">Focus</span>
          <div class="chips">
            {FOCUS.map(x => <Chip key={x} pressed={focus === x} onClick={() => setFocus(focus === x ? '' : x)}>{x}</Chip>)}
          </div>
          <TextInput value={focus} onInput={setFocus} placeholder={who ? 'Or leave empty to follow their plan' : 'Or describe it in your own words'} maxLength={120} autoComplete="off" />
        </div>
        <Field label="Time available">
          <Seg block value={String(minutes)} onChange={v => setMinutes(Number(v))} options={MINUTES.map(m => ({ value: String(m), label: `${m} min` }))} />
        </Field>
        <Field label="Equipment">
          <Select value={equipment} onChange={setEquipment} options={EQUIPMENT_PRESETS.map(e => [e, e] as const)} />
        </Field>
        <Field label="Anything else">
          <TextArea value={notes} onInput={setNotes} rows={2} placeholder="e.g. No jumping, finish with core, keep it simple" maxLength={600} />
        </Field>
      </div>
    </Frame>
  );
}

/** Ask the assistant for a workout. Resolves with the draft and whether it should replace or follow what is already there. */
export function openWorkoutDraft(opts: { clientId?: string; hasItems?: boolean } = {}): Promise<{ draft: DraftWorkout; use: DraftUse } | undefined> {
  return openSheet<{ draft: DraftWorkout; use: DraftUse }>(ctl => <WorkoutDraft clientId={opts.clientId} hasItems={opts.hasItems} close={r => ctl.close(r)} />, { sticky: true });
}

// ------------------------------------------------------------------ a program

function ProgramDraft({ clientId, goal, level, close }: { clientId?: string; goal?: GoalType; level?: Level; close: (d?: DraftProgram) => void }) {
  const ai = useAi();
  const start = clientId ? getState().clients[clientId] : undefined;
  const [who, setWho] = useState(clientId ?? '');
  const [g, setG] = useState<GoalType>(goal ?? start?.goalType ?? 'fitness');
  const [lv, setLv] = useState<Level>(level ?? start?.level ?? 'beginner');
  const [days, setDays] = useState(3);
  const [weeks, setWeeks] = useState(8);
  const [equipment, setEquipment] = useState(EQUIPMENT_PRESETS[0]);
  const [notes, setNotes] = useState('');
  const task = useAiTask<DraftProgram>();

  const choose = (id: string) => {
    setWho(id);
    const c = id ? getState().clients[id] : undefined;
    if (c) { setG(c.goalType); setLv(c.level); }
  };
  const run = (fresh: boolean) => void task.run(async ({ signal }) => {
    if (who) await loadClientContext(who).catch(() => { /* the request still works without history */ });
    const raw = await askJson(programPrompt({ clientId: who || null, goal: g, level: lv, daysPerWeek: days, weeks, equipment, notes: notes.trim() }), { signal, fresh });
    const draft = toDraftProgram(raw);
    if (!draft) throw new AiError('invalid_json', 'No program in the answer.');
    return draft;
  });

  const d = task.result;
  if (ai.status !== 'ready') {
    return <Frame title="Draft a program" close={() => close()}><Banner tone="warn">{ai.reason ?? 'The assistant is not available here.'}</Banner></Frame>;
  }
  if (task.busy) return <Frame title="Draft a program" close={() => { task.stop(); close(); }}><Waiting label="Drafting the program" onStop={task.stop} /></Frame>;
  if (d) {
    return (
      <Frame title={d.name} close={() => close()} foot={<Button variant="primary" block onClick={() => close(d)}>Use this draft</Button>}>
        <div class="stack stack-12">
          <span class="eyebrow">{plural(d.weeks, 'week')} · {plural(d.days.length, 'day')} a week</span>
          {d.note ? <p class="t-small muted">{d.note}</p> : null}
          {d.days.map((day, k) => (
            <details key={k} class="wb-fold" open={k === 0}>
              <summary><span class="strong">{day.name}</span><span class="t-small faint">{plural(day.items.length, 'exercise')}</span></summary>
              <DraftRows items={day.items} />
            </details>
          ))}
          <div class="rowx rowx-8 rowx--wrap">
            <Button size="sm" variant="soft" onClick={() => run(true)}><RefreshCw size={14} />Try another</Button>
            <Button size="sm" variant="ghost" onClick={task.reset}>Change the brief</Button>
          </div>
          <p class="t-micro faint">A draft to edit, not a prescription. Check every day against what you know about the client.</p>
        </div>
      </Frame>
    );
  }
  return (
    <Frame title="Draft a program" close={() => close()}
      foot={<Button variant="primary" block onClick={() => run(false)}><Sparkles size={16} />Draft the program</Button>}>
      <div class="stack stack-16">
        {task.error ? <Banner tone="bad">{task.error}</Banner> : null}
        <ClientChoice value={who} onChange={choose} locked={!!clientId} />
        <div class="stack stack-8">
          <span class="field__label">Goal</span>
          <div class="chips">
            {GOALS.map(x => <Chip key={x} pressed={g === x} onClick={() => setG(x)}>{GOAL_LABEL[x]}</Chip>)}
          </div>
        </div>
        <Field label="Training level">
          <Seg block value={lv} onChange={setLv} options={LEVELS.map(l => ({ value: l, label: LEVEL_LABEL[l] }))} />
        </Field>
        <div class="form-grid">
          <Field label="Sessions a week"><Stepper label="sessions a week" value={days} min={1} max={6} onChange={setDays} /></Field>
          <Field label="Weeks"><Stepper label="weeks" value={weeks} min={2} max={24} onChange={setWeeks} /></Field>
        </div>
        <Field label="Equipment">
          <Select value={equipment} onChange={setEquipment} options={EQUIPMENT_PRESETS.map(e => [e, e] as const)} />
        </Field>
        <Field label="Anything else">
          <TextArea value={notes} onInput={setNotes} rows={2} placeholder="e.g. Trains at 6 am, loves deadlifts, 45 minutes at most" maxLength={600} />
        </Field>
      </div>
    </Frame>
  );
}

/** Ask the assistant for a program. Resolves with the draft the coach chose to use. */
export function openProgramDraft(opts: { clientId?: string; goal?: GoalType; level?: Level } = {}): Promise<DraftProgram | undefined> {
  return openSheet<DraftProgram>(ctl => <ProgramDraft clientId={opts.clientId} goal={opts.goal} level={opts.level} close={d => ctl.close(d)} />, { sticky: true });
}
