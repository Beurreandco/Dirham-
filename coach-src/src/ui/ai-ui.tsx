/** Pieces every AI feature shares: the gate that hides them when Claude is not available, the waiting state, and the "brief" sheet. */

import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Copy, NotebookPen, RefreshCw, Sparkles, Square } from 'lucide-preact';
import { ask, useAi, useAiTask } from '../ai/ai';
import { clientBriefPrompt, loadClientContext, type BriefKind } from '../ai/prompts';
import { nowISO, today } from '../lib/dates';
import { Markdown } from '../lib/md';
import { uid } from '../lib/util';
import { saveNote } from '../store/actions';
import type { Client } from '../store/types';
import { Banner, Button } from './kit';
import { SheetFrame, openSheet, toast } from './overlays';

/** Renders its children only where Claude can be asked. */
export function AiOnly({ children, fallback = null }: { children: ComponentChildren; fallback?: ComponentChildren }) {
  const ai = useAi();
  return <>{ai.status === 'ready' ? children : fallback}</>;
}

export function Thinking({ label = 'Thinking' }: { label?: string }) {
  return <span class="thinking" role="status"><i /><i /><i /><span>{label}</span></span>;
}

/** Copy text from inside a click handler. */
export async function copyText(text: string, done = 'Copied'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? done : 'Copying is not available here', ok ? {} : { tone: 'bad' });
    } catch { toast('Copying is not available here', { tone: 'bad' }); }
  }
}

const BRIEF_TITLE: Record<BriefKind, string> = { progress: 'Progress review', message: 'Check-in message', next: 'Next session' };

function BriefSheet({ client, kind, close }: { client: Client; kind: BriefKind; close: () => void }) {
  const task = useAiTask<string>();
  const [saved, setSaved] = useState(false);
  const go = (fresh: boolean) => {
    setSaved(false);
    void task.run(async ({ signal, onText }) => {
      await loadClientContext(client.id);
      const res = await ask(clientBriefPrompt(kind, client.id), { signal, onText, fresh });
      return res.text;
    });
  };
  // The sheet was opened by a press on the matching button, so asking straight away is what was asked for.
  useEffect(() => { go(false); }, []);
  const text = task.result ?? task.text;
  const plain = kind === 'message';

  return (
    <SheetFrame title={BRIEF_TITLE[kind]} eyebrow={client.name} onClose={close}
      foot={task.busy
        ? <Button block onClick={task.stop}><Square size={14} />Stop</Button>
        : text ? <>
          <Button onClick={() => go(true)} aria-label="Write another"><RefreshCw size={16} /></Button>
          <Button onClick={() => void copyText(text)}><Copy size={16} />Copy</Button>
          <Button variant="primary" block disabled={saved} onClick={() => {
            saveNote(client.id, { id: uid(), date: today(), kind: 'ai', text: `${BRIEF_TITLE[kind]}\n\n${text}`, createdAt: nowISO() });
            setSaved(true);
            toast('Saved to notes');
          }}><NotebookPen size={16} />{saved ? 'Saved' : 'Save to notes'}</Button>
        </> : <Button variant="primary" block onClick={() => go(true)}><Sparkles size={16} />Try again</Button>}>
      <div class="stack stack-12" aria-live="polite">
        {task.busy && !text ? <Thinking label={`Reading ${client.name.split(' ')[0]}'s history`} /> : null}
        {text ? (plain ? <p class="prewrap">{text}</p> : <Markdown text={text} />) : null}
        {task.error ? <Banner tone="warn">{task.error}</Banner> : null}
      </div>
    </SheetFrame>
  );
}

/** Ask Claude for a short piece of writing about one client and show it in a sheet. Call from a click. */
export function openBrief(client: Client, kind: BriefKind): void {
  void openSheet(ctl => <BriefSheet client={client} kind={kind} close={() => ctl.close()} />, { tall: true });
}
