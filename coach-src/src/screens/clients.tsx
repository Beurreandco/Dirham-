/** The client list, the form that creates or edits a client, and a reusable "choose a client" sheet. */

import { useMemo, useRef, useState } from 'preact/hooks';
import { Camera, ChevronRight, Plus, UserPlus } from 'lucide-preact';
import { GOALS, GOAL_LABEL, LEVELS, LEVEL_LABEL } from '../data/library';
import { creditsLeft } from '../lib/calc';
import { ago, fmtTime, nowISO, relDay, today } from '../lib/dates';
import { cmTo, kgTo, matches, plural, round, toCm, toKg, uid } from '../lib/util';
import { createClient, newClient, patchClient, photosAvailable, removePhoto, saveBodyEntry, storePhoto } from '../store/actions';
import { clientList, nextSessionFor, topAttention } from '../store/selectors';
import { getState, navigate, useStore } from '../store/store';
import type { Client, ClientStatus, GoalType, Level } from '../store/types';
import { Avatar, Badge, Button, Chip, Empty, Field, NumInput, SearchBox, Seg, Select, TextArea, TextInput, cx } from '../ui/kit';
import { Arches } from '../ui/motifs';
import { SheetFrame, openSheet, toast } from '../ui/overlays';

// ------------------------------------------------------------------ client form

interface FormState {
  name: string; sex: 'f' | 'm' | ''; birthdate: string; height: number | null; goalType: GoalType; goalText: string; level: Level;
  startWeight: number | null; targetWeight: number | null; targetDate: string; phone: string; email: string; limitations: string; about: string;
  tags: string; status: ClientStatus; startDate: string; photo: string | null;
}

