/** Preferences: studio details, units, look, the assistant, and everything about the coach's data. */

import { useEffect, useRef, useState } from 'preact/hooks';
import { ChevronLeft, Download, Eraser, FileSpreadsheet, Share2, Sparkles, Upload, Users } from 'lucide-preact';
import { useAi } from '../ai/ai';
import { hasDemo, loadDemo, removeDemo } from '../data/demo';
import { GOAL_LABEL } from '../data/library';
import { creditsLeft } from '../lib/calc';
import { fmtDate, toISO, today } from '../lib/dates';
import { applyLook, photosAvailable, saveSettings } from '../store/actions';
import { backupFilename, eraseEverything, exportBackup, importBackup, parseBackup, saveFile } from '../store/backup';
import { clientList } from '../store/selectors';
import { getState, goBack, useStore } from '../store/store';
import { Banner, Button, Card, Field, IconBtn, Seg, Select, TextInput } from '../ui/kit';
import { Mark } from '../ui/motifs';
import { confirm, notice, toast } from '../ui/overlays';
import { CURRENCIES, LookPicker, WEEK_STARTS } from './onboarding';

const csvCell = (v: unknown): string => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keep spreadsheets from reading a value as a formula
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function rosterCsv(): string {
  const st = getState();
  const head = ['Name', 'Status', 'Goal', 'Level', 'Coaching since', 'Plan', 'Plan ends', 'Workouts', 'Last workout', 'Start weight (kg)', 'Weight (kg)', 'Target weight (kg)', 'Sessions left', 'Phone', 'Email', 'Tags'];
  const rows = clientList(st.clients, true).map(c => [
    c.name, c.status, GOAL_LABEL[c.goalType], c.level, c.startDate, c.planName ?? '', c.planEnd ?? '', c.stats.workouts, c.stats.lastWorkout ?? '',
    c.stats.startWeightKg ?? '', c.stats.weightKg ?? '', c.targetWeightKg ?? '', c.packs.length ? creditsLeft(c) : '', c.phone ?? '', c.email ?? '', c.tags.join('; '),
  ]);
  return [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
}

export function PrefsScreen() {
  const s = useStore(st => st.settings);
  const storage = useStore(st => st.storage);
  const installed = typeof document !== 'undefined' && document.documentElement.classList.contains('standalone');
  const clients = useStore(st => st.clients);
  const ai = useAi();
  const [busy, setBusy] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const demo = hasDemo();
  void clients;

  const run = async (key: string, job: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    try { await job(); } catch (e) { toast(e instanceof Error && e.message ? e.message : 'That did not work. Try again.', { tone: 'bad' }); } finally { setBusy(null); }
  };

  const doExport = () => run('export', async () => {
    const backup = await exportBackup();
    const out = await saveFile(backupFilename(), JSON.stringify(backup), 'application/json');
    if (out === 'saved') toast('Backup saved');
    else if (out === 'unavailable') toast('Saving files is not available in this view', { tone: 'bad' });
  });

  const doCsv = () => run('csv', async () => {
    const out = await saveFile(`sable-clients-${today()}.csv`, '﻿' + rosterCsv(), 'text/csv');
    if (out === 'saved') toast('Client list saved');
    else if (out === 'unavailable') toast('Saving files is not available in this view', { tone: 'bad' });
  });

  const onImport = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const picked = input.files?.[0];
    input.value = '';
    if (!picked) return;
    void run('import', async () => {
      const backup = parseBackup(await picked.text());
      const n = Object.keys(backup.docs).filter(p => /^clients\/[^/]+$/.test(p)).length;
      const ok = await confirm({
        title: 'Replace this studio with the backup?', confirm: 'Replace everything', danger: true,
        body: `The backup from ${fmtDate(toISO(new Date(backup.exportedAt)), 'long')} holds ${n} ${n === 1 ? 'client' : 'clients'}. Everything in the studio now will be replaced by it. Photos are not part of a backup.`,
      });
      if (!ok) return;
      await importBackup(backup);
      toast('Backup restored');
    });
  };

  const doDemo = () => run('demo', async () => {
    if (demo) {
      if (!(await confirm({ title: 'Remove the sample clients?', body: 'Sample clients and their sample workouts, bookings and plans will be deleted. Anything you added yourself stays.', confirm: 'Remove samples', danger: true }))) return;
      await removeDemo();
      toast('Sample clients removed');
    } else {
      loadDemo();
      toast('Sample clients added');
    }
  });

  const doErase = () => run('erase', async () => {
    if (!(await confirm({ title: 'Erase the whole studio?', body: 'Every client, workout, diary, check-in, photo, booking and conversation will be deleted. This cannot be undone. Save a backup first if you might want any of it back.', confirm: 'Continue', danger: true }))) return;
    if (!(await confirm({ title: 'Are you sure?', body: 'This is the last step. The studio will be empty afterwards.', confirm: 'Erase everything', danger: true }))) return;
    await eraseEverything();
  });

  return (
    <>
      <div class="subbar only-narrow">
        <IconBtn label="Back" onClick={() => goBack({ page: 'today' })}><ChevronLeft size={22} /></IconBtn>
        <div class="subbar__title"><span class="t-h4">Preferences</span></div>
      </div>
      <div class="page page--narrow">
        <header class="page-head enter only-wide">
          <div class="page-head__titles"><span class="eyebrow">Sable</span><h1 class="display t-title">Preferences</h1></div>
        </header>

        <section class="stack stack-12 enter">
          <h2 class="display t-h2">Studio</h2>
          <Card class="stack stack-16">
            <div class="form-grid">
              <Field label="Your name"><TextInput value={s.coachName} onInput={v => saveSettings({ coachName: v })} maxLength={60} autoComplete="name" /></Field>
              <Field label="Studio name"><TextInput value={s.studioName} onInput={v => saveSettings({ studioName: v })} maxLength={60} placeholder="Optional" /></Field>
            </div>
          </Card>
        </section>

        <section class="stack stack-12 enter-2">
          <h2 class="display t-h2">Units and defaults</h2>
          <Card class="stack stack-16">
            <div class="form-grid">
              <Field label="Weight"><Seg block value={s.weightUnit} onChange={v => saveSettings({ weightUnit: v })} options={[{ value: 'kg', label: 'kg' }, { value: 'lb', label: 'lb' }]} /></Field>
              <Field label="Length"><Seg block value={s.lengthUnit} onChange={v => saveSettings({ lengthUnit: v })} options={[{ value: 'cm', label: 'cm' }, { value: 'in', label: 'in' }]} /></Field>
            </div>
            <Field label="Week starts on">
              <Seg block value={String(s.weekStart) as '1' | '0' | '6'} onChange={v => saveSettings({ weekStart: Number(v) as 0 | 1 | 6 })} options={WEEK_STARTS} />
            </Field>
            <Field label="Currency for session packs"><Select value={s.currency} onChange={v => saveSettings({ currency: v })} options={CURRENCIES.some(c => c[0] === s.currency) ? CURRENCIES : [[s.currency, s.currency], ...CURRENCIES]} /></Field>
            <div class="form-grid">
              <Field label="Session length">
                <Select value={String(s.sessionMinutes)} onChange={v => saveSettings({ sessionMinutes: Number(v) })} options={[30, 45, 60, 75, 90, 120].map(m => [String(m), `${m} min`] as const)} />
              </Field>
              <Field label="Rest between sets">
                <Select value={String(s.restSeconds)} onChange={v => saveSettings({ restSeconds: Number(v) })} options={[30, 45, 60, 75, 90, 120, 150, 180, 240].map(x => [String(x), x < 60 ? `${x} s` : `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`] as const)} />
              </Field>
            </div>
            <p class="t-small faint">Everything is stored in kilograms and centimetres, so switching units never changes what was recorded.</p>
          </Card>
        </section>

        <section class="stack stack-12 enter-3">
          <h2 class="display t-h2">Look</h2>
          <Card class="stack stack-12">
            <LookPicker value={s.look} onChange={v => { applyLook(v); saveSettings({ look: v }); }} />
            <p class="t-small faint">Sand is the light beige look, Noir is black. Auto follows your device.</p>
          </Card>
        </section>

        <section class="stack stack-12">
          <h2 class="display t-h2">Assistant</h2>
          <Card class="stack stack-12">
            <div class="rowx rowx-12">
              <span class="row__icon"><Sparkles size={18} /></span>
              <div class="stack">
                <span class="strong">{ai.status === 'ready' ? 'Ready' : ai.status === 'checking' ? 'Checking…' : 'Not available here'}</span>
                <span class="t-small muted">
                  {ai.status === 'ready'
                    ? `Runs on your own Claude account${ai.images ? ', and can read meal photos' : ''}.`
                    : ai.status === 'checking' ? 'Finding out whether Claude can be asked from this view.' : ai.reason}
                </span>
              </div>
            </div>
            <p class="t-small faint">When you ask something, the assistant is sent the details of the client you are asking about (profile, plan, recent workouts, food and notes) so it can answer. It is only ever asked when you press a button.</p>
          </Card>
        </section>

        <section class="stack stack-12">
          <h2 class="display t-h2">Your data</h2>
          <Card class="stack stack-16">
            <Banner tone="good">
              {storage === 'cloud'
                ? 'Your studio is saved privately to your Claude account. It follows you to any device where you open this app while signed in, and nobody else who opens the app can see it.'
                : 'Your studio is saved on this device, in this browser. Clearing the browser\'s site data would remove it, so save a backup now and then.'}
            </Banner>
            {storage === 'cloud' && photosAvailable() ? <p class="t-small faint">Photos are stored with the app rather than inside your private space. They are only reachable through links kept in your private data.</p> : null}
            {storage !== 'cloud' && !installed ? <p class="t-small faint">To keep Sable on your home screen: in Safari tap Share, then Add to Home Screen. In Chrome, open the menu and choose Install app.</p> : null}
            <div class="setting">
              <div class="setting__text"><span class="strong">Save a backup</span><span class="t-small muted">One file with every client, workout, diary, check-in and booking. Photos are not included.</span></div>
              <Button busy={busy === 'export'} onClick={doExport}><Download size={16} />Backup</Button>
            </div>
            <div class="setting">
              <div class="setting__text"><span class="strong">Restore from a backup</span><span class="t-small muted">Replaces everything in the studio with the contents of a backup file.</span></div>
              <input ref={file} class="file-input" type="file" accept="application/json,.json" onChange={onImport} tabIndex={-1} aria-hidden="true" />
              <Button busy={busy === 'import'} onClick={() => file.current?.click()}><Upload size={16} />Restore</Button>
            </div>
            <div class="setting">
              <div class="setting__text"><span class="strong">Client list as a spreadsheet</span><span class="t-small muted">A CSV file with one row per client.</span></div>
              <Button busy={busy === 'csv'} onClick={doCsv}><FileSpreadsheet size={16} />CSV</Button>
            </div>
            <div class="setting">
              <div class="setting__text"><span class="strong">Sample clients</span><span class="t-small muted">{demo ? 'Four invented clients are loaded so every screen has something to show.' : 'Add four invented clients with weeks of history to try things out.'}</span></div>
              <Button busy={busy === 'demo'} onClick={doDemo}><Users size={16} />{demo ? 'Remove' : 'Add'}</Button>
            </div>
            <ShareSetting />
            <div class="setting">
              <div class="setting__text"><span class="strong">Erase the studio</span><span class="t-small muted">Deletes everything and starts again from the welcome screen.</span></div>
              <Button variant="danger" busy={busy === 'erase'} onClick={doErase}><Eraser size={16} />Erase</Button>
            </div>
          </Card>
        </section>

        <section class="stack stack-8 center" style={{ padding: '12px 0 4px', alignItems: 'center' }}>
          <Mark size={30} />
          <span class="display t-h3">Sable</span>
          <span class="t-small faint" style={{ maxWidth: '44ch' }}>A private coaching studio, made for you. An original app: not affiliated with or derived from any other coaching product.</span>
          <button type="button" class="linkish t-small" onClick={() => void notice('A note on advice', 'Sable helps you plan and record training and nutrition. Its estimates and the assistant\'s suggestions are coaching aids, not medical advice. For injuries, illness or pain, refer your client to a qualified clinician.')}>About the assistant's advice</button>
        </section>
      </div>
    </>
  );
}

