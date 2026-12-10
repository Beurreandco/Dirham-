/** The assistant: a chat with Claude that knows the studio, and can hand back workouts, programs, meal plans and targets as saveable cards. */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ArrowUp, Check, ChevronRight, Copy, History, NotebookPen, Play, Plus, RefreshCw, Sparkles, Square, Trash2, UserRound, X } from 'lucide-preact';
import { AiError, aiMessage, ask, useAi } from '../ai/ai';
import { chatInput, chatTitle, loadClientContext } from '../ai/prompts';
import { takeSeed } from '../ai/seed';
import { commitItems, draftToProgram, draftToTemplate, splitReply, type DraftItem, type Proposal } from '../ai/shape';
import { sumEntries } from '../lib/calc';
import { ago, nowISO, toISO, today } from '../lib/dates';
import { Markdown } from '../lib/md';
import { firstName, kgTo, plural, round, uid } from '../lib/util';
import { assignMealPlan, deleteChat, saveChat, saveMealPlan, saveNote, saveProgram, saveTargets, saveTemplate } from '../store/actions';
import { ensureChat, getState, useStore } from '../store/store';
import type { Chat, ChatTurn, Client } from '../store/types';
import { Thinking, copyText } from '../ui/ai-ui';
import { MacroBar } from '../ui/charts';
import { Avatar, Badge, Banner, Button, Empty, IconBtn, Loading, useMedia } from '../ui/kit';
import { Mark, Moon } from '../ui/motifs';
import { SheetFrame, confirm, openSheet, toast } from '../ui/overlays';
import { pickClient } from './clients';
import { startSession } from './live';
import { openAssignProgram, openWorkoutEditor } from './workout-editor';

const blank = (clientId: string | null = null): Chat => ({ id: uid(), title: 'New conversation', clientId, turns: [], createdAt: nowISO(), updatedAt: nowISO() });

// ------------------------------------------------------------------ plan cards

function itemText(i: DraftItem): string {
  const wu = getState().settings.weightUnit;
  return `${i.sets} × ${i.reps}${i.weightKg ? ` · ${round(kgTo(i.weightKg, wu), 1)} ${wu}` : ''}`;
}

function ItemRows({ items }: { items: DraftItem[] }) {
  return (
    <div class="proposal__rows">
      {items.map((i, k) => (
        <div key={k}>
          <span class="truncate">{i.group ? <span class="faint">{i.group} · </span> : null}{i.name}{i.exercise ? null : <Badge tone="line" class="divider-dot">new</Badge>}</span>
          <span class="num muted nowrap">{itemText(i)}</span>
        </div>
      ))}
    </div>
  );
}