function ClientForm({ client, close }: { client?: Client; close: (id?: string) => void }) {
  const { weightUnit, lengthUnit } = getState().settings;
  const [f, setF] = useState<FormState>(() => ({
    name: client?.name ?? '', sex: client?.sex ?? '', birthdate: client?.birthdate ?? '',
    height: client?.heightCm ? round(cmTo(client.heightCm, lengthUnit), 1) : null,
    goalType: client?.goalType ?? 'fitness', goalText: client?.goalText ?? '', level: client?.level ?? 'beginner',
    startWeight: null, targetWeight: client?.targetWeightKg ? round(kgTo(client.targetWeightKg, weightUnit), 1) : null,
    targetDate: client?.targetDate ?? '', phone: client?.phone ?? '', email: client?.email ?? '', limitations: client?.limitations ?? '',
    about: client?.about ?? '', tags: (client?.tags ?? []).join(', '), status: client?.status ?? 'active', startDate: client?.startDate ?? today(), photo: client?.photo ?? null,
  }));
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<FormState>) => setF(p => ({ ...p, ...patch }));

  const pickPhoto = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const picked = input.files?.[0];
    input.value = '';
    if (!picked) return;
    setUploading(true);
    try {
      const ref = await storePhoto(picked, 640);
      if (f.photo && f.photo !== client?.photo) void removePhoto(f.photo);
      set({ photo: ref });
    } catch {
      toast('That photo could not be saved', { tone: 'bad' });
    } finally { setUploading(false); }
  };

  const save = () => {
    const name = f.name.trim().replace(/\s+/g, ' ');
    if (!name) { setError('Give the client a name'); return; }
    const shared = {
      name, sex: f.sex, birthdate: f.birthdate, heightCm: f.height ? round(toCm(f.height, lengthUnit), 1) : null,
      goalType: f.goalType, goalText: f.goalText.trim(), level: f.level,
      targetWeightKg: f.targetWeight ? round(toKg(f.targetWeight, weightUnit), 2) : null, targetDate: f.targetDate,
      phone: f.phone.trim(), email: f.email.trim(), limitations: f.limitations.trim(), about: f.about.trim(),
      tags: Array.from(new Set(f.tags.split(',').map(t => t.trim()).filter(Boolean))).slice(0, 8), startDate: f.startDate || today(), photo: f.photo,
    };
    if (client) {
      patchClient(client.id, { ...shared, status: f.status });
      if (client.photo && client.photo !== f.photo) void removePhoto(client.photo);
      toast('Saved');
      close(client.id);
      return;
    }
    const c = newClient(shared);
    createClient(c);
    if (f.startWeight) {
      saveBodyEntry(c.id, { id: uid(), date: c.startDate, weightKg: round(toKg(f.startWeight, weightUnit), 2), createdAt: nowISO() }, undefined, { quiet: true });
    }
    close(c.id);
  };

  return (
    <SheetFrame title={client ? 'Edit client' : 'New client'} onClose={() => close()}
      foot={<Button variant="primary" block onClick={save} disabled={uploading}>{client ? 'Save changes' : 'Add client'}</Button>}>
      <form class="stack stack-20" onSubmit={e => { e.preventDefault(); save(); }}>
        <div class="rowx rowx-16">
          <Avatar name={f.name || '?'} tint={client?.tint ?? (Object.keys(getState().clients).length % 6) + 1} photo={f.photo} size="lg" />
          <div class="stack stack-6 grow">
            <Field label="Name" error={error}>
              <TextInput value={f.name} onInput={v => { set({ name: v }); setError(null); }} placeholder="Full name" autoComplete="off" maxLength={80} enterKeyHint="next" />
            </Field>
            {photosAvailable() ? (
              <div>
                <input ref={file} class="file-input" type="file" accept="image/*" onChange={pickPhoto} tabIndex={-1} aria-hidden="true" />
                <Button size="sm" variant="soft" busy={uploading} onClick={() => file.current?.click()}><Camera size={15} />{f.photo ? 'Change photo' : 'Add photo'}</Button>
              </div>
            ) : null}
          </div>
        </div>

        <div class="stack stack-12">
          <span class="eyebrow">Goal</span>
          <div class="chips">
            {GOALS.map(g => <Chip key={g} pressed={f.goalType === g} onClick={() => set({ goalType: g })}>{GOAL_LABEL[g]}</Chip>)}
          </div>
          <Field label="In their words">
            <TextArea value={f.goalText} onInput={v => set({ goalText: v })} rows={2} placeholder="e.g. Lose 6 kg before the wedding and feel strong" maxLength={300} />
          </Field>
          <div class="form-grid">
            <Field label="Target weight"><NumInput value={f.targetWeight} onChange={v => set({ targetWeight: v })} suffix={weightUnit} min={0} max={700} dp={1} /></Field>
            <Field label="Target date"><TextInput type="date" value={f.targetDate} onInput={v => set({ targetDate: v })} /></Field>
          </div>
        </div>

        <div class="stack stack-12">
          <span class="eyebrow">About</span>
          <Field label="Training level">
            <Seg block value={f.level} onChange={v => set({ level: v })} options={LEVELS.map(l => ({ value: l, label: LEVEL_LABEL[l] }))} />
          </Field>
          <div class="form-grid">
            <Field label="Sex" hint="Used for calorie estimates.">
              <Seg block value={f.sex || 'x'} onChange={v => set({ sex: v === 'x' ? '' : v })} options={[{ value: 'f', label: 'Female' }, { value: 'm', label: 'Male' }, { value: 'x', label: '–' }]} />
            </Field>
            <Field label="Date of birth"><TextInput type="date" value={f.birthdate} onInput={v => set({ birthdate: v })} max={today()} /></Field>
            <Field label="Height"><NumInput value={f.height} onChange={v => set({ height: v })} suffix={lengthUnit} min={0} max={300} dp={1} /></Field>
            {client
              ? <Field label="Coaching since"><TextInput type="date" value={f.startDate} onInput={v => set({ startDate: v })} max={today()} /></Field>
              : <Field label="Weight today"><NumInput value={f.startWeight} onChange={v => set({ startWeight: v })} suffix={weightUnit} min={0} max={700} dp={1} /></Field>}
          </div>
          <Field label="Injuries and limitations" hint="The assistant works around whatever you write here.">
            <TextArea value={f.limitations} onInput={v => set({ limitations: v })} rows={2} placeholder="e.g. Left knee: no deep flexion under load" maxLength={600} />
          </Field>
          <Field label="Your pinned note">
            <TextArea value={f.about} onInput={v => set({ about: v })} rows={2} placeholder="What matters about coaching this person" maxLength={600} />
          </Field>
        </div>

        <div class="stack stack-12">
          <span class="eyebrow">Contact</span>
          <div class="form-grid">
            <Field label="Phone"><TextInput type="tel" value={f.phone} onInput={v => set({ phone: v })} autoComplete="off" maxLength={40} /></Field>
            <Field label="Email"><TextInput type="email" value={f.email} onInput={v => set({ email: v })} autoComplete="off" maxLength={120} /></Field>
          </div>
          <Field label="Tags" hint="Separate with commas: morning, online, couple…">
            <TextInput value={f.tags} onInput={v => set({ tags: v })} maxLength={120} />
          </Field>
          {client ? (
            <Field label="Status">
              <Select value={f.status} onChange={v => set({ status: v })} options={[['active', 'Active'], ['paused', 'Paused'], ['archived', 'Archived']]} />
            </Field>
          ) : null}
        </div>
      </form>
    </SheetFrame>
  );
}

/** Opens the client form. Resolves with the client's id when saved. */
export function openClientForm(client?: Client): Promise<string | undefined> {
  return openSheet<string>(ctl => <ClientForm client={client} close={id => ctl.close(id)} />, { tall: true, sticky: true });
}

// ------------------------------------------------------------------ choose a client