/**
 * Inside Claude the app draws its own chrome, so the platform's Share control lives here.
 * The row stays hidden until the platform offers it (it never does in the home-screen version).
 */
function ShareSetting() {
  const btn = useRef<HTMLButtonElement>(null);
  const ctl = useRef<{ set(p: { open: boolean }): Promise<void>; release(): void } | null>(null);
  const [st, setSt] = useState<{ label: string; open: boolean; disabled?: string } | null>(null);
  useEffect(() => {
    let dead = false;
    (async () => {
      const ui = await window.claude?.use('ui');
      if (!ui || dead || !btn.current) return;
      const c = await ui.share({ at: btn.current, change: (x: typeof st) => { if (!dead) setSt(x); } });
      if (dead) c.release(); else ctl.current = c;
    })().catch(() => {});
    return () => { dead = true; ctl.current?.release(); ctl.current = null; };
  }, []);
  return (
    <div class="setting" hidden={!st}>
      <div class="setting__text"><span class="strong">Share the app</span><span class="t-small muted">Anyone you share Sable with gets an empty studio of their own. They never see your clients.</span></div>
      <button ref={btn} type="button" class="btn btn--secondary" disabled={!!st?.disabled} title={st?.disabled}
        onClick={() => { void ctl.current?.set({ open: !st?.open }).catch(() => {}); }}><Share2 size={16} />{st?.label || 'Share'}</button>
    </div>
  );
}