function ProposalCard({ proposal, client }: { proposal: Proposal; client?: Client }) {
  const [saved, setSaved] = useState(false);
  const [applied, setApplied] = useState(false);
  const who = client ? firstName(client.name) : '';

  if (proposal.type === 'workout') {
    const d = proposal.data;
    return (
      <div class="proposal">
        <div class="stack stack-4"><span class="eyebrow">Workout · {plural(d.items.length, 'exercise')}{d.minutes ? ` · ${d.minutes} min` : ''}</span><h3 class="display t-h3">{d.name}</h3>{d.note ? <span class="t-small muted">{d.note}</span> : null}</div>
        <ItemRows items={d.items} />
        <div class="rowx rowx-8 rowx--wrap">
          {client ? <Button variant="primary" size="sm" onClick={() => startSession(client.id, { items: commitItems(d.items), name: d.name })}><Play size={14} />Start with {who}</Button> : null}
          <Button size="sm" disabled={saved} onClick={() => { saveTemplate(draftToTemplate(d)); setSaved(true); toast('Saved to your library'); }}>{saved ? <><Check size={14} />Saved</> : 'Save to library'}</Button>
          <Button size="sm" variant="ghost" onClick={() => void openWorkoutEditor({ draft: d, clientId: client?.id })}>Edit first</Button>
        </div>
      </div>
    );
  }

  if (proposal.type === 'program') {
    const d = proposal.data;
    return (
      <div class="proposal">
        <div class="stack stack-4"><span class="eyebrow">Program · {plural(d.weeks, 'week')} · {d.days.length} days a week</span><h3 class="display t-h3">{d.name}</h3>{d.note ? <span class="t-small muted">{d.note}</span> : null}</div>
        {d.days.map((day, k) => (
          <details key={k} open={k === 0}>
            <summary class="rowx rowx-8 rowx--between" style={{ cursor: 'pointer', padding: '6px 0' }}><span class="strong">{day.name}</span><span class="t-small faint">{plural(day.items.length, 'exercise')}</span></summary>
            <ItemRows items={day.items} />
          </details>
        ))}
        <div class="rowx rowx-8 rowx--wrap">
          {client ? <Button variant="primary" size="sm" disabled={applied} onClick={async () => {
            const p = draftToProgram(d);
            saveProgram(p);
            setSaved(true);
            if (await openAssignProgram(client, p)) setApplied(true);
          }}>{applied ? <><Check size={14} />Assigned</> : `Assign to ${who}`}</Button> : null}
          <Button size="sm" disabled={saved} onClick={() => { saveProgram(draftToProgram(d)); setSaved(true); toast('Saved to your library'); }}>{saved ? <><Check size={14} />Saved</> : 'Save to library'}</Button>
        </div>
      </div>
    );
  }

  if (proposal.type === 'mealplan') {
    const d = proposal.data;
    return (
      <div class="proposal">
        <div class="stack stack-4"><span class="eyebrow">Meal plan · {plural(d.days.length, 'day')}</span><h3 class="display t-h3">{d.name}</h3>{d.note ? <span class="t-small muted">{d.note}</span> : null}</div>
        {d.days.map((day, k) => {
          const t = sumEntries(day.meals.flatMap(m => m.items));
          return (
            <details key={k} open={k === 0}>
              <summary class="rowx rowx-8 rowx--between" style={{ cursor: 'pointer', padding: '6px 0' }}>
                <span class="strong">{day.name}</span>
                <span class="t-small faint num">{round(t.kcal)} kcal · P {round(t.p)} · C {round(t.c)} · F {round(t.f)}</span>
              </summary>
              <div class="stack stack-8" style={{ paddingBottom: 6 }}>
                {day.meals.map((m, j) => (
                  <div key={j} class="stack stack-4">
                    <span class="eyebrow">{m.name}</span>
                    <div class="proposal__rows">
                      {m.items.map((i, x) => <div key={x}><span>{i.name} <span class="faint">· {i.qty} {i.unit}</span></span><span class="num muted nowrap">{i.kcal} kcal</span></div>)}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          );
        })}
        <div class="rowx rowx-8 rowx--wrap">
          {client ? <Button variant="primary" size="sm" disabled={applied} onClick={() => { assignMealPlan(client.id, d); setApplied(true); toast(`Meal plan assigned to ${who}`); }}>{applied ? <><Check size={14} />Assigned</> : `Assign to ${who}`}</Button> : null}
          <Button size="sm" disabled={saved} onClick={() => { saveMealPlan({ ...d, id: uid() }); setSaved(true); toast('Saved to your library'); }}>{saved ? <><Check size={14} />Saved</> : 'Save to library'}</Button>
        </div>
      </div>
    );
  }

  const d = proposal.data;
  return (
    <div class="proposal">
      <div class="stack stack-4"><span class="eyebrow">Daily targets</span><h3 class="display t-h3"><span class="num">{d.kcal.toLocaleString()}</span> kcal</h3>{d.note ? <span class="t-small muted">{d.note}</span> : null}</div>
      <MacroBar p={d.protein} c={d.carbs} f={d.fat} />
      <div class="rowx rowx-8 rowx--wrap">
        {client
          ? <Button variant="primary" size="sm" disabled={applied} onClick={() => { saveTargets(client.id, { kcal: d.kcal, protein: d.protein, carbs: d.carbs, fat: d.fat, waterMl: d.waterMl }); setApplied(true); toast(`Targets set for ${who}`); }}>{applied ? <><Check size={14} />Applied</> : `Set for ${who}`}</Button>
          : <span class="t-small muted">Choose a client at the top to apply these.</span>}
      </div>
    </div>
  );
}

function Reply({ text, done, client }: { text: string; done: boolean; client?: Client }) {
  const parts = useMemo(() => splitReply(text, done), [text, done]);
  return (
    <>
      {parts.map((p, i) => p.kind === 'text' ? <Markdown key={i} text={p.text} />
        : p.kind === 'proposal' ? <ProposalCard key={i} proposal={p.proposal} client={client} />
          : p.kind === 'drafting' ? <Thinking key={i} label="Drafting the plan" />
            : <span key={i} class="t-small muted">The plan in this answer could not be read. Ask for it again.</span>)}
    </>
  );
}

// ------------------------------------------------------------------ history

function HistorySheet({ current, close }: { current: string; close: (id?: string) => void }) {
  const index = useStore(s => s.chatIndex);
  const clients = useStore(s => s.clients);
  const list = Object.values(index).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return (
    <SheetFrame title="Conversations" onClose={() => close()}>
      {list.length ? (
        <div class="list">
          {list.map(c => (
            <div key={c.id} class="row">
              <button type="button" class="row__body" style={{ textAlign: 'left' }} onClick={() => close(c.id)}>
                <span class="row__title truncate">{c.title}{c.id === current ? <Badge class="divider-dot">Open</Badge> : null}</span>
                <span class="row__sub">{c.clientId && clients[c.clientId] ? `${clients[c.clientId].name} · ` : ''}{ago(toISO(new Date(c.updatedAt)))}</span>
              </button>
              <IconBtn label="Delete conversation" size="sm" onClick={async () => { if (await confirm({ title: 'Delete this conversation?', danger: true })) { deleteChat(c.id); if (c.id === current) close('new'); } }}><Trash2 size={16} /></IconBtn>
            </div>
          ))}
        </div>
      ) : <p class="muted center">Conversations you have with the assistant are kept here.</p>}
    </SheetFrame>
  );
}

// ------------------------------------------------------------------ screen

const GENERAL: { title: string; prompt: string }[] = [
  { title: 'Who needs me this week?', prompt: 'Who needs my attention this week, and why? Rank them and give me one action for each.' },
  { title: 'Plan my check-ins', prompt: 'Which clients should I check in with this week and what should I ask each of them?' },
  { title: 'A quick workout', prompt: 'Build a 45-minute full-body workout for a beginner using dumbbells and a bench.' },
  { title: 'A beginner program', prompt: 'Write an 8-week, 3-days-a-week strength program for a beginner in a commercial gym.' },
];
const forClient = (name: string): { title: string; prompt: string }[] => [
  { title: 'Review progress', prompt: `Review ${name}'s progress so far. What is working, what is stalling, and what should I change?` },
  { title: 'Next session', prompt: `Build ${name}'s next session as a workout, based on the plan and the last few sessions.` },
  { title: 'New program', prompt: `Write ${name} a new program that fits their goal, level and limitations.` },
  { title: 'Calories and macros', prompt: `Set daily calorie and macro targets for ${name} and explain the numbers briefly.` },
  { title: 'Meal plan', prompt: `Create a one-day example meal plan for ${name} that hits their targets.` },
  { title: 'Check-in message', prompt: `Draft a short, warm check-in message I can send to ${name} this week.` },
];

export function AssistantScreen() {
  const ai = useAi();
  const clients = useStore(s => s.clients);
  const [seed] = useState(() => takeSeed());
  const [chat, setChat] = useState<Chat>(() => blank(seed?.clientId ?? null));
  const [input, setInput] = useState(seed?.prompt ?? '');
  const [stream, setStream] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const live = useRef(true);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const box = useRef<HTMLTextAreaElement>(null);
  const finePointer = useMedia('(pointer: fine)');
  const client = chat.clientId ? clients[chat.clientId] : undefined;

  useEffect(() => () => { live.current = false; ctl.current?.abort(); }, []);
  useLayoutEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [chat.turns.length, stream, busy]);
  useLayoutEffect(() => { const el = box.current; if (!el) return; el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 160) + 'px'; }, [input]);

  const answer = async (c: Chat, fresh = true) => {
    const ac = new AbortController();
    ctl.current?.abort();
    ctl.current = ac;
    setBusy(true); setError(null); setStream('');
    stick.current = true;
    const finish = (text: string) => {
      const done: Chat = { ...c, turns: [...c.turns, { role: 'assistant', content: text, at: nowISO() }] };
      saveChat(done);
      if (live.current && ctl.current === ac) setChat(done);
    };
    try {
      if (c.clientId) await loadClientContext(c.clientId).catch(() => {});
      const res = await ask(chatInput(c.turns.map(t => ({ role: t.role, content: t.content })), { clientId: c.clientId }), {
        fresh, signal: ac.signal, onText: t => { if (live.current && ctl.current === ac) setStream(t); },
      });
      finish(res.truncated ? `${res.text}\n\n*The answer was cut short. Ask for less at once.*` : res.text);
    } catch (e) {
      const err = e instanceof AiError ? e : new AiError('upstream_error', '');
      if (err.partial) finish(err.cancelled ? err.partial : `${err.partial}\n\n*The answer was interrupted.*`);
      const msg = aiMessage(err);
      if (msg && live.current && ctl.current === ac) setError(msg);
    } finally {
      if (live.current && ctl.current === ac) { setBusy(false); setStream(null); ctl.current = null; }
    }
  };

  const send = (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    const turn: ChatTurn = { role: 'user', content: t.slice(0, 8000), at: nowISO() };
    const next: Chat = { ...chat, title: chat.turns.length ? chat.title : chatTitle(t), turns: [...chat.turns, turn] };
    setChat(next);
    setInput('');
    void answer(next);
  };

  const last = chat.turns[chat.turns.length - 1];
  const retry = () => { if (last?.role === 'user') void answer(chat); };
  const regenerate = () => {
    if (busy || last?.role !== 'assistant') return;
    const cut: Chat = { ...chat, turns: chat.turns.slice(0, -1) };
    setChat(cut);
    void answer(cut);
  };
  const fresh = (clientId: string | null = chat.clientId ?? null) => { ctl.current?.abort(); ctl.current = null; setBusy(false); setStream(null); setError(null); setChat(blank(clientId)); };

  const openHistory = async () => {
    const id = await openSheet<string>(c => <HistorySheet current={chat.id} close={x => c.close(x)} />);
    if (!id) return;
    if (id === 'new') { fresh(null); return; }
    ctl.current?.abort(); ctl.current = null; setBusy(false); setStream(null); setError(null);
    try {
      const doc = (await ensureChat(id)) as Chat | null;
      if (doc && Array.isArray(doc.turns)) setChat(doc); else toast('That conversation could not be opened', { tone: 'bad' });
    } catch { toast('That conversation could not be opened', { tone: 'bad' }); }
  };

  const chooseClient = async () => {
    const c = await pickClient('Who is this about?');
    if (c) setChat(x => ({ ...x, clientId: c.id }));
  };

  if (ai.status !== 'ready') {
    return (
      <div class="page">
        <header class="page-head"><div class="page-head__titles"><span class="eyebrow">Powered by Claude</span><h1 class="display t-title">Assistant</h1></div></header>
        {ai.status === 'checking' ? <Loading label="Checking the assistant" /> : (
          <Empty art={<Moon />} title="The assistant is resting">{ai.reason}</Empty>
        )}
      </div>
    );
  }

  const suggestions = client ? forClient(firstName(client.name)) : GENERAL;

  return (
    <div class="chat">
      <div class="chat__head">
        <IconBtn label="Conversations" variant="soft" onClick={() => void openHistory()}><History size={19} /></IconBtn>
        <div class="grow rowx rowx-8" style={{ minWidth: 0 }}>
          {client ? (
            <span class="chip chip--static" style={{ paddingLeft: 4, maxWidth: '100%' }}>
              <Avatar name={client.name} tint={client.tint} photo={client.photo} size="sm" />
              <span class="truncate">{client.name}</span>
              <button type="button" class="iconbtn iconbtn--sm" aria-label="Stop focusing on this client" onClick={() => setChat(x => ({ ...x, clientId: null }))}><X size={14} /></button>
            </span>
          ) : (
            <button type="button" class="chip" onClick={() => void chooseClient()}><UserRound size={15} />Whole studio<ChevronRight size={14} /></button>
          )}
        </div>
        {chat.turns.length ? <IconBtn label="New conversation" variant="soft" onClick={() => fresh()}><Plus size={19} /></IconBtn> : null}
      </div>

      <div class="chat__scroll" ref={scroller} onScroll={e => { const el = e.currentTarget as HTMLDivElement; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
        {chat.turns.length === 0 && !busy ? (
          <div class="stack stack-20 enter" style={{ margin: 'auto 0', paddingTop: 12 }}>
            <div class="stack stack-8">
              <Mark size={34} />
              <h1 class="display t-title">{client ? <>What shall we do for <em>{firstName(client.name)}</em>?</> : <>What are we <em>working on?</em></>}</h1>
              <p class="muted" style={{ maxWidth: '46ch' }}>
                {client
                  ? `I can see ${firstName(client.name)}'s plan, workouts, food, check-ins and your notes.`
                  : 'Ask about your roster, or choose a client above so I can read their full history.'}
              </p>
            </div>
            <div class="prompts">
              {suggestions.map(s => (
                <button key={s.title} type="button" class="prompt-card" onClick={() => send(s.prompt)}>
                  <span class="strong">{s.title}</span>
                  <span class="t-small muted clamp-2">{s.prompt}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {chat.turns.map((t, i) => t.role === 'user' ? (
          <div key={i} class="msg msg--user">{t.content}</div>
        ) : (
          <div key={i} class="msg">
            <Reply text={t.content} done client={client} />
            <div class="msg__tools">
              <IconBtn label="Copy answer" size="sm" onClick={() => void copyText(t.content.replace(/```sable[\s\S]*?```/g, '').trim())}><Copy size={15} /></IconBtn>
              {client ? <IconBtn label={`Save to ${firstName(client.name)}'s notes`} size="sm" onClick={() => {
                saveNote(client.id, { id: uid(), date: today(), kind: 'ai', text: t.content.replace(/```sable[\s\S]*?```/g, '').trim(), createdAt: nowISO() });
                toast('Saved to notes');
              }}><NotebookPen size={15} /></IconBtn> : null}
              {i === chat.turns.length - 1 && !busy ? <IconBtn label="Answer again" size="sm" onClick={regenerate}><RefreshCw size={15} /></IconBtn> : null}
            </div>
          </div>
        ))}

        {busy ? (
          <div class="msg" aria-live="polite">
            {stream ? <Reply text={stream} done={false} client={client} /> : <Thinking label={client ? `Reading ${firstName(client.name)}'s history` : 'Thinking'} />}
          </div>
        ) : null}

        {error ? (
          <Banner tone="warn">
            <div class="rowx rowx-12 rowx--between rowx--wrap">
              <span>{error}</span>
              {last?.role === 'user' ? <Button size="sm" onClick={retry}><RefreshCw size={14} />Try again</Button> : null}
            </div>
          </Banner>
        ) : null}
      </div>

      <div class="chat__foot">
        <form class="composer" onSubmit={e => { e.preventDefault(); send(input); }}>
          <textarea ref={box} rows={1} value={input} placeholder={client ? `Ask about ${firstName(client.name)}…` : 'Ask the assistant…'} aria-label="Message" maxLength={8000} enterkeyhint={finePointer ? 'send' : 'enter'}
            onInput={e => setInput((e.currentTarget as HTMLTextAreaElement).value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && finePointer && !e.isComposing) { e.preventDefault(); send(input); } }} />
          {busy
            ? <IconBtn label="Stop" variant="fill" onClick={() => ctl.current?.abort()}><Square size={16} /></IconBtn>
            : <IconBtn label="Send" variant="fill" type="submit" disabled={!input.trim()}><ArrowUp size={20} /></IconBtn>}
        </form>
        <span class="t-micro faint center"><Sparkles size={11} /> Answers come from Claude and can be wrong. Check anything that matters.</span>
      </div>
    </div>
  );
}