function ClientPicker({ title, close }: { title: string; close: (c?: Client) => void }) {
  const clients = useStore(s => s.clients);
  const [q, setQ] = useState('');
  const list = useMemo(() => clientList(clients).filter(c => c.status === 'active' && matches(c.name, q)), [clients, q]);
  return (
    <SheetFrame title={title} onClose={() => close()}>
      <div class="stack stack-12">
        {Object.keys(clients).length > 6 ? <SearchBox value={q} onInput={setQ} placeholder="Search clients" autoFocus /> : null}
        {list.length ? (
          <div class="list">
            {list.map(c => (
              <button key={c.id} type="button" class="row row--click" onClick={() => close(c)}>
                <Avatar name={c.name} tint={c.tint} photo={c.photo} size="sm" />
                <span class="row__body"><span class="row__title">{c.name}</span><span class="row__sub">{c.planName ?? GOAL_LABEL[c.goalType]}</span></span>
                <ChevronRight size={18} class="faint" />
              </button>
            ))}
          </div>
        ) : <p class="muted center">No active clients{q ? ' match that search' : ' yet'}.</p>}
      </div>
    </SheetFrame>
  );
}

export function pickClient(title = 'Choose a client'): Promise<Client | undefined> {
  return openSheet<Client>(ctl => <ClientPicker title={title} close={c => ctl.close(c)} />);
}

// ------------------------------------------------------------------ list

type Filter = 'active' | 'paused' | 'archived';

function ClientCard({ c }: { c: Client }) {
  const calendar = useStore(s => s.calendar);
  const flag = useMemo(() => topAttention(c, calendar), [c, calendar]);
  const next = useMemo(() => nextSessionFor(calendar, c.id), [c.id, calendar]);
  const left = creditsLeft(c);
  return (
    <button type="button" class="card card--click client-card" onClick={() => navigate({ page: 'client', id: c.id })}>
      <Avatar name={c.name} tint={c.tint} photo={c.photo} />
      <span class="row__body">
        <span class="rowx rowx-8">
          <span class="row__title truncate">{c.name}</span>
          {c.status !== 'active' ? <Badge tone="line">{c.status === 'paused' ? 'Paused' : 'Archived'}</Badge> : null}
        </span>
        <span class="row__sub truncate">{GOAL_LABEL[c.goalType]}{c.planName ? ` · ${c.planName}` : ''}</span>
        <span class="client-card__meta">
          {flag ? <Badge tone={flag.kind === 'credits' || flag.kind === 'payment' || flag.kind === 'plan' ? 'warn' : 'line'}>{flag.text}</Badge> : null}
          {next ? <Badge>{relDay(next.date)} · {fmtTime(next.time)}</Badge> : null}
          {!flag && c.packs.length ? <Badge>{plural(left, 'session')} left</Badge> : null}
          {!flag && !next && c.stats.lastWorkout ? <Badge>Trained {ago(c.stats.lastWorkout)}</Badge> : null}
        </span>
      </span>
      <ChevronRight size={18} class="faint no-shrink" />
    </button>
  );
}

export async function addClientFlow(): Promise<void> {
  const id = await openClientForm();
  if (id) navigate({ page: 'client', id });
}

export function ClientsScreen() {
  const clients = useStore(s => s.clients);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('active');
  const all = useMemo(() => clientList(clients, true), [clients]);
  const counts = useMemo(() => ({
    active: all.filter(c => c.status === 'active').length,
    paused: all.filter(c => c.status === 'paused').length,
    archived: all.filter(c => c.status === 'archived').length,
  }), [all]);
  const shown = all.filter(c => (q ? true : c.status === filter) && matches(`${c.name} ${c.tags.join(' ')}`, q));

  return (
    <div class="page">
      <header class="page-head enter">
        <div class="page-head__titles">
          <span class="eyebrow">{plural(counts.active, 'active client')}</span>
          <h1 class="display t-title">Clients</h1>
        </div>
        <div class="page-head__actions">
          <Button variant="primary" onClick={() => void addClientFlow()}><Plus size={18} /><span class="only-wide">New client</span><span class="only-narrow">New</span></Button>
        </div>
      </header>

      {all.length === 0 ? (
        <Empty art={<Arches />} title="Your studio is ready"
          action={<Button variant="primary" onClick={() => void addClientFlow()}><UserPlus size={18} />Add your first client</Button>}>
          Each client gets their own profile: plan, workouts, food, check-ins, photos and session packs.
        </Empty>
      ) : (
        <>
          <div class="stack stack-12 enter-2">
            <SearchBox value={q} onInput={setQ} placeholder="Search by name or tag" />
            {q ? null : (
              <div class="chips chips--scroll">
                {(['active', 'paused', 'archived'] as Filter[]).filter(k => k === 'active' || counts[k] > 0).map(k => (
                  <Chip key={k} pressed={filter === k} onClick={() => setFilter(k)}>{k === 'active' ? 'Active' : k === 'paused' ? 'Paused' : 'Archived'} · {counts[k]}</Chip>
                ))}
              </div>
            )}
          </div>
          {shown.length ? (
            <div class={cx('client-grid', 'enter-3')}>
              {shown.map(c => <ClientCard key={c.id} c={c} />)}
            </div>
          ) : (
            <p class="muted center" style={{ padding: '32px 0' }}>{q ? `No client matches “${q}”.` : `No ${filter} clients.`}</p>
          )}
        </>
      )}
    </div>
  );
}
